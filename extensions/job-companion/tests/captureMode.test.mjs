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

function capture(overrides = {}) {
  const log = {
    saved: [],
    requests: [],
    notices: [],
    created: [],
    events: [],
    modes: [],
    access: overrides.access !== false,
  };
  const storage = {};
  let lookup = overrides.lookup || { status: 'untracked', offline: false };
  const api = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storage[key] }),
        set: async (values) => Object.assign(storage, structuredClone(values)),
      },
    },
    permissions: { contains: async () => log.access },
    runtime: { getURL: (path) => `chrome-extension://id/${path}` },
    tabs: {
      get: async () => ({ ...TAB, ...overrides.tab }),
      create: async (options) => log.created.push(options.url),
      sendMessage: async (tabId, message) => {
        if (message.action === 'overlay:showToast') log.notices.push(message);
        return { ok: true };
      },
    },
  };
  const controller = createCapture({
    extensionApi: api,
    getSettings: async () => ({ captureMode: overrides.mode || 'automatic', connectionToken: 'ljx' }),
    saveSettings: async (input) => {
      log.modes.push(input.captureMode);
      return input;
    },
    isTrustedWorkspaceSenderUrl: (url) => url.startsWith('https://linearbits.com/'),
    isRunnerTab: () => overrides.runner === true,
    extractFromTab: async () => ({ ...JOB, ...overrides.job }),
    lookupStatus: async () => lookup,
    jobFit: async () => ({ matched: true, score: 82 }),
    cachedStatus: async () => ({ applicationId: 'app-1', updatedAt: '2026-12-20T00:00:00Z' }),
    cacheStatus: async (_job, status) => log.events.push(['cached', status]),
    upsertFromPopup: async (job, status, evidence, tabId, options) => {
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
    trackingEnabled: async () => true,
    forgetActivity: async () => {},
    notifyWorkspaceTabs: async (type) => log.events.push(['workspace', type]),
    dwellMs: 0,
  });
  return { ...controller, log, storage, answer: (next) => (lookup = next) };
}

test('automatic mode adds a new job once, with its match and an undo', async () => {
  const auto = capture();
  assert.equal(await auto.review(9, JOB_URL), 'added');
  assert.equal(auto.log.saved.length, 1);
  assert.equal(auto.log.saved[0].evidence, 'auto-capture');
  assert.deepEqual(auto.log.notices[0], {
    action: 'overlay:showToast',
    text: 'Added to your pipeline · 82% match.',
    actions: ['undoCapture'],
  });
  assert.equal(await auto.review(9, JOB_URL), 'reviewed');

  // Removed from the pipeline since: another visit must not put it back.
  auto.handleTabRemoved(9);
  assert.equal(await auto.review(9, JOB_URL), 'handled');
  assert.equal(auto.log.saved.length, 1);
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

  assert.deepEqual(await auto.handleOverlayAction('overlay:saveSeparate', 9, JOB_URL), {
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
  const undone = await auto.handleOverlayAction('overlay:undoCapture', 9, JOB_URL);
  assert.equal(undone.ok, true);
  assert.deepEqual(auto.log.requests[0].body, { undoCapture: true });
  assert.equal(await auto.review(9, JOB_URL), 'handled');

  const kept = capture({ response: { status: 'saved' } });
  await assert.rejects(
    kept.handleOverlayAction('overlay:undoCapture', 9, JOB_URL),
    /Remove this job from your pipeline in Linear Jobs/,
  );
});

test('Ask me offers a new job with its match and adds it only when told to', async () => {
  const ask = capture({ mode: 'ask' });
  assert.equal(await ask.review(9, JOB_URL), 'asked');
  assert.deepEqual(ask.log.saved, []);
  assert.deepEqual(ask.log.notices[0], {
    action: 'overlay:showToast',
    text: 'New job · 82% match. Add it to your pipeline?',
    actions: ['addJob'],
  });
  assert.deepEqual(await ask.handleOverlayAction('overlay:addJob', 9, JOB_URL), {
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
    { action: 'overlay:showToast', text: 'Is this a job you already have?', actions: ['joinJob', 'saveSeparate', 'save'] },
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
});
