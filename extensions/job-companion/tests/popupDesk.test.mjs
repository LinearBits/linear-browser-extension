import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { companionKit } from '../background-kit.js';
import { createDesk } from '../background-desk.js';

const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = source('popup.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(([, name]) => ({
  name,
  script: new vm.Script(source(name), { filename: name }),
}));
const tick = () => new Promise(setImmediate);
const settle = async () => {
  for (let turn = 0; turn < 6; turn += 1) await tick();
};
const DAY = 86_400_000;
const job = {
  url: 'https://jobs.test/role',
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme',
  location: 'Berlin, Germany',
  description: 'We are a fast-paced team. You bring 5+ years of experience with React.',
  insights: { skills: ['React', 'Rust'] },
};
const seen = (over) => ({
  key: 'https://jobs.test/other',
  title: 'Designer',
  company: 'Acme',
  host: 'jobs.test',
  lastAt: Date.now() - DAY,
  firstAt: Date.now() - DAY,
  visits: 1,
  ...over,
});

/** The popup with the real desk behind its messages, so the two are tested together. */
async function mount(t, { storage = {}, page = job } = {}) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const opened = [];
  const alarms = new Map();
  const extensionApi = {
    runtime: { getURL: (path) => path },
    storage: {
      onChanged: { addListener() {} },
      local: {
        get: async (keys) =>
          Object.fromEntries([keys].flat().map((key) => [key, structuredClone(storage[key])])),
        set: async (value) => Object.assign(storage, structuredClone(value)),
      },
    },
    alarms: {
      create: async (name, info) => alarms.set(name, info),
      clear: async (name) => alarms.delete(name),
    },
    notifications: { create: async () => {}, clear() {} },
    tabs: { create: async (options) => opened.push(options.url), query: async () => [] },
    contextMenus: { create() {}, remove: async () => {} },
  };
  const desk = createDesk({
    extensionApi,
    companionKit,
    withStorageKeyLock: (_key, task) => task(),
    getActiveTab: async () => ({ id: 1, url: page?.url }),
    readBootstrapCache: async () => null,
    ACTIVITY_KEY: 'linearJobActivityV1',
  });
  const actions = [];
  const context = vm.createContext({
    document,
    location: { href: url },
    navigator: {},
    URL,
    console,
    setTimeout: (run) => setImmediate(run),
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    chrome: {
      tabs: { create: async ({ url: link }) => opened.push(link) },
      storage: { onChanged: { addListener() {} } },
      permissions: { contains: async () => true },
      runtime: {
        onMessage: { addListener() {} },
        async sendMessage(message) {
          actions.push(message.action);
          if (desk.handles(message.action)) {
            try {
              return await desk.handle(message);
            } catch (error) {
              return { ok: false, error: error.message };
            }
          }
          if (message.action === 'getSettings') {
            return {
              ok: true,
              settings: {
                connected: true,
                appBase: 'https://custom.test/jobs',
                apiBase: 'https://custom.test',
              },
            };
          }
          if (message.action === 'inspect') {
            return { ok: true, job: page, status: { status: 'untracked', matchScore: 84 } };
          }
          return { ok: true };
        },
      },
    },
    localStorage: { getItem: () => null, setItem() {} },
  });
  for (const { script } of scripts) script.runInContext(context);
  await settle();
  const click = async (target) => {
    (typeof target === 'string' ? $(target) : target).click();
    await settle();
  };
  return { $, document, storage, opened, alarms, actions, click };
}

