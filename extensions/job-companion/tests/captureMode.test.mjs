import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { createCapture } from '../background-capture.js';
import { savedJobFields } from '../background-lookup.js';
import { loadOverlay } from './overlayHarness.mjs';
import {
  JOB_URL,
  PAGE,
  application,
  server,
  settings,
  startBackground,
} from './backgroundExtensionHarness.mjs';

const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  title: 'Platform Engineer',
  company: 'Acme',
  location: 'Austin, TX',
  description: 'Build and run the platform that every Acme product team depends on, day and night.',
  ats: 'greenhouse',
  externalId: '1',
  detection: { method: 'json-ld', confidence: 0.95 },
};
const TAB = { id: 9, url: JOB_URL, title: 'Platform Engineer at Acme', active: true, status: 'complete' };

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function capture(overrides = {}) {
  const log = {
    saved: [],
    requests: [],
    notices: [],
    created: [],
    events: [],
    modes: [],
    access: overrides.access !== false,
    injected: [],
  };
  const storage = overrides.storage || {};
  const session = overrides.session || {};
  const page = { tab: { ...TAB, ...overrides.tab }, job: { ...JOB, ...overrides.job }, focused: true };
  const area = (values) => ({
    get: async (key) => ({ [key]: values[key] }),
    set: async (next) => Object.assign(values, structuredClone(next)),
  });
  let lookup = overrides.lookup || { status: 'untracked', offline: false };
  const api = {
    storage: {
      local: area(storage),
      session: area(session),
    },
    windows: { get: async () => ({ focused: page.focused }) },
    scripting: { executeScript: async ({ files }) => log.injected.push(...(files || [])) },
    permissions: { contains: async () => log.access },
    runtime: { getURL: (path) => `chrome-extension://id/${path}` },
    tabs: {
      get: async () => ({ ...page.tab }),
      create: async (options) => log.created.push(options.url),
      sendMessage: async (tabId, message) => {
        if (message.action === 'overlay:showToast') log.notices.push(message);
        return { ok: true };
      },
    },
  };
  const controller = createCapture({
    extensionApi: api,
    getSettings: async () => ({ captureMode: overrides.mode || 'automatic', connectionToken: page.token || 'ljx' }),
    saveSettings: async (input) => {
      log.modes.push(input.captureMode);
      return input;
    },
    isTrustedWorkspaceSenderUrl: (url) => url.startsWith('https://linearbits.com/'),
    isRunnerTab: () => overrides.runner === true,
    extractFromTab: async () => ({ ...page.job }),
    lookupStatus: async () => {
      overrides.onLookup?.(page);
      return lookup;
    },
    jobFit: async () => ({ matched: true, score: 82 }),
    cachedStatus: async () => ({ applicationId: 'app-1', updatedAt: '2026-12-20T00:00:00Z' }),
    cacheStatus: async (_job, status) => log.events.push(['cached', status]),
    upsertFromPopup: async (job, status, evidence, tabId, options) => {
      if (overrides.onSave) await overrides.onSave(page);
      log.saved.push({ job, status, evidence, tabId, options });
      return { status: 'saved', queued: false, matchScore: 82 };
    },
    refreshJobOverlay: async () => {},
    setBadge: async (_tab, status) => log.events.push(['badge', status]),
    apiRequest: async (path, options) => {
      log.requests.push({ path, ...options });
      return overrides.response || { removed: true };
    },
    applicationPayload: (job, status, evidence, id, options) => ({ url: job.canonicalUrl, status, evidence, ...options }),
    withStorageKeyLock: (_key, task) => task(),
    readOverlayPrefs: async () => ({ pillEnabled: true, snoozedDomains: overrides.snoozed || [] }),
    trackingEnabled: async () => overrides.tracking === true,
    peekHandoff: async () => overrides.handoff || null,
    forgetActivity: async () => {},
    notifyWorkspaceTabs: async (type) => log.events.push(['workspace', type]),
    dwellMs: 0,
  });
  const notice = () => log.notices.at(-1)?.notice;
  return { ...controller, log, storage, session, page, notice, answer: (next) => (lookup = next) };
}

