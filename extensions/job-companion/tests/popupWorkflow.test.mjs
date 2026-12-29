import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';

const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = source('popup.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(([, name]) => ({
  name, script: new vm.Script(source(name), { filename: name }),
}));
const tick = () => new Promise(setImmediate);
const job = {
  canonicalUrl: 'https://jobs.test/role', title: 'Product engineer', company: 'Acme',
  insights: { skills: ['React', 'Rust'], policySignals: { sponsorship: 'no' } },
};

async function mount(t, replies = {}, path = '', timers = {}) {
  const url = 'chrome-extension://job-companion/popup.html' + path;
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const settings = { connected: true, appBase: 'https://custom.test/jobs', apiBase: 'https://custom.test' };
  const opened = [];
  const actions = [];
  let changed;
  let receive;
  const handlers = {
    getSettings: () => ({ settings }),
    inspect: () => ({ job, status: 'untracked' }),
    ...replies,
  };
  const context = vm.createContext({
    ...timers,
    document, location: { href: url }, navigator: {}, URL, console,
    chrome: {
      tabs: { create: async ({ url }) => opened.push(url) },
      storage: { onChanged: { addListener: (fn) => { changed = fn; } } },
      permissions: { contains: async () => true },
      runtime: {
        onMessage: { addListener: (fn) => { receive = fn; } },
        async sendMessage(message) {
          actions.push(message.action);
          return { ok: true, ...await handlers[message.action]?.(message) };
        },
      },
    },
    localStorage: {
      getItem: (key) => key === 'linearJobViewPrefs' ? '{"tab":"apply","sections":{"insights":true}}' : null,
      setItem() {},
    },
  });
  for (const { script } of scripts) script.runInContext(context);
  await tick();
  const changeTab = () => receive({ action: 'companion:tabUpdated' });
  return { $, window, document, handlers, actions, changed, opened, settings, changeTab };
}

test('cold open starts simple, and the role progresses from Save to the exact Jobs application', async (t) => {
  const { $, opened, document } = await mount(t, {
    inspect: () => ({ job, status: { status: 'untracked', matchScore: 84 } }),
    save: () => ({ status: 'saved', applicationId: 'job/1' }),
    markApplied: () => ({ status: 'applied' }),
  });
  assert.equal($('tab-home').getAttribute('aria-selected'), 'true');
  assert.equal($('homeJobTitle').textContent, job.title);
  assert.equal($('homeJobAction').textContent, 'Save');
  $('homeJobOpen').click();
  assert.equal($('tab-job').getAttribute('aria-selected'), 'true');
  assert.equal(document.querySelectorAll('#panel-job details[open]').length, 0);
  assert.equal($('jobTools').hidden, true);
  assert.equal($('save').parentElement, $('primaryAction'));
  assert.equal($('applied').parentElement, $('secondaryActions'));
  assert.equal($('stageControl').hidden, true);
  $('toggleJobTools').click();
  assert.equal($('jobTools').hidden, false);
  $('toggleJobTools').click();
  $('save').click();
  await tick();
  assert.equal($('statusSelect').value, 'saved');
  assert.equal($('fitRingValue').textContent, '84');
  assert.equal($('applied').parentElement, $('primaryAction'));
  assert.equal($('save').parentElement, $('secondaryActions'));
  $('applied').click();
  await tick();
  assert.equal($('nextAction').textContent, 'View application');
  $('nextAction').click();
  assert.deepEqual(opened, ['https://custom.test/jobs/pipeline?app=job%2F1']);
  $('tab-settings').click();
  assert.equal($('panel-job').hasAttribute('hidden'), true);
  assert.equal($('settingsPanel').open, false);
});

