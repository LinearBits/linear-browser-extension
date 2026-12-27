import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { fillFormFromVault, undoLastAutofill } from '../fill.js';
import { aiApplyPageAction } from '../ai-apply-page.js';

const WORKDAY_APPLY =
  'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin/Platform-Engineer_R-10421/apply/applyManually';
const VAULT = {
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Austin, TX, USA',
  linkedinUrl: 'https://linkedin.com/in/sam',
};

// Injected exactly as chrome.scripting does: no module bindings.
const injectedFill = Function(`"use strict"; return (${fillFormFromVault.toString()});`)();
const pageUndo = Function(`"use strict"; return (${undoLastAutofill.toString()});`)();
const injectedUndo = async () => (await pageUndo()).restored;

function mount(t, url, html) {
  const win = new Window({ url });
  const globals = [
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
    'Node',
    'NodeFilter',
    'performance',
  ];
  const saved = Object.fromEntries(globals.map((key) => [key, globalThis[key]]));
  for (const key of globals) if (key !== 'performance') globalThis[key] = win[key];
  globalThis.getComputedStyle = win.getComputedStyle.bind(win);
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    await win.happyDOM.close();
  });
  win.document.body.innerHTML = html;
  return (id) => win.document.getElementById(id);
}

const field = (id, label, extra = '') =>
  `<div><label for="${id}">${label}</label><input id="${id}" type="text" ${extra}></div>`;
const workdayInfo = `
  <header><input id="site-search" type="text" placeholder="Search for jobs"></header>
  <div data-automation-id="applyFlowPage">
    <h2>My Information</h2>
    ${field('wd-fn', 'First Name*', 'data-automation-id="legalNameSection_firstName"')}
    ${field('wd-ln', 'Last Name*', 'data-automation-id="legalNameSection_lastName"')}
    ${field('wd-mail', 'Email Address*', 'data-automation-id="email"')}
    ${field('wd-phone', 'Phone Number*', 'data-automation-id="phone-number"')}
    ${field('wd-city', 'City', 'data-automation-id="addressSection_city"')}
    <button type="button" data-automation-id="bottom-navigation-next-button">Save and Continue</button>
  </div>`;

test('manual autofill finds a Workday step that has no <form>', async (t) => {
  const byId = mount(t, WORKDAY_APPLY, workdayInfo);
  assert.equal(await injectedFill(null), true, 'the probe finds the application');
  const count = await injectedFill(VAULT);
  assert.equal(count, 5);
  assert.equal(byId('wd-fn').value, 'Sam');
  assert.equal(byId('wd-ln').value, 'Rivera');
  assert.equal(byId('wd-mail').value, VAULT.email);
  assert.equal(byId('wd-phone').value, VAULT.phone);
  assert.equal(byId('site-search').value, '', 'the page search box outside the flow is never filled');
});

test('the Workday city field gets the city, never the whole location', async (t) => {
  const byId = mount(t, WORKDAY_APPLY, workdayInfo);
  await injectedFill(VAULT);
  assert.equal(byId('wd-city').value, 'Austin');

  const own = mount(t, WORKDAY_APPLY, workdayInfo);
  await injectedFill({ ...VAULT, city: 'Round Rock' });
  assert.equal(own('wd-city').value, 'Round Rock');

  const remote = mount(t, WORKDAY_APPLY, workdayInfo);
  const report = {};
  await injectedFill({ ...VAULT, location: 'Remote' }, undefined, report);
  assert.equal(remote('wd-city').value, '');
  const city = report.fields.find((item) => item.via === 'map' && item.role === 'city');
  assert.equal(city?.status, 'no-value');
});

test('a Workday step with a password (account creation) is not an application scope', async (t) => {
  mount(
    t,
    WORKDAY_APPLY,
    `<div data-automation-id="applyFlowPage">
      ${field('wd-mail', 'Email Address*', 'data-automation-id="email"')}
      <label for="wd-pass">Password</label><input id="wd-pass" type="password">
    </div>`,
  );
  assert.equal(await injectedFill(null), false);
});

