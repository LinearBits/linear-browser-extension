import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { fillFormFromVault, undoLastAutofill } from '../fill.js';
import { createFieldEngine } from '../field-engine.js';
import { createFormAssist } from '../fill-assist.js';
import { inlineSources, syncFieldEngine } from '../scripts/field-engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const injectedFill = Function(`"use strict"; return (${fillFormFromVault.toString()});`)();
const pageUndo = Function(`"use strict"; return (${undoLastAutofill.toString()});`)();
const injectedUndo = async () => (await pageUndo()).restored;
const VAULT = {
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Austin, TX, USA',
};
const GLOBALS = [
  'window',
  'document',
  'location',
  'getComputedStyle',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLSelectElement',
  'HTMLButtonElement',
  'Event',
  'InputEvent',
  'MouseEvent',
  'KeyboardEvent',
  'Node',
  'NodeFilter',
  'MutationObserver',
  'DataTransfer',
  'File',
];

function mount(t, url, html) {
  const win = new Window({ url });
  const saved = Object.fromEntries(GLOBALS.map((key) => [key, globalThis[key]]));
  for (const key of GLOBALS) globalThis[key] = win[key];
  globalThis.getComputedStyle = win.getComputedStyle.bind(win);
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    await win.happyDOM.close();
  });
  win.document.body.innerHTML = html;
  return { win, byId: (id) => win.document.getElementById(id) };
}

test('fill.js and ai-apply-page.js carry current copies of the shared field engine', async () => {
  assert.deepEqual(await syncFieldEngine(root), []);
  const host = 'function host() {\n  // <inline a.js>\n  stale();\n  // </inline>\n  return 1;\n}';
  const out = inlineSources(host, () => '// doc\nexport function a() {\n  return 2;\n}\n');
  assert.match(out, /\/\/ <inline a\.js> Generated/);
  assert.match(out, /\n {2}function a\(\) \{\n {4}return 2;\n {2}\}\n {2}\/\/ <\/inline>/);
  assert.doesNotMatch(out, /stale|export/);
  assert.throws(() => inlineSources('// <inline a.js>\n', () => ''), /not closed/);
});

test('labels come from aria-labelledby and the question beside a field (C8)', async (t) => {
  const { byId } = mount(
    t,
    'https://careers.example.com/jobs/1/apply',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <label for="email">Email</label><input id="email" type="email">
      <span id="li-label">LinkedIn profile</span><input id="li" aria-labelledby="li-label">
      <div class="application-question"><div class="label">What is your notice period?</div><input id="notice"></div>
    </form>`,
  );
  const count = await injectedFill({
    ...VAULT,
    linkedinUrl: 'https://linkedin.com/in/sam',
    noticePeriod: '2 weeks',
  });
  assert.equal(byId('li').value, 'https://linkedin.com/in/sam');
  assert.equal(byId('notice').value, '2 weeks');
  assert.equal(count, 3);
});

test('structured names and the richer vault fill their own fields only (C12)', async (t) => {
  const { byId } = mount(
    t,
    'https://careers.example.com/jobs/1/apply',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <label for="fn">First name</label><input id="fn">
      <label for="ln">Last name</label><input id="ln">
      <label for="pn">Preferred name</label><input id="pn">
      <label for="lang">Languages</label><input id="lang">
      <label for="certs">Certifications</label><textarea id="certs"></textarea>
      <label for="cc">Current company</label><input id="cc">
      <label for="why">Why do you speak so many languages?</label><textarea id="why"></textarea>
    </form>`,
  );
  await injectedFill({
    fullName: 'María José García López',
    firstName: 'María José',
    lastName: 'García López',
    preferredName: 'Majo',
    languages: [
      { language: 'Spanish', proficiency: 'Native' },
      { language: 'English', proficiency: '' },
    ],
    certifications: [{ name: 'CKA', issuer: 'CNCF', year: 2023 }],
    workHistory: [{ company: 'Globex', title: 'Staff Engineer', current: true }],
  });
  assert.equal(byId('fn').value, 'María José');
  assert.equal(byId('ln').value, 'García López');
  assert.equal(byId('pn').value, 'Majo');
  assert.equal(byId('lang').value, 'Spanish (Native), English');
  assert.equal(byId('certs').value, 'CKA (CNCF, 2023)');
  assert.equal(byId('cc').value, 'Globex');
  assert.equal(byId('why').value, '');
});

const typeahead = `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
  <label for="email">Email</label><input id="email" type="email">
  <label for="loc">Location</label>
  <div class="select__container"><span class="select__value"></span>
    <input id="loc" role="combobox" aria-autocomplete="list" aria-controls="loc-list"></div>
  <div id="loc-list" role="listbox"></div>
</form>`;
const wireTypeahead = (win, byId, places) => {
  const input = byId('loc');
  const list = byId('loc-list');
  input.addEventListener('input', () => {
    list.innerHTML = '';
    const typed = input.value.toLowerCase();
    for (const place of places.filter((item) => typed && item.toLowerCase().startsWith(typed))) {
      const option = win.document.createElement('div');
      option.setAttribute('role', 'option');
      option.textContent = place;
      option.addEventListener('click', () => {
        input.parentElement.querySelector('.select__value').className = 'select__single-value';
        input.parentElement.querySelector('.select__single-value').textContent = place;
        input.value = '';
        list.innerHTML = '';
      });
      list.appendChild(option);
    }
  });
  input.addEventListener('blur', () => {
    input.value = '';
  });
};

