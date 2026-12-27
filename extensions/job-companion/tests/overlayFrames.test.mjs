import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { loadOverlay } from './overlayHarness.mjs';

const source = readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8');
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function trustedClick(window, node) {
  const click = new window.MouseEvent('click', { bubbles: true });
  Object.defineProperty(click, 'isTrusted', { value: true });
  node.dispatchEvent(click);
}

test('the answer chip drafts into a shadow-DOM field of an embedded frame, with undo (C24)', async (t) => {
  const window = new Window({ url: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1' });
  Object.defineProperty(window, 'top', { value: {}, configurable: true });
  window.document.body.innerHTML = '<form id="app"><div id="host"></div></form>';
  const fieldRoot = window.document.getElementById('host').attachShadow({ mode: 'open' });
  fieldRoot.innerHTML =
    '<label for="why">Why do you want to join Acme?</label><textarea id="why">My notes</textarea>';
  const sent = [];
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message);
        return message.action === 'overlay:suggestAnswer'
          ? { ok: true, answer: 'Because of the mission.', source: 'ai' }
          : { ok: true };
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });
  assert.ok(shadow, 'the overlay runs in an embedded frame');

  const field = fieldRoot.getElementById('why');
  field.getBoundingClientRect = () => ({ width: 320, height: 80, top: 120, right: 420 });
  field.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
  const chip = shadow.querySelector('.lj-chip');
  assert.equal(chip.hidden, false);

  trustedClick(window, chip);
  await tick();
  assert.deepEqual(
    sent
      .filter((message) => message.action === 'overlay:suggestAnswer')
      .map(({ action, question }) => ({ action, question })),
    [{ action: 'overlay:suggestAnswer', question: 'Why do you want to join Acme?' }],
  );
  assert.equal(field.value, 'Because of the mission.');

  const undo = shadow.querySelector('.lj-toast button');
  assert.equal(undo.hidden, false);
  undo.click();
  assert.equal(field.value, 'Because of the mission.', 'a page script cannot press Undo');
  trustedClick(window, undo);
  assert.equal(field.value, 'My notes');

  await tick(600);
  assert.ok(!sent.some((message) => message.action === 'overlay:getState'));
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
});

test('undo leaves an answer the person already edited', async (t) => {
  const window = new Window({ url: 'https://jobs.example.com/apply' });
  window.document.body.innerHTML =
    '<form><label for="why">Why do you want this role?</label><textarea id="why"></textarea></form>';
  window.chrome = {
    runtime: {
      sendMessage: async (message) =>
        message.action === 'overlay:suggestAnswer' ? { ok: true, answer: 'Draft', source: 'ai' } : null,
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });
  const field = window.document.getElementById('why');
  field.getBoundingClientRect = () => ({ width: 320, height: 80, top: 120, right: 420 });
  field.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
  trustedClick(window, shadow.querySelector('.lj-chip'));
  await tick();
  assert.equal(field.value, 'Draft');
  field.value = 'Draft, edited';
  trustedClick(window, shadow.querySelector('.lj-toast button'));
  assert.equal(field.value, 'Draft, edited');
});

