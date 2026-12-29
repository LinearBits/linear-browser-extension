import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';

const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = source('popup.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(([, name]) => ({
  name,
  script: new vm.Script(source(name), { filename: name }),
}));
const tick = () => new Promise(setImmediate);
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await tick();
};

const job = {
  canonicalUrl: 'https://usource.ripplehire.com/candidate/?token=1#detail/job/69914',
  title: 'Senior Databricks Engineer',
  company: 'UST',
  description: 'Apache Spark, Databricks, Python, AWS, SQL',
};

async function mount(t, replies = {}) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const settings = {
    connected: true,
    appBase: 'https://linearbits.test/jobs',
    apiBase: 'https://linearbits.test',
  };
  const sent = [];
  const opened = [];
  const tick = () => new Promise(setImmediate);
  const handlers = {
    getSettings: () => ({ settings }),
    inspect: () => ({ job, status: 'untracked' }),
    getCompanionBootstrap: () => ({ activeResumeId: 'res-5' }),
    listResumes: () => ({
      activeResumeId: 'res-5',
      items: [{ id: 'res-5', name: '05_Data_Engineer_Streaming_Spark.pdf', isActive: true }],
    }),
    ...replies,
  };
  const context = vm.createContext({
    document,
    window,
    CustomEvent: window.CustomEvent,
    location: { href: url },
    navigator: { clipboard: { async writeText() {} } },
    URL,
    console,
    Intl,
    chrome: {
      tabs: { create: async ({ url }) => opened.push(url) },
      storage: {
        local: {
          async get() { return {}; },
          async set() {},
        },
        onChanged: { addListener() {} },
      },
      permissions: { contains: async () => true, request: async () => true },
      runtime: {
        getManifest: () => ({ version: '0.8.4' }),
        onMessage: { addListener() {} },
        async sendMessage(message) {
          sent.push(message);
          return { ok: true, ...(await handlers[message.action]?.(message)) };
        },
      },
    },
    localStorage: {
      getItem: () => null,
      setItem() {},
    },
  });
  context.globalThis = context;
  for (const { script } of scripts) script.runInContext(context);
  await flush();
  return { $, document, sent, opened, handlers };
}

test('Apply offers site-specific detection before submitting and a safe tracker link after navigation', async (t) => {
  const { $, sent, opened } = await mount(t, {
    inspect: () => ({ job, status: { status: 'saved', application: { id: 'app-1' } } }),
    markApplied: () => ({ ok: false, code: 'stale_job', error: 'Page changed' }),
  });
  $('tab-apply').click();
  await flush();
  assert.equal($('submitTrackingRow').hidden, false);
  $('enableSubmitTracking').click();
  await flush();
  assert.equal(sent.filter((m) => m.action === 'enableTracking').length, 1);
  assert.equal($('enableSubmitTracking').disabled, true);
  $('markAppliedFollow3dBtn').click();
  await flush();
  assert.equal(sent.find((m) => m.action === 'markApplied').verifyActiveTab, true);
  assert.equal(sent.some((m) => m.action === 'setFollowUpReminder'), false);
  assert.equal($('toastAction').textContent, 'Open application');
  $('toastAction').click();
  await flush();
  assert.deepEqual(opened, ['https://linearbits.test/jobs/pipeline?app=app-1']);
});

test('recent views hide closed roles until the user reveals history', async (t) => {
  const { $ } = await mount(t, {
    inspect: () => ({ job, status: { status: 'rejected', application: { id: 'app-1' } } }),
  });
  assert.equal($('recentJobs').children.length, 0);
  assert.equal($('recentHistory').textContent, 'Show history (1)');
  $('recentHistory').click();
  assert.match($('recentJobs').textContent, /Senior Databricks Engineer/);
  $('recentHistory').click();
  assert.equal($('recentJobs').children.length, 0);
});

test('Smart Fill & Attach runs fill, attach, and suggests answers in one click', async (t) => {
  const { $, sent } = await mount(t, {
    fill: () => ({ count: 6 }),
    formAssist: (msg) => {
      if (msg.op === 'attach') {
        return {
          fields: [{ role: 'resume', label: 'Upload Resume' }],
          report: {
            activeDocumentId: 'doc-1',
            remaining: [
              {
                key: 'q1',
                documentId: 'doc-1',
                kind: 'question',
                label: 'Years of Databricks experience?',
                required: true,
              },
            ],
            answered: [],
          },
        };
      }
      if (msg.op === 'suggest') {
        return {
          suggestions: [
            {
              key: 'q1',
              documentId: 'doc-1',
              answer: '8+ years with Spark and Databricks',
              source: 'profile',
            },
          ],
        };
      }
      return { report: null };
    },
  });

  $('smartFillAttachBtn').click();
  await flush();

  assert.equal(sent.some((m) => m.action === 'fill'), true);
  assert.equal(
    sent.some((m) => m.action === 'formAssist' && m.op === 'attach' && m.resumeId === 'res-5'),
    true,
  );
  assert.equal(sent.some((m) => m.action === 'formAssist' && m.op === 'suggest'), true);
  assert.match($('status').textContent, /Filled 6 fields/);
  assert.match($('status').textContent, /attached resume/);
  assert.match($('status').textContent, /drafted 1 answer/);
});

test('Mark Applied +3d sets nextFollowUpAt and shows active reminder', async (t) => {
  const { $, sent } = await mount(t, {
    markApplied: (msg) => ({
      status: 'applied',
      application: { id: 'app-new-1', status: 'applied', nextFollowUpAt: msg.nextFollowUpAt },
    }),
  });

  assert.equal($('quickApplyFollowUpBar').hidden, false);
  $('markAppliedFollow3dBtn').click();
  await flush();

  const appliedCall = sent.find((m) => m.action === 'markApplied');
  assert.ok(appliedCall?.nextFollowUpAt);
  assert.equal($('activeReminder').hidden, false);
});

