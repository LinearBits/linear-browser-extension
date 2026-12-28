// Retryable HTTP transport, run events, heartbeats, and completion reporting for AI Apply.
import {
  AI_APPLY_ALARM_NAME,
  AI_APPLY_API_PREFIX,
  AI_APPLY_REVIEW_REASON,
  AI_APPLY_SCOPE_MESSAGE,
  AI_APPLY_UPDATE_MESSAGE,
  AiApplyHttpError,
  AiApplyStop,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplyIsUpgradeError,
  aiApplyPageUrl,
  aiApplyRetryableStatus,
  aiApplyText,
} from './ai-apply-utils.js';
import { createAiApplyAttachments } from './ai-apply-attachments.js';
import { createAiApplyTabOps } from './ai-apply-tab-ops.js';

export function createAiApplyTransport({
  api,
  timing,
  now,
  sleep,
  getSettings,
  readState,
  writeState,
  runnerId,
  onSubmitted,
  clientHeaders = {},
  onAuthFailure = null,
  captureTab = null,
}) {
  const jobTitle = (ctx) => aiApplyText(ctx.packet.job?.title, 120) || 'this job';
  const jobCompany = (ctx) => aiApplyText(ctx.packet.job?.company, 120) || 'the employer';
  const siteLabel = (ctx) => aiApplyText(ctx.packet.account?.siteLabel, 80) || 'the employer site';
  const profileOf = (ctx) => (aiApplyIsRecord(ctx.packet.profile) ? ctx.packet.profile : {});
  const coverLetterOf = (ctx) =>
    typeof ctx.packet.coverLetter === 'string' ? ctx.packet.coverLetter.trim() : '';

  // The connection lacks apply:run: stop until the user re-pairs.
  async function pauseForScope() {
    await writeState({ enabled: false, pauseReason: 'scope', pausedUntil: 0 }).catch(() => {});
    await Promise.resolve(api.alarms?.clear?.(AI_APPLY_ALARM_NAME)).catch(() => {});
  }

  // The server needs a newer runner: stop until the extension is updated.
  async function pauseForUpdate(minVersion) {
    const previous = await readState().catch(() => ({}));
    await writeState({
      enabled: false,
      pauseReason: 'update',
      pausedUntil: 0,
      requiredVersion: aiApplyText(minVersion, 32),
      // Turned back on by itself once the update lands, if the server stopped it.
      resumeAfterUpdate:
        previous?.enabled === true ||
        (previous?.pauseReason === 'update' && previous?.resumeAfterUpdate === true),
    }).catch(() => {});
    await Promise.resolve(api.alarms?.clear?.(AI_APPLY_ALARM_NAME)).catch(() => {});
  }

  const tabs = createAiApplyTabOps({
    api,
    timing,
    now,
    sleep,
    readState,
    writeState,
    jobTitle,
    jobCompany,
  });

  const attachments = createAiApplyAttachments({
    timing,
    getSettings,
    runnerId,
    clientHeaders,
    pauseForScope,
    pauseForUpdate,
    captureTab,
  });

  async function failedResponse(response, data, settings) {
    const maskServer = response.status >= 500 && response.status !== 501 && response.status !== 503;
    const rawError = maskServer
      ? undefined
      : data?.detail ||
        (typeof data?.error === 'string' ? data.error : data?.error?.message) ||
        data?.message ||
        data?.title;
    const rawCode = data?.code || data?.error_code || data?.reason;
    const error = new AiApplyHttpError(
      aiApplyText(rawError, 200) ||
        `Linear Jobs API returned HTTP ${response.status}.`,
      response.status,
      aiApplyText(rawCode, 40),
    );
    if (aiApplyIsScopeError(error)) {
      await pauseForScope();
      error.message = AI_APPLY_SCOPE_MESSAGE;
    } else if (aiApplyIsUpgradeError(error)) {
      await pauseForUpdate(data?.minExtensionVersion);
      error.code = 'upgrade_required';
      error.message = AI_APPLY_UPDATE_MESSAGE;
    } else if (response.status === 401 && onAuthFailure) {
      await Promise.resolve(onAuthFailure(settings, error.code)).catch(() => {});
    }
    return error;
  }

  async function request(
    path,
    { method = 'GET', body, allow = [], runnerId: scopedRunnerId } = {},
  ) {
    const settings = await getSettings();
    if (!settings?.connectionToken) {
      throw new AiApplyHttpError('Connect the extension with a token from Linear Jobs.', 401);
    }
    const headers = {
      Accept: 'application/json',
      ...clientHeaders,
      Authorization: `Bearer ${settings.connectionToken}`,
    };
    if (scopedRunnerId) headers['X-AI-Apply-Runner-Id'] = scopedRunnerId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(`${settings.apiBase}${AI_APPLY_API_PREFIX}${path}`, {
        method,
        credentials: 'omit',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timing.requestTimeoutMs),
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new AiApplyHttpError(
        timedOut ? 'Linear Jobs API request timed out.' : 'Linear Jobs API request failed.',
        timedOut ? 408 : 0,
      );
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok && !allow.includes(response.status)) {
      throw await failedResponse(response, data, settings);
    }
    return { status: response.status, data };
  }

  /**
   * Run-scoped call. POST bodies carry this install's runner id, which must
   * still hold the run's lease. 409 means the run was canceled in the web app
   * or another runner took it over; a dropped or 5xx call is retried.
   */
  async function runRequest(ctx, path, options = {}) {
    const scopedRunnerId = ctx.runnerId || (await runnerId());
    const body =
      options.method === 'POST' && aiApplyIsRecord(options.body)
        ? { ...options.body, runnerId: scopedRunnerId }
        : options.body;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await request(`/ai-apply/runs/${encodeURIComponent(ctx.runId)}${path}`, {
          ...options,
          body,
          runnerId: scopedRunnerId,
          allow: [...(options.allow || []), 409],
        });
        if (result.status === 409 && result.data?.code === 'review_required') {
          // Review before submit: the server holds the run until the user approves its answers.
          ctx.reviewRequired = true;
          throw new AiApplyStop('review');
        }
        if (result.status === 409) {
          ctx.canceled = true;
          throw new AiApplyStop('canceled');
        }
        return result;
      } catch (error) {
        if (error instanceof AiApplyStop || attempt >= timing.requestRetries) throw error;
        if (!aiApplyRetryableStatus(Number(error?.status ?? -1))) throw error;
        await sleep(timing.retryLongMs * (attempt + 1));
      }
    }
  }

  async function fetchStatus() {
    const { data } = await request('/ai-apply/status');
    const body = aiApplyIsRecord(data) ? data : {};
    const mode = body.mode === 'auto' || body.mode === 'hybrid' ? body.mode : 'manual';
    const status = {
      entitled: body.entitled !== false,
      enabled: body.enabled === true,
      mode,
      queued: Math.max(0, Number(body.queued) || 0),
      needsUser: Math.max(0, Number(body.needsUser) || 0),
      checkedAt: new Date(now()).toISOString(),
    };
    const proRestored = status.entitled && (await readState()).pauseReason === 'pro';
    await writeState({
      lastStatus: status,
      ...(proRestored ? { pauseReason: '', pausedUntil: 0 } : {}),
    });
    return status;
  }

  /**
   * Resolves to a settled answer (`{ status, run }`, truthy) once the server
   * answered, or `false` while the report is still pending for the next tick.
   * `status` 409 means the server refused it (canceled or taken over).
   */
  async function postFinish(runId, finishBody, last) {
    const body = { ...finishBody, runnerId: finishBody.runnerId || (await runnerId()) };
    await writeState({ pendingFinish: { runId, body }, ...(last ? { last } : {}) });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const { status, data } = await request(
          `/ai-apply/runs/${encodeURIComponent(runId)}/finish`,
          {
            method: 'POST',
            body,
            allow: [409],
          },
        );
        const state = await readState();
        if (state.pendingFinish?.runId === runId) await writeState({ pendingFinish: null });
        const run = aiApplyIsRecord(data?.run) ? data.run : null;
        // The server requeues an interrupted run that never reached Submit.
        if (last && run?.status === 'queued')
          await writeState({ last: { ...last, outcome: 'requeued' } });
        return { status, run };
      } catch (error) {
        const status = Number(error?.status || 0);
        // No 4xx answer (a revoked token's 401, any 403, a gone run) can ever be
        // delivered: the server lease expires instead, and Disconnect stays possible.
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          const state = await readState();
          if (state.pendingFinish?.runId === runId) await writeState({ pendingFinish: null });
          return { status, run: null };
        }
        if (attempt < 2) await sleep(timing.finishRetryMs * (attempt + 1));
      }
    }
    // Delivered on the next tick so the server is never left with a dangling lease.
    await writeState({ pendingFinish: { runId, body } });
    return false;
  }

  async function sendEvent(ctx, step, detail, providers = [], required = false) {
    ctx.eventInFlight = (ctx.eventInFlight || 0) + 1;
    const tab = ctx.tabId ? await tabs.currentTab(ctx) : null;
    const cleanUrl = aiApplyPageUrl(tab?.url);
    ctx.stepText = aiApplyText(detail, 160);
    ctx.lastStep = step;
    ctx.lastEventAt = now();
    try {
      try {
        const { data } = await runRequest(ctx, '/events', {
          method: 'POST',
          body: {
            step,
            detail: aiApplyText(detail, 200),
            url: cleanUrl,
            ...(providers.length ? { providers } : {}),
            // The server withheld a letter AI wrote; it asks for approval unless
            // the forms this run filled had no place for one.
            ...(step === 'submit' &&
            ctx.packet?.policy?.coverLetterHeld === true &&
            typeof ctx.coverLetterField === 'boolean'
              ? { coverLetterField: ctx.coverLetterField }
              : {}),
          },
        });
        ctx.lastEventAt = now();
        ctx.lastStep = step;
        if (typeof data?.leaseExpiresAt === 'string') ctx.leaseExpiresAt = data.leaseExpiresAt;
      } catch (error) {
        // A token without apply:run must stop the run at once, even from the
        // background heartbeat whose own error nobody awaits.
        if (aiApplyIsScopeError(error)) ctx.scopeDenied = error;
        if (error instanceof AiApplyStop || required || ctx.scopeDenied) throw error;
        // A missed event costs one heartbeat; the next event or heartbeat catches up.
      }
      await tabs.recordRecentEvent(ctx, step, detail, cleanUrl);
      await tabs.persistActive(ctx);
    } finally {
      ctx.eventInFlight = Math.max(0, (ctx.eventInFlight || 1) - 1);
    }
  }

  async function heartbeat(ctx) {
    if (
      ctx.finished ||
      ctx.canceled ||
      ctx.closedByUser ||
      ctx.stopRequested ||
      now() > ctx.deadline ||
      ctx.heartbeatBusy ||
      ctx.eventInFlight > 0
    )
      return;
    await tabs.keepAlive();
    if (
      ctx.finished ||
      ctx.canceled ||
      ctx.closedByUser ||
      ctx.stopRequested ||
      now() > ctx.deadline ||
      now() - ctx.lastEventAt < timing.heartbeatMs
    )
      return;
    ctx.heartbeatBusy = true;
    try {
      await sendEvent(
        ctx,
        ctx.lastStep || 'open',
        ctx.stepText || 'Still working on this application',
      );
    } finally {
      ctx.heartbeatBusy = false;
    }
  }

  async function checkpoint(ctx) {
    tabs.assertLive(ctx);
    await heartbeat(ctx);
  }

  async function finish(ctx, rawOutcome, rawReason = '', confirmation = '', meta = {}) {
    if (ctx.finished) return;
    ctx.finished = true;
    // Once Submit was clicked, only a confirmed submission is certain: anything
    // else may have gone through, so the user checks before anything is retried.
    const uncertain = ctx.submitClicked === true && rawOutcome !== 'submitted';
    const outcome = uncertain ? 'needs_user' : rawOutcome;
    const reason = uncertain ? 'uncertain-submit' : rawReason;
    const confirmationUrl = aiApplyPageUrl(meta?.url || ctx.inspectedHref || '');
    const confirmationSnippet = aiApplyText(meta?.snippet || confirmation, 500);
    const body = {
      outcome,
      reason: aiApplyText(reason, 300),
      confirmation: aiApplyText(confirmation, 500),
      ...(meta?.missingFile && !uncertain ? { missingFile: meta.missingFile } : {}),
      ...(outcome === 'submitted' && confirmationUrl ? { confirmationUrl } : {}),
      ...(outcome === 'submitted' && confirmationSnippet ? { confirmationSnippet } : {}),
    };
    const answer = await postFinish(ctx.runId, body, {
      runId: ctx.runId,
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      outcome,
      reason: body.reason,
      at: new Date(now()).toISOString(),
    });
    await tabs.recordRecentEvent(ctx, outcome, body.reason || `Run finished: ${outcome}`);
    if (outcome !== 'needs_user') {
      await tabs.clearNeedsUser({ runId: ctx.runId });
    }
    if (ctx.tabId) {
      const hudReason =
        outcome === 'needs_user' && ctx.takenOverByUser ? 'taken-over' : body.reason;
      tabs.notifyTabHud(
        ctx.tabId,
        tabs.buildHud(ctx, outcome === 'needs_user' ? 'needs_user' : 'done', hudReason),
      );
    }
    return answer;
  }

  async function handOff(ctx, reason, step, detail, meta = {}) {
    await sendEvent(ctx, step, detail);
    await finish(ctx, 'needs_user', reason, '', meta);
    await tabs.focusTab(ctx);
    await tabs.notifyNeedsUser(ctx, '', reason);
    throw new AiApplyStop('handoff');
  }

  // The tab stays as it is, unsubmitted, while the user reviews in Linear Jobs.
  async function holdForReview(ctx, message) {
    await tabs.recordRecentEvent(
      ctx,
      'review',
      'Waiting for you to approve the answers in Linear Jobs',
    );
    await finish(ctx, 'needs_user', AI_APPLY_REVIEW_REASON, '').catch(() => {});
    await tabs.notifyNeedsUser(ctx, message, AI_APPLY_REVIEW_REASON);
    throw new AiApplyStop('handoff');
  }

  async function finishFailed(ctx, reason, detail) {
    if (ctx.submitClicked) await handOff(ctx, 'uncertain-submit', 'error', detail);
    await sendEvent(ctx, 'error', detail);
    await finish(ctx, 'failed', reason, '');
    await tabs.closeTab(ctx);
    throw new AiApplyStop('finished');
  }

  async function finishSubmitted(ctx, confirmation, meta = {}) {
    // A lapsed lease (409 on the confirm event) must not lose a confirmed
    // submission: the server still accepts a late `submitted` finish from this
    // runner and charges it once. Only a refused finish means canceled.
    let lateConfirm = false;
    try {
      await sendEvent(ctx, 'confirm', 'Application submitted');
    } catch (error) {
      if (!(error instanceof AiApplyStop && error.kind === 'canceled')) throw error;
      lateConfirm = true;
      ctx.canceled = false;
    }
    await attachments.captureProof(ctx, 'confirmation');
    const answer = await finish(
      ctx,
      'submitted',
      '',
      confirmation || 'Application submitted',
      meta,
    );
    if (lateConfirm && answer?.status === 409) {
      ctx.canceled = true;
      throw new AiApplyStop('canceled');
    }
    if (onSubmitted) {
      await Promise.resolve(
        onSubmitted({ runId: ctx.runId, title: jobTitle(ctx), company: jobCompany(ctx) }),
      ).catch(() => {});
    }
    await tabs.closeTab(ctx);
    throw new AiApplyStop('finished');
  }

  async function beginTransition(ctx) {
    if (ctx.pages >= ctx.maxPages) {
      await finishFailed(ctx, 'max-pages', `Stopped after ${ctx.maxPages} pages`);
    }
    ctx.pages += 1;
    ctx.lastActionAt = now();
  }

  return {
    jobTitle,
    jobCompany,
    siteLabel,
    profileOf,
    coverLetterOf,
    request,
    runRequest,
    fetchStatus,
    postFinish,
    publicActive: tabs.publicActive,
    persistActive: tabs.persistActive,
    buildHud: tabs.buildHud,
    notifyTabHud: tabs.notifyTabHud,
    keepAlive: tabs.keepAlive,
    setRunBadge: tabs.setRunBadge,
    assertLive: tabs.assertLive,
    checkpoint,
    tabMissing: tabs.tabMissing,
    markClosed: tabs.markClosed,
    currentTab: tabs.currentTab,
    waitForTab: tabs.waitForTab,
    navigate: tabs.navigate,
    closeTab: tabs.closeTab,
    focusTab: tabs.focusTab,
    focusTabTarget: tabs.focusTabTarget,
    notifyNeedsUser: tabs.notifyNeedsUser,
    clearNeedsUser: tabs.clearNeedsUser,
    sendEvent,
    heartbeat,
    finish,
    handOff,
    finishFailed,
    finishSubmitted,
    holdForReview,
    captureProof: attachments.captureProof,
    beginTransition,
    photoFile: attachments.photoFile,
    resumeFile: attachments.resumeFile,
  };
}
