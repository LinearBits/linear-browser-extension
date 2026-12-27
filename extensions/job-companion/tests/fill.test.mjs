import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import {
  fillFormFromVault,
  undoLastAutofill,
  PROVIDER_SUPPORT,
  COVERAGE_STORAGE_KEY,
} from '../fill.js';
import { aiApplyPageAction } from '../ai-apply-page.js';

// Real DOM for every fixture below: one happy-dom window whose body each test
// replaces. `el()` records the events dispatched on a control in `.events`.
let harnessWindow = null;
const harness = () => {
  harnessWindow ||= new Window({ url: 'https://careers.example.com/apply' });
  return harnessWindow;
};
const ATTRIBUTES = {
  type: 'type',
  name: 'name',
  id: 'id',
  placeholder: 'placeholder',
  autocomplete: 'autocomplete',
  ariaLabel: 'aria-label',
  dataAutomationId: 'data-automation-id',
};

function el(tag, attributes = {}) {
  const doc = harness().document;
  const node = doc.createElement(tag);
  for (const [key, attr] of Object.entries(ATTRIBUTES)) {
    if (attributes[key]) node.setAttribute(attr, attributes[key]);
  }
  for (const option of attributes.options || []) {
    const item = doc.createElement('option');
    item.value = option.value;
    item.textContent = option.textContent;
    node.appendChild(item);
  }
  if (attributes.textContent) node.textContent = attributes.textContent;
  if (attributes.disabled) node.disabled = true;
  if (attributes.value) node.value = attributes.value;
  node.events = [];
  const dispatch = node.dispatchEvent.bind(node);
  node.dispatchEvent = (event) => {
    if (!event.eventPhase) node.events.push(event.type);
    return dispatch(event);
  };
  return node;
}

function buildForm(
  controls,
  {
    action = '/apply',
    ariaLabel = 'Job application',
    text = 'Job application — submit your application. Resume, cover letter, email, first name.',
  } = {},
) {
  const doc = harness().document;
  const form = doc.createElement('form');
  form.setAttribute('action', action);
  if (ariaLabel) form.setAttribute('aria-label', ariaLabel);
  const intro = doc.createElement('p');
  intro.textContent = text;
  form.appendChild(intro);
  for (const control of controls) {
    const row = doc.createElement('div');
    row.appendChild(control);
    form.appendChild(row);
  }
  return form;
}

