import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrackingAndAutofill } from '../background-tracking.js';
import { preferEmbeddedJob, extractJobPage } from '../extract.js';

const TAB = { id: 7, url: 'https://boards.greenhouse.io/acme/jobs/1' };
const REMAINING = [
  { key: 'name:why', label: 'Why do you want to work here?', kind: 'question', type: 'textarea', required: true, options: [] },
  { key: 'name:hobby', label: 'Hobbies', kind: 'question', type: 'text', required: false, options: [] },
  { key: 'name:race', label: 'Race', kind: 'question', type: 'select', required: true, options: ['A', 'B'] },
  { key: 'name:gender', label: 'Gender', kind: 'eeo', type: 'select', required: true, options: [] },
  { key: 'name:resume', label: 'Resume/CV', kind: 'file', type: 'file', required: true, options: [], role: 'resume' },
];
// Demographic questions a page copy may still report as ordinary questions.
const DEMOGRAPHIC = [
  { key: 'name:origin', label: 'What is your ethnic origin?', kind: 'question', type: 'text', required: true, options: [] },
  { key: 'name:national', label: 'National origin', kind: 'question', type: 'select', required: true, options: [] },
  { key: 'name:self', label: 'Do you wish to self-identify?', kind: 'question', type: 'radio', required: true, options: [] },
  { key: 'name:demo', label: 'Demographic survey', kind: 'question', type: 'text', required: true, options: [] },
];
const file = (key, label, role) => ({ key, label, kind: 'file', type: 'file', required: false, options: [], role });

function harness({ success = false, refuse = '', docs = { 'doc-1': { frameId: 0, remaining: REMAINING } } } = {}) {
  const calls = [];
  const broadcasts = [];
  const session = {};
  let tab = { ...TAB };
  const pageResult = (vault, doc) => {
    if (vault === null) return true;
    if (vault.probeSuccess) return { success, pageUrl: tab.url };
    const left = docs[doc].remaining;
    if (vault.attachFiles) {
      const slots = left.filter(
        (item) =>
          item.kind === 'file' &&
          (vault.attachFieldKey ? item.key === vault.attachFieldKey : vault.attachFiles.some((f) => f.role === item.role)),
      );
      return {
        attached: slots.map((item) => (vault.attachFieldKey ? 'resume' : item.role)),
        fields: slots.map((item) => ({ role: vault.attachFieldKey ? 'resume' : item.role, key: item.key, label: item.label })),
        remaining: (docs[doc].remaining = left.filter((item) => !slots.includes(item))),
      };
    }
    if (vault.fieldAnswers) {
      return {
        results: vault.fieldAnswers.map((item) => ({ key: item.key, status: 'filled' })),
        count: vault.fieldAnswers.length,
        remaining: left.filter((item) => !vault.fieldAnswers.some((a) => a.key === item.key)),
      };
    }
    if (vault.focusFieldKey) return { focused: true };
    return {
      count: vault.dryRun ? 0 : 2,
      pageUrl: tab.url,
      provider: 'Greenhouse',
      preview: docs[doc].preview || [],
      remaining: left,
    };
  };
  const extensionApi = {
    storage: {
      local: { get: async () => ({}) },
      session: {
        get: async (key) => ({ [key]: session[key] }),
        set: async (values) => Object.assign(session, values),
      },
    },
    runtime: { sendMessage: async (message) => broadcasts.push(message) },
    tabs: { get: async () => tab },
    scripting: {
      async executeScript(details) {
        calls.push(details);
        const ids = details.target.documentIds || Object.keys(docs);
        return ids.map((documentId) => ({
          frameId: docs[documentId].frameId,
          documentId,
          result: pageResult(details.args[0], documentId),
        }));
      },
    },
  };
  const suggested = [];
  const saved = [];
  const api = createTrackingAndAutofill({
    extensionApi,
    CUSTOM_RULES_KEY: 'rules',
    TRACKING_SCRIPT_PREFIX: 'lj-',
    fetchBootstrap: async () => ({ profile: { firstName: 'Sam', email: 's@example.com' }, answers: [] }),
    getActiveTab: async () => tab,
    extractFromTab: async () => ({}),
    probeApplicationFrames: async () => [0],
    fillFormFromVault: () => {},
    undoLastAutofill: () => ({ restored: 0, left: 0 }),
    downloadResumeFile: async (resumeId, format) => {
      calls.push({ download: resumeId, format });
      return { filename: 'Sam.pdf', mimeType: 'application/pdf', base64: 'JVBERg==' };
    },
    suggestFieldAnswer: async (payload) => {
      suggested.push(payload.question);
      return /origin|identify|demographic/i.test(payload.question)
        ? { answer: 'Saved demographic answer', source: 'profile' }
        : { answer: `Answer to ${payload.question}`, source: 'ai' };
    },
    saveLibraryAnswer: async (payload) => {
      if (refuse) throw Object.assign(new Error('Refused'), { code: refuse });
      saved.push(payload);
      return { item: payload };
    },
  });
  return { api, calls, broadcasts, session, suggested, saved, setTab: (next) => (tab = next) };
}

