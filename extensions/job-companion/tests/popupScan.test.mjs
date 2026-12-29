import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';

const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = source('popup.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(
  ([, name]) => new vm.Script(source(name), { filename: name }),
);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const job = {
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme',
  insights: {},
};

async function mount(t, replies = {}) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const timers = new Set();
  const $ = (id) => document.getElementById(id);
  const sent = [];
  const listeners = [];
  const polls = new Map();
  let changed;
  const settings = { connected: true, appBase: 'https://custom.test/jobs', apiBase: 'https://custom.test' };
  const handlers = {
    getSettings: () => ({ settings }),
    inspectJob: () => ({ job }),
    inspect: () => ({ job, status: 'untracked' }),
    ...replies,
  };
  const context = vm.createContext({
    document,
    location: { href: url },
    navigator: {},
    URL,
    console,
    setTimeout: (...args) => {
      const id = setTimeout(...args);
      timers.add(id);
      return id;
    },
    clearTimeout,
    setInterval: (run) => {
      polls.set(polls.size + 1, run);
      return polls.size;
    },
    clearInterval: (id) => polls.delete(id),
    chrome: {
      windows: { getCurrent: async () => ({ id: 3 }) },
      tabs: { create: async () => {} },
      storage: { onChanged: { addListener: (fn) => (changed = fn) } },
      permissions: { contains: async () => true },
      runtime: {
        onMessage: { addListener: (fn) => listeners.push(fn) },
        async sendMessage(message) {
          sent.push(message.action);
          return { ok: true, ...(await handlers[message.action]?.(message)) };
        },
      },
    },
    localStorage: { getItem: () => null, setItem() {} },
  });
  t.after(async () => {
    for (const id of timers) clearTimeout(id);
    await window.happyDOM.close();
  });
  for (const script of scripts) script.runInContext(context);
  const tabUpdated = (message = {}) => {
    for (const listener of listeners)
      listener({ action: 'companion:tabUpdated', tabId: 5, windowId: 3, loading: false, ...message });
  };
  const count = (action) => sent.filter((entry) => entry === action).length;
  return { $, handlers, sent, tabUpdated, count, context, settings, polls, changed: (...args) => changed(...args) };
}

test('a confirmed submission links to the tracker only in the panel that saw that tab', async (t) => {
  const { $, tabUpdated } = await mount(t, { inspect: () => ({ job, tabId: 5, status: 'saved' }) });
  await wait(20);
  const message = { action: 'companion:submissionRecorded', applicationId: 'app-1' };
  tabUpdated({ ...message, tabId: 6 });
  assert.notEqual($('toastAction').textContent, 'Open application');
  tabUpdated(message);
  assert.equal($('toastAction').textContent, 'Open application');
  assert.match($('status').textContent, /Application recorded in Linear Jobs/);
});

test('the job shows at once, and nothing can be saved until its real stage is known', async (t) => {
  const answer = Promise.withResolvers();
  const { $, handlers, count, context } = await mount(t, { inspect: () => answer.promise });
  handlers.markApplied = () => assert.fail('nothing is written while the stage is unknown');
  handlers.save = handlers.markApplied;
  await wait(20);
  assert.equal($('role').textContent, 'Product engineer');
  assert.equal($('scanProgress').hidden, true);
  assert.equal($('jobStatus').textContent, 'Checking…');
  for (const id of ['save', 'applied']) {
    assert.equal($(id).disabled, true, id);
    assert.equal($(id).textContent, 'Checking…', id);
    $(id).click();
  }
  assert.equal($('importAiApply').disabled, true);
  assert.equal($('quickAiApply').disabled, true);
  assert.equal($('statusSelect').disabled, true);
  assert.equal($('nextLabel').textContent, 'Checking your pipeline');
  assert.equal(count('checkDuplicate'), 0);
  assert.equal(await vm.runInContext('globalThis.__applyFinish.markAppliedWithFollowUp(3)', context), null);
  assert.match($('status').textContent, /Still checking your pipeline/);

  answer.resolve({ job, status: { status: 'applied', applicationId: 'app-1' } });
  await wait(20);
  assert.equal($('jobStatus').textContent, 'Applied');
  assert.equal($('applied').textContent, 'Applied');
  assert.equal($('applied').disabled, true);
  assert.equal($('save').textContent, 'Update job details');
  assert.equal($('save').disabled, false);
});

