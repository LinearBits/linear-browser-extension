import { createAiApplyRunner, AI_APPLY_STATE_KEY, AI_APPLY_NOTIFICATION_PREFIX } from './ai-apply.js';
import { aiApplyHandOffText } from './ai-apply-controls.js';

const WORKER_AUTH_FAILURE_KEY = `${AI_APPLY_STATE_KEY}:auth-failure`;
// Ended in Linear Jobs, not in this invisible browser: nothing for the operator to resume.
const WEB_HANDLED_REASONS = new Set(['review-before-submit']);

const runner = createAiApplyRunner({
  getSettings: async () => (await chrome.storage.session.get('settings')).settings,
  timing: { maxRunsPerTick: 1 },
  surface: 'worker',
  clientHeaders: {
    'X-Companion-Version': chrome.runtime.getManifest?.()?.version || '0.0.0',
    'X-Companion-Build': 'worker',
  },
  onAuthFailure: (_settings, code) =>
    chrome.storage.local.set({ [WORKER_AUTH_FAILURE_KEY]: String(code || 'connection_required') }),
});
const reviewedRunKey = `${AI_APPLY_STATE_KEY}:reviewed-run`;
let stopping = false;
chrome.tabs.onRemoved.addListener(runner.handleTabRemoved);
chrome.tabs.onCreated.addListener(runner.handleTabCreated);

async function reviewState() {
  const local = await chrome.storage.local.get([AI_APPLY_STATE_KEY, reviewedRunKey]);
  const state = local[AI_APPLY_STATE_KEY] || {};
  const reviewRunId =
    state.last?.outcome === 'needs_user' && !WEB_HANDLED_REASONS.has(state.last.reason)
      ? state.last.runId
      : null;
  const needsReview = Boolean(reviewRunId && reviewRunId !== local[reviewedRunKey]);
  const pausedUntil = Number(state.pausedUntil) > Date.now() ? Number(state.pausedUntil) : 0;
  // Only halt automatic ticks for unreviewed needs_user runs; retryable pendingFinish for
  // submitted/failed runs must be allowed to flush via tick() -> recoverInterrupted().
  const halted = needsReview;
  return {
    enabled: state.enabled === true,
    pendingFinish: state.pendingFinish,
    reviewRunId,
    needsReview,
    halted,
    pausedUntil,
    needsUser: state.needsUser && typeof state.needsUser === 'object' ? state.needsUser : {},
    pauseReason: state.enabled !== true && ['update', 'scope'].includes(state.pauseReason) ? state.pauseReason : '',
  };
}

// A restarted worker (updated, or with a new token) tries again once.
async function clearRestartablePause() {
  const local = await chrome.storage.local.get(AI_APPLY_STATE_KEY);
  const state = local[AI_APPLY_STATE_KEY];
  if (!state || !['update', 'scope'].includes(state.pauseReason)) return;
  await chrome.storage.local.set({ [AI_APPLY_STATE_KEY]: { ...state, pauseReason: '', requiredVersion: '' } });
}

// The runner keeps a review-before-submit tab for a person; here nobody sees it.
async function closeWebHandledTabs() {
  const local = await chrome.storage.local.get(AI_APPLY_STATE_KEY);
  const state = local[AI_APPLY_STATE_KEY] || {};
  if (state.last?.outcome !== 'needs_user' || !WEB_HANDLED_REASONS.has(state.last.reason)) return;
  const key = `${AI_APPLY_NOTIFICATION_PREFIX}${state.last.runId}`;
  const entry = state.needsUser?.[key];
  if (!entry?.tabId) return;
  await chrome.tabs.remove(entry.tabId).catch(() => {});
  const needsUser = { ...state.needsUser };
  delete needsUser[key];
  await chrome.storage.local.set({ [AI_APPLY_STATE_KEY]: { ...state, needsUser } }).catch(() => {});
}

function statusMessage(state, review, authFailure) {
  if (authFailure) return aiApplyHandOffText('reconnect', { surface: 'worker' });
  if (review.pauseReason) return aiApplyHandOffText(review.pauseReason, { surface: 'worker' });
  if (state.last?.outcome !== 'needs_user') return null;
  return aiApplyHandOffText(state.last.reason, {
    surface: 'worker',
    title: state.last.title || 'this job',
    company: state.last.company || 'the employer',
  });
}