const DOM_GLOBALS = [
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

function installDom(nodes, t, extras = {}) {
  const win = harness();
  const keys = [...DOM_GLOBALS, ...Object.keys(extras)];
  const originals = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  for (const key of DOM_GLOBALS) globalThis[key] = win[key];
  globalThis.getComputedStyle = win.getComputedStyle.bind(win);
  for (const [key, value] of Object.entries(extras)) globalThis[key] = value;
  win.document.body.replaceChildren(...nodes);
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
}

test('autofill probes and fills only a positively identified application form', async (t) => {
  const button = (textContent) => el('button', { type: 'submit', textContent });
  const newsletterEmail = el('input', { type: 'email', name: 'email', autocomplete: 'email' });
  const newsletter = buildForm([newsletterEmail, button('Subscribe')], {
    action: '/subscribe',
    ariaLabel: '',
    text: 'Newsletter subscription',
  });
  const applicationEmail = el('input', { type: 'email', name: 'email', autocomplete: 'email' });
  const applicationFirstName = el('input', { type: 'text', name: 'first_name' });
  const application = buildForm(
    [applicationEmail, applicationFirstName, button('Submit application')],
    { ariaLabel: '', text: 'Job application — submit your application' },
  );
  const strayEmail = el('input', { type: 'email', name: 'email', autocomplete: 'email' });
  const loanEmail = el('input', { type: 'email', name: 'email', autocomplete: 'email' });
  const loanName = el('input', { type: 'text', name: 'full_name' });
  const loanDocument = el('input', { type: 'file', name: 'proof_of_income' });
  const loan = buildForm([loanEmail, loanName, loanDocument, button('Submit application')], {
    ariaLabel: '',
    text: 'Loan application — submit your application',
  });

  installDom([newsletter, application, strayEmail], t);
  assert.equal(await fillFormFromVault(null, 'https://careers.example.com/apply'), true);
  assert.equal(
    await fillFormFromVault(
      { fullName: 'Ada Lovelace', email: 'ada@example.com' },
      'https://careers.example.com/apply',
    ),
    2,
  );
  assert.equal(applicationEmail.value, 'ada@example.com');
  assert.equal(applicationFirstName.value, 'Ada');
  assert.equal(newsletterEmail.value, '');
  assert.equal(strayEmail.value, '');

  installDom([newsletter, strayEmail], t);
  assert.equal(await fillFormFromVault(null, 'https://careers.example.com/jobs'), false);
  assert.equal(await fillFormFromVault({ email: 'ada@example.com' }, 'https://careers.example.com/jobs'), 0);
  assert.equal(newsletterEmail.value, '');

  installDom([loan], t);
  const spoofedAtsUrl = 'https://finance.example.com/apply?next=greenhouse.io';
  assert.equal(await fillFormFromVault(null, spoofedAtsUrl), false);
  assert.equal(
    await fillFormFromVault({ fullName: 'Ada Lovelace', email: 'ada@example.com' }, spoofedAtsUrl),
    0,
  );
  assert.equal(loanEmail.value, '');
  assert.equal(loanName.value, '');
});

const VAULT = {
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Remote',
  address: '1 Main St',
  linkedinUrl: 'https://linkedin.com/in/sam',
  githubUrl: 'https://github.com/sam',
  portfolioUrl: 'https://sam.dev',
  salaryExpectation: '$150k',
  gender: 'Female',
  veteranStatus: 'I am not a protected veteran',
  disabilityStatus: 'No, I do not have a disability',
  workAuthorized: true,
  needsSponsorship: false,
};
const EXPECTED = {
  firstName: 'Sam',
  lastName: 'Rivera',
  fullName: 'Sam Rivera',
  email: VAULT.email,
  phone: VAULT.phone,
  location: VAULT.location,
  linkedin: VAULT.linkedinUrl,
  github: VAULT.githubUrl,
  portfolio: VAULT.portfolioUrl,
};

// Provider fixtures: role → a control whose attrs the real map selector resolves.
const PROVIDER_FIXTURES = {
  Greenhouse: {
    href: 'https://boards.greenhouse.io/acme/jobs/1',
    support: 'full',
    text: {
      firstName: () => el('input', { id: 'first_name' }),
      lastName: () => el('input', { id: 'last_name' }),
      email: () => el('input', { id: 'email', type: 'email' }),
      phone: () => el('input', { id: 'phone', type: 'tel' }),
      location: () => el('input', { autocomplete: 'address-level2' }),
    },
    consent: {
      gender: () => el('select', { id: 'gender' }),
      veteranStatus: () => el('select', { id: 'veteran_status' }),
      disabilityStatus: () => el('select', { id: 'disability_status' }),
    },
    file: () => el('input', { type: 'file', name: 'resume' }),
  },
  Lever: {
    href: 'https://jobs.lever.co/acme/abc',
    support: 'full',
    text: {
      fullName: () => el('input', { name: 'name' }),
      email: () => el('input', { name: 'email', type: 'email' }),
      phone: () => el('input', { name: 'phone', type: 'tel' }),
      location: () => el('input', { name: 'location' }),
      linkedin: () => el('input', { name: 'urls[LinkedIn]' }),
      github: () => el('input', { name: 'urls[GitHub]' }),
      portfolio: () => el('input', { name: 'urls[Portfolio]' }),
    },
    file: () => el('input', { type: 'file', name: 'resume' }),
  },
  Ashby: {
    href: 'https://jobs.ashbyhq.com/acme/xyz',
    support: 'full',
    text: {
      fullName: () => el('input', { name: '_systemfield_name' }),
      email: () => el('input', { name: '_systemfield_email', type: 'email' }),
      phone: () => el('input', { name: '_systemfield_phone', type: 'tel' }),
      linkedin: () => el('input', { name: '_systemfield_linkedin' }),
      github: () => el('input', { name: 'github' }),
    },
    file: () => el('input', { type: 'file' }),
  },
  Workable: {
    href: 'https://acme.workable.com/j/ABC123',
    support: 'full',
    text: {
      firstName: () => el('input', { name: 'firstname' }),
      lastName: () => el('input', { name: 'lastname' }),
      email: () => el('input', { name: 'email', type: 'email' }),
      phone: () => el('input', { name: 'phone', type: 'tel' }),
      location: () => el('input', { name: 'address' }),
      linkedin: () => el('input', { name: 'linkedin' }),
      github: () => el('input', { name: 'github' }),
    },
    file: () => el('input', { type: 'file', name: 'resume' }),
  },
  Workday: {
    href: 'https://acme.wd1.myworkdayjobs.com/careers/job/x',
    support: 'core',
    vault: { ...VAULT, location: 'Austin, TX, USA' },
    expected: { city: 'Austin' },
    text: {
      firstName: () => el('input', { dataAutomationId: 'legalNameSection_firstName' }),
      lastName: () => el('input', { dataAutomationId: 'legalNameSection_lastName' }),
      email: () => el('input', { dataAutomationId: 'email', type: 'email' }),
      phone: () => el('input', { dataAutomationId: 'phone-number', type: 'tel' }),
      city: () => el('input', { dataAutomationId: 'addressSection_city' }),
    },
    file: () => el('input', { type: 'file', dataAutomationId: 'file-upload-input-ref' }),
  },
  iCIMS: {
    href: 'https://careers-acme.icims.com/jobs/1/apply',
    support: 'core',
    vault: { ...VAULT, location: 'Austin, TX, USA' },
    expected: { city: 'Austin' },
    text: {
      firstName: () => el('input', { id: 'firstname' }),
      lastName: () => el('input', { id: 'lastname' }),
      email: () => el('input', { id: 'email', type: 'email' }),
      phone: () => el('input', { id: 'phone', type: 'tel' }),
      city: () => el('input', { id: 'city' }),
    },
    file: () => el('input', { type: 'file' }),
  },
  BambooHR: {
    href: 'https://acme.bamboohr.com/careers/1',
    support: 'full',
    vault: { ...VAULT, location: 'Austin, TX, USA' },
    expected: { city: 'Austin' },
    text: {
      firstName: () => el('input', { name: 'firstName' }),
      lastName: () => el('input', { name: 'lastName' }),
      email: () => el('input', { name: 'email', type: 'email' }),
      city: () => el('input', { name: 'city' }),
    },
    file: () => el('input', { type: 'file' }),
  },
};

async function mountProvider(spec, t, { omit = [] } = {}) {
  const byRole = {};
  const controls = [];
  const fileEl = spec.file();
  controls.push(fileEl);
  for (const [role, make] of Object.entries(spec.text)) {
    if (omit.includes(role)) continue;
    const control = make();
    byRole[role] = control;
    controls.push(control);
  }
  for (const [role, make] of Object.entries(spec.consent || {})) {
    if (omit.includes(role)) continue;
    const control = make();
    byRole[role] = control;
    controls.push(control);
  }
  const scope = buildForm(controls);
  installDom([scope], t);
  const report = {};
  const count = await fillFormFromVault(spec.vault || VAULT, spec.href, report);
  return { count, report, byRole, fileEl, controls };
}

for (const [name, spec] of Object.entries(PROVIDER_FIXTURES)) {
  test(`autofill ${name}: every mapped role resolves, files/consent are reported not filled`, async (t) => {
    const { report, byRole, fileEl } = await mountProvider(spec, t);

    assert.equal(report.provider, name);
    assert.equal(report.support, spec.support);
    assert.ok(Array.isArray(report.fields) && report.fields.length > 0);

    // Every mapped text role committed its value via the native prototype setter,
    // and dispatched input + change (the React/Vue-safe path).
    const expected = { ...EXPECTED, ...spec.expected };
    for (const role of Object.keys(spec.text)) {
      const control = byRole[role];
      assert.equal(control.value, expected[role], `${name} ${role} value`);
      assert.deepEqual(control.events, ['input', 'change'], `${name} ${role} events`);
      const entry = report.fields.find((f) => f.via === 'map' && f.role === role);
      assert.ok(entry, `${name} report has ${role}`);
      assert.equal(entry.status, 'filled', `${name} ${role} status`);
    }

    // Résumé file input is never scripted — reported for a manual attach.
    assert.equal(fileEl.value, '');
    const resume = report.fields.find((f) => f.via === 'map' && f.role === 'resumeFile');
    assert.ok(resume && resume.status === 'attach', `${name} resume reported attach`);

    // No mapped selector was silently dropped.
    assert.ok(!report.fields.some((f) => f.via === 'map' && f.status === undefined));
  });
}

test('autofill Greenhouse: EEO consent fields with vault values stay untouched', async (t) => {
  const { report, byRole } = await mountProvider(PROVIDER_FIXTURES.Greenhouse, t);
  for (const role of ['gender', 'veteranStatus', 'disabilityStatus']) {
    assert.equal(byRole[role].value, '', `${role} left blank`);
    assert.deepEqual(byRole[role].events, [], `${role} received no events`);
    const entry = report.fields.find((f) => f.via === 'map' && f.role === role);
    assert.ok(entry && entry.status === 'consent', `${role} reported consent`);
  }
  assert.ok(report.coverage.consent >= 3);
});

test('autofill: a removed mapped selector degrades to not-found, never a wrong fill', async (t) => {
  const { report, byRole, count } = await mountProvider(PROVIDER_FIXTURES.Workday, t, { omit: ['email'] });
  const email = report.fields.find((f) => f.via === 'map' && f.role === 'email');
  assert.ok(email && email.status === 'not-found', 'email reported not-found');
  // The remaining fields still filled; email value landed nowhere.
  assert.equal(byRole.firstName.value, EXPECTED.firstName);
  for (const control of Object.values(byRole)) {
    assert.notEqual(control.value, VAULT.email, 'email value did not leak into another field');
  }
  assert.equal(count, 4); // firstName, lastName, phone, city
});

test('autofill: a generic EEO select is guarded even without a provider map', async (t) => {
  const email = el('input', { name: 'email', type: 'email' });
  const gender = el('select', { ariaLabel: 'Gender' });
  const resume = el('input', { type: 'file', name: 'resume' });
  const scope = buildForm([resume, email, gender]);
  installDom([scope], t);
  const report = {};
  const count = await fillFormFromVault(VAULT, 'https://careers.example.com/apply', report);
  assert.equal(count, 1); // only email
  assert.equal(email.value, VAULT.email);
  assert.equal(gender.value, '');
  assert.deepEqual(gender.events, []);
  assert.equal(report.provider, null);
});

test('autofill: coverage telemetry accumulates per-provider counters in extension storage', async (t) => {
  const store = {};
  const chrome = {
    storage: {
      local: {
        get: (key) => Promise.resolve({ [key]: store[key] }),
        set: (obj) => {
          Object.assign(store, obj);
          return Promise.resolve();
        },
      },
    },
  };
  const spec = PROVIDER_FIXTURES.Greenhouse;
  const controls = [spec.file(), spec.text.email(), spec.text.firstName()];
  const scope = buildForm(controls);
  installDom([scope], t, { chrome });
  const flush = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  await fillFormFromVault(VAULT, spec.href);
  await flush();
  await fillFormFromVault(VAULT, spec.href); // accumulates onto the first run's counters
  await flush();
  const bucket = store[COVERAGE_STORAGE_KEY];
  assert.ok(bucket && bucket.greenhouse, 'greenhouse counters written');
  assert.equal(bucket.greenhouse.runs, 2);
  assert.ok(bucket.greenhouse.mapped >= 2, 'mapped counters accumulate across runs');
  assert.ok(bucket.greenhouse.resolved >= 2, 'resolved counters accumulate across runs');
});

test('PROVIDER_SUPPORT declares a level for every mapped provider', async () => {
  for (const provider of ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday', 'icims', 'taleo', 'ziprecruiter', 'glassdoor', 'indeed', 'breezy', 'bamboohr']) {
    assert.ok(['full', 'core', 'best-effort'].includes(PROVIDER_SUPPORT[provider]), `${provider} support`);
  }
});

test('autofill applies user-defined custom field rules before standard passes', async (t) => {
  const customInput = el('input', { id: 'my-custom-portfolio-input' });
  const emailInput = el('input', { id: 'email', type: 'email' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), emailInput, customInput]);
  installDom([scope], t);

  const vaultWithCustomRules = {
    ...VAULT,
    customFieldRules: [
      { selector: '#my-custom-portfolio-input', role: 'portfolio', strategy: 'text' },
    ],
  };

  const report = {};
  const count = await fillFormFromVault(vaultWithCustomRules, 'https://custom-ats.example.com/apply', report);
  assert.equal(count, 2);
  assert.equal(customInput.value, VAULT.portfolioUrl);
  assert.equal(emailInput.value, VAULT.email);
  const customEntry = report.fields.find((f) => f.via === 'custom');
  assert.ok(customEntry && customEntry.status === 'filled');
});