test('formObserver preserves open overlay panel during same-URL re-probe and stops re-probing once hasApplyForm is true', async (t) => {
  const window = new Window({ url: 'https://careers.acme.example/jobs/42' });
  const pending = [];
  let checks = 0;
  window.chrome = {
    runtime: {
      sendMessage: (message) => {
        if (message.action === 'overlay:checkForm') {
          checks += 1;
          return Promise.resolve({ ok: true, hasApplyForm: true });
        }
        if (message.action === 'overlay:getState') {
          return new Promise((resolve) => pending.push(resolve));
        }
        return Promise.resolve({ ok: true });
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });

  // Initial scan resolves with hasJob: true, hasApplyForm: false.
  await tick(500);
  assert.equal(pending.length, 1);
  pending.shift()({
    ok: true,
    hasJob: true,
    hasApplyForm: false,
    pillEnabled: true,
    postingRating: { score: 82, label: 'Verified', level: 'good' },
  });
  await tick(10);

  const pill = shadow.querySelector('.lj-pill');
  const toggle = shadow.getElementById('ljToggleBtn');
  const panel = shadow.getElementById('ljPanel');
  const fillBtn = shadow.getElementById('ljFillBtn');
  assert.equal(pill.hidden, false);
  assert.equal(fillBtn.hidden, true);

  // User opens the overlay disclosure panel.
  trustedClick(window, toggle);
  assert.equal(panel.hidden, false);

  // SPA mounts an application form on the same URL — triggers formObserver after 650ms.
  const form = window.document.createElement('form');
  form.innerHTML = '<input name="email" type="email" />';
  window.document.body.appendChild(form);
  await tick(720);

  // While the background re-probe is in flight, the open panel and pill MUST NOT collapse!
  assert.equal(checks, 1, 'formObserver asked only whether the page has a form');
  assert.equal(pending.length, 1, 'a form was found, so the page state is read again');
  assert.equal(pill.hidden, false, 'pill stayed visible while re-probe is in flight');
  assert.equal(panel.hidden, false, 'open panel stayed expanded while re-probe is in flight');

  // Re-probe resolves with hasApplyForm: true.
  pending.shift()({
    ok: true,
    hasJob: true,
    hasApplyForm: true,
    pillEnabled: true,
    postingRating: { score: 82, label: 'Verified', level: 'good' },
  });
  await tick(10);
  assert.equal(panel.hidden, false, 'open panel remained expanded after re-probe completed');
  assert.equal(fillBtn.hidden, false, 'Autofill button revealed once hasApplyForm became true');

  // Subsequent form control mutations must NOT trigger any further probes now that state.jobState.hasApplyForm is true.
  const extraInput = window.document.createElement('input');
  extraInput.name = 'phone';
  form.appendChild(extraInput);
  await tick(720);
  assert.equal(pending.length, 0, 'formObserver stopped probing once state.jobState.hasApplyForm is true');
  assert.equal(checks, 1);
});

test('fields that keep being added cost few form checks, none while hidden, and no page reads', async (t) => {
  const window = new Window({ url: 'https://careers.acme.example/jobs/43' });
  const sent = [];
  let hidden = false;
  Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => hidden });
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message.action);
        return { ok: true, hasJob: true, hasApplyForm: false, pillEnabled: true };
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });
  const count = (action) => sent.filter((entry) => entry === action).length;
  const addField = () => window.document.body.appendChild(window.document.createElement('input'));
  await tick(500);
  assert.equal(count('overlay:getState'), 1);

  for (let step = 0; step < 20; step += 1) {
    addField();
    await tick(100);
  }
  assert.equal(count('overlay:checkForm'), 1);

  hidden = true;
  await tick(2000);
  assert.equal(count('overlay:checkForm'), 1, 'a hidden page is left alone');
  hidden = false;
  window.document.dispatchEvent(new window.Event('visibilitychange'));
  await tick(720);
  assert.equal(count('overlay:checkForm'), 2, 'the waiting check runs once the page is back in view');
  assert.equal(count('overlay:getState'), 1, 'the page itself was never read again');
});

test('a job that appears after the first read is still found, with a bounded number of reads', async (t) => {
  const window = new Window({ url: 'https://careers.acme.example/jobs/44' });
  const sent = [];
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message.action);
        if (message.action === 'overlay:checkForm') return { ok: true, hasApplyForm: false };
        const reads = sent.filter((action) => action === 'overlay:getState').length;
        return { ok: true, hasJob: reads > 1, hasApplyForm: false, pillEnabled: true };
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });
  await tick(500);
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
  window.document.body.innerHTML = '<main><h1>Engineer</h1><form><input name="q"></form></main>';
  await tick(720);
  assert.deepEqual(sent.filter((action) => action === 'overlay:getState').length, 2);
  assert.equal(shadow.querySelector('.lj-pill').hidden, false);
});

async function openOverlay(t, { url = 'https://board.example.com/jobs', body = '', reply = () => null } = {}) {
  const window = new Window({ url });
  window.document.body.innerHTML = body;
  const sent = [];
  let listener = null;
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message);
        return reply(message);
      },
      onMessage: { addListener: (fn) => (listener = fn), removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller?.teardown();
    await window.happyDOM.close();
  });
  const ask = (message) => {
    let answer;
    listener(message, {}, (value) => (answer = value));
    return answer;
  };
  return { window, controller, shadow, sent, ask, toast: () => shadow.querySelector('.lj-toast span').textContent };
}

const focusField = (window, field) => {
  field.getBoundingClientRect = () => ({ width: 320, height: 80, top: 120, right: 420, bottom: 200 });
  field.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true, composed: true }));
};
const QUESTION = '<form><label for="why">Why do you want this role?</label><textarea id="why" maxlength="60"></textarea></form>';