test('a typeahead gets a clicked option, and a miss is cleared and not counted (C7)', async (t) => {
  const first = mount(t, 'https://careers.example.com/jobs/1/apply', typeahead);
  wireTypeahead(first.win, first.byId, ['Austin, TX, USA', 'Austin, MN, USA']);
  const count = await injectedFill(VAULT);
  assert.equal(count, 2);
  assert.equal(first.win.document.querySelector('.select__single-value')?.textContent, 'Austin, TX, USA');

  const second = mount(t, 'https://careers.example.com/jobs/1/apply', typeahead);
  wireTypeahead(second.win, second.byId, ['Austin, TX, USA']);
  const report = {};
  const missed = await injectedFill({ ...VAULT, location: 'Remote' }, undefined, report);
  assert.equal(missed, 1, 'only the email counts');
  assert.equal(second.byId('loc').value, '');
  assert.equal(second.win.document.querySelector('.select__single-value'), null);
  assert.ok(report.remaining.some((item) => item.label === 'Location' && item.type === 'listbox'));
});

test('a custom yes/no dropdown is answered from the vault through its listbox', async (t) => {
  const { win, byId } = mount(
    t,
    'https://careers.example.com/jobs/1/apply',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <label for="email">Email</label><input id="email" type="email">
      <span id="q">Will you now or in the future require visa sponsorship?</span>
      <button type="button" id="sponsor" aria-haspopup="listbox" aria-labelledby="q" aria-controls="opts">Select...</button>
      <ul id="opts" role="listbox" hidden><li role="option">Yes</li><li role="option">No</li></ul>
    </form>`,
  );
  const button = byId('sponsor');
  button.addEventListener('click', () => {
    byId('opts').hidden = false;
  });
  for (const option of win.document.querySelectorAll('[role="option"]')) {
    option.addEventListener('click', () => {
      button.textContent = option.textContent;
      byId('opts').hidden = true;
    });
  }
  assert.equal(await injectedFill({ ...VAULT, needsSponsorship: false }), 2);
  assert.equal(button.textContent, 'No');
});

const employment = (index) => `<div class="employment-entry">
  <label for="company_${index}">Company name</label><input id="company_${index}" name="employment[${index}][company]">
  <label for="title_${index}">Title</label><input id="title_${index}" name="employment[${index}][title]">
  <label for="start_${index}">Start date</label><input id="start_${index}" placeholder="MM/YYYY">
  <label for="end_${index}">End date</label><input id="end_${index}" placeholder="MM/YYYY">
  <label><input type="checkbox" id="current_${index}"> I currently work here</label>
</div>`;
const sectionsForm = `<form aria-label="Job application"><p>Apply for Platform Engineer</p>
  <input type="file" name="resume" aria-label="Resume">
  <label for="email">Email</label><input id="email" type="email">
  <label for="loc">Location</label><input id="loc">
  <div id="employment"><h3>Employment</h3>${employment(0)}<a href="#" id="add-employment">+ Add another</a></div>
  <div id="education"><h3>Education</h3><div class="education-entry">
    <label for="school_0">School</label><input id="school_0">
    <label for="degree_0">Degree</label><select id="degree_0"><option value="">Select</option><option>Bachelor's Degree</option><option>Master's Degree</option></select>
    <label for="major_0">Discipline</label><input id="major_0">
    <label for="end_month_0">End date month</label><select id="end_month_0"><option value="">Month</option><option>April</option><option>May</option></select>
    <label for="end_year_0">End date year</label><input id="end_year_0">
  </div></div>
</form>`;
const SECTIONS = {
  workHistory: [
    { company: 'Globex', title: 'Staff Engineer', location: 'Austin', startDate: '2021-03', current: true },
    { company: 'Initech', title: 'Engineer', startDate: '2018-06', endDate: '2021-02', current: false },
  ],
  education: [
    { school: 'State University', degree: "Bachelor's Degree", field: 'Computer Science', endDate: '2018-05' },
  ],
};
const wireAdd = (win, byId) => {
  let added = 0;
  byId('add-employment').addEventListener('click', (event) => {
    event.preventDefault();
    added += 1;
    byId('add-employment').insertAdjacentHTML('beforebegin', employment(added));
  });
  return () => added;
};

test('work history and education fill their repeating entries and add one when needed', async (t) => {
  const { win, byId } = mount(t, 'https://careers.example.com/jobs/1/apply', sectionsForm);
  const clicks = wireAdd(win, byId);
  const report = {};
  await injectedFill({ ...VAULT, ...SECTIONS }, undefined, report);
  assert.equal(clicks(), 1);
  assert.equal(byId('company_0').value, 'Globex');
  assert.equal(byId('title_0').value, 'Staff Engineer');
  assert.equal(byId('start_0').value, '03/2021');
  assert.equal(byId('end_0').value, '', 'a current job has no end date');
  assert.equal(byId('current_0').checked, true);
  assert.equal(byId('company_1').value, 'Initech');
  assert.equal(byId('start_1').value, '06/2018');
  assert.equal(byId('end_1').value, '02/2021');
  assert.equal(byId('current_1').checked, false);
  assert.equal(byId('school_0').value, 'State University');
  assert.equal(byId('degree_0').value, "Bachelor's Degree");
  assert.equal(byId('major_0').value, 'Computer Science');
  assert.equal(byId('end_month_0').value, 'May');
  assert.equal(byId('end_year_0').value, '2018');
  assert.equal(byId('loc').value, 'Austin, TX, USA', 'the top-level location is not a section field');
  assert.ok(report.fields.some((item) => item.status === 'added' && item.clicks === 1));

  assert.equal((await injectedUndo()) > 0, true);
  assert.equal(byId('company_0').value, '');
  assert.equal(byId('current_0').checked, false);
});

test('preview never clicks Add; a selected fill clicks it only when that row is chosen', async (t) => {
  const { win, byId } = mount(t, 'https://careers.example.com/jobs/1/apply', sectionsForm);
  const clicks = wireAdd(win, byId);
  const preview = await injectedFill({ ...VAULT, ...SECTIONS, dryRun: true, returnPreview: true });
  assert.equal(clicks(), 0);
  const add = preview.preview.find((item) => item.strategy === 'add-section');
  assert.deepEqual(
    { key: add.key, label: add.label, nextValue: add.nextValue },
    { key: 'section:add:work', label: 'Add 1 work history entry', nextValue: 'Initech' },
  );
  assert.equal(byId('company_0').value, '');

  const url = 'https://careers.example.com/jobs/1/apply';
  const company = preview.preview.find((item) => item.role === 'work.company').key;
  await injectedFill({ ...VAULT, ...SECTIONS, selectedFieldKeys: [company], expectedPageUrl: url });
  assert.equal(clicks(), 0);
  assert.equal(byId('company_0').value, 'Globex');
  assert.equal(byId('title_0').value, '');

  await injectedFill({ ...VAULT, ...SECTIONS, selectedFieldKeys: [add.key], expectedPageUrl: url });
  assert.equal(clicks(), 1);
  assert.equal(byId('company_1').value, 'Initech');
  assert.equal(byId('title_0').value, '', 'only the added entry fills without its own row');
});

test('a Workday step without a form adds and fills an education entry', async (t) => {
  const { win, byId } = mount(
    t,
    'https://acme.wd5.myworkdayjobs.com/en-US/External/job/X/apply/applyManually',
    `<div data-automation-id="applyFlowPage"><h2>My Experience</h2>
      <div data-automation-id="resumeSection"><input type="file" data-automation-id="file-upload-input-ref"></div>
      <div data-automation-id="educationSection" role="group" aria-labelledby="edu"><h3 id="edu">Education</h3>
        <button type="button" data-automation-id="Add">Add</button>
      </div>
    </div>`,
  );
  const section = win.document.querySelector('[data-automation-id="educationSection"]');
  win.document.querySelector('[data-automation-id="Add"]').addEventListener('click', () => {
    section.insertAdjacentHTML(
      'beforeend',
      `<div data-automation-id="formField-schoolName"><label for="school-1">School or University</label><input id="school-1"></div>
       <div data-automation-id="formField-degree"><label for="degree-1">Degree</label><input id="degree-1"></div>
       <div data-automation-id="formField-lastYearAttended"><label>To (Actual or Expected)</label>
         <input id="year-1" data-automation-id="dateSectionYear-input" aria-label="Year"></div>`,
    );
  });
  await injectedFill({ ...VAULT, education: SECTIONS.education });
  assert.equal(byId('school-1').value, 'State University');
  assert.equal(byId('degree-1').value, "Bachelor's Degree");
  assert.equal(byId('year-1').value, '2018');
});

const finishForm = `<form aria-label="Job application"><p>Apply</p>
  <label for="resume">Resume/CV *</label><input type="file" id="resume" name="resume">
  <label for="cover">Cover letter</label><input type="file" id="cover" name="cover_letter">
  <label for="email">Email</label><input id="email" type="email">
  <label for="why">Why do you want to work here? *</label><textarea id="why" name="why"></textarea>
  <label for="gender">Gender</label><select id="gender" name="gender"><option value="">Select</option><option>Female</option><option>Male</option></select>
  <fieldset><legend>How did you hear about us?</legend>
    <label><input type="radio" name="source" value="friend"> A friend</label>
    <label><input type="radio" name="source" value="board"> A job board</label></fieldset>
  <label><input type="checkbox" id="terms" name="terms" required> I agree to the privacy policy</label>
</form>`;

test('the fill report lists what is left: questions, files, consent and EEO (C10)', async (t) => {
  mount(t, 'https://careers.example.com/jobs/1/apply', finishForm);
  const preview = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  const byLabel = Object.fromEntries(preview.remaining.map((item) => [item.label, item]));
  assert.equal(byLabel.Email, undefined, 'a previewed fill is not left over');
  assert.deepEqual(
    { kind: byLabel['Why do you want to work here?'].kind, required: byLabel['Why do you want to work here?'].required },
    { kind: 'question', required: true },
  );
  assert.equal(byLabel['Resume/CV'].kind, 'file');
  assert.equal(byLabel['Resume/CV'].role, 'resume');
  assert.equal(byLabel['Cover letter'].role, 'cover');
  assert.equal(byLabel.Gender.kind, 'eeo');
  assert.equal(byLabel['I agree to the privacy policy'].kind, 'consent');
  assert.deepEqual(byLabel['How did you hear about us?'].options, ['A friend', 'A job board']);
});

test('approved answers fill only empty question fields of this document and undo', async (t) => {
  const url = 'https://careers.example.com/jobs/1/apply';
  const { byId, win } = mount(t, url, finishForm);
  const { remaining } = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  const key = (label) => remaining.find((item) => item.label === label).key;
  const answers = [
    { key: key('Why do you want to work here?'), answer: 'The mission.' },
    { key: key('How did you hear about us?'), answer: 'A job board' },
    { key: key('Gender'), answer: 'Female' },
    { key: key('I agree to the privacy policy'), answer: 'Yes' },
  ];
  assert.equal(await injectedFill({ fieldAnswers: answers }), -1, 'commands need the previewed page');
  const result = await injectedFill({ fieldAnswers: answers, expectedPageUrl: url });
  assert.deepEqual(
    result.results.map((item) => item.status),
    ['filled', 'filled', 'eeo', 'consent'],
  );
  assert.equal(byId('why').value, 'The mission.');
  assert.equal(win.document.querySelector('input[value="board"]').checked, true);
  assert.equal(byId('gender').value, '');
  assert.equal(byId('terms').checked, false);

  const focused = await injectedFill({ focusFieldKey: key('Gender'), expectedPageUrl: url });
  assert.equal(focused.focused, true);
  assert.equal(win.document.activeElement, byId('gender'));

  assert.equal(await injectedUndo(), 2);
  assert.equal(byId('why').value, '');
});

test('attaching the résumé and cover letter uses DataTransfer on empty inputs only (C9)', async (t) => {
  const url = 'https://careers.example.com/jobs/1/apply';
  const { byId } = mount(t, url, finishForm);
  const files = [
    { role: 'resume', name: 'Sam_Rivera.pdf', type: 'application/pdf', base64: Buffer.from('%PDF').toString('base64') },
    { role: 'cover', name: 'Cover_Letter.txt', type: 'text/plain', base64: Buffer.from('Hi').toString('base64') },
  ];
  assert.equal(await injectedFill({ attachFiles: files }), -1);
  const result = await injectedFill({ attachFiles: files, expectedPageUrl: url });
  assert.deepEqual(result.attached, ['resume', 'cover']);
  assert.deepEqual(
    result.fields.map(({ role, label }) => [role, label]),
    [
      ['resume', 'Resume/CV'],
      ['cover', 'Cover letter'],
    ],
  );
  assert.equal(byId('resume').files[0].name, 'Sam_Rivera.pdf');
  assert.equal(byId('cover').files[0].name, 'Cover_Letter.txt');
  assert.ok(!result.remaining.some((item) => item.kind === 'file'));
  const again = await injectedFill({ attachFiles: files, expectedPageUrl: url });
  assert.deepEqual(again.attached, [], 'a filled file input is never replaced');
  assert.equal(await injectedUndo(), 2);
  assert.equal(byId('resume').files.length, 0);
});

const demographicForm = `<form aria-label="Job application"><p>Apply</p>
  <label for="email">Email</label><input id="email" type="email">
  <label for="origin">What is your ethnic origin?</label><input id="origin" name="q_origin">
  <label for="national">National origin</label><select id="national" name="q_national"><option value="">Select</option><option>Canada</option></select>
  <fieldset><legend>Do you wish to self-identify?</legend>
    <label><input type="radio" name="q_self" value="yes"> Yes</label>
    <label><input type="radio" name="q_self" value="no"> No</label></fieldset>
  <label for="demo">Demographic survey: age range</label><input id="demo" name="q_demo">
  <label for="why">Why us?</label><input id="why" name="q_why">
</form>`;

test('demographic questions the old list missed are EEO and never answered', async (t) => {
  const url = 'https://careers.example.com/jobs/2/apply';
  const { byId, win } = mount(t, url, demographicForm);
  const { remaining } = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  const kinds = Object.fromEntries(remaining.map((item) => [item.label, item.kind]));
  assert.deepEqual(kinds, {
    'What is your ethnic origin?': 'eeo',
    'National origin': 'eeo',
    'Do you wish to self-identify?': 'eeo',
    'Demographic survey: age range': 'eeo',
    'Why us?': 'question',
  });
  const answers = remaining.map((item) => ({ key: item.key, answer: item.type === 'select' ? 'Canada' : 'Yes' }));
  const result = await injectedFill({ fieldAnswers: answers, expectedPageUrl: url });
  assert.deepEqual(
    result.results.map((item) => item.status),
    ['eeo', 'eeo', 'eeo', 'eeo', 'filled'],
  );
  assert.deepEqual(
    [byId('origin').value, byId('national').value, byId('demo').value],
    ['', '', ''],
  );
  assert.equal(win.document.querySelector('input[name="q_self"]:checked'), null);
});

test('manual attach fills only résumé and cover uploads; another upload only when picked', async (t) => {
  const url = 'https://careers.example.com/jobs/3/apply';
  const { byId } = mount(
    t,
    url,
    `<form aria-label="Job application"><p>Apply</p>
      <label for="email">Email</label><input id="email" type="email">
      <label for="transcript">Transcript</label><input type="file" id="transcript" name="transcript">
      <label for="portfolio">Portfolio</label><input type="file" id="portfolio" name="portfolio">
    </form>`,
  );
  const { remaining } = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  const files = remaining.filter((item) => item.kind === 'file');
  assert.deepEqual(
    files.map((item) => [item.label, item.role]),
    [
      ['Transcript', 'other'],
      ['Portfolio', 'other'],
    ],
  );
  const resume = [{ role: 'resume', name: 'Sam.pdf', type: 'application/pdf', base64: Buffer.from('%PDF').toString('base64') }];
  const unpicked = await injectedFill({ attachFiles: resume, expectedPageUrl: url });
  assert.deepEqual(unpicked.attached, []);
  assert.equal(byId('transcript').files.length, 0, 'never guessed into a transcript upload');
  const picked = await injectedFill({ attachFiles: resume, attachFieldKey: files[1].key, expectedPageUrl: url });
  assert.deepEqual(picked.fields, [{ role: 'resume', key: files[1].key, label: 'Portfolio' }]);
  assert.equal(byId('portfolio').files[0].name, 'Sam.pdf');
  assert.equal(byId('transcript').files.length, 0);
});

test('a confirmation message is reported as success', async (t) => {
  mount(t, 'https://careers.example.com/jobs/1/thanks', '<h1>Thank you for applying!</h1>');
  assert.deepEqual(await injectedFill({ probeSuccess: true }), {
    success: true,
    pageUrl: 'https://careers.example.com/jobs/1/thanks',
  });
  mount(t, 'https://careers.example.com/jobs/1', '<h1>Platform Engineer</h1>');
  assert.equal((await injectedFill({ probeSuccess: true })).success, false);
});

test('checkbox-group answers fill single, comma, and semicolon/newline multi-select options with undo and O(K+N) pre-indexing', async (t) => {
  const url = 'https://careers.example.com/jobs/4/apply';
  const { win } = mount(
    t,
    url,
    `<form aria-label="Job application"><p>Apply</p>
      <label for="email">Email</label><input id="email" type="email">
      <fieldset><legend>Primary languages *</legend>
        <label><input type="checkbox" name="langs" value="ts"> TypeScript</label>
        <label><input type="checkbox" name="langs" value="py"> Python</label>
        <label><input type="checkbox" name="langs" value="go"> Go</label>
      </fieldset>
      <fieldset><legend>Preferred hubs *</legend>
        <label><input type="checkbox" name="hubs" value="atx"> Austin, TX</label>
        <label><input type="checkbox" name="hubs" value="nyc"> New York, NY</label>
        <label><input type="checkbox" name="hubs" value="rem"> Remote</label>
      </fieldset>
      <fieldset><legend>Work shift</legend>
        <label><input type="checkbox" name="shift" value="day"> Day shift</label>
        <label><input type="checkbox" name="shift" value="night"> Night shift</label>
      </fieldset>
    </form>`,
  );

  const preview = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  const keyOf = (label) => preview.remaining.find((item) => item.label === label).key;

  const filled = await injectedFill({
    expectedPageUrl: url,
    fieldAnswers: [
      { key: keyOf('Primary languages'), answer: 'TypeScript, Go' },
      { key: keyOf('Preferred hubs'), answer: 'Austin, TX; Remote' },
      { key: keyOf('Work shift'), answer: 'Cobol shift' },
    ],
  });
  assert.deepEqual(
    filled.results.map((r) => r.status),
    ['filled', 'filled', 'unmatched'],
  );
  const checkedValues = (name) =>
    [...win.document.querySelectorAll(`input[name="${name}"]:checked`)].map((el) => el.value);
  assert.deepEqual(checkedValues('langs'), ['ts', 'go']);
  assert.deepEqual(checkedValues('hubs'), ['atx', 'rem']);
  assert.deepEqual(checkedValues('shift'), []);

  assert.equal(await injectedUndo(), 4);
  assert.deepEqual(checkedValues('langs'), []);
  assert.deepEqual(checkedValues('hubs'), []);

  // Verify pre-indexing scans fieldControls once for K connected answers, and re-scans only if disconnected.
  const fe = createFieldEngine();
  let scanCalls = 0;
  const origFieldControls = fe.fieldControls;
  const wrappedFe = {
    ...fe,
    fieldControls(scope) {
      scanCalls += 1;
      return origFieldControls(scope);
    },
  };
  const formEl = win.document.querySelector('form');
  for (let i = 0; i < 6; i += 1) {
    const row = win.document.createElement('div');
    row.innerHTML = `<label for="q_${i}">Question ${i}</label><input id="q_${i}" name="q_${i}">`;
    formEl.appendChild(row);
  }
  const assist = createFormAssist({
    fe: wrappedFe,
    scopes: () => [formEl],
    allowed: () => true,
    previewed: () => false,
    consent: () => false,
    selectEmpty: (el) => !el.value,
    highlight: () => {},
    attached: () => {},
    text: async (el, val) => {
      el.value = val;
      return true;
    },
    check: async (el) => {
      el.checked = true;
      return true;
    },
    radio: async () => true,
    select: async () => true,
    listbox: async () => true,
  });
  scanCalls = 0;
  const batchAnswers = Array.from({ length: 6 }, (_, i) => ({
    key: `name:q_${i}`,
    answer: `ans-${i}`,
  }));
  const batchRes = await assist.answer(batchAnswers);
  assert.ok(batchRes.every((r) => r.status === 'filled'));
  assert.equal(scanCalls, 1, 'pre-indexed fields() scanned DOM controls only once for 6 answers');

  // Replace q_0 with a fresh connected element after disconnecting old node during batch:
  for (let i = 0; i < 6; i += 1) win.document.getElementById(`q_${i}`).value = '';
  scanCalls = 0;
  const assistReRender = createFormAssist({
    fe: wrappedFe,
    scopes: () => [formEl],
    allowed: () => true,
    previewed: () => false,
    consent: () => false,
    selectEmpty: (el) => !el.value,
    highlight: () => {},
    attached: () => {},
    text: async (el, val) => {
      el.value = val;
      if (el.id === 'q_0') {
        const old = win.document.getElementById('q_1');
        const replacement = win.document.createElement('input');
        replacement.id = 'q_1';
        replacement.name = 'q_1';
        old.replaceWith(replacement);
      }
      return true;
    },
    check: async () => true,
    radio: async () => true,
    select: async () => true,
    listbox: async () => true,
  });
  const rerenderRes = await assistReRender.answer([
    { key: 'name:q_0', answer: 'first' },
    { key: 'name:q_1', answer: 'second' },
  ]);
  assert.deepEqual(
    rerenderRes.map((r) => r.status),
    ['filled', 'filled'],
  );
  assert.equal(win.document.getElementById('q_1').value, 'second');
});

test('field-engine preserves rootsCache on attribute settle() and incrementally updates added/removed shadow roots without document.querySelectorAll("*") storms', async (t) => {
  const { win } = mount(
    t,
    'https://careers.example.com/jobs/5/apply',
    '<form id="app"><div id="host-a"></div></form>',
  );
  const hostA = win.document.getElementById('host-a');
  const shadowA = hostA.attachShadow({ mode: 'open' });
  shadowA.innerHTML = '<input id="in-a">';

  let fullDocStarScans = 0;
  const origDocQsa = win.document.querySelectorAll.bind(win.document);
  win.document.querySelectorAll = (selector) => {
    if (selector === '*') fullDocStarScans += 1;
    return origDocQsa(selector);
  };

  const fe = createFieldEngine({ idleMs: 15, maxMs: 200 });
  assert.equal(fe.queryAll('input').length, 1);
  assert.equal(fullDocStarScans, 1, 'initial shadow discovery performs 1 full document scan');

  // 1. Attribute-only mutation during settle() must NOT wipe rootsCache or rescan document.querySelectorAll('*').
  const settleAttr = fe.settle(15, 200);
  win.document.getElementById('app').setAttribute('aria-busy', 'true');
  await settleAttr;
  assert.equal(fe.queryAll('input').length, 1);
  assert.equal(fullDocStarScans, 1, 'attribute-only settle() preserved rootsCache without full scan');

  // 2. childList mutation adding a new shadow host and removing hostA updates rootsCache incrementally.
  const settleChild = fe.settle(15, 200);
  const wrapper = win.document.createElement('section');
  const hostB = win.document.createElement('div');
  const shadowB = hostB.attachShadow({ mode: 'open' });
  shadowB.innerHTML = '<input id="in-b">';
  wrapper.appendChild(hostB);
  win.document.getElementById('app').appendChild(wrapper);
  hostA.remove();
  await settleChild;

  const inputs = fe.queryAll('input');
  assert.deepEqual(inputs.map((el) => el.id), ['in-b']);
  assert.equal(fullDocStarScans, 1, 'childList settle() scanned only added subtrees and pruned removed shadow host');
});

test('Yes and No buttons are one question that autofill answers and undo clears', async (t) => {
  const { win } = mount(
    t,
    'https://jobs.ashbyhq.com/acme/1/application',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <label for="email">Email</label><input id="email" type="email">
      <div class="ashby-application-form-field-entry"><label class="_required_x">Will you now or in the future require visa sponsorship?</label>
        <div role="group" class="_yesno_x"><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button><input type="checkbox" name="q1"></div></div>
      <div role="group"><button type="button" aria-pressed="false">Bold</button><button type="button" aria-pressed="false">Italic</button></div>
    </form>`,
  );
  const buttons = [...win.document.querySelectorAll('[aria-pressed]')];
  for (const button of buttons.slice(0, 2)) {
    button.addEventListener('click', () => {
      const on = button.getAttribute('aria-pressed') !== 'true';
      for (const other of buttons.slice(0, 2)) other.setAttribute('aria-pressed', String(on && other === button));
    });
  }
  const pressed = () => buttons.map((button) => button.getAttribute('aria-pressed') === 'true');
  const fe = createFieldEngine();
  assert.deepEqual(
    fe.fieldControls(win.document.body).map((el) => el.id || el.name || el.textContent),
    ['resume', 'email', 'Yes', 'No'],
  );
  await injectedFill({ ...VAULT, needsSponsorship: false });
  assert.deepEqual(pressed(), [false, true, false, false]);
  await injectedUndo();
  assert.deepEqual(pressed(), [false, false, false, false]);
});