test('profile latency never blocks the role and only relevant eligibility conflicts surface', async (t) => {
  const profile = Promise.withResolvers();
  const { $ } = await mount(t, { getCompanionBootstrap: () => profile.promise });
  assert.equal($('scanProgress').hidden, true);
  assert.equal($('role').textContent, job.title);
  assert.equal($('policyRadarCard').nextElementSibling === $('insightsPanel'), false);
  profile.resolve({ profileSummary: { requiresSponsorship: true, skills: ['React'] } });
  await tick();
  assert.equal($('insightsSummary').textContent, '1/2 skills');
  assert.equal($('policyRadarCard').nextElementSibling, $('insightsPanel'));
  assert.equal($('policyRadarBadge').textContent, 'Mismatch Alert');
});

test('empty, unavailable, paired and reconnect states provide a working next action', async (t) => {
  const { $, opened, handlers, settings, changed } = await mount(t, {
    inspect: () => { throw new Error('This page does not appear to contain a specific job post.'); },
  });
  assert.equal($('roleEmpty').hidden, false);
  assert.equal($('roleIdentity').hidden, true);
  $('findJobs').click();
  assert.deepEqual(opened, ['https://custom.test/jobs/search']);
  handlers.inspect = () => ({ job, status: 'untracked' });
  $('nextAction').click();
  await tick();
  assert.equal($('roleIdentity').hidden, false);
  handlers.getSettings = () => ({ settings: { ...settings, needsReconnect: true } });
  changed({ linearJobConnectionHealthV1: {} }, 'local');
  await tick();
  assert.equal($('nextAction').textContent, 'Reconnect');
  $('nextAction').click();
  assert.equal($('settingsPanel').open, true);
  assert.equal($('reconnectBanner').hidden, false);
});

test('a late tab response cannot restore old actions, fit or application links', async (t) => {
  const pending = Promise.withResolvers();
  const { $, handlers, changeTab, opened } = await mount(t, {
    inspect: () => ({ job, status: { status: 'saved', applicationId: 'old', matchScore: 84 } }),
  });
  handlers.inspect = () => pending.promise;
  changeTab();
  assert.equal($('roleOverview').hidden, true);
  assert.equal($('scanProgress').hidden, false);
  handlers.inspect = () => ({
    job: { title: 'Designer', canonicalUrl: 'https://jobs.test/design' },
    status: 'applied',
  });
  changeTab();
  await tick();
  pending.resolve({ job, status: 'saved', applicationId: 'late' });
  await tick();
  assert.equal($('role').textContent, 'Designer');
  assert.equal($('fitRing').hidden, true);
  assert.equal($('nextAction').textContent, 'Open pipeline');
  $('nextAction').click();
  assert.deepEqual(opened, ['https://custom.test/jobs/pipeline']);
});

test('the panel follows only this job’s queue and stage and preserves unsaved text', async (t) => {
  const { $, actions, changed, opened } = await mount(t);
  $('candidateNotes').value = 'Draft';
  const record = { applicationId: 'live', status: 'interviewing', queued: true };
  const cache = (next) => ({ newValue: { [job.canonicalUrl]: next } });
  changed({ linearJobStatusCache: cache(record) }, 'sync');
  assert.equal($('stageControl').hidden, true);
  changed({ linearJobStatusCache: cache(record), linearJobOutbox: { newValue: [{}] } }, 'local');
  assert.equal($('jobStatus').textContent, 'Queued');
  assert.equal($('outbox').textContent, '1');
  changed({ linearJobStatusCache: cache({ ...record, queued: false }), linearJobOutbox: { newValue: [] } }, 'local');
  assert.equal($('outbox').hidden, true);
  assert.equal($('jobStatus').textContent, 'Interviewing');
  assert.equal($('candidateNotes').value, 'Draft');
  $('nextAction').click();
  assert.deepEqual(opened, ['https://custom.test/jobs/pipeline?app=live']);
  assert.equal(actions.filter((action) => action === 'inspect').length, 1);
});

