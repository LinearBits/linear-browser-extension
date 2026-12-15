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

test('autofill probes and fills only a positively identified application form', (t) => {
  const originals = Object.fromEntries(
    ['document', 'getComputedStyle', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Event', 'setTimeout'].map(
      (key) => [key, globalThis[key]],
    ),
  );

  class ElementStub {
    constructor(tagName, attributes = {}) {
      this.tagName = tagName.toUpperCase();
      this.type = attributes.type || '';
      this.name = attributes.name || '';
      this.id = attributes.id || '';
      this.placeholder = attributes.placeholder || '';
      this.autocomplete = attributes.autocomplete || '';
      this.textContent = attributes.textContent || '';
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.readOnly = false;
      this.nodeType = 1;
      this.isConnected = true;
      this.parentElement = null;
      this.form = null;
      this._value = '';
      this._checked = false;
      this.events = [];
    }

    getAttribute(name) {
      if (name === 'aria-label') return '';
      if (name === 'autocomplete') return this.autocomplete;
      return null;
    }

    hasAttribute() {
      return false;
    }

    closest(selector) {
      if (selector === 'label') return null;
      if (selector.includes('form') || selector.includes('[role="form"]')) return this.form;
      return null;
    }

    getRootNode() {
      return globalThis.document;
    }

    dispatchEvent(event) {
      this.events.push(event.type);
      return true;
    }
  }

  class HTMLInputElementStub extends ElementStub {}
  class HTMLTextAreaElementStub extends ElementStub {}
  class HTMLSelectElementStub extends ElementStub {}
  for (const Type of [HTMLInputElementStub, HTMLTextAreaElementStub, HTMLSelectElementStub]) {
    Object.defineProperty(Type.prototype, 'value', {
      configurable: true,
      get() {
        return this._value;
      },
      set(value) {
        this._value = String(value);
      },
    });
  }
  Object.defineProperty(HTMLInputElementStub.prototype, 'checked', {
    configurable: true,
    get() {
      return this._checked;
    },
    set(value) {
      this._checked = Boolean(value);
    },
  });

  const input = (attributes) => new HTMLInputElementStub('input', attributes);
  const button = (textContent) => new ElementStub('button', { type: 'submit', textContent });
  const form = (textContent, action, controls) => {
    const scope = {
      action,
      textContent,
      style: {},
      hidden: false,
      nodeType: 1,
      isConnected: true,
      parentElement: null,
      getAttribute: () => '',
      hasAttribute: () => false,
      contains: (element) => controls.includes(element),
      querySelectorAll(selector) {
        if (selector === 'input, textarea, select, button') return controls;
        if (selector === 'input, textarea') return controls.filter((element) =>
          ['INPUT', 'TEXTAREA'].includes(element.tagName),
        );
        if (selector === 'select') return controls.filter((element) => element.tagName === 'SELECT');
        if (selector === 'input[type="radio"]') {
          return controls.filter((element) => element.tagName === 'INPUT' && element.type === 'radio');
        }
        return [];
      },
    };
    for (const control of controls) {
      control.form = scope;
      control.parentElement = scope;
    }
    return scope;
  };

  const newsletterEmail = input({ type: 'email', name: 'email', autocomplete: 'email' });
  const newsletter = form('Newsletter subscription', '/subscribe', [newsletterEmail, button('Subscribe')]);
  const applicationEmail = input({ type: 'email', name: 'email', autocomplete: 'email' });
  const applicationFirstName = input({ type: 'text', name: 'first_name' });
  const application = form('Job application — submit your application', '/apply', [
    applicationEmail,
    applicationFirstName,
    button('Submit application'),
  ]);
  const strayEmail = input({ type: 'email', name: 'email', autocomplete: 'email' });
  const loanEmail = input({ type: 'email', name: 'email', autocomplete: 'email' });
  const loanName = input({ type: 'text', name: 'full_name' });
  const loanDocument = input({ type: 'file', name: 'proof_of_income' });
  const loan = form('Loan application — submit your application', '/apply', [
    loanEmail,
    loanName,
    loanDocument,
    button('Submit application'),
  ]);
  let scopes = [newsletter, application];

  globalThis.document = {
    querySelectorAll(selector) {
      if (selector === 'form, [role="form"]') return scopes;
      return selector === 'input, textarea' ? [newsletterEmail, applicationEmail, applicationFirstName, strayEmail] : [];
    },
    querySelector() {
      return null;
    },
  };
  globalThis.getComputedStyle = () => ({
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    contentVisibility: 'visible',
  });
  globalThis.HTMLInputElement = HTMLInputElementStub;
  globalThis.HTMLTextAreaElement = HTMLTextAreaElementStub;
  globalThis.HTMLSelectElement = HTMLSelectElementStub;
  globalThis.Event = class EventStub {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.setTimeout = (callback) => {
    callback();
    return 0;
  };
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });

  assert.equal(fillFormFromVault(null, 'https://careers.example.com/apply'), true);
  assert.equal(
    fillFormFromVault(
      { fullName: 'Ada Lovelace', email: 'ada@example.com' },
      'https://careers.example.com/apply',
    ),
    2,
  );
  assert.equal(applicationEmail.value, 'ada@example.com');
  assert.equal(applicationFirstName.value, 'Ada');
  assert.equal(newsletterEmail.value, '');
  assert.equal(strayEmail.value, '');

  scopes = [newsletter];
  assert.equal(fillFormFromVault(null, 'https://careers.example.com/jobs'), false);
  assert.equal(fillFormFromVault({ email: 'ada@example.com' }, 'https://careers.example.com/jobs'), 0);
  assert.equal(newsletterEmail.value, '');

  scopes = [loan];
  const spoofedAtsUrl = 'https://finance.example.com/apply?next=greenhouse.io';
  assert.equal(fillFormFromVault(null, spoofedAtsUrl), false);
  assert.equal(fillFormFromVault({ fullName: 'Ada Lovelace', email: 'ada@example.com' }, spoofedAtsUrl), 0);
  assert.equal(loanEmail.value, '');
  assert.equal(loanName.value, '');
});