test('automatic mode adds a new job once, with its match and an undo', async () => {
  const auto = capture();
  assert.equal(await auto.review(9, JOB_URL), 'added');
  assert.equal(auto.log.saved.length, 1);
  assert.equal(auto.log.saved[0].evidence, 'auto-capture');
  assert.deepEqual(auto.log.notices[0], {
    action: 'overlay:showToast',
    text: 'Added to your pipeline · 82% match.',
    url: JOB_URL,
    actions: ['undoCapture'],
    notice: auto.notice(),
  });
  assert.equal(await auto.review(9, JOB_URL), 'reviewed');

  // Removed from the pipeline since: another visit must not put it back.
  auto.handleTabRemoved(9);
  await tick();
  assert.equal(await auto.review(9, JOB_URL), 'handled');
  assert.equal(auto.log.saved.length, 1);
});

test('automatic mode says once that the daily job limit is reached, then waits', async () => {
  let tries = 0;
  const auto = capture({
    onSave: () => {
      tries += 1;
      throw Object.assign(new Error('limit'), { code: 'usage_limit', status: 402 });
    },
  });
  assert.equal(await auto.review(9, JOB_URL), 'limited');
  assert.match(auto.log.notices[0].text, /daily job limit/);
  assert.deepEqual(auto.log.notices[0].actions, []);

  // The next job is neither tried nor announced, and stays new for later.
  auto.handleTabRemoved(9);
  await tick();
  assert.equal(await auto.review(9, JOB_URL), 'limited');
  assert.equal(tries, 1);
  assert.equal(auto.log.notices.length, 1);

  // Nor after Chrome put the extension to sleep.
  let wokenTries = 0;
  const woken = capture({
    session: auto.session,
    storage: auto.storage,
    onSave: () => {
      wokenTries += 1;
    },
  });
  woken.handleTabRemoved(9);
  await tick();
  assert.equal(await woken.review(9, JOB_URL), 'limited');
  assert.equal(wokenTries, 0);

  // Another account's connection has its own limit.
  auto.page.token = 'ljx-pro';
  auto.handleTabRemoved(9);
  await tick();
  assert.equal(await auto.review(9, JOB_URL), 'limited');
  assert.equal(tries, 2);
});

test('a job already saved from another website is linked and never added again', async () => {
  const fields = savedJobFields(
    {
      matchedBy: 'sameJob',
      application: {
        id: 'app-1',
        status: 'applied',
        appliedAt: `${new Date().getFullYear()}-06-03T12:00:00Z`,
        sourceUrl: 'https://www.indeed.com/viewjob?jk=1',
      },
    },
    JOB,
  );
  assert.equal(fields.known.text, 'Applied Jun 3 · first saved from Indeed');
  const auto = capture({
    lookup: { status: 'applied', offline: false, application: { id: 'app-1' }, ...fields },
  });
  assert.equal(await auto.review(9, JOB_URL), 'known');
  assert.equal(auto.log.saved.length, 0);
  assert.equal(auto.log.requests[0].path, '/applications/by-url');
  assert.equal(auto.log.requests[0].body.applicationId, 'app-1');
  assert.equal(
    auto.log.notices[0].text,
    'Already in your pipeline: Applied Jun 3 · first saved from Indeed.',
  );
});

test('an unsure match is asked about, and nothing is added while Linear Jobs cannot answer', async () => {
  const fields = savedJobFields(
    {
      possibleDuplicate: {
        applicationId: 'app-2',
        status: 'saved',
        title: 'Platform Engineer',
        company: 'Acme',
        site: 'www.linkedin.com',
        reason: 'unclear_place',
      },
    },
    JOB,
  );
  const auto = capture({ lookup: { status: 'untracked', offline: false, ...fields } });
  assert.equal(await auto.review(9, JOB_URL), 'asked');
  assert.match(auto.log.notices[0].text, /Platform Engineer at Acme · Saved · from LinkedIn/);
  assert.deepEqual(auto.log.notices[0].actions, ['joinJob', 'saveSeparate']);
  assert.equal(auto.log.saved.length, 0);

  assert.deepEqual(await auto.handleOverlayAction('overlay:saveSeparate', 9, JOB_URL, auto.notice()), {
    ok: true,
    text: 'Added as a new job.',
  });
  assert.equal(auto.log.saved[0].options.separate, true);

  const offline = capture({ lookup: { status: 'untracked', offline: true } });
  assert.equal(await offline.review(9, JOB_URL), 'unchecked');
  assert.equal(offline.log.saved.length, 0);
});