test('a visible inbox follows unread changes without replacing an unchanged code button', async (t) => {
  const inbox = { address: 'qa@example.test', unreadCount: 0, items: [{ code: '123456' }] };
  let poll;
  const { $, document, actions } = await mount(t, { getInboxSummary: () => inbox }, '', {
    setInterval(fn, delay) {
      if (delay === 2000) poll = fn;
      return 1;
    },
    clearInterval() {},
  });
  $('tab-track').click();
  await tick();
  const code = $('inboxItemsList').querySelector('button');
  inbox.unreadCount = 1;
  poll();
  await tick();
  assert.equal($('trackInboxUnreadBadge').textContent, '1');
  assert.equal($('inboxItemsList').querySelector('button'), code);
  const count = actions.filter((action) => action === 'getInboxSummary').length;
  Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
  poll();
  assert.equal(actions.filter((action) => action === 'getInboxSummary').length, count);
});

test('a tracked role changes stage and moves into history without reopening the posting', async (t) => {
  let poll;
  const item = { id: 'job-1', sourceUrl: job.canonicalUrl, status: 'applied' };
  const { $, actions } = await mount(t, {
    inspect: () => ({ job, status: { status: item.status, application: { id: item.id } } }),
    getRecentStages: () => ({ items: [item] }),
  }, '', {
    setInterval(fn, delay) {
      if (delay === 2000) poll = fn;
      return 1;
    },
    clearInterval() {},
  });
  $('tab-job').click();
  await tick();
  const scans = actions.filter((action) => action === 'inspect').length;
  item.status = 'interviewing';
  poll();
  await tick();
  assert.equal($('statusSelect').value, 'interviewing');
  $('tab-track').click();
  item.status = 'rejected';
  item.historyReason = 'closed';
  poll();
  await tick();
  assert.equal($('jobStatus').textContent, 'Rejected');
  assert.equal($('recentHistory').textContent, 'Show history (1)');
  assert.equal($('recentCount').textContent, '0');
  $('recentHistory').click();
  assert.match($('recentJobs').textContent, /Rejected/);
  assert.equal(actions.filter((action) => action === 'inspect').length, scans);
});

test('an unavailable inbox clears old codes and supports retry without losing pairing', async (t) => {
  const inbox = { address: 'qa@example.test', unreadCount: 1, items: [{ code: '123456' }] };
  const { $, handlers } = await mount(t, { getInboxSummary: () => inbox });
  $('tab-apply').click();
  await tick();
  assert.match($('inboxItemsList').textContent, /123456/);
  assert.equal($('trackInboxStrip').hidden, false);
  assert.equal($('trackInboxUnreadBadge').textContent, '1');
  handlers.getInboxSummary = () => ({ ok: false, error: 'career inbox provisioning is unavailable' });
  $('refreshInboxBtn').click();
  await tick();
  assert.equal($('inboxUnreadBadge').textContent, 'Unavailable');
  assert.equal($('trackInboxStrip').hidden, true);
  assert.equal($('trackInboxUnreadBadge').hidden, true);
  assert.equal($('inboxItemsList').textContent, '');
  assert.equal($('copyInboxAddressBtn').disabled, true);
  handlers.getInboxSummary = () => inbox;
  $('refreshInboxBtn').click();
  await tick();
  assert.equal($('inboxUnreadBadge').textContent, '1 unread');
  assert.equal($('copyInboxAddressBtn').disabled, false);
  assert.equal($('trackInboxStrip').hidden, false);
  inbox.unreadCount = 0;
  $('tab-track').click();
  await tick();
  assert.equal($('trackInboxStrip').hidden, true);
  assert.equal($('inboxUnreadBadge').textContent, '0 unread');
});

test('Jobs résumé handoff survives a slow list and subsequent tab visits', async (t) => {
  const list = Promise.withResolvers();
  const { $ } = await mount(t, {
    consumePendingHandoff: () => ({ handoff: { tab: 'apply', resumeId: 'pick' } }),
    listResumes: () => list.promise,
  });
  assert.equal($('tab-apply').getAttribute('aria-selected'), 'true');
  list.resolve({
    activeResumeId: 'main',
    items: [{ id: 'main', title: 'General' }, { id: 'pick', title: 'Focused' }],
  });
  await tick();
  assert.equal($('applyResumeSelect').value, 'pick');
  $('tab-job').click();
  $('tab-apply').click();
  await tick();
  assert.equal($('applyResumeSelect').value, 'pick');
});

