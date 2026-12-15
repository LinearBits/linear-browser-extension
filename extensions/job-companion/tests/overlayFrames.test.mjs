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