test('a new job can be saved as soon as Linear Jobs has answered', async (t) => {
  const answer = Promise.withResolvers();
  const { $ } = await mount(t, { inspect: () => answer.promise });
  await wait(20);
  assert.equal($('save').disabled, true);
  answer.resolve({ job, status: 'untracked' });
  await wait(20);
  assert.equal($('save').disabled, false);
  assert.equal($('save').textContent, 'Save to pipeline');
  assert.equal($('applied').disabled, false);
  assert.equal($('nextLabel').textContent, 'Save this role');
});

test('a failed or late first answer never leaves a job armed or stuck on Checking', async (t) => {
  const answer = Promise.withResolvers();
  const { $, handlers, tabUpdated } = await mount(t, { inspect: () => answer.promise });
  await wait(20);
  answer.reject(new Error('Storage is unavailable.'));
  await wait(20);
  assert.equal($('save').disabled, true);
  assert.notEqual($('role').textContent, 'Product engineer');
  assert.notEqual($('save').textContent, 'Checking…');

  // The quick answer arrives after the full one.
  const early = Promise.withResolvers();
  handlers.inspectJob = () => early.promise;
  handlers.inspect = () => ({ job, status: 'saved' });
  tabUpdated();
  await wait(180);
  early.resolve({ job });
  await wait(20);
  assert.equal($('jobStatus').textContent, 'Saved');
  assert.equal($('save').disabled, false);
});

test('settings are known before the job is shown', async (t) => {
  const settings = Promise.withResolvers();
  const { $, count } = await mount(t, { getSettings: () => settings.promise });
  await wait(20);
  assert.equal(count('inspect'), 1, 'the page is read while settings load');
  assert.notEqual($('role').textContent, 'Product engineer');
  settings.resolve({ settings: { connected: false, appBase: 'https://custom.test/jobs', apiBase: 'https://custom.test' } });
  await wait(20);
  assert.equal($('role').textContent, 'Product engineer');
  assert.equal($('nextAction').textContent, 'Connect Linear Jobs');
});

test('a burst of tab changes is one scan, and other windows are ignored', async (t) => {
  const { $, handlers, tabUpdated, count } = await mount(t);
  await wait(30);
  const before = count('inspect');
  handlers.inspectJob = handlers.inspect = () => ({
    job: { ...job, title: 'Designer', canonicalUrl: 'https://jobs.test/design' },
    status: 'untracked',
  });
  tabUpdated({ loading: true });
  assert.equal($('save').disabled, true, 'the old job is disarmed at once');
  assert.equal($('role').textContent, 'Scanning this tab…');
  tabUpdated({ loading: true });
  tabUpdated();
  tabUpdated();
  await wait(200);
  assert.equal(count('inspect') - before, 1);
  assert.equal($('role').textContent, 'Designer');

  tabUpdated({ windowId: 8, tabId: 44 });
  await wait(200);
  assert.equal(count('inspect') - before, 1);
  assert.equal($('role').textContent, 'Designer');
});

test('a slow page is scanned while it loads and again when it is done', async (t) => {
  const { tabUpdated, count } = await mount(t);
  await wait(30);
  const before = count('inspect');
  tabUpdated({ loading: true });
  await wait(300);
  assert.equal(count('inspect') - before, 0);
  await wait(800);
  assert.equal(count('inspect') - before, 1);
  tabUpdated();
  await wait(200);
  assert.equal(count('inspect') - before, 2);
});

