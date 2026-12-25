import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit } from '../background-kit.js';
import { createDesk, DESK_ALARMS } from '../background-desk.js';
import { PRIVILEGED_ACTIONS } from '../background-auth.js';
import {
  ACCOUNT_SCOPED_KEYS,
  ADOPTED_KEYS,
  ARCHIVE_SCOPED_KEYS,
  DEVICE_SITE_KEYS,
} from '../background-constants.js';

const DAY = 86_400_000;
const job = (over = {}) => ({
  url: 'https://jobs.test/role?utm_source=feed',
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme',
  location: 'Remote',
  description: 'Build things.',
  insights: { skills: ['React'] },
  ...over,
});
const settle = () => new Promise(setImmediate);

function setup({
  storage = {},
  activeTab = { id: 7, url: 'https://jobs.test/role' },
  tabs = [],
  script,
} = {}) {
  const calls = {
    alarms: new Map(),
    notices: [],
    cleared: [],
    created: [],
    removed: [],
    groups: [],
    menus: [],
    scripts: [],
  };
  let changed;
  const extensionApi = {
    runtime: { getURL: (path) => `chrome-extension://id/${path}` },
    storage: {
      onChanged: { addListener: (listener) => (changed = listener) },
      local: {
        get: async (keys) =>
          Object.fromEntries([keys].flat().map((key) => [key, structuredClone(storage[key])])),
        set: async (value) => Object.assign(storage, structuredClone(value)),
      },
    },
    alarms: {
      create: async (name, info) => calls.alarms.set(name, info),
      clear: async (name) => calls.alarms.delete(name),
    },
    notifications: {
      create: async (id, options) => calls.notices.push([id, options]),
      clear: (id) => calls.cleared.push(id),
    },
    tabs: {
      query: async () => tabs,
      create: async (options) => {
        calls.created.push(options);
        return { id: 100 + calls.created.length };
      },
      remove: async (ids) => calls.removed.push(ids),
      group: async ({ tabIds }) => {
        calls.groups.push(tabIds);
        return 5;
      },
    },
    tabGroups: { update: async (id, options) => calls.groups.push([id, options]) },
    contextMenus: {
      create: (options, done) => {
        calls.menus.push(options);
        done?.();
      },
      remove: async (id) => {
        calls.menus = calls.menus.filter((menu) => menu.id !== id && menu.parentId !== id);
      },
    },
    scripting: {
      executeScript: async (options) => {
        calls.scripts.push(options);
        if (script) return script(options);
        return [{ result: true }];
      },
    },
  };
  const desk = createDesk({
    extensionApi,
    companionKit,
    withStorageKeyLock: (_key, task) => task(),
    getActiveTab: async () => activeTab,
    readBootstrapCache: async () => ({
      profileSummary: { name: 'Sam Roe', email: 'sam@example.test' },
    }),
    ACTIVITY_KEY: 'linearJobActivityV1',
  });
  const send = (action, message = {}) => desk.handle({ action, ...message });
  return { desk, send, storage, calls, changed: (...args) => changed?.(...args) };
}

test('every desk message is for the extension’s own pages only, and its data follows the account', () => {
  const { desk } = setup();
  const actions = [...PRIVILEGED_ACTIONS].filter((action) => /^(?:journal|tools):/.test(action));
  assert.equal(actions.length, 26);
  for (const action of actions) assert.equal(desk.handles(action), true, action);
  assert.equal(desk.handles('journal:unknown'), false);
  assert.equal(desk.handles('toString'), false);

  const account = [
    'linearJobJournalV1',
    'linearJobNudgesV1',
    'linearJobTabSetsV1',
    'linearJobChecklistsV1',
    'linearJobScratchV1',
    'linearJobSnippetsV1',
  ];
  for (const key of account) {
    assert.ok(ACCOUNT_SCOPED_KEYS.includes(key), key);
    assert.ok(ADOPTED_KEYS.includes(key), key);
    assert.ok(ARCHIVE_SCOPED_KEYS.includes(key), key);
  }
  for (const key of ['linearJobJournalPausedV1', 'linearJobSprintV1', 'linearJobToolPrefsV1']) {
    assert.ok(DEVICE_SITE_KEYS.includes(key), key);
    assert.ok(!ACCOUNT_SCOPED_KEYS.includes(key), key);
  }
  assert.deepEqual(DESK_ALARMS, ['linear-job-nudge', 'linear-job-sprint']);
});

