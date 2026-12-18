import test from 'node:test';
import assert from 'node:assert/strict';
import { createPortalController } from '../background-portal.js';
import { createMessageAuthorizer } from '../background-auth.js';
import { fillPortalCredentials } from '../portal-fill.js';
import '../popup-portal.js';

function makeController(overrides = {}) {
  const calls = [];
  const injected = [];
  const ctrl = createPortalController({
    apiRequest: async (path, opts) => {
      calls.push({ path, opts });
      if (overrides.api) return overrides.api(path, opts);
      return {};
    },
    getSettings: async () =>
      overrides.settings || { apiBase: 'https://linearbits.com', connectionToken: 'ljx_tok' },
    getActiveTab: async () =>
      overrides.tab || { id: 7, url: 'https://acme.wd5.myworkdayjobs.com/en-US/jobs/1?secret=1' },
    executeWithDeps: async (details) => {
      injected.push(details);
      return [{ result: { filled: ['Email', 'Password'], host: 'acme.wd5.myworkdayjobs.com' } }];
    },
    boundedText: (v, max = 200) => String(v || '').trim().slice(0, max),
    isRecord: (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v)),
  });
  return { ctrl, calls, injected };
}

test('getPortalCredentials strips query params and omits unexpected password fields', async () => {
  const { ctrl, calls } = makeController({
    api: async () => ({
      identity: {
        email: 'ada@careers.linearbits.com',
        username: 'ada1234',
        inboxStatus: 'active',
        secretsReady: true,
        hasCustomPassword: true,
        password: 'LEAK',
      },
      siteKey: 'workday:acme.wd5.myworkdayjobs.com',
      siteLabel: 'Acme (Workday)',
      portalAccount: {
        id: 'acct-1',
        siteKey: 'workday:acme.wd5.myworkdayjobs.com',
        siteLabel: 'Acme (Workday)',
        loginUrl: 'https://acme.wd5.myworkdayjobs.com/login?token=abc',
        username: 'ada@careers.linearbits.com',
        loginEmail: 'ada@careers.linearbits.com',
        password: 'LEAK',
      },
      accountsCount: 3,
    }),
  });
  const res = await ctrl.getPortalCredentials({ ats: 'workday', company: 'Acme' });
  assert.equal(calls[0].path.includes('secret=1'), false);
  assert.equal('password' in res.identity, false);
  assert.equal('password' in res.portalAccount, false);
  assert.equal(res.portalAccount.loginUrl, 'https://acme.wd5.myworkdayjobs.com/login');
  assert.equal(res.activeHost, 'acme.wd5.myworkdayjobs.com');
  assert.equal(res.tabHost, 'acme.wd5.myworkdayjobs.com');
  assert.equal(res.accountsCount, 3);
});

