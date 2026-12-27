import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit } from '../background-kit.js';
import { PRIVILEGED_ACTIONS } from '../background-auth.js';
import { ACTIVITY_KEY, WEEKLY_GOAL_KEY } from '../background-constants.js';
import { canonicalizeJobUrl } from '../extract.js';
import {
  CHECKLISTS_KEY,
  COPIES_KEY,
  HISTORY_KEY,
  LATER_KEY,
  SNIPPETS_KEY,
  SNIPPET_MENU,
  SPRINT_ALARM,
  SPRINT_KEY,
  STORIES_KEY,
  TOOL_PREFS_KEY,
  createToolkit,
  insertTextAtCursor,
} from '../background-toolkit.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = new Date(2031, 5, 11, 15).getTime();
const SPRINT_OFF = { on: false, running: false, sent: 0, target: 0, clock: '', label: '' };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const fixClock = (t, now = NOW) => t.mock.timers.enable({ apis: ['Date'], now });
const links = (list) => list.map(({ url }) => url);

const job = (overrides = {}) => ({
  url: 'https://www.acme.com/jobs/1?utm_source=mail',
  canonicalUrl: 'https://acme.com/jobs/1',
  title: 'Staff Nurse',
  company: 'Acme Health',
  location: 'Leeds',
  description: 'About the role\nYou will lead the ward.\nBenefits\n27 days holiday',
  detection: { method: 'json-ld', confidence: 0.9 },
  ...overrides,
});

function setup({
  storage = {},
  tabs = {},
  pages = [],
  settings = { connectionToken: 'token' },
  pipeline = [],
  skipped = [],
  bootstrap = null,
  pageJob = null,
  failClose = false,
  api = {},
  ...overrides
} = {}) {
  const calls = {
    created: [],
    closed: [],
    alarms: new Map(),
    notices: [],
    menus: [],
    menuResets: 0,
    scripts: [],
    pageReads: [],
    skippedReads: 0,
    listed: [],
    patches: [],
    settled: [],
    restored: 0,
  };
  const extensionApi = {
    storage: {
      local: {
        get: async (keys) =>
          Object.fromEntries(
            [keys]
              .flat()
              .filter((key) => key in storage)
              .map((key) => [key, structuredClone(storage[key])]),
          ),
        set: async (values) => void Object.assign(storage, structuredClone(values)),
        remove: async (keys) => [keys].flat().forEach((key) => delete storage[key]),
      },
    },
    tabs: {
      get: async (id) => {
        if (tabs[id] instanceof Error) throw tabs[id];
        return tabs[id] ?? { id, incognito: false };
      },
      create: async (options) => {
        calls.created.push(options);
        return { id: calls.created.length };
      },
      remove: async (ids) => {
        if (failClose) throw new Error('No tab with that id');
        calls.closed.push(...ids);
      },
    },
    alarms: {
      create: async (name, info) => void calls.alarms.set(name, info),
      clear: async (name) => calls.alarms.delete(name),
    },
    notifications: { create: async (id, options) => void calls.notices.push([id, options]) },
    contextMenus: {
      remove: (id, done) => {
        calls.menuResets += 1;
        calls.menus = calls.menus.filter((menu) => menu.id !== id && menu.parentId !== id);
        done();
      },
      create: (menu, done) => {
        calls.menus.push(menu);
        done();
      },
    },
    scripting: {
      executeScript: async (injection) => {
        calls.scripts.push(injection);
        return [{ result: true }];
      },
    },
    runtime: {
      getManifest: () => ({ version: '0.11.0' }),
      getURL: (path) => `chrome-extension://companion/${path}`,
    },
    ...api,
  };
  const toolkit = createToolkit({
    extensionApi,
    companionKit,
    withStorageKeyLock: (_key, task) => task(),
    getSettings: async () => settings,
    canonicalizeJobUrl,
    isValidatedJob: (page) =>
      Boolean(page?.canonicalUrl && page.title) && page.detection?.method === 'json-ld',
    openJobPages: async () => pages,
    readPageJob: async (tabId, url) => {
      calls.pageReads.push([tabId, url]);
      if (!pageJob) throw new Error('This page could not be read as a job post.');
      return pageJob;
    },
    readSkipped: async () => {
      calls.skippedReads += 1;
      return skipped;
    },
    readBootstrapCache: async () => bootstrap,
    listPipelineItems: async (payload) => {
      calls.listed.push(payload);
      return { items: pipeline };
    },
    applicationSync: {
      enqueuePatch: async (target, fields, connection) => {
        calls.patches.push([target, fields, connection]);
        return { payload: { ...target, patch: fields } };
      },
      settleAfterEnqueue: async (operation) => {
        calls.settled.push(operation);
        return { queued: true, synced: false };
      },
    },
    activityKey: ACTIVITY_KEY,
    afterRestore: async () => {
      calls.restored += 1;
    },
    backupCleaners: {
      [WEEKLY_GOAL_KEY]: companionKit.normalizeGoal,
      [ACTIVITY_KEY]: (value) =>
        (Array.isArray(value) ? value : []).filter((entry) => entry?.key && entry.status),
    },
    ...overrides,
  });
  const run = (action, payload = {}) => toolkit.handle({ action: `tools:${action}`, ...payload });
  return { toolkit, run, calls, storage };
}

const ACTIONS = [
  'getState',
  'saveScratch',
  'setNudge',
  'getHistory',
  'clearHistory',
  'setPrefs',
  'addLater',
  'removeLater',
  'openLater',
  'parkTabs',
  'keepCopy',
  'dropCopy',
  'setStep',
  'saveStories',
  'saveSnippets',
  'startSprint',
  'stopSprint',
  'getStats',
  'getQuiet',
  'markQuiet',
  'makeBackup',
  'restoreBackup',
].map((name) => `tools:${name}`);

test('every tools action is one the background lets through, and has a handler', async () => {
  const privileged = [...PRIVILEGED_ACTIONS].filter((action) => action.startsWith('tools:'));
  assert.deepEqual(privileged.sort(), ACTIONS.toSorted());
  for (const action of ACTIONS) {
    const { toolkit } = setup();
    const outcome = await toolkit.handle({ action }).catch((error) => error);
    assert.equal(outcome instanceof TypeError, false, `${action}: ${outcome?.message}`);
  }
  await assert.rejects(setup().toolkit.handle({ action: 'tools:unknown' }), TypeError);
});