test('automatic mode stays off pages it should not touch', async () => {
  assert.equal(await capture().covers(TAB), true);
  assert.equal(await capture({ mode: 'manual' }).covers(TAB), false);
  assert.equal(await capture({ access: false }).covers(TAB), false);
  assert.equal(await capture({ runner: true }).covers(TAB), false);
  assert.equal(await capture({ snoozed: ['greenhouse.io'] }).covers(TAB), false);
  assert.equal(await capture().covers({ ...TAB, incognito: true }), false);
  assert.equal(await capture().covers({ ...TAB, url: 'https://linearbits.com/jobs/pipeline' }), false);
  assert.equal(await capture().covers({ ...TAB, url: 'https://mail.example.com/inbox', title: 'Inbox' }), false);
  assert.equal(await capture({ tab: { active: false } }).review(9, JOB_URL), 'left');
  assert.equal(await capture({ job: { description: '' } }).review(9, JOB_URL, 2), 'not-a-posting');
});

test('undo removes the job and keeps automatic mode from adding it again', async () => {
  const auto = capture();
  await auto.review(9, JOB_URL);
  const undone = await auto.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, auto.notice());
  assert.equal(undone.ok, true);
  assert.equal(auto.log.requests[0].path, '/applications/app-1');
  assert.deepEqual(auto.log.requests[0].body, { undoCapture: true });
  auto.handleTabRemoved(9);
  await tick();
  assert.equal(await auto.review(9, JOB_URL), 'handled');

  const kept = capture({ response: { status: 'saved' } });
  await kept.review(9, JOB_URL);
  await assert.rejects(
    kept.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, kept.notice()),
    /Remove this job from your pipeline in Linear Jobs/,
  );
});

test('a notice still works after Chrome stopped the extension, once and only on its own page', async () => {
  const auto = capture();
  await auto.review(9, JOB_URL);
  const id = auto.notice();
  assert.equal(JSON.stringify(auto.session).includes('greenhouse'), false, 'only marks are kept');
  const asleep = () => capture({ session: structuredClone(auto.session), storage: auto.storage });

  const elsewhere = asleep();
  await assert.rejects(elsewhere.handleOverlayAction('overlay:undoCapture', 9, OTHER_URL, id), /out of date/);
  const replaced = asleep();
  Object.assign(replaced.page.job, OTHER);
  await assert.rejects(replaced.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, id), /out of date/);
  const moved = asleep();
  moved.page.token = 'ljx_other';
  await assert.rejects(moved.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, id), /out of date/);

  const woken = asleep();
  const [first, second] = await Promise.allSettled([
    woken.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, id),
    woken.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, id),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.deepEqual(woken.log.requests.map((request) => request.path), ['/applications/app-1']);
});

test('Ask me offers a new job with its match and adds it only when told to', async () => {
  const ask = capture({ mode: 'ask' });
  assert.equal(await ask.review(9, JOB_URL), 'asked');
  assert.deepEqual(ask.log.saved, []);
  assert.deepEqual(ask.log.notices[0], {
    action: 'overlay:showToast',
    text: 'New job · 82% match. Add it to your pipeline?',
    url: JOB_URL,
    actions: ['addJob'],
    notice: ask.notice(),
  });
  assert.deepEqual(await ask.handleOverlayAction('overlay:addJob', 9, JOB_URL, ask.notice()), {
    ok: true,
    text: 'Added to your pipeline · 82% match.',
  });
  assert.equal(ask.log.saved.length, 1);

  const known = capture({
    mode: 'ask',
    lookup: { status: 'applied', application: { id: 'app-1' }, matchedBy: 'sameJob', known: { text: 'Applied Dec 3' } },
  });
  assert.equal(await known.review(9, JOB_URL), 'known');
  assert.match(known.log.notices[0].text, /Already in your pipeline: Applied Dec 3/);
});

