// Account creation, sign-in, auth-mode switching, and email/code verification steps for AI Apply.
import {
  AiApplyStop,
  aiApplyIsRecord,
  aiApplyIsScopeError,
  aiApplyText,
} from './ai-apply-helpers.js';
import { aiApplyVerificationLinkTrusted } from './ai-apply-controls.js';

export function createAiApplyAuthSteps({
  api,
  timing,
  now,
  sleep,
  transport,
  checkedHttpsUrl,
  page,
  handleUnknown,
}) {
  const {
    siteLabel,
    profileOf,
    runRequest,
    keepAlive,
    assertLive,
    checkpoint,
    currentTab,
    waitForTab,
    navigate,
    sendEvent,
    handOff,
    beginTransition,
  } = transport;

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
      if (
        !target ||
        (!ctx.allowedOrigins.has(target.origin) && !passwordAllowed(ctx, target.href))
      ) {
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

  return {
    settleProgress,
    handleSignup,
    handleSignin,
    handleAuthChoice,
    handleVerification,
  };
}