test('a draft is cut to what the field accepts, at the end of a sentence', async (t) => {
  const answer = 'I have built payment systems for years. I would like to do it at Acme too.';
  const { window, shadow, toast } = await openOverlay(t, { body: QUESTION, reply: () => ({ ok: true, answer }) });
  const field = window.document.getElementById('why');
  focusField(window, field);
  trustedClick(window, shadow.querySelector('.lj-chip'));
  await tick();
  assert.equal(field.value, 'I have built payment systems for years.');
  assert.match(toast(), /shortened to fit/);
});

test('a draft never replaces what the person typed while it was written, and is asked for once', async (t) => {
  let finish;
  const { window, shadow, sent, toast } = await openOverlay(t, {
    body: QUESTION,
    reply: ({ action }) => (action === 'overlay:suggestAnswer' ? new Promise((done) => (finish = done)) : null),
  });
  const field = window.document.getElementById('why');
  focusField(window, field);
  const chip = shadow.querySelector('.lj-chip');
  trustedClick(window, chip);
  trustedClick(window, chip);
  field.value = 'Mine';
  finish({ ok: true, answer: 'A draft.' });
  await tick();
  assert.equal(sent.filter(({ action }) => action === 'overlay:suggestAnswer').length, 1);
  assert.equal(field.value, 'Mine');
  assert.match(toast(), /started typing/);
});

test('after an update the page says to reload instead of failing without a reason', async (t) => {
  const { window, shadow, toast } = await openOverlay(t, {
    body: QUESTION,
    reply: () => {
      throw new Error('Extension context invalidated.');
    },
  });
  focusField(window, window.document.getElementById('why'));
  trustedClick(window, shadow.querySelector('.lj-chip'));
  await tick();
  assert.match(toast(), /updated\. Reload this page/);
});

test('an autofill counts the required fields that are still empty', async (t) => {
  const { window, controller, shadow, toast } = await openOverlay(t, {
    reply: ({ action }) =>
      action === 'overlay:autofill'
        ? { ok: true, filled: 4, remaining: 2 }
        : action === 'overlay:undoAutofill'
          ? { ok: true, restored: 0 }
          : { ok: true, hasApplyForm: true },
  });
  await controller.refresh();
  trustedClick(window, shadow.getElementById('ljFillBtn'));
  await tick();
  assert.match(toast(), /Filled 4 fields\. 2 required still empty/);
  trustedClick(window, shadow.querySelector('.lj-toast button'));
  await tick();
  assert.match(toast(), /Nothing to undo/);
});

test('an AI Apply panel without a run id can be hidden', async (t) => {
  const { window, shadow, ask } = await openOverlay(t);
  ask({ action: 'overlay:aiApplyHud', hud: { state: 'running', stageIndex: 1 } });
  const hud = shadow.querySelector('.lj-hud');
  assert.equal(hud.hidden, false);
  trustedClick(window, shadow.getElementById('ljHudDismissBtn'));
  assert.equal(hud.hidden, true);
});

const cards = (from, to) =>
  Array.from({ length: to - from }, (_, index) => `<li><a href="/jobs/view/${from + index}">Role number ${from + index}</a></li>`).join('');

test('a job list is marked past its first 80 links, as it grows, and when a row is reused', async (t) => {
  const asked = [];
  const { window, controller } = await openOverlay(t, {
    body: `<ul id="list">${cards(100, 190)}</ul>`,
    reply: ({ action, urls }) => {
      if (action !== 'overlay:batchStatus') return { ok: true };
      asked.push(urls.length);
      return { ok: true, statuses: Object.fromEntries(urls.map((url) => [url, { status: url.endsWith('/100') ? 'no_response' : 'untracked' }])) };
    },
  });
  const { document } = window;
  await controller.refresh();
  assert.deepEqual(asked, [80]);
  assert.deepEqual([...document.querySelectorAll('[data-lj-feed-badge]')].map((node) => node.textContent), ['Linear · No response']);
  await tick(1600);
  assert.deepEqual(asked, [80, 10]);
  document.querySelector('a').setAttribute('href', '/jobs/view/500');
  document.getElementById('list').insertAdjacentHTML('beforeend', cards(190, 191));
  await tick(1700);
  assert.deepEqual(asked, [80, 10, 2]);
  assert.equal(document.querySelectorAll('[data-lj-feed-badge]').length, 0);
});
