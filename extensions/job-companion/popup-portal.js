// Centralized Linear Jobs portal-login card (email, username, revealed password,
// explicit Fill login, and save-login-for-this-site) for Job Companion.
// Revealed passwords auto-clear after 30s and never enter storage.
globalThis.LinearJobPopupPortal = function createPopupPortal(ctx) {
  const { extensionApi, state, send, setStatus, openApp, writeClipboard, requestOrigins } = ctx;
  const $ = (id) => document.getElementById(id);

  const SECRET_TTL_MS = 30_000;
  let portalData = null;
  let revealedPassword = '';
  let secretTimer = null;
  let secretGen = 0;
  let confirmSharedFillHost = '';
  let fillInFlight = false;
  let credSeq = 0;
  let lastPortalContextKey = '';

  function portalContextKey() {
    return [portalData?.portalUrl || '', portalData?.tabHost || '', portalData?.portalAccount?.id || '', state.application?.id || ''].join('|');
  }

  function populateSaveFormDefaults(force = false) {
    const identity = portalData?.identity || {};
    const account = portalData?.portalAccount || null;
    const loginEmail = account?.loginEmail || identity.email || '';
    const loginUser = account?.username || identity.username || '';
    const sharedUsable = Boolean(identity.hasCustomPassword && !identity.sharedPasswordWeak);
    const urlInput = $('portalSaveUrlInput');
    const labelInput = $('portalSaveLabelInput');
    const userInput = $('portalSaveUsernameInput');
    const pwInput = $('portalSavePasswordInput');
    const sharedCheck = $('portalUseSharedCheck');
    if (urlInput && (force || !urlInput.value)) urlInput.value = portalData?.portalUrl || '';
    if (labelInput && (force || !labelInput.value)) labelInput.value = portalData?.siteLabel || state.job?.company || '';
    if (userInput && (force || !userInput.value)) userInput.value = loginEmail || loginUser || '';
    if (force && pwInput) pwInput.value = '';
    if (force && sharedCheck) sharedCheck.checked = sharedUsable;
    if (pwInput) pwInput.disabled = Boolean(sharedCheck?.checked && sharedUsable);
  }

  function clearPortalSecret() {
    secretGen += 1;
    revealedPassword = '';
    confirmSharedFillHost = '';
    if (secretTimer) {
      clearTimeout(secretTimer);
      secretTimer = null;
    }
    const identity = portalData?.identity || {};
    const hasPassword = Boolean(portalData?.portalAccount || (identity.hasCustomPassword && !identity.sharedPasswordWeak));
    const pwText = $('portalPasswordText');
    const revealBtn = $('portalRevealPasswordBtn');
    const fillBtn = $('portalFillLoginBtn');
    if (pwText) {
      pwText.textContent = !identity.secretsReady && portalData?.connected
        ? 'Unavailable'
        : hasPassword
          ? '••••••••••••'
          : 'Not set yet';
    }
    if (revealBtn) revealBtn.textContent = 'Reveal';
    if (fillBtn) fillBtn.textContent = 'Fill login';
  }

  function armSecretClear() {
    if (secretTimer) clearTimeout(secretTimer);
    secretTimer = setTimeout(clearPortalSecret, SECRET_TTL_MS);
  }

  function activeTarget() {
    if (portalData?.portalAccount?.id) return { target: 'account', accountId: portalData.portalAccount.id };
    return { target: 'shared' };
  }

  function renderPortalCredentials() {
    const panel = $('portalLoginPanel');
    if (!panel) return;
    const statusBadge = $('portalStatusBadge');
    const emailEl = $('portalEmailText');
    const userEl = $('portalUsernameText');
    const copyEmailBtn = $('portalCopyEmailBtn');
    const copyUserBtn = $('portalCopyUsernameBtn');
    const copyPwBtn = $('portalCopyPasswordBtn');
    const revealBtn = $('portalRevealPasswordBtn');
    const fillBtn = $('portalFillLoginBtn');
    const saveToggleBtn = $('portalToggleSaveBtn');
    const hint = $('portalHint');
    const sharedWrap = $('portalUseSharedWrap');

    if (!state.settings?.connected || !portalData?.connected) {
      if (statusBadge) {
        statusBadge.textContent = 'Unpaired';
        statusBadge.className = 'pill';
      }
      if (emailEl) emailEl.textContent = 'Connect Linear Jobs to view';
      if (userEl) userEl.textContent = '—';
      for (const b of [copyEmailBtn, copyUserBtn, copyPwBtn, revealBtn, fillBtn, saveToggleBtn]) {
        if (b) b.disabled = true;
      }
      if (hint) hint.textContent = 'Pair with Linear Jobs to use your apply email, username, and password.';
      return;
    }

    const identity = portalData.identity || {};
    const account = portalData.portalAccount || null;
    const loginEmail = account?.loginEmail || identity.email || '';
    const loginUser = account?.username || identity.username || '';
    const hasPassword = Boolean(account || (identity.hasCustomPassword && !identity.sharedPasswordWeak));

    if (statusBadge) {
      statusBadge.textContent = account
        ? 'Site saved'
        : identity.hasCustomPassword
          ? identity.sharedPasswordWeak
            ? 'Weak password'
            : 'Shared login'
          : loginEmail ? 'Email ready' : 'Email unavailable';
      statusBadge.className = `pill ${account || (identity.hasCustomPassword && !identity.sharedPasswordWeak) ? 'saved' : ''}`;
    }
    if (emailEl) emailEl.textContent = loginEmail || 'No apply address yet';
    if (userEl) userEl.textContent = loginUser || '—';
    if (copyEmailBtn) copyEmailBtn.disabled = !loginEmail;
    if (copyUserBtn) copyUserBtn.disabled = !loginUser;
    if (revealBtn) revealBtn.disabled = !hasPassword || !identity.secretsReady;
    if (copyPwBtn) copyPwBtn.disabled = !hasPassword || !identity.secretsReady;
    if (fillBtn) fillBtn.disabled = fillInFlight || !hasPassword || !identity.secretsReady || !portalData.tabHost;
    if (saveToggleBtn) saveToggleBtn.disabled = !identity.secretsReady;

    const pwText = $('portalPasswordText');
    if (pwText && !revealedPassword) {
      pwText.textContent = !identity.secretsReady
        ? 'Unavailable'
        : hasPassword
          ? '••••••••••••'
          : 'Not set yet';
    }

    if (hint) {
      if (!identity.secretsReady) {
        hint.textContent = 'Encrypted password storage is unavailable on this server right now.';
      } else if (account) {
        hint.textContent = `Saved login for ${account.siteLabel || account.siteKey}. Emails go to your Linear Jobs apply inbox.`;
      } else if (identity.hasCustomPassword && identity.sharedPasswordWeak) {
        hint.textContent = 'Your shared password is too weak. Update it in Linear Jobs Pipeline & inbox settings.';
      } else if (identity.hasCustomPassword) {
        hint.textContent = portalData.tabHost
          ? `Sign up on ${portalData.tabHost} with this email & shared password, then click Save for this site.`
          : 'Open an HTTPS employer login page to fill this email & shared password.';
      } else {
        hint.textContent = 'Set a shared portal password in Linear Jobs → Pipeline & inbox settings, or save a login below.';
      }
    }

    const contextKey = portalContextKey();
    const contextChanged = contextKey !== lastPortalContextKey;
    if (contextChanged) {
      lastPortalContextKey = contextKey;
      const form = $('portalSaveForm');
      if (form) form.hidden = true;
    }
    if (sharedWrap) sharedWrap.hidden = !(identity.hasCustomPassword && !identity.sharedPasswordWeak);
    populateSaveFormDefaults(contextChanged);
  }

  async function loadPortalCredentials() {
    if (!$('portalLoginPanel')) return;
    if (!state.settings?.connected) {
      portalData = null;
      clearPortalSecret();
      renderPortalCredentials();
      return;
    }
    const seq = ++credSeq;
    try {
      const res = await send('getPortalCredentials', {
        url: state.job?.applyUrl || state.job?.canonicalUrl || state.job?.url || '',
        ats: state.job?.ats || '',
        company: state.job?.company || '',
        applicationId: state.application?.id || '',
      });
      if (seq !== credSeq) return;
      portalData = res;
      clearPortalSecret();
      renderPortalCredentials();
    } catch {
      if (seq !== credSeq) return;
      const hint = $('portalHint');
      if (hint) hint.textContent = 'Could not load portal credentials. Refresh to retry.';
    }
  }

  function bindEvents() {
    $('portalRefreshBtn')?.addEventListener('click', () => void loadPortalCredentials());
    $('portalOpenSettingsBtn')?.addEventListener('click', () =>
      openApp('/settings/pipeline#apply-identity').catch(() => {}),
    );
    $('portalCopyEmailBtn')?.addEventListener('click', async () => {
      const val = portalData?.portalAccount?.loginEmail || portalData?.identity?.email;
      if (!val) return;
      await writeClipboard(val);
      setStatus('Apply email copied.', 'ok');
    });
    $('portalCopyUsernameBtn')?.addEventListener('click', async () => {
      const val = portalData?.portalAccount?.username || portalData?.identity?.username;
      if (!val) return;
      await writeClipboard(val);
      setStatus('Portal username copied.', 'ok');
    });
    $('portalRevealPasswordBtn')?.addEventListener('click', async () => {
      if (revealedPassword) {
        clearPortalSecret();
        return;
      }
      const btn = $('portalRevealPasswordBtn');
      if (btn) btn.disabled = true;
      const gen = secretGen;
      try {
        const res = await send('revealPortalPassword', activeTarget());
        if (gen !== secretGen) return;
        revealedPassword = res.password || '';
        const pwText = $('portalPasswordText');
        if (pwText) pwText.textContent = revealedPassword;
        if (btn) btn.textContent = 'Hide';
        armSecretClear();
      } catch (err) {
        if (gen === secretGen) setStatus(err?.message || 'Could not reveal password.', 'err');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    $('portalCopyPasswordBtn')?.addEventListener('click', async () => {
      const gen = secretGen;
      try {
        const pw = revealedPassword || (await send('revealPortalPassword', activeTarget())).password;
        if (gen !== secretGen) return;
        if (!pw) throw new Error('No password saved yet.');
        await writeClipboard(pw);
        if (gen === secretGen) setStatus('Portal password copied.', 'ok');
      } catch (err) {
        if (gen === secretGen) setStatus(err?.message || 'Could not copy password.', 'err');
      }
    });
    $('portalFillLoginBtn')?.addEventListener('click', async () => {
      if (fillInFlight) return;
      const host = portalData?.tabHost || '';
      if (!host) {
        setStatus('Open an HTTPS employer login page first.', 'warn');
        return;
      }
      const target = activeTarget();
      if (target.target === 'shared' && confirmSharedFillHost !== host) {
        confirmSharedFillHost = host;
        const btn = $('portalFillLoginBtn');
        if (btn) btn.textContent = `Confirm on ${host}`;
        setStatus(`Click again to fill your shared login on ${host}.`, 'warn');
        armSecretClear();
        return;
      }
      const btn = $('portalFillLoginBtn');
      fillInFlight = true;
      if (btn) btn.disabled = true;
      try {
        const activeTabUrl = portalData?.tabUrl || `https://${host}/`;
        if (typeof requestOrigins === 'function') {
          await requestOrigins([activeTabUrl]);
        }
        const res = await send('fillPortalLogin', { ...target, confirmHost: host });
        clearPortalSecret();
        const count = Array.isArray(res.filled) ? res.filled.length : 0;
        setStatus(
          count ? `Filled ${res.filled.join(', ')} on ${res.host}.` : `No empty login fields found on ${res.host}.`,
          count ? 'ok' : 'warn',
        );
      } catch (err) {
        clearPortalSecret();
        setStatus(err?.message || 'Could not fill login.', 'err');
      } finally {
        fillInFlight = false;
        renderPortalCredentials();
      }
    });
    $('portalToggleSaveBtn')?.addEventListener('click', () => {
      const form = $('portalSaveForm');
      if (!form) return;
      const opening = form.hidden;
      if (opening) populateSaveFormDefaults(true);
      form.hidden = !opening;
    });
    $('portalCancelSaveBtn')?.addEventListener('click', () => {
      const pwInput = $('portalSavePasswordInput');
      if (pwInput) pwInput.value = '';
      const form = $('portalSaveForm');
      if (form) form.hidden = true;
    });
    $('portalUseSharedCheck')?.addEventListener('change', (e) => {
      const pwInput = $('portalSavePasswordInput');
      if (pwInput) {
        pwInput.disabled = e.target.checked;
        if (e.target.checked) pwInput.value = '';
      }
    });
    $('portalSaveSubmitBtn')?.addEventListener('click', async () => {
      const url = $('portalSaveUrlInput')?.value?.trim() || '';
      const label = $('portalSaveLabelInput')?.value?.trim() || '';
      const username = $('portalSaveUsernameInput')?.value?.trim() || '';
      const useShared = Boolean($('portalUseSharedCheck')?.checked);
      const pw = $('portalSavePasswordInput')?.value || '';
      const loginEmail = username.includes('@')
        ? username
        : portalData?.portalAccount?.loginEmail || portalData?.identity?.email || '';
      const siteKey = portalData?.siteKey && url === portalData?.portalUrl ? portalData.siteKey : '';
      try {
        await send('savePortalAccount', {
          loginUrl: url,
          ...(siteKey ? { siteKey } : {}),
          siteLabel: label,
          username,
          ...(loginEmail ? { loginEmail } : {}),
          useSharedPassword: useShared,
          password: useShared ? '' : pw,
        });
        const pwInput = $('portalSavePasswordInput');
        if (pwInput) pwInput.value = '';
        const form = $('portalSaveForm');
        if (form) form.hidden = true;
        setStatus('Portal login saved to Linear Jobs.', 'ok');
        await loadPortalCredentials();
      } catch (err) {
        setStatus(err?.message || 'Could not save portal login.', 'err');
      }
    });

    $('inboxOpenWebBtn')?.addEventListener('click', () => {
      const appId = state.application?.id ? `?app=${encodeURIComponent(state.application.id)}` : '';
      openApp(`/pipeline/inbox${appId}`).catch(() => {});
    });
    $('trackOpenInboxBtn')?.addEventListener('click', () => {
      openApp('/pipeline/inbox').catch(() => {});
    });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', clearPortalSecret);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) clearPortalSecret();
      });
    }
    extensionApi?.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === 'local' && changes?.linearJobSettings) {
        clearPortalSecret();
      }
    });
  }

  bindEvents();
  return { loadPortalCredentials, clearPortalSecret };
};