test('a job page is logged once; a private window and a paused journal keep nothing', async () => {
  const { send, storage, desk } = setup();
  const first = await send('journal:visit', {
    job: job(),
    fit: 81,
    status: 'untracked',
    missing: ['Rust'],
  });
  assert.equal(first.ok, true);
  assert.equal(first.isNew, true);
  assert.equal(first.entry.key, 'https://jobs.test/role');
  assert.equal(first.seen, '');
  assert.equal(storage.linearJobJournalV1.length, 1);

  await desk.noteVisit(
    job({
      canonicalUrl: 'https://jobs.test/other',
      url: 'https://jobs.test/other',
      title: 'Designer',
    }),
    {
      status: 'applied',
    },
  );
  const again = await send('journal:visit', { job: job() });
  assert.equal(again.isNew, false);
  assert.equal(again.company.text, 'You applied to another job at Acme');

  const listed = await send('journal:list', { query: 'designer', filter: 'bogus' });
  assert.equal(listed.found, 1);
  assert.deepEqual(listed.counts, { all: 2, later: 0, unsaved: 1, applied: 1 });
  assert.equal(listed.paused, false);

  const home = await send('journal:home', { exceptKey: 'https://jobs.test/role' });
  assert.deepEqual(
    { later: home.later, nudges: home.nudges, recent: home.recent.length, total: home.total },
    {
      later: 0,
      nudges: 0,
      recent: 0,
      total: 2,
    },
  );
  const stats = await send('journal:stats');
  assert.equal(stats.stats.total, 2);
  assert.equal(stats.skills.gaps[0].skill, 'Rust');
  assert.equal(stats.pay, null);

  const hidden = setup({ activeTab: { id: 7, incognito: true } });
  assert.equal((await hidden.send('journal:visit', { job: job() })).entry, null);
  assert.equal(hidden.storage.linearJobJournalV1, undefined);

  assert.deepEqual(await send('journal:setPaused', { paused: true }), { ok: true, paused: true });
  assert.equal(
    (await send('journal:visit', { job: job({ canonicalUrl: 'https://jobs.test/third' }) })).entry,
    null,
  );
  assert.equal((await send('journal:list')).paused, true);
  assert.equal(storage.linearJobJournalV1.length, 2);
});

test('a job is kept for later even when it was never logged, then forgotten or exported', async () => {
  const { send, storage } = setup();
  await assert.rejects(
    send('journal:setLater', { key: 'https://jobs.test/role', later: true }),
    /Open the job first/,
  );

  const kept = await send('journal:setLater', {
    key: 'https://jobs.test/role',
    later: true,
    job: job(),
  });
  assert.deepEqual(kept, { ok: true, later: true, key: 'https://jobs.test/role' });
  assert.equal(storage.linearJobJournalV1[0].later, true);
  assert.equal((await send('journal:home')).later, 1);

  const csv = await send('journal:export', { format: 'csv' });
  assert.match(csv.name, /^job-companion-history-\d{4}-\d\d-\d\d\.csv$/);
  assert.equal(csv.type, 'text/csv');
  assert.match(csv.text, /Product engineer,Acme/);
  const json = await send('journal:export', { format: 'json' });
  assert.match(json.name, /\.json$/);
  const parsed = JSON.parse(json.text);
  assert.equal(parsed.history.length, 1);
  assert.deepEqual(parsed.reminders, []);

  await send('journal:setLater', { key: 'https://jobs.test/role', later: false });
  assert.equal(storage.linearJobJournalV1[0].later, false);
  await send('journal:forget', { key: 'https://jobs.test/role' });
  assert.deepEqual(storage.linearJobJournalV1, []);
  await send('journal:visit', { job: job() });
  await send('journal:clear');
  assert.deepEqual(storage.linearJobJournalV1, []);
});