test('a Jobs setup link and palette actions reveal their controls inside collapsed sections', async (t) => {
  const { $, window, document } = await mount(t, {}, '?setup=ai-apply');
  assert.equal($('aiApplyRunnerBar').open, true);
  $('openCommandPalette').click();
  $('commandPaletteInput').value = 'open notes';
  $('commandPaletteInput').dispatchEvent(new window.Event('input'));
  $('commandPaletteList').querySelector('button').click();
  assert.equal($('tab-track').getAttribute('aria-selected'), 'true');
  assert.equal($('notesPanel').open, true);
  assert.equal(document.activeElement, $('notesPanel').querySelector('summary'));
});

test('inline pairing banner confirms pending connection when confirmation window did not open', async (t) => {
  const confirmed = [];
  const { $ } = await mount(t, {
    getPendingPairing: () => ({
      pending: {
        id: 'pair-inline-1',
        accountEmail: 'alex@example.com',
        confirmationWindowOpen: false,
      },
    }),
    confirmPairing: (msg) => {
      confirmed.push({ id: msg.id, accept: msg.accept });
      return { ok: true, paired: msg.accept };
    },
  });
  await tick();
  assert.equal($('pendingPairingBanner').hidden, false);
  assert.match($('pendingPairingText').textContent, /alex@example\.com/);
  $('pendingPairingConnect').click();
  await tick();
  assert.deepEqual(confirmed, [{ id: 'pair-inline-1', accept: true }]);
  assert.equal($('pendingPairingBanner').hidden, true);
});

test('a job in progress can be marked applied from Role and from Home', async (t) => {
  const { $, actions } = await mount(t, {
    inspect: () => ({ job, status: { status: 'in_progress', application: { id: 'app-1' } } }),
    markApplied: () => ({ status: 'applied' }),
  });
  assert.equal($('applied').hidden, false);
  assert.equal($('applied').disabled, false);
  assert.equal($('homeJobAction').textContent, 'Mark applied');
  assert.equal($('homeJobAction').disabled, false);
  $('homeJobAction').click();
  await tick();
  assert.equal(actions.includes('markApplied'), true);
  await tick();
  assert.equal($('applied').hidden, true);
});

test('updates that failed to sync show as soon as the panel opens, and when one fails later', async (t) => {
  const { $, changed } = await mount(t, { getDeadLetters: () => ({ items: [{ id: 'op-1', title: 'Role' }] }) });
  assert.equal($('tab-home').getAttribute('aria-selected'), 'true');
  assert.equal($('deadLetterBanner').hidden, false);
  assert.match($('deadLetterBannerText').textContent, /^1 update failed to sync/);
  changed({ linearJobOutbox: { newValue: [] } }, 'local');
  changed({ linearJobDeadLetters: { newValue: [{ id: 'op-1' }, { id: 'op-2' }] } }, 'local');
  assert.match($('deadLetterBannerText').textContent, /^2 updates failed to sync/);
  assert.match($('outbox').className, /chip-danger/);
  changed({ linearJobDeadLetters: {} }, 'local');
  assert.equal($('deadLetterBanner').hidden, true);
});

test('a clearance posting says what it asks for and claims no conflict with the profile', async (t) => {
  const { $ } = await mount(t, {
    getCompanionBootstrap: () => ({ profileSummary: { requiresSponsorship: false } }),
    inspect: () => ({
      job: {
        ...job,
        insights: { policySignals: { sponsorship: 'no', clearance: 'secret', citizenshipRequired: true } },
      },
      status: 'untracked',
    }),
  });
  assert.equal($('policyRadarBadge').textContent, 'Check');
  assert.equal($('policyRadarAlert').hidden, false);
  assert.equal($('policyRadarAlert').textContent, 'This posting asks for citizenship and a security clearance.');
  assert.doesNotMatch($('policyRadarAlert').className, /danger/);
  assert.equal($('policyRadarCard').nextElementSibling === $('insightsPanel'), false);
});