test('no page is read by itself until a mode is chosen, or once site access is gone', async () => {
  const unchosen = capture({ mode: 'manual' });
  assert.equal(await unchosen.covers(TAB), false);
  assert.equal(await unchosen.review(9, JOB_URL), 'left');
  await unchosen.handleAccessRemoved();
  assert.deepEqual(unchosen.log.modes, []);

  const automatic = capture();
  await automatic.handleAccessRemoved();
  assert.deepEqual(automatic.log.modes, []);
  automatic.log.access = false;
  await automatic.handleAccessRemoved();
  assert.deepEqual(automatic.log.modes, ['manual']);
});

test('choosing a mode without site access opens the page that asks for it', async () => {
  const closed = capture({ mode: 'manual', access: false });
  assert.deepEqual(await closed.setMode('automatic'), { captureMode: 'manual', opened: true });
  assert.deepEqual(await closed.setMode('ask'), { captureMode: 'manual', opened: true });
  assert.deepEqual(closed.log.created, [
    'chrome-extension://id/capture-mode.html?mode=automatic',
    'chrome-extension://id/capture-mode.html?mode=ask',
  ]);
  assert.deepEqual(closed.log.modes, []);

  const open = capture({ mode: 'manual' });
  assert.equal((await open.setMode('automatic')).captureMode, 'automatic');
  assert.deepEqual(open.log.events, [['workspace', 'connectionChanged']]);
  await assert.rejects(open.setMode('always'), /automatic or ask/);
});

test('the lookup describes the job, and the page overlay learns no application id', async (t) => {
  const { fetch, calls } = server({
    'POST /applications/status': () => [
      200,
      {
        tracked: false,
        status: 'untracked',
        possibleDuplicate: { applicationId: 'app-2', status: 'applied', title: 'Platform Engineer', company: 'Acme', site: 'indeed.com' },
      },
    ],
  });
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: settings() },
    fetch,
    tabs: [TAB],
    executeScript: async () => [{ frameId: 0, result: JOB }],
  });
  const overlay = { id: 'linear-job-extension', frameId: 0, tab: TAB, url: JOB_URL };
  const state = await send({ action: 'overlay:getState' }, overlay);
  const lookup = calls.find((call) => call.path === '/applications/status');
  assert.equal(lookup.body.title, 'Platform Engineer');
  assert.equal(lookup.body.company, 'Acme');
  assert.equal(lookup.body.location, 'Austin, TX');
  assert.equal(state.status, 'untracked');
  assert.match(state.possibleDuplicate.text, /Applied · from Indeed/);
  assert.equal(JSON.stringify(state).includes('app-2'), false);
});

test('Linear Jobs reads the mode and can change it only from a click', async (t) => {
  const storage = { linearJobSettings: settings() };
  const { send } = await startBackground(t, {
    storage,
    fetch: server({}).fetch,
    tabs: [PAGE.tab],
  });
  const ping = await send({ action: 'bridge:ping' }, PAGE);
  assert.equal(ping.captureMode, 'manual');
  assert.ok(ping.capabilities.includes('captureMode'));
  const refused = await send({ action: 'bridge:setCaptureMode', mode: 'automatic' }, PAGE);
  assert.equal(refused.ok, false);
  const accepted = await send(
    { action: 'bridge:setCaptureMode', mode: 'automatic', userActivation: true },
    PAGE,
  );
  assert.deepEqual(accepted, { ok: true, captureMode: 'automatic' });
  assert.equal(storage.linearJobSettings.captureMode, 'automatic');
  assert.equal((await send({ action: 'getSettings' })).settings.captureMode, 'automatic');
  const asking = { action: 'bridge:setCaptureMode', mode: 'ask' };
  assert.equal((await send(asking, PAGE)).ok, false);
  assert.deepEqual(await send({ ...asking, userActivation: true }, PAGE), { ok: true, captureMode: 'ask' });
});