test('getPortalCredentials separates tabHost from external applyUrl portalUrl', async () => {
  const { ctrl } = makeController({
    tab: { id: 9, url: 'https://www.linkedin.com/jobs/view/12345' },
    api: async () => ({
      identity: { email: 'ada@careers.linearbits.com', username: 'ada1', secretsReady: true, hasCustomPassword: true },
      siteKey: 'workday:acme.wd5.myworkdayjobs.com',
      siteLabel: 'Acme (Workday)',
      portalUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/jobs/1',
      portalAccount: null,
      accountsCount: 0,
    }),
  });
  const res = await ctrl.getPortalCredentials({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/jobs/1' });
  assert.equal(res.tabHost, 'www.linkedin.com');
  assert.equal(res.activeHost, 'acme.wd5.myworkdayjobs.com');
});

test('savePortalAccount rejects empty or non-HTTPS loginUrl', async () => {
  const httpCase = makeController({ tab: { id: 10, url: 'http://insecure.example.com/login' } });
  await assert.rejects(
    () => httpCase.ctrl.savePortalAccount({ loginUrl: 'http://insecure.example.com/login', username: 'ada', password: 'Password!1' }),
    /HTTPS/,
  );
  assert.equal(httpCase.calls.length, 0);

  const emptyCase = makeController({ tab: { id: 11, url: 'chrome://extensions' } });
  await assert.rejects(
    () => emptyCase.ctrl.savePortalAccount({ loginUrl: '', username: 'ada', password: 'Password!1' }),
    /HTTPS/,
  );
  assert.equal(emptyCase.calls.length, 0);
});

test('fillPortalLogin fails closed when accountHost is missing or siteKey is a full URL', async () => {
  const missingHost = makeController({
    api: async () => ({
      password: 'SiteSpecificPassword!1',
      email: 'ada@careers.linearbits.com',
      username: 'ada@careers.linearbits.com',
      siteKey: '',
      loginUrl: '',
    }),
  });
  await assert.rejects(
    () => missingHost.ctrl.fillPortalLogin({ target: 'account', accountId: 'acct-no-host' }),
    /no verified host/,
  );
  assert.equal(missingHost.injected.length, 0);

  const fullUrlSiteKey = makeController({
    api: async () => ({
      password: 'SiteSpecificPassword!1',
      email: 'ada@careers.linearbits.com',
      username: 'ada@careers.linearbits.com',
      siteKey: 'https://evil.example.com/login',
      loginUrl: '',
    }),
  });
  await assert.rejects(
    () => fullUrlSiteKey.ctrl.fillPortalLogin({ target: 'account', accountId: 'acct-url-key' }),
    /belongs to evil\.example\.com/,
  );
  assert.equal(fullUrlSiteKey.injected.length, 0);
});

test('uploadResume sends FormData with Bearer token, enforces 25 MiB cap and extension allowlist', async () => {
  const fetches = [];
  const ctrl = createPortalController({
    apiRequest: async () => ({}),
    getSettings: async () => ({ apiBase: 'https://linearbits.com', connectionToken: 'ljx_upload_tok' }),
    getActiveTab: async () => ({ id: 1, url: 'https://linearbits.com/jobs' }),
    executeWithDeps: async () => [],
    boundedText: (v, max = 200) => String(v || '').trim().slice(0, max),
    isRecord: (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v)),
    fetchImpl: async (url, init) => {
      fetches.push({ url, init });
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 'res-new-1', resume: { id: 'res-new-1', title: 'My CV' } }),
      };
    },
  });
  const ok = await ctrl.uploadResume({
    filename: 'My_CV.pdf',
    mimeType: 'application/pdf',
    base64: Buffer.from('%PDF-1.4 test').toString('base64'),
    title: 'My CV',
  });
  assert.equal(ok.id, 'res-new-1');
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, 'https://linearbits.com/api/extension/v1/resumes');
  assert.equal(fetches[0].init.headers.Authorization, 'Bearer ljx_upload_tok');
  assert.equal('Content-Type' in fetches[0].init.headers, false);
  assert.equal(fetches[0].init.body instanceof FormData, true);
  assert.equal(fetches[0].init.body.get('title'), 'My CV');
  assert.equal(fetches[0].init.body.get('file').name, 'My_CV.pdf');

  await assert.rejects(
    () => ctrl.uploadResume({ filename: 'evil.exe', base64: Buffer.from('x').toString('base64') }),
    /PDF, DOCX, or TXT/,
  );
  await assert.rejects(
    () => ctrl.uploadResume({ filename: 'huge.pdf', base64: 'A'.repeat(Math.ceil((25 * 1024 * 1024 * 4) / 3) + 16) }),
    /25 MB/,
  );
  const disconnected = makeController({ settings: { apiBase: 'https://linearbits.com', connectionToken: '' } });
  await assert.rejects(
    () => disconnected.ctrl.uploadResume({ filename: 'ok.txt', base64: Buffer.from('hi').toString('base64') }),
    /Connect Linear Job/,
  );
});

test('fillPortalLogin enforces host confirmation for shared password and host match for saved accounts', async () => {
  const shared = makeController({
    api: async () => ({
      password: 'StrongPassword!123',
      email: 'ada@careers.linearbits.com',
      username: 'ada1234',
    }),
  });
  await assert.rejects(
    () => shared.ctrl.fillPortalLogin({ target: 'shared', confirmHost: 'other.example.com' }),
    /Confirm filling your shared password/,
  );
  const okShared = await shared.ctrl.fillPortalLogin({
    target: 'shared',
    confirmHost: 'acme.wd5.myworkdayjobs.com',
  });
  assert.deepEqual(okShared.filled, ['Email', 'Password']);
  assert.equal(shared.injected.length, 1);

  const wrongHost = makeController({
    api: async () => ({
      password: 'SiteSpecificPassword!1',
      email: 'ada@careers.linearbits.com',
      username: 'ada@careers.linearbits.com',
      siteKey: 'workday:other.wd5.myworkdayjobs.com',
      loginUrl: 'https://other.wd5.myworkdayjobs.com/login',
    }),
  });
  await assert.rejects(
    () => wrongHost.ctrl.fillPortalLogin({ target: 'account', accountId: 'acct-1' }),
    /belongs to other\.wd5\.myworkdayjobs\.com/,
  );
  assert.equal(wrongHost.injected.length, 0);

  const httpTab = makeController({ tab: { id: 8, url: 'http://insecure.example.com/login' } });
  await assert.rejects(
    () => httpTab.ctrl.fillPortalLogin({ target: 'shared', confirmHost: 'insecure.example.com' }),
    /HTTPS/,
  );
});