test('autofill custom field rules enforce host scoping, consent/EEO guards, fillability, and select/radio strategies', async (t) => {
  const hostScoped = el('input', { id: 'host-only-field' });
  const eeoInput = el('input', { id: 'custom-gender', ariaLabel: 'Gender Identity' });
  const readOnlyInput = el('input', { id: 'readonly-field' });
  readOnlyInput.readOnly = true;
  const checkboxInput = el('input', { id: 'agree-checkbox', type: 'checkbox' });
  const relocateSelect = el('select', {
    id: 'custom-relocate',
    options: [
      { value: '', textContent: 'Select...', index: 0 },
      { value: 'yes', textContent: 'Yes', index: 1 },
      { value: 'no', textContent: 'No', index: 2 },
    ],
  });
  const scope = buildForm([
    el('input', { type: 'file', name: 'resume' }),
    el('input', { id: 'email', type: 'email' }),
    hostScoped,
    eeoInput,
    readOnlyInput,
    checkboxInput,
    relocateSelect,
  ]);
  installDom([scope], t);

  const customVault = {
    ...VAULT,
    willingToRelocate: true,
    customFieldRules: [
      { selector: '#host-only-field', role: 'portfolio', strategy: 'text', host: 'other-domain.example.com' },
      { selector: '#custom-gender', role: 'gender', strategy: 'text' },
      { selector: '#custom-gender', role: 'firstName', strategy: 'text' },
      { selector: '#readonly-field', role: 'firstName', strategy: 'text' },
      { selector: '#agree-checkbox', role: 'firstName', strategy: 'text' },
      { selector: '#custom-relocate', role: 'willingToRelocate', strategy: 'select', host: 'apply.acme.example.com' },
    ],
  };

  const report = {};
  const count = await fillFormFromVault(customVault, 'https://sub.apply.acme.example.com/jobs/1', report);
  assert.equal(hostScoped.value, '', 'foreign-host rule skipped');
  assert.equal(eeoInput.value, '', 'EEO role and consent signature blocked in Pass 0');
  assert.equal(readOnlyInput.value, '', 'readOnly input skipped in Pass 0');
  assert.equal(checkboxInput.value, 'on', 'non-fillable checkbox input skipped in Pass 0');
  assert.deepEqual(checkboxInput.events, []);
  assert.equal(relocateSelect.value, 'yes', 'matching subdomain select rule applied via setSelect');
  assert.equal(count, 2); // custom-relocate + email
  assert.ok(report.fields.some((f) => f.via === 'custom' && f.status === 'consent'));
  assert.ok(
    report.fields.some((f) => f.via === 'custom' && f.strategy === 'select' && f.status === 'filled'),
  );
});

