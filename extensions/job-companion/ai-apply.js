// AI Apply runner. When the user turns it on, it claims queued runs from Linear
// Job one at a time, drives a background tab through the employer's apply flow
// with the page routine (ai-apply-page.js) plus the shared autofill (fill.js),
// and reports every step, account, verification and outcome to the server.
//
// scripts/build.mjs concatenates this file into the classic service-worker
// bundle, so every top-level name carries an aiApply / AI_APPLY prefix.

import { fillFormFromVault } from './fill.js';
import { aiApplyPageAction } from './ai-apply-page.js';
import {
  AI_APPLY_ALARM_NAME,
  AI_APPLY_DEFAULT_TIMING_VALUES,
  AI_APPLY_HOST_PERMISSION_ORIGIN,
  AI_APPLY_NOTIF_PREFIX,
  AI_APPLY_PROVIDER_LABELS,
  AI_APPLY_REVIEW_REASON,
  AI_APPLY_RUN_ID,
  AI_APPLY_SCOPE_MESSAGE,
  AI_APPLY_STATE_STORAGE_KEY,
  AI_APPLY_UPDATE_MESSAGE,
  AiApplyStop,
  aiApplyBase64,
  aiApplyClampInt,
  aiApplyHttpsUrl,
  aiApplyIsJobBoardHost,
  aiApplyIsJobBoardUrl,
  aiApplyIsLoopbackUrl,
  aiApplyIsRecognizedAtsHost,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplyIsUpgradeError,
  aiApplyScopeAllows,
  aiApplySafeMessage,
  aiApplySameRegistrableDomain,
  aiApplyStageInfo,
  aiApplyText,
  aiApplyUuid,
  createAiApplyTransport,
} from './ai-apply-helpers.js';
import {
  aiApplyApprovedAnswerFor,
  aiApplyApprovedAnswers,
  aiApplyCaptureRunTab,
  aiApplyHandOffText,
  aiApplyProofAllowed,
  aiApplyProofPermission,
  aiApplyVerificationLinkTrusted,
  aiApplyVersionAtLeast,
} from './ai-apply-controls.js';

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

  const {
    jobTitle,
    jobCompany,
    siteLabel,
    profileOf,
    coverLetterOf,
    request,
    runRequest,
    fetchStatus,
    postFinish,
    publicActive,
    persistActive,
    buildHud,
    notifyTabHud,
    keepAlive,
    setRunBadge,
    assertLive,
    checkpoint,
    tabMissing,
    markClosed,
    currentTab,
    waitForTab,
    navigate,
    closeTab,
    focusTab,
    focusTabTarget,
    notifyNeedsUser,
    clearNeedsUser,
    sendEvent,
    heartbeat,
    finish,
    handOff,
    finishFailed,
    finishSubmitted,
    holdForReview,
    captureProof,
    beginTransition,
    photoFile,
    resumeFile,
  } = createAiApplyTransport({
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
  async function assertInspectedPage(ctx, command) {
    const tab = await currentTab(ctx);
    if (!tab) throw markClosed(ctx);
    const url = checkedHttpsUrl(tab.url, ctx);
    if (!url || url.href !== ctx.inspectedHref || !ctx.allowedOrigins.has(url.origin)) {
      await handOff(
        ctx,
        command === 'account' ? 'account-site' : 'changed-page',
        'error',
        'The application page changed before AI Apply could continue',
      );
    }
  }

  function stepTimeoutMs(ctx) {
    return Math.min(timing.tabLoadTimeoutMs, Math.max(1000, ctx.deadline - now()));
  }

  async function execScriptBounded(ctx, details) {
    assertLive(ctx);
    const timeoutMs = stepTimeoutMs(ctx);
    let settled = false;
    let timer = 0;
    const execPromise = Promise.resolve(api.scripting.executeScript(details));
    execPromise.catch(() => {});
    const guard = new Promise((_, reject) => {
      const deadlineAt = now() + timeoutMs;
      const check = () => {
        if (settled) return;
        try {
          assertLive(ctx);
        } catch (stopErr) {
          reject(stopErr);
          return;
        }
        if (now() >= deadlineAt) {
          reject(new Error('Page script timed out.'));
          return;
        }
        timer = setTimeout(check, Math.min(250, Math.max(10, deadlineAt - now())));
      };
      timer = setTimeout(check, Math.min(250, timeoutMs));
    });
    try {
      return await Promise.race([execPromise, guard]);
    } finally {
      settled = true;
      clearTimeout(timer);
    }
  }

  // After a click took the injected script with it: navigated when the URL
  // changed, or when the same URL now holds a new document (a form posted and
  // redirected back to its own page); uncertain otherwise.
  async function navigationOutcome(ctx, tab) {
    if (tab?.url !== ctx.inspectedHref) return { navigated: true };
    if (!ctx.inspectedTimeOrigin) return { uncertain: true };
    try {
      await waitForTab(ctx);
      const [probe] = await execScriptBounded(ctx, {
        target: { tabId: ctx.tabId },
        func: () => performance.timeOrigin,
      });
      const origin = probe?.result;
      if (typeof origin === 'number' && origin !== ctx.inspectedTimeOrigin) {
        return { navigated: true };
      }
    } catch (error) {
      if (error instanceof AiApplyStop) throw error;
    }
    return { uncertain: true };
  }

  async function page(ctx, command, input = {}, { navigation = false } = {}) {
    const args = [
      command,
      {
        ...input,
        settleIdleMs: timing.settleIdleMs,
        settleMaxMs: timing.settleMaxMs,
        expectedUrl: ctx.inspectedHref || '',
        allowedOrigins: [...ctx.allowedOrigins],
      },
    ];
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      assertLive(ctx);
      try {
        if (command !== 'inspect') await assertInspectedPage(ctx, command);
        let outcome;
        const previousHref = ctx.inspectedHref || '';
        if (navigation) {
          ctx.expectingNavigation = true;
          const injected = Promise.resolve(
            api.scripting.executeScript({
              target: { tabId: ctx.tabId },
              func: aiApplyPageAction,
              args,
            }),
          );
          injected.catch(() => {});
          let finished = false;
          const observed = (async () => {
            const until = now() + stepTimeoutMs(ctx);
            while (!finished && now() < until) {
              assertLive(ctx);
              const tab = await currentTab(ctx);
              if (!tab) return { closed: true };
              if (tab.url !== previousHref) return { navigated: true, previousHref };
              await sleep(timing.tabPollMs);
            }
            return { uncertain: true };
          })();
          try {
            outcome = await Promise.race([injected.then((results) => ({ results })), observed]);
          } finally {
            finished = true;
            ctx.expectingNavigation = false;
          }
        } else {
          outcome = {
            results: await execScriptBounded(ctx, {
              target: { tabId: ctx.tabId },
              func: aiApplyPageAction,
              args,
            }),
          };
        }
        if (outcome.closed) throw markClosed(ctx);
        assertLive(ctx);
        if (outcome.navigated || outcome.uncertain) return outcome;
        const results = outcome.results;
        const result = results?.[0]?.result;
        if (aiApplyIsRecord(result)) {
          if (command === 'inspect') {
            const inspected = checkedHttpsUrl(result.pageHref, ctx);
            if (!inspected || !ctx.allowedOrigins.has(inspected.origin)) {
              await handOff(
                ctx,
                'changed-page',
                'error',
                'The application opened on an unrecognized site',
              );
            }
            ctx.inspectedHref = result.pageHref;
            ctx.inspectedTimeOrigin = typeof result.timeOrigin === 'number' ? result.timeOrigin : 0;
          } else if (result.reason === 'origin') {
            await handOff(
              ctx,
              command === 'account' ? 'account-site' : 'changed-page',
              'error',
              'The application page changed before AI Apply could continue',
            );
          }
          return result;
        }
        if (navigation) {
          const tab = await currentTab(ctx);
          return navigationOutcome(ctx, tab);
        }
      } catch (error) {
        if (error instanceof AiApplyStop) throw error;
        lastError = error;
        if (await tabMissing(ctx)) throw markClosed(ctx);
        // The click navigated and took the injected script with it.
        if (navigation) {
          const tab = await currentTab(ctx);
          return navigationOutcome(ctx, tab);
        }
      }
      await sleep(attempt === 0 ? timing.retryShortMs : timing.retryLongMs);
      await waitForTab(ctx);
    }
    throw new Error(
      `The page could not be read (${command})${lastError?.message ? `: ${aiApplySafeMessage(lastError.message)}` : ''}.`,
    );
  }

  function inspect(ctx) {
    return page(ctx, 'inspect', {
      afterSubmit: ctx.submitClicked,
      successBaseline: ctx.successBaseline,
      inApplication: ctx.inApplication,
    });
  }

  async function fillVault(ctx, scopeSelector) {
    let rules = [];
    try {
      rules = await getCustomFieldRules();
    } catch {
      rules = [];
    }
    const vault = {
      ...profileOf(ctx),
      aiApplyCoreOnly: true,
      aiApplyExpectedUrl: ctx.inspectedHref || '',
      customFieldRules: Array.isArray(rules) ? rules : [],
      scopeSelector: scopeSelector || '',
    };
    try {
      await assertInspectedPage(ctx, 'fill');
      const results = await execScriptBounded(ctx, {
        target: { tabId: ctx.tabId },
        func: fillFormFromVault,
        args: [vault],
      });
      const filled = Number(results?.[0]?.result || 0);
      if (filled < 0) {
        await handOff(
          ctx,
          'changed-page',
          'error',
          'The application page changed before AI Apply could fill it',
        );
      }
      return filled;
    } catch (error) {
      if (error instanceof AiApplyStop) throw error;
      if (await tabMissing(ctx)) throw markClosed(ctx);
      return 0;
    }
  }

  // ------------------------------------------------------------ account
  function passwordAllowed(ctx, rawUrl) {
    const url = checkedHttpsUrl(rawUrl, ctx);
    if (!url || !ctx.allowedOrigins.has(url.origin)) return false;
    const siteKey = aiApplyText(ctx.packet.account?.siteKey, 300).toLowerCase();
    const separator = siteKey.indexOf(':');
    if (separator < 1) return false;
    const provider = siteKey.slice(0, separator);
    const [host, tenant] = siteKey.slice(separator + 1).split('/');
    if (!host || url.hostname.replace(/^www\./, '') !== host) return false;
    if (
      !tenant ||
      ![
        'greenhouse',
        'lever',
        'ashby',
        'smartrecruiters',
        'workable',
        'breezy',
        'jobvite',
      ].includes(provider)
    ) {
      return true;
    }
    let firstPath;
    try {
      firstPath = decodeURIComponent(url.pathname.split('/')[1] || '').toLowerCase();
    } catch {
      return false;
    }
    return (
      firstPath === tenant ||
      (provider === 'greenhouse' &&
        firstPath === 'embed' &&
        url.searchParams.get('for')?.toLowerCase() === tenant)
    );
  }

  async function reportAccount(ctx, status) {
    if (ctx.accountReported.has(status)) return;
    ctx.accountReported.add(status);
    const account = aiApplyIsRecord(ctx.packet.account) ? ctx.packet.account : {};
    const activePasswordRef =
      ctx.usingFallbackPassword && account.fallbackPasswordRef
        ? account.fallbackPasswordRef
        : account.passwordRef;
    const body = {
      siteKey: aiApplyText(account.siteKey, 200),
      siteLabel: aiApplyText(account.siteLabel, 200),
      loginUrl: ctx.authUrl || '',
      status,
      // Names the password that was typed (never the password itself), in case
      // the candidate regenerated the default since the claim.
      passwordRef: aiApplyText(activePasswordRef, 512),
      loginWith: ctx.loginWith === 'username' ? 'username' : 'email',
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { data } = await runRequest(ctx, '/account', { method: 'POST', body });
        if (aiApplyIsRecord(data?.account)) ctx.accountExists = data.account.status !== 'failed';
        return;
      } catch (error) {
        if (error instanceof AiApplyStop || aiApplyIsScopeError(error)) throw error;
      }
    }
  }

  async function settleProgress(ctx, state) {
    if (ctx.accountCreatePending && state.kind !== 'signup') {
      ctx.accountCreatePending = false;
      ctx.accountCreated = true;
      await reportAccount(ctx, 'created');
    }
    if (ctx.verifyPending && state.kind !== 'verify-code' && state.kind !== 'verify-email') {
      ctx.verifyPending = false;
      ctx.verifiedThisRun = true;
      if (ctx.accountCreated) await reportAccount(ctx, 'verified');
    }
    if (ctx.signinPending && state.kind !== 'signin') {
      ctx.signinPending = false;
      if (!ctx.accountExists) await reportAccount(ctx, 'verified');
      ctx.accountExists = true;
    }
  }

  async function switchAuth(ctx, to) {
    await beginTransition(ctx);
    await sendEvent(
      ctx,
      to,
      to === 'signup' ? 'Opening the create-account form' : 'Opening the sign-in form',
    );
    const result = await page(ctx, 'switchAuth', { to }, { navigation: true });
    if (result.navigateTo) {
      const target = checkedHttpsUrl(result.navigateTo, ctx);
      if (!target || (!ctx.allowedOrigins.has(target.origin) && !passwordAllowed(ctx, target.href))) {
        await handOff(
          ctx,
          'account-site',
          to,
          `The ${to === 'signup' ? 'create-account' : 'sign-in'} link points outside the job site`,
        );
      }
      await navigate(ctx, target.href);
    } else await waitForTab(ctx);
  }

  async function authenticate(ctx, state, mode) {
    const site = siteLabel(ctx);
    const tab = await currentTab(ctx);
    const currentUrl = checkedHttpsUrl(tab?.url, ctx);
    if (
      !currentUrl ||
      `${currentUrl.origin}${currentUrl.pathname}` !== state.url ||
      !passwordAllowed(ctx, tab.url)
    ) {
      await handOff(
        ctx,
        'account-site',
        mode,
        `The ${mode === 'signup' ? 'sign-up' : 'sign-in'} page is not on the job site`,
      );
    }
    const account = aiApplyIsRecord(ctx.packet.account) ? ctx.packet.account : {};
    if (!account.username || !account.password) {
      await handOff(ctx, 'account', mode, `No credentials for ${site}`);
    }
    // The login typed, decided before the click can navigate away. A sign-up
    // puts the username in a username field; a later sign-in to the account
    // just created this run uses that same login.
    const createdWithUsername =
      (ctx.accountCreated || ctx.accountCreatePending) && ctx.loginWith === 'username';
    const signinLogin =
      createdWithUsername && account.siteUsername
        ? String(account.siteUsername)
        : String(account.username);
    if (mode === 'signup') {
      ctx.loginWith = state.auth?.userField && account.siteUsername ? 'username' : 'email';
    } else {
      ctx.loginWith =
        account.siteUsername && signinLogin === String(account.siteUsername) ? 'username' : 'email';
    }
    await beginTransition(ctx);
    await sendEvent(
      ctx,
      mode,
      mode === 'signup' ? `Creating your ${site} account` : `Signing in to ${site}`,
    );
    const activePassword =
      ctx.usingFallbackPassword && account.fallbackPassword
        ? String(account.fallbackPassword)
        : String(account.password);
    const result = await page(
      ctx,
      'account',
      {
        mode,
        username: mode === 'signup' ? String(account.username) : signinLogin,
        email: String(account.email || account.username),
        siteUsername: String(account.siteUsername || ''),
        password: activePassword,
        siteKey: String(account.siteKey || ''),
        allowedOrigins: [...ctx.allowedOrigins],
        expectedUrl: tab.url,
        acceptConsents: ctx.acceptConsents,
        profile: { fullName: aiApplyText(profileOf(ctx).fullName, 120) },
      },
      { navigation: true },
    );
    if (result.navigated) {
      await waitForTab(ctx);
      return true;
    }
    if (result.reason === 'consent') {
      await handOff(
        ctx,
        'consent',
        mode,
        `Needs you to accept "${aiApplyText(result.consent, 80)}"`,
      );
    }
    if (result.reason === 'attestation') {
      await handOff(
        ctx,
        'attestation',
        mode,
        `Needs your confirmation for "${aiApplyText(result.consent, 80)}"`,
      );
    }
    if (result.reason === 'origin') {
      await handOff(ctx, 'account-site', mode, 'The sign-in form is not on the job site');
    }
    if (!result.ok && result.reason !== 'mode-mismatch') {
      await handOff(
        ctx,
        'account',
        mode,
        `Could not complete the ${site} ${mode === 'signup' ? 'sign-up' : 'sign-in'} form`,
      );
    }
    return result.ok === true;
  }

  async function handleSignup(ctx, state) {
    ctx.authUrl = state.url;
    if (
      (ctx.accountExists || ctx.accountCreated) &&
      state.authSwitch?.signin &&
      !ctx.switchedToSignin
    ) {
      ctx.switchedToSignin = true;
      await switchAuth(ctx, 'signin');
      return;
    }
    if (ctx.signupAttempts >= 1) {
      const account = aiApplyIsRecord(ctx.packet.account) ? ctx.packet.account : {};
      const errText = Array.isArray(state.errors)
        ? state.errors.join(' ')
        : String(state.error || '');
      const passwordPolicyRejected =
        /password|character|symbol|uppercase|lowercase|digit|number|special|length/i.test(errText);
      if (
        !ctx.usingFallbackPassword &&
        account.fallbackPassword &&
        account.fallbackPasswordRef &&
        (passwordPolicyRejected || !state.authSwitch?.signin)
      ) {
        ctx.usingFallbackPassword = true;
        ctx.accountCreatePending = false;
        ctx.signupAttempts += 1;
        await sendEvent(
          ctx,
          'signup',
          `${siteLabel(ctx)} rejected the shared password policy — retrying with a site-specific password`,
        );
        if (await authenticate(ctx, state, 'signup')) ctx.accountCreatePending = true;
        return;
      }
      // Back on the sign-up form: usually "an account already exists".
      if (state.authSwitch?.signin && !ctx.triedSigninFallback) {
        ctx.triedSigninFallback = true;
        ctx.accountCreatePending = false;
        await switchAuth(ctx, 'signin');
        return;
      }
      await reportAccount(ctx, 'failed');
      await handOff(ctx, 'account', 'signup', `${siteLabel(ctx)} did not accept the new account`);
    }
    ctx.signupAttempts += 1;
    if (await authenticate(ctx, state, 'signup')) ctx.accountCreatePending = true;
  }

  async function handleSignin(ctx, state) {
    ctx.authUrl = state.url;
    if (
      !ctx.accountExists &&
      !ctx.accountCreated &&
      !ctx.triedSigninFallback &&
      !ctx.switchedToSignup &&
      state.authSwitch?.signup
    ) {
      ctx.switchedToSignup = true;
      await switchAuth(ctx, 'signup');
      return;
    }
    if (state.verifyEmail && ctx.accountCreated && !ctx.verifiedThisRun && !ctx.verifyAttempted) {
      await handleVerification(ctx, { ...state, kind: 'verify-email' });
      return;
    }
    if (ctx.signinAttempts >= 2) {
      await reportAccount(ctx, 'failed');
      await handOff(ctx, 'account', 'signin', `Could not sign in to ${siteLabel(ctx)}`);
    }
    ctx.signinAttempts += 1;
    if (await authenticate(ctx, state, 'signin')) ctx.signinPending = true;
  }

  async function handleAuthChoice(ctx, state) {
    const to = ctx.accountExists || ctx.accountCreated ? 'signin' : 'signup';
    ctx.authChoices += 1;
    if (!state.authSwitch?.[to] || ctx.authChoices > 3) {
      await handleUnknown(ctx, state);
      return;
    }
    await switchAuth(ctx, to);
  }

  // ------------------------------------------------------------ verification
  async function handleVerification(ctx, state) {
    ctx.verifyAttempted = true;
    if (ctx.codeAttempts >= 2 || ctx.verificationRounds >= 3) {
      await handOff(ctx, 'verification', 'verify', 'The verification code was not accepted');
    }
    ctx.verificationRounds += 1;
    const since = new Date(
      ctx.lastCodeReceivedAt
        ? ctx.lastCodeReceivedAt + 1
        : ctx.lastActionAt - timing.verificationSkewMs,
    ).toISOString();
    await sendEvent(ctx, 'verify', 'Waiting for the verification email');
    const deadline = now() + timing.verificationTimeoutMs;
    let found = null;
    while (now() < deadline) {
      await checkpoint(ctx);
      const { data } = await runRequest(ctx, `/verification?since=${encodeURIComponent(since)}`);
      if (data?.found === true) {
        // The server allows for clock skew, so it can hand back the email
        // already used; wait for a newer one.
        const receivedAt = Date.parse(String(data.receivedAt || ''));
        const seenKey = [
          data.id || '',
          String(data.code || '').trim(),
          String(data.link || '').trim(),
        ].join('|');
        const alreadySeen =
          (ctx.seenVerifications?.has(seenKey) &&
            (!Number.isFinite(receivedAt) || receivedAt <= (ctx.lastCodeReceivedAt || 0))) ||
          (ctx.lastCodeReceivedAt &&
            (!Number.isFinite(receivedAt) || receivedAt <= ctx.lastCodeReceivedAt));
        if (!alreadySeen) {
          found = data;
          ctx.seenVerifications?.add(seenKey);
          break;
        }
      }
      await keepAlive();
      await sleep(timing.verificationPollMs);
    }
    if (!found)
      await handOff(ctx, 'verification', 'verify', 'No verification email arrived in time');
    const receivedAt = Date.parse(String(found.receivedAt || ''));
    if (Number.isFinite(receivedAt)) ctx.lastCodeReceivedAt = receivedAt;
    const code =
      typeof found.code === 'string' || typeof found.code === 'number'
        ? String(found.code).trim()
        : '';
    const link = checkedHttpsUrl(found.link, ctx);
    if (state.kind === 'verify-code' && code) {
      await beginTransition(ctx);
      const result = await page(ctx, 'code', { code }, { navigation: true });
      if (!result.navigated && !result.ok) {
        await handOff(ctx, 'verification', 'verify', 'Could not enter the verification code');
      }
      ctx.codeAttempts += 1;
      ctx.verifyPending = true;
      await sendEvent(ctx, 'verify', 'Entered the emailed verification code');
      if (result.navigated) await waitForTab(ctx, result.previousHref || '');
      return;
    }
    if (link) {
      const linkTrusted = aiApplyVerificationLinkTrusted(link, {
        applyUrls: [ctx.applyUrl, ctx.lastApplicationUrl].filter(Boolean),
        allowedOrigins: [...ctx.allowedOrigins],
        siteKey: ctx.packet.account?.siteKey,
      });
      if (!linkTrusted) {
        await handOff(
          ctx,
          'verification',
          'verify',
          'The verification link points to an unrecognized domain and needs your review',
        );
      }
      await beginTransition(ctx);
      ctx.allowedOrigins.add(link.origin);
      ctx.linkOpened = true;
      ctx.verifyPending = true;
      // Dual Auto-Resolver: on active multi-step verification pages, resolve confirmation
      // links in a background tab so in-progress form inputs are not cleared or lost.
      if (state.kind === 'verify-code' && api.tabs?.create) {
        let bgTabId = 0;
        try {
          const bgTab = await api.tabs.create({ url: link.href, active: false });
          bgTabId = bgTab?.id || 0;
          if (bgTabId) {
            const settleUntil = now() + 4000;
            while (now() < settleUntil) {
              assertLive(ctx);
              const tabInfo = await api.tabs.get(bgTabId).catch(() => null);
              if (!tabInfo) break;
              if (tabInfo.status === 'complete' && tabInfo.url && tabInfo.url !== 'about:blank') {
                await sleep(Math.min(timing.retryShortMs, 300));
                break;
              }
              await sleep(Math.min(timing.tabPollMs, 250));
            }
            await api.tabs.remove(bgTabId).catch(() => {});
          }
          await sendEvent(ctx, 'verify', 'Auto-resolved email verification link in background');
          return;
        } catch (error) {
          if (bgTabId) await api.tabs.remove(bgTabId).catch(() => {});
          if (error instanceof AiApplyStop) throw error;
          // Fall back to direct navigation if background tab resolution fails.
        }
      }
      ctx.returnUrl = ctx.lastApplicationUrl || ctx.applyUrl;
      await sendEvent(ctx, 'verify', 'Opened the emailed verification link');
      await navigate(ctx, link.href);
      return;
    }
    await handOff(ctx, 'verification', 'verify', 'The verification email needs you');
  }

  // ------------------------------------------------------------ application form
  async function uploadDocuments(ctx, scope) {
    const files = Array.isArray(scope.files) ? scope.files : [];
    const resumeInput = files.find((file) => file.role === 'resume' && file.empty);
    const coverInput = files.find((file) => file.role === 'cover' && file.empty);
    const photoInput = files.find((file) => file.role === 'photo' && file.empty);
    const coverText = coverLetterOf(ctx);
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
          await handOff(
            ctx,
            `unknown-field:${aiApplyText(resumeInput.label, 80)}`,
            'upload',
            'Could not download your résumé',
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
    const result = await page(ctx, 'attach', { files: uploads });
    const attached = Array.isArray(result.attached) ? result.attached : [];
    // Release large base64 attachment buffers from memory once uploaded.
    if (attached.includes('resume')) ctx.resumeFile = null;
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
            questions: missing.map(({ key, label, type, options, required }) => ({
              key,
              label,
              type,
              options: Array.isArray(options) ? options : [],
              required: Boolean(required),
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
      const label = aiApplyText(blocker.label, 80) || 'field';
      await handOff(ctx, `unknown-field:${label}`, 'answers', `Needs your answer for "${label}"`);
    }
  }

  async function waitForProgress(ctx, fingerprint, label) {
    const until = now() + timing.progressWaitMs;
    while (now() < until) {
      await checkpoint(ctx);
      await keepAlive();
      await sleep(timing.progressPollMs);
      const next = await inspect(ctx);
      if (next.kind !== 'form' || next.fingerprint !== fingerprint) return;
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
      if (Array.isArray(errors?.questions) && errors.questions.length && !ctx.fixed.has(state.fingerprint)) {
        ctx.fixed.add(state.fingerprint);
        await answerQuestions(ctx, errors.questions, true);
        return;
      }
      const label = aiApplyText(errors.questions?.[0]?.label, 80);
      await handOff(
        ctx,
        label ? `unknown-field:${label}` : 'stuck',
        'error',
        `"${aiApplyText(plan.label, 60)}" is disabled`,
      );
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
          aiApplyHandOffText(AI_APPLY_REVIEW_REASON, { surface, title: jobTitle(ctx), company: jobCompany(ctx) }),
        );
      }
      throw error;
    }
    if (submit) {
      ctx.submitClicked = true;
      ctx.lastStep = 'submit';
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
      await waitForTab(ctx, result.previousHref || '');
      return;
    }
    if (submit && Array.isArray(result.baseline)) ctx.successBaseline = result.baseline;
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
      const label = aiApplyText(errors[0].label, 80) || 'form';
      await handOff(ctx, `unknown-field:${label}`, 'error', `The form still rejects "${label}"`);
    }
    await waitForProgress(ctx, result.fingerprint || state.fingerprint, plan.label);
  }

  async function handleForm(ctx, state) {
    ctx.inApplication = true;
    const tab = await currentTab(ctx);
    if (tab?.url) ctx.lastApplicationUrl = tab.url;
    const scope = state.reviewOnly ? { ok: false, files: [], fields: 0 } : await page(ctx, 'scope');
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
        const label = aiApplyText(completion.fileBlockers[0], 80);
        await handOff(ctx, `unknown-field:${label}`, 'upload', `Needs a file for "${label}"`);
      }
      await answerQuestions(ctx, completion.questions, false);
    }
    if (scope.captcha || completion?.captcha || state.captcha?.blocking) {
      await handOff(ctx, 'captcha', 'captcha', 'A CAPTCHA is blocking the application');
    }
    await advance(ctx, state);
  }

  // ------------------------------------------------------------ other states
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
      await finishFailed(ctx, 'no-form', 'Could not find an application form');
    }
    await sleep(timing.unknownRetryMs);
  }

  async function machine(ctx) {
    for (;;) {
      await checkpoint(ctx);
      await waitForTab(ctx);
      await assertNotJobBoard(ctx);
      const state = await inspect(ctx);
      await settleProgress(ctx, state);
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
          await handleVerification(ctx, state);
          break;
        case 'verify-email':
          if (ctx.verifiedThisRun && ctx.linkOpened) await handleUnknown(ctx, state);
          else await handleVerification(ctx, state);
          break;
        case 'signup':
          await handleSignup(ctx, state);
          break;
        case 'signin':
          await handleSignin(ctx, state);
          break;
        case 'auth-choice':
          await handleAuthChoice(ctx, state);
          break;
        case 'form':
          await handleForm(ctx, state);
          break;
        case 'embedded':
          await handleEmbedded(ctx, state);
          break;
        case 'job':
          await handleJob(ctx, state);
          break;
        case 'third-party-apply': {
          const label = aiApplyText(state.avoidedApply?.label, 60) || 'a third-party button';
          if (state.avoidedApply?.board) {
            await handOff(ctx, 'job-board', 'apply-button', `Only "${label}" applies here; AI Apply leaves job boards to you`);
          }
          await handOff(ctx, 'account', 'apply-button', `Only "${label}" applies here; it needs your own sign-in`);
          break;
        }
        default:
          await handleUnknown(ctx, state);
      }
    }
  }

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
          await sendEvent(ctx, ctx.lastStep || 'review', 'You took over this application in Chrome');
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
      if (aiApplyIsJobBoardHost(applyUrl.hostname)) await handOffJobBoard(ctx, 'open', applyUrl.hostname);
      await machine(ctx);
    } catch (error) {
      await conclude(ctx, error);
    } finally {
      clearInterval(heartbeatTimer);
      ctx.resumeFile = null;
      ctx.photoFile = null;
      current = null;
      await writeState({ active: null }).catch(() => {});
      await setRunBadge(ctx, false);
      await reportRunEnded(ctx);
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

  // ------------------------------------------------------------ queue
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
          await api.tabs.remove(state.active.tabId).catch(() => {});
        }
        await writeState({ active: null });
        return true;
      }
    }
    if (!current && aiApplyIsRecord(state.active) && state.active.runId) {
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
          const notifId = `${AI_APPLY_NOTIFICATION_PREFIX}${active.runId}`;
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
      if (active.tabId) await api.tabs.remove(active.tabId).catch(() => {});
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
      const errMsg = String(result.data?.error || '');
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
      if (state.enabled !== true || current) return;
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
      if (latest.enabled === true && !latest.pendingFinish && !(Number(latest.pausedUntil) > now())) {
        api.alarms?.create?.(AI_APPLY_ALARM, {
          when: now() + 5_000,
          periodInMinutes: 1,
        });
      }
    }
  }

  function tick() {
    if (tickPromise) return tickPromise;
    tickPromise = drain()
      .catch((error) => {
        // The transport already paused the runner with pauseReason 'scope' or 'update'.
        if (!aiApplyIsScopeError(error) && !aiApplyIsUpgradeError(error)) throw error;
      })
      .finally(() => {
        tickPromise = null;
      });
    return tickPromise;
  }

  // A 426 pause ends once this build meets the server's minimum (or, when the
  // server named none, once the extension has updated), and the runner goes
  // back to the on/off state it had when the server stopped it.
  async function releaseUpdatePause({ updated = false } = {}) {
    const state = await readState();
    if (state.pauseReason !== 'update') return false;
    const version = clientHeaders['X-Companion-Version'] || api.runtime?.getManifest?.()?.version || '';
    const required = aiApplyText(state.requiredVersion, 32);
    if (!(required ? aiApplyVersionAtLeast(version, required) : updated)) return false;
    const enabled = state.resumeAfterUpdate === true;
    await writeState({
      pauseReason: '',
      requiredVersion: '',
      resumeAfterUpdate: false,
      ...(enabled ? { enabled: true } : {}),
    });
    if (enabled) api.alarms?.create?.(AI_APPLY_ALARM, { periodInMinutes: 1 });
    return true;
  }

  async function getState({ refresh = false } = {}) {
    await releaseUpdatePause().catch(() => false);
    const [state, settings, permission] = await Promise.all([
      readState(),
      getSettings(),
      hasPermission(),
    ]);
    let status = aiApplyIsRecord(state.lastStatus) ? state.lastStatus : null;
    let error = '';
    if (refresh && settings?.connectionToken) {
      try {
        status = await fetchStatus();
      } catch (failure) {
        error = aiApplyText(failure?.message, 160);
      }
    }
    const latestSettings = await getSettings();
    if (
      latestSettings?.apiBase !== settings?.apiBase ||
      latestSettings?.connectionToken !== settings?.connectionToken
    ) {
      return getState();
    }
    const pausedUntil = Number(state.pausedUntil) > now() ? Number(state.pausedUntil) : 0;
    // The bootstrap's scopes decide when known; otherwise the last 403 from the runner API does.
    const scopeAllowed = settings?.connectionToken
      ? aiApplyScopeAllows(await getGrantedScopes().catch(() => null))
      : null;
    const scopeBlocked =
      scopeAllowed === false ||
      (scopeAllowed === null && state.pauseReason === 'scope' && state.enabled !== true);
    const updateRequired = state.pauseReason === 'update' && state.enabled !== true;
    const pauseReason = scopeBlocked
      ? 'scope'
      : updateRequired
        ? 'update'
        : pausedUntil
          ? aiApplyText(state.pauseReason, 20)
          : '';
    return {
      enabled: state.enabled === true,
      permission,
      proofScreenshots: state.proofScreenshots === true,
      proofPermission: await aiApplyProofPermission(api),
      connected: Boolean(settings?.connectionToken),
      status,
      active: current ? publicActive(current) : null,
      last: aiApplyIsRecord(state.last) ? state.last : null,
      recentEvents: Array.isArray(state.recentEvents) ? state.recentEvents : [],
      pausedUntil,
      pauseReason,
      pauseHold: pausedUntil ? aiApplyText(state.pauseHold, 40) : '',
      ...(updateRequired && state.requiredVersion ? { requiredVersion: aiApplyText(state.requiredVersion, 32) } : {}),
      ...(pauseReason === 'update' || pauseReason === 'scope'
        ? { pauseMessage: aiApplyHandOffText(pauseReason, { surface }) }
        : {}),
      appUrl: `${settings?.appBase || 'https://linearbits.com/jobs'}/apply/ai`,
      ...(error ? { error } : {}),
    };
  }

  /**
   * Starts a pass now. Only a call backed by the user's click (mayEnable) may
   * turn an off runner on; any other call returns null and changes nothing.
   */
  async function runNow({ mayEnable = true } = {}) {
    const state = await readState();
    if (!state.enabled) {
      if (!mayEnable) return null;
      await setEnabled(true);
    } else if (Number(state.pausedUntil) > 0) {
      await writeState({ pausedUntil: 0 });
    }
    tick().catch(() => {});
    return getState({ refresh: true });
  }

  /** The opt-in proof screenshots switch; on needs Chrome's <all_urls> grant first. */
  async function setProofScreenshots(enabled) {
    if (enabled && !(await aiApplyProofPermission(api))) {
      throw new Error('Allow access to all sites so Chrome lets AI Apply capture its own tab.');
    }
    await writeState({ proofScreenshots: enabled === true });
    return getState();
  }

  async function setEnabled(enabled, { runImmediately = true, drainMs = 0 } = {}) {
    toggleGeneration += 1;
    const generation = toggleGeneration;
    if (enabled) {
      if (!(await hasPermission())) {
        throw new Error('Allow access to HTTPS sites so AI Apply can open employer apply pages.');
      }
      const settings = await getSettings();
      if (!settings?.connectionToken)
        throw new Error('Connect the extension with a token from Linear Job first.');
      if (aiApplyScopeAllows(await getGrantedScopes().catch(() => null)) === false) {
        throw new Error(AI_APPLY_SCOPE_MESSAGE);
      }
      let status = null;
      try {
        status = await fetchStatus();
      } catch (error) {
        if (aiApplyIsScopeError(error)) throw new Error(AI_APPLY_SCOPE_MESSAGE);
        if (aiApplyIsUpgradeError(error)) throw new Error(AI_APPLY_UPDATE_MESSAGE);
      }
      if (status?.entitled === false) {
        await writeState({ enabled: false, pauseReason: 'pro' });
        throw new Error('AI Apply is a Pro feature. Upgrade to Pro in LinearBits to turn it on.');
      }
      await runnerId();
      const previous = await readState();
      if (generation !== toggleGeneration) return getState();
      await writeState({
        enabled: true,
        resumeAfterUpdate: false,
        ...(previous.pauseReason === 'scope' || previous.pauseReason === 'update'
          ? { pauseReason: '', requiredVersion: '' }
          : {}),
      });
      api.alarms?.create?.(AI_APPLY_ALARM, { periodInMinutes: 1 });
      if (runImmediately) tick().catch(() => {});
    } else {
      await writeState({ enabled: false, resumeAfterUpdate: false });
      // An unsent finish keeps its alarm while AI Apply is off: until it reaches
      // the server it holds the run, and with it Disconnect and account changes.
      if ((await readState()).pendingFinish) {
        api.alarms?.create?.(AI_APPLY_ALARM, { periodInMinutes: 1 });
        if (runImmediately && !current) tick().catch(() => {});
      } else {
        await clearAlarm();
      }
      if (current) current.stopRequested = true;
      if (drainMs > 0 && tickPromise) {
        await Promise.race([
          tickPromise.catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, drainMs)),
        ]);
      }
    }
    return getState();
  }

  async function clearAlarm() {
    try {
      await api.alarms?.clear?.(AI_APPLY_ALARM);
    } catch {
      // No alarm to clear.
    }
  }

  async function resume({ updated = false } = {}) {
    await releaseUpdatePause({ updated }).catch(() => false);
    const state = await readState();
    if (state.enabled === true || state.pendingFinish) {
      api.alarms?.create?.(AI_APPLY_ALARM, { periodInMinutes: 1 });
      void tick().catch(() => {});
    }
  }

  function handleTabRemoved(tabId) {
    if (current && current.tabId === tabId && !current.closingSelf && !current.finished) {
      current.closedByUser = true;
    }
    if (tabId) {
      void clearNeedsUser({ tabId });
    }
  }

  const UNRELATED_CHILD_URL_RE =
    /(?:^|\/\/|\.)(?:accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|facebook\.com|linkedin\.com\/oauth|github\.com\/login)|\/(?:help|support|privacy|terms|cookie|legal|faq|contact-us)(?:\/|$)/i;

  function handleTabCreated(tab) {
    // Only follow a child tab when the runner is expecting a navigation transition,
    // and never destroy the active application tab for unrelated/blank/OAuth/help popups.
    if (!current || current.finished || !tab?.id || tab.openerTabId !== current.tabId) return;
    if (!current.expectingNavigation) return;
    const rawUrl = String(tab.pendingUrl || tab.url || '').trim();
    if (rawUrl && (rawUrl === 'about:blank' || UNRELATED_CHILD_URL_RE.test(rawUrl))) return;
    if (rawUrl) {
      const parsed = checkedHttpsUrl(rawUrl, current);
      if (!parsed) return;
      const expected =
        current.allowedOrigins.has(parsed.origin) ||
        aiApplySameRegistrableDomain(parsed.hostname, current.allowedOrigins) ||
        aiApplyIsRecognizedAtsHost(parsed.hostname);
      if (!expected) return;
      current.allowedOrigins.add(parsed.origin);
    } else if (current.inApplication) {
      return;
    }
    const previous = current.tabId;
    current.tabId = tab.id;
    if (tab.windowId) current.windowId = tab.windowId;
    // Recovery after a worker restart closes the persisted tab: make it this one.
    void persistActive(current);
    // After Submit the previous tab may show the submission: leave it for the user.
    if (!current.submitClicked) api.tabs.remove(previous).catch?.(() => {});
  }

  async function focusRunTab(runId) {
    const cleanId = String(runId || '').trim();
    if (!cleanId) return false;
    if (current && current.runId === cleanId && current.tabId) {
      if (await focusTabTarget({ tabId: current.tabId, windowId: current.windowId || 0 })) {
        return true;
      }
    }
    const state = await readState();
    const target = aiApplyIsRecord(state.needsUser)
      ? state.needsUser[`${AI_APPLY_NOTIFICATION_PREFIX}${cleanId}`]
      : null;
    return focusTabTarget(target);
  }

  async function handleNotificationClicked(id) {
    if (!String(id || '').startsWith(AI_APPLY_NOTIFICATION_PREFIX)) return false;
    const state = await readState();
    const target = aiApplyIsRecord(state.needsUser) ? state.needsUser[id] : null;
    await focusTabTarget(target);
    try {
      await api.notifications?.clear?.(id);
    } catch {
      // Ignore.
    }
    return true;
  }

  async function snapshotRun(runId) {
    const cleanId = String(runId || '').trim();
    if (!cleanId || !api.scripting?.executeScript) return null;
    // A tab id outlives its run (the user browses on, a restart reuses it): read only the run's sites.
    let target = current?.runId === cleanId && current.tabId ? current : null;
    if (!target) {
      const state = await readState();
      target = aiApplyIsRecord(state.needsUser)
        ? state.needsUser[`${AI_APPLY_NOTIFICATION_PREFIX}${cleanId}`]
        : null;
    }
    const tabId = target?.tabId || 0;
    if (!tabId) return null;
    try {
      const [tab, settings] = await Promise.all([api.tabs.get(tabId), getSettings()]);
      const url = aiApplyHttpsUrl(tab?.url, { allowLoopback: aiApplyIsLoopbackUrl(settings?.apiBase) });
      const allowedOrigins = [
        ...new Set(Array.isArray(target.allowedOrigins) ? target.allowedOrigins : []),
      ];
      if (!url || !allowedOrigins.includes(url.origin)) return null;
      const results = await api.scripting.executeScript({
        target: { tabId },
        func: aiApplyPageAction,
        args: [
          'snapshot',
          {
            settleIdleMs: 150,
            settleMaxMs: 500,
            expectedUrl: url.href,
            allowedOrigins,
          },
        ],
      });
      const snap = results?.[0]?.result;
      if (!aiApplyIsRecord(snap) || snap.reason === 'origin') return null;
      return snap;
    } catch {
      return null;
    }
  }

  async function hudForTab(tabId) {
    if (!tabId) return null;
    if (current && current.tabId === tabId && !current.finished) {
      return buildHud(current, 'running');
    }
    const state = await readState();
    const hudEntries = aiApplyIsRecord(state.needsUserHud) ? Object.values(state.needsUserHud) : [];
    const hudMatch = [...hudEntries].reverse().find((entry) => entry && entry.tabId === tabId);
    const needs = aiApplyIsRecord(state.needsUser) ? Object.entries(state.needsUser) : [];
    const tabMatch = [...needs].reverse().find(([, entry]) => entry && entry.tabId === tabId);
    if (!hudMatch && !tabMatch) return null;
    const runId =
      aiApplyText(hudMatch?.runId, 64) ||
      (tabMatch ? aiApplyText(tabMatch[0].slice(AI_APPLY_NOTIFICATION_PREFIX.length), 64) : '');
    return {
      state: 'needs_user',
      runId,
      title: aiApplyText(hudMatch?.title, 120) || 'Application',
      company: aiApplyText(hudMatch?.company, 120) || 'Employer',
      step: aiApplyText(hudMatch?.step, 140) || 'Needs your review to continue',
      stepKind: aiApplyText(hudMatch?.stepKind, 32) || 'review',
      stageIndex: Math.max(1, Math.min(5, Number(hudMatch?.stageIndex) || 4)),
      stageLabel: aiApplyText(hudMatch?.stageLabel, 40) || 'Review',
      totalStages: 5,
      filledCount: Number(hudMatch?.filledCount) || 0,
      reason: aiApplyText(hudMatch?.reason, 60) || 'needs_user',
    };
  }

  async function takeOverTab(tabId) {
    if (!tabId || !current || current.tabId !== tabId || current.finished) {
      return { takenOver: false, hud: await hudForTab(tabId) };
    }
    current.takenOverByUser = true;
    current.stopRequested = true;
    current.stepText = 'You took over — review and submit when ready';
    const hud = buildHud(current, 'needs_user', 'taken-over');
    notifyTabHud(tabId, hud);
    if (!current.submitClicked) {
      await notifyNeedsUser(
        current,
        'You took over this application in Chrome — review and submit when ready.',
        'taken-over',
      );
    }
    return { takenOver: true, hud };
  }

  async function focusNeedsUser() {
    const [state, settings] = await Promise.all([readState(), getSettings()]);
    const appUrl = `${settings?.appBase || 'https://linearbits.com/jobs'}/apply/ai`;
    const entries = aiApplyIsRecord(state.needsUser) ? Object.entries(state.needsUser).reverse() : [];
    for (const [id, target] of entries) {
      if (await focusTabTarget(target)) {
        return {
          focused: true,
          runId: aiApplyText(target?.runId || id.slice(AI_APPLY_NOTIFICATION_PREFIX.length), 64),
          appUrl,
        };
      }
    }
    return { focused: false, appUrl };
  }

  return {
    tick,
    isBusy: () => Boolean(tickPromise || current),
    toggleGeneration: () => toggleGeneration,
    runNow,
    getState,
    setEnabled,
    setProofScreenshots,
    resume,
    focusRunTab,
    focusNeedsUser,
    hudForTab,
    takeOverTab,
    snapshotRun,
    handleTabRemoved,
    handleTabCreated,
    handleNotificationClicked,
    isRunnerTab: (tabId) => Boolean(current && current.tabId === tabId),
  };
}
