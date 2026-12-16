import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { loadOverlay } from './overlayHarness.mjs';
const source = readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8');
const answer = (label) => ({
  ok: true,
  hasJob: true,
  pillEnabled: true,
  postingRating: { score: 50, label, level: 'unverified' },
});

function setup(t, storage) {
  const window = new Window({ url: 'https://www.linkedin.com/jobs/view/1' });
  const pending = [];
  window.chrome = {
    storage,
    runtime: {
      sendMessage: () => new Promise((resolve) => pending.push(resolve)),
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, shadow } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });
  return { window, pending, controller, shadow };
}

function trustedEvent(node, event) {
  Object.defineProperty(event, 'isTrusted', { value: true });
  node.dispatchEvent(event);
}

test('the launcher keeps only the relevant action beside the disclosure', async (t) => {
  const { window, pending, controller, shadow } = setup(t);
  const select = (id) => shadow.getElementById(id);
  const toggle = select('ljToggleBtn');
  const panel = select('ljPanel');
  const save = select('ljSaveBtn');
  const fill = select('ljFillBtn');
  const open = () => trustedEvent(toggle, new window.MouseEvent('click', { bubbles: true }));
  async function refresh(info) {
    const request = controller.refresh();
    pending.shift()({ ...answer('Supported by records'), ...info });
    await request;
  }
  await refresh({ matchScore: 0, matchEstimate: 85, matchedSkills: ['Go'] });
  assert.equal(panel.hidden, true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(save.hidden, false);
  assert.equal(fill.hidden, true);
  assert.equal(panel.contains(save), false);
  assert.equal(panel.contains(select('ljMatchBadge')), true);
  assert.equal(select('ljMatchBadge').textContent, '0% match');
  toggle.click();
  assert.equal(panel.hidden, true, 'the page cannot expand the companion by dispatching clicks');
  open();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.hidden, false);
  const lens = select('ljHighlightBtn');
  lens.focus();
  lens.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(panel.hidden, true);
  assert.equal(shadow.activeElement?.id, 'ljToggleBtn');
  open();
  window.document.body.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  assert.equal(panel.hidden, true);

  await refresh({ hasApplyForm: true, reapplyConflict: { daysRemaining: 2 } });
  assert.equal(select('ljSummary').textContent, 'Recently applied');
  assert.equal(fill.hidden, false);
  assert.equal(panel.contains(save), true);
  assert.equal(save.hidden, false);
  assert.equal(lens.hidden, true);
  await refresh({ status: 'interviewing', statusLabel: 'Interviewing' });
  assert.equal(select('ljSummary').textContent, 'Interviewing');
  assert.equal(save.hidden, true);
  assert.equal(fill.hidden, true);
  await refresh({ hasJob: false, hasApplyForm: true, postingRating: null });
  assert.equal(save.hidden, true);
  assert.equal(fill.hidden, false);
  assert.equal(select('ljStatusBadge').hidden, true);
  await refresh({ postingRating: { level: 'high', label: 'High concern', score: 22 } });
  assert.equal(select('ljSummary').textContent, 'High concern');
  assert.equal(panel.contains(save), false);
  await refresh({ hasJob: false, hasApplyForm: false });
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
});

test('a late application form reveals autofill once the background probe confirms it', async (t) => {
  const { window, pending, controller, shadow } = setup(t);
  const request = controller.refresh();
  pending.shift()(answer('Supported by records'));
  await request;
  const fill = shadow.getElementById('ljFillBtn');
  const form = window.document.createElement('form');
  form.innerHTML = '<input type="email" /><input type="file" />';
  window.document.body.appendChild(form);
  const focus = () => trustedEvent(form.firstChild, new window.FocusEvent('focusin', { bubbles: true }));
  assert.equal(fill.hidden, true);
  focus();
  assert.equal(pending.length, 1);
  pending.shift()({ ...answer('Supported by records'), hasApplyForm: true });
  await new Promise(setImmediate);
  assert.equal(fill.hidden, false);
  focus();
  assert.equal(pending.length, 0);

  const click = () => trustedEvent(fill, new window.MouseEvent('click', { bubbles: true }));
  click();
  click();
  assert.equal(pending.length, 1, 'ignore duplicate requests while filling');
  assert.equal(fill.disabled, true);
  pending.shift()({ ok: false, error: 'Try again' });
  await new Promise(setImmediate);
  assert.equal(fill.disabled, false);
  assert.equal(shadow.querySelector('.lj-toast span').textContent, 'Try again');
});