test('search results are matched by title, company and place, not only by link', async (t) => {
  const href = 'https://www.indeed.com/viewjob?jk=abc';
  const { fetch, calls } = server({
    'POST /applications/batch-status': (body) => [
      200,
      { statuses: { [body.items[0].key]: { status: 'applied', sameJob: true } } },
    ],
  });
  const page = 'https://www.indeed.com/jobs?q=platform';
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: settings() },
    fetch,
    executeScript: async () => [
      {
        result: [
          {
            url: 'https://indeed.com/viewjob?jk=abc',
            canonicalUrl: 'https://indeed.com/viewjob?jk=abc',
            title: 'full details of Platform Engineer',
            company: 'Acme',
            location: 'Austin, TX',
          },
        ],
      },
    ],
  });
  const result = await send(
    { action: 'overlay:batchStatus', urls: [href] },
    { id: 'linear-job-extension', frameId: 0, tab: { id: 9, url: page }, url: page },
  );
  assert.equal(result.statuses[href].status, 'applied');
  const [item] = calls.find((call) => call.path === '/applications/batch-status').body.items;
  assert.equal(item.title, 'Platform Engineer');
  assert.equal(item.company, 'Acme');
  assert.equal(item.location, 'Austin, TX');
});

test('the overlay offers both answers to an unsure match and runs a notice’s actions', async (t) => {
  const window = new Window({ url: JOB_URL });
  const sent = [];
  const named = [];
  let listener = null;
  const state = {
    ok: true,
    hasJob: true,
    pillEnabled: true,
    status: 'untracked',
    possibleDuplicate: { text: 'Platform Engineer at Acme · Applied Jun 3 · from Indeed' },
  };
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message.action);
        if (message.notice) named.push(message.notice);
        if (message.action === 'overlay:getState') return state;
        return { ok: true, text: 'Same job. Applied Jun 3.' };
      },
      onMessage: { addListener: (fn) => (listener = fn), removeListener() {} },
    },
  };
  const source = readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8');
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });
  const click = (node) => {
    const event = new window.MouseEvent('click', { bubbles: true });
    Object.defineProperty(event, 'isTrusted', { value: true });
    node.dispatchEvent(event);
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  await controller.refresh();
  assert.equal(shadow.getElementById('ljSummary').textContent, 'Already saved?');
  assert.equal(shadow.getElementById('ljSaveBtn').hidden, true);
  assert.equal(shadow.getElementById('ljSameJobBtn').hidden, false);
  assert.match(shadow.getElementById('ljKnownBadge').textContent, /Applied Jun 3 · from Indeed/);

  const [first, second] = shadow.querySelectorAll('.lj-toast button');
  listener(
    {
      action: 'overlay:showToast',
      text: 'Is this a job you already have?',
      url: JOB_URL,
      actions: ['joinJob', 'saveSeparate', 'save'],
      notice: 'n-1',
    },
    {},
    () => {},
  );
  assert.deepEqual([first.textContent, second.textContent], ['Same job', 'Add as new']);
  first.click();
  assert.equal(sent.includes('overlay:joinJob'), false, 'the page cannot answer for the user');
  click(first);
  await flush();
  assert.equal(sent.includes('overlay:joinJob'), true);
  assert.match(shadow.querySelector('.lj-toast').textContent, /Same job\. Applied Jun 3\./);
  assert.equal(first.hidden && second.hidden, true);
  assert.deepEqual(named, ['n-1'], 'the answer names the notice it belongs to');
});

const OTHER_URL = 'https://boards.greenhouse.io/acme/jobs/2';
const OTHER = { url: OTHER_URL, canonicalUrl: OTHER_URL, title: 'Data Engineer', externalId: '2' };

