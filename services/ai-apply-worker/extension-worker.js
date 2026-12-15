import { createAiApplyRunner, AI_APPLY_STATE_KEY, AI_APPLY_NOTIFICATION_PREFIX } from './ai-apply.js';

const runner = createAiApplyRunner({
  getSettings: async () => (await chrome.storage.session.get('settings')).settings,
  timing: { maxRunsPerTick: 1 },
});
const reviewedRunKey = `${AI_APPLY_STATE_KEY}:reviewed-run`;
let stopping = false;
chrome.tabs.onRemoved.addListener(runner.handleTabRemoved);
chrome.tabs.onCreated.addListener(runner.handleTabCreated);

async function reviewState() {
  const local = await chrome.storage.local.get([AI_APPLY_STATE_KEY, reviewedRunKey]);
  const state = local[AI_APPLY_STATE_KEY] || {};
  const reviewRunId = state.last?.outcome === 'needs_user' ? state.last.runId : null;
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
  };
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
      await runner.setEnabled(false).catch(() => {});
      if (!stopping) tickError = await tick();
      review = await reviewState();
    }
    if (!review.pendingFinish && review.reviewRunId) {
      await chrome.storage.local.set({ [reviewedRunKey]: review.reviewRunId });
      await closeReviewedNeedsUserTabs(review.reviewRunId);
    }
  }

  let review = await reviewState();
  if (!stopping && (command === 'tick' || command === 'resume')) {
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
    if (review.halted && review.enabled) await runner.setEnabled(false).catch(() => {});
  }
  const state = await runner.getState();
  return {
    enabled: state.enabled,
    busy: runner.isBusy(),
    halted: review.halted,
    outcome: state.last?.outcome || null,
    runId: state.last?.runId || null,
    error: state.error || null,
    tickError,
  };
};