test('Home says what it remembers about a job, keeps it for later and sets a reminder', async (t) => {
  const { $, storage, alarms, click } = await mount(t, {
    storage: { linearJobJournalV1: [seen({ status: 'applied' })] },
  });
  assert.equal($('homeJobTitle').textContent, job.title);
  assert.equal($('homeJobMore').hidden, false);
  assert.equal(storage.linearJobJournalV1.length, 2);
  assert.equal(storage.linearJobJournalV1[0].fit, 84);
  assert.equal($('homeMemory').textContent, 'You applied to another job at Acme');

  assert.equal($('homeLater').getAttribute('aria-pressed'), 'false');
  await click('homeLater');
  assert.equal($('homeLater').getAttribute('aria-pressed'), 'true');
  assert.equal(storage.linearJobJournalV1[0].later, true);
  assert.equal($('homeResume').hidden, false);
  assert.match($('homeLaterText').textContent, /^1 /);

  assert.equal($('homeRemindMenu').hidden, true);
  await click('homeRemind');
  assert.equal($('homeRemindMenu').hidden, false);
  assert.equal($('homeRemind').getAttribute('aria-expanded'), 'true');
  const presets = [...$('homeRemindMenu').querySelectorAll('button')];
  assert.deepEqual(
    presets.map((button) => button.textContent),
    companionKit.NUDGE_PRESETS.map(({ label }) => label),
  );
  await click(presets[1]);
  assert.equal($('homeRemindMenu').hidden, true);
  assert.equal(storage.linearJobNudgesV1.length, 1);
  assert.equal(storage.linearJobNudgesV1[0].url, 'https://jobs.test/role');
  assert.equal(alarms.get('linear-job-nudge').when, storage.linearJobNudgesV1[0].at);
  assert.equal($('homeRemind').getAttribute('aria-pressed'), 'true');
  assert.match($('homeNudgeText').textContent, /^Reminder: /);

  await click('homeRemind');
  const off = [...$('homeRemindMenu').querySelectorAll('button')].at(-1);
  assert.equal(off.textContent, 'No reminder');
  await click(off);
  assert.deepEqual(storage.linearJobNudgesV1, []);
  assert.equal($('homeRemind').getAttribute('aria-pressed'), 'false');
});

test('Track shows history by day with its filters, and insights from the same jobs', async (t) => {
  const { $, document, storage, click } = await mount(t, {
    storage: {
      linearJobJournalV1: [
        seen({ status: 'applied', fit: 70, matched: true, missing: ['Rust'] }),
        seen({
          key: 'https://jobs.test/kept',
          title: 'Analyst',
          company: 'Beta',
          later: true,
          lastAt: Date.now() - 2 * DAY,
        }),
      ],
    },
  });
  await click('tab-track');
  assert.equal($('trackWeek').hidden, false);
  assert.equal($('trackHistory').hidden, true);

  await click('trackViewHistory');
  assert.equal($('trackViewHistory').getAttribute('aria-pressed'), 'true');
  assert.equal($('trackWeek').hidden, true);
  assert.equal($('trackHistory').hidden, false);
  const titles = () =>
    [...$('journalList').querySelectorAll('.journal-row strong')].map((node) => node.textContent);
  assert.deepEqual(titles(), ['Product engineer', 'Designer', 'Analyst']);
  assert.deepEqual(
    [...$('journalList').querySelectorAll('h3')].map((node) => node.textContent),
    ['Today', 'Yesterday', companionKit.groupByDay([{ lastAt: Date.now() - 2 * DAY }])[0].label],
  );

  const chips = [...$('journalFilters').querySelectorAll('button')];
  assert.deepEqual(
    chips.map((chip) => chip.textContent),
    ['All 3', 'For later 1', 'Not saved 2', 'Applied 1', 'Reminders'],
  );
  await click(chips[1]);
  assert.deepEqual(titles(), ['Analyst']);
  await click([...$('journalFilters').querySelectorAll('button')][0]);

  $('journalSearch').value = 'designer';
  $('journalSearch').dispatchEvent(new document.defaultView.Event('input'));
  await settle();
  assert.deepEqual(titles(), ['Designer']);
  $('journalSearch').value = '';

  const forget = $('journalList').querySelector('button[aria-label^="Forget"]');
  await click(forget);
  assert.equal(
    storage.linearJobJournalV1.some(({ title }) => title === 'Designer'),
    false,
  );

  await click('trackViewInsights');
  assert.equal($('trackInsights').hidden, false);
  assert.equal($('trackHistory').hidden, true);
  const text = $('trackInsights').textContent;
  assert.match(text, /From seen to offer/);
  assert.match(text, /Where your jobs come from/);
  assert.equal($('trackInsights').querySelectorAll('.heat span').length, 84);

  await click('trackViewWeek');
  assert.equal($('trackWeek').hidden, false);
});