test('recordVisit keeps a history of the validated job pages opened', async (t) => {
  fixClock(t);
  const { toolkit, storage } = setup();
  const visit = await toolkit.recordVisit(job(), 7);
  assert.deepEqual(visit, {
    url: 'https://acme.com/jobs/1',
    title: 'Staff Nurse',
    company: 'Acme Health',
    location: 'Leeds',
    host: 'acme.com',
    pay: '',
    mark: '1gg6cp9',
    changes: [],
    status: '',
    missing: [],
    yearlyPay: 0,
    currency: '',
    posted: '',
    role: 'acme health|staff nurse',
    firstAt: NOW,
    lastAt: NOW,
    count: 1,
  });
  assert.deepEqual(storage[HISTORY_KEY], [visit]);
  t.mock.timers.setTime(NOW + 10 * MINUTE);
  assert.equal((await toolkit.recordVisit(job())).count, 1);
  t.mock.timers.setTime(NOW + 41 * MINUTE);
  const again = await toolkit.recordVisit(job());
  assert.deepEqual([again.count, again.firstAt, again.lastAt], [2, NOW, NOW + 41 * MINUTE]);
  await toolkit.recordVisit(job({ canonicalUrl: 'https://beta.org/jobs/2', title: 'Chef' }));
  assert.deepEqual(links(storage[HISTORY_KEY]), [
    'https://beta.org/jobs/2',
    'https://acme.com/jobs/1',
  ]);
});

test('recordVisit writes nothing while history is paused', async () => {
  const { toolkit, run, storage } = setup({ storage: { [TOOL_PREFS_KEY]: { history: false } } });
  assert.equal(await toolkit.recordVisit(job(), 7), null);
  assert.equal(HISTORY_KEY in storage, false);
  await run('setPrefs', { prefs: { history: true } });
  assert.equal((await toolkit.recordVisit(job(), 7)).url, 'https://acme.com/jobs/1');
  assert.equal(storage[HISTORY_KEY].length, 1);
});

test('recordVisit writes nothing for a page that is not a validated job', async () => {
  const { toolkit, storage } = setup();
  const pages = [
    job({ detection: { method: 'heuristic', confidence: 0.2 } }),
    job({ canonicalUrl: '' }),
    null,
    'https://acme.com/jobs/1',
    [job()],
  ];
  for (const page of pages) assert.equal(await toolkit.recordVisit(page, 7), null);
  assert.equal(HISTORY_KEY in storage, false);
});

test('recordVisit writes nothing in an Incognito window', async () => {
  const gone = new Error('No tab with id: 9.');
  const { toolkit, storage } = setup({ tabs: { 7: { id: 7, incognito: true }, 9: gone } });
  assert.equal(await toolkit.recordVisit(job(), 7), null);
  assert.equal(HISTORY_KEY in storage, false);
  assert.equal((await toolkit.recordVisit(job(), 8)).count, 1);
  const closed = await toolkit.recordVisit(job({ canonicalUrl: 'https://beta.org/jobs/2' }), 9);
  assert.equal(closed.count, 1);
  assert.equal(storage[HISTORY_KEY].length, 2);
});

test('tools:getState gives the popup what it shows about the job on the page', async (t) => {
  fixClock(t);
  const copy = companionKit.makeCopy(job(), NOW - DAY);
  const applied = (days) => ({
    key: `job-${days}`,
    status: 'applied',
    at: new Date(NOW - days * DAY).toISOString(),
  });
  const { run } = setup({
    storage: {
      [HISTORY_KEY]: [
        {
          url: 'https://acme.com/jobs/1',
          title: 'Staff Nurse',
          firstAt: NOW - 25 * DAY,
          lastAt: NOW - DAY,
          count: 3,
        },
        { url: 'https://beta.org/jobs/2', title: 'Chef', firstAt: NOW - 2 * DAY },
      ],
      [LATER_KEY]: [{ url: 'https://beta.org/jobs/2', title: 'Chef', addedAt: NOW - DAY }],
      [COPIES_KEY]: [copy],
      [CHECKLISTS_KEY]: {
        'https://acme.com/jobs/1': { done: ['tailor-my-resume'], at: NOW - DAY },
      },
      [STORIES_KEY]: [{ id: 'launch', title: 'Saved the launch' }],
      [ACTIVITY_KEY]: [applied(1), applied(2), applied(8)],
    },
  });
  const state = await run('getState', { job: job() });
  assert.deepEqual(Object.keys(state).sort(), [
    'checklist',
    'copy',
    'counts',
    'later',
    'nudges',
    'ok',
    'prefs',
    'record',
    'scratch',
    'snippets',
    'sprint',
    'stories',
    'week',
  ]);
  assert.equal(state.ok, true);
  assert.deepEqual(state.prefs, companionKit.normalizeToolPrefs());
  assert.deepEqual(links(state.later), ['https://beta.org/jobs/2']);
  assert.deepEqual(
    state.stories,
    companionKit.normalizeStories([{ id: 'launch', title: 'Saved the launch' }]),
  );
  assert.deepEqual(state.snippets, [...companionKit.DEFAULT_SNIPPETS]);
  assert.deepEqual(state.sprint, SPRINT_OFF);
  assert.equal(state.week, 2);
  assert.deepEqual(state.counts, { history: 2, copies: 1 });
  assert.deepEqual(
    [state.record.level, state.record.label, state.record.visit.count, state.record.lines],
    ['aging', 'Open 25 days', 3, ['You first opened it 4 weeks ago', 'Opened 3 times']],
  );
  assert.deepEqual(state.copy, copy);
  assert.deepEqual(
    [state.checklist.label, state.checklist.total, state.checklist.items[1]],
    ['1 of 6 done', 6, { id: 'tailor-my-resume', label: 'Tailor my résumé', done: true }],
  );
  const other = await run('getState', { job: job({ canonicalUrl: 'https://gamma.io/jobs/3' }) });
  assert.deepEqual(
    [other.record.visit, other.record.label, other.copy, other.checklist.done],
    [null, 'New today', null, 0],
  );
  const bare = await run('getState');
  assert.deepEqual(
    [bare.record, bare.copy, bare.checklist, bare.counts],
    [null, null, null, { history: 2, copies: 1 }],
  );
});

test('tools:getState on a fresh install has the usual choices and nothing kept', async () => {
  assert.deepEqual(await setup().run('getState', { job: 'not a job' }), {
    ok: true,
    prefs: companionKit.normalizeToolPrefs(),
    scratch: '',
    nudges: [],
    later: [],
    stories: [],
    snippets: [...companionKit.DEFAULT_SNIPPETS],
    sprint: SPRINT_OFF,
    week: 0,
    counts: { history: 0, copies: 0 },
    record: null,
    copy: null,
    checklist: null,
  });
});

