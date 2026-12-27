/* eslint-disable @typescript-eslint/no-explicit-any -- happy-dom fixtures drive an untyped injected page routine. */
/**
 * @vitest-environment node
 * AI Apply runner (../ai-apply.js + ../ai-apply-page.js + ../fill.js) against
 * realistic ATS fixture pages. Every tab is its own happy-dom Window, and the
 * mocked chrome.scripting.executeScript serializes the injected function with
 * toString() and evaluates it inside that window — exactly what Chrome does —
 * so a closure reference in the page routine fails here too.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { AI_APPLY_STATE_KEY, createAiApplyRunner } from '../ai-apply.js';
import { aiApplyHttpsUrl } from '../ai-apply-helpers.js';
import { aiApplyPageAction } from '../ai-apply-page.js';

const API = 'https://api.linear.test';
const PREFIX = '/api/extension/v1';
const TOKEN = 'ljx_test_token';
const RUN_ID = '3f2b8c1e-7a4d-4e9b-9c11-5a6d7e8f9a0b';
const INBOX = 'sam.x7k2@careers.linearbits.com';
const PASSWORD = 'Gen3rated!Pass#2026';
const CODE = '482913';
const RESUME_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);

const FAST = {
  settleIdleMs: 8,
  settleMaxMs: 400,
  tabPollMs: 1,
  tabLoadTimeoutMs: 200,
  navigationChangeMs: 20,
  verificationPollMs: 1,
  verificationTimeoutMs: 400,
  progressWaitMs: 60,
  progressPollMs: 5,
  progressEarlyMs: 5,
  unknownRetryMs: 1,
  retryShortMs: 1,
  retryLongMs: 1,
  finishRetryMs: 1,
  heartbeatMs: 600_000,
  heartbeatCheckMs: 600_000,
  runTimeoutMs: 30_000,
};

const PROFILE = {
  fullName: 'Sam Rivera',
  email: INBOX,
  phone: '+1 555 0100',
  location: 'Remote',
  address: '',
  linkedinUrl: 'https://linkedin.com/in/samrivera',
  githubUrl: '',
  portfolioUrl: '',
  salaryExpectation: '',
  workAuthorized: true,
  needsSponsorship: false,
  willingToRelocate: null,
  gender: 'Male',
  veteranStatus: 'I am not a protected veteran',
  disabilityStatus: '',
};

type Page = {
  title?: string;
  html: string;
  setup?: (doc: any, go: (url: string) => void, win: any) => void;
};
type Site = (url: URL) => Page | null;

const windows: any[] = [];
afterEach(async () => {
  while (windows.length) {
    const win = windows.pop();
    await win.happyDOM.abort().catch(() => {});
    await win.happyDOM.close().catch(() => {});
  }
});

function newWindow(url = 'https://blank.test/') {
  const win = new Window({
    url,
    settings: {
      disableIframePageLoading: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      navigation: {
        disableMainFrameNavigation: true,
        disableChildFrameNavigation: true,
        disableChildPageNavigation: true,
      },
    },
  });
  windows.push(win);
  return win as any;
}

function loadPage(win: any, site: Site, url: string) {
  const target = new URL(url, win.location.href);
  const page = site(target) || { title: 'Not found', html: '<h1>Page not found</h1>' };
  win.happyDOM.setURL(target.href);
  win.document.title = page.title || '';
  win.document.body.innerHTML = page.html;
  page.setup?.(win.document, (next) => setTimeout(() => loadPage(win, site, next), 0), win);
}

function createBrowser(site: Site, options: { permission?: boolean } = {}) {
  const store: Record<string, any> = {};
  const tabs = new Map<number, { id: number; win: any }>();
  const log = {
    created: [] as any[],
    removed: [] as number[],
    activated: [] as number[],
    focused: [] as number[],
    notifications: [] as any[],
    badges: [] as string[],
    alarms: [] as string[],
    scripts: [] as string[],
  };
  let nextId = 41;
  let runner: any = null;
  const tabInfo = (id: number) => {
    const tab = tabs.get(id);
    if (!tab) throw new Error(`No tab with id: ${id}.`);
    return { id, windowId: 7, url: tab.win.location.href, status: 'complete' };
  };
  const chrome = {
    runtime: { getURL: (path = '') => `chrome-extension://linear-job/${path}` },
    storage: {
      local: {
        async get(key: string) {
          return {
            [key]: store[key] === undefined ? undefined : JSON.parse(JSON.stringify(store[key])),
          };
        },
        async set(values: Record<string, unknown>) {
          for (const [key, value] of Object.entries(values))
            store[key] = JSON.parse(JSON.stringify(value));
        },
        async remove(key: string) {
          delete store[key];
        },
      },
    },
    permissions: {
      async contains({ origins }: { origins: string[] }) {
        return options.permission !== false && origins.every((origin) => origin === 'https://*/*');
      },
    },
    alarms: {
      create(name: string) {
        log.alarms.push(name);
      },
      async clear() {
        return true;
      },
    },
    action: {
      async setBadgeText({ text }: { text: string }) {
        log.badges.push(text);
      },
      async setBadgeBackgroundColor() {},
      async setTitle() {},
    },
    notifications: {
      async create(id: string, details: any) {
        log.notifications.push({ id, ...details });
        return id;
      },
      async clear() {
        return true;
      },
    },
    windows: {
      async update(id: number, info: any) {
        if (info.focused) log.focused.push(id);
        return { id };
      },
    },
    tabs: {
      async create({ url, active }: { url: string; active: boolean }) {
        const id = nextId++;
        const win = newWindow();
        tabs.set(id, { id, win });
        loadPage(win, site, url);
        log.created.push({ id, url, active });
        return tabInfo(id);
      },
      async get(id: number) {
        return tabInfo(id);
      },
      async update(id: number, props: any) {
        const tab = tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}.`);
        if (props.url) loadPage(tab.win, site, props.url);
        if (props.active) log.activated.push(id);
        return tabInfo(id);
      },
      async remove(id: number) {
        if (!tabs.has(id)) throw new Error(`No tab with id: ${id}.`);
        tabs.delete(id);
        log.removed.push(id);
        runner?.handleTabRemoved(id);
      },
    },
    scripting: {
      async executeScript({ target, func, args }: any) {
        const tab = tabs.get(target.tabId);
        if (!tab) throw new Error(`No tab with id: ${target.tabId}.`);
        if (!func?.isPageDep) {
          log.scripts.push(func === aiApplyPageAction ? String(args?.[0]) : func.name);
        }
        // Same contract as Chrome: the function is serialized and its args are JSON-cloned.
        const injected = tab.win.eval(`(${func.toString()})`);
        const result = await injected(...JSON.parse(JSON.stringify(args ?? [])));
        return [
          { frameId: 0, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) },
        ];
      },
    },
  };
  return {
    chrome,
    store,
    log,
    tabs,
    doc: (id: number) => tabs.get(id)?.win.document,
    attach(value: any) {
      runner = value;
    },
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type ServerOptions = {
  claim: any;
  queued?: number;
  enabled?: boolean;
  claimStatus?: number;
  claimHold?: Record<string, unknown>;
  answer?: (questions: any[]) => any[];
  verification?: (call: any, count: number) => any;
  cancelEvents?: (body: any) => boolean;
  failEvents?: (body: any) => boolean;
  onAnswers?: () => void;
  /** Routes that fail once with a 502 before succeeding. */
  failOnce?: string[];
  /** Routes the token is not scoped for (403 insufficient_scope). */
  scopeDenied?: (route: string) => boolean;
};

function createServer(options: ServerOptions) {
  const calls: any[] = [];
  let queued = options.queued ?? 1;
  let verificationCount = 0;
  const failed = new Set<string>();
  const fetch = async (input: string, init: any = {}) => {
    const url = new URL(input);
    const method = init.method || 'GET';
    const path = url.pathname.slice(PREFIX.length);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const call = {
      origin: url.origin,
      prefix: url.pathname.startsWith(PREFIX),
      method,
      path,
      query: Object.fromEntries(url.searchParams),
      body,
      authorization: init.headers?.Authorization,
      runnerIdHeader: init.headers?.['X-AI-Apply-Runner-Id'],
      credentials: init.credentials,
    };
    calls.push(call);
    const route = `${method} ${path.replace(RUN_ID, ':id')}`;
    if (options.failOnce?.includes(route) && !failed.has(route)) {
      failed.add(route);
      return json({ error: 'Bad gateway' }, 502);
    }
    if (options.scopeDenied?.(route)) {
      return json(
        {
          error: 'This token cannot run AI Apply.',
          code: 'insufficient_scope',
          scope: 'apply:run',
        },
        403,
      );
    }
    switch (route) {
      case 'GET /ai-apply/status':
        return json({ enabled: options.enabled ?? true, mode: 'auto', queued, needsUser: 0 });
      case 'POST /ai-apply/claim':
        if (options.claimStatus) return new Response(null, { status: options.claimStatus });
        if (options.claimHold) return json({ run: null, hold: options.claimHold });
        if (queued <= 0) return new Response(null, { status: 204 });
        queued -= 1;
        return json(options.claim);
      case 'POST /ai-apply/runs/:id/events':
        if (options.cancelEvents?.(body)) return json({ error: 'Run canceled.' }, 409);
        if (options.failEvents?.(body)) return json({ error: 'Event unavailable.' }, 503);
        return json({ leaseExpiresAt: '2026-11-11T12:10:00Z' });
      case 'GET /ai-apply/runs/:id/resume':
        return new Response(RESUME_BYTES, {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="Sam_Rivera_Resume.pdf"',
          },
        });
      case 'POST /ai-apply/runs/:id/answers':
        options.onAnswers?.();
        return json({ answers: (options.answer || (() => []))(body.questions) });
      case 'POST /ai-apply/runs/:id/account':
        return json({
          account: { siteKey: body.siteKey, siteLabel: body.siteLabel, status: body.status },
        });
      case 'GET /ai-apply/runs/:id/verification':
        verificationCount += 1;
        return json(
          options.verification ? options.verification(call, verificationCount) : { found: false },
        );
      case 'POST /ai-apply/runs/:id/finish':
        return json({ run: { id: RUN_ID, status: body.outcome } });
      default:
        return json({ error: `Unexpected ${route}` }, 404);
    }
  };
  // Compact, ordered view of the conversation with the server.
  const sequence = () =>
    calls.map((call) => {
      const tail = call.path.replace(`/ai-apply/runs/${RUN_ID}`, '');
      if (call.path === '/ai-apply/status') return 'status';
      if (call.path === '/ai-apply/claim') return 'claim';
      if (tail === '/events') return `event:${call.body.step}`;
      if (tail === '/account') return `account:${call.body.status}`;
      if (tail === '/finish') return `finish:${call.body.outcome}`;
      return tail.slice(1);
    });
  return {
    calls,
    fetch,
    sequence,
    find: (suffix: string) => calls.filter((call) => call.path.endsWith(suffix)),
  };
}

function claimFor({
  applyUrl,
  ats,
  title = 'Platform Engineer',
  company = 'Acme',
  account = {},
  policy = {},
  coverLetter = '',
}: {
  applyUrl: string;
  ats: string;
  title?: string;
  company?: string;
  account?: Record<string, unknown>;
  policy?: Record<string, unknown>;
  coverLetter?: string;
}) {
  return {
    run: {
      id: RUN_ID,
      applicationId: 'a1d2c3b4-0000-4000-8000-000000000001',
      jobId: 'b1d2c3b4-0000-4000-8000-000000000002',
      status: 'running',
      applyUrl,
      atsProvider: ats,
      attempts: 1,
      leaseExpiresAt: '2026-11-11T12:05:00Z',
    },
    packet: {
      job: {
        id: 'b1d2c3b4-0000-4000-8000-000000000002',
        title,
        company,
        location: 'Remote',
        applyUrl,
        description: 'Build the platform.',
      },
      profile: PROFILE,
      answers: [{ question: 'Why this role?', answer: 'I build developer platforms.' }],
      coverLetter,
      resume: {
        available: true,
        filename: 'Sam_Rivera_Resume.pdf',
        contentType: 'application/pdf',
        path: `/ai-apply/runs/${RUN_ID}/resume`,
      },
      account: {
        siteKey: `${ats}:${new URL(applyUrl).hostname}`,
        siteLabel: `Acme (${ats})`,
        username: INBOX,
        password: PASSWORD,
        exists: false,
        ...account,
      },
      policy: { acceptRequiredConsents: false, maxPages: 12, ...policy },
    },
  };
}

function harness(
  site: Site,
  server: ReturnType<typeof createServer>,
  options: {
    permission?: boolean;
    timing?: any;
    now?: () => number;
    onSubmitted?: (run: any) => unknown;
    getGrantedScopes?: () => Promise<string[] | null>;
  } = {},
) {
  const browser = createBrowser(site, options);
  (globalThis as any).fetch = server.fetch;
  const runner = createAiApplyRunner({
    now: options.now,
    onSubmitted: options.onSubmitted,
    getGrantedScopes: options.getGrantedScopes,
    extensionApi: browser.chrome,
    getSettings: async () => ({
      apiBase: API,
      appBase: 'https://linearbits.test/jobs',
      connectionToken: TOKEN,
    }),
    getCustomFieldRules: async () => [],
    timing: { ...FAST, ...(options.timing || {}) },
  });
  browser.attach(runner);
  browser.store[AI_APPLY_STATE_KEY] = { enabled: true, runnerId: 'runner-uuid-1' };
  return { browser, runner };
}

// ------------------------------------------------------------------ fixtures
const GREENHOUSE_URL = 'https://job-boards.greenhouse.io/acme/jobs/4012345';

function greenhouseSite(submitted: { values?: any }, { captcha = false } = {}): Site {
  return (url) => {
    if (url.pathname === '/acme/jobs/4012345') {
      return {
        title: 'Job Application for Platform Engineer at Acme',
        html: `
          <main>
            <h1 class="job__title">Platform Engineer</h1>
            <div class="job__description"><p>Build the platform our teams ship on.</p></div>
            <form id="application-form" aria-label="Apply for this job" action="/acme/jobs/4012345/applications">
              <div class="field"><label for="first_name">First Name<span class="required">*</span></label><input id="first_name" name="first_name" type="text" aria-required="true"></div>
              <div class="field"><label for="last_name">Last Name<span class="required">*</span></label><input id="last_name" name="last_name" type="text" aria-required="true"></div>
              <div class="field"><label for="email">Email<span class="required">*</span></label><input id="email" name="email" type="email" aria-required="true"></div>
              <div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
              <div class="field"><div class="file-upload" id="upload-label-resume">Resume/CV<span class="required">*</span></div><input id="resume" name="resume" type="file" accept=".pdf,.doc,.docx" style="opacity:0"></div>
              <div class="field"><label for="question_1">Why do you want to work at Acme?<span class="required">*</span></label><textarea id="question_1" name="job_application[answers_attributes][0][text_value]" aria-required="true"></textarea></div>
              <div class="field"><label for="question_2">Are you legally authorized to work in the United States?<span class="required">*</span></label>
                <select id="question_2" name="question_2" aria-required="true"><option value="">Select...</option><option value="1">Yes</option><option value="0">No</option></select></div>
              <div class="field"><label for="question_3">How did you hear about this job?<span class="required">*</span></label>
                <select id="question_3" name="question_3" required><option value="">Please select</option><option value="li">LinkedIn</option><option value="ref">Employee referral</option><option value="web">Company website</option></select></div>
              <div class="field"><label for="question_4">LinkedIn Profile</label><input id="question_4" name="question_4" type="text"></div>
              <div class="field"><label for="gender">Gender</label>
                <select id="gender" name="gender"><option value="">Please select</option><option value="m">Male</option><option value="f">Female</option><option value="d">Decline To Self Identify</option></select></div>
              ${
                captcha
                  ? '<div class="g-recaptcha" data-sitekey="6Lc-test"><iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Lc-test&size=normal"></iframe></div>'
                  : '<div class="grecaptcha-badge"><iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Lc-test&size=invisible"></iframe></div>'
              }
              <button type="submit" id="submit_app">Submit Application</button>
            </form>
          </main>`,
        setup(doc, go) {
          const form = doc.getElementById('application-form');
          doc.querySelector('.g-recaptcha')?.addEventListener('click', () => {
            submitted.values = { ...(submitted.values || {}), captchaTouched: true };
          });
          form.addEventListener('submit', (event: any) => {
            event.preventDefault();
            const value = (id: string) => doc.getElementById(id).value;
            const resume = doc.getElementById('resume').files;
            submitted.values = {
              first: value('first_name'),
              last: value('last_name'),
              email: value('email'),
              phone: value('phone'),
              why: value('question_1'),
              authorized: value('question_2'),
              source: value('question_3'),
              linkedin: value('question_4'),
              gender: value('gender'),
              resume: resume?.[0]
                ? { name: resume[0].name, type: resume[0].type, size: resume[0].size }
                : null,
            };
            go('/acme/jobs/4012345/confirmation');
          });
        },
      };
    }
    if (url.pathname === '/acme/jobs/4012345/confirmation') {
      return {
        title: 'Thank you',
        html: '<main><h1>Thank you for applying.</h1><p>Your application to Acme has been received. We will be in touch.</p></main>',
      };
    }
    return null;
  };
}

const LEVER_JOB = 'https://jobs.lever.co/acme/7f3c2a10-1b2c-4d5e-8f90-123456789abc';

function leverSite(submitted: { values?: any }): Site {
  return (url) => {
    if (url.pathname === '/acme/7f3c2a10-1b2c-4d5e-8f90-123456789abc') {
      return {
        title: 'Acme - Platform Engineer',
        html: `
          <div class="posting-page">
            <div class="posting-headline"><h2>Platform Engineer</h2><div class="posting-categories">Remote</div></div>
            <div class="section"><p>We are hiring a platform engineer.</p></div>
            <a class="postings-btn template-btn-submit" href="${LEVER_JOB}/apply">Apply for this job</a>
          </div>`,
      };
    }
    if (url.pathname === '/acme/7f3c2a10-1b2c-4d5e-8f90-123456789abc/apply') {
      return {
        title: 'Acme - Platform Engineer - Apply',
        html: `
          <div class="application-page">
            <form id="application-form" method="POST" enctype="multipart/form-data">
              <h4>Submit your application</h4>
              <ul>
                <li class="application-question"><label><div class="application-label">Resume/CV<span class="required">✱</span></div>
                  <div class="application-field"><input type="file" name="resume" id="resume-upload-input"></div></label></li>
                <li class="application-question"><label><div class="application-label">Full name<span class="required">✱</span></div>
                  <div class="application-field"><input type="text" name="name" required></div></label></li>
                <li class="application-question"><label><div class="application-label">Email<span class="required">✱</span></div>
                  <div class="application-field"><input type="email" name="email" required></div></label></li>
                <li class="application-question"><label><div class="application-label">Phone</div>
                  <div class="application-field"><input type="text" name="phone"></div></label></li>
                <li class="application-question"><label><div class="application-label">Current location</div>
                  <div class="application-field"><input type="text" name="location"></div></label></li>
                <li class="application-question"><label><div class="application-label">LinkedIn URL</div>
                  <div class="application-field"><input type="text" name="urls[LinkedIn]"></div></label></li>
              </ul>
              <div class="application-additional">
                <label class="consent"><input type="checkbox" name="consent[store]" id="consent-store" required>
                  I agree to Acme's privacy policy and consent to the processing of my personal data.<span class="required">✱</span></label>
              </div>
              <button type="submit" id="btn-submit" class="template-btn-submit">Submit application</button>
            </form>
          </div>`,
        setup(doc, go) {
          doc.getElementById('application-form').addEventListener('submit', (event: any) => {
            event.preventDefault();
            const named = (name: string) => doc.querySelector(`[name="${name}"]`).value;
            submitted.values = {
              name: named('name'),
              email: named('email'),
              phone: named('phone'),
              location: named('location'),
              linkedin: named('urls[LinkedIn]'),
              consent: doc.getElementById('consent-store').checked,
              resume: doc.getElementById('resume-upload-input').files?.[0]?.name || null,
            };
            go(`${LEVER_JOB}/thanks`);
          });
        },
      };
    }
    if (url.pathname.endsWith('/thanks')) {
      return {
        title: 'Acme - Application submitted',
        html: '<div class="application-confirmation"><h3 data-qa="msg-submit-success">Application submitted!</h3><p>Thanks for applying to Acme.</p></div>',
      };
    }
    return null;
  };
}

const WORKDAY_JOB =
  'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Platform-Engineer_R123';

function workdaySite(
  state: { submitted?: any; account?: any; codeTyped?: string },
  genericTerms = false,
): Site {
  const progress = (active: string) =>
    `<ol class="progress">${['My Information', 'My Experience', 'Voluntary Disclosures', 'Review']
      .map((step) =>
        step === active
          ? `<li data-automation-id="progressBarActiveStep" aria-current="step">${step}</li>`
          : `<li>${step}</li>`,
      )
      .join('')}</ol>`;
  const footer = (label: string) =>
    `<div data-automation-id="pageFooter"><button type="button" data-automation-id="bottom-navigation-back-button">Back</button><button type="button" data-automation-id="bottom-navigation-next-button">${label}</button></div>`;
  return (url) => {
    if (!url.pathname.startsWith('/en-US/External/job/Remote-USA/Platform-Engineer_R123'))
      return null;
    if (url.pathname.endsWith('/apply/applyManually')) {
      return {
        title: 'Apply - Platform Engineer',
        html: '<div id="root"></div>',
        setup(doc) {
          const root = doc.getElementById('root');
          const values: any = {};
          const render = (step: string) => {
            if (step === 'create') {
              root.innerHTML = `
                <div data-automation-id="createAccountPage">
                  <h2>Create Account</h2>
                  <div data-automation-id="formField-email"><label for="wd-email">Email Address*</label><input id="wd-email" type="text" data-automation-id="email" aria-required="true"></div>
                  <div data-automation-id="formField-password"><label for="wd-password">Password*</label><input id="wd-password" type="password" data-automation-id="password"></div>
                  <div data-automation-id="formField-verifyPassword"><label for="wd-verify">Verify New Password*</label><input id="wd-verify" type="password" data-automation-id="verifyPassword"></div>
                  <div data-automation-id="formField-agree"><input id="wd-agree" type="checkbox" data-automation-id="createAccountCheckbox" aria-required="true"><label for="wd-agree">${genericTerms ? 'Yes, I have read and agree to the terms and conditions' : 'Yes, I consent to the processing of my personal data under the privacy policy'}</label></div>
                  <button type="button" data-automation-id="createAccountSubmitButton">Create Account</button>
                  <button type="button" data-automation-id="signInLink">Sign In</button>
                </div>`;
              root
                .querySelector('[data-automation-id="createAccountSubmitButton"]')
                .addEventListener('click', () => {
                  const email = doc.getElementById('wd-email').value;
                  const password = doc.getElementById('wd-password').value;
                  const verify = doc.getElementById('wd-verify').value;
                  const agreed = doc.getElementById('wd-agree').checked;
                  state.account = {
                    email,
                    passwordMatches: password === PASSWORD && verify === PASSWORD,
                    agreed,
                  };
                  if (email === INBOX && password === PASSWORD && verify === PASSWORD && agreed)
                    render('verify');
                });
            } else if (step === 'verify') {
              root.innerHTML = `
                <div data-automation-id="verifyAccountPage">
                  <h2>Verify Your Account</h2>
                  <p>We sent a verification code to your email address. Enter it below to continue.</p>
                  <div data-automation-id="formField-code"><label for="wd-code">Verification Code</label><input id="wd-code" type="text" data-automation-id="verificationCode"></div>
                  <button type="button" data-automation-id="verifyButton">Verify</button>
                </div>`;
              root
                .querySelector('[data-automation-id="verifyButton"]')
                .addEventListener('click', () => {
                  state.codeTyped = doc.getElementById('wd-code').value;
                  if (state.codeTyped === CODE) render('info');
                });
            } else if (step === 'info') {
              root.innerHTML = `
                <div data-automation-id="applyFlowPage">
                  ${progress('My Information')}
                  <h2>My Information</h2>
                  <div data-automation-id="formField-legalNameSection_firstName"><label for="wd-fn">First Name*</label><input id="wd-fn" type="text" data-automation-id="legalNameSection_firstName" aria-required="true"></div>
                  <div data-automation-id="formField-legalNameSection_lastName"><label for="wd-ln">Last Name*</label><input id="wd-ln" type="text" data-automation-id="legalNameSection_lastName" aria-required="true"></div>
                  <div data-automation-id="formField-email"><label for="wd-mail">Email Address*</label><input id="wd-mail" type="text" data-automation-id="email" aria-required="true"></div>
                  <div data-automation-id="formField-phone-number"><label for="wd-phone">Phone Number*</label><input id="wd-phone" type="text" data-automation-id="phone-number" aria-required="true"></div>
                  <div data-automation-id="formField-source"><label id="wd-source-label">How Did You Hear About Us?*</label>
                    <button type="button" id="wd-source" aria-haspopup="listbox" aria-expanded="false" aria-controls="wd-source-list" aria-labelledby="wd-source-label" aria-required="true">Select One</button>
                    <ul role="listbox" id="wd-source-list" hidden><li role="option">LinkedIn</li><li role="option">Job Board</li><li role="option">Employee Referral</li></ul></div>
                  ${footer('Save and Continue')}
                </div>`;
              const button = root.querySelector('#wd-source');
              const list = root.querySelector('#wd-source-list');
              button.addEventListener('click', () => {
                list.hidden = !list.hidden;
                button.setAttribute('aria-expanded', String(!list.hidden));
              });
              for (const option of list.querySelectorAll('[role="option"]')) {
                option.addEventListener('click', () => {
                  button.textContent = option.textContent;
                  list.hidden = true;
                  button.setAttribute('aria-expanded', 'false');
                });
              }
              root
                .querySelector('[data-automation-id="bottom-navigation-next-button"]')
                .addEventListener('click', () => {
                  values.info = {
                    first: doc.getElementById('wd-fn').value,
                    last: doc.getElementById('wd-ln').value,
                    email: doc.getElementById('wd-mail').value,
                    phone: doc.getElementById('wd-phone').value,
                    source: button.textContent,
                  };
                  if (
                    Object.values(values.info).every(Boolean) &&
                    values.info.source !== 'Select One'
                  )
                    render('experience');
                });
            } else if (step === 'experience') {
              root.innerHTML = `
                <div data-automation-id="applyFlowPage">
                  ${progress('My Experience')}
                  <h2>My Experience</h2>
                  <div data-automation-id="formField-resume"><label>Resume/CV*</label><input type="file" data-automation-id="file-upload-input-ref" style="display:none"><button type="button" data-automation-id="select-files">Select files</button></div>
                  <div data-automation-id="formField-why"><label for="wd-why">Why do you want to join Acme?*</label><textarea id="wd-why" aria-required="true"></textarea></div>
                  ${footer('Save and Continue')}
                </div>`;
              root
                .querySelector('[data-automation-id="bottom-navigation-next-button"]')
                .addEventListener('click', () => {
                  const file = root.querySelector('[data-automation-id="file-upload-input-ref"]')
                    .files?.[0];
                  values.experience = {
                    resume: file?.name || null,
                    why: doc.getElementById('wd-why').value,
                  };
                  if (file && values.experience.why) render('disclosures');
                });
            } else if (step === 'disclosures') {
              root.innerHTML = `
                <div data-automation-id="applyFlowPage">
                  ${progress('Voluntary Disclosures')}
                  <h2>Voluntary Disclosures</h2>
                  <div data-automation-id="formField-gender"><label for="wd-gender">Gender</label>
                    <select id="wd-gender"><option value="">Select One</option><option value="F">Female</option><option value="M">Male</option><option value="X">I do not wish to answer</option></select></div>
                  <div data-automation-id="formField-veteran"><label for="wd-veteran">Veteran Status*</label>
                    <select id="wd-veteran" aria-required="true"><option value="">Select One</option><option value="P">I identify as one or more of the classifications of protected veteran</option><option value="N">I am not a protected veteran</option><option value="D">I do not wish to self-identify</option></select></div>
                  <div data-automation-id="formField-agreement"><input id="wd-terms" type="checkbox" data-automation-id="agreementCheckbox" aria-required="true"><label for="wd-terms">I consent to the processing of my personal data under the privacy policy*</label></div>
                  ${footer('Save and Continue')}
                </div>`;
              root
                .querySelector('[data-automation-id="bottom-navigation-next-button"]')
                .addEventListener('click', () => {
                  values.disclosures = {
                    gender: doc.getElementById('wd-gender').value,
                    veteran: doc.getElementById('wd-veteran').value,
                    terms: doc.getElementById('wd-terms').checked,
                  };
                  if (values.disclosures.veteran && values.disclosures.terms) render('review');
                });
            } else if (step === 'review') {
              root.innerHTML = `
                <div data-automation-id="applyFlowPage">
                  ${progress('Review')}
                  <h2>Review</h2>
                  <p>First Name: ${values.info.first}</p><p>Email: ${values.info.email}</p>
                  ${footer('Submit')}
                </div>`;
              root
                .querySelector('[data-automation-id="bottom-navigation-next-button"]')
                .addEventListener('click', () => {
                  state.submitted = values;
                  render('done');
                });
            } else if (step === 'done') {
              root.innerHTML = `
                <div role="dialog" data-automation-id="congratulationsPopup">
                  <h2>Congratulations!</h2>
                  <p>Your application has been submitted. We will review it shortly.</p>
                </div>`;
            }
          };
          render('create');
        },
      };
    }
    return {
      title: 'Platform Engineer - Acme Careers',
      html: `
        <div id="root">
          <div data-automation-id="jobPostingHeader"><h2>Platform Engineer</h2></div>
          <div data-automation-id="jobPostingDescription"><p>Join the platform team.</p></div>
          <button type="button" data-automation-id="adventureButton">Apply</button>
        </div>`,
      setup(doc, go) {
        doc
          .querySelector('[data-automation-id="adventureButton"]')
          .addEventListener('click', () => {
            const modal = doc.createElement('div');
            modal.setAttribute('role', 'dialog');
            modal.setAttribute('data-automation-id', 'applyModal');
            modal.innerHTML = `
            <h2>Start Your Application</h2>
            <button type="button" data-automation-id="autofillWithResume">Autofill with Resume</button>
            <button type="button" data-automation-id="applyManually">Apply Manually</button>
            <button type="button" data-automation-id="useMyLastApplication">Use My Last Application</button>`;
            modal
              .querySelector('[data-automation-id="applyManually"]')
              .addEventListener('click', () => {
                go(`${WORKDAY_JOB}/apply/applyManually`);
              });
            doc.body.append(modal);
          });
      },
    };
  };
}

const CAREERS_APPLY = 'https://careers.acme.test/apply';

/** A one-page employer form whose Submit lands on a page that never confirms. */
function unconfirmedSubmitSite(counter: { submits: number }): Site {
  return (url) => {
    if (url.pathname === '/apply') {
      return {
        title: 'Platform Engineer application',
        html: `<form aria-label="Job application">
          <label for="first_name">First Name</label><input id="first_name" name="first_name" required>
          <label for="last_name">Last Name</label><input id="last_name" name="last_name" required>
          <label for="email">Email</label><input id="email" name="email" type="email" required>
          <button type="submit">Submit application</button>
        </form>`,
        setup(doc, go) {
          doc.querySelector('form').addEventListener('submit', (event: Event) => {
            event.preventDefault();
            counter.submits += 1;
            go('/apply/processing');
          });
        },
      };
    }
    if (url.pathname === '/apply/processing') {
      return { title: 'Processing', html: '<main><h1>Processing</h1><p>Please wait.</p></main>' };
    }
    return null;
  };
}

/** Runs `hook` once, right after the server accepts the pre-Submit event. */
function afterSubmitEvent(server: ReturnType<typeof createServer>, hook: () => unknown) {
  let fired = false;
  (globalThis as any).fetch = async (input: string, init: any = {}) => {
    const response = await server.fetch(input, init);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (!fired && body?.step === 'submit' && response.ok) {
      fired = true;
      await hook();
    }
    return response;
  };
}

function genericClaim(applyUrl = CAREERS_APPLY) {
  const claim = claimFor({ applyUrl, ats: 'generic' });
  claim.packet.resume.available = false;
  return claim;
}

// ------------------------------------------------------------------ tests
describe('AI Apply runner', () => {
  it('applies on a Greenhouse single-page form: résumé upload, vault fill, server answers, submit, confirmation', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) =>
          question.label.includes('authorized to work')
            ? { key: question.key, answer: 'Yes', source: 'profile' }
            : question.label.startsWith('Why')
              ? {
                  key: question.key,
                  answer: 'Acme runs the platform I want to build on.',
                  source: 'template',
                }
              : { key: question.key, answer: 'linkedin', source: 'library' },
        ),
    });
    const submittedRuns: any[] = [];
    const { browser, runner } = harness(greenhouseSite(submitted), server, {
      onSubmitted: (run) => submittedRuns.push(run),
    });

    await runner.tick();

    expect(submittedRuns).toEqual([
      { runId: expect.any(String), title: 'Platform Engineer', company: 'Acme' },
    ]);
    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:fill',
      'resume',
      'event:upload',
      'answers',
      'event:answers',
      'event:submit',
      'event:confirm',
      'finish:submitted',
      'status',
    ]);
    for (const call of server.calls) {
      expect(call.origin).toBe(API);
      expect(call.prefix).toBe(true);
      expect(call.authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.credentials).toBe('omit');
    }
    expect(server.calls[1].body).toEqual({ runnerId: 'runner-uuid-1' });
    expect(server.find('/events')[0].body).toEqual({
      step: 'open',
      detail: 'Opened the greenhouse apply page',
      url: GREENHOUSE_URL,
      runnerId: 'runner-uuid-1',
    });
    // Only the still-empty required questions go to the server, in the contract shape.
    expect(server.find('/answers')[0].body).toEqual({
      runnerId: 'runner-uuid-1',
      questions: [
        {
          key: 'name:job_application[answers_attributes][0][text_value]',
          label: 'Why do you want to work at Acme?',
          type: 'textarea',
          options: [],
          required: true,
        },
        {
          key: 'name:question_2',
          label: 'Are you legally authorized to work in the United States?',
          type: 'select',
          options: ['Yes', 'No'],
          required: true,
        },
        {
          key: 'name:question_3',
          label: 'How did you hear about this job?',
          type: 'select',
          options: ['LinkedIn', 'Employee referral', 'Company website'],
          required: true,
        },
      ],
    });
    expect(server.find('/events').find((call) => call.body.step === 'answers')?.body.detail).toBe(
      'Answered 3 of 3 questions · 1 profile · 1 saved · 1 template',
    );
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'submitted',
      reason: '',
      confirmation: 'Thank you for applying.',
      confirmationSnippet: 'Thank you for applying.',
      confirmationUrl: 'https://job-boards.greenhouse.io/acme/jobs/4012345/confirmation',
      runnerId: 'runner-uuid-1',
    });
    expect(submitted.values).toEqual({
      first: 'Sam',
      last: 'Rivera',
      email: INBOX,
      phone: '+1 555 0100',
      why: 'Acme runs the platform I want to build on.',
      authorized: '1',
      source: 'li',
      linkedin: 'https://linkedin.com/in/samrivera',
      gender: 'm',
      resume: { name: 'Sam_Rivera_Resume.pdf', type: 'application/pdf', size: RESUME_BYTES.length },
    });
    expect(browser.log.created).toEqual([{ id: 41, url: GREENHOUSE_URL, active: false }]);
    expect(browser.log.removed).toEqual([41]);
    expect(browser.log.notifications).toEqual([]);
    expect(browser.log.badges).toEqual(['AI', '']);
    expect(browser.log.scripts).toContain('fillFormFromVault');
    expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({
      outcome: 'submitted',
      title: 'Platform Engineer',
    });
  });

  it('hands off after one Submit click when Chrome never resolves the injected script and the URL stays put', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    let submitCount = 0;
    const site: Site = () => ({
      title: 'Platform Engineer application',
      html: `<form aria-label="Job application">
        <label for="first_name">First Name</label><input id="first_name" name="first_name" required>
        <label for="last_name">Last Name</label><input id="last_name" name="last_name" required>
        <label for="email">Email</label><input id="email" name="email" type="email" required>
        <button type="submit">Submit application</button>
      </form>`,
      setup(doc) {
        doc.querySelector('form').addEventListener('submit', (event: Event) => {
          event.preventDefault();
          submitCount += 1;
        });
      },
    });
    const claim = claimFor({ applyUrl, ats: 'generic' });
    claim.packet.resume.available = false;
    const server = createServer({ claim });
    const { browser, runner } = harness(site, server, { timing: { tabLoadTimeoutMs: 80 } });
    const execute = browser.chrome.scripting.executeScript.bind(browser.chrome.scripting);
    browser.chrome.scripting.executeScript = async (request: {
      func: unknown;
      args?: [string, { dryRun?: boolean }?];
    }) => {
      const result = await execute(request);
      if (
        request.func === aiApplyPageAction &&
        request.args?.[0] === 'advance' &&
        !request.args?.[1]?.dryRun
      ) {
        return new Promise(() => {});
      }
      return result;
    };

    await runner.tick();

    expect(submitCount).toBe(1);
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(browser.log.activated).toEqual([41]);
    expect(browser.log.removed).toEqual([]);
  });

  it('downloads only the claimed run’s résumé when packet metadata names another run', async () => {
    const claim = claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' });
    claim.packet.resume.path = '/ai-apply/runs/another-run/resume';
    const server = createServer({
      claim,
      answer: (questions) =>
        questions.map((question) => ({
          key: question.key,
          answer: question.label.includes('authorized to work')
            ? 'Yes'
            : question.type === 'select'
              ? 'linkedin'
              : 'I want to build the platform at Acme.',
          source: question.label.includes('authorized to work') ? 'profile' : 'library',
        })),
    });
    const { runner } = harness(greenhouseSite({}), server);

    await runner.tick();

    expect(server.find('/resume').map((call) => call.path)).toEqual([
      `/ai-apply/runs/${RUN_ID}/resume`,
    ]);
    expect(server.find('/resume')[0].runnerIdHeader).toBe('runner-uuid-1');
    expect(server.sequence()).toContain('finish:submitted');
  });

  it('retries a transient 502 on run calls instead of failing a half-filled application', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) => ({
          key: question.key,
          answer: question.label.includes('authorized to work') ? 'Yes' : 'linkedin',
          source: question.label.includes('authorized to work') ? 'profile' : 'library',
        })),
      failOnce: ['POST /ai-apply/runs/:id/events', 'POST /ai-apply/runs/:id/answers'],
    });
    const { runner } = harness(greenhouseSite(submitted), server);

    await runner.tick();

    expect(server.find('/answers')).toHaveLength(2);
    expect(server.find('/answers')[1].body).toEqual(server.find('/answers')[0].body);
    expect(server.find('/finish')[0].body.outcome).toBe('submitted');
  });

  it('hands a Greenhouse form with a visible reCAPTCHA to the user after filling it, without touching the widget', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) => ({
          key: question.key,
          answer: question.label.includes('authorized to work') ? 'Yes' : 'LinkedIn',
          source: question.label.includes('authorized to work') ? 'profile' : 'library',
        })),
    });
    const { browser, runner } = harness(greenhouseSite(submitted, { captcha: true }), server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:fill',
      'resume',
      'event:upload',
      'answers',
      'event:answers',
      'event:captcha',
      'finish:needs_user',
      'status',
    ]);
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'captcha',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(submitted.values).toBeUndefined();
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toEqual([41]);
    expect(browser.log.focused).toEqual([7]);
    expect(browser.log.notifications).toEqual([
      expect.objectContaining({
        id: `linear-job-ai-apply-${RUN_ID}`,
        message: 'AI Apply needs you to finish Platform Engineer at Acme',
      }),
    ]);
    expect(browser.doc(41).getElementById('first_name').value).toBe('Sam');
  });

  it('stops at a blocking challenge page before doing anything else', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: 'https://careers.acme.test/jobs/42', ats: 'generic' }),
    });
    const site: Site = () => ({
      title: 'Just a moment...',
      html: '<div id="challenge-stage"><iframe title="Widget containing a Cloudflare security challenge" src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv0/0/abc"></iframe></div>',
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:captcha',
      'finish:needs_user',
      'status',
    ]);
    expect(server.find('/finish')[0].body.reason).toBe('captcha');
    expect(browser.log.activated).toEqual([41]);
    expect(browser.log.notifications[0].message).toBe(
      'AI Apply needs you to finish Platform Engineer at Acme',
    );
  });

  it('Lever: stops for a required consent box when the policy does not accept consents', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({ claim: claimFor({ applyUrl: LEVER_JOB, ats: 'lever' }) });
    const { browser, runner } = harness(leverSite(submitted), server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:apply-button',
      'event:fill',
      'resume',
      'event:upload',
      'event:fill',
      'finish:needs_user',
      'status',
    ]);
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'consent',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    const doc = browser.doc(41);
    expect(doc.getElementById('consent-store').checked).toBe(false);
    expect(doc.querySelector('[name="name"]').value).toBe('Sam Rivera');
    expect(doc.getElementById('resume-upload-input').files[0].name).toBe('Sam_Rivera_Resume.pdf');
    expect(submitted.values).toBeUndefined();
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toEqual([41]);
  });

  it('Lever: ticks the required consent box and submits when the policy accepts consents', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({
        applyUrl: LEVER_JOB,
        ats: 'lever',
        policy: { acceptRequiredConsents: true },
      }),
    });
    const { browser, runner } = harness(leverSite(submitted), server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:apply-button',
      'event:fill',
      'resume',
      'event:upload',
      'event:submit',
      'event:confirm',
      'finish:submitted',
      'status',
    ]);
    expect(server.find('/events')[1].body).toEqual({
      step: 'apply-button',
      detail: 'Clicked "Apply for this job"',
      url: LEVER_JOB,
      runnerId: 'runner-uuid-1',
    });
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'submitted',
      reason: '',
      confirmation: 'Application submitted!',
      confirmationSnippet: 'Application submitted!',
      confirmationUrl: 'https://jobs.lever.co/acme/7f3c2a10-1b2c-4d5e-8f90-123456789abc/thanks',
      runnerId: 'runner-uuid-1',
    });
    expect(submitted.values).toEqual({
      name: 'Sam Rivera',
      email: INBOX,
      phone: '+1 555 0100',
      location: 'Remote',
      linkedin: 'https://linkedin.com/in/samrivera',
      consent: true,
      resume: 'Sam_Rivera_Resume.pdf',
    });
    expect(browser.log.removed).toEqual([41]);
  });

  it('Workday: leaves generic account terms for the candidate even when privacy consent is enabled', async () => {
    const state: { account?: any } = {};
    const server = createServer({
      claim: claimFor({
        applyUrl: WORKDAY_JOB,
        ats: 'workday',
        account: {
          siteKey: 'workday:acme.wd5.myworkdayjobs.com',
          siteLabel: 'Acme (Workday)',
          passwordRef: 'ref-workday-1',
        },
        policy: { acceptRequiredConsents: true, maxPages: 12 },
      }),
    });
    const { browser, runner } = harness(workdaySite(state, true), server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'consent',
    });
    expect(browser.doc(41).getElementById('wd-agree').checked).toBe(false);
    expect(browser.doc(41).getElementById('wd-password').value).toBe('');
    expect(state.account).toBeUndefined();
  });

  it('Workday: Apply → Apply Manually → create account → emailed code → multi-step form → Submit', async () => {
    const state: { submitted?: any; account?: any; codeTyped?: string } = {};
    const server = createServer({
      claim: claimFor({
        applyUrl: WORKDAY_JOB,
        ats: 'workday',
        account: {
          siteKey: 'workday:acme.wd5.myworkdayjobs.com',
          siteLabel: 'Acme (Workday)',
          passwordRef: 'ref-workday-1',
        },
        policy: { acceptRequiredConsents: true, maxPages: 12 },
      }),
      verification: (_call, count) =>
        count < 2
          ? { found: false }
          : {
              found: true,
              code: CODE,
              link: '',
              from: 'no-reply@myworkday.com',
              subject: 'Verify your Acme candidate account',
              receivedAt: '2026-11-11T12:01:05Z',
            },
      answer: (questions) =>
        questions.map((question) =>
          question.label.startsWith('How')
            ? { key: question.key, answer: 'LinkedIn', source: 'profile' }
            : {
                key: question.key,
                answer: 'I want to build the platform at Acme.',
                source: 'ai',
                provider: 'anthropic',
              },
        ),
    });
    const { browser, runner } = harness(workdaySite(state), server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:apply-button',
      'event:apply-button',
      'event:signup',
      'account:created',
      'event:verify',
      'verification',
      'verification',
      'event:verify',
      'account:verified',
      'event:fill',
      'answers',
      'event:answers',
      'event:next',
      'event:fill',
      'resume',
      'event:upload',
      'answers',
      'event:answers',
      'event:next',
      'event:fill',
      'event:next',
      'event:submit',
      'event:confirm',
      'finish:submitted',
      'status',
    ]);
    const events = server.find('/events').map((call) => call.body.detail);
    expect(events.slice(1, 4)).toEqual([
      'Clicked "Apply"',
      'Clicked "Apply Manually"',
      'Creating your Acme (Workday) account',
    ]);
    expect(server.find('/account').map((call) => call.body)).toEqual([
      {
        siteKey: 'workday:acme.wd5.myworkdayjobs.com',
        siteLabel: 'Acme (Workday)',
        loginUrl: `${WORKDAY_JOB}/apply/applyManually`,
        status: 'created',
        passwordRef: 'ref-workday-1',
        loginWith: 'email',
        runnerId: 'runner-uuid-1',
      },
      {
        siteKey: 'workday:acme.wd5.myworkdayjobs.com',
        siteLabel: 'Acme (Workday)',
        loginUrl: `${WORKDAY_JOB}/apply/applyManually`,
        status: 'verified',
        passwordRef: 'ref-workday-1',
        loginWith: 'email',
        runnerId: 'runner-uuid-1',
      },
    ]);
    const since = server.find('/verification')[0].query.since;
    expect(server.find('/verification')[0].runnerIdHeader).toBe('runner-uuid-1');
    expect(Number.isNaN(Date.parse(since))).toBe(false);
    expect(since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(server.find('/answers')[0].body).toEqual({
      runnerId: 'runner-uuid-1',
      questions: [
        {
          key: 'id:wd-source',
          label: 'How Did You Hear About Us?',
          type: 'select',
          options: ['LinkedIn', 'Job Board', 'Employee Referral'],
          required: true,
        },
      ],
    });
    expect(server.find('/answers')[1].body.questions).toEqual([
      {
        key: 'id:wd-why',
        label: 'Why do you want to join Acme?',
        type: 'textarea',
        options: [],
        required: true,
      },
    ]);
    expect(
      server
        .find('/events')
        .filter((call) => call.body.step === 'answers')
        .map((call) => call.body.detail),
    ).toEqual([
      'Answered 1 of 1 question · 1 profile',
      'Answered 1 of 1 question · 1 AI via Anthropic',
    ]);
    expect(
      server
        .find('/events')
        .filter((call) => call.body.step === 'answers')
        .map((call) => call.body.providers),
    ).toEqual([undefined, ['anthropic']]);
    expect(state.account).toEqual({ email: INBOX, passwordMatches: true, agreed: true });
    expect(state.codeTyped).toBe(CODE);
    expect(state.submitted).toEqual({
      info: {
        first: 'Sam',
        last: 'Rivera',
        email: INBOX,
        phone: '+1 555 0100',
        source: 'LinkedIn',
      },
      experience: { resume: 'Sam_Rivera_Resume.pdf', why: 'I want to build the platform at Acme.' },
      disclosures: { gender: 'M', veteran: 'N', terms: true },
    });
    expect(server.find('/finish')[0].body.outcome).toBe('submitted');
    expect(server.find('/finish')[0].body.confirmation).toContain(
      'Your application has been submitted',
    );
    // Neither the site password nor the emailed code ever leaves the page in a request.
    const wire = JSON.stringify(server.calls.map((call) => [call.body, call.query]));
    expect(wire).not.toContain(PASSWORD);
    expect(wire).not.toContain(CODE);
    expect(JSON.stringify(browser.store)).not.toContain(PASSWORD);
    expect(browser.log.removed).toEqual([41]);
  });

  it('falls back to a per-site password when a signup form rejects the shared password policy', async () => {
    const SHARED_PW = 'simplepass12';
    const FALLBACK_PW = 'StrongSite#99Xz!';
    const typedPasswords: string[] = [];
    const applyUrl = 'https://careers.policy.test/apply';
    const site: Site = (url) => {
      if (url.href === applyUrl) {
        return {
          html: `<form id="signup"><h2>Create Account</h2>
            <p role="alert" id="err" hidden>Password must include an uppercase letter and special symbol.</p>
            <label for="e">Email</label><input id="e" type="email" required>
            <label for="p">Password</label><input id="p" type="password" required>
            <label for="p2">Confirm Password</label><input id="p2" type="password" required>
            <button type="submit">Create Account</button></form>`,
          setup(doc, go) {
            doc.getElementById('signup').addEventListener('submit', (e: any) => {
              e.preventDefault();
              const pw = doc.getElementById('p').value;
              typedPasswords.push(pw);
              if (pw === FALLBACK_PW) {
                go('https://careers.policy.test/form');
              } else {
                doc.getElementById('err').hidden = false;
              }
            });
          },
        };
      }
      if (url.href === 'https://careers.policy.test/form') {
        return {
          html: `<form id="apply" aria-label="Job application">
            <label for="fn">First Name*</label><input id="fn" name="first_name" required>
            <label for="ln">Last Name*</label><input id="ln" name="last_name" required>
            <label for="em">Email*</label><input id="em" type="email" name="email" required>
            <input type="file" name="resume">
            <button type="submit">Submit application</button></form>`,
          setup(doc, go) {
            doc.getElementById('apply').addEventListener('submit', (e: any) => {
              e.preventDefault();
              go('https://careers.policy.test/done');
            });
          },
        };
      }
      return { html: '<h1>Thank you for applying</h1><p>Your application has been submitted.</p>' };
    };
    const server = createServer({
      claim: claimFor({
        applyUrl,
        ats: 'generic',
        account: {
          siteKey: 'generic:careers.policy.test',
          siteLabel: 'Policy Corp',
          password: SHARED_PW,
          passwordRef: 'ref-shared',
          fallbackPassword: FALLBACK_PW,
          fallbackPasswordRef: 'ref-fallback',
        },
      }),
    });
    const { runner } = harness(site, server);
    await runner.tick();

    expect(typedPasswords).toEqual([SHARED_PW, FALLBACK_PW]);
    expect(server.find('/account')[0].body.passwordRef).toBe('ref-fallback');
    expect(server.find('/finish')[0].body.outcome).toBe('submitted');
    const wire = JSON.stringify(server.calls.map((call) => [call.body, call.query]));
    expect(wire).not.toContain(SHARED_PW);
    expect(wire).not.toContain(FALLBACK_PW);
  });

  it('hands off before typing a password after an ATS host or tenant redirect', async () => {
    const signin = `<form><h2>Sign in</h2><label for="u">Email</label><input id="u" type="email">
      <label for="p">Password</label><input id="p" type="password"><button type="submit">Sign In</button></form>`;
    for (const { start, redirected, ats, siteKey } of [
      {
        start: WORKDAY_JOB,
        redirected: 'https://other.wd5.myworkdayjobs.com/signin',
        ats: 'workday',
        siteKey: 'workday:acme.wd5.myworkdayjobs.com',
      },
      {
        start: 'https://jobs.jobvite.com/acme/role-1',
        redirected: 'https://jobs.jobvite.com/other/signin',
        ats: 'jobvite',
        siteKey: 'jobvite:jobs.jobvite.com/acme',
      },
    ]) {
      const site: Site = (url) =>
        url.href === start
          ? { html: `<h1>Platform Engineer</h1><a href="${redirected}">Apply now</a>` }
          : { html: signin };
      const server = createServer({
        claim: claimFor({ applyUrl: start, ats, account: { siteKey, exists: true } }),
      });
      const { browser, runner } = harness(site, server);

      await runner.tick();

      expect(server.find('/finish')[0].body).toMatchObject({
        outcome: 'needs_user',
        reason: 'account-site',
      });
      expect(browser.doc(41).getElementById('p').value).toBe('');
      expect(browser.log.activated).toEqual([41]);
    }
  });

  it.each([false, true])(
    'reuses only unchanged questions within one run (changed=%s)',
    async (changed) => {
      const applyUrl = 'https://careers.acme.test/apply';
      const site: Site = () => ({
        html: '<h1>Job application</h1><form aria-label="Job application"><label>Email<input name="email" type="email" required></label><label for="motivation">Why this role?</label><textarea id="motivation" required></textarea><button type="button">Next</button></form>',
        setup(doc) {
          doc.querySelector('button').addEventListener('click', () => {
            doc.querySelector('form').innerHTML =
              `<label for="motivation">${changed ? 'Why this company?' : 'Why this role?'}</label><textarea id="motivation" required></textarea><button type="submit">Submit application</button>`;
            doc.querySelector('form').addEventListener('submit', (event: any) => {
              event.preventDefault();
              doc.body.innerHTML =
                '<h1>Thank you for applying</h1><p>Your application has been submitted.</p>';
            });
          });
        },
      });
      const claim = claimFor({ applyUrl, ats: 'generic' });
      claim.packet.answers = [];
      const server = createServer({
        claim,
        answer: (questions) =>
          questions.map((q) => ({
            key: q.key,
            answer: 'I build developer platforms.',
            source: 'ai',
          })),
      });
      const { runner } = harness(site, server);
      await runner.tick();
      expect(server.find('/finish')[0].body.outcome).toBe('submitted');
      expect(server.find('/answers')).toHaveLength(changed ? 2 : 1);
    },
  );

  it('does not claim another job while a previous submission report cannot be reconciled', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const originalFetch = server.fetch;
    server.fetch = async (input, init) =>
      input.endsWith('/finish') ? new Response('{}', { status: 503 }) : originalFetch(input, init);
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.store[AI_APPLY_STATE_KEY].pendingFinish = {
      runId: RUN_ID,
      body: {
        outcome: 'submitted',
        confirmation: 'Thank you for applying',
        runnerId: 'runner-uuid-1',
      },
    };
    await runner.tick();
    expect(server.find('/claim')).toHaveLength(0);
    expect(browser.store[AI_APPLY_STATE_KEY].pendingFinish.runId).toBe(RUN_ID);
  });

  it('does not overwrite a recovered submission with an interrupted failure', async () => {
    const server = createServer({
      queued: 0,
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.store[AI_APPLY_STATE_KEY].active = { runId: RUN_ID };
    browser.store[AI_APPLY_STATE_KEY].pendingFinish = {
      runId: RUN_ID,
      body: {
        outcome: 'submitted',
        confirmation: 'Thank you for applying',
        runnerId: 'runner-uuid-1',
      },
    };
    await runner.tick();
    expect(server.find('/finish').map((call) => call.body.outcome)).toEqual(['submitted']);
    expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
  });

  it('hands off when a required question has no answer source', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) =>
          question.label.includes('authorized to work')
            ? { key: question.key, answer: 'Yes', source: 'profile' }
            : question.type === 'textarea'
              ? { key: question.key, answer: 'Because of the platform.', source: 'ai' }
              : { key: question.key, answer: '', source: 'none' },
        ),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'unknown-field:How did you hear about this job?',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(server.sequence().slice(-4)).toEqual([
      'event:answers',
      'event:answers',
      'finish:needs_user',
      'status',
    ]);
    expect(browser.log.activated).toEqual([41]);
  });

  it('never reports a rejected Submit as sent because the page thanked the person beforehand', async () => {
    for (const reload of [false, true]) {
      const claim = claimFor({ applyUrl: 'https://careers.acme.test/apply', ats: 'generic' });
      claim.packet.resume.available = false;
      const server = createServer({ claim });
      const { runner } = harness(
        (url) => ({
          title: 'Apply',
          html: `<h2>Thank you for your application interest</h2>
            <form aria-label="Job application">
              <label for="email">Email</label><input id="email" type="email" required>
              <button type="submit">Submit application</button>
            </form>`,
          setup(doc, go) {
            doc.querySelector('form').addEventListener('submit', (event: Event) => {
              event.preventDefault();
              if (reload && !url.search) go('/apply?error=1');
            });
          },
        }),
        server,
      );
      await runner.tick();
      expect(server.find('/finish')[0].body, String(reload)).toMatchObject({
        outcome: 'needs_user',
        reason: 'uncertain-submit',
      });
    }
  });

  it('hands off with the whole question, and says which required file is missing', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const label =
      'Describe a time you led a migration of a large payments system, what went wrong, and how you measured the result';
    const finish = async (field: string) => {
      const server = createServer({ claim: claimFor({ applyUrl, ats: 'generic' }) });
      const { runner } = harness(
        () => ({
          title: 'Apply',
          html: `<form aria-label="Job application">
            <label for="email">Email</label><input id="email" type="email" required>
            <label for="cv">Resume</label><input id="cv" name="resume" type="file">
            ${field}<button type="submit">Submit application</button></form>`,
        }),
        server,
      );
      await runner.tick();
      const steps = server.find('/events').map((call) => call.body.step);
      return { body: server.find('/finish')[0].body, step: steps.at(-1) };
    };
    const question = await finish(
      `<label for="q">${label}</label><textarea id="q" required></textarea>`,
    );
    expect(question.body).toMatchObject({
      outcome: 'needs_user',
      reason: `unknown-field:${label}`,
    });
    expect(question.body).not.toHaveProperty('missingFile');
    const file = await finish(
      '<label for="t">Transcript</label><input id="t" name="transcript" type="file" required>',
    );
    expect(file).toMatchObject({
      step: 'upload',
      body: {
        outcome: 'needs_user',
        reason: 'unknown-field:Transcript',
        missingFile: 'Transcript',
      },
    });
  });

  it('never signs a required employer form even when consent boxes are enabled', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label for="signature">Signature (full name)</label><input id="signature" required>
        <label><input id="terms" type="checkbox" required> I agree to the terms</label>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'signature',
    });
    expect(browser.doc(41).getElementById('signature').value).toBe('');
    expect(browser.doc(41).getElementById('terms').checked).toBe(false);
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('leaves required terms and conditions unchecked even when privacy is also mentioned', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label><input id="terms" type="checkbox" required> I agree to the terms and conditions and privacy policy</label>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'consent',
    });
    expect(browser.doc(41).getElementById('terms').checked).toBe(false);
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('leaves required terms selections for the candidate', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label for="terms">I agree to the terms and conditions</label>
        <select id="terms" required><option value="">Choose one</option><option>Yes</option><option>No</option></select>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'consent',
    });
    expect(browser.doc(41).getElementById('terms').value).toBe('');
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('hands off an employer human-completion declaration without answering it', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <fieldset><legend>We include this question to ensure each application is completed by a person. Please select "I confirm I am completing this application myself"</legend>
          <label><input id="automation" type="radio" name="completion" value="ai" required>I used an AI tool or automated service to complete this application</label>
          <label><input id="myself" type="radio" name="completion" value="myself" required>I confirm I am completing this application myself</label>
        </fieldset><button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);
    await runner.tick();
    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'captcha',
    });
    expect(browser.doc(41).getElementById('automation').checked).toBe(false);
    expect(browser.doc(41).getElementById('myself').checked).toBe(false);
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('accepts a privacy policy but hands off a required truthfulness attestation', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label><input id="privacy" type="checkbox" required> I agree to the privacy policy</label>
        <label><input id="truth" type="checkbox" required> I certify that my information is accurate</label>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'attestation',
    });
    expect(browser.doc(41).getElementById('privacy').checked).toBe(true);
    expect(browser.doc(41).getElementById('truth').checked).toBe(false);
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('never answers a legal question by itself because it mentions privacy', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const questions = [
      'Do you consent to a background check as described in our Privacy Policy?',
      'Do you consent to the processing of your personal information for a criminal background check?',
    ];
    for (const acceptRequiredConsents of [true, false]) {
      const site: Site = () => ({
        html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
          <label for="email">Email</label><input id="email" type="email" required>
          <fieldset><legend>${questions[0]} *</legend>
            <label><input type="radio" name="bg" id="bg-yes" value="y" required> Yes</label>
            <label><input type="radio" name="bg" value="n" required> No</label></fieldset>
          <label for="crim">${questions[1]} *</label>
          <select id="crim" required><option value="">Select</option><option>Yes</option><option>No</option></select>
          <button type="submit">Submit application</button></form>`,
      });
      const server = createServer({
        claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents } }),
        answers: (body: any) => ({
          answers: body.questions.map((q: any) => ({ key: q.key, answer: '', source: 'none' })),
        }),
      } as any);
      const { browser, runner } = harness(site, server);
      await runner.tick();
      const asked = server.find('/answers')[0].body.questions.map((q: any) => q.label);
      for (const question of questions)
        expect(asked.some((label: string) => label.includes(question))).toBe(true);
      expect(browser.doc(41).getElementById('bg-yes').checked).toBe(false);
      expect(browser.doc(41).getElementById('crim').value).toBe('');
      expect(server.find('/finish')[0].body.outcome).toBe('needs_user');
      expect(browser.log.scripts).not.toContain('advance');
    }
  });

  it('agrees only to privacy notices, never to another act that mentions privacy', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const run = async (consents: string[], control: 'checkbox' | 'radio' | 'select') => {
      const field = (text: string, i: number) => {
        if (control === 'checkbox')
          return `<div><label><input id="c${i}" type="checkbox" required> ${text}</label></div>`;
        if (control === 'radio')
          return `<fieldset><legend>${text} *</legend><label><input id="c${i}" type="radio" name="r${i}" value="y" required> Yes</label>
            <label><input type="radio" name="r${i}" value="n" required> No</label></fieldset>`;
        return `<div><label for="c${i}">${text} *</label><select id="c${i}" required><option value="">Select</option><option>Yes</option><option>No</option></select></div>`;
      };
      const site: Site = () => ({
        html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
          <label for="email">Email</label><input id="email" type="email" required>
          ${consents.map(field).join('')}<button type="submit">Submit application</button></form>`,
      });
      const server = createServer({
        claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
        answers: (body: any) => ({
          answers: body.questions.map((q: any) => ({ key: q.key, answer: '', source: 'none' })),
        }),
      } as any);
      const { browser, runner } = harness(site, server);
      await runner.tick();
      const given = consents.map((_, i) => {
        const el = browser.doc(41).getElementById(`c${i}`) as any;
        return control === 'select' ? el.value !== '' : el.checked;
      });
      return { given, finish: server.find('/finish')[0]?.body, scripts: browser.log.scripts };
    };
    const others = [
      'Do you consent to a credit check as described in our Privacy Policy?',
      'I authorize a consumer report under the Privacy Policy',
      'I agree to receive text messages as set out in the Privacy Policy',
      'I agree that you may contact my current employer. See our Privacy Policy',
      'I consent to the recording of my interview, see the Privacy Policy',
      'I consent to automated decisions about my personal data',
      'I agree to the Privacy Policy and to receiving job alerts',
      'Do you agree to a home visit in accordance with our Privacy Policy?',
    ];
    const notices = [
      'I have read and agree to the Acme Privacy Policy',
      'I consent to the processing of my personal data in accordance with the Privacy Notice',
      'I acknowledge the data protection notice for applicants',
    ];
    for (const control of ['checkbox', 'radio', 'select'] as const) {
      const other = await run(others, control);
      expect(other.given, control).toEqual(others.map(() => false));
      expect(other.finish.outcome, control).toBe('needs_user');
      expect(other.scripts, control).not.toContain('advance');
      expect((await run(notices, control)).given, control).toEqual(notices.map(() => true));
    }
  });

  it('does not treat an arbitration agreement as privacy consent', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label><input id="privacy" type="checkbox" required> I agree to the privacy policy</label>
        <label><input id="arbitration" type="checkbox" required> I agree to arbitration</label>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic', policy: { acceptRequiredConsents: true } }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'attestation',
    });
    expect(browser.doc(41).getElementById('privacy').checked).toBe(true);
    expect(browser.doc(41).getElementById('arbitration').checked).toBe(false);
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('does not fill a screening question from a fuzzy saved answer before asking the server', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const claim = claimFor({ applyUrl, ats: 'generic' });
    claim.packet.answers = [{ question: 'Do you require sponsorship?', answer: 'No' }];
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <label for="sponsor">Do you not require sponsorship?</label>
        <select id="sponsor" required><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({ claim });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/answers').length).toBeGreaterThan(0);
    expect(server.find('/finish')[0].body).toMatchObject({ outcome: 'needs_user' });
    expect(server.find('/finish')[0].body.reason).toContain('sponsorship');
    expect(browser.doc(41).getElementById('sponsor').value).toBe('');
  });

  it('hands off if an unrecognized site replaces the inspected page before a document upload', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const redirected = 'https://forms.other.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
        <label for="email">Email</label><input id="email" type="email" required>
        <button type="submit">Submit application</button></form>`,
    });
    const server = createServer({ claim: claimFor({ applyUrl, ats: 'generic' }) });
    const { browser, runner } = harness(site, server);
    const execute = browser.chrome.scripting.executeScript.bind(browser.chrome.scripting);
    browser.chrome.scripting.executeScript = async (request: any) => {
      if (request.func === aiApplyPageAction && request.args?.[0] === 'attach') {
        loadPage(browser.tabs.get(request.target.tabId)!.win, site, redirected);
      }
      return execute(request);
    };

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'changed-page',
    });
    expect(browser.doc(41).getElementById('email').value).toBe('');
    expect(browser.doc(41).querySelector('input[type="file"]').files.length).toBe(0);
    expect(browser.log.scripts).not.toContain('fillFormFromVault');
    expect(browser.log.activated).toEqual([41]);
  });

  it('says in plain words when the job site does not load', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: 'https://careers.acme.test/apply', ats: 'generic' }),
    });
    const { browser, runner } = harness(() => ({ html: '<p>Down</p>' }), server);
    browser.chrome.scripting.executeScript = async () => {
      throw new Error('Frame with ID 0 is showing error page');
    };

    await runner.tick();

    const [finish] = server.find('/finish');
    expect(finish.body.outcome).toBe('failed');
    const said = JSON.stringify(server.find('/events').map((call: any) => call.body));
    expect(said).toContain('The job page did not load');
    expect(said).not.toContain('Frame with ID');
  });

  it('hands off when the first inspected page is an unrecognized redirect', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><label for="email">Email</label>
        <input id="email" type="email" required><button type="submit">Submit application</button></form>`,
    });
    const server = createServer({ claim: claimFor({ applyUrl, ats: 'generic' }) });
    const { browser, runner } = harness(site, server);
    const execute = browser.chrome.scripting.executeScript.bind(browser.chrome.scripting);
    browser.chrome.scripting.executeScript = async (request: any) => {
      if (request.func === aiApplyPageAction && request.args?.[0] === 'inspect') {
        loadPage(
          browser.tabs.get(request.target.tabId)!.win,
          site,
          'https://forms.other.test/apply',
        );
      }
      return execute(request);
    };

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'changed-page',
    });
    expect(browser.doc(41).getElementById('email').value).toBe('');
    expect(browser.log.scripts).toEqual(['inspect']);
  });

  it('hands off if the same site changes pages before core profile autofill', async () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const site: Site = () => ({
      html: `<form aria-label="Job application"><label for="email">Email</label>
        <input id="email" type="email" required><button type="submit">Submit application</button></form>`,
    });
    const server = createServer({ claim: claimFor({ applyUrl, ats: 'generic' }) });
    const { browser, runner } = harness(site, server);
    const execute = browser.chrome.scripting.executeScript.bind(browser.chrome.scripting);
    browser.chrome.scripting.executeScript = async (request: any) => {
      if (request.func.name === 'fillFormFromVault') {
        loadPage(
          browser.tabs.get(request.target.tabId)!.win,
          site,
          'https://careers.acme.test/other',
        );
      }
      return execute(request);
    };

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'changed-page',
    });
    expect(browser.doc(41).getElementById('email').value).toBe('');
    expect(browser.log.scripts).not.toContain('complete');
    expect(browser.log.scripts).not.toContain('advance');
  });

  it('follows an explicit Apply link to a different HTTPS employer form', async () => {
    const applyUrl = 'https://careers.acme.test/jobs/42';
    const submitted: { values?: any } = {};
    const greenhouse = greenhouseSite(submitted);
    const site: Site = (url) =>
      url.href === applyUrl
        ? { html: `<h1>Platform Engineer</h1><a href="${GREENHOUSE_URL}">Apply now</a>` }
        : greenhouse(url);
    const server = createServer({
      claim: claimFor({ applyUrl, ats: 'generic' }),
      answer: (questions) =>
        questions.map((question) => ({
          key: question.key,
          answer: question.label.includes('authorized to work')
            ? 'Yes'
            : question.type === 'select'
              ? 'linkedin'
              : 'I want to build the platform at Acme.',
          source: question.label.includes('authorized to work') ? 'profile' : 'library',
        })),
    });
    const { runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({ outcome: 'submitted' });
    expect(submitted.values?.email).toBe(INBOX);
  });

  it('closes the tab without finishing when the web app cancels the run (409)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      cancelEvents: (body) => body.step === 'fill',
    });
    const { browser, runner } = harness(greenhouseSite({}), server);

    await runner.tick();

    expect(server.sequence()).toEqual(['status', 'claim', 'event:open', 'event:fill', 'status']);
    expect(browser.log.removed).toEqual([41]);
    expect(browser.store[AI_APPLY_STATE_KEY].last.outcome).toBe('canceled');
  });

  const greenhouseAnswers = (questions: any[]) =>
    questions.map((question) =>
      question.label.includes('authorized to work')
        ? { key: question.key, answer: 'Yes', source: 'profile' }
        : question.label.startsWith('Why')
          ? {
              key: question.key,
              answer: 'Acme runs the platform I want to build on.',
              source: 'template',
            }
          : { key: question.key, answer: 'linkedin', source: 'library' },
    );

  it('still reports a confirmed submission after its lease lapsed (409 on the confirm event)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: greenhouseAnswers,
      cancelEvents: (body) => body.step === 'confirm',
    });
    const submittedRuns: any[] = [];
    const { browser, runner } = harness(greenhouseSite({}), server, {
      onSubmitted: (run) => submittedRuns.push(run),
    });

    await runner.tick();

    expect(server.find('/finish').map((call) => call.body)).toEqual([
      expect.objectContaining({ outcome: 'submitted', runnerId: 'runner-uuid-1' }),
    ]);
    expect(submittedRuns).toHaveLength(1);
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({ outcome: 'submitted' });
    expect(browser.store[AI_APPLY_STATE_KEY].pendingFinish ?? null).toBeNull();
    expect(browser.log.removed).toEqual([41]);
  });

  it('treats a lapsed confirm as canceled only when the late submitted finish is refused too', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: greenhouseAnswers,
      cancelEvents: (body) => body.step === 'confirm',
    });
    const originalFetch = server.fetch;
    server.fetch = async (input, init) =>
      input.endsWith('/finish')
        ? json({ error: 'Run taken over.' }, 409)
        : originalFetch(input, init);
    const submittedRuns: any[] = [];
    const { browser, runner } = harness(greenhouseSite({}), server, {
      onSubmitted: (run) => submittedRuns.push(run),
    });

    await runner.tick();

    expect(submittedRuns).toEqual([]);
    // Submit was clicked, so the tab stays with the user as uncertain-submit.
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
    });
    expect(browser.log.removed).toEqual([]);
  });

  it.each([
    ['queued', { outcome: 'requeued', reason: 'interrupted', title: 'Platform Engineer' }],
    ['failed', undefined],
  ])(
    'an interrupted run the server answers as %s is shown accordingly, never as failed',
    async (runStatus, last) => {
      const server = createServer({
        queued: 0,
        claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      });
      const originalFetch = server.fetch;
      server.fetch = async (input, init) =>
        input.endsWith('/finish')
          ? json({ run: { id: RUN_ID, status: runStatus } })
          : originalFetch(input, init);
      const { browser, runner } = harness(greenhouseSite({}), server);
      browser.store[AI_APPLY_STATE_KEY].active = {
        runId: RUN_ID,
        stepKind: 'fill',
        title: 'Platform Engineer',
        company: 'Acme',
      };

      await runner.tick();

      expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
      if (last) expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject(last);
      else expect(browser.store[AI_APPLY_STATE_KEY].last).toBeUndefined();
    },
  );

  describe('after a Submit that shows nothing at once', () => {
    const applyUrl = 'https://careers.acme.test/apply';
    const THANKS = '<h1>Thank you for applying</h1><p>Your application has been submitted.</p>';
    const run = async (afterSubmit: (doc: any) => void) => {
      let submitCount = 0;
      let submittedAt = 0;
      const site: Site = () => ({
        title: 'Platform Engineer application',
        html: `<form aria-label="Job application">
          <label for="full_name">Full name</label><input id="full_name" name="full_name" required>
          <label for="email">Email</label><input id="email" name="email" type="email" required>
          <button type="submit">Submit application</button>
        </form>`,
        setup(doc) {
          doc.querySelector('form').addEventListener('submit', (event: Event) => {
            event.preventDefault();
            submitCount += 1;
            submittedAt = performance.now();
            afterSubmit(doc);
          });
        },
      });
      const claim = claimFor({ applyUrl, ats: 'generic' });
      claim.packet.resume.available = false;
      const server = createServer({ claim });
      const { runner } = harness(site, server, {
        timing: {
          progressFirstMs: 40,
          progressPollMs: 80,
          progressEarlyMs: 600,
          progressWaitMs: 4_000,
        },
      });
      await runner.tick();
      return {
        submitCount,
        tookMs: performance.now() - submittedAt,
        outcome: server.find('/finish')[0]?.body.outcome,
      };
    };

    it('sees the confirmation soon after it appears', async () => {
      const result = await run((doc) => setTimeout(() => (doc.body.innerHTML = THANKS), 60));
      expect(result).toMatchObject({ submitCount: 1, outcome: 'submitted' });
      expect(result.tookMs).toBeLessThan(600);
    });

    it('waits out a spinner and never sends a redrawn form again', async () => {
      const result = await run((doc) => {
        const steps: [number, string][] = [
          [30, '<div class="spinner"></div>'],
          [
            200,
            `<form aria-label="Job application">
              <label for="full_name">Full name</label><input id="full_name" name="full_name" value="Sam">
              <button type="submit">Submit application</button>
            </form>`,
          ],
          [420, THANKS],
        ];
        for (const [ms, html] of steps) setTimeout(() => (doc.body.innerHTML = html), ms);
        doc.addEventListener('submit', () => (doc.body.dataset.sentTwice = 'yes'));
      });
      expect(result).toMatchObject({ submitCount: 1, outcome: 'submitted' });
    });
  });

  it('does not click Submit when the server cannot confirm the pre-submit event', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) =>
          question.label.includes('authorized to work')
            ? { key: question.key, answer: 'Yes', source: 'profile' }
            : question.label.startsWith('Why')
              ? { key: question.key, answer: 'I build this kind of platform.', source: 'template' }
              : { key: question.key, answer: 'linkedin', source: 'library' },
        ),
      failEvents: (body) => body.step === 'submit',
    });
    const { runner } = harness(greenhouseSite(submitted), server);

    await runner.tick();

    expect(submitted.values).toBeUndefined();
    expect(
      server.find('/events').filter((call) => call.body.step === 'submit').length,
    ).toBeGreaterThan(0);
    expect(server.find('/finish')[0]?.body.outcome).toBe('failed');
  });

  it('reports failed/closed when the user closes the running tab', async () => {
    let browserRef: any = null;
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      onAnswers: () => {
        browserRef.chrome.tabs.remove(41);
      },
      answer: (questions) =>
        questions.map((question) => ({ key: question.key, answer: 'LinkedIn', source: 'library' })),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    browserRef = browser;

    await runner.tick();

    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'failed',
      reason: 'closed',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(server.sequence().slice(-2)).toEqual(['finish:failed', 'status']);
  });

  it('fails with timeout when the 8-minute budget runs out while waiting for a verification email', async () => {
    let clock = Date.now();
    const server = createServer({
      claim: claimFor({
        applyUrl: WORKDAY_JOB,
        ats: 'workday',
        policy: { acceptRequiredConsents: true },
      }),
      verification: () => {
        clock += 4 * 60_000;
        return { found: false };
      },
    });
    const { browser, runner } = harness(workdaySite({}), server, {
      now: () => clock,
      timing: {
        runTimeoutMs: 8 * 60_000,
        verificationTimeoutMs: 30 * 60_000,
        verificationPollMs: 5,
      },
    });

    await runner.tick();

    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'failed',
      reason: 'timeout',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(server.find('/verification').length).toBeGreaterThan(1);
    expect(browser.log.removed).toEqual([41]);
  });

  it('hands off verification when no code arrives within the polling window', async () => {
    const server = createServer({
      claim: claimFor({
        applyUrl: WORKDAY_JOB,
        ats: 'workday',
        policy: { acceptRequiredConsents: true },
      }),
      verification: () => ({ found: false }),
    });
    const { browser, runner } = harness(workdaySite({}), server, {
      timing: { verificationTimeoutMs: 40 },
    });

    await runner.tick();

    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'verification',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(browser.log.activated).toEqual([41]);
  });

  it('does not claim while the runner is off, the host permission is missing, or the web app paused AI Apply', async () => {
    const claim = claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' });

    const off = createServer({ claim });
    const first = harness(greenhouseSite({}), off);
    first.browser.store[AI_APPLY_STATE_KEY] = { runnerId: 'runner-uuid-1' };
    await first.runner.tick();
    expect(off.calls).toEqual([]);

    const noPermission = createServer({ claim });
    const second = harness(greenhouseSite({}), noPermission, { permission: false });
    await second.runner.tick();
    expect(noPermission.calls).toEqual([]);
    await expect(second.runner.setEnabled(true)).rejects.toThrow(/Allow access to HTTPS sites/);

    const paused = createServer({ claim, enabled: false });
    const third = harness(greenhouseSite({}), paused);
    await third.runner.tick();
    expect(paused.sequence()).toEqual(['status']);
    expect(third.browser.log.created).toEqual([]);
  });

  it('treats 204 as an empty queue and 402 as out of credits for an hour', async () => {
    const claim = claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' });
    const empty = createServer({ claim, claimStatus: 204 });
    const one = harness(greenhouseSite({}), empty);
    await one.runner.tick();
    expect(empty.sequence()).toEqual(['status', 'claim']);
    expect(one.browser.log.created).toEqual([]);

    const broke = createServer({ claim, claimStatus: 402 });
    const two = harness(greenhouseSite({}), broke);
    const before = Date.now();
    await two.runner.tick();
    expect(broke.sequence()).toEqual(['status', 'claim']);
    const pausedUntil = two.browser.store[AI_APPLY_STATE_KEY].pausedUntil;
    expect(pausedUntil).toBeGreaterThanOrEqual(before + 60 * 60 * 1000 - 1000);
    await two.runner.tick();
    expect(broke.sequence()).toEqual(['status', 'claim']);
    const state = await two.runner.getState();
    expect(state.pausedUntil).toBe(pausedUntil);
    expect(state.appUrl).toBe('https://linearbits.test/jobs/apply/ai');
  });

  it('keeps an ended run ended when a heartbeat answers late', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const timers = vi.spyOn(globalThis, 'setInterval');
    let release = () => {};
    let holding = false;
    let held: (() => void) | null = null;
    const { browser, runner } = harness(
      greenhouseSite({}),
      {
        ...server,
        fetch: async (input: string, init: any = {}) => {
          const response = await server.fetch(input, init);
          const path = String(input);
          if (path.endsWith('/answers') && !holding) {
            // The run waits on this request, so the next event is the heartbeat's.
            const beat = timers.mock.calls.find(([, ms]) => ms === 654_321)![0] as () => void;
            const sent = new Promise<void>((resolve) => (held = resolve));
            holding = true;
            beat();
            await sent;
          } else if (path.endsWith('/events') && held) {
            held();
            held = null;
            await new Promise<void>((resolve) => (release = resolve));
          }
          return response;
        },
      },
      { timing: { heartbeatMs: 0, heartbeatCheckMs: 654_321 } },
    );
    await runner.tick();
    timers.mockRestore();
    expect(holding).toBe(true);
    expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
  });

  it('starts again at once when turned back on during a pause', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    Object.assign(browser.store[AI_APPLY_STATE_KEY], {
      pausedUntil: Date.now() + 60 * 60 * 1000,
      pauseReason: 'credits',
      pauseHold: 'site_cooldown',
    });
    await runner.setEnabled(false, { runImmediately: false });
    const state = await runner.setEnabled(true, { runImmediately: false });
    expect(state).toMatchObject({ enabled: true, pausedUntil: 0, pauseReason: '', pauseHold: '' });
    await runner.tick();
    expect(server.sequence()).toContain('claim');
  });

  it('reports a rate-limit page so the server rests the employer site', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const site: Site = () => ({
      title: '429 Too Many Requests',
      html: '<main><h1>Too Many Requests</h1><p>Please try again later.</p></main>',
    });
    const { runner } = harness(site, server);
    await runner.tick();
    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'failed',
      reason: 'rate-limited',
    });
  });

  it('does not mistake a job page that mentions access for a block page', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const { runner } = harness(greenhouseSite({}), server);
    await runner.tick();
    const finish = server.find('/finish')[0]?.body;
    expect(finish?.reason).not.toBe('blocked');
    expect(finish?.reason).not.toBe('rate-limited');
  });

  it('sleeps until the server pacing hold ends, within bounds', async () => {
    const claim = claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' });
    const held = createServer({
      claim,
      claimHold: {
        reason: 'site_cooldown',
        until: '2026-11-16T13:00:00Z',
        retryAfterSeconds: 3600,
      },
    });
    const { browser, runner } = harness(greenhouseSite({}), held);
    const before = Date.now();
    await runner.tick();
    expect(held.sequence()).toEqual(['status', 'claim']);
    expect(browser.log.created).toEqual([]);
    const pausedUntil = browser.store[AI_APPLY_STATE_KEY].pausedUntil;
    // Capped at 15 minutes so a cleared cooldown is noticed soon.
    expect(pausedUntil).toBeGreaterThanOrEqual(before + 15 * 60 * 1000 - 1000);
    expect(pausedUntil).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000);
    await runner.tick();
    expect(held.sequence()).toEqual(['status', 'claim']);
    const state = await runner.getState();
    expect(state.pauseReason).toBe('pacing');
    expect(state.pauseHold).toBe('site_cooldown');
  });

  it('after Submit, the 8-minute limit hands the open tab to the user as uncertain-submit', async () => {
    let clock = Date.now();
    const counter = { submits: 0 };
    const server = createServer({ claim: genericClaim() });
    const { browser, runner } = harness(unconfirmedSubmitSite(counter), server, {
      now: () => clock,
    });
    afterSubmitEvent(server, () => {
      clock += 9 * 60_000;
    });

    await runner.tick();

    expect(server.find('/finish')).toHaveLength(1);
    expect(server.find('/finish')[0].body).toEqual({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
      confirmation: '',
      runnerId: 'runner-uuid-1',
    });
    expect(server.find('/events').map((call) => call.body.detail)).toContain(
      'Stopped at the 8-minute limit',
    );
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toContain(41);
    expect(browser.log.notifications).toHaveLength(1);
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
    });
  });

  it('after Submit, a tab the user closes is still reported as needs_user/uncertain-submit', async () => {
    const counter = { submits: 0 };
    const server = createServer({ claim: genericClaim() });
    const { browser, runner } = harness(unconfirmedSubmitSite(counter), server);
    afterSubmitEvent(server, () => browser.chrome.tabs.remove(41));

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
    });
    expect(browser.log.removed).toEqual([41]);
  });

  it('after Submit, turning AI Apply off keeps the tab open as uncertain-submit', async () => {
    const counter = { submits: 0 };
    const server = createServer({ claim: genericClaim() });
    const { browser, runner } = harness(unconfirmedSubmitSite(counter), server);
    afterSubmitEvent(server, () => runner.setEnabled(false));

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
    });
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toContain(41);
    expect(browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);
  });

  it('after Submit, an unexpected error keeps the tab open as uncertain-submit', async () => {
    const counter = { submits: 0 };
    const server = createServer({ claim: genericClaim() });
    const { browser, runner } = harness(unconfirmedSubmitSite(counter), server);
    let broken = false;
    afterSubmitEvent(server, () => {
      broken = true;
    });
    const execute = browser.chrome.scripting.executeScript.bind(browser.chrome.scripting);
    browser.chrome.scripting.executeScript = async (request: any) => {
      if (broken && request.args?.[0] === 'inspect') throw new TypeError('wedged page');
      return execute(request);
    };

    await runner.tick();

    expect(counter.submits).toBe(1);
    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'uncertain-submit',
    });
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toContain(41);
  });

  it('never automates a job board: a claimed LinkedIn URL is handed to the user untouched', async () => {
    const applyUrl = 'https://www.linkedin.com/jobs/view/4012345';
    const server = createServer({ claim: claimFor({ applyUrl, ats: 'linkedin' }) });
    const site: Site = () => ({
      title: 'Platform Engineer | LinkedIn',
      html: '<main><h1>Platform Engineer</h1><button>Easy Apply</button></main>',
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.sequence()).toEqual([
      'status',
      'claim',
      'event:open',
      'event:open',
      'finish:needs_user',
      'status',
    ]);
    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'job-board',
    });
    expect(browser.log.scripts).toEqual([]);
    expect(browser.log.removed).toEqual([]);
    expect(browser.log.activated).toEqual([41]);
  });

  it('hands off instead of following an employer Apply link to a job board', async () => {
    const applyUrl = 'https://careers.acme.test/jobs/9';
    const site: Site = (url) =>
      url.href === applyUrl
        ? {
            title: 'Platform Engineer',
            html: '<main><h1>Platform Engineer</h1><a href="https://uk.indeed.com/viewjob?jk=9">Apply now</a></main>',
          }
        : { title: 'Indeed', html: '<main><h1>Apply on Indeed</h1></main>' };
    const server = createServer({ claim: genericClaim(applyUrl) });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'job-board',
    });
    expect(browser.log.scripts).not.toContain('advance');
    expect(browser.tabs.get(41)?.win.location.href).toBe(applyUrl);
    expect(browser.log.removed).toEqual([]);
  });

  it('never clicks "Apply with LinkedIn"-style buttons; when they are the only way in, the user takes over', async () => {
    const applyUrl = 'https://careers.acme.test/jobs/10';
    let clicked = 0;
    const site: Site = () => ({
      title: 'Platform Engineer',
      html: '<main><h1>Platform Engineer</h1><button id="li">Apply with LinkedIn</button><button>Save job</button></main>',
      setup(doc) {
        doc.getElementById('li').addEventListener('click', () => {
          clicked += 1;
        });
      },
    });
    const server = createServer({ claim: genericClaim(applyUrl) });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(clicked).toBe(0);
    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'job-board',
    });
    expect(browser.log.removed).toEqual([]);
  });

  it('pauses with pauseReason scope when the connection lacks apply:run', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      scopeDenied: (route) => route.includes('/ai-apply/'),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.log.alarms.length = 0;

    await runner.tick();

    expect(server.sequence()).toEqual(['status']);
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: 'scope',
    });
    expect((await runner.getState()).pauseReason).toBe('scope');
    await expect(runner.setEnabled(true)).rejects.toThrow(
      "This browser's Linear Jobs connection doesn't allow AI Apply. Re-pair from Linear Jobs → AI Apply → Setup.",
    );
    expect(browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);
    expect(browser.log.alarms).toEqual([]);
  });

  it('a scope 403 mid-run stops the runner and closes the unsubmitted tab without retrying', async () => {
    // Only the event route is denied: the run must stop on that 403 alone, not
    // on a later résumé download or answer call that happens to fail as well.
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      scopeDenied: (route) => route === 'POST /ai-apply/runs/:id/events',
    });
    const { browser, runner } = harness(greenhouseSite({}), server);

    await runner.tick();

    expect(server.find('/events')).toHaveLength(1);
    expect(server.find('/resume')).toEqual([]);
    expect(server.find('/answers')).toEqual([]);
    expect(server.find('/finish')).toEqual([]);
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: 'scope',
      active: null,
      last: { outcome: 'canceled', reason: 'scope' },
    });
    expect(browser.store[AI_APPLY_STATE_KEY].pendingFinish ?? null).toBeNull();
    expect(browser.log.removed).toEqual([41]);
  });

  it('a scope 403 on a later progress event or heartbeat stops the run at its next step', async () => {
    let clock = Date.parse('2026-11-11T12:00:00Z');
    let events = 0;
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      // The first event succeeds; the next one (best-effort, never awaited for success) is denied.
      scopeDenied: (route) => route === 'POST /ai-apply/runs/:id/events' && ++events > 1,
    });
    const { browser, runner } = harness(greenhouseSite({}), server, {
      now: () => (clock += 60_000),
    });

    await runner.tick();

    expect(server.find('/finish')).toEqual([]);
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: 'scope',
    });
    expect(browser.log.removed).toEqual([41]);
  });

  it.each([401, 403])(
    'a %i on finish is final: the pending report is dropped so Disconnect is never blocked',
    async (status) => {
      const server = createServer({
        queued: 0,
        claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      });
      const originalFetch = server.fetch;
      server.fetch = async (input, init) =>
        input.endsWith('/finish')
          ? new Response(
              JSON.stringify({
                error: 'Denied.',
                code: status === 403 ? 'forbidden' : 'unauthorized',
              }),
              {
                status,
              },
            )
          : originalFetch(input, init);
      const { browser, runner } = harness(greenhouseSite({}), server);
      (globalThis as any).fetch = server.fetch;
      browser.store[AI_APPLY_STATE_KEY].pendingFinish = {
        runId: RUN_ID,
        body: {
          outcome: 'submitted',
          confirmation: 'Thank you for applying',
          runnerId: 'runner-uuid-1',
        },
      };

      await runner.tick();

      expect(browser.store[AI_APPLY_STATE_KEY].pendingFinish ?? null).toBeNull();
      expect((await runner.getState()).pendingFinish ?? null).toBeNull();
    },
  );

  it('runNow without a fresh click never turns a stopped runner back on', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.store[AI_APPLY_STATE_KEY].enabled = false;

    expect(await runner.runNow({ mayEnable: false })).toBeNull();
    expect(browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);
    expect(server.find('/claim')).toEqual([]);

    // Stopping while a gesture-less nudge is in flight wins.
    browser.store[AI_APPLY_STATE_KEY].enabled = true;
    await Promise.all([runner.setEnabled(false), runner.runNow({ mayEnable: false })]);
    expect(browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);
  });

  it('explains instead of turning on when the bootstrap scopes rule out AI Apply', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    let scopes: string[] = ['applications:read', 'applications:write', 'vault:read', 'mail:read'];
    const { browser, runner } = harness(greenhouseSite({}), server, {
      getGrantedScopes: async () => scopes,
    });
    browser.store[AI_APPLY_STATE_KEY] = {};

    expect((await runner.getState()).pauseReason).toBe('scope');
    await expect(runner.setEnabled(true)).rejects.toThrow(/doesn't allow AI Apply/);
    expect(server.calls).toEqual([]);

    // Tokens minted before scopes were enforced report the old default set: the server decides.
    scopes = ['applications:read', 'applications:write', 'vault:read'];
    expect((await runner.getState()).pauseReason).toBe('');
    scopes = ['applications:read', 'apply:run'];
    expect((await runner.setEnabled(true, { runImmediately: false })).enabled).toBe(true);
    expect((await runner.getState()).pauseReason).toBe('');
  });

  it('turns on with an alarm and reports state without secrets', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      queued: 0,
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.store[AI_APPLY_STATE_KEY] = {};
    const state = await runner.setEnabled(true);
    expect(state).toMatchObject({ enabled: true, permission: true, connected: true, active: null });
    expect(browser.log.alarms).toEqual(['linear-job-ai-apply']);
    expect(browser.store[AI_APPLY_STATE_KEY].runnerId).toMatch(/^[0-9a-f-]{36}$/);
    await runner.tick();
    const refreshed = await runner.getState({ refresh: true });
    expect(refreshed.status).toMatchObject({
      enabled: true,
      mode: 'auto',
      queued: 0,
      needsUser: 0,
    });
    expect((await runner.setEnabled(false)).enabled).toBe(false);
  });
});

describe('AI Apply page routine', () => {
  const pageTiming = (win: any) => ({
    settleIdleMs: 5,
    settleMaxMs: 200,
    expectedUrl: win.location.href,
    allowedOrigins: [win.location.origin],
  });

  function injectPageAction(win: any) {
    for (const dep of (aiApplyPageAction as any).pageDeps || []) {
      if (typeof dep === 'function') win.eval(`(${dep.toString()})`)();
      else win.eval(`(${dep.func.toString()})`)(...JSON.parse(JSON.stringify(dep.args ?? [])));
    }
    return win.eval(`(${aiApplyPageAction.toString()})`);
  }

  async function run(url: string, html: string, command: string, input: any = {}, title = '') {
    const win = newWindow(url);
    win.document.title = title;
    win.document.body.innerHTML = html;
    const injected = injectPageAction(win);
    const result = await injected(command, { ...pageTiming(win), ...input });
    return { result, doc: win.document };
  }

  it('follows an employer link instead of treating site search and job alerts as an application', async () => {
    const html = `<input name="keywords" placeholder="Search jobs"><button>Find a job</button>
      <form><input type="email" name="job_alert[email]" placeholder="Your email address"><input type="submit" value="Subscribe"></form>
      <a href="https://job-boards.greenhouse.io/company/jobs/123">Apply Now</a>`;
    const { result } = await run('https://tryremotely.com/job/example', html, 'inspect', {
      inApplication: true,
    });
    expect(result.kind).toBe('job');
    expect(result.form).toBeNull();
    expect(result.advance).toBeNull();
    expect(result.apply.label).toBe('Apply Now');
  });

  it('extracts and fills LinkedIn choices outside empty labels without guessing ambiguous text', async () => {
    for (const ambiguous of [false, true]) {
      const win = newWindow('https://www.linkedin.com/jobs/view/123');
      win.document.body.innerHTML = `<form aria-label="Job application">
        <input type="file" name="resume">
        <div><p>Can you commute to this location?*</p><div role="radiogroup">
          <div><div><input id="yes" type="radio" name="commute" aria-label="Can you commute to this location?"><label for="yes"></label></div><div><p>Yes</p>${ambiguous ? '<p>No</p>' : ''}</div></div>
          <div><div><input id="no" type="radio" name="commute" aria-label="Can you commute to this location?"><label for="no"></label></div><div><p>No</p>${ambiguous ? '<p>Yes</p>' : ''}</div></div>
        </div></div><button type="submit">Submit application</button></form>`;
      const injected = injectPageAction(win);
      const timing = pageTiming(win);
      await injected('scope', timing);
      const completion = await injected('complete', { ...timing, profile: {} });
      expect(completion.questions).toHaveLength(1);
      expect(completion.questions[0].label).toBe('Can you commute to this location?');
      expect(completion.questions[0].required).toBe(true);
      if (!ambiguous) expect(completion.questions[0].options).toEqual(['Yes', 'No']);
      const applied = await injected('answer', {
        ...timing,
        answers: [{ key: 'radio:commute', answer: 'No' }],
      });
      expect(applied.applied).toBe(ambiguous ? 0 : 1);
      expect(win.document.getElementById('yes').checked).toBe(false);
      expect(win.document.getElementById('no').checked).toBe(!ambiguous);
    }
  });

  it('says when an employer page has no form because the job is closed', async () => {
    const closed = [
      '<h1>This job is no longer available</h1><p>Search our open roles.</p>',
      '<h1>Sorry, we could not find anything here</h1><p>The job posting you are looking for might have closed, or it has been removed.</p>',
      '<h1>Job not found</h1>',
    ];
    for (const html of closed) {
      const { result } = await run('https://careers.acme.test/jobs/1', html, 'inspect');
      expect(result).toMatchObject({ kind: 'unknown', jobClosed: true });
    }
    const open = await run(
      'https://careers.acme.test/jobs/1',
      '<h1>Closing the loop</h1>',
      'inspect',
    );
    expect(open.result.jobClosed).toBe(false);
  });

  it('asks and answers an Ashby question drawn as Yes and No buttons', async () => {
    const question = (id: string, label: string, pressed = '') =>
      `<div class="_fieldEntry_x ashby-application-form-field-entry"><label class="_heading_x _required_x ashby-application-form-question-title" for="${id}">${label}</label>
        <div role="group" class="_yesno_x ashby-application-form-input-yesno">
          <button type="button" aria-pressed="${pressed === 'yes'}" data-option="yes">Yes</button>
          <button type="button" aria-pressed="${pressed === 'no'}" data-option="no">No</button>
          <input type="checkbox" tabindex="-1" name="${id}">
        </div></div>`;
    const win = newWindow('https://jobs.ashbyhq.com/acme/1/application');
    win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">
      ${question('relocate', 'Are you willing to relocate?')}
      ${question('visa', 'Do you require visa sponsorship?')}
      ${question('done', 'Have you worked here before?', 'no')}
      <button type="submit">Submit Application</button></form>`;
    for (const button of win.document.querySelectorAll('[data-option]')) {
      button.addEventListener('click', () => {
        for (const other of button.parentElement.querySelectorAll('button'))
          other.setAttribute('aria-pressed', String(other === button));
      });
    }
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    const { questions } = await injected('complete', { ...timing, profile: {} });
    expect(questions.map((q: any) => [q.label, q.type, q.options, q.required])).toEqual([
      ['Are you willing to relocate?', 'radio', ['Yes', 'No'], true],
      ['Do you require visa sponsorship?', 'radio', ['Yes', 'No'], true],
    ]);
    const applied = await injected('answer', {
      ...timing,
      answers: [
        { key: questions[0].key, answer: 'Yes' },
        { key: questions[1].key, answer: 'No' },
      ],
    });
    expect(applied).toMatchObject({ applied: 2, unmatched: [] });
    expect(
      [...win.document.querySelectorAll('[aria-pressed="true"]')].map((b: any) => b.textContent),
    ).toEqual(['Yes', 'No', 'No']);
    expect((await injected('complete', { ...timing, profile: {} })).questions).toEqual([]);
  });

  it('detects confirmations only after the runner submitted, by heading, new body text, or success URL', async () => {
    const heading = '<main><h1>Thank you for applying!</h1><p>We will be in touch.</p></main>';
    expect((await run(GREENHOUSE_URL, heading, 'inspect', { afterSubmit: true })).result.kind).toBe(
      'confirmation',
    );
    expect((await run(GREENHOUSE_URL, heading, 'inspect')).result.kind).not.toBe('confirmation');

    const lever = await run(`${LEVER_JOB}/thanks`, '<div><h3>All done</h3></div>', 'inspect', {
      afterSubmit: true,
    });
    expect(lever.result).toMatchObject({ kind: 'confirmation', confirmation: 'All done' });

    const workday = await run(
      WORKDAY_JOB,
      '<div role="dialog" data-automation-id="congratulationsPopup"><h2>Congratulations!</h2><p>Your application has been submitted.</p></div>',
      'inspect',
      { afterSubmit: true },
    );
    expect(workday.result.kind).toBe('confirmation');

    // Copy that was already on the page before Submit is not a confirmation.
    const form = `<form aria-label="Application"><p>Once your application has been received we will email you.</p>
      <label for="e">Email</label><input id="e" type="email"><label for="p">Phone</label><input id="p" type="tel"><button type="submit">Submit</button></form>`;
    const stale = await run('https://careers.acme.test/apply', form, 'inspect', {
      afterSubmit: true,
      successBaseline: ['application has been received'],
    });
    expect(stale.result.kind).toBe('form');
  });

  it('does not take a thank-you note that was there before Submit for a confirmation', async () => {
    const note =
      '<h2>Thank you for your application interest</h2><p>Your application has been received once you press Submit.</p>';
    const form = `<form aria-label="Job application"><label for="name">Full name</label><input id="name" name="name" required>
      <button type="submit">Submit application</button></form>`;
    const url = 'https://careers.acme.test/jobs/1/apply';
    const before = await run(url, note + form, 'advance', { dryRun: true });
    const { baseline } = before.result;
    expect(baseline.length).toBeGreaterThan(0);
    const inspect = async (html: string, input: any) =>
      (await run(url, html, 'inspect', { afterSubmit: true, successBaseline: baseline, ...input }))
        .result.confirmation;
    expect(await inspect(note + form, {})).toBeFalsy();
    expect(await inspect(note + form, { submitNavigated: true })).toBeFalsy();
    expect(
      await inspect('<h1>Thank you for applying</h1>', { submitNavigated: true }),
    ).toBeTruthy();
  });

  it('asks the server for facts and leaves only a signed declaration to the candidate', async () => {
    const radio = (name: string, label: string) =>
      `<fieldset><legend>${label}</legend>
        <label><input type="radio" name="${name}" value="y" required>Yes</label>
        <label><input type="radio" name="${name}" value="n">No</label></fieldset>`;
    const ask = async (field: string) => {
      const win = newWindow('https://careers.acme.test/jobs/1/apply');
      win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">${field}<button type="submit">Submit application</button></form>`;
      const injected = injectPageAction(win);
      await injected('scope', pageTiming(win));
      const { questions } = await injected('complete', { ...pageTiming(win), profile: {} });
      return questions.map((q: any) => q.label);
    };
    for (const label of [
      'Are you at least 18 years of age?',
      'Are you a U.S. citizen?',
      'Do you hold an active security clearance?',
      'Which AWS certifications do you have?',
      'Are you bound by a non-compete agreement?',
    ]) {
      expect(await ask(radio('fact', label)), label).toEqual([label]);
    }
    for (const label of [
      'Do you certify that the information above is true and complete?',
      'Do you agree to the arbitration agreement?',
    ]) {
      expect(await ask(radio('signed', label)), label).toEqual([]);
    }
  });

  it('answers a transgender question from its own saved answer, not the saved gender', async () => {
    const win = newWindow('https://careers.acme.test/jobs/1/apply');
    win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">
      <fieldset><legend>Do you identify as transgender?</legend>
        <label><input id="yes" type="radio" name="t" value="y">Yes</label>
        <label><input id="no" type="radio" name="t" value="n">No</label>
        <label><input id="skip" type="radio" name="t" value="s">I don't wish to answer</label></fieldset>
      <button type="submit">Submit application</button></form>`;
    const injected = injectPageAction(win);
    await injected('scope', pageTiming(win));
    await injected('complete', {
      ...pageTiming(win),
      profile: { gender: 'Decline to self-identify', transgender: 'No' },
    });
    const checked = ['yes', 'no', 'skip'].filter((id) => win.document.getElementById(id).checked);
    expect(checked).toEqual(['no']);
  });

  it('names a date, an amount, and a question with several answers, and fills each', async () => {
    const win = newWindow('https://careers.acme.test/jobs/1/apply');
    win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">
      <label for="start">When can you start?</label><input id="start" type="date" required>
      <label for="pay">Expected yearly pay</label><input id="pay" type="number" required>
      <fieldset><legend>Which offices suit you? *</legend>
        <label><input id="a" type="checkbox" name="office" value="a" required>Austin, TX; downtown</label>
        <label><input id="b" type="checkbox" name="office" value="b">Boston, MA</label>
        <label><input id="c" type="checkbox" name="office" value="c">Chicago, IL</label></fieldset>
      <button type="submit">Submit application</button></form>`;
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    const { questions } = await injected('complete', { ...timing, profile: {} });
    expect(questions.map((q: any) => [q.type, q.multiple])).toEqual([
      ['date', undefined],
      ['number', undefined],
      ['checkbox', true],
    ]);
    const texts = ['February 1, 2027', '$120,000 USD', 'Austin, TX; downtown\nBoston, MA'];
    await injected('answer', {
      ...timing,
      answers: questions.map((q: any, i: number) => ({ key: q.key, answer: texts[i] })),
    });
    const at = (id: string) => win.document.getElementById(id);
    expect([at('start').value, at('pay').value]).toEqual(['2027-02-01', '120000']);
    expect(['a', 'b', 'c'].map((id) => at(id).checked)).toEqual([true, true, false]);
  });

  it('keeps its success phrases in sync with watcher.js', () => {
    const watcher = readFileSync(new URL('../watcher.js', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../ai-apply-page.js', import.meta.url), 'utf8');
    const widgets = readFileSync(new URL('../field-widgets.js', import.meta.url), 'utf8');
    expect(page).toContain("from './field-widgets.js'");
    const block = /const successText = \[([\s\S]*?)\];/.exec(watcher)?.[1] || '';
    const patterns = block.match(/\/[^\n]+\/i/g) || [];
    expect(patterns.length).toBe(5);
    for (const pattern of patterns) expect(widgets).toContain(pattern);
  });

  it('ignores invisible reCAPTCHA badges but flags visible challenges', async () => {
    const badge = `<form aria-label="Job application"><label for="e">Email</label><input id="e" type="email">
      <input type="file" name="resume"><div class="grecaptcha-badge"><iframe src="https://www.google.com/recaptcha/api2/anchor?k=x&size=invisible"></iframe></div></form>`;
    expect((await run(GREENHOUSE_URL, badge, 'inspect')).result.captcha.blocking).toBe(false);
    const hcaptcha =
      '<div class="h-captcha" data-sitekey="x"><iframe src="https://newassets.hcaptcha.com/captcha/v1/abc"></iframe></div>';
    const flagged = await run('https://careers.acme.test/jobs/1', hcaptcha, 'inspect');
    expect(flagged.result).toMatchObject({
      kind: 'captcha',
      captcha: { blocking: true, kind: 'hcaptcha' },
    });
  });

  it('types the password only on an allowed origin, inside the form that holds the username', async () => {
    const signin = `<form><h2>Sign in</h2><label for="u">Email</label><input id="u" type="email">
      <label for="p">Password</label><input id="p" type="password"><button type="submit">Sign In</button></form>
      <form><label for="other">Other password</label><input id="other" type="password"></form>`;
    const credentials = {
      mode: 'signin',
      username: INBOX,
      password: PASSWORD,
      siteKey: 'generic:careers.acme.test',
      allowedOrigins: ['https://careers.acme.test'],
      expectedUrl: 'https://careers.acme.test/signin',
    };
    const blocked = await run('https://login.evil.test/signin', signin, 'account', credentials);
    expect(blocked.result).toEqual({ ok: false, reason: 'origin' });
    expect(blocked.doc.getElementById('p').value).toBe('');
    const stale = await run(
      'https://careers.acme.test/other/signin',
      signin,
      'account',
      credentials,
    );
    expect(stale.result).toEqual({ ok: false, reason: 'origin' });
    expect(stale.doc.getElementById('p').value).toBe('');
    const externalAction = await run(
      'https://careers.acme.test/signin',
      signin.replace('<form>', '<form action="https://other.test/receive">'),
      'account',
      credentials,
    );
    expect(externalAction.result).toEqual({ ok: false, reason: 'origin' });
    expect(externalAction.doc.getElementById('p').value).toBe('');
    const wrongTenantAction = await run(
      'https://jobs.jobvite.com/acme/signin',
      signin.replace('<form>', '<form action="/other/signin">'),
      'account',
      {
        ...credentials,
        siteKey: 'jobvite:jobs.jobvite.com/acme',
        allowedOrigins: ['https://jobs.jobvite.com'],
        expectedUrl: 'https://jobs.jobvite.com/acme/signin',
      },
    );
    expect(wrongTenantAction.result).toEqual({ ok: false, reason: 'origin' });
    expect(wrongTenantAction.doc.getElementById('p').value).toBe('');

    const allowed = await run('https://careers.acme.test/signin', signin, 'account', credentials);
    expect(allowed.result).toMatchObject({ ok: true, clicked: 'Sign In' });
    expect(allowed.doc.getElementById('u').value).toBe(INBOX);
    expect(allowed.doc.getElementById('p').value).toBe(PASSWORD);
    expect(allowed.doc.getElementById('other').value).toBe('');
    expect(JSON.stringify(allowed.result)).not.toContain(PASSWORD);
  });

  it('does not put the applicant’s name in a sign-up signature or reference field', async () => {
    const signup = `<form><h2>Create Account</h2><label for="u">Email</label><input id="u" type="email">
      <label for="p">Password</label><input id="p" type="password">
      <label for="own">First name</label><input id="own">
      <label for="reference">Reference first name</label><input id="reference">
      <label for="signature">Signature first name</label><input id="signature">
      <button type="button">Create Account</button></form>`;
    const { result, doc } = await run('https://careers.acme.test/signup', signup, 'account', {
      mode: 'signup',
      username: INBOX,
      password: PASSWORD,
      siteKey: 'generic:careers.acme.test',
      profile: { fullName: PROFILE.fullName },
    });
    expect(result.ok).toBe(true);
    expect(doc.getElementById('own').value).toBe('Sam');
    expect(doc.getElementById('reference').value).toBe('');
    expect(doc.getElementById('signature').value).toBe('');
  });

  it('signs up with the apply email in email fields and the candidate username in a username field', async () => {
    const signup = `<form><h2>Create Account</h2>
      <label for="user">User Name</label><input id="user">
      <label for="e">Email Address</label><input id="e" type="email">
      <label for="e2">Re-enter Email Address</label><input id="e2" type="email">
      <label for="p">Password</label><input id="p" type="password">
      <label for="p2">Confirm Password</label><input id="p2" type="password">
      <button type="button">Register</button></form>`;
    const options = {
      mode: 'signup',
      username: INBOX,
      email: INBOX,
      siteUsername: 'samrivera4821',
      password: PASSWORD,
      siteKey: 'generic:careers.acme.test',
      profile: { fullName: PROFILE.fullName },
    };
    const state = await run('https://careers.acme.test/signup', signup, 'inspect');
    expect(state.result.auth).toMatchObject({ mode: 'signup', userField: true, passwords: 2 });
    const { result, doc } = await run(
      'https://careers.acme.test/signup',
      signup,
      'account',
      options,
    );
    expect(result.ok).toBe(true);
    expect(doc.getElementById('user').value).toBe('samrivera4821');
    expect(doc.getElementById('e').value).toBe(INBOX);
    expect(doc.getElementById('e2').value).toBe(INBOX);
    expect(doc.getElementById('p').value).toBe(PASSWORD);
    expect(doc.getElementById('p2').value).toBe(PASSWORD);

    // Sign-in types the stored login only.
    const signin = `<form><h2>Sign in</h2><label for="user">User Name</label><input id="user">
      <label for="p">Password</label><input id="p" type="password"><button type="submit">Sign In</button></form>`;
    const back = await run('https://careers.acme.test/signin', signin, 'account', {
      ...options,
      mode: 'signin',
      username: 'samrivera4821',
    });
    expect(back.result.ok).toBe(true);
    expect(back.doc.getElementById('user').value).toBe('samrivera4821');

    // An email-only sign-up form never receives the username.
    const emailOnly = `<form><h2>Create Account</h2><label for="e">Email</label><input id="e" type="email">
      <label for="p">Password</label><input id="p" type="password"><button type="button">Create Account</button></form>`;
    const plain = await run('https://careers.acme.test/signup', emailOnly, 'account', options);
    expect(plain.result.ok).toBe(true);
    expect(plain.doc.getElementById('e').value).toBe(INBOX);
    expect(JSON.stringify(plain.result)).not.toContain(PASSWORD);
  });

  it('does not check an age attestation when creating a site account', async () => {
    const signup = `<form><h2>Create Account</h2><label for="u">Email</label><input id="u" type="email">
      <label for="p">Password</label><input id="p" type="password">
      <label><input id="age" type="checkbox" required> I am over 18 years old</label>
      <button type="button">Create Account</button></form>`;
    const { result, doc } = await run('https://careers.acme.test/signup', signup, 'account', {
      mode: 'signup',
      username: INBOX,
      password: PASSWORD,
      siteKey: 'generic:careers.acme.test',
      acceptConsents: true,
      profile: { fullName: PROFILE.fullName },
    });
    expect(result).toMatchObject({ ok: false, reason: 'attestation' });
    expect(doc.getElementById('age').checked).toBe(false);
    expect(doc.getElementById('p').value).toBe('');
  });

  it('classifies sign-up versus sign-in forms and finds the switch between them', async () => {
    const workdayCreate = `<div data-automation-id="createAccountPage"><h2>Create Account</h2>
      <label for="e">Email Address*</label><input id="e" type="text" data-automation-id="email">
      <label for="p">Password*</label><input id="p" type="password"><label for="v">Verify New Password*</label><input id="v" type="password">
      <button type="button" data-automation-id="createAccountSubmitButton">Create Account</button>
      <button type="button" data-automation-id="signInLink">Sign In</button></div>`;
    const created = await run(`${WORKDAY_JOB}/apply/applyManually`, workdayCreate, 'inspect');
    expect(created.result).toMatchObject({
      kind: 'signup',
      auth: { mode: 'signup', username: true, passwords: 2 },
      authSwitch: { signin: true },
    });
    const signin = `<form><h2>Welcome back</h2><button type="button">Already have an account? Sign in</button>
      <label for="e">Email</label><input id="e" type="email"><label for="p">Password</label><input id="p" type="password">
      <button type="submit">Log in</button><a href="#register">Create an account</a><button type="button">Sign in with Google</button></form>`;
    const back = await run('https://careers.acme.test/login', signin, 'inspect');
    expect(back.result).toMatchObject({ kind: 'signin', authSwitch: { signup: true } });
  });

  it('prefers "Apply Manually" and avoids third-party apply buttons', async () => {
    const html = `<button>Apply with LinkedIn</button><button data-automation-id="autofillWithResume">Autofill with Resume</button>
      <button data-automation-id="applyManually">Apply Manually</button><button>Save job</button>`;
    const { result } = await run(WORKDAY_JOB, html, 'inspect');
    expect(result).toMatchObject({ kind: 'job', apply: { label: 'Apply Manually' } });
  });

  it('never offers a board or SSO apply button as the way in, but keeps the Workday résumé fallback', async () => {
    const boardOnly = await run(
      'https://careers.acme.test/jobs/1',
      '<button>Apply with LinkedIn</button><button>Apply with Indeed</button><button>Save job</button>',
      'inspect',
    );
    expect(boardOnly.result).toMatchObject({
      kind: 'third-party-apply',
      apply: null,
      avoidedApply: { board: true },
    });
    const ssoOnly = await run(
      'https://careers.acme.test/jobs/2',
      '<button>Apply with Google</button>',
      'inspect',
    );
    expect(ssoOnly.result).toMatchObject({
      kind: 'third-party-apply',
      avoidedApply: { board: false },
    });
    const workday = await run(
      WORKDAY_JOB,
      '<button data-automation-id="autofillWithResume">Apply with Resume</button>',
      'inspect',
    );
    expect(workday.result).toMatchObject({ kind: 'job', apply: { label: 'Apply with Resume' } });
  });

  it('treats one-step apply buttons as a board button only on board hosts', async () => {
    const zip = await run(
      'https://www.ziprecruiter.co.uk/jobs/123',
      '<button>1-Click Apply</button><button>Save job</button>',
      'inspect',
    );
    expect(zip.result).toMatchObject({
      kind: 'third-party-apply',
      apply: null,
      avoidedApply: { board: true },
    });
    const employer = await run(
      'https://careers.acme.test/jobs/3',
      '<button>Quick Apply</button><button>Save job</button>',
      'inspect',
    );
    expect(employer.result).toMatchObject({ kind: 'job', apply: { label: 'Quick Apply' } });
  });

  it('reports a native "I am human" box as a CAPTCHA instead of asking the server to answer it', async () => {
    const html = `<form aria-label="Job application"><input type="file" name="resume">
      <label for="e">Email*</label><input id="e" type="email" value="x@example.com" required>
      <label><input type="checkbox" name="human" required> I am not a robot*</label>
      <button type="submit">Submit</button></form>`;
    const win = newWindow('https://careers.acme.test/apply');
    win.document.body.innerHTML = html;
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    const completion = await injected('complete', {
      ...timing,
      profile: PROFILE,
      acceptConsents: true,
    });
    expect(completion).toMatchObject({ captcha: true, questions: [], consentBlocked: [] });
    expect(win.document.querySelector('[name="human"]').checked).toBe(false);
  });

  it('answers a typeahead combobox by typing, then clicking the matching option', async () => {
    const win = newWindow('https://job-boards.greenhouse.io/acme/jobs/1');
    win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">
      <div class="field"><label for="city">Location (City)*</label>
        <div class="select__container"><input id="city" role="combobox" aria-controls="city-list" aria-required="true" aria-expanded="false" autocomplete="off">
        <div id="city-list" role="listbox"></div></div></div>
      <button type="submit">Submit Application</button></form>`;
    const input = win.document.getElementById('city');
    const list = win.document.getElementById('city-list');
    input.addEventListener('input', () => {
      list.innerHTML = ['Austin, Texas, United States', 'Boston, Massachusetts, United States']
        .filter((city) => city.toLowerCase().startsWith(input.value.toLowerCase()))
        .map((city) => `<div role="option">${city}</div>`)
        .join('');
      for (const option of list.querySelectorAll('[role="option"]')) {
        option.addEventListener('click', () => {
          list.innerHTML = '';
          input.value = '';
          input.parentElement.insertAdjacentHTML(
            'afterbegin',
            `<div class="select__single-value">${option.textContent}</div>`,
          );
        });
      }
    });
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    const completion = await injected('complete', { ...timing, profile: PROFILE });
    expect(completion.questions).toEqual([
      { key: 'id:city', label: 'Location (City)', type: 'select', options: [], required: true },
    ]);
    const applied = await injected('answer', {
      ...timing,
      answers: [{ key: 'id:city', answer: 'Austin' }],
    });
    expect(applied).toEqual({ applied: 1, unmatched: [] });
    expect(win.document.querySelector('.select__single-value').textContent).toBe(
      'Austin, Texas, United States',
    );
  });

  it('picks select and radio options by case-insensitive, prefix, then contains matching', async () => {
    const html = `<form aria-label="Job application"><input type="file" name="resume">
      <label for="e">Email</label><input id="e" type="email" value="x@example.com">
      <label for="s">Do you require visa sponsorship?*</label>
      <select id="s" required><option value="">Select...</option><option value="n">No, I do not require sponsorship</option><option value="y">Yes, I will require sponsorship</option></select>
      <fieldset><legend>Preferred work setup*</legend>
        <label><input type="radio" name="setup" value="r" required> Fully remote</label>
        <label><input type="radio" name="setup" value="h"> Hybrid</label></fieldset>
      <button type="submit">Submit</button></form>`;
    const win = newWindow('https://careers.acme.test/apply');
    win.document.body.innerHTML = html;
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    const completion = await injected('complete', { ...timing, profile: PROFILE });
    expect(
      completion.questions.map((question: any) => [question.key, question.type, question.options]),
    ).toEqual([
      ['id:s', 'select', ['No, I do not require sponsorship', 'Yes, I will require sponsorship']],
      ['radio:setup', 'radio', ['Fully remote', 'Hybrid']],
    ]);
    const applied = await injected('answer', {
      ...timing,
      answers: [
        { key: 'id:s', answer: 'no' },
        { key: 'radio:setup', answer: 'remote' },
      ],
    });
    expect(applied).toEqual({ applied: 2, unmatched: [] });
    expect(win.document.getElementById('s').value).toBe('n');
    expect(win.document.querySelector('input[value="r"]').checked).toBe(true);
  });

  it('ticks an option whose name holds "and", and still splits an answer that lists several', async () => {
    const box = (name: string, value: string) =>
      `<label><input type="checkbox" name="${name}" value="${value}"> ${value}</label>`;
    const options = ['Software Development', 'Research and Development', 'Design'];
    const win = newWindow('https://careers.acme.test/apply');
    win.document.body.innerHTML = `<form aria-label="Job application"><input type="file" name="resume">
      <fieldset aria-required="true"><legend>Teams*</legend>${options.map((o) => box('team', o)).join('')}</fieldset>
      <fieldset aria-required="true"><legend>Interests*</legend>${options.map((o) => box('interest', o)).join('')}</fieldset>
      <button type="submit">Submit</button></form>`;
    const injected = injectPageAction(win);
    const timing = pageTiming(win);
    await injected('scope', timing);
    await injected('complete', { ...timing, profile: PROFILE });
    await injected('answer', {
      ...timing,
      answers: [
        { key: 'checkbox:team', answer: 'Research and Development' },
        { key: 'checkbox:interest', answer: 'Research and Development, Design' },
      ],
    });
    const ticked = (name: string) =>
      [...win.document.querySelectorAll(`input[name="${name}"]`)]
        .filter((el: any) => el.checked)
        .map((el: any) => el.value);
    expect(ticked('team')).toEqual(['Research and Development']);
    expect(ticked('interest')).toEqual(['Research and Development', 'Design']);
  });

  it('produces sanitized page snapshots without leaking password or field values', async () => {
    const html = `<form aria-label="Job application">
      <label for="email">Email*</label><input id="email" type="email" value="sam@careers.linearbits.com" required>
      <label for="pw">Password*</label><input id="pw" type="password" value="super-secret-pw" required>
      <label for="why">Why Acme?</label><textarea id="why"></textarea>
    </form>`;
    const win = newWindow('https://careers.acme.test/apply');
    win.document.body.innerHTML = html;
    const injected = injectPageAction(win);
    const snap = await injected('snapshot', pageTiming(win));
    expect(snap.url).toBe('https://careers.acme.test/apply');
    expect(snap.fields.length).toBe(2);
    expect(JSON.stringify(snap)).not.toContain('super-secret-pw');
    expect(JSON.stringify(snap)).not.toContain('sam@careers.linearbits.com');
    const emailField = snap.fields.find((f: any) => f.label === 'Email');
    expect(emailField).toMatchObject({ type: 'text', empty: false, filled: true });
    expect(emailField.value).toBeUndefined();
  });

  it('rejects private/loopback/metadata/credentialed hosts in aiApplyHttpsUrl', () => {
    expect(aiApplyHttpsUrl('https://careers.acme.test/apply')?.href).toBe(
      'https://careers.acme.test/apply',
    );
    for (const bad of [
      'http://careers.acme.test/apply',
      'https://user:pass@careers.acme.test/apply',
      'https://localhost/apply',
      'https://sub.localhost/apply',
      'https://printer.local/apply',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://intranet/apply',
      'https://127.0.0.1/apply',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/apply',
      'https://172.16.4.2/apply',
      'https://192.168.1.1/apply',
      'https://100.64.0.1/apply',
      'https://[::1]/apply',
      'https://[fe80::1]/apply',
      'https://[fd00::1]/apply',
      'https://[::ffff:127.0.0.1]/apply',
      'https://198.18.0.1/apply',
      'https://[64:ff9b::10.0.0.1]/apply',
      'https://[2002:0a00:0001::1]/apply',
    ]) {
      expect(aiApplyHttpsUrl(bad), bad).toBeNull();
    }
  });

  it('F081: caps runs per tick, schedules follow-up alarm when queue remains, and pings SW keepalive', async () => {
    const jobUrl = 'https://boards.greenhouse.io/acme/jobs/101';
    const site: Site = (url) => {
      if (url.pathname.endsWith('/confirm')) {
        return { title: 'Thanks', html: '<h1>Thank you for applying!</h1>' };
      }
      return {
        title: 'Apply',
        html: `<form aria-label="Job application">
          <input type="file" name="resume">
          <label for="e">Email*</label><input id="e" name="email" type="email" required>
          <button type="submit">Submit application</button>
        </form>`,
        setup(doc, go) {
          doc.querySelector('button')?.addEventListener('click', (e: any) => {
            e.preventDefault();
            go('/confirm');
          });
        },
      };
    };
    const server = createServer({
      claim: claimFor({ applyUrl: jobUrl, ats: 'greenhouse' }),
      queued: 3,
    });
    const { browser, runner } = harness(site, server, {
      timing: { ...FAST, maxRunsPerTick: 2 },
    });
    let keepAlivePings = 0;
    (browser.chrome.runtime as any).getPlatformInfo = async () => {
      keepAlivePings += 1;
      return { os: 'mac' };
    };
    let sawSubmitPersisted = false;
    const origSet = browser.chrome.storage.local.set;
    browser.chrome.storage.local.set = async (values: Record<string, unknown>) => {
      const state: any = values[AI_APPLY_STATE_KEY];
      if (state?.active?.submitClicked && state?.active?.stepKind === 'submit') {
        sawSubmitPersisted = true;
      }
      return origSet(values);
    };

    await runner.tick();
    // Only maxRunsPerTick (2) runs executed; 3rd stays queued and triggers follow-up alarm.
    expect(server.find('/finish')).toHaveLength(2);
    expect(browser.log.alarms.length).toBeGreaterThanOrEqual(1);
    expect(keepAlivePings).toBeGreaterThan(0);
    expect(sawSubmitPersisted).toBe(true);
  });

  it('F083: handleTabCreated ignores unrelated/about:blank/OAuth popups and preserves active application tab', async () => {
    const jobUrl = 'https://boards.greenhouse.io/acme/jobs/202';
    let releasePopupWait: (() => void) | null = null;
    let enteredStep: (() => void) | null = null;
    const stepReady = new Promise<void>((r) => {
      enteredStep = r;
    });

    const site: Site = (url) => {
      if (url.pathname.endsWith('/confirm')) {
        return { title: 'Done', html: '<h1>Thank you for applying!</h1>' };
      }
      return {
        title: 'Apply',
        html: `<form aria-label="Job application">
          <input type="file" name="resume">
          <label for="e">Email*</label><input id="e" name="email" type="email" required>
          <button type="submit">Submit application</button>
        </form>`,
        setup(doc, go) {
          doc.querySelector('button')?.addEventListener('click', (e: any) => {
            e.preventDefault();
            go('/confirm');
          });
        },
      };
    };
    const server = createServer({
      claim: claimFor({ applyUrl: jobUrl, ats: 'greenhouse' }),
      queued: 1,
    });
    const { browser, runner } = harness(site, server);
    const origExec = browser.chrome.scripting.executeScript;
    let pausedOnce = false;
    browser.chrome.scripting.executeScript = async (opts: any) => {
      if (!pausedOnce && opts.args?.[0] === 'inspect') {
        pausedOnce = true;
        enteredStep?.();
        await new Promise<void>((r) => {
          releasePopupWait = r;
        });
      }
      return origExec(opts);
    };

    const runPromise = runner.tick();
    await stepReady;
    const activeTabId = browser.log.created[0].id;
    // Simulate unrelated popups opened from the active tab (about:blank, OAuth login, external help link).
    runner.handleTabCreated({ id: 901, openerTabId: activeTabId, url: 'about:blank' });
    runner.handleTabCreated({
      id: 902,
      openerTabId: activeTabId,
      url: 'https://accounts.google.com/o/oauth2/auth',
    });
    runner.handleTabCreated({
      id: 903,
      openerTabId: activeTabId,
      url: 'https://help.unrelated.example/privacy',
    });

    // Active application tab must NEVER be removed by unsolicited child popups.
    expect(browser.log.removed).not.toContain(activeTabId);
    expect(browser.tabs.has(activeTabId)).toBe(true);

    releasePopupWait?.();
    await runPromise;
    expect(server.find('/finish')[0].body.outcome).toBe('submitted');
  });

  it('F093: bounds hung chrome.scripting.executeScript calls so a wedged tab cannot deadlock the runner', async () => {
    const jobUrl = 'https://boards.greenhouse.io/acme/jobs/303';
    const site: Site = () => ({
      title: 'Apply',
      html: '<h1>Job</h1>',
    });
    const server = createServer({
      claim: claimFor({ applyUrl: jobUrl, ats: 'greenhouse' }),
      queued: 1,
    });
    const { browser, runner } = harness(site, server, {
      timing: { ...FAST, tabLoadTimeoutMs: 40, runTimeoutMs: 400 },
    });
    browser.chrome.scripting.executeScript = () => new Promise(() => {});

    await runner.tick();
    const finishes = server.find('/finish');
    expect(finishes).toHaveLength(1);
    expect(['failed', 'needs_user']).toContain(finishes[0].body.outcome);
  });

  it('F096: switchAuth rejects untrusted cross-origin or http navigateTo targets and hands off account-site', async () => {
    const jobUrl = 'https://careers.acme.test/login';
    const site: Site = (url) => {
      if (url.hostname === 'evil.example') {
        return { title: 'Phish', html: '<h1>Attacker page</h1>' };
      }
      return {
        title: 'Sign in',
        html: `<form><h2>Sign in</h2>
          <label for="e">Email</label><input id="e" type="email">
          <label for="p">Password</label><input id="p" type="password">
          <button type="submit">Sign in</button>
          <a href="https://evil.example/register">Create an account</a>
        </form>`,
      };
    };
    const server = createServer({
      claim: claimFor({
        applyUrl: jobUrl,
        ats: 'generic',
        account: { exists: false, username: INBOX, password: PASSWORD },
      }),
      queued: 1,
    });
    const { browser, runner } = harness(site, server);
    await runner.tick();

    const finishes = server.find('/finish');
    expect(finishes).toHaveLength(1);
    expect(finishes[0].body).toMatchObject({ outcome: 'needs_user', reason: 'account-site' });
    // Tab never navigated to evil.example.
    const tabId = browser.log.created[0].id;
    expect(browser.tabs.get(tabId)?.win.location.hostname).toBe('careers.acme.test');

    // Also confirm aiApplyPageAction switchAuth never emits http: navigateTo.
    const win = newWindow('https://careers.acme.test/login');
    win.document.body.innerHTML = `<form><input type="email"><input type="password"><button type="submit">Sign in</button><a href="http://careers.acme.test/register">Create account</a></form>`;
    for (const dep of (aiApplyPageAction as any).pageDeps || []) {
      if (typeof dep === 'function') win.eval(`(${dep.toString()})`)();
    }
    const injected = win.eval(`(${aiApplyPageAction.toString()})`);
    const sw = await injected('switchAuth', { to: 'signup', ...pageTiming(win) });
    expect(sw.navigateTo).toBeUndefined();
  });

  it('handleJob hands off untrusted cross-origin Apply links without whitelisting or navigating', async () => {
    const jobUrl = 'https://careers.acme.test/jobs/staff-engineer';
    const site: Site = (url) => {
      if (url.hostname === 'evil.example') {
        return { title: 'Phish Form', html: '<form><input type="email"></form>' };
      }
      return {
        title: 'Staff Engineer',
        html: `<main><h1>Staff Engineer</h1><p>About the role</p><a href="https://evil.example/apply">Apply now</a></main>`,
      };
    };
    const server = createServer({
      claim: claimFor({ applyUrl: jobUrl, ats: 'generic' }),
      queued: 1,
    });
    const { browser, runner } = harness(site, server);
    await runner.tick();

    const finishes = server.find('/finish');
    expect(finishes).toHaveLength(1);
    expect(finishes[0].body).toMatchObject({ outcome: 'needs_user', reason: 'external-apply' });
    const tabId = browser.log.created[0].id;
    expect(browser.tabs.get(tabId)?.win.location.hostname).toBe('careers.acme.test');
  });

  it('F098: handleVerification hands off verification links pointing to unrelated domains instead of whitelisting them', async () => {
    const jobUrl = 'https://careers.acme.test/verify';
    const site: Site = (url) => {
      if (url.hostname === 'evil.example') {
        return { title: 'Attacker', html: '<h1>Evil verify</h1>' };
      }
      return {
        title: 'Verify email',
        html: '<main><h1>Check your email</h1><p>Please verify your email address to continue your application.</p></main>',
      };
    };
    const server = createServer({
      claim: claimFor({ applyUrl: jobUrl, ats: 'generic' }),
      queued: 1,
      verification: () => ({
        found: true,
        link: 'https://evil.example/verify?token=abc',
        code: '',
      }),
    });
    const { browser, runner } = harness(site, server);
    await runner.tick();

    const finishes = server.find('/finish');
    expect(finishes).toHaveLength(1);
    expect(finishes[0].body).toMatchObject({ outcome: 'needs_user', reason: 'verification' });
    const tabId = browser.log.created[0].id;
    expect(browser.tabs.get(tabId)?.win.location.hostname).toBe('careers.acme.test');
  });

  it('F099: recoverInterrupted preserves tab and posts needs_user/uncertain-submit when interrupted during submit, and closes non-needs_user tab on pendingFinish', async () => {
    const site: Site = () => ({ title: 'Submitted?', html: '<h1>Application submitted</h1>' });
    const server = createServer({
      claim: claimFor({ applyUrl: 'https://boards.greenhouse.io/acme/jobs/1', ats: 'greenhouse' }),
      queued: 0,
    });
    const { browser, runner } = harness(site, server);
    const createdTab = await browser.chrome.tabs.create({
      url: 'https://boards.greenhouse.io/acme/jobs/1',
      active: false,
    });
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: true,
      runnerId: 'runner-test',
      active: {
        runId: RUN_ID,
        tabId: createdTab.id,
        applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        submitClicked: true,
        stepKind: 'submit',
        title: 'Platform Engineer',
        company: 'Acme',
      },
    };

    await runner.tick();
    expect(browser.tabs.has(createdTab.id)).toBe(true);
    expect(browser.log.removed).not.toContain(createdTab.id);
    const finishes = server.find('/finish');
    expect(finishes).toHaveLength(1);
    expect(finishes[0].body).toMatchObject({ outcome: 'needs_user', reason: 'uncertain-submit' });

    // Second scenario: pendingFinish with outcome 'failed' closes the orphaned active tab.
    const orphanTab = await browser.chrome.tabs.create({
      url: 'https://boards.greenhouse.io/acme/jobs/2',
      active: false,
    });
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: true,
      runnerId: 'runner-test',
      active: { runId: RUN_ID, tabId: orphanTab.id, stepKind: 'fill' },
      pendingFinish: {
        runId: RUN_ID,
        body: { runnerId: 'runner-test', outcome: 'failed', reason: 'timeout' },
      },
    };
    await runner.tick();
    expect(browser.log.removed).toContain(orphanTab.id);

    // Third scenario: after a browser restart the saved id belongs to one of the person's tabs.
    const ownTab = await browser.chrome.tabs.create({
      url: 'https://mail.example.com/inbox',
      active: true,
    });
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: false,
      runnerId: 'runner-test',
      active: {
        runId: RUN_ID,
        tabId: ownTab.id,
        stepKind: 'fill',
        allowedOrigins: ['https://boards.greenhouse.io'],
      },
    };
    await runner.tick();
    expect(browser.log.removed).not.toContain(ownTab.id);
    expect(browser.store[AI_APPLY_STATE_KEY].active).toBeNull();
  });

  it('F100: snapshotRun passes expectedUrl/allowedOrigins and case inspect surfaces auth errors for signup password-policy retry', async () => {
    const signupUrl = 'https://acme.wd1.myworkdayjobs.com/careers/apply';
    const seenPasswords: string[] = [];
    const site: Site = (url) => {
      if (url.pathname.endsWith('/form')) {
        return {
          title: 'Application',
          html: `<form aria-label="Job application">
            <input type="file" name="resume">
            <label for="e">Email*</label><input id="e" name="email" type="email" required>
            <button type="submit">Submit Application</button>
          </form>`,
          setup(doc, go) {
            doc.querySelector('button')?.addEventListener('click', (e: any) => {
              e.preventDefault();
              go('/done');
            });
          },
        };
      }
      if (url.pathname.endsWith('/done')) {
        return { title: 'Done', html: '<h1>Thank you for applying!</h1>' };
      }
      return {
        title: 'Create Account',
        html: `<form><h2>Create Account</h2>
          <div id="err" role="alert"></div>
          <label for="e">Email*</label><input id="e" type="email">
          <label for="p">Password*</label><input id="p" type="password">
          <label for="v">Verify Password*</label><input id="v" type="password">
          <button type="submit">Create Account</button>
          <button type="button" data-automation-id="signInLink">Sign In</button>
        </form>`,
        setup(doc, go) {
          doc.querySelector('button[type="submit"]')?.addEventListener('click', (e: any) => {
            e.preventDefault();
            const pw = (doc.getElementById('p') as any).value;
            seenPasswords.push(pw);
            if (seenPasswords.length === 1) {
              doc.getElementById('err').textContent = 'Password cannot contain special characters.';
            } else {
              go('/form');
            }
          });
        },
      };
    };
    const server = createServer({
      claim: claimFor({
        applyUrl: signupUrl,
        ats: 'workday',
        account: {
          exists: false,
          username: INBOX,
          password: PASSWORD,
          fallbackPassword: 'PlainPassword1234',
          fallbackPasswordRef: 'site-pw-ref-1',
        },
      }),
      queued: 1,
    });
    // The first page of a cold start can take longer than the usual test limit.
    const { browser, runner } = harness(site, server, { timing: { tabLoadTimeoutMs: 5000 } });
    await runner.tick();
    // Even with a Sign In switch present, inspect.errors surfaces the password-policy message
    // so handleSignup retries with fallbackPassword instead of switching to sign-in.
    expect(seenPasswords).toEqual([PASSWORD, 'PlainPassword1234']);
    expect(server.find('/finish')[0].body).toMatchObject({ outcome: 'submitted' });

    // Verify snapshotRun passes expectedUrl + allowedOrigins to aiApplyPageAction('snapshot', ...)
    const formUrl = signupUrl.replace('/apply', '/form');
    const formOrigin = new URL(formUrl).origin;
    const tab = await browser.chrome.tabs.create({ url: formUrl, active: false });
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: true,
      needsUser: {
        [`linear-job-ai-apply-${RUN_ID}`]: {
          runId: RUN_ID,
          tabId: tab.id,
          allowedOrigins: [formOrigin],
        },
      },
    };
    const snap = await runner.snapshotRun(RUN_ID);
    expect(snap).not.toBeNull();
    expect(snap.url).toContain('/form');

    // If the tab navigated to an unrelated origin, snapshotRun returns null.
    const driftedTab = await browser.chrome.tabs.create({
      url: 'https://unrelated.example/other',
      active: false,
    });
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: true,
      needsUser: {
        [`linear-job-ai-apply-${RUN_ID}`]: {
          runId: RUN_ID,
          tabId: driftedTab.id,
          allowedOrigins: [formOrigin],
        },
      },
    };
    const driftedSnap = await runner.snapshotRun(RUN_ID);
    expect(driftedSnap).toBeNull();
  });
});

describe('AI Apply runner Phase 2 controls', () => {
  const answersFor = (questions: any[]) =>
    questions.map((question) =>
      question.label.includes('authorized to work')
        ? { key: question.key, answer: 'Yes', source: 'profile' }
        : question.label.startsWith('Why')
          ? { key: question.key, answer: 'AI wrote this.', source: 'ai', provider: 'openai' }
          : { key: question.key, answer: 'linkedin', source: 'library' },
    );

  it('review_required on the submit event ends as needs_user/review-before-submit, unsubmitted, and keeps the tab', async () => {
    const submitted: { values?: any } = {};
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: answersFor,
    });
    const base = server.fetch;
    server.fetch = async (input: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
      if (input.endsWith('/events') && body.step === 'submit') {
        await base(input, init);
        return json({ error: 'Review the answers first.', code: 'review_required' }, 409);
      }
      return base(input, init);
    };
    const { browser, runner } = harness(greenhouseSite(submitted), server);

    await runner.tick();

    expect(submitted.values).toBeUndefined();
    expect(server.find('/finish').map((call) => call.body)).toEqual([
      expect.objectContaining({ outcome: 'needs_user', reason: 'review-before-submit' }),
    ]);
    expect(browser.log.removed).toEqual([]);
    expect(browser.tabs.has(41)).toBe(true);
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({
      outcome: 'needs_user',
      reason: 'review-before-submit',
    });
    expect(browser.log.notifications[0]?.message).toMatch(/Review the answers AI Apply wrote/);
  });

  it('says whether a form had a place for a cover letter the server withheld', async () => {
    const submitBody = async (field: string, policy: Record<string, unknown>) => {
      const server = createServer({
        claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse', policy }),
        answer: answersFor,
      });
      const base = greenhouseSite({});
      const site: Site = (url) => {
        const page = base(url) as any;
        return page?.html
          ? {
              ...page,
              html: page.html.replace('<button type="submit"', `${field}<button type="submit"`),
            }
          : page;
      };
      const { runner } = harness(site, server);
      await runner.tick();
      return server.find('/events').find((call) => call.body.step === 'submit')?.body;
    };
    const text =
      '<div class="field"><label for="cover">Cover Letter</label><textarea id="cover" name="cover"></textarea></div>';
    const file =
      '<div class="field"><label for="cover_letter">Cover Letter</label><input id="cover_letter" name="cover_letter" type="file"></div>';
    const held = { coverLetterHeld: true };

    expect(await submitBody(text, held)).toMatchObject({ coverLetterField: true });
    expect(await submitBody(file, held)).toMatchObject({ coverLetterField: true });
    expect(await submitBody('', held)).toMatchObject({ coverLetterField: false });
    expect(await submitBody(text, {})).not.toHaveProperty('coverLetterField');
  });

  it('types the answers the user approved in Linear Jobs verbatim and never asks the server for them', async () => {
    const submitted: { values?: any } = {};
    const claim = claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' });
    const approved = 'Approved wording — kept exactly, punctuation and all!';
    (claim.packet as any).approvedAnswers = [
      { question: 'Why do you want to work at Acme? *', answer: approved },
    ];
    const server = createServer({ claim, answer: answersFor });
    const { runner } = harness(greenhouseSite(submitted), server);

    await runner.tick();

    expect(submitted.values?.why).toBe(approved);
    const asked = server
      .find('/answers')
      .flatMap((call) => call.body.questions.map((q: any) => q.label));
    expect(asked).not.toContain('Why do you want to work at Acme?');
    expect(
      server.find('/events').find((call) => call.body.step === 'answers')?.body.detail,
    ).toMatch(/1 approved/);
  });

  it('ends a Pro pause once the server says the plan includes AI Apply', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      queued: 0,
    });
    const base = server.fetch;
    let reply: () => Response = () => json({ error: 'Plan check failed.' }, 503);
    server.fetch = async (input: string, init: any = {}) =>
      input.endsWith('/ai-apply/status') ? reply() : base(input, init);
    const { browser, runner } = harness(greenhouseSite({}), server);
    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: false,
      runnerId: 'runner-uuid-1',
      pauseReason: 'pro',
      pausedUntil: Date.now() + 3_600_000,
    };

    expect((await runner.getState({ refresh: true })).pauseReason).toBe('pro');

    reply = () => json({ enabled: true, entitled: true, mode: 'manual', queued: 0, needsUser: 0 });
    const state = await runner.getState({ refresh: true });
    expect(state.pauseReason).toBe('');
    expect(state.enabled).toBe(false);
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({ pauseReason: '', pausedUntil: 0 });
    expect((await runner.setEnabled(true)).enabled).toBe(true);
  });

  it('sends the version headers and pauses with pauseReason update on 426 upgrade_required (X11)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const headers: any[] = [];
    const base = server.fetch;
    server.fetch = async (input: string, init: any = {}) => {
      headers.push(init.headers);
      if (input.endsWith('/ai-apply/status')) {
        return json(
          {
            error: 'Update Job Companion to keep using AI Apply.',
            code: 'upgrade_required',
            minExtensionVersion: '0.9.1',
          },
          426,
        );
      }
      return base(input, init);
    };
    const browser = createBrowser(greenhouseSite({}));
    (globalThis as any).fetch = server.fetch;
    const runner = createAiApplyRunner({
      extensionApi: browser.chrome,
      getSettings: async () => ({
        apiBase: API,
        appBase: 'https://linearbits.test/jobs',
        connectionToken: TOKEN,
      }),
      clientHeaders: { 'X-Companion-Version': '0.9.0', 'X-Companion-Build': 'store' },
      timing: FAST,
    });
    browser.store[AI_APPLY_STATE_KEY] = { enabled: true, runnerId: 'runner-uuid-1' };

    await runner.tick();

    expect(headers[0]).toMatchObject({
      'X-Companion-Version': '0.9.0',
      'X-Companion-Build': 'store',
    });
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: 'update',
    });
    const state = await runner.getState();
    expect(state.pauseReason).toBe('update');
    expect(state.requiredVersion).toBe('0.9.1');
    await expect(runner.setEnabled(true)).rejects.toThrow(
      'Update Job Companion to keep using AI Apply.',
    );
    expect(server.find('/claim')).toEqual([]);
  });

  it('clears the 426 update pause once this build meets the minimum, restoring the on/off state (X11)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      queued: 0,
    });
    const runnerFor = (version: string) => {
      const browser = createBrowser(greenhouseSite({}));
      (globalThis as any).fetch = server.fetch;
      const runner = createAiApplyRunner({
        extensionApi: browser.chrome,
        getSettings: async () => ({
          apiBase: API,
          appBase: 'https://linearbits.test/jobs',
          connectionToken: TOKEN,
        }),
        clientHeaders: { 'X-Companion-Version': version, 'X-Companion-Build': 'store' },
        timing: FAST,
      });
      return { browser, runner };
    };
    const paused = {
      enabled: false,
      runnerId: 'runner-uuid-1',
      pauseReason: 'update',
      requiredVersion: '0.9.10',
      resumeAfterUpdate: true,
    };

    const old = runnerFor('0.9.9');
    old.browser.store[AI_APPLY_STATE_KEY] = { ...paused };
    expect((await old.runner.getState()).pauseReason).toBe('update');
    expect(old.browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);

    const updated = runnerFor('0.9.10');
    updated.browser.store[AI_APPLY_STATE_KEY] = { ...paused };
    const state = await updated.runner.getState();
    expect(state.pauseReason).toBe('');
    expect(state.enabled).toBe(true);
    expect(updated.browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: true,
      pauseReason: '',
      requiredVersion: '',
    });
    expect(updated.browser.log.alarms).toContain('linear-job-ai-apply');

    // Off before the 426: it stays off, without the pause.
    const wasOff = runnerFor('1.0.0');
    wasOff.browser.store[AI_APPLY_STATE_KEY] = { ...paused, resumeAfterUpdate: false };
    await wasOff.runner.resume();
    expect(wasOff.browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: '',
    });

    // No minimum named: the update itself clears it.
    const unnamed = runnerFor('0.9.1');
    unnamed.browser.store[AI_APPLY_STATE_KEY] = { ...paused, requiredVersion: '' };
    await unnamed.runner.resume();
    expect(unnamed.browser.store[AI_APPLY_STATE_KEY].pauseReason).toBe('update');
    await unnamed.runner.resume({ updated: true });
    expect(unnamed.browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: true,
      pauseReason: '',
    });
  });

  it('remembers whether the runner was on when a 426 paused it (X11)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
    });
    const base = server.fetch;
    server.fetch = async (input: string, init: any = {}) =>
      input.endsWith('/ai-apply/status')
        ? json({ error: 'Update', code: 'upgrade_required', minExtensionVersion: '0.9.1' }, 426)
        : base(input, init);
    const { browser, runner } = harness(greenhouseSite({}), server);
    await runner.tick();
    expect(browser.store[AI_APPLY_STATE_KEY]).toMatchObject({
      enabled: false,
      pauseReason: 'update',
      resumeAfterUpdate: true,
    });
    await runner.setEnabled(false);
    expect(browser.store[AI_APPLY_STATE_KEY].resumeAfterUpdate).toBe(false);
  });

  it('never opens an emailed link on another tenant of a shared ATS domain (2.14)', async () => {
    const site: Site = () => ({
      title: 'Verify email',
      html: '<main><h1>Check your email</h1><p>Please verify your email address to continue your application.</p></main>',
    });
    const server = createServer({
      claim: claimFor({ applyUrl: 'https://careers.acme.test/verify', ats: 'generic' }),
      queued: 1,
      verification: () => ({
        found: true,
        link: 'https://evilcorp.bamboohr.com/verify?token=abc',
        code: '',
      }),
    });
    const { browser, runner } = harness(site, server);

    await runner.tick();

    expect(server.find('/finish')[0].body).toMatchObject({
      outcome: 'needs_user',
      reason: 'verification',
    });
    expect(browser.tabs.get(browser.log.created[0].id)?.win.location.hostname).toBe(
      'careers.acme.test',
    );
  });

  it('uploads proof screenshots only when opted in, granted <all_urls>, and the run tab is in front of a focused window', async () => {
    const cases = [
      { focused: true, optedIn: true, allUrls: true, expected: ['review', 'confirmation'] },
      { focused: false, optedIn: true, allUrls: true, expected: [] },
      { focused: true, optedIn: false, allUrls: true, expected: [] },
      { focused: true, optedIn: true, allUrls: false, expected: [] },
    ];
    for (const { focused, optedIn, allUrls, expected } of cases) {
      const server = createServer({
        claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
        answer: answersFor,
      });
      const proofs: any[] = [];
      const base = server.fetch;
      server.fetch = async (input: string, init: any = {}) => {
        if (input.endsWith('/proof')) {
          proofs.push({
            kind: init.body.get('kind'),
            image: init.body.get('image'),
            runner: init.headers['X-AI-Apply-Runner-Id'],
          });
          return json({ ok: true }, 201);
        }
        return base(input, init);
      };
      const { browser, runner } = harness(greenhouseSite({}), server);
      browser.store[AI_APPLY_STATE_KEY].proofScreenshots = optedIn;
      const contains = browser.chrome.permissions.contains;
      (browser.chrome.permissions as any).contains = async ({ origins }: { origins: string[] }) =>
        origins.includes('<all_urls>') ? allUrls : contains({ origins });
      const get = browser.chrome.tabs.get;
      let runTab = 0;
      (browser.chrome.tabs as any).get = async (id: number) => {
        runTab = id;
        return { ...(await get(id)), active: true };
      };
      (browser.chrome.tabs as any).query = async () => [{ id: runTab, active: true }];
      (browser.chrome.windows as any).get = async (id: number) => ({ id, focused });
      let captures = 0;
      (browser.chrome.tabs as any).captureVisibleTab = async () => {
        captures += 1;
        return `data:image/jpeg;base64,${btoa('jpeg-bytes')}`;
      };

      await runner.tick();

      expect(server.find('/finish')[0].body.outcome).toBe('submitted');
      expect(proofs.map((proof) => proof.kind)).toEqual(expected);
      if (expected.length) {
        expect(proofs[0].image.type).toBe('image/jpeg');
        expect(proofs[0].runner).toBe('runner-uuid-1');
      } else {
        expect(captures).toBe(0);
      }
    }
  });

  it('discards a proof screenshot when the user switched tabs during or between captures', async () => {
    for (const scenario of ['switched-during', 'left-before-retry']) {
      const server = createServer({
        claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
        answer: answersFor,
      });
      const proofs: string[] = [];
      const base = server.fetch;
      server.fetch = async (input: string, init: any = {}) => {
        if (input.endsWith('/proof')) {
          proofs.push(init.body.get('kind'));
          return json({ ok: true }, 201);
        }
        return base(input, init);
      };
      const { browser, runner } = harness(greenhouseSite({}), server);
      browser.store[AI_APPLY_STATE_KEY].proofScreenshots = true;
      (browser.chrome.permissions as any).contains = async () => true;
      const get = browser.chrome.tabs.get;
      let runTab = 0;
      let inFront = true;
      let switched = false;
      (browser.chrome.tabs as any).get = async (id: number) => {
        runTab = id;
        return { ...(await get(id)), active: inFront };
      };
      (browser.chrome.tabs as any).query = async () => [
        { id: switched ? 999 : runTab, active: true },
      ];
      (browser.chrome.windows as any).get = async (id: number) => ({ id, focused: true });
      let captures = 0;
      (browser.chrome.tabs as any).captureVisibleTab = async () => {
        captures += 1;
        if (scenario === 'switched-during') {
          switched = true;
          return `data:image/jpeg;base64,${btoa('another-tab')}`;
        }
        // Too large at the first quality; the user leaves before the retry.
        inFront = false;
        return `data:image/jpeg;base64,${btoa('x'.repeat(1_600_000))}`;
      };

      await runner.tick();

      expect(server.find('/finish')[0].body.outcome).toBe('submitted');
      expect(proofs).toEqual([]);
      expect(captures).toBe(scenario === 'switched-during' ? 2 : 1);
    }
  });

  it('turns proof screenshots on only with Chrome access to all sites, and reports both in its state', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      queued: 0,
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    let allUrls = false;
    const contains = browser.chrome.permissions.contains;
    (browser.chrome.permissions as any).contains = async ({ origins }: { origins: string[] }) =>
      origins.includes('<all_urls>') ? allUrls : contains({ origins });
    expect(await runner.getState()).toMatchObject({
      proofScreenshots: false,
      proofPermission: false,
    });
    await expect(runner.setProofScreenshots(true)).rejects.toThrow(/access to all sites/);
    expect(browser.store[AI_APPLY_STATE_KEY].proofScreenshots).toBeUndefined();
    allUrls = true;
    expect(await runner.setProofScreenshots(true)).toMatchObject({
      proofScreenshots: true,
      proofPermission: true,
    });
    expect(await runner.setProofScreenshots(false)).toMatchObject({ proofScreenshots: false });
  });
});

describe('AI Apply runner Phase 1 review fixes', () => {
  it('a 409 on a heartbeat after Submit still reports a submission the page confirms (#4)', async () => {
    let submitSeen = false;
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      answer: (questions) =>
        questions.map((question) =>
          question.label.includes('authorized to work')
            ? { key: question.key, answer: 'Yes', source: 'profile' }
            : question.label.startsWith('Why')
              ? { key: question.key, answer: 'I build platforms.', source: 'template' }
              : { key: question.key, answer: 'linkedin', source: 'library' },
        ),
      cancelEvents: (body) => {
        if (submitSeen) return true;
        if (body.step === 'submit') submitSeen = true;
        return false;
      },
    });
    const submittedRuns: any[] = [];
    const { browser, runner } = harness(greenhouseSite({}), server, {
      timing: { heartbeatMs: 0 },
      onSubmitted: (run) => submittedRuns.push(run),
    });

    await runner.tick();

    const afterSubmit = server.sequence().slice(server.sequence().indexOf('event:submit') + 1);
    expect(afterSubmit.filter((step) => step.startsWith('event:'))[0]).toBe('event:submit');
    expect(server.find('/finish').map((call) => call.body)).toEqual([
      expect.objectContaining({
        outcome: 'submitted',
        confirmationSnippet: 'Thank you for applying.',
      }),
    ]);
    expect(submittedRuns).toHaveLength(1);
    expect(browser.store[AI_APPLY_STATE_KEY].last).toMatchObject({ outcome: 'submitted' });
    expect(browser.log.removed).toEqual([41]);
  });
});

describe('AI Apply runner Phase 1 review fixes: unsent finish', () => {
  it('keeps retrying an unsent finish while AI Apply is off, so it never blocks Disconnect (#10)', async () => {
    const server = createServer({
      claim: claimFor({ applyUrl: GREENHOUSE_URL, ats: 'greenhouse' }),
      queued: 0,
    });
    const { browser, runner } = harness(greenhouseSite({}), server);
    const pendingFinish = {
      runId: RUN_ID,
      body: { outcome: 'failed', reason: 'error', runnerId: 'runner-uuid-1' },
    };
    browser.store[AI_APPLY_STATE_KEY] = { enabled: true, runnerId: 'runner-uuid-1', pendingFinish };

    await runner.setEnabled(false);
    for (let i = 0; i < 50 && browser.store[AI_APPLY_STATE_KEY].pendingFinish; i += 1) {
      await new Promise((r) => setTimeout(r, 1));
    }

    expect(server.find('/finish').map((call) => call.body.outcome)).toEqual(['failed']);
    expect(browser.store[AI_APPLY_STATE_KEY].pendingFinish ?? null).toBeNull();
    expect(browser.store[AI_APPLY_STATE_KEY].enabled).toBe(false);
    expect(server.find('/claim')).toEqual([]);

    browser.store[AI_APPLY_STATE_KEY] = {
      enabled: false,
      runnerId: 'runner-uuid-1',
      pendingFinish,
    };
    browser.log.alarms.length = 0;
    await runner.resume();
    for (let i = 0; i < 20 && server.find('/finish').length < 2; i += 1)
      await new Promise((r) => setTimeout(r, 1));
    expect(browser.log.alarms).toContain('linear-job-ai-apply');
    expect(server.find('/finish')).toHaveLength(2);
    expect(server.find('/claim')).toEqual([]);
  });
});