test('autofill stays self-contained when serialized for scripting injection', async (t) => {
  const injected = Function(`"use strict"; return (${fillFormFromVault.toString()});`)();
  const email = el('input', { id: 'email', type: 'email' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), email]);
  installDom([scope], t);
  // Recompiled in a bare scope with no module bindings — must still run + fill.
  const report = {};
  const count = await injected(VAULT, 'https://boards.greenhouse.io/acme/jobs/1', report);
  assert.equal(count, 1);
  assert.equal(email.value, VAULT.email);
  assert.equal(report.provider, 'Greenhouse');
});

test('autofill dryRun preview, selective fill, and 1-click undoLastAutofill (F13)', async (t) => {
  const firstName = el('input', { id: 'first_name' });
  const lastName = el('input', { id: 'last_name' });
  const email = el('input', { id: 'email', type: 'email' });
  const phone = el('input', { id: 'phone', type: 'tel' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), firstName, lastName, email, phone]);
  installDom([scope], t);

  // 1. Dry-run preview returns field diffs without mutating DOM or firing events
  const previewRes = await fillFormFromVault(
    { ...VAULT, dryRun: true, returnPreview: true },
    'https://boards.greenhouse.io/acme/jobs/1',
  );
  assert.equal(previewRes.dryRun, true);
  assert.equal(previewRes.provider, 'Greenhouse');
  assert.equal(previewRes.count, 4);
  assert.equal(previewRes.preview.length, 4);
  assert.equal(firstName.value, '', 'dryRun leaves firstName untouched');
  assert.equal(email.value, '', 'dryRun leaves email untouched');
  assert.deepEqual(firstName.events, []);

  // 2. Selective fill applies ONLY selected field keys
  const chosenKeys = previewRes.preview
    .filter((item) => item.role === 'firstName' || item.role === 'email')
    .map((item) => item.key);
  assert.equal(chosenKeys.length, 2);

  const selectiveRes = await fillFormFromVault(
    { ...VAULT, selectedFieldKeys: chosenKeys, returnPreview: true },
    'https://boards.greenhouse.io/acme/jobs/1',
  );
  assert.equal(selectiveRes.count, 2);
  assert.equal(selectiveRes.undoAvailable, true);
  assert.equal(firstName.value, EXPECTED.firstName);
  assert.equal(email.value, EXPECTED.email);
  assert.equal(lastName.value, '', 'unselected lastName stays empty');
  assert.equal(phone.value, '', 'unselected phone stays empty');

  // 3. 1-click undoLastAutofill reverts filled fields back to previous values & stays self-contained
  const pageUndo = Function(`"use strict"; return (${undoLastAutofill.toString()});`)();
  const injectedUndo = async () => (await pageUndo()).restored;
  const restored = await injectedUndo();
  assert.equal(restored, 2);
  assert.equal(firstName.value, '');
  assert.equal(email.value, '');
  assert.equal(await injectedUndo(), 0, 'second undo is a safe no-op');
});