test('getInboxThread defensively clears bodyHtml and listInboxThreads passes applicationId', async () => {
  const { ctrl, calls } = makeController({
    api: async (path) => {
      if (path.startsWith('/inbox/threads?')) {
        return { address: 'ada@careers.linearbits.com', unreadCount: 1, total: 1, threads: [{ id: 't-1', subject: 'Hi', unreadCount: 1 }] };
      }
      return {
        thread: { id: 't-1', subject: 'Hi', unreadCount: 1 },
        messages: [{ id: 1, direction: 'inbound', bodyText: 'Hello', bodyHtml: '<script>x</script>' }],
      };
    },
  });
  const list = await ctrl.listInboxThreads({ applicationId: 'app-1' });
  assert.match(calls[0].path, /application=app-1/);
  assert.equal(list.threads.length, 1);

  const detail = await ctrl.getInboxThread({ id: 't-1' });
  assert.equal(detail.messages[0].bodyText, 'Hello');
  assert.equal('bodyHtml' in detail.messages[0], false);
});

test('authorizeMessage keeps all portal and inbox actions strictly privileged', () => {
  const auth = createMessageAuthorizer({
    extensionApi: { runtime: { id: 'ext-id', getURL: () => 'chrome-extension://ext-id/' } },
    isTrustedWorkspaceSenderUrl: () => true,
  });
  const actions = [
    'getPortalCredentials',
    'revealPortalPassword',
    'savePortalAccount',
    'fillPortalLogin',
    'listInboxThreads',
    'getInboxThread',
    'markInboxThreadRead',
    'uploadResume',
  ];
  for (const action of actions) {
    assert.deepEqual(
      auth({ action }, { id: 'ext-id', frameId: 0, url: 'https://linearbits.com/jobs', tab: { id: 1, url: 'https://linearbits.com/jobs' } }),
      { ok: false, error: 'Unauthorized sender.' },
    );
    assert.equal(
      auth({ action }, { id: 'ext-id', frameId: 0, url: 'chrome-extension://ext-id/popup.html' }),
      null,
    );
  }
});