const twoResumes = {
  getCompanionBootstrap: () => ({ activeResumeId: 'main' }),
  listResumes: () => ({
    activeResumeId: 'main',
    items: [
      { id: 'newest', title: 'Newest' },
      { id: 'main', title: 'Main', variants: [{ id: 'ust', label: 'UST' }] },
    ],
  }),
};
const resumeOf = ({ resumeId, resumeVariantId, resumeChosen }) => ({ resumeId, resumeVariantId, resumeChosen });
const shortDate = (iso) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(iso));
const APPLIED_AT = '2026-12-01T12:00:00Z';
const none = { resumeId: undefined, resumeVariantId: undefined, resumeChosen: undefined };

test('a save, Mark applied and AI Apply name a résumé only when the person picked one', async (t) => {
  const { $, sent } = await mount(t, {
    ...twoResumes,
    inspect: () => ({
      job,
      status: { status: 'saved', application: { id: 'app-1', resumeId: 'main', resumeVariantId: 'ust' } },
    }),
    importAndAiApply: () => ({ status: 'saved', queued: true }),
    markApplied: () => ({ status: 'applied' }),
  });
  const last = (action) => resumeOf(sent.findLast((message) => message.action === action));
  $('tab-apply').click();
  await flush();
  assert.equal($('applyResumeSelect').value, 'main::ust');
  $('importAiApply').click();
  await flush();
  assert.deepEqual(last('importAndAiApply'), none);

  const chip = $('applyResumeChips').querySelector('[data-value="newest"]');
  chip.focus();
  chip.click();
  assert.equal($('applyResumeSelect').value, 'newest');
  const pressed = $('applyResumeChips').querySelector('[aria-pressed="true"]');
  assert.equal(pressed.dataset.value, 'newest');
  assert.ok($('applyResumeChips').ownerDocument.activeElement === pressed, 'the picked chip keeps the keyboard');
  const chosen = { resumeId: 'newest', resumeVariantId: undefined, resumeChosen: true };
  $('importAiApply').click();
  await flush();
  assert.deepEqual(last('importAndAiApply'), chosen);
  $('applied').click();
  await flush();
  assert.deepEqual(last('markApplied'), chosen);
});

test('the résumé attached on the page is the one recorded', async (t) => {
  const { $, sent } = await mount(t, {
    ...twoResumes,
    fill: () => ({ count: 1 }),
    formAssist: ({ op }) => (op === 'attach' ? { fields: [{ role: 'resume', label: 'CV' }], report: null } : { report: null }),
    markApplied: () => ({ status: 'applied', applicationId: 'app-1' }),
  });
  $('smartFillAttachBtn').click();
  await flush();
  $('markAppliedFollow3dBtn').click();
  await flush();
  assert.deepEqual(resumeOf(sent.findLast(({ action }) => action === 'markApplied')), {
    resumeId: 'main',
    resumeVariantId: undefined,
    resumeChosen: true,
  });
  assert.match($('status').textContent, /^Marked Applied · follow-up set for /);
});

test('a follow-up on an application already sent leaves its stage, date and résumé alone', async (t) => {
  let reply = { synced: true };
  const { $, sent } = await mount(t, {
    ...twoResumes,
    inspect: () => ({
      job,
      status: { status: 'interviewing', application: { id: 'app-1', appliedAt: APPLIED_AT } },
    }),
    setFollowUpReminder: () => reply,
  });
  assert.equal($('quickApplyLogLabel').textContent, 'Update follow-up');
  assert.equal($('markAppliedFollow3dBtn').textContent, '+3d');
  $('markAppliedFollow7dBtn').click();
  await flush();
  assert.equal(sent.some(({ action }) => action === 'markApplied'), false);
  const request = sent.find(({ action }) => action === 'setFollowUpReminder');
  assert.equal(request.applicationId, 'app-1');
  assert.equal('nextAction' in request, false);
  assert.ok($('quickAppliedSummary').textContent.startsWith(`Applied ${shortDate(APPLIED_AT)} · Follow up `));
  assert.match($('status').textContent, /^Follow-up set for [^.]+\.$/);

  reply = { rejected: true };
  $('markAppliedFollow3dBtn').click();
  await flush();
  assert.match($('status').textContent, /did not accept it/);
  assert.equal($('status').className, 'warn');
});

test('the applied message says what Linear Jobs did with the stage', async (t) => {
  const { $ } = await mount(t, {
    inspect: () => ({ job, status: { status: 'saved', application: { id: 'app-1', appliedAt: APPLIED_AT } } }),
    markApplied: () => ({ status: 'offer', applicationId: 'app-1' }),
  });
  $('markAppliedFollow3dBtn').click();
  await flush();
  assert.match($('status').textContent, /^Follow-up set for [^.]+\. The stage is still Offer\.$/);
  assert.ok($('quickAppliedSummary').textContent.startsWith(`Applied ${shortDate(APPLIED_AT)} · `));
});

for (const [status, bar, row] of [
  ['rejected', true, true],
  ['withdrawn', true, true],
  ['no_response', true, true],
  ['tentative', true, true],
  ['accepted', false, true],
  ['in_progress', false, false],
]) {
  test(`the ${status} stage ${row ? 'offers no' : 'offers a'} follow-up to log`, async (t) => {
    const { $ } = await mount(t, { inspect: () => ({ job, status: { status, application: { id: 'app-1' } } }) });
    assert.equal($('quickApplyFollowUpBar').hidden, bar);
    assert.equal($('quickApplyLogRow').hidden, row);
  });
}