test('autofill enterprise ATS maps: Rippling, Personio, Recruitee, and Pinpoint (F20)', async (t) => {
  const cases = [
    {
      name: 'Rippling',
      href: 'https://ats.rippling.com/acme/jobs/123',
      controls: () => ({
        firstName: el('input', { name: 'first_name' }),
        lastName: el('input', { name: 'last_name' }),
        email: el('input', { name: 'email', type: 'email' }),
      }),
    },
    {
      name: 'Personio',
      href: 'https://acme.jobs.personio.de/job/999',
      controls: () => ({
        firstName: el('input', { name: 'first_name' }),
        lastName: el('input', { name: 'last_name' }),
        email: el('input', { name: 'email', type: 'email' }),
      }),
    },
    {
      name: 'Recruitee',
      href: 'https://acme.recruitee.com/o/backend-engineer',
      controls: () => ({
        fullName: el('input', { name: 'candidate[name]' }),
        email: el('input', { name: 'candidate[email]', type: 'email' }),
        phone: el('input', { name: 'candidate[phone]', type: 'tel' }),
      }),
    },
    {
      name: 'Pinpoint',
      href: 'https://acme.pinpointhq.com/postings/abc',
      controls: () => ({
        firstName: el('input', { name: 'application[first_name]' }),
        lastName: el('input', { name: 'application[last_name]' }),
        email: el('input', { name: 'application[email]', type: 'email' }),
      }),
    },
  ];

  for (const spec of cases) {
    const map = spec.controls();
    const scope = buildForm([el('input', { type: 'file', name: 'resume' }), ...Object.values(map)]);
    installDom([scope], t);
    const report = {};
    const count = await fillFormFromVault(VAULT, spec.href, report);
    assert.equal(report.provider, spec.name);
    assert.equal(count, Object.keys(map).length, `${spec.name} filled count`);
    for (const [role, control] of Object.entries(map)) {
      assert.equal(control.value, EXPECTED[role], `${spec.name} ${role}`);
    }
  }
});