test('job reminders fire once and open only the selected posting', async (t) => {
  fixClock(t);
  const notices = [];
  const { run, toolkit, calls } = setup({ api: {
    notifications: { create: async (id) => notices.push(id), clear: async () => {} },
  } });
  const { nudges } = await run('setNudge', { job: job(), preset: 'tomorrow' });
  assert.equal(nudges.length, 1);
  t.mock.timers.setTime(nudges[0].at);
  await toolkit.ringNudges();
  await toolkit.ringNudges();
  assert.equal(notices.length, 1);
  await toolkit.openNudge(notices[0]);
  assert.equal(calls.created[0].url, job().canonicalUrl);
  assert.deepEqual((await run('getState')).nudges, []);
});

test('scratchpad survives backup and restore', async () => {
  const source = setup();
  await source.run('saveScratch', { text: 'Follow up tomorrow' });
  const data = await source.run('makeBackup');
  const target = setup();
  await target.run('restoreBackup', { text: data.text });
  assert.equal((await target.run('getState')).scratch, 'Follow up tomorrow');
});

test('tools:clearHistory forgets one posting or all of them', async () => {
  const { run, storage } = setup({
    storage: {
      [HISTORY_KEY]: [
        { url: 'https://acme.com/jobs/1', title: 'Staff Nurse', firstAt: NOW },
        { url: 'https://beta.org/jobs/2', title: 'Chef', firstAt: NOW - DAY },
      ],
    },
  });
  assert.deepEqual(links((await run('getHistory')).history), [
    'https://acme.com/jobs/1',
    'https://beta.org/jobs/2',
  ]);
  const one = await run('clearHistory', { url: 'https://acme.com/jobs/1' });
  assert.equal(one.ok, true);
  assert.deepEqual(links(one.history), ['https://beta.org/jobs/2']);
  assert.deepEqual(storage[HISTORY_KEY], one.history);
  assert.deepEqual((await run('getHistory')).history, one.history);
  assert.deepEqual(await run('clearHistory'), { ok: true, history: [] });
  assert.deepEqual(storage[HISTORY_KEY], []);
  assert.deepEqual(await run('getHistory'), { ok: true, history: [] });
});

test('tools:setPrefs changes only what it is given', async () => {
  const { run, storage } = setup();
  const usual = companionKit.normalizeToolPrefs();
  const first = await run('setPrefs', {
    prefs: { words: 'Senior, clearance', board: { on: true } },
  });
  assert.deepEqual(first, {
    ok: true,
    prefs: { ...usual, words: ['senior', 'clearance'], board: { ...usual.board, on: true } },
  });
  const second = await run('setPrefs', {
    prefs: { history: false, quietDays: 30, board: { mode: 'hide', opened: true } },
  });
  assert.deepEqual(second.prefs, {
    ...first.prefs,
    history: false,
    quietDays: 30,
    board: { ...first.prefs.board, mode: 'hide', opened: true },
  });
  assert.deepEqual(storage[TOOL_PREFS_KEY], second.prefs);
  assert.deepEqual((await run('setPrefs', { prefs: 'nonsense' })).prefs, second.prefs);
  assert.deepEqual((await run('getState')).prefs, second.prefs);
});

test('tools:addLater, removeLater and openLater manage the jobs kept for later', async (t) => {
  fixClock(t);
  const { run, storage, calls } = setup();
  const added = await run('addLater', {
    items: [
      { url: 'https://www.acme.com/jobs/1?utm_source=x', title: 'Staff Nurse', company: 'Acme' },
      { url: 'https://beta.org/jobs/2', title: 'Chef' },
      { url: 'https://acme.com/jobs/1' },
    ],
  });
  assert.deepEqual(added, {
    ok: true,
    added: 2,
    later: [
      {
        url: 'https://acme.com/jobs/1',
        title: 'Staff Nurse',
        company: 'Acme',
        host: 'acme.com',
        addedAt: NOW,
      },
      {
        url: 'https://beta.org/jobs/2',
        title: 'Chef',
        company: '',
        host: 'beta.org',
        addedAt: NOW,
      },
    ],
  });
  assert.deepEqual(storage[LATER_KEY], added.later);
  const repeat = await run('addLater', { items: { url: 'https://beta.org/jobs/2#apply' } });
  assert.deepEqual([repeat.added, repeat.later], [0, added.later]);
  assert.deepEqual(await run('openLater', { url: 'https://beta.org/jobs/2' }), {
    ok: true,
    opened: 1,
  });
  assert.deepEqual(calls.created, [{ url: 'https://beta.org/jobs/2', active: true }]);
  assert.equal(storage[LATER_KEY].length, 2);
  const removed = await run('removeLater', { url: 'https://beta.org/jobs/2' });
  assert.deepEqual([removed.ok, links(removed.later)], [true, ['https://acme.com/jobs/1']]);
  assert.deepEqual(storage[LATER_KEY], removed.later);
  await assert.rejects(
    run('openLater', { url: 'https://beta.org/jobs/2' }),
    /no longer kept for later/,
  );
  assert.equal(calls.created.length, 1);
});

test('tools:openLater opens up to twelve kept jobs behind the current tab', async () => {
  const later = Array.from({ length: 14 }, (_, index) => ({
    url: `https://acme.com/jobs/${index}`,
    title: `Job ${index}`,
    addedAt: NOW - index * MINUTE,
  }));
  const { run, calls } = setup({ storage: { [LATER_KEY]: later } });
  assert.deepEqual(await run('openLater', { all: true }), { ok: true, opened: 12 });
  assert.deepEqual(links(calls.created), links(later.slice(0, 12)));
  assert.ok(calls.created.every(({ active }) => active === false));
  await assert.rejects(setup().run('openLater', { all: true }), /no longer kept for later/);
});

test('tools:parkTabs keeps the chosen job tabs for later and closes them', async () => {
  const pages = [
    { id: 1, url: 'https://www.acme.com/jobs/1?utm_source=x', title: 'Staff Nurse | Acme' },
    { id: 2, url: 'https://beta.org/jobs/2', title: 'Chef' },
    { id: 3, url: 'https://gamma.io/jobs/3', title: 'Driver' },
  ];
  const { run, calls, storage } = setup({ pages });
  const some = await run('parkTabs', { tabIds: ['1', 3, 99] });
  assert.deepEqual([some.ok, some.added, some.closed], [true, 2, 2]);
  assert.deepEqual(
    some.later.map(({ url, title }) => [url, title]),
    [
      ['https://acme.com/jobs/1', 'Staff Nurse | Acme'],
      ['https://gamma.io/jobs/3', 'Driver'],
    ],
  );
  assert.deepEqual(calls.closed, [1, 3]);
  const rest = await run('parkTabs');
  assert.deepEqual([rest.added, rest.closed], [1, 3]);
  assert.deepEqual(calls.closed, [1, 3, 1, 2, 3]);
  assert.deepEqual(links(storage[LATER_KEY]), [
    'https://beta.org/jobs/2',
    'https://acme.com/jobs/1',
    'https://gamma.io/jobs/3',
  ]);
  await assert.rejects(run('parkTabs', { tabIds: [99] }), /No job pages are open to keep/);
  await assert.rejects(setup().run('parkTabs'), /No job pages are open to keep for later/);
});