test('a reminder sets one alarm, rings once, and its click opens the page', async () => {
  const { send, storage, calls, desk } = setup();
  await assert.rejects(
    send('journal:setNudge', { url: 'chrome://settings', preset: 'tomorrow' }),
    /Open the page/,
  );
  await assert.rejects(
    send('journal:setNudge', { url: 'https://jobs.test/role', preset: 'never' }),
    /Open the page/,
  );

  const soon = Date.now() + 60_000;
  const later = Date.now() + 3 * DAY;
  await send('journal:setNudge', { url: 'https://jobs.test/other', title: 'Designer', at: later });
  const set = await send('journal:setNudge', {
    url: 'https://jobs.test/role?utm_source=feed',
    title: 'Product engineer',
    company: 'Acme',
    at: soon,
  });
  assert.equal(set.nudge.url, 'https://jobs.test/role');
  assert.equal(set.nudges.length, 2);
  assert.deepEqual(calls.alarms.get('linear-job-nudge'), { when: soon });
  assert.equal((await send('journal:visit', { job: job() })).nudge.at, soon);

  assert.equal(desk.handleAlarm('some-other-alarm'), false);
  storage.linearJobNudgesV1 = storage.linearJobNudgesV1.map((nudge) =>
    nudge.at === soon ? { ...nudge, at: Date.now() - 1000 } : nudge,
  );
  assert.equal(desk.handleAlarm('linear-job-nudge'), true);
  await settle();
  assert.equal(calls.notices.length, 1);
  const [noticeId, notice] = calls.notices[0];
  assert.match(noticeId, /^linear-job-nudge:/);
  assert.equal(notice.title, 'Back to this job');
  assert.equal(notice.message, 'Product engineer at Acme');
  assert.deepEqual(calls.alarms.get('linear-job-nudge'), { when: later });
  assert.equal((await send('journal:home')).nudges, 1);

  desk.resume();
  await settle();
  assert.equal(calls.notices.length, 1);

  assert.equal(desk.handleNotificationClicked('linear-job-sites'), false);
  assert.equal(desk.handleNotificationClicked(noticeId), true);
  await settle();
  assert.deepEqual(calls.created, [{ url: 'https://jobs.test/role' }]);
  assert.deepEqual(calls.cleared, [noticeId]);
  assert.equal(storage.linearJobNudgesV1.length, 1);

  await send('journal:removeNudge', { url: 'https://jobs.test/other' });
  assert.deepEqual(storage.linearJobNudgesV1, []);
  assert.equal(calls.alarms.has('linear-job-nudge'), false);
});