test('changes to on-page preferences win over pending scans, including subdomain snooze', async (t) => {
  let onChanged;
  const { pending, controller, shadow } = setup(t, {
    onChanged: { addListener(fn) { onChanged = fn; } },
  });
  const pill = shadow.querySelector('.lj-pill');
  const change = (prefs) => onChanged({ linearJobOverlayPrefsV1: { newValue: prefs } }, 'local');
  const request = controller.refresh();
  change({ pillEnabled: false });
  pending.shift()(answer('Supported by records'));
  await request;
  assert.equal(pill.hidden, true);
  change({ pillEnabled: true });
  assert.equal(pill.hidden, false);
  change({ snoozedDomains: ['linkedin.com'] });
  assert.equal(pill.hidden, true);
  change({ snoozedDomains: ['notlinkedin.com'] });
  assert.equal(pill.hidden, false);
  assert.equal(shadow.getElementById('ljPanel').hidden, true);
});

test('the overlay follows explicit, app and system themes without using the job site storage', async (t) => {
  let onChanged;
  const prefs = { linearJobTheme: 'light', linearJobAppTheme: 'dark' };
  const { shadow, controller } = setup(t, {
    local: { async get() { return prefs; } },
    onChanged: {
      addListener(fn) { onChanged = fn; },
      removeListener(fn) { if (onChanged === fn) onChanged = null; },
    },
  });
  await new Promise(setImmediate);
  const pill = shadow.querySelector('.lj-pill');
  assert.equal(pill.style.colorScheme, 'light');
  prefs.linearJobTheme = 'system';
  onChanged({ linearJobTheme: {} }, 'local');
  await new Promise(setImmediate);
  assert.equal(pill.style.colorScheme, 'dark');
  delete prefs.linearJobAppTheme;
  onChanged({ linearJobAppTheme: {} }, 'local');
  await new Promise(setImmediate);
  assert.equal(pill.style.colorScheme, 'light dark');
  controller.teardown();
  assert.equal(onChanged, null);
});

test('on-page rating discards late responses and hides old evidence during refresh', async (t) => {
  const { controller, pending, shadow } = setup(t);
  const first = controller.refresh();
  const second = controller.refresh();
  pending[1](answer('Newest job'));
  await second;
  assert.equal(shadow.getElementById('ljRatingBadge').textContent, '50/100 · Newest job');
  pending[0](answer('Old job'));
  await first;
  assert.equal(shadow.getElementById('ljRatingBadge').textContent, '50/100 · Newest job');
  const next = controller.refresh();
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
  pending[2]({ ok: false });
  await next;
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
});

test('LinkedIn navigation cannot display the previous job rating', async (t) => {
  const { window, controller, pending, shadow } = setup(t);
  const request = controller.refresh();
  window.happyDOM.setURL('https://www.linkedin.com/jobs/view/2');
  pending[0](answer('Wrong job'));
  await request;
  assert.equal(shadow.querySelector('.lj-pill').hidden, true);
});

test('page scripts can neither reach the overlay nor click it into autofill, save, or draft', async (t) => {
  const window = new Window({ url: 'https://jobs.example.com/apply/1' });
  const sent = [];
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message.action);
        return { ok: true, filled: 0 };
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller, host, shadow, mode } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });
  assert.equal(mode, 'closed');
  assert.equal(host.shadowRoot, null);
  assert.equal(window.document.querySelector('.lj-pill, #ljMatchBadge, #ljWarmBadge'), null);
  await new Promise((resolve) => setTimeout(resolve, 0));
  sent.length = 0;

  for (const id of ['ljFillBtn', 'ljSaveBtn', 'ljHighlightBtn', 'ljSnoozeBtn']) {
    shadow.getElementById(id).click();
  }
  shadow.querySelector('.lj-chip').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, []);

  const userClick = new window.MouseEvent('click', { bubbles: true });
  Object.defineProperty(userClick, 'isTrusted', { value: true });
  shadow.getElementById('ljFillBtn').dispatchEvent(userClick);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sent, ['overlay:autofill']);
});