// --- Provider fixture harness ------------------------------------------------
// Mirrors the inline-DOM convention above, but with a small CSS matcher so the
// ACTUAL per-provider map selectors resolve against realistic control attrs
// (name/id/data-automation-id/type). No fixture HTML files, no vitest.

class FieldStub {
  constructor(tagName, attributes = {}) {
    this.tagName = tagName.toUpperCase();
    this.type = attributes.type || '';
    this.name = attributes.name || '';
    this.id = attributes.id || '';
    this.placeholder = attributes.placeholder || '';
    this.autocomplete = attributes.autocomplete || '';
    this.ariaLabel = attributes.ariaLabel || '';
    this.textContent = attributes.textContent || '';
    this.dataAutomationId = attributes.dataAutomationId || '';
    this.options = attributes.options || [];
    this.selectedIndex = this.tagName === 'SELECT' ? (attributes.selectedIndex ?? -1) : -1;
    this.style = {};
    this.hidden = false;
    this.disabled = Boolean(attributes.disabled);
    this.readOnly = false;
    this.nodeType = 1;
    this.isConnected = true;
    this.parentElement = null;
    this.form = null;
    this._value = attributes.value || '';
    this._checked = false;
    this.events = [];
  }
  getAttribute(name) {
    if (name === 'aria-label') return this.ariaLabel;
    if (name === 'autocomplete') return this.autocomplete;
    return null;
  }
  hasAttribute() {
    return false;
  }
  closest(selector) {
    if (selector === 'label') return null;
    if (selector.includes('form') || selector.includes('[role="form"]')) return this.form;
    return null;
  }
  querySelector() {
    return null;
  }
  getRootNode() {
    return globalThis.document;
  }
  dispatchEvent(event) {
    this.events.push(event.type);
    return true;
  }
}
class InputStub extends FieldStub {}
class TextareaStub extends FieldStub {}
class SelectStub extends FieldStub {}
for (const Type of [InputStub, TextareaStub, SelectStub]) {
  Object.defineProperty(Type.prototype, 'value', {
    configurable: true,
    get() {
      return this._value;
    },
    set(value) {
      this._value = String(value);
    },
  });
}
Object.defineProperty(InputStub.prototype, 'checked', {
  configurable: true,
  get() {
    return this._checked;
  },
  set(value) {
    this._checked = Boolean(value);
  },
});

const el = (tag, attributes = {}) =>
  new (tag === 'select' ? SelectStub : tag === 'textarea' ? TextareaStub : InputStub)(tag, attributes);