const looseBody = `
  <form aria-label="Contact us"><label for="c-name">Name</label><input id="c-name">
    <label for="c-mail">Email</label><input id="c-mail" type="email"><button>Send</button></form>
  <div role="search"><input id="q" type="text" aria-label="Find jobs"></div>
  <h1>Apply for Platform Engineer</h1>
  ${field('first', 'First name')}
  ${field('last', 'Last name')}
  <div><label for="mail">Email</label><input id="mail" type="email"></div>`;

test('bare controls with two identity fields are an application scope', async (t) => {
  const byId = mount(t, 'https://careers.acme.example/jobs/42', looseBody);
  assert.equal(await injectedFill(null), true);
  assert.equal(await injectedFill(VAULT), 3);
  assert.equal(byId('first').value, 'Sam');
  assert.equal(byId('last').value, 'Rivera');
  assert.equal(byId('mail').value, VAULT.email);
  assert.equal(byId('c-name').value, '', 'a rejected form keeps its fields');
  assert.equal(byId('c-mail').value, '');
  assert.equal(byId('q').value, '');
});

test('fields in a shadow root of a rejected form are neither counted nor filled', async (t) => {
  const byId = mount(
    t,
    'https://careers.acme.example/jobs/42',
    `<form aria-label="Newsletter"><div id="host"></div><button>Subscribe</button></form>${field('mail', 'Email')}`,
  );
  const shadow = byId('host').attachShadow({ mode: 'open' });
  shadow.innerHTML = `<input id="s-first" aria-label="First name"><input id="s-last" aria-label="Last name">`;
  assert.equal(await injectedFill(null), false);
  assert.equal(await injectedFill(VAULT), 0);
  assert.equal(shadow.getElementById('s-first').value, '');
});

test('a single bare field or a visible password is never a loose scope', async (t) => {
  mount(t, 'https://careers.acme.example/jobs/42', field('mail', 'Email'));
  assert.equal(await injectedFill(null), false);
  mount(
    t,
    'https://careers.acme.example/jobs/42',
    `${field('first', 'First name')}${field('mail', 'Email')}
     <label for="pw">Password</label><input id="pw" type="password">`,
  );
  assert.equal(await injectedFill(null), false);
});

test('preview, selected fill and undo stay tied to the Workday document', async (t) => {
  const byId = mount(t, WORKDAY_APPLY, workdayInfo);
  const preview = await injectedFill({ ...VAULT, dryRun: true, returnPreview: true });
  assert.equal(preview.preview.length, 5);
  assert.equal(byId('wd-fn').value, '');
  const keys = preview.preview.filter((item) => item.role === 'email').map((item) => item.key);
  assert.equal(await injectedFill({ ...VAULT, selectedFieldKeys: keys, expectedPageUrl: 'https://elsewhere.example/' }), -1);
  assert.equal(await injectedFill({ ...VAULT, selectedFieldKeys: keys, expectedPageUrl: WORKDAY_APPLY }), 1);
  assert.equal(byId('wd-mail').value, VAULT.email);
  assert.equal(byId('wd-fn').value, '');
  assert.equal(await injectedUndo(), 1);
  assert.equal(byId('wd-mail').value, '');
});

test('manual autofill and the AI Apply runner agree on which pages have an application', async (t) => {
  const pages = [
    [WORKDAY_APPLY, workdayInfo, true],
    ['https://careers.acme.example/jobs/42', looseBody, true],
    ['https://careers.acme.example/jobs/42', field('mail', 'Email'), false],
  ];
  for (const [url, html, expected] of pages) {
    mount(t, url, html);
    assert.equal(await injectedFill(null), expected, url);
    const inspected = await aiApplyPageAction('inspect', {
      expectedUrl: url,
      allowedOrigins: [new URL(url).origin],
      settleIdleMs: 1,
      settleMaxMs: 5,
    });
    assert.equal(Boolean(inspected.form), expected, url);
  }
});
