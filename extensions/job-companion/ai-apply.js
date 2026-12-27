// AI Apply runner. When the user turns it on, it claims queued runs from Linear
// Job one at a time, drives a background tab through the employer's apply flow
// with the page routine (ai-apply-page.js) plus the shared autofill (fill.js),
// and reports every step, account, verification and outcome to the server.
//
// scripts/build.mjs concatenates this file into the classic service-worker
// bundle, so every top-level name carries an aiApply / AI_APPLY prefix.

import {
  AI_APPLY_ALARM_NAME,
  AI_APPLY_DEFAULT_TIMING_VALUES,
  AI_APPLY_HOST_PERMISSION_ORIGIN,
  AI_APPLY_NOTIF_PREFIX,
  AI_APPLY_STATE_STORAGE_KEY,
  aiApplyClampInt,
  aiApplyHttpsUrl,
  aiApplyIsJobBoardHost,
  aiApplyIsJobBoardUrl,
  aiApplyIsLoopbackUrl,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplyIsUpgradeError,
  aiApplyText,
  aiApplyUuid,
  createAiApplyTransport,
} from './ai-apply-helpers.js';
import { aiApplyCaptureRunTab, aiApplyProofAllowed } from './ai-apply-controls.js';
import { createAiApplyAuthSteps } from './ai-apply-auth.js';
import { createAiApplyFormSteps } from './ai-apply-form.js';
import { createAiApplyPageDriver } from './ai-apply-page-driver.js';
import { createAiApplyRecovery } from './ai-apply-recovery.js';
import { createAiApplySurface } from './ai-apply-surface.js';

export const AI_APPLY_ALARM = AI_APPLY_ALARM_NAME;
export const AI_APPLY_STATE_KEY = AI_APPLY_STATE_STORAGE_KEY;
export const AI_APPLY_HOST_PERMISSION = AI_APPLY_HOST_PERMISSION_ORIGIN;
export const AI_APPLY_NOTIFICATION_PREFIX = AI_APPLY_NOTIF_PREFIX;
export const AI_APPLY_DEFAULT_TIMING = AI_APPLY_DEFAULT_TIMING_VALUES;

/**
 * @param {object} deps
 * @param {object} deps.extensionApi chrome.* (or a test double)
 * @param {() => Promise<{apiBase: string, appBase: string, connectionToken: string}>} deps.getSettings
 * @param {() => Promise<Array>} [deps.getCustomFieldRules]
 * @param {() => Promise<string[]|null>} [deps.getGrantedScopes] the connection's token scopes, when known
 * @param {Record<string,string>} [deps.clientHeaders] X-Companion-Version / X-Companion-Build for every API call
 * @param {(settings: object, code: string) => unknown} [deps.onAuthFailure] called on a 401
 * @param {'extension'|'worker'} [deps.surface] where hand-off text is read
 * @param {(run: {outcome: string, reason: string, applyUrl: string, atsProvider: string}) => unknown} [deps.onRunEnded]
 *   called once a claimed run has ended, with its outcome and the page it ran on
 * @param {object} [deps.timing] overrides for AI_APPLY_DEFAULT_TIMING
 */