test('snippets fill the right-click menu and are typed into the field that was clicked', async () => {
  const { send, storage, calls, desk, changed } = setup({
    storage: {
      linearJobJournalV1: [
        {
          key: 'https://jobs.test/role',
          title: 'Product engineer',
          company: 'Acme',
          lastAt: Date.now(),
        },
      ],
    },
  });
  const fresh = await send('tools:get');
  assert.deepEqual(fresh.snippets, []);
  assert.equal(fresh.prefs.discreet, false);
  assert.equal(fresh.checklistTemplate.length, 6);

  const saved = await send('tools:saveSnippets', {
    snippets: [
      { name: 'Why & how', text: 'I want to join {company} as {role}. {salary}' },
      { name: 'Often used', text: 'From {my name}', uses: 4 },
      { name: 'Blank', text: '' },
    ],
  });
  assert.equal(saved.snippets.length, 2);
  await settle();
  assert.deepEqual(
    calls.menus.map(({ title, parentId }) => [title, Boolean(parentId)]),
    [
      ['Insert snippet', false],
      ['Often used', true],
      ['Why && how', true],
    ],
  );
  assert.ok(calls.menus.every(({ contexts }) => contexts.join() === 'editable'));

  const [why, often] = saved.snippets;
  const typed = await send('tools:insertSnippet', { id: why.id });
  assert.deepEqual(typed, { ok: true, inserted: true, missing: ['{salary}'] });
  assert.deepEqual(calls.scripts[0].target, { tabId: 7 });
  assert.deepEqual(calls.scripts[0].args, ['I want to join Acme as Product engineer. {salary}']);
  assert.equal(storage.linearJobSnippetsV1[0].uses, 1);

  assert.equal(await desk.handleMenuClick({ menuItemId: 'linear-job-save' }, { id: 7 }), false);
  const clicked = await desk.handleMenuClick(
    { menuItemId: `linear-job-snippet:${often.id}`, frameId: 3 },
    { id: 9, url: 'https://elsewhere.test/form' },
  );
  assert.equal(clicked, true);
  assert.deepEqual(calls.scripts[1].target, { tabId: 9, frameIds: [3] });
  assert.deepEqual(calls.scripts[1].args, ['From Sam Roe']);
  assert.equal(storage.linearJobSnippetsV1[1].uses, 5);

  await send('tools:countSnippet', { id: why.id });
  assert.equal(storage.linearJobSnippetsV1[0].uses, 2);
  await assert.rejects(send('tools:insertSnippet', { id: 'gone' }), /snippet is gone/);

  const before = calls.menus.length;
  changed({ linearJobSnippetsV1: {} }, 'sync');
  changed({ linearJobSites: {} }, 'local');
  await settle();
  assert.equal(calls.menus.length, before);
  storage.linearJobSnippetsV1 = [];
  changed({ linearJobSnippetsV1: {} }, 'local');
  await settle();
  assert.deepEqual(calls.menus, []);
});

test('a field that was not clicked, or a page Chrome protects, says so instead of typing', async () => {
  const noField = setup({ script: async () => [{ result: false }] });
  const { snippets } = await noField.send('tools:saveSnippets', { snippets: [{ text: 'Hello' }] });
  await assert.rejects(
    noField.send('tools:insertSnippet', { id: snippets[0].id }),
    /Click the field first/,
  );
  assert.equal(noField.storage.linearJobSnippetsV1[0].uses, 0);

  const blocked = setup({
    script: async () => {
      throw new Error('Cannot access a chrome:// URL');
    },
  });
  const made = await blocked.send('tools:saveSnippets', { snippets: [{ text: 'Hello' }] });
  await assert.rejects(
    blocked.send('tools:insertSnippet', { id: made.snippets[0].id }),
    /cannot type on this page/,
  );

  const noTab = setup({ activeTab: null });
  const kept = await noTab.send('tools:saveSnippets', { snippets: [{ text: 'Hello' }] });
  await assert.rejects(
    noTab.send('tools:insertSnippet', { id: kept.snippets[0].id }),
    /Open the page with the form/,
  );
});

test('parking keeps this window’s web pages, closes the others, and opens them again as a group', async () => {
  const tabs = [
    { id: 1, url: 'https://a.test/1', title: 'One', active: true },
    { id: 2, url: 'https://a.test/2', title: 'Two' },
    { id: 3, url: 'chrome://extensions', title: 'Extensions' },
    { id: 4, url: 'https://a.test/secret', title: 'Private', incognito: true },
    { id: 5, url: 'https://a.test/3', title: 'Three' },
  ];
  const { send, storage, calls } = setup({ tabs });
  const parked = await send('tools:parkTabs', { name: 'Monday search', close: true });
  assert.equal(parked.parked, 3);
  assert.equal(parked.sessions[0].name, 'Monday search');
  assert.deepEqual(calls.removed, [[2, 5]]);
  assert.deepEqual(
    storage.linearJobTabSetsV1[0].tabs.map(({ url }) => url),
    ['https://a.test/1', 'https://a.test/2', 'https://a.test/3'],
  );

  const opened = await send('tools:openSession', { id: parked.sessions[0].id });
  assert.equal(opened.opened, 3);
  assert.ok(calls.created.every(({ active }) => active === false));
  assert.deepEqual(calls.groups, [
    [101, 102, 103],
    [5, { title: 'Monday search' }],
  ]);

  await send('tools:parkTabs', { name: '' });
  assert.equal(storage.linearJobTabSetsV1.length, 2);
  assert.equal(calls.removed.length, 1);
  await send('tools:removeSession', { id: parked.sessions[0].id });
  assert.equal(storage.linearJobTabSetsV1.length, 1);
  await assert.rejects(
    send('tools:openSession', { id: parked.sessions[0].id }),
    /set of tabs is gone/,
  );

  const empty = setup({ tabs: [{ id: 3, url: 'chrome://extensions' }] });
  await assert.rejects(empty.send('tools:parkTabs', {}), /No web pages are open/);
});