test('Tools opens each tool in a sheet, saves what is ticked, and goes back', async (t) => {
  const { $, document, storage, click } = await mount(t);
  await click('tab-tools');
  assert.equal($('tab-tools').getAttribute('aria-selected'), 'true');
  const tiles = [...$('toolHome').querySelectorAll('.tool-tile')];
  assert.deepEqual(
    tiles.map((tile) => tile.dataset.tool),
    [
      'checklist',
      'decoder',
      'people',
      'questions',
      'snippets',
      'pay',
      'zones',
      'sprint',
      'tabs',
      'scratch',
      'export',
    ],
  );
  assert.ok(tiles.every((tile) => !tile.disabled));

  await click(tiles[0]);
  assert.equal($('toolHome').hidden, true);
  assert.equal($('toolSheet').hidden, false);
  assert.equal($('toolSheetTitle').textContent, 'Checklist');
  assert.equal($('toolSheetMeta').textContent, '0 of 6 done');
  const boxes = [...$('toolSheetBody').querySelectorAll('input[type="checkbox"]')];
  assert.equal(boxes.length, 6);
  boxes[0].checked = true;
  boxes[0].dispatchEvent(new document.defaultView.Event('change'));
  await settle();
  assert.equal($('toolSheetMeta').textContent, '1 of 6 done');
  assert.equal(storage.linearJobChecklistsV1.jobs['https://jobs.test/role'].items[0].done, true);

  await click('toolBack');
  assert.equal($('toolSheet').hidden, true);
  assert.equal($('toolHome').hidden, false);

  for (const [id, title, expected] of [
    ['decoder', 'Posting decoder', /fast-paced/i],
    ['people', 'People', /LinkedIn/],
    ['questions', 'Practice questions', /Why do you want to be a Product engineer at Acme\?/],
    ['snippets', 'Snippets', /starter/i],
    ['pay', 'Pay calculator', /hour/i],
    ['zones', 'Time zones', /Europe\/Berlin|Berlin/],
    ['sprint', 'Focus sprint', /Start/],
    ['tabs', 'Parked tabs', /Park/],
    ['scratch', 'Scratchpad', /Copy/],
    ['export', 'Export', /spreadsheet/i],
  ]) {
    await click($('toolHome').querySelector(`[data-tool="${id}"]`));
    assert.equal($('toolSheetTitle').textContent, title, id);
    assert.match($('toolSheetBody').textContent, expected, id);
    assert.doesNotMatch($('toolSheetBody').textContent, /\b(?:undefined|null|false|NaN)\b/, id);
    await click('toolBack');
  }

  await click($('toolHome').querySelector('[data-tool="pay"]'));
  await click('tab-home');
  await click('tab-tools');
  assert.equal($('toolSheet').hidden, true);
});

test('Discreet mode blurs through one switch and is remembered', async (t) => {
  const { $, document, storage, click } = await mount(t);
  await click('tab-tools');
  const toggle = () => $('toolHome').querySelector('[role="switch"]');
  assert.equal(toggle().getAttribute('aria-checked'), 'false');
  await click(toggle());
  assert.equal(document.documentElement.dataset.discreet, 'true');
  assert.equal(storage.linearJobToolPrefsV1.discreet, true);
  assert.equal(toggle().getAttribute('aria-checked'), 'true');
  await click(toggle());
  assert.equal(document.documentElement.dataset.discreet, undefined);

  const again = await mount(t, { storage: { linearJobToolPrefsV1: { discreet: true } } });
  assert.equal(again.document.documentElement.dataset.discreet, 'true');
});

test('without a job on the page, the job tools wait and nothing is logged', async (t) => {
  const { $, storage, actions, click } = await mount(t, { page: null });
  assert.equal($('homeJobMore').hidden, true);
  assert.equal(actions.includes('journal:visit'), false);
  assert.equal(storage.linearJobJournalV1, undefined);
  await click('tab-tools');
  const disabled = [...$('toolHome').querySelectorAll('.tool-tile')]
    .filter((tile) => tile.disabled)
    .map((tile) => tile.dataset.tool);
  assert.deepEqual(disabled, ['checklist', 'decoder', 'people', 'questions']);
  assert.match($('toolHome').textContent, /Open a job posting to use these/);
});