test('tools:parkTabs takes forty tabs at a time and keeps them when a tab will not close', async () => {
  const pages = Array.from({ length: 45 }, (_, index) => ({
    id: index + 1,
    url: `https://acme.com/jobs/${index + 1}`,
    title: `Job ${index + 1}`,
  }));
  const { run, calls } = setup({ pages });
  const parked = await run('parkTabs');
  assert.deepEqual([parked.added, parked.closed, parked.later.length], [40, 40, 40]);
  assert.equal(calls.closed.at(-1), 40);
  const stuck = setup({ pages: pages.slice(0, 2), failClose: true });
  const kept = await stuck.run('parkTabs');
  assert.deepEqual([kept.added, stuck.storage[LATER_KEY].length], [2, 2]);
  assert.deepEqual([kept.kept, kept.closed], [2, 0]);
});

test('tools:parkTabs leaves a window open when it holds nothing but the closed jobs', async () => {
  const page = (id) => ({ id, url: `https://acme.com/jobs/${id}`, title: `Job ${id}` });
  const { run, calls } = setup({ pages: [page(1), page(2), page(3)] , api: {
    tabs: {
      query: async () => [
        { id: 1, windowId: 10 },
        { id: 2, windowId: 10 },
        { id: 3, windowId: 20 },
        { id: 4, windowId: 20 },
      ],
      create: async (options) => void order.push(['create', options.windowId]),
      remove: async (ids) => void order.push(['remove', ...ids]),
    },
  } });
  const order = [];
  void calls;
  await run('parkTabs');
  assert.deepEqual(order, [['create', 10], ['remove', 1, 2, 3]]);
});

test('a full later list says that its oldest job was removed', async () => {
  const later = Array.from({ length: 200 }, (_, index) => ({
    url: `https://acme.com/jobs/${index}`,
    title: `Job ${index}`,
    addedAt: Date.now() - index * MINUTE,
  }));
  const { run } = setup({ storage: { [LATER_KEY]: later } });
  const result = await run('addLater', { items: [{ url: 'https://acme.com/jobs/new', title: 'New' }] });
  assert.deepEqual([result.added, result.dropped, result.later.length], [1, 1, 200]);
});

test('a reminder Chrome refuses to show neither repeats nor stops the next one', async () => {
  const shown = [];
  const nudge = (id) => ({ id, url: `https://acme.com/jobs/${id}`, title: `Job ${id}`, at: Date.now() - MINUTE });
  const { toolkit, storage } = setup({
    storage: { linearJobNudgesV1: [nudge('a'), nudge('b')] },
    api: {
      notifications: {
        create: async (_id, options) => {
          shown.push(options.message);
          if (shown.length === 1) throw new Error('refused');
        },
      },
    },
  });
  await toolkit.ringNudges();
  await toolkit.ringNudges();
  assert.equal(shown.length, 2);
  assert.ok(storage.linearJobNudgesV1.every((item) => item.fired));
});

test('a clicked reminder opens a window when the browser has none', async () => {
  const opened = [];
  const { toolkit } = setup({
    storage: { linearJobNudgesV1: [{ id: 'a', url: 'https://acme.com/jobs/1', title: 'Job', at: Date.now() - 1 }] },
    api: {
      tabs: {
        create: async () => {
          throw new Error('No current window');
        },
        query: async () => [],
      },
      windows: { create: async ({ url }) => (opened.push(url), { tabs: [{ id: 1 }] }) },
    },
  });
  const [item] = (await toolkit.handle({ action: 'tools:getState' })).nudges;
  await toolkit.openNudge(`linear-job-nudge:${item.id}`);
  assert.deepEqual(opened, ['https://acme.com/jobs/1']);
});