test('autofill fills address parts and never puts the street into line 2', async (t) => {
  const email = el('input', { name: 'email', type: 'email' });
  const street = el('input', { name: 'address_line_1', ariaLabel: 'Address line 1' });
  const line2 = el('input', { name: 'address_line_2', ariaLabel: 'Address line 2' });
  const city = el('input', { name: 'city', ariaLabel: 'City' });
  const state = el('input', { name: 'state', ariaLabel: 'State' });
  const zip = el('input', { name: 'zip', ariaLabel: 'ZIP code' });
  const country = el('input', { name: 'country', ariaLabel: 'Country' });
  const scope = buildForm([email, street, line2, city, state, zip, country]);
  installDom([scope], t);
  const vault = {
    ...VAULT,
    addressLine2: 'Apt 4',
    city: 'Denver',
    region: 'Colorado',
    postalCode: '80202',
    country: 'United States',
  };
  await fillFormFromVault(vault, 'https://careers.example.com/apply', {});
  assert.equal(street.value, '1 Main St');
  assert.equal(line2.value, 'Apt 4');
  assert.equal(city.value, 'Denver');
  assert.equal(state.value, 'Colorado');
  assert.equal(zip.value, '80202');
  assert.equal(country.value, 'United States');

  const blankLine2 = el('input', { name: 'address_line_2', ariaLabel: 'Address line 2' });
  const cityFallback = el('input', { name: 'city', ariaLabel: 'City' });
  const second = buildForm([el('input', { name: 'email', type: 'email' }), blankLine2, cityFallback]);
  installDom([second], t);
  await fillFormFromVault(VAULT, 'https://careers.example.com/apply', {});
  assert.equal(blankLine2.value, '');
  assert.equal(cityFallback.value, 'Remote');
});