test('a notice acts only on the job it was shown for', async () => {
  const auto = capture();
  await auto.review(9, JOB_URL);
  const first = auto.notice();
  auto.page.tab.url = OTHER_URL;
  Object.assign(auto.page.job, OTHER);
  auto.answer({ status: 'saved', application: { id: 'app-2' }, matchedBy: 'url', known: { text: 'Saved Dec 1' } });

  // Still on screen after the next job opened: it undoes the first job, not the second.
  await auto.handleOverlayAction('overlay:undoCapture', 9, OTHER_URL, first);
  assert.deepEqual(auto.log.requests.map((request) => request.path), ['/applications/app-1']);
  assert.equal(auto.log.events.some(([kind, value]) => kind === 'badge' && value === 'untracked'), false);

  // Used already, replaced by a newer one, or never shown.
  await assert.rejects(auto.handleOverlayAction('overlay:undoCapture', 9, OTHER_URL, first), /out of date/);
  await assert.rejects(auto.handleOverlayAction('overlay:undoCapture', 9, OTHER_URL), /out of date/);
  await assert.rejects(auto.handleOverlayAction('overlay:addJob', 9, OTHER_URL, 'made-up'), /out of date/);
  assert.equal(auto.log.requests.length, 1);

  // Another account connected since.
  const moved = capture();
  await moved.review(9, JOB_URL);
  moved.page.token = 'ljx_other';
  await assert.rejects(
    moved.handleOverlayAction('overlay:undoCapture', 9, JOB_URL, moved.notice()),
    /out of date/,
  );
  assert.equal(moved.log.requests.length, 0);
});

test('nothing is put in a page before the user has stayed on it, or after they left', async () => {
  const quick = capture();
  quick.handleTabUpdated(9, { url: JOB_URL }, TAB);
  assert.deepEqual(quick.log.injected, []);
  quick.page.tab.url = 'https://bank.example.com/accounts';
  assert.equal(await quick.review(9, JOB_URL), 'left');
  assert.deepEqual(quick.log.injected, []);

  // The tab moved on while Linear Jobs was answering.
  const away = capture({ onLookup: (page) => (page.tab.url = 'https://bank.example.com/accounts') });
  assert.equal(await away.review(9, JOB_URL), 'left');
  assert.deepEqual([away.log.notices, away.log.saved], [[], []]);

  const behind = capture();
  behind.page.focused = false;
  assert.equal(await behind.review(9, JOB_URL), 'left');
  assert.deepEqual(behind.log.injected, []);
});

test('Automatic adds the same title in another city, and never repeats a job by name', async () => {
  const auto = capture();
  assert.equal(await auto.review(9, JOB_URL), 'added');
  auto.page.tab.url = OTHER_URL;
  Object.assign(auto.page.job, OTHER, { title: JOB.title, location: 'Denver, CO' });
  assert.equal(await auto.review(9, OTHER_URL), 'added');

  const again = `${OTHER_URL}3`;
  auto.page.tab.url = again;
  Object.assign(auto.page.job, { url: again, canonicalUrl: again, location: 'Denver, Colorado (Hybrid)' });
  assert.equal(await auto.review(9, again), 'asked');
  assert.deepEqual(auto.log.notices.at(-1).actions, ['addJob']);
  assert.equal(auto.log.saved.length, 2);
});

test('a page still showing the job before it is not saved under the new address', async () => {
  const auto = capture();
  await auto.review(9, JOB_URL);
  auto.page.tab.url = OTHER_URL;
  Object.assign(auto.page.job, { url: OTHER_URL, canonicalUrl: OTHER_URL });
  assert.equal(await auto.review(9, OTHER_URL, 2), 'asked');
  assert.equal(auto.log.saved.length, 1);
});

test('a checked page stays quiet after the extension slept, and is checked again for another account', async () => {
  const auto = capture();
  await auto.review(9, JOB_URL);
  assert.equal(JSON.stringify(auto.session).includes('greenhouse'), false);
  const woken = capture({ session: auto.session, storage: auto.storage });
  assert.equal(await woken.review(9, JOB_URL), 'reviewed');
  assert.deepEqual(woken.log.notices, []);
  assert.equal(woken.log.injected.includes('watcher.js'), true, 'a reloaded page gets submit detection back');
  woken.page.token = 'ljx_other';
  woken.answer({ status: 'saved', application: { id: 'app-9' }, matchedBy: 'url' });
  assert.equal(await woken.review(9, JOB_URL), 'known');
});

