// Application form filling, document uploads, screening Q&A, step advancement,
// and job/embedded/unknown state transitions for AI Apply.
import {
  AI_APPLY_PROVIDER_LABELS,
  AI_APPLY_REVIEW_REASON,
  AiApplyStop,
  aiApplyBase64,
  aiApplyIsJobBoardHost,
  aiApplyIsRecognizedAtsHost,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplySameRegistrableDomain,
  aiApplyText,
} from './ai-apply-helpers.js';
import {
  aiApplyApprovedAnswerFor,
  aiApplyApprovedAnswers,
  aiApplyHandOffText,
} from './ai-apply-controls.js';

export function createAiApplyFormSteps({
  timing,
  now,
  sleep,
  surface,
  transport,
  checkedHttpsUrl,
  page,
  inspect,
  fillVault,
  handOffJobBoard,
}) {
  const {
    jobTitle,
    jobCompany,
    profileOf,
    coverLetterOf,
    runRequest,
    persistActive,
    keepAlive,
    checkpoint,
    currentTab,
    waitForTab,
    navigate,
    sendEvent,
    handOff,
    finishFailed,
    holdForReview,
    captureProof,
    beginTransition,
    photoFile,
    resumeFile,
  } = transport;

  // The reason names the whole question, so an answer saved from it matches next time;
  // the step shows a short form of it.
  function handOffField(ctx, label, step, detail) {
    const field = aiApplyText(label, 200) || 'field';
    return handOff(
      ctx,
      `unknown-field:${field}`,
      step,
      detail(aiApplyText(field, 80)),
      step === 'upload' ? { missingFile: field } : {},
    );
  }

  async function uploadDocuments(ctx, scope) {
    const files = Array.isArray(scope.files) ? scope.files : [];
    const resumeInput = files.find((file) => file.role === 'resume' && file.empty);
    const coverInput = files.find((file) => file.role === 'cover' && file.empty);
    const photoInput = files.find((file) => file.role === 'photo' && file.empty);
    const coverText = coverLetterOf(ctx);
    if (coverInput && !coverText) ctx.coverLetterField = true;
    const uploads = [];
    if (photoInput && ctx.packet.photo?.available === true) {
      try {
        uploads.push(await photoFile(ctx));
      } catch (error) {
        if (error instanceof AiApplyStop || aiApplyIsScopeError(error)) throw error;
        // A required photo left empty is reported by the form check as a field for the user.
      }
    }
    if (resumeInput && ctx.packet.resume?.available === true) {
      try {
        uploads.push(await resumeFile(ctx));
      } catch (error) {
        if (error instanceof AiApplyStop || aiApplyIsScopeError(error)) throw error;
        if (resumeInput.required) {
          await handOffField(
            ctx,
            resumeInput.label,
            'upload',
            () => 'Could not download your résumé',
          );
        }
      }
    }
    if (coverInput && coverText) {
      uploads.push({
        role: 'cover',
        name: 'Cover_Letter.txt',
        type: 'text/plain',
        base64: aiApplyBase64(new TextEncoder().encode(coverText)),
      });
    }
    if (!uploads.length) return;
    const result = await page(ctx, 'attach', { files: uploads, resumeKey: ctx.resumeKey });
    const attached = Array.isArray(result.attached) ? result.attached : [];
    // Release large base64 attachment buffers from memory once uploaded.
    if (attached.includes('resume')) {
      ctx.resumeFile = null;
      ctx.resumeKey = result.resumeKey;
    }
    if (attached.includes('photo')) ctx.photoFile = null;
    if (!attached.length) return;
    const names = { resume: 'résumé', cover: 'cover letter', photo: 'photo' };
    const listed = ['resume', 'cover', 'photo']
      .filter((role) => attached.includes(role))
      .map((role) => names[role]);
    const detail = `Attached your ${
      listed.length > 1 ? `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}` : listed[0]
    }`;
    await sendEvent(ctx, 'upload', detail);
  }

  async function answerQuestions(ctx, questions, overwrite) {
    const list = (Array.isArray(questions) ? questions : []).filter((question) => question?.key);
    if (!list.length) return;
    const cacheKey = ({ key, label, type, options, required, eeo }) =>
      JSON.stringify([
        ctx.inspectedHref,
        key,
        label,
        type,
        options || [],
        Boolean(required),
        Boolean(eeo),
      ]);
    // Answers the user approved in Linear Jobs are typed exactly as approved.
    ctx.approvedAnswers ||= aiApplyApprovedAnswers(ctx.packet);
    const approvedFor = new Map();
    for (const question of list) {
      if (question.eeo) continue;
      const approved = aiApplyApprovedAnswerFor(ctx.approvedAnswers, question);
      if (approved != null) approvedFor.set(question.key, approved);
    }
    const missing = list.filter(
      (question) =>
        !approvedFor.has(question.key) && (overwrite || !ctx.answerCache.has(cacheKey(question))),
    );
    const { data } = missing.length
      ? await runRequest(ctx, '/answers', {
          method: 'POST',
          body: {
            questions: missing.map(({ key, label, type, options, required, multiple }) => ({
              key,
              label,
              type,
              options: Array.isArray(options) ? options : [],
              required: Boolean(required),
              ...(multiple ? { multiple: true } : {}),
            })),
          },
        })
      : { data: { answers: [] } };
    const byKey = new Map(
      (Array.isArray(data?.answers) ? data.answers : [])
        .filter((answer) => aiApplyIsRecord(answer))
        .map((answer) => [String(answer.key), answer]),
    );
    for (const question of list) {
      const key = cacheKey(question);
      if (byKey.has(question.key)) {
        const answer = byKey.get(question.key);
        if (answer.source !== 'none' && answer.answer !== '') ctx.answerCache.set(key, answer);
        else ctx.answerCache.delete(key);
      } else if (!overwrite && ctx.answerCache.has(key)) {
        byKey.set(question.key, { ...ctx.answerCache.get(key), key: question.key });
      }
    }
    for (const [key, answer] of approvedFor) byKey.set(key, { key, answer, source: 'approved' });
    const usable = [];
    const unresolved = [];
    for (const question of list) {
      const answer = byKey.get(question.key);
      const source = String(answer?.source || 'none');
      const text =
        source === 'approved'
          ? answer.answer
          : typeof answer?.answer === 'string' ||
              typeof answer?.answer === 'number' ||
              typeof answer?.answer === 'boolean'
            ? String(answer.answer).trim()
            : '';
      const provider =
        source === 'ai' && typeof answer?.provider === 'string' ? answer.provider : '';
      // EEO / demographic questions accept only the user's own saved values.
      const allowed =
        source !== 'none' && (!question.eeo || source === 'profile' || source === 'library');
      if (text && allowed) usable.push({ key: question.key, answer: text, source, provider });
      else if (question.required) unresolved.push(question);
    }
    let unmatched = [];
    if (usable.length) {
      const result = await page(ctx, 'answer', {
        answers: usable.map(({ key, answer }) => ({ key, answer })),
        overwrite,
      });
      unmatched = Array.isArray(result.unmatched) ? result.unmatched : [];
    }
    const failedKeys = new Set(unmatched.map((item) => item.key));
    const matched = usable.filter((item) => !failedKeys.has(item.key));
    const sources = [];
    for (const [source, label] of [
      ['approved', 'approved'],
      ['profile', 'profile'],
      ['library', 'saved'],
    ]) {
      const count = matched.filter((item) => item.source === source).length;
      if (count) sources.push(`${count} ${label}`);
    }
    const aiProviders = new Map();
    const providerIds = new Set();
    for (const item of matched) {
      if (item.source !== 'ai') continue;
      const known = Object.hasOwn(AI_APPLY_PROVIDER_LABELS, item.provider);
      const label = known ? AI_APPLY_PROVIDER_LABELS[item.provider] : '';
      if (known) providerIds.add(item.provider);
      aiProviders.set(label, (aiProviders.get(label) || 0) + 1);
    }
    for (const [label, count] of aiProviders) {
      sources.push(`${count} AI${label ? ` via ${label}` : ''}`);
    }
    const templates = matched.filter((item) => item.source === 'template').length;
    if (templates) sources.push(`${templates} template`);
    await sendEvent(
      ctx,
      'answers',
      `Answered ${matched.length} of ${list.length} question${list.length === 1 ? '' : 's'}${sources.length ? ` · ${sources.join(' · ')}` : ''}`,
      [...providerIds],
    );
    const blocker =
      unresolved[0] || list.find((question) => question.required && failedKeys.has(question.key));
    if (blocker) {
      await handOffField(
        ctx,
        blocker.label,
        'answers',
        (label) => `Needs your answer for "${label}"`,
      );
    }
  }

  async function waitForProgress(ctx, fingerprint, label) {
    const startedAt = now();
    let pauseMs = Math.min(timing.progressFirstMs, timing.progressPollMs);
    while (now() - startedAt < timing.progressWaitMs) {
      await checkpoint(ctx);
      await keepAlive();
      await sleep(pauseMs);
      pauseMs = Math.min(pauseMs * 2, timing.progressPollMs);
      const next = await inspect(ctx);
      if (next.kind === 'form' && next.fingerprint === fingerprint) continue;
      // Early on, a spinner or a form that is redrawn while it sends is not an answer yet.
      const unsettled = next.kind === 'unknown' || (ctx.submitClicked && next.kind === 'form');
      if (!unsettled || now() - startedAt >= timing.progressEarlyMs) return;
    }
    // Never click Submit twice: a slow page is handed to the user instead.
    await handOff(
      ctx,
      'stuck',
      'error',
      `Nothing changed after clicking "${aiApplyText(label, 60)}"`,
    );
  }

  async function advance(ctx, state) {
    const plan = await page(ctx, 'advance', { dryRun: true });
    if (!plan.kind) {
      await handOff(ctx, 'no-submit-button', 'error', 'Could not find a Next or Submit button');
    }
    if (plan.disabled) {
      const errors = await page(ctx, 'errors');
      if (
        Array.isArray(errors?.questions) &&
        errors.questions.length &&
        !ctx.fixed.has(state.fingerprint)
      ) {
        ctx.fixed.add(state.fingerprint);
        await answerQuestions(ctx, errors.questions, true);
        return;
      }
      const disabled = `"${aiApplyText(plan.label, 60)}" is disabled`;
      const label = errors.questions?.[0]?.label;
      if (label) await handOffField(ctx, label, 'error', () => disabled);
      await handOff(ctx, 'stuck', 'error', disabled);
    }
    const submit = plan.kind === 'submit';
    await beginTransition(ctx);
    if (submit) await captureProof(ctx, 'review');
    try {
      await sendEvent(
        ctx,
        submit ? 'submit' : 'next',
        submit ? 'Submitting the application' : `Clicked "${aiApplyText(plan.label, 60)}"`,
        [],
        submit,
      );
    } catch (error) {
      if (error instanceof AiApplyStop && error.kind === 'review') {
        await holdForReview(
          ctx,
          aiApplyHandOffText(AI_APPLY_REVIEW_REASON, {
            surface,
            title: jobTitle(ctx),
            company: jobCompany(ctx),
          }),
        );
      }
      throw error;
    }
    if (submit) {
      ctx.submitClicked = true;
      ctx.lastStep = 'submit';
      ctx.successBaseline = Array.isArray(plan.baseline) ? plan.baseline : [];
      ctx.submitNavigated = false;
      await persistActive(ctx);
    }
    const result = await page(ctx, 'advance', {}, { navigation: true });
    if (result.uncertain) {
      await handOff(
        ctx,
        submit ? 'uncertain-submit' : 'stuck',
        'error',
        submit
          ? 'Check the employer site before retrying; Submit may have gone through'
          : 'The page did not confirm the next step',
      );
    }
    if (result.navigated) {
      ctx.submitNavigated = submit;
      await waitForTab(ctx, result.previousHref || '');
      return;
    }
    if (result.changed) return;
    if (result.captcha)
      await handOff(ctx, 'captcha', 'captcha', 'A CAPTCHA appeared after clicking Submit');
    const errors = Array.isArray(result.errors) ? result.errors : [];
    if (errors.length) {
      if (!ctx.fixed.has(state.fingerprint)) {
        ctx.fixed.add(state.fingerprint);
        await sendEvent(
          ctx,
          'error',
          `The form flagged ${errors.length} field${errors.length === 1 ? '' : 's'}; fixing`,
        );
        await answerQuestions(ctx, errors, true);
        return;
      }
      await handOffField(
        ctx,
        errors[0].label || 'form',
        'error',
        (label) => `The form still rejects "${label}"`,
      );
    }
    await waitForProgress(ctx, result.fingerprint || state.fingerprint, plan.label);
  }

  async function handleForm(ctx, state) {
    ctx.inApplication = true;
    const tab = await currentTab(ctx);
    if (tab?.url) ctx.lastApplicationUrl = tab.url;
    const scope = state.reviewOnly
      ? { ok: false, files: [], fields: 0 }
      : await page(ctx, 'scope', { resumeKey: ctx.resumeKey });
    let completion = null;
    if (scope.ok && scope.fields > 0) {
      if (!ctx.filled.has(state.fingerprint)) {
        ctx.filled.add(state.fingerprint);
        await sendEvent(ctx, 'fill', 'Filling the application form');
      }
      await uploadDocuments(ctx, scope);
      await fillVault(ctx, scope.scopeSelector);
      completion = await page(ctx, 'complete', {
        profile: profileOf(ctx),
        coverLetter: coverLetterOf(ctx),
        acceptConsents: ctx.acceptConsents,
      });
      ctx.coverLetterField = ctx.coverLetterField === true || completion.coverField === true;
      if (completion.signatureBlocked?.length) {
        await handOff(
          ctx,
          'signature',
          'fill',
          `Needs your signature for "${aiApplyText(completion.signatureBlocked[0], 80)}"`,
        );
      }
      if (completion.attestationBlocked?.length) {
        await handOff(
          ctx,
          'attestation',
          'fill',
          `Needs your confirmation for "${aiApplyText(completion.attestationBlocked[0], 80)}"`,
        );
      }
      if (completion.consentBlocked?.length) {
        await handOff(
          ctx,
          'consent',
          'fill',
          `Needs you to accept "${aiApplyText(completion.consentBlocked[0], 80)}"`,
        );
      }
      if (completion.fileBlockers?.length) {
        await handOffField(
          ctx,
          completion.fileBlockers[0],
          'upload',
          (label) => `Needs a file for "${label}"`,
        );
      }
      await answerQuestions(ctx, completion.questions, false);
    }
    if (scope.captcha || completion?.captcha || state.captcha?.blocking) {
      await handOff(ctx, 'captcha', 'captcha', 'A CAPTCHA is blocking the application');
    }
    await advance(ctx, state);
  }

  function isTrustedApplyTarget(target, ctx) {
    if (ctx.allowedOrigins.has(target.origin)) return true;
    if (aiApplySameRegistrableDomain(target.hostname, ctx.allowedOrigins)) return true;
    return aiApplyIsRecognizedAtsHost(target.hostname);
  }

  async function handleJob(ctx, state) {
    if (ctx.applyClicks >= 4)
      await finishFailed(ctx, 'no-form', 'Could not reach the application form');
    await beginTransition(ctx);
    await sendEvent(
      ctx,
      'apply-button',
      `Clicked "${aiApplyText(state.apply?.label, 60) || 'Apply'}"`,
    );
    ctx.applyClicks += 1;
    const result = await page(ctx, 'clickApply', {}, { navigation: true });
    const target = checkedHttpsUrl(result.navigateTo, ctx);
    if (target && aiApplyIsJobBoardHost(target.hostname)) {
      await handOffJobBoard(ctx, 'apply-button', target.hostname);
    }
    if (target && !isTrustedApplyTarget(target, ctx)) {
      await handOff(
        ctx,
        'external-apply',
        'apply-button',
        `Apply opens external site ${target.hostname}; confirm and continue there`,
      );
    }
    if (target) {
      ctx.allowedOrigins.add(target.origin);
      await navigate(ctx, target.href);
    } else await waitForTab(ctx);
  }

  async function handleEmbedded(ctx, state) {
    const target = checkedHttpsUrl(state.embeddedUrl, ctx);
    if (!target || ctx.embedded.has(target.href)) {
      await handleUnknown(ctx, state);
      return;
    }
    if (aiApplyIsJobBoardHost(target.hostname)) await handOffJobBoard(ctx, 'open', target.hostname);
    ctx.embedded.add(target.href);
    ctx.allowedOrigins.add(target.origin);
    await beginTransition(ctx);
    await sendEvent(ctx, 'open', 'Opened the embedded application form');
    await navigate(ctx, target.href);
  }

  async function handleUnknown(ctx, state) {
    if (ctx.linkOpened && ctx.returnUrl && !ctx.returnedAfterVerify) {
      ctx.returnedAfterVerify = true;
      await beginTransition(ctx);
      await sendEvent(ctx, 'open', 'Returning to the application');
      await navigate(ctx, ctx.returnUrl);
      return;
    }
    ctx.unknownCount += 1;
    if (ctx.unknownCount >= 3) {
      if (state.captcha?.blocking)
        await handOff(ctx, 'captcha', 'captcha', 'A CAPTCHA is blocking the page');
      if (state.jobClosed)
        await finishFailed(ctx, 'posting-closed', 'The employer page says this job is closed');
      await finishFailed(ctx, 'no-form', 'Could not find an application form');
    }
    await sleep(timing.unknownRetryMs);
  }

  return {
    handleForm,
    handleJob,
    handleEmbedded,
    handleUnknown,
  };
}