test('autofill keeps address parts out of questions that only mention them', async (t) => {
  const email = el('input', { name: 'email', type: 'email' });
  const why = el('textarea', { name: 'why', ariaLabel: 'Please state why you want to join us' });
  const where = el('input', { name: 'pref_country', ariaLabel: 'Which country would you like to work in?' });
  const team = el('input', { name: 'team', ariaLabel: 'Which unit are you applying to' });
  const scope = buildForm([email, why, where, team]);
  installDom([scope], t);
  await fillFormFromVault(
    { ...VAULT, region: 'Colorado', country: 'United States', addressLine2: 'Apt 4' },
    'https://careers.example.com/apply',
    {},
  );
  assert.equal(why.value, '');
  assert.equal(where.value, '');
  assert.equal(team.value, '');
});

test('F097: fillFormFromVault matches Workday strictly on URL hostname, never query strings like evil.example?.myworkdayjobs.com/', async (t) => {
  const email = el('input', { dataAutomationId: 'email', type: 'email' });
  const firstName = el('input', { dataAutomationId: 'legalNameSection_firstName' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), firstName, email]);
  installDom([scope], t);

  const spoofReport = {};
  await fillFormFromVault(VAULT, 'https://evil.example?.myworkdayjobs.com/', spoofReport);
  assert.notEqual(spoofReport.provider, 'Workday', 'query string must not spoof Workday provider');

  const legitReport = {};
  const email2 = el('input', { dataAutomationId: 'email', type: 'email' });
  const firstName2 = el('input', { dataAutomationId: 'legalNameSection_firstName' });
  const scope2 = buildForm([el('input', { type: 'file', name: 'resume' }), firstName2, email2]);
  installDom([scope2], t);
  await fillFormFromVault(VAULT, 'https://acme.wd1.myworkdayjobs.com/careers/job/1', legitReport);
  assert.equal(legitReport.provider, 'Workday');
  assert.equal(firstName2.value, EXPECTED.firstName);
});

