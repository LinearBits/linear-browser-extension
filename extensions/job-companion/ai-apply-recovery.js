// Run conclusion, crash recovery, queue claiming, and alarm draining for AI Apply.
import {
  AI_APPLY_ALARM_NAME,
  AI_APPLY_NOTIF_PREFIX,
  AI_APPLY_RUN_ID,
  AiApplyStop,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplySafeMessage,
  aiApplySameRegistrableDomain,
  aiApplyStageInfo,
  aiApplyText,
} from './ai-apply-helpers.js';

export function createAiApplyRecovery({
  api,
  timing,
  now,
  transport,
  readState,
  writeState,
  runnerId,
  getCurrent,
  getSettings,
  inspect,
  runClaimed,
  clearAlarm,
  hasPermission,
}) {
  const {
    jobTitle,
    jobCompany,
    request,
    fetchStatus,
    postFinish,
    tabMissing,
    waitForTab,
    closeTab,
    focusTab,
    focusTabTarget,
    notifyNeedsUser,
    clearNeedsUser,
    sendEvent,
    finish,
    finishSubmitted,
  } = transport;

  // After Submit the tab may hold the only proof of a submission: it stays
  // open and in front, and finish() reports needs_user / uncertain-submit.
  async function releaseTab(ctx) {
    if (!ctx.submitClicked) {
      await closeTab(ctx);
      return;
    }
    if (ctx.closedByUser || (await tabMissing(ctx))) return;
    await focusTab(ctx);
    await notifyNeedsUser(ctx);
  }

  // Endings the server cannot be told about: a cancel (409) or a token that
  // lost apply:run (every run route answers 403).
  async function concludeLocally(ctx, outcome, reason) {
    await releaseTab(ctx);
    if (!ctx.submitClicked) {
      await clearNeedsUser({ runId: ctx.runId });
    }
    await writeState({
      last: {
        runId: ctx.runId,
        title: jobTitle(ctx),
        company: jobCompany(ctx),
        outcome: ctx.submitClicked ? 'needs_user' : outcome,
        reason: ctx.submitClicked ? 'uncertain-submit' : reason,
        at: new Date(now()).toISOString(),
      },
    });
  }

  // A 409 after Submit (a heartbeat or progress event after the lease lapsed)
  // must not lose a submission the page already confirms: look once more,
  // within one page step, and report it late; finishSubmitted() treats a
  // refused late finish as canceled.
  async function reportLateSubmission(ctx) {
    if (!ctx.submitClicked || ctx.finished || ctx.closedByUser) return false;
    ctx.canceled = false;
    ctx.deadline = now() + timing.tabLoadTimeoutMs;
    try {
      await waitForTab(ctx);
      const state = await inspect(ctx);
      if (state.kind !== 'confirmation') return false;
      await finishSubmitted(ctx, state.confirmation, {
        url: state.url || '',
        snippet: state.confirmation || state.title || '',
      });
      return false;
    } catch (error) {
      return error instanceof AiApplyStop && error.kind === 'finished';
    } finally {
      ctx.canceled = !ctx.finished || ctx.canceled;
    }
  }

  async function conclude(ctx, error) {
    const kind = error instanceof AiApplyStop ? error.kind : 'error';
    if (kind === 'handoff' || kind === 'finished') return;
    try {
      if (aiApplyIsScopeError(error)) {
        await concludeLocally(ctx, 'canceled', 'scope');
        return;
      }
      if (kind === 'canceled') {
        if (await reportLateSubmission(ctx)) return;
        await concludeLocally(ctx, 'canceled', '');
        return;
      }
      if (kind === 'closed') {
        await finish(ctx, 'failed', 'closed', '');
        return;
      }
      if (kind === 'stopped') {
        if (ctx.takenOverByUser) {
          await sendEvent(
            ctx,
            ctx.lastStep || 'review',
            'You took over this application in Chrome',
          );
          ctx.stepText = 'You took over — review and submit when ready';
          await finish(ctx, 'needs_user', 'stopped', '');
          if (ctx.submitClicked) {
            await releaseTab(ctx);
          } else {
            await notifyNeedsUser(
              ctx,
              'You took over this application in Chrome — review and submit when ready.',
              'taken-over',
            );
          }
          return;
        }
        await sendEvent(ctx, 'error', 'AI Apply was turned off in the extension');
        await finish(ctx, 'needs_user', 'stopped', '');
        if (ctx.submitClicked) await releaseTab(ctx);
        return;
      }
      if (kind === 'timeout') {
        await sendEvent(ctx, 'error', 'Stopped at the 8-minute limit');
        await finish(ctx, 'failed', 'timeout', '');
        await releaseTab(ctx);
        return;
      }
      await sendEvent(ctx, 'error', aiApplySafeMessage(error?.message) || 'Unexpected error');
      await finish(ctx, 'failed', 'error', '');
      await releaseTab(ctx);
    } catch (inner) {
      if (inner instanceof AiApplyStop && inner.kind === 'canceled') await releaseTab(ctx);
      else if (aiApplyIsScopeError(inner)) await concludeLocally(ctx, 'canceled', 'scope');
    }
  }

  // After a browser restart Chrome can hand the saved tab id to one of the person's own tabs:
  // close it only while it still shows the site this run was on.
  async function closeLeftTab(active) {
    const origins = Array.isArray(active.allowedOrigins) ? active.allowedOrigins : [];
    try {
      const { url } = await api.tabs.get(active.tabId);
      if (origins.length && !aiApplySameRegistrableDomain(new URL(url).hostname, origins)) return;
      await api.tabs.remove(active.tabId);
    } catch {
      // Already closed, or no page to tell it by.
    }
  }

  async function recoverInterrupted() {
    const state = await readState();
    if (state.pendingFinish?.runId && aiApplyIsRecord(state.pendingFinish.body)) {
      if (!(await postFinish(state.pendingFinish.runId, state.pendingFinish.body))) return false;
      if (state.active?.runId === state.pendingFinish.runId) {
        if (
          state.active.tabId &&
          state.pendingFinish.body.outcome !== 'needs_user' &&
          state.active.submitClicked !== true
        ) {
          await closeLeftTab(state.active);
        }
        await writeState({ active: null });
        return true;
      }
    }
    if (!getCurrent() && aiApplyIsRecord(state.active) && state.active.runId) {
      // The service worker restarted mid-run. If Submit was already clicked or confirming,
      // keep the tab open and hand off as uncertain-submit instead of closing confirmation proof.
      const active = state.active;
      const uncertainSubmit =
        active.submitClicked === true ||
        active.stepKind === 'submit' ||
        active.stepKind === 'confirm';
      await writeState({ active: null });
      if (uncertainSubmit) {
        if (active.tabId) {
          const prevNeedsUser = aiApplyIsRecord(state.needsUser) ? state.needsUser : {};
          const prevNeedsUserHud = aiApplyIsRecord(state.needsUserHud) ? state.needsUserHud : {};
          const notifId = `${AI_APPLY_NOTIF_PREFIX}${active.runId}`;
          const hudStage = aiApplyStageInfo(active.stepKind || 'submit');
          await writeState({
            needsUser: {
              ...prevNeedsUser,
              [notifId]: {
                tabId: active.tabId,
                windowId: active.windowId || 0,
                allowedOrigins: Array.isArray(active.allowedOrigins) ? active.allowedOrigins : [],
              },
            },
            needsUserHud: {
              ...prevNeedsUserHud,
              [String(active.runId)]: {
                state: 'needs_user',
                runId: String(active.runId),
                title: aiApplyText(active.title, 120) || 'Application',
                company: aiApplyText(active.company, 120) || 'Employer',
                step: 'Check this tab to confirm whether it submitted',
                stepKind: aiApplyText(active.stepKind, 32) || 'submit',
                stageIndex: hudStage.index,
                stageLabel: hudStage.label,
                totalStages: 5,
                filledCount: 0,
                reason: 'uncertain-submit',
                tabId: active.tabId,
              },
            },
          }).catch(() => {});
          await focusTabTarget({ tabId: active.tabId, windowId: active.windowId || 0 });
        }
        return postFinish(
          String(active.runId),
          {
            outcome: 'needs_user',
            reason: 'uncertain-submit',
            confirmation: '',
          },
          {
            runId: String(active.runId),
            title: active.title || 'this job',
            company: active.company || 'the employer',
            outcome: 'needs_user',
            reason: 'uncertain-submit',
            at: new Date(now()).toISOString(),
          },
        );
      }
      if (active.tabId) await closeLeftTab(active);
      const answer = await postFinish(String(active.runId), {
        outcome: 'failed',
        reason: 'interrupted',
        confirmation: '',
      });
      // Nothing was submitted, so the server puts the run back in the queue.
      if (answer?.run?.status === 'queued') {
        await writeState({
          last: {
            runId: String(active.runId),
            title: active.title || 'this job',
            company: active.company || 'the employer',
            outcome: 'requeued',
            reason: 'interrupted',
            at: new Date(now()).toISOString(),
          },
        });
      }
      return answer;
    }
    return true;
  }

  async function claim() {
    const id = await runnerId();
    const result = await request('/ai-apply/claim', {
      method: 'POST',
      body: { runnerId: id },
      allow: [402],
    });
    if (result.status === 204) return null;
    if (result.status === 402) {
      const errMsg = String(result.data?.detail || result.data?.error || result.data?.title || '');
      const proRequired = /upgrade required|not included in your plan/i.test(errMsg);
      await writeState({
        pausedUntil: now() + timing.creditPauseMs,
        pauseReason: proRequired ? 'pro' : 'credits',
      });
      return null;
    }
    const hold = result.data?.hold;
    if (aiApplyIsRecord(hold)) {
      // Server-side pacing: the candidate's limits or the employer's rate.
      const seconds = Math.min(
        timing.pacingPauseMaxMs / 1000,
        Math.max(timing.pacingPauseMinMs / 1000, Number(hold.retryAfterSeconds) || 0),
      );
      await writeState({
        pausedUntil: now() + seconds * 1000,
        pauseReason: 'pacing',
        pauseHold: aiApplyText(hold.reason, 40),
      });
      return null;
    }
    const run = result.data?.run;
    const packet = result.data?.packet;
    if (!aiApplyIsRecord(run) || !AI_APPLY_RUN_ID.test(String(run.id || ''))) return null;
    if (!aiApplyIsRecord(packet)) {
      await postFinish(String(run.id), {
        outcome: 'failed',
        reason: 'invalid-packet',
        confirmation: '',
      });
      return null;
    }
    return { run, packet };
  }

  async function drain() {
    if (!(await recoverInterrupted())) return;
    const settled = await readState();
    if (settled.enabled !== true && !settled.pendingFinish) await clearAlarm();
    const tickStartedAt = now();
    const maxTickMs = Number(timing.maxTickMs) > 0 ? Number(timing.maxTickMs) : 3 * 60 * 1000;
    let ranInTick = 0;
    let lastKnownQueued = 0;
    for (let index = 0; index < timing.maxRunsPerTick; index += 1) {
      if (index > 0 && now() - tickStartedAt >= maxTickMs) {
        break;
      }
      const state = await readState();
      if (state.pendingFinish) return;
      if (state.enabled !== true || getCurrent()) return;
      if (Number(state.pausedUntil) > now()) return;
      const settings = await getSettings();
      if (!settings?.connectionToken) return;
      if (!(await hasPermission())) return;
      const status = await fetchStatus();
      lastKnownQueued = Number(status.queued) || 0;
      if (status.entitled === false) {
        await writeState({
          enabled: false,
          pausedUntil: now() + timing.creditPauseMs,
          pauseReason: 'pro',
        });
        return;
      }
      if (!status.enabled || status.queued <= 0) return;
      const claimed = await claim();
      if (!claimed) return;
      ranInTick += 1;
      lastKnownQueued = Math.max(0, lastKnownQueued - 1);
      await runClaimed(claimed.run, claimed.packet, settings);
    }
    // Keep each alarm tick within MV3's 5-min SW ceiling and schedule the next wake for remaining queue.
    if (ranInTick > 0 && lastKnownQueued > 0) {
      const latest = await readState();
      if (
        latest.enabled === true &&
        !latest.pendingFinish &&
        !(Number(latest.pausedUntil) > now())
      ) {
        api.alarms?.create?.(AI_APPLY_ALARM_NAME, {
          when: now() + 5_000,
          periodInMinutes: 1,
        });
      }
    }
  }

  return { conclude, drain };
}