function attrValue(control, attr) {
  if (attr === 'name') return control.name;
  if (attr === 'id') return control.id;
  if (attr === 'type') return control.type || (control.tagName === 'INPUT' ? 'text' : '');
  if (attr === 'autocomplete') return control.autocomplete;
  if (attr === 'placeholder') return control.placeholder;
  if (attr === 'aria-label') return control.ariaLabel;
  if (attr === 'data-automation-id') return control.dataAutomationId;
  return control[attr];
}
// Rightmost compound of a selector, splitting only on descendant-combinator
// spaces at bracket depth 0 (so the space before a case-insensitive `i` flag
// inside [..] is not mistaken for a combinator).
function rightmostCompound(s) {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '[') depth += 1;
    else if (ch === ']') depth -= 1;
    else if (ch === ' ' && depth === 0) start = i + 1;
  }
  return s.slice(start);
}
function matchSimple(control, raw) {
  const s = rightmostCompound(raw.trim());
  if (!s) return false;
  const tag = s.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
  if (tag && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag[1].toUpperCase())) {
    if (control.tagName !== tag[1].toUpperCase()) return false;
  }
  const id = s.match(/#([\w-]+)/);
  if (id && control.id !== id[1]) return false;
  const attrRe = /\[\s*([a-zA-Z][\w-]*)\s*([*^$~|]?)=\s*"([^"]*)"\s*(i)?\s*\]|\[\s*([a-zA-Z][\w-]*)\s*\]/g;
  let m;
  while ((m = attrRe.exec(s))) {
    if (m[5]) {
      if (!attrValue(control, m[5])) return false;
      continue;
    }
    let a = attrValue(control, m[1]);
    if (a == null) return false;
    a = String(a);
    let v = String(m[3]);
    if (m[4]) {
      a = a.toLowerCase();
      v = v.toLowerCase();
    }
    if (m[2] === '*') {
      if (!a.includes(v)) return false;
    } else if (m[2] === '^') {
      if (!a.startsWith(v)) return false;
    } else if (m[2] === '$') {
      if (!a.endsWith(v)) return false;
    } else if (a !== v) {
      return false;
    }
  }
  return true;
}
const cssMatch = (control, selector) => selector.split(',').some((part) => matchSimple(control, part));

function buildForm(controls, { action = '/apply', ariaLabel = 'Job application' } = {}) {
  const textContent = 'Job application — submit your application. Resume, cover letter, email, first name.';
  const scope = {
    action,
    textContent,
    style: {},
    hidden: false,
    nodeType: 1,
    isConnected: true,
    parentElement: null,
    getAttribute: (name) => (name === 'aria-label' ? ariaLabel : ''),
    hasAttribute: () => false,
    contains: (element) => controls.includes(element),
    querySelector: () => null,
    querySelectorAll(selector) {
      if (selector === 'input, textarea, select, button') return controls.slice();
      if (selector === 'input, textarea') return controls.filter((c) => ['INPUT', 'TEXTAREA'].includes(c.tagName));
      if (selector === 'select') return controls.filter((c) => c.tagName === 'SELECT');
      if (selector === 'input[type="radio"]') {
        return controls.filter((c) => c.tagName === 'INPUT' && (c.type || '').toLowerCase() === 'radio');
      }
      return controls.filter((c) => cssMatch(c, selector));
    },
  };
  for (const control of controls) {
    control.form = scope;
    control.parentElement = scope;
  }
  return scope;
}

function installDom(scopes, t, extras = {}) {
  const keys = [
    'document',
    'getComputedStyle',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'Event',
    'setTimeout',
    ...Object.keys(extras),
  ];
  const originals = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  globalThis.document = {
    querySelectorAll: (selector) => (selector === 'form, [role="form"]' ? scopes : []),
    querySelector: () => null,
  };
  globalThis.getComputedStyle = () => ({
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    contentVisibility: 'visible',
  });
  globalThis.HTMLInputElement = InputStub;
  globalThis.HTMLTextAreaElement = TextareaStub;
  globalThis.HTMLSelectElement = SelectStub;
  globalThis.Event = class EventStub {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.setTimeout = (callback) => {
    callback();
    return 0;
  };
  for (const [key, value] of Object.entries(extras)) globalThis[key] = value;
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
}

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
    text: {
      firstName: () => el('input', { id: 'firstname' }),
      lastName: () => el('input', { id: 'lastname' }),
      email: () => el('input', { id: 'email', type: 'email' }),
      phone: () => el('input', { id: 'phone', type: 'tel' }),
      location: () => el('input', { id: 'city' }),
    },
    file: () => el('input', { type: 'file' }),
  },
};