test('a sprint sets its alarm, and its end logs it and says how many applications went out', async () => {
  const applied = (minutesAgo) => ({
    status: 'applied',
    at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });
  const { send, storage, calls, desk } = setup({ storage: { linearJobActivityV1: [applied(0)] } });
  const started = await send('tools:startSprint', { minutes: 45, goal: 3 });
  assert.equal(started.applied, 1);
  assert.equal(started.sprint.current.goal, 3);
  const { startedAt } = started.sprint.current;
  assert.deepEqual(calls.alarms.get('linear-job-sprint'), { when: startedAt + 45 * 60_000 });
  assert.equal((await send('tools:sprint')).sprint.current.minutes, 45);

  storage.linearJobSprintV1.current.startedAt = Date.now() - 45 * 60_000;
  storage.linearJobActivityV1.push(applied(0), applied(0), {
    status: 'saved',
    at: new Date().toISOString(),
  });
  assert.equal(desk.handleAlarm('linear-job-sprint'), true);
  await settle();
  assert.equal(storage.linearJobSprintV1.current, null);
  assert.deepEqual(
    storage.linearJobSprintV1.log.map(({ minutes, applied: sent }) => [minutes, sent]),
    [[45, 2]],
  );
  assert.equal(calls.notices[0][0], 'linear-job-sprint');
  assert.equal(calls.notices[0][1].message, '45 minutes. 2 of 3 applications sent. Take a break.');
  assert.equal(calls.alarms.has('linear-job-sprint'), false);
  assert.equal(desk.handleNotificationClicked('linear-job-sprint'), true);

  await send('tools:startSprint', { minutes: 25 });
  const stopped = await send('tools:stopSprint');
  assert.equal(stopped.sprint.current, null);
  assert.equal(stopped.sprint.log.length, 1);
  assert.equal(calls.notices.length, 1);
});

test('checklists, the scratchpad and tool settings are saved within their limits', async () => {
  const { send, storage } = setup();
  const key = 'https://jobs.test/role';
  const fresh = await send('tools:getChecklist', { key });
  assert.equal(fresh.saved, false);
  assert.equal(fresh.items.length, 6);

  fresh.items[0].done = true;
  const saved = await send('tools:saveChecklist', {
    key,
    items: fresh.items,
    title: 'Product engineer',
  });
  assert.equal(saved.items[0].done, true);
  const read = await send('tools:getChecklist', { key });
  assert.equal(read.saved, true);
  assert.equal(read.items[0].done, true);

  const template = await send('tools:saveChecklistTemplate', { template: ['Research', 'Apply'] });
  assert.deepEqual(template.template, ['Research', 'Apply']);
  assert.equal(
    (await send('tools:getChecklist', { key: 'https://jobs.test/other' })).items.length,
    2,
  );
  assert.equal((await send('tools:getChecklist', { key })).items.length, 6);

  assert.equal((await send('tools:saveScratch', { text: 'x'.repeat(7000) })).scratch.length, 6000);
  assert.equal(storage.linearJobScratchV1.length, 6000);

  await send('tools:setPrefs', { prefs: { discreet: true } });
  const prefs = await send('tools:setPrefs', { prefs: { zone: 'Europe/London', dayStart: 8 } });
  assert.deepEqual(prefs.prefs, {
    discreet: true,
    zone: 'Europe/London',
    dayStart: 8,
    dayEnd: 17,
    hoursPerWeek: 40,
    weeksPerYear: 52,
  });
  assert.equal((await send('tools:setPrefs', { prefs: 'nonsense' })).prefs.discreet, true);
});