test('a snippet that could not be typed says why', async () => {
  const stored = { [SNIPPETS_KEY]: [{ id: 'hi', name: 'Hi', text: 'Hello' }] };
  const click = (result) =>
    setup({ storage: stored, api: { scripting: { executeScript: async () => [{ result }] } } }).toolkit
      .handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:hi` }, { id: 5, url: 'https://acme.com/jobs/1' });
  assert.match((await click('full')).notice, /box is full/);
  assert.match((await click(false)).notice, /Click in the text box first/);
});

test('tools:keepCopy and dropCopy keep one copy of a posting', async (t) => {
  fixClock(t);
  const { run, storage } = setup();
  const { ok, copy } = await run('keepCopy', { job: job() });
  assert.equal(ok, true);
  assert.deepEqual(
    { ...copy, mark: '' },
    {
      url: 'https://acme.com/jobs/1',
      title: 'Staff Nurse',
      company: 'Acme Health',
      location: 'Leeds',
      pay: '',
      text: 'About the role\nYou will lead the ward.\nBenefits\n27 days holiday',
      mark: '',
      savedAt: NOW,
    },
  );
  assert.deepEqual(storage[COPIES_KEY], [copy]);
  assert.deepEqual((await run('getState', { job: job() })).copy, copy);
  t.mock.timers.setTime(NOW + DAY);
  const changed = await run('keepCopy', { job: job({ description: 'A new text for the role' }) });
  assert.deepEqual(storage[COPIES_KEY], [changed.copy]);
  assert.deepEqual(
    [changed.copy.savedAt, changed.copy.text],
    [NOW + DAY, 'A new text for the role'],
  );
  await run('keepCopy', { job: job({ canonicalUrl: 'https://beta.org/jobs/2' }) });
  assert.equal(storage[COPIES_KEY].length, 2);
  await assert.rejects(run('keepCopy', { job: job({ description: '' }) }), /no posting text/);
  await assert.rejects(run('keepCopy', {}), /no posting text to keep/);
  assert.deepEqual(await run('dropCopy', { url: 'https://acme.com/jobs/1' }), {
    ok: true,
    copy: null,
  });
  assert.deepEqual(links(storage[COPIES_KEY]), ['https://beta.org/jobs/2']);
  assert.equal((await run('getState', { job: job() })).copy, null);
});

test('tools:setStep ticks a step for one job, by the member’s own steps', async (t) => {
  fixClock(t);
  const { run, storage } = setup();
  const ticked = await run('setStep', { job: job(), id: 'tailor-my-resume', done: true });
  assert.deepEqual([ticked.ok, ticked.checklist.label], [true, '1 of 6 done']);
  assert.deepEqual(
    ticked.checklist.items.filter(({ done }) => done).map(({ label }) => label),
    ['Tailor my résumé'],
  );
  assert.deepEqual(storage[CHECKLISTS_KEY], {
    'https://acme.com/jobs/1': { done: ['tailor-my-resume'], at: NOW },
  });
  const cleared = await run('setStep', { job: job(), id: 'tailor-my-resume', done: false });
  assert.equal(cleared.checklist.label, '0 of 6 done');
  assert.deepEqual(storage[CHECKLISTS_KEY], {});
  await run('setPrefs', { prefs: { steps: ['Read it', 'Apply'] } });
  const own = await run('setStep', { job: job(), id: 'apply', done: true });
  assert.deepEqual(own.checklist, {
    items: [
      { id: 'read-it', label: 'Read it', done: false },
      { id: 'apply', label: 'Apply', done: true },
    ],
    done: 1,
    total: 2,
    label: '1 of 2 done',
  });
  const other = await run('getState', { job: job({ canonicalUrl: 'https://beta.org/jobs/2' }) });
  assert.equal(other.checklist.label, '0 of 2 done');
});

test('tools:saveStories replaces the stories with a tidy list', async () => {
  const { run, storage } = setup({ storage: { [STORIES_KEY]: [{ id: 'old', title: 'Old one' }] } });
  const saved = await run('saveStories', {
    stories: [
      { id: 'launch', title: ' Saved  the launch ', situation: 'Late', action: 'Cut scope' },
      { id: 'blank', title: '' },
      'story',
    ],
  });
  assert.deepEqual(saved, {
    ok: true,
    stories: [
      {
        id: 'launch',
        title: 'Saved the launch',
        situation: 'Late',
        task: '',
        action: 'Cut scope',
        result: '',
      },
    ],
  });
  assert.deepEqual(storage[STORIES_KEY], saved.stories);
  assert.deepEqual((await run('getState')).stories, saved.stories);
  assert.deepEqual(await run('saveStories', {}), { ok: true, stories: [] });
});

test('tools:saveSnippets saves the snippets and rebuilds the right-click menu', async () => {
  const { run, toolkit, calls, storage } = setup();
  toolkit.setupMenus();
  await flush();
  assert.deepEqual(
    calls.menus.map(({ id }) => id),
    [SNIPPET_MENU, ...companionKit.DEFAULT_SNIPPETS.map(({ id }) => `${SNIPPET_MENU}:${id}`)],
  );
  const saved = await run('saveSnippets', {
    snippets: [
      { id: 'hi', name: ' Say hi ', text: 'Hi {recruiter}' },
      { id: 'bye', name: 'Bye', text: 'Goodbye' },
      { id: 'blank', name: 'Blank', text: '' },
    ],
  });
  assert.deepEqual(saved, {
    ok: true,
    snippets: [
      { id: 'hi', name: 'Say hi', text: 'Hi {recruiter}' },
      { id: 'bye', name: 'Bye', text: 'Goodbye' },
    ],
  });
  assert.deepEqual(storage[SNIPPETS_KEY], saved.snippets);
  await flush();
  assert.deepEqual(calls.menus, [
    { id: SNIPPET_MENU, title: 'Insert a snippet', contexts: ['editable'] },
    { id: `${SNIPPET_MENU}:hi`, parentId: SNIPPET_MENU, title: 'Say hi', contexts: ['editable'] },
    { id: `${SNIPPET_MENU}:bye`, parentId: SNIPPET_MENU, title: 'Bye', contexts: ['editable'] },
  ]);
  assert.equal(calls.menuResets, 2);
  assert.deepEqual((await run('getState')).snippets, saved.snippets);
  const many = Array.from({ length: 15 }, (_, index) => ({
    id: `s${index}`,
    name: `Snippet ${index}`,
    text: 'Text',
  }));
  await run('saveSnippets', { snippets: many });
  await flush();
  assert.equal(calls.menus.length, 13);
  assert.deepEqual(await run('saveSnippets', { snippets: [] }), { ok: true, snippets: [] });
  await flush();
  assert.deepEqual(calls.menus, []);
  assert.deepEqual((await run('getState')).snippets, []);
});

test('setupMenus does nothing in a browser without context menus', async () => {
  const { toolkit, run } = setup({ api: { contextMenus: undefined } });
  toolkit.setupMenus();
  const saved = await run('saveSnippets', { snippets: [{ id: 'hi', name: 'Hi', text: 'Hi' }] });
  await flush();
  assert.equal(saved.snippets.length, 1);
});

test('tools:startSprint sets the timer and finishSprint reports how it went', async (t) => {
  fixClock(t);
  const applied = (minutes) => ({
    key: `job-${minutes}`,
    status: 'applied',
    at: new Date(NOW + minutes * MINUTE).toISOString(),
  });
  const { run, toolkit, calls, storage } = setup({ storage: { [ACTIVITY_KEY]: [applied(-5)] } });
  const started = await run('startSprint', { minutes: 30, target: 2 });
  assert.deepEqual(storage[SPRINT_KEY], {
    startedAt: NOW,
    minutes: 30,
    target: 2,
    endsAt: NOW + 30 * MINUTE,
  });
  assert.deepEqual(calls.alarms.get(SPRINT_ALARM), { when: NOW + 30 * MINUTE });
  assert.deepEqual(
    [started.ok, started.sprint.running, started.sprint.label],
    [true, true, '30:00 left · 0 of 2 sent'],
  );
  storage[ACTIVITY_KEY].push(applied(5));
  t.mock.timers.setTime(NOW + 10 * MINUTE);
  assert.equal((await run('getState')).sprint.label, '20:00 left · 1 of 2 sent');
  storage[ACTIVITY_KEY].push(applied(20));
  t.mock.timers.setTime(NOW + 30 * MINUTE + 1000);
  await toolkit.finishSprint();
  assert.deepEqual(calls.notices, [
    [
      SPRINT_ALARM,
      {
        type: 'basic',
        iconUrl: 'chrome-extension://companion/icons/icon128.png',
        title: 'Sprint done. Target reached',
        message: 'You sent 2 of 2 applications.',
        priority: 1,
      },
    ],
  ]);
  assert.equal((await run('getState')).sprint.label, 'Sprint over · 2 of 2 sent');
});

test('finishSprint says so when the target was missed, for one application or several', async (t) => {
  fixClock(t);
  const notice = async (target) => {
    const { run, toolkit, calls } = setup();
    const { sprint } = await run('startSprint', { target });
    t.mock.timers.setTime(sprint.endsAt);
    await toolkit.finishSprint();
    t.mock.timers.setTime(NOW);
    return [sprint.endsAt - NOW, calls.notices[0][1].title, calls.notices[0][1].message];
  };
  assert.deepEqual(await notice(3), [25 * MINUTE, 'Sprint done', 'You sent 0 of 3 applications.']);
  assert.deepEqual(await notice(1), [25 * MINUTE, 'Sprint done', 'You sent 0 of 1 application.']);
});

test('tools:stopSprint clears the timer, and its alarm then says nothing', async (t) => {
  fixClock(t);
  const { run, toolkit, calls, storage } = setup();
  await run('startSprint', {});
  assert.equal(calls.alarms.has(SPRINT_ALARM), true);
  assert.deepEqual(await run('stopSprint'), { ok: true, sprint: SPRINT_OFF });
  assert.equal(SPRINT_KEY in storage, false);
  assert.equal(calls.alarms.has(SPRINT_ALARM), false);
  await toolkit.finishSprint();
  assert.deepEqual(calls.notices, []);
  assert.deepEqual((await run('getState')).sprint, SPRINT_OFF);
});

test('tools:getStats reads the search numbers from the activity log', async (t) => {
  fixClock(t);
  const on = (day, hour = 10) => new Date(2031, 5, day, hour).toISOString();
  const { run } = setup({
    storage: {
      [ACTIVITY_KEY]: [
        { key: 'a', status: 'applied', at: on(3) },
        { key: 'a', status: 'interviewing', at: on(7) },
        { key: 'b', status: 'applied', at: on(3, 11) },
        { key: 'c', status: 'applied', at: on(10) },
        { key: 'd', status: 'saved', at: on(11) },
      ],
    },
  });
  const { ok, stats } = await run('getStats');
  assert.equal(ok, true);
  assert.deepEqual(
    stats.weeks.map(({ count }) => count),
    [0, 0, 0, 0, 0, 0, 2, 1],
  );
  assert.deepEqual(
    stats.funnel.map(({ stage, count }) => [stage, count]),
    [
      ['saved', 4],
      ['applied', 3],
      ['interviewing', 1],
      ['offer', 0],
    ],
  );
  assert.deepEqual(
    [stats.applied, stats.replyRate, stats.replyDays, stats.bestDay, stats.perWeek, stats.empty],
    [3, 33, 4, 'Tuesday', 1.5, false],
  );
  assert.equal((await setup().run('getStats')).stats.empty, true);
});

test('tools:getQuiet lists applications still shown as applied that have gone quiet', async (t) => {
  fixClock(t);
  const ago = (days) => new Date(NOW - days * DAY).toISOString();
  const pipeline = [
    {
      id: 'a1',
      jobTitle: 'Staff Nurse',
      jobCompany: 'Acme Health',
      canonicalUrl: 'https://acme.com/jobs/1',
      status: 'applied',
      appliedAt: ago(30),
      updatedAt: ago(2),
    },
    {
      id: 'a2',
      job: { title: 'Chef', company: 'Beta', applyUrl: 'https://beta.org/jobs/2' },
      status: 'applied',
      updatedAt: ago(40),
    },
    {
      id: 'a3',
      title: 'Driver',
      company: 'Gamma',
      sourceUrl: 'https://gamma.io/jobs/3',
      status: 'applied',
      appliedAt: ago(5),
    },
    { id: 'a4', title: 'Porter', status: 'interviewing', appliedAt: ago(60) },
  ];
  const { run, calls } = setup({ pipeline });
  const quiet = await run('getQuiet');
  assert.deepEqual(calls.listed, [{ status: 'applied', limit: 50 }]);
  assert.deepEqual([quiet.ok, quiet.connected, quiet.days], [true, true, 21]);
  assert.deepEqual(quiet.items, [
    {
      id: 'a2',
      title: 'Chef',
      company: 'Beta',
      url: 'https://beta.org/jobs/2',
      status: 'applied',
      at: NOW - 40 * DAY,
      days: 40,
    },
    {
      id: 'a1',
      title: 'Staff Nurse',
      company: 'Acme Health',
      url: 'https://acme.com/jobs/1',
      status: 'applied',
      at: NOW - 30 * DAY,
      days: 30,
    },
  ]);
  await run('setPrefs', { prefs: { quietDays: 35 } });
  const fewer = await run('getQuiet');
  assert.deepEqual([fewer.days, fewer.items.map(({ id }) => id)], [35, ['a2']]);
  const offline = setup({ settings: { connectionToken: '' }, pipeline });
  assert.deepEqual(await offline.run('getQuiet'), {
    ok: true,
    connected: false,
    items: [],
    days: 21,
  });
  assert.deepEqual(offline.calls.listed, []);
  const empty = setup({ listPipelineItems: async () => ({}) });
  assert.deepEqual(await empty.run('getQuiet'), { ok: true, connected: true, items: [], days: 21 });
});

test('tools:markQuiet moves the chosen applications to No response through the queue', async () => {
  const settings = { connectionToken: 'token', apiBaseUrl: 'https://jobs.test' };
  const { run, calls } = setup({ settings });
  const items = [
    { id: 'a2', title: 'Chef', company: 'Beta', url: 'https://beta.org/jobs/2', days: 40 },
    { id: 7, title: 'Staff Nurse', company: 'Acme Health', url: 'https://acme.com/jobs/1' },
    { title: 'No id' },
    'a9',
  ];
  assert.deepEqual(await run('markQuiet', { items }), { ok: true, marked: 2, queued: true });
  assert.deepEqual(calls.patches, [
    [
      {
        applicationId: 'a2',
        canonicalUrl: 'https://beta.org/jobs/2',
        title: 'Chef',
        company: 'Beta',
      },
      { status: 'no_response' },
      settings,
    ],
    [
      {
        applicationId: '7',
        canonicalUrl: 'https://acme.com/jobs/1',
        title: 'Staff Nurse',
        company: 'Acme Health',
      },
      { status: 'no_response' },
      settings,
    ],
  ]);
  assert.deepEqual(
    calls.settled.map(({ payload }) => payload.applicationId),
    ['7'],
  );
  await assert.rejects(run('markQuiet', { items: [{ title: 'No id' }] }), /Pick at least one/);
  await assert.rejects(run('markQuiet', {}), /Pick at least one application/);
  assert.equal(calls.patches.length, 2);
});

test('tools:markQuiet marks fifty at most and says when nothing is left waiting', async () => {
  const patched = [];
  const { run } = setup({
    applicationSync: {
      enqueuePatch: async (target) => patched.push(target.applicationId),
      settleAfterEnqueue: async () => ({ queued: false, synced: true }),
    },
  });
  const items = Array.from({ length: 60 }, (_, index) => ({ id: `a${index}`, title: 'Job' }));
  assert.deepEqual(await run('markQuiet', { items }), { ok: true, marked: 50, queued: false });
  assert.deepEqual([patched.length, patched.at(-1)], [50, 'a49']);
});

test('tools:makeBackup and restoreBackup carry the kept data to another browser', async (t) => {
  fixClock(t, Date.UTC(2031, 5, 11, 20));
  const kept = {
    [HISTORY_KEY]: companionKit.normalizeHistory([
      { url: 'https://acme.com/jobs/1', title: 'Staff Nurse', firstAt: NOW - DAY },
    ]),
    [LATER_KEY]: companionKit.normalizeLater([
      { url: 'https://beta.org/jobs/2', title: 'Chef', addedAt: NOW },
    ]),
    [COPIES_KEY]: [companionKit.makeCopy(job(), NOW)],
    [CHECKLISTS_KEY]: { 'https://acme.com/jobs/1': { done: ['apply'], at: NOW } },
    [STORIES_KEY]: companionKit.normalizeStories([{ id: 'launch', title: 'Saved the launch' }]),
    [SNIPPETS_KEY]: [{ id: 'hi', name: 'Say hi', text: 'Hi {recruiter}' }],
    [TOOL_PREFS_KEY]: companionKit.normalizeToolPrefs({ words: ['senior'], board: { on: true } }),
    [WEEKLY_GOAL_KEY]: 12,
    [ACTIVITY_KEY]: [{ key: 'a', status: 'applied', at: new Date(NOW).toISOString() }],
  };
  const source = setup({
    storage: {
      ...structuredClone(kept),
      [SPRINT_KEY]: { startedAt: NOW, minutes: 25, target: 3 },
      linearJobSettings: { connectionToken: 'secret-token' },
    },
  });
  const backup = await source.run('makeBackup');
  assert.deepEqual([backup.ok, backup.name], [true, 'job-companion-backup-2031-06-11.json']);
  assert.deepEqual(JSON.parse(backup.text), {
    app: 'job-companion',
    format: 1,
    version: '0.11.0',
    savedAt: '2031-06-11T20:00:00.000Z',
    data: kept,
  });
  assert.equal(backup.text.includes('secret-token'), false);
  const target = setup();
  assert.deepEqual(await target.run('restoreBackup', { text: backup.text }), {
    ok: true,
    parts: 9,
    savedAt: '2031-06-11T20:00:00.000Z',
  });
  assert.deepEqual(target.storage, kept);
  assert.equal(target.calls.restored, 1);
  await flush();
  assert.deepEqual(
    target.calls.menus.map(({ id }) => id),
    [SNIPPET_MENU, `${SNIPPET_MENU}:hi`],
  );
  assert.equal((await target.run('makeBackup')).text, backup.text);
});

test('tools:restoreBackup checks every part again and turns away other files', async () => {
  const later = [{ url: 'https://beta.org/jobs/2', title: 'Chef', addedAt: NOW }];
  const { run, storage, calls } = setup({
    storage: { [LATER_KEY]: later },
    afterRestore: async () => {
      throw new Error('No reminder to set');
    },
  });
  const file = (data) =>
    JSON.stringify({ app: 'job-companion', format: 1, savedAt: 'whenever', data });
  const restored = await run('restoreBackup', {
    text: file({
      [HISTORY_KEY]: [
        { url: 'https://acme.com/jobs/1', title: 'Staff Nurse', firstAt: NOW },
        { url: 'javascript:alert(1)', title: 'Not a page', firstAt: NOW },
        'junk',
      ],
      [TOOL_PREFS_KEY]: { quietDays: 9999, board: { on: 'yes', mode: 'explode' } },
      [WEEKLY_GOAL_KEY]: 100_000,
      [SPRINT_KEY]: { startedAt: NOW, minutes: 25, target: 3 },
      linearJobSettings: { connectionToken: 'someone-else' },
    }),
  });
  assert.deepEqual(restored, { ok: true, parts: 3, savedAt: '' });
  assert.deepEqual(
    Object.keys(storage).sort(),
    [HISTORY_KEY, LATER_KEY, TOOL_PREFS_KEY, WEEKLY_GOAL_KEY].sort(),
  );
  assert.deepEqual(links(storage[HISTORY_KEY]), ['https://acme.com/jobs/1']);
  assert.deepEqual(storage[LATER_KEY], later);
  assert.deepEqual(storage[TOOL_PREFS_KEY], companionKit.normalizeToolPrefs());
  assert.equal(storage[WEEKLY_GOAL_KEY], companionKit.DEFAULT_WEEKLY_GOAL);
  const before = structuredClone(storage);
  const other = JSON.stringify({ app: 'other-app', format: 1, data: { [HISTORY_KEY]: [] } });
  await assert.rejects(run('restoreBackup', { text: other }), /not a Companion backup/);
  await assert.rejects(run('restoreBackup', { text: 'title,company' }), /not a Companion backup/);
  await assert.rejects(run('restoreBackup', { text: '' }), /That file is empty/);
  await assert.rejects(run('restoreBackup', {}), /That file is empty/);
  await assert.rejects(
    run('restoreBackup', { text: file({ linearJobSettings: {}, [HISTORY_KEY]: 'all of it' }) }),
    /nothing Companion can restore/,
  );
  assert.deepEqual(storage, before);
  assert.equal(calls.menuResets, 1);
});

const listed = {
  applied: 'https://www.acme.com/jobs/1?utm_source=board',
  opened: 'https://acme.com/jobs/2',
  skipped: 'https://beta.org/jobs/3',
  word: 'https://gamma.io/jobs/4',
  plain: 'https://gamma.io/jobs/5',
  bare: 'https://gamma.io/jobs/6',
};
const cards = new Map([
  ['https://acme.com/jobs/1', { title: 'Staff Nurse', company: 'Acme Health' }],
  ['https://acme.com/jobs/2', { title: 'Night Nurse', company: 'Acme Health' }],
  ['https://beta.org/jobs/3', { title: 'Chef', company: 'Beta Foods Ltd' }],
  ['https://gamma.io/jobs/4', { title: 'Senior Driver', company: 'Gamma' }],
  ['https://gamma.io/jobs/5', { title: 'Driver', company: 'Gamma' }],
]);
const statuses = {
  'https://acme.com/jobs/1': { status: 'applied', title: 'Staff Nurse', company: 'Acme Health' },
  'https://gamma.io/jobs/5': { status: 'saved', title: 'Driver', company: 'Gamma' },
  'https://gamma.io/jobs/6': { status: 'saved', title: 'Senior Porter', company: 'Gamma' },
};
const board = (prefs, overrides) =>
  setup({
    storage: {
      [TOOL_PREFS_KEY]: prefs,
      [HISTORY_KEY]: [{ url: 'https://acme.com/jobs/2', title: 'Night Nurse', firstAt: NOW }],
    },
    skipped: ['Beta Foods'],
    ...overrides,
  });
const verdicts = ({ toolkit }) => toolkit.boardVerdicts(Object.values(listed), cards, statuses);

test('boardVerdicts marks listed jobs applied to, opened, skipped or with a blocked word', async () => {
  const marked = board({ words: ['senior'], board: { on: true, opened: true } });
  assert.deepEqual(await verdicts(marked), {
    [listed.applied]: { mode: 'dim', why: 'Applied' },
    [listed.opened]: { mode: 'dim', why: 'Opened before' },
    [listed.skipped]: { mode: 'dim', why: 'A company you skip' },
    [listed.word]: { mode: 'dim', why: 'Has “senior”' },
    [listed.bare]: { mode: 'dim', why: 'Has “senior”' },
  });
  assert.equal(marked.calls.skippedReads, 1);
  assert.deepEqual(await marked.toolkit.boardVerdicts([], cards, statuses), {});
  assert.deepEqual(await marked.toolkit.boardVerdicts(null, cards, statuses), {});
  assert.deepEqual(await marked.toolkit.boardVerdicts([listed.plain, listed.applied]), {});
});

test('boardVerdicts marks nothing while the board preference is off', async () => {
  const off = board({ words: ['senior'], board: { opened: true } });
  assert.deepEqual(await verdicts(off), {});
  assert.equal(off.calls.skippedReads, 0);
  assert.deepEqual(await verdicts(setup()), {});
  await off.run('setPrefs', { prefs: { board: { on: true } } });
  assert.equal(Object.keys(await verdicts(off)).length, 5);
});

test('boardVerdicts follows each board choice and the way to mark', async () => {
  const hide = board({ words: ['senior'], board: { on: true, mode: 'hide', applied: false } });
  assert.deepEqual(await verdicts(hide), {
    [listed.skipped]: { mode: 'hide', why: 'A company you skip' },
    [listed.word]: { mode: 'hide', why: 'Has “senior”' },
    [listed.bare]: { mode: 'hide', why: 'Has “senior”' },
  });
  const narrow = board({ words: ['senior'], board: { on: true, skipped: false, words: false } });
  assert.deepEqual(await verdicts(narrow), { [listed.applied]: { mode: 'dim', why: 'Applied' } });
  assert.equal(narrow.calls.skippedReads, 0);
  const signedOut = board(
    { board: { on: true } },
    {
      readSkipped: async () => {
        throw new Error('Signed out');
      },
    },
  );
  assert.deepEqual(await verdicts(signedOut), {
    [listed.applied]: { mode: 'dim', why: 'Applied' },
  });
});

test('boardVerdicts knows a posting was opened when its link carries a ref', async () => {
  const prefs = { board: { on: true, opened: true } };
  const { toolkit } = setup({ storage: { [TOOL_PREFS_KEY]: prefs } });
  const link = 'https://acme.com/careers/1?ref=homepage';
  await toolkit.recordVisit(job({ url: link, canonicalUrl: canonicalizeJobUrl(link) }));
  assert.deepEqual(await toolkit.boardVerdicts([link], new Map(), {}), {
    [link]: { mode: 'dim', why: 'Opened before' },
  });
});

test('handleMenuClicked leaves menu entries that are not snippets to others', async () => {
  const { toolkit, calls } = setup({ pageJob: job() });
  const tab = { id: 5, url: 'https://acme.com/jobs/1' };
  const snippet = { menuItemId: `${SNIPPET_MENU}:follow-up` };
  for (const menuItemId of ['linear-job-sidepanel', SNIPPET_MENU, 'snippet:follow-up', '', 42]) {
    assert.equal(await toolkit.handleMenuClicked({ menuItemId }, tab), false, String(menuItemId));
  }
  assert.equal(await toolkit.handleMenuClicked({}, tab), false);
  assert.equal(await toolkit.handleMenuClicked(null, tab), false);
  assert.equal(await toolkit.handleMenuClicked(snippet, null), false);
  assert.equal(await toolkit.handleMenuClicked(snippet, {}), false);
  const deleted = { menuItemId: `${SNIPPET_MENU}:deleted` };
  assert.equal(await toolkit.handleMenuClicked(deleted, tab), true);
  assert.deepEqual([calls.scripts, calls.pageReads], [[], []]);
});

test('handleMenuClicked types the chosen snippet at the cursor, filled in from the job', async () => {
  const text = 'Hi {recruiter}, {name} here about {role} at {company}.';
  const stored = { [SNIPPETS_KEY]: [{ id: 'hi', name: 'Say hi', text }] };
  const profile = { profileSummary: { fullName: 'Jane Doe' } };
  const { toolkit, calls } = setup({
    storage: stored,
    pageJob: job({ contacts: [{ name: 'Sam Smith' }] }),
    bootstrap: profile,
  });
  const tab = { id: 5, url: 'https://acme.com/jobs/1' };
  const clicked = { menuItemId: `${SNIPPET_MENU}:hi`, frameId: 3 };
  assert.equal(await toolkit.handleMenuClicked(clicked, tab), true);
  assert.deepEqual(calls.pageReads, [[5, 'https://acme.com/jobs/1']]);
  assert.deepEqual(calls.scripts, [
    {
      target: { tabId: 5, frameIds: [3] },
      func: insertTextAtCursor,
      args: ['Hi Sam, Jane Doe here about Staff Nurse at Acme Health.'],
    },
  ]);
  const plain = setup({ storage: stored });
  const elsewhere = { id: 6, url: 'https://example.com/contact' };
  assert.deepEqual(
    await plain.toolkit.handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:hi` }, elsewhere),
    { notice: 'Inserted. Fill in {recruiter}, {name}, {role}, {company} yourself.' },
  );
  assert.deepEqual(plain.calls.scripts[0].target, { tabId: 6 });
  assert.deepEqual(plain.calls.scripts[0].args, [text]);
  const usual = setup({ pageJob: job(), bootstrap: profile });
  await usual.toolkit.handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:pay`, frameId: 0 }, tab);
  assert.deepEqual(usual.calls.scripts[0].target, { tabId: 5, frameIds: [0] });
  assert.match(usual.calls.scripts[0].args[0], /the range budgeted for the Staff Nurse role\?/);
});