test('fillPortalCredentials handles Workday camelCase fields, skips sensitive/prefilled inputs, and enforces HTTPS/host', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevEvent = globalThis.Event;
  const prevInput = globalThis.HTMLInputElement;
  function makeInput({ type = 'text', name = '', id = '', automationId = '', value = '', display = 'block', form = null, parentElement = null } = {}) {
    const events = [];
    return {
      type, name, id, value, disabled: false, readOnly: false, autocomplete: '', placeholder: '', form, parentElement, events,
      _attrs: { 'data-automation-id': automationId },
      getAttribute(k) { return this._attrs[k] || ''; },
      closest() { return form; },
      getBoundingClientRect() { return display === 'none' ? { width: 0, height: 0 } : { width: 200, height: 32 }; },
      dispatchEvent(ev) { events.push(ev.type); },
    };
  }
  try {
    globalThis.Event = class { constructor(type) { this.type = type; } };
    globalThis.HTMLInputElement = function () {};
    const formA = {
      inputs: [],
      contains(el) { return this.inputs.includes(el); },
      querySelectorAll(sel) { return sel === 'input' ? this.inputs : []; },
    };
    const formB = {
      inputs: [],
      contains(el) { return this.inputs.includes(el); },
      querySelectorAll(sel) { return sel === 'input' ? this.inputs : []; },
    };
    const emailEl = makeInput({ type: 'text', automationId: 'emailAddress', form: formA });
    const pwEl = makeInput({ type: 'password', automationId: 'password', form: formA });
    const confirmEl = makeInput({ type: 'password', automationId: 'verifyPassword', form: formA });
    const secondUnrelatedPw = makeInput({ type: 'password', name: 'newSecret', form: formA });
    const otpEl = makeInput({ type: 'text', name: 'otpCode', form: formA });
    const currentPwEl = makeInput({ type: 'password', name: 'currentPassword', form: formA });
    const oldPwEl = makeInput({ type: 'password', name: 'oldPassword', form: formA });
    const hiddenEl = makeInput({ type: 'password', display: 'none', form: formA });
    const prefilledEl = makeInput({ type: 'email', name: 'email', value: 'keep@me.com', form: formA });
    const crossFormEmail = makeInput({ type: 'email', name: 'email', form: formB });
    const crossFormConfirmPw = makeInput({ type: 'password', name: 'confirmPassword', form: formB });
    formA.inputs = [emailEl, pwEl, confirmEl, secondUnrelatedPw, otpEl, currentPwEl, oldPwEl, hiddenEl, prefilledEl];
    formB.inputs = [crossFormEmail, crossFormConfirmPw];
    const all = [...formA.inputs, ...formB.inputs];
    globalThis.window = {
      location: { protocol: 'https:', hostname: 'acme.wd5.myworkdayjobs.com' },
      getComputedStyle: (el) => ({ display: el.getBoundingClientRect().width === 0 ? 'none' : 'block', visibility: 'visible', opacity: '1' }),
    };
    globalThis.document = { body: {}, documentElement: {}, querySelectorAll: (sel) => (sel === 'input' ? all : []) };

    const res = fillPortalCredentials({
      email: 'ada@careers.linearbits.com',
      username: 'ada1234',
      password: 'StrongPassword!123',
      expectedHost: 'acme.wd5.myworkdayjobs.com',
    });
    assert.deepEqual(res.filled, ['Password', 'Confirm password', 'Email']);
    assert.equal(emailEl.value, 'ada@careers.linearbits.com');
    assert.equal(pwEl.value, 'StrongPassword!123');
    assert.equal(confirmEl.value, 'StrongPassword!123');
    assert.equal(secondUnrelatedPw.value, '');
    assert.equal(crossFormEmail.value, '');
    assert.equal(crossFormConfirmPw.value, '');
    assert.deepEqual(emailEl.events, ['input', 'change']);
    assert.equal(otpEl.value, '');
    assert.equal(currentPwEl.value, '');
    assert.equal(oldPwEl.value, '');
    assert.equal(hiddenEl.value, '');
    assert.equal(prefilledEl.value, 'keep@me.com');

    // Detached password input must NOT widen to unrelated document inputs.
    const orphanPw = makeInput({ type: 'password', name: 'password' });
    const unrelatedEmail = makeInput({ type: 'email', name: 'email' });
    globalThis.document = { body: {}, documentElement: {}, querySelectorAll: (sel) => (sel === 'input' ? [orphanPw, unrelatedEmail] : []) };
    const orphanRes = fillPortalCredentials({
      email: 'ada@careers.linearbits.com',
      username: 'ada1234',
      password: 'StrongPassword!123',
      expectedHost: 'acme.wd5.myworkdayjobs.com',
    });
    assert.deepEqual(orphanRes.filled, ['Password']);
    assert.equal(unrelatedEmail.value, '');

    // ::1 loopback allowed for local dev.
    globalThis.window.location = { protocol: 'http:', hostname: '::1' };
    const loopbackRes = fillPortalCredentials({ email: 'a@b.com', password: '', expectedHost: '::1' });
    assert.equal(loopbackRes.host, '::1');
    globalThis.window.location = { protocol: 'https:', hostname: 'acme.wd5.myworkdayjobs.com' };

    assert.throws(
      () => fillPortalCredentials({ email: 'a@b.com', expectedHost: 'evil.example.com' }),
      /not acme\.wd5\.myworkdayjobs\.com/,
    );
    globalThis.window.location.protocol = 'http:';
    assert.throws(() => fillPortalCredentials({ email: 'a@b.com' }), /HTTPS/);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.Event = prevEvent;
    globalThis.HTMLInputElement = prevInput;
  }
});