export function createAiApplyRunner(deps = {}) {
  const api = deps.extensionApi || globalThis.chrome;
  const timing = {
    ...AI_APPLY_DEFAULT_TIMING,
    ...(aiApplyIsRecord(deps.timing) ? deps.timing : {}),
  };
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const sleep =
    typeof deps.sleep === 'function'
      ? deps.sleep
      : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const getSettings = deps.getSettings;
  const getCustomFieldRules =
    typeof deps.getCustomFieldRules === 'function' ? deps.getCustomFieldRules : async () => [];
  const onSubmitted = typeof deps.onSubmitted === 'function' ? deps.onSubmitted : null;
  const onRunEnded = typeof deps.onRunEnded === 'function' ? deps.onRunEnded : null;
  const getGrantedScopes =
    typeof deps.getGrantedScopes === 'function' ? deps.getGrantedScopes : async () => null;
  const clientHeaders = aiApplyIsRecord(deps.clientHeaders) ? deps.clientHeaders : {};
  const surface = deps.surface === 'worker' ? 'worker' : 'extension';
  let current = null;
  let tickPromise = null;
  // Bumped by every on/off request: the latest one wins over a slower, earlier one.
  let toggleGeneration = 0;
  let writeChain = Promise.resolve();

  // ------------------------------------------------------------ local state
  async function readState() {
    const stored = await api.storage.local.get(AI_APPLY_STATE_KEY);
    return aiApplyIsRecord(stored?.[AI_APPLY_STATE_KEY]) ? stored[AI_APPLY_STATE_KEY] : {};
  }

  // Serialized so a heartbeat's write never reverts a concurrent finish/last/pendingFinish write.
  function writeState(patch) {
    const run = writeChain.then(async () => {
      const next = { ...(await readState()), ...patch };
      await api.storage.local.set({ [AI_APPLY_STATE_KEY]: next });
      return next;
    });
    writeChain = run.catch(() => undefined);
    return run;
  }

  async function runnerId() {
    const state = await readState();
    if (typeof state.runnerId === 'string' && state.runnerId) return state.runnerId;
    const id = aiApplyUuid();
    await writeState({ runnerId: id });
    return id;
  }

  async function hasPermission() {
    if (!api.permissions?.contains) return false;
    try {
      return Boolean(await api.permissions.contains({ origins: [AI_APPLY_HOST_PERMISSION] }));
    } catch {
      return false;
    }
  }

  async function clearAlarm() {
    try {
      await api.alarms?.clear?.(AI_APPLY_ALARM);
    } catch {
      // No alarm to clear.
    }
  }

  const transport = createAiApplyTransport({
    api,
    timing,
    now,
    sleep,
    getSettings,
    readState,
    writeState,
    runnerId,
    onSubmitted,
    clientHeaders,
    onAuthFailure: typeof deps.onAuthFailure === 'function' ? deps.onAuthFailure : null,
    captureTab: async (ctx) =>
      (await aiApplyProofAllowed(api, await readState())) ? aiApplyCaptureRunTab(api, ctx) : null,
  });

  const {
    persistActive,
    setRunBadge,
    checkpoint,
    currentTab,
    waitForTab,
    clearNeedsUser,
    sendEvent,
    heartbeat,
    finish,
    handOff,
    finishFailed,
    finishSubmitted,
  } = transport;

  function checkedHttpsUrl(raw, targetCtx) {
    return aiApplyHttpsUrl(raw, { allowLoopback: Boolean(targetCtx?.allowLoopback) });
  }

  // Job boards apply through the candidate's own board account: hand the tab over untouched.
  async function handOffJobBoard(ctx, step, host) {
    await handOff(
      ctx,
      'job-board',
      step,
      `${aiApplyText(host, 80) || 'This job board'} applies through your own account there; AI Apply leaves job boards to you`,
    );
  }

  async function assertNotJobBoard(ctx) {
    const tab = await currentTab(ctx);
    if (!tab || !aiApplyIsJobBoardUrl(tab.url)) return;
    await handOffJobBoard(ctx, 'open', new URL(tab.url).hostname);
  }

  // ------------------------------------------------------------ page calls
  const { executePageScript, page, inspect, fillVault } = createAiApplyPageDriver({
    api,
    timing,
    now,
    sleep,
    transport,
    checkedHttpsUrl,
    getCustomFieldRules,
  });

  const formSteps = createAiApplyFormSteps({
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
  });

  const authSteps = createAiApplyAuthSteps({
    api,
    timing,
    now,
    sleep,
    transport,
    checkedHttpsUrl,
    page,
    handleUnknown: formSteps.handleUnknown,
  });

  async function machine(ctx) {
    for (;;) {
      await checkpoint(ctx);
      await waitForTab(ctx);
      await assertNotJobBoard(ctx);
      const state = await inspect(ctx);
      await authSteps.settleProgress(ctx, state);
      if (state.kind !== 'unknown') ctx.unknownCount = 0;
      switch (state.kind) {
        case 'confirmation':
          await finishSubmitted(ctx, state.confirmation, {
            url: state.url || '',
            snippet: state.confirmation || state.title || '',
          });
          break;
        case 'captcha':
          await handOff(ctx, 'captcha', 'captcha', 'A CAPTCHA needs you');
          break;
        case 'rate-limited':
          await finishFailed(
            ctx,
            'rate-limited',
            'The employer site is limiting requests; trying later',
          );
          break;
        case 'blocked':
          await finishFailed(ctx, 'blocked', 'The employer site blocked the request; trying later');
          break;
        case 'verify-code':
          await authSteps.handleVerification(ctx, state);
          break;
        case 'verify-email':
          if (ctx.verifiedThisRun && ctx.linkOpened) await formSteps.handleUnknown(ctx, state);
          else await authSteps.handleVerification(ctx, state);
          break;
        case 'signup':
          await authSteps.handleSignup(ctx, state);
          break;
        case 'signin':
          await authSteps.handleSignin(ctx, state);
          break;
        case 'auth-choice':
          await authSteps.handleAuthChoice(ctx, state);
          break;
        case 'form':
          await formSteps.handleForm(ctx, state);
          break;
        case 'embedded':
          await formSteps.handleEmbedded(ctx, state);
          break;
        case 'job':
          await formSteps.handleJob(ctx, state);
          break;
        case 'third-party-apply': {
          const label = aiApplyText(state.avoidedApply?.label, 60) || 'a third-party button';
          if (state.avoidedApply?.board) {
            await handOff(
              ctx,
              'job-board',
              'apply-button',
              `Only "${label}" applies here; AI Apply leaves job boards to you`,
            );
          }
          await handOff(
            ctx,
            'account',
            'apply-button',
            `Only "${label}" applies here; it needs your own sign-in`,
          );
          break;
        }
        default:
          await formSteps.handleUnknown(ctx, state);
      }
    }
  }

  async function reportRunEnded(ctx) {
    if (!onRunEnded) return;
    try {
      const last = (await readState()).last;
      if (last?.runId !== ctx.runId) return;
      await onRunEnded({
        outcome: String(last.outcome || ''),
        reason: String(last.reason || ''),
        applyUrl: ctx.applyUrl,
        atsProvider: aiApplyText(ctx.run?.atsProvider, 40),
      });
    } catch {
      // Reporting never changes how a run ends.
    }
  }

  async function runClaimed(run, packet, settings = null) {
    const allowLoopback = aiApplyIsLoopbackUrl(settings?.apiBase);
    const job = aiApplyIsRecord(packet.job) ? packet.job : {};
    const applyUrl =
      aiApplyHttpsUrl(run.applyUrl, { allowLoopback }) ||
      aiApplyHttpsUrl(job.applyUrl, { allowLoopback });
    const policy = aiApplyIsRecord(packet.policy) ? packet.policy : {};
    const account = aiApplyIsRecord(packet.account) ? packet.account : {};
    const ctx = {
      runId: String(run.id),
      runnerId: await runnerId(),
      run,
      packet,
      allowLoopback,
      applyUrl: applyUrl?.href || '',
      tabId: 0,
      windowId: 0,
      startedAt: now(),
      deadline: now() + timing.runTimeoutMs,
      pages: 0,
      maxPages: aiApplyClampInt(policy.maxPages, 1, 50, 12),
      acceptConsents: policy.acceptRequiredConsents === true,
      allowedOrigins: new Set(
        [
          aiApplyHttpsUrl(run.applyUrl, { allowLoopback }),
          aiApplyHttpsUrl(job.applyUrl, { allowLoopback }),
        ]
          .filter(Boolean)
          .map((url) => url.origin),
      ),
      inspectedHref: '',
      accountExists: account.exists === true,
      accountCreated: false,
      accountCreatePending: false,
      accountReported: new Set(),
      signupAttempts: 0,
      signinAttempts: 0,
      authChoices: 0,
      codeAttempts: 0,
      verificationRounds: 0,
      lastActionAt: now(),
      lastEventAt: now(),
      lastStep: 'open',
      stepText: 'Opening the apply page',
      applyClicks: 0,
      unknownCount: 0,
      inApplication: false,
      submitClicked: false,
      successBaseline: [],
      submitNavigated: false,
      resumeKey: '',
      filled: new Set(),
      answerCache: new Map(),
      fixed: new Set(),
      embedded: new Set(),
      seenVerifications: new Set(),
      finished: false,
    };
    current = ctx;
    const heartbeatTimer = setInterval(() => {
      heartbeat(ctx).catch(() => {});
    }, timing.heartbeatCheckMs);
    try {
      await setRunBadge(ctx, true);
      await clearNeedsUser({ runId: ctx.runId });
      await persistActive(ctx);
      if (!applyUrl) {
        await finish(ctx, 'failed', 'invalid-url', '');
        return;
      }
      const tab = await api.tabs.create({ url: applyUrl.href, active: false });
      ctx.tabId = tab?.id || 0;
      ctx.windowId = tab?.windowId || 0;
      await persistActive(ctx);
      const ats = aiApplyText(run.atsProvider, 40);
      await sendEvent(ctx, 'open', `Opened the ${ats ? `${ats} ` : ''}apply page`);
      if (aiApplyIsJobBoardHost(applyUrl.hostname))
        await handOffJobBoard(ctx, 'open', applyUrl.hostname);
      await machine(ctx);
    } catch (error) {
      await recovery.conclude(ctx, error);
    } finally {
      clearInterval(heartbeatTimer);
      Object.assign(ctx, { ended: true, resumeFile: null, photoFile: null });
      current = null;
      await writeState({ active: null }).catch(() => {});
      await setRunBadge(ctx, false);
      await reportRunEnded(ctx);
    }
  }

  const recovery = createAiApplyRecovery({
    api,
    timing,
    now,
    transport,
    readState,
    writeState,
    runnerId,
    getCurrent: () => current,
    getSettings,
    inspect,
    runClaimed,
    clearAlarm,
    hasPermission,
  });

  function tick() {
    if (tickPromise) return tickPromise;
    tickPromise = recovery
      .drain()
      .catch((error) => {
        // The transport already paused the runner with pauseReason 'scope' or 'update'.
        if (!aiApplyIsScopeError(error) && !aiApplyIsUpgradeError(error)) throw error;
      })
      .finally(() => {
        tickPromise = null;
      });
    return tickPromise;
  }

  const controlSurface = createAiApplySurface({
    api,
    now,
    surface,
    clientHeaders,
    transport,
    readState,
    writeState,
    runnerId,
    hasPermission,
    getSettings,
    getGrantedScopes,
    getCurrent: () => current,
    getTickPromise: () => tickPromise,
    checkedHttpsUrl,
    tick,
    clearAlarm,
    bumpToggleGeneration: () => {
      toggleGeneration += 1;
      return toggleGeneration;
    },
    getToggleGeneration: () => toggleGeneration,
    executePageScript,
  });

  return {
    tick,
    isBusy: () => Boolean(tickPromise || current),
    toggleGeneration: () => toggleGeneration,
    ...controlSurface,
    isRunnerTab: (tabId) => Boolean(current && current.tabId === tabId),
  };
}
