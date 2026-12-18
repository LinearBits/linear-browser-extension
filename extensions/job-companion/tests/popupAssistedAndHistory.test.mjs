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

test('Mark Applied +3d sets nextFollowUpAt, syncs Role/Track date controls, and refreshes Track history', async (t) => {
  const { $, sent, opened } = await mount(t, {
    markApplied: (msg) => ({
      status: 'applied',
      application: { id: 'app-new-1', status: 'applied', nextFollowUpAt: msg.nextFollowUpAt },
    }),
    getFollowUpHistory: () => ({
      due: [],
      upcoming: [
        {
          id: 'upcoming:app:app-new-1',
          targetType: 'application',
          applicationId: 'app-new-1',
          jobTitle: 'Senior Databricks Engineer',
          company: 'UST',
          dueAt: '2026-12-20T09:00:00Z',
        },
      ],
      history: [
        {
          id: 'app_event:ev-9',
          targetType: 'application',
          applicationId: 'app-old',
          jobTitle: 'Java Engineer',
          company: 'Acme',
          kind: 'outreach',
          channel: 'linkedin',
          note: 'Messaged recruiter',
          occurredAt: '2026-12-16T12:00:00Z',
        },
      ],
    }),
  });

  assert.equal($('quickApplyFollowUpBar').hidden, false);
  $('markAppliedFollow3dBtn').click();
  await flush();

  const appliedCall = sent.find((m) => m.action === 'markApplied');
  assert.ok(appliedCall?.nextFollowUpAt);
  assert.ok($('leadFollowUpDate').value);
  assert.equal($('activeReminder').hidden, false);
  assert.equal($('followUpHistoryPanel').hidden, false);
  assert.equal($('upcomingFollowUpsList').children.length, 1);
  assert.equal($('followUpHistoryList').children.length, 1);

  $('openWebFollowUpsBtn').click();
  assert.deepEqual(opened, ['https://linearbits.test/jobs/pipeline/follow-ups']);
});