test('AI Apply is polled only while it is on or running, and starts again from a stored change', async (t) => {
  let ai = { enabled: false, connected: true, status: { enabled: true } };
  const { $, polls, changed, count } = await mount(t, { 'aiApply:getState': () => ai });
  await wait(20);
  assert.equal($('aiApplyToggle').textContent, 'Turn on');
  assert.equal(polls.size, 0);
  const asked = count('aiApply:getState');

  ai = { ...ai, enabled: true };
  changed({ linearJobAiApply: { newValue: { enabled: true } } }, 'local');
  await wait(20);
  assert.equal($('aiApplyToggle').textContent, 'Turn off');
  assert.equal(polls.size, 1);
  assert.equal(count('aiApply:getState'), asked + 1);
  changed({ linearJobAiApply: { newValue: { enabled: true } } }, 'local');
  await wait(20);
  assert.equal(count('aiApply:getState'), asked + 1, 'the poll already follows it');

  // Turned off while a run is still finishing.
  ai = { ...ai, enabled: false, active: { title: 'Role', company: 'Acme', step: 'Filling' } };
  [...polls.values()][0]();
  await wait(20);
  assert.equal(polls.size, 1);
  ai = { ...ai, active: null };
  [...polls.values()][0]();
  await wait(20);
  assert.equal(polls.size, 0);
});

test('an unanswered AI Apply state is asked for again', async (t) => {
  const { polls } = await mount(t, {
    'aiApply:getState': () => {
      throw new Error('The worker is starting.');
    },
  });
  await wait(20);
  assert.equal(polls.size, 1);
});

test('an action pressed while another runs takes its turn, once', async (t) => {
  const answer = Promise.withResolvers();
  const ui = await mount(t, { inspect: () => answer.promise, fill: () => ({ count: 2 }) });
  await wait(20);
  ui.$('rescan').click();
  await wait(5);
  ui.$('smartFillAttachBtn').click();
  ui.$('smartFillAttachBtn').click();
  await wait(5);
  assert.equal(ui.sent.includes('fill'), false);

  answer.resolve({ job, status: 'untracked' });
  await wait(60);
  assert.equal(ui.sent.filter((action) => action === 'fill').length, 1);
  assert.match(ui.$('status').textContent, /Filled 2 fields/);
});

test('an action pressed for one job is not carried out on the next', async (t) => {
  const answer = Promise.withResolvers();
  const ui = await mount(t, { inspect: () => answer.promise, fill: () => ({ count: 2 }) });
  await wait(20);
  ui.$('rescan').click();
  await wait(5);
  ui.$('smartFillAttachBtn').click();

  answer.resolve({ job: { ...job, canonicalUrl: 'https://jobs.test/other' }, status: 'untracked' });
  await wait(60);
  assert.equal(ui.sent.includes('fill'), false);
  assert.match(ui.$('status').textContent, /page changed to another job/);
});

test('the fill preview outlives a page that finishes loading, not a page that changed', async (t) => {
  const page = { tabId: 5, tabUrl: 'https://jobs.test/role' };
  const preview = [
    { key: 'email', label: 'Email', strategy: 'autocomplete', nextValue: 'a@b.test', documentId: 'd1' },
  ];
  const { $, handlers, tabUpdated } = await mount(t, {
    inspect: () => ({ job, status: 'untracked', ...page }),
    previewAutofill: () => ({ preview, ...page }),
  });
  await wait(20);
  $('previewFillBtn').click();
  await wait(20);
  assert.equal($('autofillPreviewDialog').open, true);

  tabUpdated();
  await wait(200);
  assert.equal($('role').textContent, 'Product engineer');
  assert.equal($('autofillPreviewDialog').open, true);

  handlers.inspect = () => ({ job, status: 'untracked', tabId: 5, tabUrl: 'https://jobs.test/other' });
  tabUpdated();
  await wait(200);
  assert.equal($('autofillPreviewDialog').open, false);

  handlers.inspect = () => ({ job, status: 'untracked', ...page });
  $('previewFillBtn').click();
  await wait(20);
  assert.equal($('autofillPreviewDialog').open, true);
  tabUpdated({ loading: true });
  await wait(20);
  assert.equal($('autofillPreviewDialog').open, false);
});