const greenhouseSelect = (id, label) => `<div class="select"><div class="select__container">
  <label id="${id}-label" for="${id}">${label}<span aria-hidden="true">*</span></label>
  <div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div>
    <div class="select__input-container"><input class="select__input" id="${id}" type="text" role="combobox" aria-expanded="false" aria-required="true" aria-labelledby="${id}-label"></div></div></div></div></div></div>`;

test('a Greenhouse dropdown opens on mouseup and shows its value beside the input', async (t) => {
  const { win, byId } = mount(
    t,
    'https://job-boards.greenhouse.io/acme/jobs/1',
    `<form aria-label="Job application">${greenhouseSelect('q1', 'Have you worked here before?')}</form>`,
  );
  const input = byId('q1');
  const control = input.closest('.select__control');
  control.addEventListener('mouseup', () => {
    const open = input.getAttribute('aria-expanded') === 'true';
    input.setAttribute('aria-expanded', String(!open));
    byId('q1-list')?.remove();
    if (open) return;
    input.setAttribute('aria-controls', 'q1-list');
    control.insertAdjacentHTML('afterend', '<div role="listbox" id="q1-list"><div role="option">Yes</div><div role="option">No</div></div>');
    for (const option of byId('q1-list').children) {
      option.addEventListener('click', () => {
        control.querySelector('.select__value-container').insertAdjacentHTML('afterbegin', `<div class="select__single-value">${option.textContent}</div>`);
        input.setAttribute('aria-expanded', 'false');
        byId('q1-list').remove();
      });
    }
  });
  const fe = createFieldEngine({ idleMs: 20, maxMs: 200 });
  assert.equal(fe.listboxEmpty(input), true);
  assert.deepEqual((await fe.openListbox(input)).map((option) => option.textContent), ['Yes', 'No']);
  await fe.closeListbox(input);
  input.setAttribute('aria-expanded', 'false');
  byId('q1-list')?.remove();
  assert.equal(await fe.chooseListbox(input, 'No'), true);
  assert.equal(win.document.querySelector('.select__single-value').textContent, 'No');
  assert.equal(fe.listboxEmpty(input), false);
});