function mountProvider(spec, t, { omit = [] } = {}) {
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
  const count = fillFormFromVault(spec.vault || VAULT, spec.href, report);
  return { count, report, byRole, fileEl, controls };
}

for (const [name, spec] of Object.entries(PROVIDER_FIXTURES)) {
  test(`autofill ${name}: every mapped role resolves, files/consent are reported not filled`, (t) => {
    const { report, byRole, fileEl } = mountProvider(spec, t);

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

test('autofill Greenhouse: EEO consent fields with vault values stay untouched', (t) => {
  const { report, byRole } = mountProvider(PROVIDER_FIXTURES.Greenhouse, t);
  for (const role of ['gender', 'veteranStatus', 'disabilityStatus']) {
    assert.equal(byRole[role].value, '', `${role} left blank`);
    assert.deepEqual(byRole[role].events, [], `${role} received no events`);
    const entry = report.fields.find((f) => f.via === 'map' && f.role === role);
    assert.ok(entry && entry.status === 'consent', `${role} reported consent`);
  }
  assert.ok(report.coverage.consent >= 3);
});

test('autofill: a removed mapped selector degrades to not-found, never a wrong fill', (t) => {
  const { report, byRole, count } = mountProvider(PROVIDER_FIXTURES.Workday, t, { omit: ['email'] });
  const email = report.fields.find((f) => f.via === 'map' && f.role === 'email');
  assert.ok(email && email.status === 'not-found', 'email reported not-found');
  // The remaining fields still filled; email value landed nowhere.
  assert.equal(byRole.firstName.value, EXPECTED.firstName);
  for (const control of Object.values(byRole)) {
    assert.notEqual(control.value, VAULT.email, 'email value did not leak into another field');
  }
  assert.equal(count, 4); // firstName, lastName, phone, city
});

test('autofill: a generic EEO select is guarded even without a provider map', (t) => {
  const email = el('input', { name: 'email', type: 'email' });
  const gender = el('select', { ariaLabel: 'Gender' });
  const resume = el('input', { type: 'file', name: 'resume' });
  const scope = buildForm([resume, email, gender]);
  installDom([scope], t);
  const report = {};
  const count = fillFormFromVault(VAULT, 'https://careers.example.com/apply', report);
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
  fillFormFromVault(VAULT, spec.href);
  await flush();
  fillFormFromVault(VAULT, spec.href); // accumulates onto the first run's counters
  await flush();
  const bucket = store[COVERAGE_STORAGE_KEY];
  assert.ok(bucket && bucket.greenhouse, 'greenhouse counters written');
  assert.equal(bucket.greenhouse.runs, 2);
  assert.ok(bucket.greenhouse.mapped >= 2, 'mapped counters accumulate across runs');
  assert.ok(bucket.greenhouse.resolved >= 2, 'resolved counters accumulate across runs');
});

test('PROVIDER_SUPPORT declares a level for every mapped provider', () => {
  for (const provider of ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday', 'icims', 'taleo', 'ziprecruiter', 'glassdoor', 'indeed', 'breezy', 'bamboohr']) {
    assert.ok(['full', 'core', 'best-effort'].includes(PROVIDER_SUPPORT[provider]), `${provider} support`);
  }
});

test('autofill applies user-defined custom field rules before standard passes', (t) => {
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
  const count = fillFormFromVault(vaultWithCustomRules, 'https://custom-ats.example.com/apply', report);
  assert.equal(count, 2);
  assert.equal(customInput.value, VAULT.portfolioUrl);
  assert.equal(emailInput.value, VAULT.email);
  const customEntry = report.fields.find((f) => f.via === 'custom');
  assert.ok(customEntry && customEntry.status === 'filled');
});

test('autofill custom field rules enforce host scoping, consent/EEO guards, fillability, and select/radio strategies', (t) => {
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
  const count = fillFormFromVault(customVault, 'https://sub.apply.acme.example.com/jobs/1', report);
  assert.equal(hostScoped.value, '', 'foreign-host rule skipped');
  assert.equal(eeoInput.value, '', 'EEO role and consent signature blocked in Pass 0');
  assert.equal(readOnlyInput.value, '', 'readOnly input skipped in Pass 0');
  assert.equal(checkboxInput.value, '', 'non-fillable checkbox input skipped in Pass 0');
  assert.equal(relocateSelect.value, 'yes', 'matching subdomain select rule applied via setSelect');
  assert.equal(count, 2); // custom-relocate + email
  assert.ok(report.fields.some((f) => f.via === 'custom' && f.status === 'consent'));
  assert.ok(
    report.fields.some((f) => f.via === 'custom' && f.strategy === 'select' && f.status === 'filled'),
  );
});

test('autofill stays self-contained when serialized for scripting injection', (t) => {
  const injected = Function(`"use strict"; return (${fillFormFromVault.toString()});`)();
  const email = el('input', { id: 'email', type: 'email' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), email]);
  installDom([scope], t);
  // Recompiled in a bare scope with no module bindings — must still run + fill.
  const report = {};
  const count = injected(VAULT, 'https://boards.greenhouse.io/acme/jobs/1', report);
  assert.equal(count, 1);
  assert.equal(email.value, VAULT.email);
  assert.equal(report.provider, 'Greenhouse');
});

test('autofill dryRun preview, selective fill, and 1-click undoLastAutofill (F13)', (t) => {
  const firstName = el('input', { id: 'first_name' });
  const lastName = el('input', { id: 'last_name' });
  const email = el('input', { id: 'email', type: 'email' });
  const phone = el('input', { id: 'phone', type: 'tel' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), firstName, lastName, email, phone]);
  installDom([scope], t);

  // 1. Dry-run preview returns field diffs without mutating DOM or firing events
  const previewRes = fillFormFromVault(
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

  const selectiveRes = fillFormFromVault(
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
  const injectedUndo = Function(`"use strict"; return (${undoLastAutofill.toString()});`)();
  const restored = injectedUndo();
  assert.equal(restored, 2);
  assert.equal(firstName.value, '');
  assert.equal(email.value, '');
  assert.equal(injectedUndo(), 0, 'second undo is a safe no-op');
});

test('autofill enterprise ATS maps: Rippling, Personio, Recruitee, and Pinpoint (F20)', (t) => {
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
    const count = fillFormFromVault(VAULT, spec.href, report);
    assert.equal(report.provider, spec.name);
    assert.equal(count, Object.keys(map).length, `${spec.name} filled count`);
    for (const [role, control] of Object.entries(map)) {
      assert.equal(control.value, EXPECTED[role], `${spec.name} ${role}`);
    }
  }
});

test('autofill fills address parts and never puts the street into line 2', (t) => {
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
  fillFormFromVault(vault, 'https://careers.example.com/apply', {});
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
  fillFormFromVault(VAULT, 'https://careers.example.com/apply', {});
  assert.equal(blankLine2.value, '');
  assert.equal(cityFallback.value, 'Remote');
});

test('autofill keeps address parts out of questions that only mention them', (t) => {
  const email = el('input', { name: 'email', type: 'email' });
  const why = el('textarea', { name: 'why', ariaLabel: 'Please state why you want to join us' });
  const where = el('input', { name: 'pref_country', ariaLabel: 'Which country would you like to work in?' });
  const team = el('input', { name: 'team', ariaLabel: 'Which unit are you applying to' });
  const scope = buildForm([email, why, where, team]);
  installDom([scope], t);
  fillFormFromVault(
    { ...VAULT, region: 'Colorado', country: 'United States', addressLine2: 'Apt 4' },
    'https://careers.example.com/apply',
    {},
  );
  assert.equal(why.value, '');
  assert.equal(where.value, '');
  assert.equal(team.value, '');
});

test('F097: fillFormFromVault matches Workday strictly on URL hostname, never query strings like evil.example?.myworkdayjobs.com/', (t) => {
  const email = el('input', { dataAutomationId: 'email', type: 'email' });
  const firstName = el('input', { dataAutomationId: 'legalNameSection_firstName' });
  const scope = buildForm([el('input', { type: 'file', name: 'resume' }), firstName, email]);
  installDom([scope], t);

  const spoofReport = {};
  fillFormFromVault(VAULT, 'https://evil.example?.myworkdayjobs.com/', spoofReport);
  assert.notEqual(spoofReport.provider, 'Workday', 'query string must not spoof Workday provider');

  const legitReport = {};
  const email2 = el('input', { dataAutomationId: 'email', type: 'email' });
  const firstName2 = el('input', { dataAutomationId: 'legalNameSection_firstName' });
  const scope2 = buildForm([el('input', { type: 'file', name: 'resume' }), firstName2, email2]);
  installDom([scope2], t);
  fillFormFromVault(VAULT, 'https://acme.wd1.myworkdayjobs.com/careers/job/1', legitReport);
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

  const count = fillFormFromVault(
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