test('popup-portal resets stale save form, clears unread row dot, renders plain text safely, and guards shared fill', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const makeEl = (tag = 'div', id = '') => {
    const listeners = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(), id, className: '', textContent: '', value: '', hidden: false, disabled: false, checked: false,
      dataset: {}, children,
      setAttribute(k, v) { this[k] = v; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) { return Promise.all((listeners[type] || []).map((fn) => fn({ target: el, ...ev }))); },
      append(...nodes) { children.push(...nodes); },
      replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
      remove() { this.removed = true; },
      querySelector(sel) {
        if (sel === '.inbox-thread-dot') {
          for (const c of children) {
            if (c.className === 'inbox-thread-dot') return c;
            const nested = c.querySelector?.(sel);
            if (nested && !nested.removed) return nested;
          }
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'button.inbox-thread-row') {
          return children.flatMap((li) => (li.children || []).filter((c) => c.className === 'inbox-thread-row'));
        }
        return [];
      },
    };
    return el;
  };
  const ids = {};
  const need = (id, tag = 'div') => (ids[id] = makeEl(tag, id));
  for (const id of [
    'portalLoginPanel', 'portalStatusBadge', 'portalEmailText', 'portalUsernameText', 'portalPasswordText',
    'portalCopyEmailBtn', 'portalCopyUsernameBtn', 'portalCopyPasswordBtn', 'portalRevealPasswordBtn',
    'portalFillLoginBtn', 'portalToggleSaveBtn', 'portalCancelSaveBtn', 'portalSaveSubmitBtn', 'portalRefreshBtn',
    'portalOpenSettingsBtn', 'portalHint', 'portalUseSharedWrap', 'portalUseSharedCheck', 'portalSaveForm',
    'portalSaveUrlInput', 'portalSaveLabelInput', 'portalSaveUsernameInput', 'portalSavePasswordInput',
    'inboxUnreadBadge', 'trackInboxStrip', 'trackInboxUnreadBadge', 'trackOpenInboxBtn',
    'inboxScopeAllBtn', 'inboxScopeJobBtn', 'inboxSearchInput', 'inboxThreadsList',
    'inboxThreadViewer', 'inboxThreadSubject', 'inboxThreadMessages', 'inboxOpenThreadWebBtn',
    'inboxCloseViewerBtn', 'inboxOpenWebBtn', 'refreshInboxBtn',
  ]) need(id);
  ids.portalSaveForm.hidden = true;
    const winListeners = {};
    const docListeners = {};
    try {
      globalThis.document = {
        hidden: false,
        getElementById: (id) => ids[id] || null,
        createElement: (tag) => makeEl(tag),
        addEventListener: (t, fn) => { docListeners[t] = fn; },
      };
      globalThis.window = { addEventListener: (t, fn) => { winListeners[t] = fn; } };
      const calls = [];
      const statuses = [];
      const originsRequested = [];
      let resolveDelayedReveal = null;
      const state = { inboxBadgeSeq: 0, settings: { connected: true }, job: { company: 'Acme', url: 'https://acme.wd5.myworkdayjobs.com/job/1' }, application: { id: 'app-1' } };
      let credHost = 'acme.wd5.myworkdayjobs.com';
      const portal = globalThis.LinearJobPopupPortal({
        extensionApi: { storage: { onChanged: { addListener() {} } } },
        state,
        send: async (action, payload) => {
          calls.push({ action, payload });
          if (action === 'getPortalCredentials') {
            return {
              connected: true,
              tabHost: credHost,
              tabUrl: `https://${credHost}/login`,
              activeHost: credHost,
              portalUrl: `https://${credHost}/login`,
              siteKey: `workday:${credHost}`,
              siteLabel: credHost === 'acme.wd5.myworkdayjobs.com' ? 'Acme (Workday)' : 'Beta (Greenhouse)',
              portalAccount: null,
              identity: { email: 'ada@careers.linearbits.com', username: 'ada1', secretsReady: true, hasCustomPassword: true, sharedPasswordWeak: false },
            };
          }
          if (action === 'revealPortalPassword') {
            if (resolveDelayedReveal) {
              return new Promise((resolve) => {
                resolveDelayedReveal = resolve;
              });
            }
            return { password: 'SharedStrongPassword!9' };
          }
          if (action === 'fillPortalLogin') return { filled: ['Email', 'Password'], host: payload.confirmHost };
          if (action === 'listInboxThreads') {
            return { unreadCount: 1, threads: [{ id: 't-1', subject: 'Hello', counterpart: 'hr@acme.com', unreadCount: 1, lastMessageAt: new Date().toISOString() }] };
          }
          if (action === 'getInboxThread') {
            return { thread: { id: 't-1', subject: 'Hello', unreadCount: 1 }, messages: [{ id: 1, direction: 'inbound', fromAddress: 'hr@acme.com', bodyText: '<img src=x onerror=alert(1)>' }] };
          }
          if (action === 'markInboxThreadRead') return { ok: true, updated: 1, unreadCount: 0 };
          return {};
        },
        setStatus: (msg, kind) => statuses.push({ msg, kind }),
        openApp: async () => {},
        writeClipboard: async () => {},
        openSection: () => {},
        requestOrigins: async (urls) => { originsRequested.push(...urls); return true; },
      });

      await portal.loadPortalCredentials();
      assert.equal(ids.portalSaveLabelInput.value, 'Acme (Workday)');
      assert.equal(ids.portalUseSharedCheck.checked, true);
      ids.portalSaveForm.hidden = false;
      ids.portalSavePasswordInput.value = 'typed-secret';

      // Cancel clears password field.
      await ids.portalCancelSaveBtn.dispatch('click');
      assert.equal(ids.portalSavePasswordInput.value, '');
      ids.portalSaveForm.hidden = false;
      ids.portalSavePasswordInput.value = 'typed-secret';

      // Switch to a different job/host: stale form inputs clear and form hides.
      credHost = 'boards.greenhouse.io';
      state.job = { company: 'Beta', url: 'https://boards.greenhouse.io/beta/1' };
      state.application = { id: 'app-2' };
      await portal.loadPortalCredentials();
      assert.equal(ids.portalSaveForm.hidden, true);
      assert.equal(ids.portalSaveLabelInput.value, 'Beta (Greenhouse)');
      assert.equal(ids.portalSavePasswordInput.value, '');

      // Shared fill requires 2-click host confirmation and requests tab origin.
      await ids.portalFillLoginBtn.dispatch('click');
      assert.equal(calls.some((c) => c.action === 'fillPortalLogin'), false);
      assert.equal(ids.portalFillLoginBtn.textContent, 'Confirm on boards.greenhouse.io');
      await ids.portalFillLoginBtn.dispatch('click');
      assert.equal(calls.filter((c) => c.action === 'fillPortalLogin').length, 1);
      assert.deepEqual(originsRequested, ['https://boards.greenhouse.io/login']);

      // Save passes siteKey & loginEmail separately.
      ids.portalSaveUsernameInput.value = 'ada1';
      await ids.portalSaveSubmitBtn.dispatch('click');
      const saveCall = calls.find((c) => c.action === 'savePortalAccount');
      assert.equal(saveCall.payload.siteKey, 'workday:boards.greenhouse.io');
      assert.equal(saveCall.payload.loginEmail, 'ada@careers.linearbits.com');

      // Reveal clears on pagehide and visibilitychange(hidden).
      await ids.portalRevealPasswordBtn.dispatch('click');
      assert.equal(ids.portalPasswordText.textContent, 'SharedStrongPassword!9');
      winListeners.pagehide();
      assert.equal(ids.portalPasswordText.textContent, '••••••••••••');

      await ids.portalRevealPasswordBtn.dispatch('click');
      assert.equal(ids.portalPasswordText.textContent, 'SharedStrongPassword!9');
      globalThis.document.hidden = true;
      docListeners.visibilitychange();
      assert.equal(ids.portalPasswordText.textContent, '••••••••••••');
      globalThis.document.hidden = false;

      // In-flight reveal discarded if clearPortalSecret fires before resolution.
      resolveDelayedReveal = () => {};
      const revealPromise = ids.portalRevealPasswordBtn.dispatch('click');
      portal.clearPortalSecret();
      resolveDelayedReveal({ password: 'LateStalePassword!1' });
      await revealPromise;
      resolveDelayedReveal = null;
      assert.equal(ids.portalPasswordText.textContent, '••••••••••••');

      // Inbox renders thread safely via textContent and clears unread dot/strip on open.
      await portal.loadInboxThreads();
      assert.equal(ids.trackInboxStrip.hidden, false);
      const rowBtn = ids.inboxThreadsList.children[0].children[0];
      assert.equal(rowBtn.dataset.unread, 'true');
      await rowBtn.dispatch('click');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(ids.inboxThreadMessages.children[0].children[1].textContent, '<img src=x onerror=alert(1)>');
      assert.equal(rowBtn.dataset.unread, 'false');
      assert.equal(rowBtn.querySelector('.inbox-thread-dot'), null);
      assert.equal(ids.trackInboxStrip.hidden, true);
    } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