async function closeReviewedNeedsUserTabs(reviewRunId) {
  const local = await chrome.storage.local.get(AI_APPLY_STATE_KEY);
  const state = local[AI_APPLY_STATE_KEY] || {};
  const needsUser = state.needsUser && typeof state.needsUser === 'object' ? { ...state.needsUser } : {};
  const targetKey = reviewRunId ? `${AI_APPLY_NOTIFICATION_PREFIX}${reviewRunId}` : '';
  const tabIds = [];
  if (targetKey && needsUser[targetKey]?.tabId) {
    tabIds.push(needsUser[targetKey].tabId);
    delete needsUser[targetKey];
  } else {
    for (const [key, entry] of Object.entries(needsUser)) {
      if (entry?.tabId) tabIds.push(entry.tabId);
      delete needsUser[key];
    }
  }
  await Promise.all(tabIds.map((tabId) => chrome.tabs.remove(tabId).catch(() => {})));
  if (tabIds.length > 0) {
    await chrome.storage.local.set({
      [AI_APPLY_STATE_KEY]: { ...state, needsUser },
    }).catch(() => {});
  }
}

// The extension's own callers drop a failed tick; rethrown here it ended the worker process on one
// API blip. Reported without the message so the log never carries page or form text.
async function tick() {
  try {
    await runner.tick();
    return null;
  } catch (error) {
    const status = Number(error?.status);
    return status > 0 ? `Runner tick failed (HTTP ${status}); retrying.` : 'Runner tick failed; retrying.';
  }
}

globalThis.workerControl = async (command, settings) => {
  if (command === 'configure') {
    const previous = (await chrome.storage.session.get('settings')).settings;
    if (previous?.connectionToken !== settings?.connectionToken) {
      await chrome.storage.local.remove(WORKER_AUTH_FAILURE_KEY);
    }
    if (!previous) await clearRestartablePause();
    await chrome.storage.session.set({ settings });
    return;
  }
  if (command === 'stop') {
    stopping = true;
    return runner.setEnabled(false, { drainMs: 5_000 });
  }

  let tickError = null;
  if (command === 'resume' && !stopping) {
    let review = await reviewState();
    if (review.pendingFinish) {
      await runner.setEnabled(false, { runImmediately: false }).catch(() => {});
      if (!stopping) tickError = await tick();
      review = await reviewState();
    }
    if (!review.pendingFinish && review.reviewRunId) {
      await chrome.storage.local.set({ [reviewedRunKey]: review.reviewRunId });
      await closeReviewedNeedsUserTabs(review.reviewRunId);
    }
  }

  let review = await reviewState();
  const authFailure = (await chrome.storage.local.get(WORKER_AUTH_FAILURE_KEY))[WORKER_AUTH_FAILURE_KEY] || '';
  if (!stopping && (command === 'tick' || command === 'resume') && !review.pauseReason && !authFailure) {
    await closeWebHandledTabs();
    if (!review.halted) {
      if (review.pendingFinish) {
        // Flush pending submitted/failed finish reports before checking pausedUntil or enabling claims.
        tickError = (await tick()) ?? tickError;
        review = await reviewState();
      }
      if (!stopping && !review.halted && !review.pendingFinish && !review.pausedUntil) {
        let readyToTick = review.enabled;
        if (!readyToTick) {
          try {
            await runner.setEnabled(true, { runImmediately: false });
            readyToTick = true;
          } catch (error) {
            const status = Number(error?.status);
            tickError =
              status > 0
                ? `Runner enable failed (HTTP ${status}); retrying.`
                : 'Runner enable failed; retrying.';
          }
        }
        if (stopping) {
          await runner.setEnabled(false).catch(() => {});
        } else if (readyToTick) {
          tickError = (await tick()) ?? tickError;
        }
        review = await reviewState();
      }
    }
    if (review.halted && review.enabled) {
      await runner.setEnabled(false, { runImmediately: false }).catch(() => {});
    }
  }
  const state = await runner.getState();
  const currentAuthFailure =
    (await chrome.storage.local.get(WORKER_AUTH_FAILURE_KEY))[WORKER_AUTH_FAILURE_KEY] || '';
  return {
    enabled: state.enabled,
    busy: runner.isBusy(),
    halted: review.halted,
    outcome: state.last?.outcome || null,
    reason: state.last?.reason || null,
    runId: state.last?.runId || null,
    pauseReason: currentAuthFailure ? 'reconnect' : state.pauseReason || null,
    message: statusMessage(state, await reviewState(), currentAuthFailure),
    error: state.error || null,
    tickError,
  };
};