test('a Lever location keeps only a picked place, and its label leaves out the status texts', async (t) => {
  const { win, byId } = mount(
    t,
    'https://jobs.lever.co/acme/1/apply',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <li class="application-question"><label><div class="application-label">Current location <span class="required">✱</span></div>
        <div class="application-field"><input class="location-input" id="loc" type="text" name="location" required>
          <div class="dropdown-container"><div class="dropdown-results"></div><div class="dropdown-no-results">No location found</div></div></div></label></li>
      <li class="application-question custom-question"><div><div class="application-label"><div class="text">Which university did you attend?<span class="required">✱</span></div></div>
        <div class="application-field"><select name="cards[1][field0]" required><option value="">Select...</option><option>MIT</option></select></div></div></li>
    </form>`,
  );
  const input = byId('loc');
  let picked = '';
  input.addEventListener('keyup', () => {
    const panel = win.document.querySelector('.dropdown-results');
    if (input.value !== 'Austin') return;
    panel.innerHTML = '<div>Austin, MN, USA</div><div>Austin, TX, USA</div>';
    for (const place of panel.children)
      place.addEventListener('click', () => {
        picked = place.textContent;
        input.value = picked;
        panel.innerHTML = '';
      });
  });
  input.addEventListener('blur', () => {
    if (input.value !== picked) input.value = '';
  });
  const fe = createFieldEngine({ idleMs: 20, maxMs: 200 });
  assert.equal(fe.cleanLabel(fe.rawLabel(input)), 'Current location');
  assert.equal(fe.cleanLabel(fe.rawLabel(win.document.querySelector('select'))), 'Which university did you attend?');
  assert.equal(await fe.chooseListbox(input, 'Austin, Texas, United States'), true);
  assert.equal(input.value, 'Austin, TX, USA');
  picked = '';
  input.value = '';
  assert.equal(await fe.chooseListbox(input, 'Austin'), false, 'two Austins and no state: not guessed');
  assert.equal(input.value, '');
});

test('the résumé goes to the résumé upload, not to one that only autofills the form', async (t) => {
  const { win } = mount(
    t,
    'https://jobs.ashbyhq.com/acme/1/application',
    `<form aria-label="Job application">
      <div class="_upload"><p>Autofill from resume</p><p>Upload your resume here to autofill key application fields.</p><input type="file" id="auto"></div>
      <div role="group" aria-labelledby="up" aria-required="true"><div id="up">Resume/CV<span class="required">*</span></div><label for="cv">Attach</label><input type="file" id="cv"></div>
    </form>`,
  );
  const inputs = createFieldEngine().fileInputs(win.document);
  assert.deepEqual(
    inputs.map((item) => [item.el.id, item.role, item.label, item.required]),
    [['auto', 'autofill', inputs[0].label, false], ['cv', 'resume', 'Resume/CV', true]],
  );
});

test('a saved year without a month never becomes January', async (t) => {
  const { byId } = mount(t, 'https://careers.example.com/jobs/1/apply', sectionsForm);
  byId('start_0').setAttribute('placeholder', 'MM/YYYY');
  await injectedFill({
    ...VAULT,
    workHistory: [{ company: 'Globex', title: 'Engineer', startDate: '2019', endDate: '2021' }],
    education: [{ school: 'State University', degree: "Bachelor's Degree", endDate: '2018' }],
  });
  assert.equal(byId('company_0').value, 'Globex');
  assert.equal(byId('start_0').value, '', 'the month is left for the person');
  assert.equal(byId('end_month_0').value, '');
  assert.equal(byId('end_year_0').value, '2018');
});

test('undo clicks a checkbox back, so a page that listens for clicks notices', async (t) => {
  const { byId } = mount(t, 'https://careers.example.com/jobs/1/apply', sectionsForm);
  await injectedFill({ ...VAULT, ...SECTIONS, workHistory: SECTIONS.workHistory.slice(0, 1) });
  assert.equal(byId('current_0').checked, true);
  let clicks = 0;
  byId('current_0').addEventListener('click', () => (clicks += 1));
  await injectedUndo();
  assert.equal(clicks, 1);
  assert.equal(byId('current_0').checked, false);
});

test('accents do not hide a résumé form or an option', async (t) => {
  const { byId } = mount(
    t,
    'https://careers.example.com/jobs/1/apply',
    `<form><h2>Apply for Platform Engineer</h2> <p>Attach your résumé</p>
      <label for="email">Email</label><input id="email" type="email">
      <label for="city">Which office is nearest to your home city today?</label>
      <select id="city"><option value="">Select</option><option value="mtl">Montréal</option><option value="tor">Toronto</option></select>
    </form>`,
  );
  await injectedFill({
    ...VAULT,
    answers: [{ question: 'Which office is nearest to your home city today?', answer: 'Montreal' }],
  });
  assert.equal(byId('email').value, 's@example.com');
  assert.equal(byId('city').value, 'mtl');
});

test('two fills in a row leave no outline behind', async (t) => {
  const { byId } = mount(
    t,
    'https://careers.example.com/jobs/1/apply',
    `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">
      <label for="email">Email</label><input id="email" type="email"></form>`,
  );
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await injectedFill(VAULT);
  await injectedUndo();
  t.mock.timers.tick(700);
  await injectedFill(VAULT);
  t.mock.timers.tick(3000);
  assert.equal(byId('email').style.outline, '');
});

test('the résumé goes only to an upload that asks for it', async (t) => {
  const { win } = mount(t, 'https://careers.example.com/jobs/1/apply', '');
  const uploads = (html, options) => {
    win.document.body.innerHTML = `<form>${html}</form>`;
    const items = createFieldEngine().fileInputs(win.document, options);
    return Object.fromEntries(items.map((item) => [item.el.id, item.role]));
  };
  assert.deepEqual(
    uploads(`<fieldset><legend>Attach your résumé and other documents</legend>
      <label for="cv">Resume</label><input id="cv" type="file">
      <label for="letter">Cover letter</label><input id="letter" type="file">
      <label for="grades">Transcript</label><input id="grades" type="file"></fieldset>`),
    { cv: 'resume', letter: 'cover', grades: 'other' },
  );
  assert.deepEqual(uploads('<label for="a">Resume / Cover letter</label><input id="a" type="file">'), {
    a: 'resume',
  });
  assert.deepEqual(uploads('<label for="a">Transcript</label><input id="a" type="file">'), {
    a: 'other',
  });
  const generic = '<label for="a">Upload file</label><input id="a" type="file">';
  assert.deepEqual(uploads(generic), { a: 'resume' });
  assert.deepEqual(uploads(generic, { resumeKey: 'id:cv' }), { a: 'other' });
});

test('an option is matched by its own text before punctuation is ignored', async (t) => {
  mount(t, 'https://careers.example.com/jobs/1/apply', '');
  const { pickOption } = createFieldEngine();
  const languages = ['C', 'C++', 'C#'];
  assert.equal(pickOption(languages, 'C++'), 1);
  assert.equal(pickOption(languages, 'C#'), 2);
  assert.equal(pickOption(['C++', 'C#'], 'C'), -1);
});

test('undo clears a dropdown choice, and says so when the page keeps it', async (t) => {
  const { win, byId } = mount(
    t,
    'https://job-boards.greenhouse.io/acme/jobs/1',
    `<form aria-label="Job application">${['q1', 'q2', 'q3'].map((id) => greenhouseSelect(id, id)).join('')}</form>`,
  );
  const choose = (id) =>
    byId(id)
      .closest('.select__control')
      .querySelector('.select__value-container')
      .insertAdjacentHTML('afterbegin', '<div class="select__single-value">No</div>');
  for (const id of ['q1', 'q2', 'q3']) choose(id);
  const drop = (id) => byId(id).closest('.select__control').querySelector('.select__single-value')?.remove();
  byId('q1').addEventListener('keydown', (event) => event.key === 'Backspace' && drop('q1'));
  byId('q2')
    .closest('.select__control')
    .insertAdjacentHTML('beforeend', '<div class="select__clear-indicator" aria-hidden="true"></div>');
  win.document.querySelector('.select__clear-indicator').addEventListener('mousedown', () => drop('q2'));
  globalThis.__linearJobAutofillUndo = ['q1', 'q2', 'q3'].map((id) => ({ kind: 'listbox', el: byId(id), prevValue: '' }));
  assert.deepEqual(await pageUndo(), { restored: 2, left: 1 });
  assert.equal(win.document.querySelectorAll('.select__single-value').length, 1);
});