test('autofill keeps and broadcasts the fill report of each tab (C10)', async () => {
  const { api, broadcasts, session, calls } = harness();
  const result = await api.runAutofill();
  assert.equal(result.count, 2);
  assert.equal(calls[0].args[0].returnPreview, true);
  assert.equal(result.report.remaining.length, 5);
  assert.deepEqual(
    { documentId: result.report.remaining[0].documentId, pageUrl: result.report.remaining[0].pageUrl },
    { documentId: 'doc-1', pageUrl: TAB.url },
  );
  assert.equal(broadcasts.at(-1).action, 'companion:fillReport');
  assert.ok(session[`companion:fillReport:${TAB.id}`]);
  assert.equal((await api.runFormAssist({ op: 'report' })).report.remaining.length, 5);
});

test('suggestions cover required questions only, never EEO (C11)', async () => {
  const { api, suggested } = harness();
  await api.previewAutofill();
  const { suggestions } = await api.runFormAssist({ op: 'suggest', job: { title: 'Engineer' } });
  assert.deepEqual(suggested, ['Why do you want to work here?']);
  assert.deepEqual(
    suggestions.map(({ key, source, documentId }) => ({ key, source, documentId })),
    [{ key: 'name:why', source: 'ai', documentId: 'doc-1' }],
  );
});