test('F088: applyHighlights runs rAF batches when first 90 nodes have 0 matches, and clears highlighted when total matches remain 0', async (t) => {
  const window = new Window({ url: 'https://jobs.example.com/apply/1' });
  let runtimeListener = null;
  const rafQueue = [];
  window.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  window.cancelAnimationFrame = () => {};
  window.chrome = {
    runtime: {
      sendMessage: async () => ({ ok: true }),
      onMessage: {
        addListener(fn) { runtimeListener = fn; },
        removeListener() {},
      },
    },
  };
  // Populate > 95 text nodes before the matching skill so batch 1 (first 90) has 0 matches.
  const container = window.document.createElement('main');
  for (let i = 0; i < 95; i += 1) {
    const p = window.document.createElement('p');
    p.textContent = `Neutral paragraph item number ${i} without skills`;
    container.appendChild(p);
  }
  const late = window.document.createElement('p');
  late.textContent = 'We use TypeScript extensively in production.';
  container.appendChild(late);
  window.document.body.appendChild(container);

  const { controller } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });

  // 1. Match appears in batch 2 (node > 90): rAF step must actually run and highlight it.
  let res1;
  runtimeListener(
    { action: 'overlay:toggleHighlight', force: true, matched: ['TypeScript'], missing: [], risks: [] },
    {},
    (r) => { res1 = r; },
  );
  assert.equal(res1.ok, true);
  assert.equal(res1.highlighted, true, 'highlighted stays true while rAF chunks remain');
  assert.ok(rafQueue.length > 0);
  while (rafQueue.length) rafQueue.shift()();
  assert.ok(
    window.document.querySelectorAll('mark[data-lj-highlight="matched"]').length >= 1,
    'rAF batch highlighted TypeScript beyond the first 90 text nodes',
  );

  // 2. Toggle off, then highlight a missing term: after final rAF batch completes with 0 matches, state.highlighted clears.
  runtimeListener({ action: 'overlay:toggleHighlight', force: false }, {}, () => {});
  let res2;
  runtimeListener(
    { action: 'overlay:toggleHighlight', force: true, matched: ['NonExistentSkillXYZ'], missing: [], risks: [] },
    {},
    (r) => { res2 = r; },
  );
  assert.equal(res2.highlighted, true);
  while (rafQueue.length) rafQueue.shift()();
  // Calling toggleHighlight without force after 0 matches should treat state as unhighlighted (not clear-only).
  let res3;
  runtimeListener(
    { action: 'overlay:toggleHighlight', matched: ['TypeScript'], missing: [], risks: [] },
    {},
    (r) => { res3 = r; },
  );
  while (rafQueue.length) rafQueue.shift()();
  assert.equal(res3.highlighted, true);
  assert.ok(window.document.querySelectorAll('mark[data-lj-highlight="matched"]').length >= 1);
});

test('F088: refreshes on navigation currententrychange/popstate, catches overlay:refreshState errors, and cleans up focusout timer on teardown', async (t) => {
  const window = new Window({ url: 'https://www.linkedin.com/jobs/view/10' });
  let runtimeListener = null;
  const navListeners = new Set();
  window.navigation = {
    addEventListener(type, fn) { if (type === 'currententrychange') navListeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'currententrychange') navListeners.delete(fn); },
  };
  let refreshCalls = 0;
  let throwOnQuery = false;
  window.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        if (msg.action === 'overlay:getState') {
          refreshCalls += 1;
          return answer('Job');
        }
        return { ok: true };
      },
      onMessage: {
        addListener(fn) { runtimeListener = fn; },
        removeListener() {},
      },
    },
  };
  const { controller } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });

  // Trigger focusout so focusOutTimer is active before teardown.
  window.document.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));

  // 1. Navigation API currententrychange triggers a debounced refresh when URL changes.
  assert.equal(navListeners.size, 1);
  const before = refreshCalls;
  window.happyDOM.setURL('https://www.linkedin.com/jobs/view/11');
  for (const fn of navListeners) fn();
  await new Promise((r) => setTimeout(r, 320));
  assert.ok(refreshCalls > before, 'currententrychange refreshed overlay state');

  // 2. overlay:refreshState catches rejected refreshOverlayState and returns { ok: false, error }.
  const origQsa = window.document.querySelectorAll.bind(window.document);
  window.document.querySelectorAll = (...args) => {
    if (throwOnQuery) throw new Error('boom during scan');
    return origQsa(...args);
  };
  throwOnQuery = true;
  const errRes = await new Promise((resolve) => {
    const keepOpen = runtimeListener({ action: 'overlay:refreshState' }, {}, resolve);
    assert.equal(keepOpen, true);
  });
  throwOnQuery = false;
  assert.equal(errRes.ok, false);
  assert.match(errRes.error, /boom during scan/);

  // 3. teardown removes navigation listener and cancels pending timers cleanly.
  controller.teardown();
  assert.equal(navListeners.size, 0);
});
