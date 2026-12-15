import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const html = readFileSync(new URL('../popup.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../popup-finish.js', import.meta.url), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const DOC = { documentId: 'doc-1', pageUrl: 'https://boards.greenhouse.io/acme/jobs/1' };
const REPORT = {
  remaining: [
    { ...DOC, key: 'name:why', label: 'Why Acme?', kind: 'question', type: 'textarea', required: true, options: [] },
    { ...DOC, key: 'name:visa', label: 'Visa status', kind: 'question', type: 'select', required: true, options: ['Citizen', 'Visa'] },
    { ...DOC, key: 'name:gender', label: 'Gender', kind: 'eeo', type: 'select', required: false, options: [] },
    { ...DOC, key: 'name:resume', label: 'Resume/CV', kind: 'file', type: 'file', required: true, options: [], role: 'resume' },
  ],
  answered: [],
  activeDocumentId: 'doc-1',
};

function mount(t, handlers = {}) {
  const window = new Window({ url: 'chrome-extension://linear-job-extension/popup.html' });
  window.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const sent = [];
  const origins = [];
  let onMessage = null;
  const statuses = [];
  const ctx = {
    extensionApi: { runtime: { onMessage: { addListener: (listener) => (onMessage = listener) } } },
    elements: {
      resumeSelect: { value: 'resume-7' },
      coverLetterOutput: { value: '  Dear Acme team  ' },
    },
    state: {
      settings: { apiBase: 'https://api.example.com' },
      job: {
        title: 'Engineer',
        company: 'Acme',
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        embeddedAtsOrigins: ['https://boards.greenhouse.io'],
      },
    },
    async send(action, payload) {
      sent.push(plain({ action, ...payload }));
      const result = await (handlers[payload.op] || (() => ({})))(payload);
      if (result instanceof Error) throw result;
      return result;
    },
    async withBusy(_label, run) {
      statuses.push(plain(await run()));
    },
    async requestOrigins(list) {
      origins.push(...list);
      return true;
    },
    setStatus: (message, kind) => statuses.push({ message, kind }),
  };
  new window.Function('globalThis', 'document', source)(window, window.document);
  const finish = window.LinearJobPopupFinish(ctx);
  t.after(() => window.happyDOM.close());
  return {
    window,
    finish,
    sent,
    origins,
    statuses,
    ctx,
    $: (id) => window.document.getElementById(id),
    message: (m) => onMessage(m),
  };
}

test('Finish this form lists what autofill left, with jump-to-field (C10)', async (t) => {
  const { finish, sent, $ } = mount(t, { report: () => ({ report: REPORT }) });
  finish.bind();
  await tick();
  assert.equal($('finishFormPanel').hidden, false);
  assert.equal($('finishFormCount').textContent, '4 left');
  assert.match($('finishFormMeta').textContent, /^3 required fields still empty/);
  const rows = [...$('finishFormList').querySelectorAll('li')];
  assert.deepEqual(
    rows.map((li) => [...li.querySelectorAll('.pill')].map((pill) => pill.textContent)),
    [['Question', 'Required'], ['Question', 'Required'], ['EEO'], ['File to attach', 'Required', 'Your résumé goes here']],
  );
  assert.equal($('finishAttachBtn').hidden, false);
  assert.equal($('attachDocsBtn').hidden, false);
  assert.equal($('finishSaveAnswersBtn').hidden, true);

  rows[0].querySelector('[data-action="jump"]').click();
  assert.deepEqual(sent.at(-1), { action: 'formAssist', op: 'focus', key: 'name:why', ...DOC });

  finish.render({ remaining: [] });
  assert.equal($('finishFormCount').textContent, 'Done');
  assert.equal($('finishAttachBtn').hidden, true);
  finish.render(null);
  assert.equal($('finishFormPanel').hidden, true);
});

test('drafted answers show their source and fill only the checked ones, marking edits (C11)', async (t) => {
  const { finish, sent, $, statuses } = mount(t, {
    report: () => ({ report: REPORT }),
    suggest: () => ({
      suggestions: [
        { ...DOC, key: 'name:why', answer: 'Your mission.', source: 'library' },
        { ...DOC, key: 'name:visa', answer: 'Citizen', source: 'ai' },
      ],
    }),
    answer: ({ answers }) => ({ count: answers.length, report: { ...REPORT, remaining: REPORT.remaining.slice(2) } }),
  });
  finish.bind();
  await tick();
  $('finishSuggestBtn').click();
  await tick();
  assert.deepEqual(sent.at(-1), {
    action: 'formAssist',
    op: 'suggest',
    job: { title: 'Engineer', company: 'Acme', description: '' },
  });
  const rows = [...$('finishFormList').querySelectorAll('li')];
  const badge = (li) => [...li.querySelectorAll('.pill')].at(-1).textContent;
  assert.equal(badge(rows[0]), 'From your library');
  assert.equal(badge(rows[1]), 'AI draft');
  assert.match(rows[1].querySelector('.hint-text').textContent, /Citizen · Visa/);
  assert.equal(rows[2].querySelector('textarea'), null, 'EEO rows never get a draft');
  assert.equal($('finishFillAnswersBtn').hidden, false);

  rows[1].querySelector('[data-role="answer"]').value = 'Visa';
  $('finishFillAnswersBtn').click();
  await tick();
  assert.deepEqual(sent.at(-1).answers, [
    { key: 'name:why', ...DOC, answer: 'Your mission.', source: 'library' },
    { key: 'name:visa', ...DOC, answer: 'Visa', source: 'edited' },
  ]);
  assert.deepEqual(statuses.at(-1), { message: 'Filled 2 of 2 answers.', kind: 'ok' });
  assert.equal($('finishFormList').querySelectorAll('li').length, 2);
});

const ATTACHED = {
  attached: ['resume', 'cover'],
  fields: [
    { role: 'resume', label: 'Resume/CV' },
    { role: 'cover', label: 'Cover letter' },
  ],
};

test('attach names the target fields and the job, after asking for access (C9)', async (t) => {
  const { finish, sent, origins, $, statuses } = mount(t, {
    report: () => ({ report: REPORT }),
    attach: () => ({ ...ATTACHED, report: { ...REPORT, remaining: REPORT.remaining.slice(0, 3) } }),
  });
  finish.bind();
  await tick();
  const resumeRow = [...$('finishFormList').querySelectorAll('li')][3];
  assert.ok([...resumeRow.querySelectorAll('.pill')].some((pill) => pill.textContent === 'Your résumé goes here'));
  assert.equal($('attachDocsBtn').title, 'Attaches to “Resume/CV”');
  finish.coverLetterWritten();
  $('attachDocsBtn').click();
  await tick();
  assert.deepEqual(origins, ['https://api.example.com', 'https://boards.greenhouse.io']);
  assert.deepEqual(sent.at(-1), { action: 'formAssist', op: 'attach', resumeId: 'resume-7', coverLetter: 'Dear Acme team' });
  assert.deepEqual(statuses.at(-1), {
    message: 'Attached your résumé to “Resume/CV” and your cover letter to “Cover letter” for Engineer at Acme.',
    kind: 'ok',
  });
  assert.equal($('finishAttachBtn').hidden, true);
});

test('a cover letter written for another job is cleared and never attached', async (t) => {
  const { finish, sent, $, statuses, ctx } = mount(t, {
    report: () => ({ report: REPORT }),
    attach: () => ({ ...ATTACHED, attached: ['resume'], fields: ATTACHED.fields.slice(0, 1), report: REPORT }),
  });
  finish.bind();
  await tick();
  ctx.state.job = null;
  finish.coverLetterWritten();
  $('finishAttachBtn').click();
  await tick();
  assert.equal(sent.at(-1).coverLetter, '', 'typed with no job inspected: bound to none');
  assert.match(statuses.at(-1).message, /isn't for this job, so it was left out/);

  ctx.state.job = { title: 'Engineer', company: 'Acme', url: 'https://boards.greenhouse.io/acme/jobs/1' };
  finish.coverLetterWritten();
  ctx.state.job = { ...ctx.state.job, title: 'Senior Engineer' };
  assert.equal(ctx.elements.coverLetterOutput.value, '  Dear Acme team  ', 'editing the same job keeps it');
  ctx.state.job = { title: 'Designer', company: 'Globex', url: 'https://jobs.globex.example/2' };
  assert.equal(ctx.elements.coverLetterOutput.value, '', 'another job clears it');
});

test('another upload is listed for the person to pick, never filled on its own', async (t) => {
  const other = { ...DOC, key: 'name:transcript', label: 'Transcript', kind: 'file', type: 'file', required: false, options: [], role: 'other' };
  const elsewhere = { ...REPORT.remaining[3], documentId: 'doc-2', key: 'name:resume-2' };
  const report = { ...REPORT, remaining: [other, elsewhere] };
  const { finish, sent, $ } = mount(t, {
    report: () => ({ report }),
    attach: () => ({ attached: ['resume'], fields: [{ role: 'resume', label: 'Transcript' }], report }),
  });
  finish.bind();
  await tick();
  assert.equal($('finishAttachBtn').hidden, true, 'the active document has no résumé or cover slot');
  const [row, frameRow] = $('finishFormList').querySelectorAll('li');
  assert.ok([...row.querySelectorAll('.pill')].some((pill) => pill.textContent === 'Other upload'));
  assert.ok(![...frameRow.querySelectorAll('.pill')].some((pill) => /goes here/.test(pill.textContent)));
  row.querySelector('[data-action="attach-here"]').click();
  await tick();
  assert.deepEqual(sent.at(-1), {
    action: 'formAssist',
    op: 'attach',
    resumeId: 'resume-7',
    coverLetter: '',
    key: 'name:transcript',
    ...DOC,
  });
});

test('Save N answers to library appears only after the page confirms the application', async (t) => {
  let success = false;
  const answered = { ...REPORT, remaining: [], answered: [{ question: 'Why Acme?', answer: 'Mission', source: 'ai' }] };
  const { sent, $, message, finish } = mount(t, {
    report: () => ({ report: answered }),
    success: () => ({ success, savable: 1 }),
    saveAnswers: () => ({ saved: 1, report: { ...answered, answered: [{ ...answered.answered[0], saved: true }] } }),
  });
  finish.bind();
  await tick();
  await tick();
  assert.equal($('finishSaveAnswersBtn').hidden, true);
  success = true;
  message({ action: 'companion:fillReport', tabId: 1, report: answered });
  await tick();
  await tick();
  assert.equal($('finishSaveAnswersBtn').hidden, false);
  assert.equal($('finishSaveAnswersBtn').textContent, 'Save 1 answer to library');
  $('finishSaveAnswersBtn').click();
  await tick();
  assert.equal(sent.at(-1).op, 'saveAnswers');
  assert.equal($('finishSaveAnswersBtn').hidden, true);
});