test('attach, focus and answers run only in the reported document of the same page', async () => {
  const { api, calls, setTab } = harness({
    docs: { 'doc-1': { frameId: 0, remaining: [...REMAINING, file('name:cover', 'Cover letter', 'cover')] } },
  });
  await api.previewAutofill();
  const attached = await api.runFormAssist({
    op: 'attach',
    resumeId: 'resume-1',
    coverLetter: 'Dear team',
  });
  assert.deepEqual(attached.attached, ['resume', 'cover']);
  assert.deepEqual(
    attached.fields.map((field) => field.label),
    ['Resume/CV', 'Cover letter'],
  );
  const attach = calls.find((call) => call.args?.[0]?.attachFiles);
  assert.deepEqual(attach.target, { tabId: TAB.id, documentIds: ['doc-1'] });
  assert.equal(attach.args[0].expectedPageUrl, TAB.url);
  assert.deepEqual(
    attach.args[0].attachFiles.map(({ role, name, type }) => ({ role, name, type })),
    [
      { role: 'resume', name: 'Sam.pdf', type: 'application/pdf' },
      { role: 'cover', name: 'Cover_Letter.txt', type: 'text/plain' },
    ],
  );
  assert.ok(calls.some((call) => call.download === 'resume-1' && call.format === 'pdf'));

  const focused = await api.runFormAssist({ op: 'focus', key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url });
  assert.equal(focused.focused, true);
  await assert.rejects(
    api.runFormAssist({ op: 'focus', key: 'name:why', documentId: 'doc-2', pageUrl: TAB.url }),
    /page changed/i,
  );

  const answered = await api.runFormAssist({
    op: 'answer',
    answers: [{ key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Mission', source: 'ai' }],
  });
  assert.equal(answered.count, 1);
  assert.deepEqual(answered.report.answered, [
    { question: 'Why do you want to work here?', answer: 'Mission', source: 'ai' },
  ]);

  setTab({ ...TAB, url: `${TAB.url}?step=2` });
  await assert.rejects(api.runFormAssist({ op: 'attach', resumeId: 'resume-1' }), /page changed/i);
});

test('answers are saved to the library only after the page confirms the application', async () => {
  const pending = harness({ success: false });
  await pending.api.previewAutofill();
  await pending.api.runFormAssist({
    op: 'answer',
    answers: [{ key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Mission', source: 'ai' }],
  });
  assert.deepEqual(await pending.api.runFormAssist({ op: 'success' }), { success: false, savable: 1 });
  await assert.rejects(pending.api.runFormAssist({ op: 'saveAnswers' }), /confirms your application/);
  assert.deepEqual(pending.saved, []);

  const done = harness({ success: true });
  await done.api.previewAutofill();
  await done.api.runFormAssist({
    op: 'answer',
    answers: [
      { key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Mission', source: 'ai' },
      { key: 'name:hobby', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Chess', source: 'library' },
    ],
  });
  done.setTab({ ...TAB, url: 'https://boards.greenhouse.io/acme/jobs/1/confirmation' });
  const { report } = await done.api.runFormAssist({ op: 'report' });
  assert.deepEqual(report.remaining, [], 'a confirmation page keeps only the answers to save');
  assert.deepEqual(await done.api.runFormAssist({ op: 'success' }), { success: true, savable: 1 });
  const result = await done.api.runFormAssist({ op: 'saveAnswers' });
  assert.equal(result.saved, 1);
  assert.deepEqual(done.saved, [{ question: 'Why do you want to work here?', answer: 'Mission', category: 'screening' }]);
  assert.equal((await done.api.runFormAssist({ op: 'success' })).savable, 0);
});

test('answers the library refuses are counted by reason and stay on offer', async () => {
  const done = harness({ success: true, refuse: 'answer_too_long' });
  await done.api.previewAutofill();
  await done.api.runFormAssist({
    op: 'answer',
    answers: [{ key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Mission', source: 'ai' }],
  });
  const result = await done.api.runFormAssist({ op: 'saveAnswers' });
  assert.equal(result.saved, 0);
  assert.deepEqual(result.refused, { tooLong: 1, unfinished: 0 });
  assert.equal((await done.api.runFormAssist({ op: 'success' })).savable, 1);
});

test('demographic questions get no draft, are never filled and never saved (C11)', async () => {
  const { api, suggested, calls, session } = harness({
    docs: { 'doc-1': { frameId: 0, remaining: [...REMAINING, ...DEMOGRAPHIC] } },
  });
  const { report } = await api.previewAutofill();
  assert.deepEqual(
    report.remaining.filter((item) => item.key in { 'name:origin': 1, 'name:national': 1, 'name:self': 1, 'name:demo': 1 }).map((item) => item.kind),
    ['eeo', 'eeo', 'eeo', 'eeo'],
  );
  const { suggestions } = await api.runFormAssist({ op: 'suggest', job: {} });
  assert.deepEqual(suggested, ['Why do you want to work here?']);
  assert.ok(!suggestions.some((item) => item.source === 'profile'));

  const answered = await api.runFormAssist({
    op: 'answer',
    answers: [
      { key: 'name:origin', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Saved demographic answer', source: 'profile' },
      { key: 'name:why', documentId: 'doc-1', pageUrl: TAB.url, answer: 'Mission', source: 'ai' },
    ],
  });
  assert.deepEqual(
    calls.filter((call) => call.args?.[0]?.fieldAnswers).flatMap((call) => call.args[0].fieldAnswers.map((item) => item.key)),
    ['name:why'],
  );
  assert.deepEqual(answered.report.answered.map((item) => item.question), ['Why do you want to work here?']);

  const key = `companion:fillReport:${TAB.id}`;
  session[key] = {
    ...session[key],
    answered: [{ question: 'What is your ethnic origin?', answer: 'Saved demographic answer', source: 'profile' }],
  };
  const fresh = harness({ success: true });
  Object.assign(fresh.session, session);
  assert.deepEqual(await fresh.api.runFormAssist({ op: 'success' }), { success: true, savable: 0 });
});

test('attach goes to the document being worked in; another upload only when picked (C9)', async () => {
  const wrapper = { frameId: 0, remaining: [file('w:resume', 'Resume', 'resume')] };
  const form = {
    frameId: 3,
    preview: [{}, {}, {}],
    remaining: [
      REMAINING[0],
      file('g:resume', 'Resume/CV', 'resume'),
      file('g:cover', 'Cover letter', 'cover'),
      file('g:transcript', 'Transcript', 'other'),
    ],
  };
  const { api, calls } = harness({ docs: { 'doc-1': wrapper, 'doc-2': form } });
  const { report } = await api.previewAutofill();
  assert.equal(report.activeDocumentId, 'doc-2');
  const attachCalls = () => calls.filter((call) => call.args?.[0]?.attachFiles);

  const result = await api.runFormAssist({ op: 'attach', resumeId: 'resume-1', coverLetter: 'Dear team' });
  assert.deepEqual(attachCalls().map((call) => call.target.documentIds), [['doc-2']]);
  assert.deepEqual(result.fields, [
    { role: 'resume', label: 'Resume/CV' },
    { role: 'cover', label: 'Cover letter' },
  ]);

  const picked = await api.runFormAssist({
    op: 'attach',
    resumeId: 'resume-1',
    coverLetter: 'Dear team',
    key: 'g:transcript',
    documentId: 'doc-2',
    pageUrl: TAB.url,
  });
  const last = attachCalls().at(-1).args[0];
  assert.equal(last.attachFieldKey, 'g:transcript');
  assert.deepEqual(last.attachFiles.map((item) => item.role), ['resume']);
  assert.deepEqual(picked.fields, [{ role: 'resume', label: 'Transcript' }]);
  await assert.rejects(
    api.runFormAssist({ op: 'attach', resumeId: 'resume-1' }),
    /no empty résumé or cover letter upload/,
    'only the picked transcript was left, and it is never filled on its own',
  );

  await api.runFormAssist({ op: 'focus', key: 'w:resume', documentId: 'doc-1', pageUrl: TAB.url });
  await api.runFormAssist({ op: 'attach', resumeId: 'resume-1', coverLetter: 'Dear team' });
  const wrapperCall = attachCalls().at(-1);
  assert.deepEqual(wrapperCall.target.documentIds, ['doc-1']);
  assert.deepEqual(wrapperCall.args[0].attachFiles.map((item) => item.role), ['resume'], 'no cover slot there');
});

test('a thin careers page yields the posting of its embedded ATS frame (C14)', () => {
  const top = {
    canonicalUrl: 'https://careers.acme.example/jobs/42',
    url: 'https://careers.acme.example/jobs/42',
    title: 'Careers at Acme',
    description: 'Join us.',
    embeddedAtsOrigins: ['https://boards.greenhouse.io'],
  };
  const frame = {
    canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/42',
    url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=42',
    title: 'Platform Engineer',
    company: 'Acme',
    description: 'Build the platform. '.repeat(40),
  };
  const stranger = { ...frame, url: 'https://ads.example/x', description: 'x'.repeat(5000) };
  const chosen = preferEmbeddedJob(top, [stranger, frame]);
  assert.equal(chosen.title, 'Platform Engineer');
  assert.deepEqual(chosen.embeddedAtsOrigins, ['https://boards.greenhouse.io']);
  assert.equal(preferEmbeddedJob({ ...top, description: 'Full posting. '.repeat(80) }, [frame]), null);
  assert.equal(preferEmbeddedJob({ ...top, embeddedAtsOrigins: [] }, [frame]), null);
});

test('HR-suite apply iframes are probed as embedded application origins (C15)', () => {
  const embedded = (frames) =>
    extractJobPage('https://careers.acme.example/jobs/42', {
      title: 'Careers',
      querySelectorAll(selector) {
        return selector === 'iframe[src]' ? frames.map((src) => ({ src, getAttribute: () => src })) : [];
      },
      querySelector: () => null,
    }).embeddedAtsOrigins;
  assert.deepEqual(
    embedded([
      'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=1',
      'https://recruiting.paylocity.com/Recruiting/Jobs/Details/1',
      'https://recruiting.ultipro.com/ACM1000/JobBoard/abc',
      'http://acme.teamtailor.com/jobs/insecure',
      'https://ads.example.com/frame',
    ]),
    ['https://workforcenow.adp.com', 'https://recruiting.paylocity.com', 'https://recruiting.ultipro.com'],
  );
  assert.deepEqual(
    embedded([
      'https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL',
      'https://acme.avature.net/careers/JobDetail/1',
      'https://acme.teamtailor.com/jobs/1-engineer',
    ]),
    ['https://jobs.dayforcehcm.com', 'https://acme.avature.net', 'https://acme.teamtailor.com'],
  );
});

test('formAssist attaches docx when upload slot accepts only Word documents', async () => {
  const docxSlot = { ...file('w:res', 'Resume', 'resume'), accept: '.docx,.doc' };
  const h = harness({ docs: { 'doc-w': { frameId: 0, remaining: [docxSlot] } } });
  await h.api.runFormAssist({ op: 'report', refresh: true });
  await h.api.runFormAssist({ op: 'attach', resumeId: 'res-docx' });
  const downloads = h.calls.filter((c) => c.download === 'res-docx');
  assert.deepEqual(downloads, [{ download: 'res-docx', format: 'docx' }]);
});