test('F090: fillFormFromVault caches shadow root discovery per fill and finds scopeSelector inside Shadow DOM', async (t) => {
  const win = new Window({ url: 'https://careers.example.com/apply' });
  const globals = ['window', 'document', 'getComputedStyle', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'Node', 'NodeFilter'];
  const saved = Object.fromEntries(globals.map((k) => [k, globalThis[k]]));
  for (const k of globals) globalThis[k] = win[k];
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  t.after(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
    await win.happyDOM.close();
  });

  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <form data-linear-ai-apply-scope="1">
      <input type="file" name="resume" />
      <label for="fn">First Name</label><input id="fn" name="first_name" type="text" />
      <label for="ln">Last Name</label><input id="ln" name="last_name" type="text" />
      <label for="em">Email</label><input id="em" name="email" type="email" />
      <button type="submit">Submit application</button>
    </form>
  `;

  let wildcardWalks = 0;
  const origDocQsa = win.document.querySelectorAll.bind(win.document);
  win.document.querySelectorAll = (sel) => {
    if (sel === '*') wildcardWalks += 1;
    return origDocQsa(sel);
  };

  const count = await fillFormFromVault(
    { ...VAULT, scopeSelector: '[data-linear-ai-apply-scope="1"]' },
    'https://careers.example.com/apply',
    {},
  );
  assert.equal(count, 3, 'filled all 3 controls inside ShadowRoot using scopeSelector');
  assert.equal(shadow.getElementById('fn').value, EXPECTED.firstName);
  assert.equal(shadow.getElementById('ln').value, EXPECTED.lastName);
  assert.equal(shadow.getElementById('em').value, EXPECTED.email);
  assert.equal(wildcardWalks, 1, 'document.querySelectorAll("*") ran only once per fillFormFromVault call');
});

test('F090 & F097: aiApplyPageAction rejects spoofed embedded ATS iframe URLs, finds shadow-DOM markedScope, and avoids cloneNode in ownText', async (t) => {
  const win = new Window({ url: 'https://careers.example.com/jobs/123' });
  const globals = ['window', 'document', 'location', 'getComputedStyle', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Event', 'Node', 'NodeFilter'];
  const saved = Object.fromEntries(globals.map((k) => [k, globalThis[k]]));
  for (const k of globals) globalThis[k] = win[k];
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  t.after(async () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
    await win.happyDOM.close();
  });

  const pageOpts = { expectedUrl: win.location.href, allowedOrigins: [win.location.origin] };

  // 1. Spoofed iframe src with ?.myworkdayjobs.com/ must NOT be treated as an embedded ATS.
  win.document.body.innerHTML = `
    <iframe src="https://evil.example?.myworkdayjobs.com/apply"></iframe>
    <iframe src="http://boards.greenhouse.io/acme/jobs/1"></iframe>
  `;
  const spoofInspect = await aiApplyPageAction('inspect', pageOpts);
  assert.equal(spoofInspect.embeddedUrl, '', 'spoofed query URL and plaintext http iframe rejected');

  // 2. Genuine HTTPS embedded ATS iframe IS detected.
  win.document.body.innerHTML = `
    <iframe src="https://boards.greenhouse.io/embed/job_app?for=acme&token=123"></iframe>
  `;
  const legitInspect = await aiApplyPageAction('inspect', pageOpts);
  assert.equal(legitInspect.embeddedUrl, 'https://boards.greenhouse.io/embed/job_app?for=acme&token=123');

  // 3. Shadow-DOM form with excluded child text is inspected & described without calling cloneNode(true).
  win.document.body.innerHTML = '';
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <form data-linear-job-ai-apply-scope="1">
      <div class="field">
        <label for="why_role">Why do you want this role?<span aria-hidden="true">hidden</span><select><option>opt</option></select></label>
        <textarea id="why_role" name="why_role" required></textarea>
      </div>
      <input type="file" name="resume" />
      <button type="submit">Submit Application</button>
    </form>
  `;
  let cloneCalls = 0;
  const origClone = win.Node.prototype.cloneNode;
  win.Node.prototype.cloneNode = function (...args) {
    cloneCalls += 1;
    return origClone.apply(this, args);
  };
  const shadowInspect = await aiApplyPageAction('inspect', pageOpts);
  assert.equal(shadowInspect.kind, 'form');
  const shadowComplete = await aiApplyPageAction('complete', pageOpts);
  assert.ok(shadowComplete.questions.some((f) => f.label.includes('Why do you want this role?')));
  assert.equal(cloneCalls, 0, 'ownText uses TreeWalker instead of cloneNode(true)');
});