test('a page opened from Linear Jobs joins the job it was opened for, and only that one', async () => {
  const opened = capture({ handoff: { state: 'matched', applicationId: 'app-1' } });
  assert.equal(await opened.review(9, JOB_URL), 'known');
  assert.deepEqual(opened.log.notices[0].actions, []);

  const wandered = capture({ mode: 'ask', handoff: { state: 'mismatch', applicationId: 'app-1' } });
  assert.equal(await wandered.review(9, JOB_URL), 'asked');
  assert.equal(wandered.log.saved.length, 0);
});

test('Same job is confirmed only when there was a job to join', async () => {
  const gone = capture();
  await assert.rejects(gone.joinSameJob(JOB, 9), /no longer in your pipeline/);
  assert.equal(gone.log.requests.length, 0);
  await assert.rejects(capture({ lookup: { status: 'untracked', offline: true } }).joinSameJob(JOB), /could not be reached/);

  const linked = capture({ lookup: { status: 'applied', application: { id: 'app-1' }, known: { text: 'Applied Dec 3' } } });
  assert.equal((await linked.joinSameJob(JOB, 9)).text, 'Same job. Applied Dec 3.');
});

test('Ask me offers an application sent for a job that is not saved', async () => {
  const ask = capture({ mode: 'ask' });
  assert.equal(await ask.mayTrack(JOB, TAB), false);
  assert.equal(await ask.mayRecordApplied(JOB, TAB), false);
  assert.match(ask.log.notices[0].text, /Application sent\. Add this job/);
  assert.equal(ask.log.saved.length, 0);
  await ask.handleOverlayAction('overlay:addJob', 9, JOB_URL, ask.notice());
  assert.equal(ask.log.saved[0].status, 'applied');

  ask.answer({ status: 'saved', application: { id: 'app-1' } });
  assert.equal(await ask.mayRecordApplied(JOB, TAB), true);
  assert.equal(await capture().mayTrack(JOB, TAB), true);
  assert.equal(await capture({ mode: 'ask', tracking: true }).mayTrack(JOB, TAB), true);
});

test('an overlay the user did not open reads nothing on other pages', async (t) => {
  const { fetch, calls } = server({ 'POST /applications/status': () => [200, { tracked: false, status: 'untracked' }] });
  let read = 0;
  const inbox = { id: 9, url: 'https://mail.example.com/inbox', title: 'Inbox', active: true };
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: { ...settings(), captureMode: 'ask' } },
    fetch,
    tabs: [inbox],
    executeScript: async () => {
      read += 1;
      return [{ frameId: 0, result: JOB }];
    },
  });
  const from = (tab) => ({ id: 'linear-job-extension', frameId: 0, tab, url: tab.url });
  const state = await send({ action: 'overlay:getState', auto: true }, from(inbox));
  assert.equal(state.hasJob, false);
  const badges = await send({ action: 'overlay:batchStatus', auto: true, urls: [JOB_URL] }, from(inbox));
  assert.deepEqual(badges.statuses, {});
  assert.deepEqual([read, calls.length], [0, 0]);
  assert.equal((await send({ action: 'overlay:getState', auto: true }, from(TAB))).hasJob, true);
});

test('starting a form in Ask me does not add the job', async (t) => {
  const { fetch, calls } = server({ 'POST /applications/status': () => [200, { tracked: false, status: 'untracked' }] });
  const { send } = await startBackground(t, {
    storage: { linearJobSettings: { ...settings(), captureMode: 'ask' } },
    fetch,
    tabs: [TAB],
    executeScript: async () => [{ frameId: 0, result: JOB }],
  });
  const page = { id: 'linear-job-extension', frameId: 0, tab: TAB, url: JOB_URL };
  const result = await send({ action: 'watcher:inProgress', likelyApplication: true, url: JOB_URL }, page);
  assert.equal(result.detected, false);
  assert.equal(calls.some((call) => call.method === 'PUT'), false);
});

