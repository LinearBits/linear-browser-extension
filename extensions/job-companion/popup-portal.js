// Centralized LinearJob portal-login card (email, username, revealed password,
// explicit Fill login, and save-login-for-this-site) plus full Apply Inbox
// thread reader for Job Companion. Revealed passwords auto-clear after 30s and
// never enter storage. All email bodies render via textContent only.
globalThis.LinearJobPopupPortal = function createPopupPortal(ctx) {
  const { extensionApi, state, send, setStatus, openApp, writeClipboard, openSection, requestOrigins } = ctx;
  const $ = (id) => document.getElementById(id);

  const SECRET_TTL_MS = 30_000;
  let portalData = null;
  let revealedPassword = '';
  let secretTimer = null;
  let secretGen = 0;
  let confirmSharedFillHost = '';
  let fillInFlight = false;
  let credSeq = 0;
  let threadSeq = 0;
  let searchTimer = null;
  let lastPortalContextKey = '';
  let inboxScope = 'all';
  let activeThreadId = '';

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
      if (emailEl) emailEl.textContent = 'Connect Linear Job to view';
      if (userEl) userEl.textContent = '—';
      for (const b of [copyEmailBtn, copyUserBtn, copyPwBtn, revealBtn, fillBtn, saveToggleBtn]) {
        if (b) b.disabled = true;
      }
      if (hint) hint.textContent = 'Pair with Linear Job to use your apply email, username, and password.';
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
          : 'Email ready';
      statusBadge.className = `pill ${account || (identity.hasCustomPassword && !identity.sharedPasswordWeak) ? 'saved' : ''}`;
    }
    if (emailEl) emailEl.textContent = loginEmail || 'Setting up…';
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
        hint.textContent = `Saved login for ${account.siteLabel || account.siteKey}. Emails go to your LinearJob Apply Inbox.`;
      } else if (identity.hasCustomPassword && identity.sharedPasswordWeak) {
        hint.textContent = 'Your shared password is too weak. Update it in LinearJob Pipeline & inbox settings.';
      } else if (identity.hasCustomPassword) {
        hint.textContent = portalData.tabHost
          ? `Sign up on ${portalData.tabHost} with this email & shared password, then click Save for this site.`
          : 'Open an HTTPS employer login page to fill this email & shared password.';
      } else {
        hint.textContent = 'Set a shared portal password in LinearJob → Pipeline & inbox settings, or save a login below.';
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

  function formatShortTime(raw) {
    const ms = Date.parse(raw || '');
    if (!Number.isFinite(ms)) return '';
    const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60_000));
    if (diffMin < 1) return 'now';
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.round(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d`;
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(ms));
  }

  function syncInboxBadge(unread, badgeSeq = null) {
    if (badgeSeq !== null && badgeSeq !== state.inboxBadgeSeq) return;
    const badge = $('inboxUnreadBadge');
    if (badge && state.settings?.connected) {
      badge.textContent = `${unread} unread`;
      badge.className = `pill ${unread > 0 ? 'saved' : ''}`;
    }
    const trackStrip = $('trackInboxStrip');
    if (trackStrip) trackStrip.hidden = unread <= 0;
    const trackJump = $('trackInboxUnreadBadge');
    if (trackJump) {
      trackJump.hidden = unread <= 0;
      trackJump.textContent = String(unread);
    }
  }

  async function openThread(threadId) {
    const viewer = $('inboxThreadViewer');
    const bodyEl = $('inboxThreadMessages');
    const titleEl = $('inboxThreadSubject');
    const openWebBtn = $('inboxOpenThreadWebBtn');
    if (!viewer || !bodyEl) return;
    activeThreadId = threadId;
    viewer.hidden = false;
    bodyEl.replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'note';
    loading.textContent = 'Loading messages…';
    bodyEl.append(loading);
    try {
      const res = await send('getInboxThread', { id: threadId });
      if (activeThreadId !== threadId) return;
      if (titleEl) titleEl.textContent = res.thread?.subject || '(no subject)';
      if (openWebBtn) {
        openWebBtn.onclick = () => openApp(`/pipeline/inbox?thread=${encodeURIComponent(threadId)}`).catch(() => {});
      }
      bodyEl.replaceChildren();
      const msgs = Array.isArray(res.messages) ? res.messages : [];
      if (!msgs.length) {
        const empty = document.createElement('p');
        empty.className = 'note';
        empty.textContent = 'No messages in this thread.';
        bodyEl.append(empty);
      }
      for (const msg of msgs) {
        const wrap = document.createElement('article');
        wrap.className = 'inbox-msg';
        const meta = document.createElement('div');
        meta.className = 'row-between';
        const who = document.createElement('strong');
        who.textContent = msg.direction === 'outbound' ? 'You' : msg.fromName || msg.fromAddress || 'Sender';
        const when = document.createElement('span');
        when.className = 'muted';
        when.textContent = formatShortTime(msg.receivedAt);
        meta.append(who, when);
        const text = document.createElement('pre');
        text.textContent = msg.bodyText || '(empty message body)';
        wrap.append(meta, text);
        bodyEl.append(wrap);
      }
      if (res.thread?.unreadCount > 0) {
        const badgeSeq = (state.inboxBadgeSeq = (state.inboxBadgeSeq || 0) + 1);
        const marked = await send('markInboxThreadRead', { id: threadId }).catch(() => null);
        if (marked && typeof marked.unreadCount === 'number') {
          syncInboxBadge(marked.unreadCount, badgeSeq);
          const rows = $('inboxThreadsList')?.querySelectorAll?.('button.inbox-thread-row') || [];
          for (const row of rows) {
            if (row.dataset?.threadId === threadId) {
              row.dataset.unread = 'false';
              row.querySelector('.inbox-thread-dot')?.remove();
            }
          }
        }
      }
    } catch (err) {
      if (activeThreadId !== threadId) return;
      bodyEl.replaceChildren();
      const fail = document.createElement('p');
      fail.className = 'note';
      fail.textContent = err?.message || 'Could not load email thread.';
      bodyEl.append(fail);
    }
  }

  async function loadInboxThreads({ updateBadge = true } = {}) {
    const list = $('inboxThreadsList');
    if (!list) return;
    if (!state.settings?.connected) {
      list.replaceChildren();
      return;
    }
    const jobBtn = $('inboxScopeJobBtn');
    const hasApp = Boolean(state.application?.id);
    if (jobBtn) {
      jobBtn.disabled = !hasApp;
      if (!hasApp && inboxScope === 'job') inboxScope = 'all';
    }
    $('inboxScopeAllBtn')?.setAttribute('aria-pressed', String(inboxScope === 'all'));
    jobBtn?.setAttribute('aria-pressed', String(inboxScope === 'job'));

    const seq = ++threadSeq;
    const badgeSeq = updateBadge ? (state.inboxBadgeSeq = (state.inboxBadgeSeq || 0) + 1) : null;
    const q = $('inboxSearchInput')?.value?.trim() || '';
    try {
      const res = await send('listInboxThreads', {
        folder: 'inbox',
        limit: 12,
        q,
        ...(inboxScope === 'job' && hasApp ? { applicationId: state.application.id } : {}),
      });
      if (seq !== threadSeq) return;
      if (updateBadge && typeof res.unreadCount === 'number') {
        syncInboxBadge(Number(res.unreadCount || 0), badgeSeq);
      }
      list.replaceChildren();
      const threads = Array.isArray(res.threads) ? res.threads : [];
      if (!threads.length) {
        const empty = document.createElement('li');
        empty.className = 'note';
        empty.textContent =
          inboxScope === 'job'
            ? 'No emails linked to this application yet.'
            : 'No emails in your Apply Inbox yet.';
        list.append(empty);
        return;
      }
      for (const t of threads) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'inbox-thread-row';
        btn.dataset.threadId = t.id;
        btn.dataset.unread = String(t.unreadCount > 0);
        const top = document.createElement('span');
        top.className = 'inbox-thread-top';
        if (t.unreadCount > 0) {
          const dot = document.createElement('span');
          dot.className = 'inbox-thread-dot';
          dot.setAttribute('aria-hidden', 'true');
          top.append(dot);
        }
        const who = document.createElement('strong');
        who.textContent = t.counterpartName || t.counterpart || 'Unknown sender';
        const time = document.createElement('span');
        time.className = 'muted';
        time.textContent = formatShortTime(t.lastMessageAt);
        top.append(who, time);
        const subj = document.createElement('span');
        subj.className = 'inbox-thread-sub';
        subj.textContent = t.subject || '(no subject)';
        btn.append(top, subj);
        if (t.preview) {
          const preview = document.createElement('span');
          preview.className = 'inbox-thread-preview';
          preview.textContent = t.preview;
          btn.append(preview);
        }
        btn.addEventListener('click', () => {
          void openThread(t.id);
        });
        li.append(btn);
        list.append(li);
      }
    } catch {
      if (seq !== threadSeq) return;
      list.replaceChildren();
      const fail = document.createElement('li');
      fail.className = 'note';
      fail.textContent = 'Could not load Apply Inbox emails.';
      list.append(fail);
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
        setStatus('Portal login saved to LinearJob.', 'ok');
        await loadPortalCredentials();
      } catch (err) {
        setStatus(err?.message || 'Could not save portal login.', 'err');
      }
    });

    $('inboxScopeAllBtn')?.addEventListener('click', () => {
      inboxScope = 'all';
      void loadInboxThreads();
    });
    $('inboxScopeJobBtn')?.addEventListener('click', () => {
      inboxScope = 'job';
      void loadInboxThreads();
    });
    $('inboxSearchInput')?.addEventListener('input', () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchTimer = null;
        void loadInboxThreads();
      }, 180);
    });
    $('inboxOpenWebBtn')?.addEventListener('click', () => {
      const appId = inboxScope === 'job' && state.application?.id ? `?app=${encodeURIComponent(state.application.id)}` : '';
      openApp(`/pipeline/inbox${appId}`).catch(() => {});
    });
    $('inboxCloseViewerBtn')?.addEventListener('click', () => {
      activeThreadId = '';
      const viewer = $('inboxThreadViewer');
      if (viewer) viewer.hidden = true;
    });
    $('trackOpenInboxBtn')?.addEventListener('click', () => {
      openSection?.('apply', 'inboxPanel');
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
  return { loadPortalCredentials, loadInboxThreads, clearPortalSecret };
};