test('leaving a job clears the question about it', async (t) => {
  const window = new Window({ url: JOB_URL });
  const sent = [];
  let listener = null;
  window.__linearJobOverlayAuto = true;
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message);
        return { ok: true, hasJob: true, pillEnabled: true, status: 'untracked' };
      },
      onMessage: { addListener: (fn) => (listener = fn), removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8'));
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });
  const show = (url) =>
    listener({ action: 'overlay:showToast', text: 'New job. Add it?', url, actions: ['addJob'], notice: 'n-1' }, {}, () => {});
  const toast = shadow.querySelector('.lj-toast');
  assert.equal(show(OTHER_URL), false);
  assert.equal(toast.hidden, true, 'a notice for another address is not shown');
  show(JOB_URL);
  assert.equal(toast.hidden, false);
  await tick();
  assert.equal(sent.every((message) => message.auto === true), true);

  const asked = sent.length;
  window.happyDOM.setURL(OTHER_URL);
  window.dispatchEvent(new window.Event('popstate'));
  assert.equal(toast.hidden, true);
  await controller.refresh();
  assert.equal(sent.length, asked, 'the next page is not read until Companion says so');
});

test('a chosen mode ends when another account connects, even on an install that never stored its account', async (t) => {
  const owners = { ljx_a: 'profile-a', ljx_a2: 'profile-a', ljx_b: 'profile-b' };
  const fetch = async (_url, options = {}) => {
    const token = String(options.headers?.Authorization || '').replace('Bearer ', '');
    return new Response(JSON.stringify({ profile: { profileId: owners[token], fullName: owners[token] } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const storage = { linearJobSettings: { ...settings('ljx_a'), captureMode: 'automatic' } };
  const { send } = await startBackground(t, { storage, fetch });
  const connect = (connectionToken) => send({ action: 'setSettings', settings: { connectionToken } });
  const mode = async () => (await send({ action: 'getSettings' })).settings.captureMode;

  assert.equal((await connect('ljx_a2')).ok, true);
  assert.equal(await mode(), 'automatic', 'a new token for the same account keeps the mode');
  delete storage.linearJobAccountIdV1;
  assert.equal((await connect('ljx_b')).ok, true);
  assert.equal(await mode(), 'manual');
});

test('automatic mode never adds back a job that was in the pipeline and has been removed', async () => {
  const auto = capture({
    lookup: { status: 'saved', application: { id: 'app-1' }, known: { text: 'Saved Dec 3' } },
  });
  assert.equal(await auto.review(9, JOB_URL), 'known');
  auto.answer({ status: 'untracked', offline: false });
  auto.handleTabRemoved(9);
  await tick();
  assert.equal(await auto.review(9, JOB_URL), 'handled');
  assert.equal(auto.log.saved.length, 0);
});

test('a job saved by hand or sent to AI Apply is remembered too', async (t) => {
  const saved = (body) => [200, { status: 'saved', application: application('app-1', { canonicalUrl: body.url }) }];
  for (const [action, route] of [
    ['save', 'PUT /applications/by-url'],
    ['importAndAiApply', 'POST /ai-apply/import-and-queue'],
  ]) {
    const storage = { linearJobSettings: settings() };
    const { fetch } = server({ [route]: saved });
    const { send } = await startBackground(t, { storage, fetch });
    const result = await send({ action, job: JOB });
    assert.equal(result.ok, true, result.error);
    assert.ok(storage.linearJobAutoCaptureV1?.handled[JOB_URL], action);
  }
});

test('only a résumé the person chose is sent with a job', async (t) => {
  const storage = { linearJobSettings: settings() };
  const { fetch, calls } = server({
    'PUT /applications/by-url': (body) => [200, { status: body.status, application: application('app-1') }],
    'POST /ai-apply/import-and-queue': () => [200, { status: 'saved', application: application('app-1') }],
  });
  const { send } = await startBackground(t, { storage, fetch });
  const chosen = { resumeId: 'resume-1', resumeVariantId: 'variant-1', resumeChosen: true };
  for (const action of ['save', 'markInProgress', 'markApplied', 'importAndAiApply']) {
    calls.length = 0;
    await send({ action, job: { ...JOB, resumeId: 'main' }, resumeId: 'main' });
    await send({ action, job: JOB, ...chosen });
    const sent = calls
      .filter((call) => call.body?.canonicalUrl)
      .map(({ body }) => [body.resumeId, body.resumeVariantId, body.resumeChosen]);
    assert.deepEqual(sent, [
      [undefined, undefined, undefined],
      ['resume-1', 'variant-1', true],
    ], action);
  }
});
