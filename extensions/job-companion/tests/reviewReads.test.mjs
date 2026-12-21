import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { loadOverlay } from './overlayHarness.mjs';
import { JOB_URL, application, server, settings, startBackground } from './backgroundExtensionHarness.mjs';

const overlaySource = readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8');
const TAB = {
  id: 9,
  windowId: 3,
  url: JOB_URL,
  title: 'Platform Engineer at Acme',
  active: true,
  status: 'complete',
};
const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  title: 'Platform Engineer',
  company: 'Acme',
  location: 'Austin, TX',
  description: 'Build and run the platform that every Acme product team depends on, day and night.',
  ats: 'greenhouse',
  externalId: '1',
  detection: { method: 'json-ld', confidence: 0.95 },
};
const OVERLAY = { id: 'linear-job-extension', frameId: 0, tab: TAB, url: JOB_URL };

/** Opens a job page with automatic mode on, the real background and the real overlay. */
async function openJobPage(t, { mode, tracked = false }) {
  const window = new Window({ url: JOB_URL });
  const scripts = { page: 0, form: 0, files: 0 };
  let saved = tracked;
  let overlayListener = null;
  let overlay = null;
  let send = null;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { fetch, calls } = server({
    'POST /applications/status': async () => {
      await wait(30);
      return [
        200,
        saved
          ? { tracked: true, status: 'saved', matchedBy: 'url', application: application('app-1') }
          : { tracked: false, status: 'untracked' },
      ];
    },
    'POST /catalog/match': async () => [200, { matched: false, confidence: 'none' }],
    'POST /job-fit': async () => [200, { matched: true, score: 82 }],
    'PUT /applications/by-url': async () => {
      saved = true;
      return [200, { status: 'saved', application: application('app-1') }];
    },
  });
  window.chrome = {
    runtime: {
      sendMessage: (message) => send(message, OVERLAY),
      onMessage: { addListener: (fn) => (overlayListener = fn), removeListener() {} },
    },
  };
  const realTimeout = globalThis.setTimeout;
  const quickDwell = (fn, ms, ...args) => realTimeout(fn, ms === 4000 ? 5 : ms, ...args);
  let updated = null;
  let openedAt = 0;
  let noticeMs = 0;
  const listener = { addListener() {} };
  const background = await startBackground(t, {
    storage: { linearJobSettings: { ...settings(), captureMode: mode } },
    fetch,
    tabs: [TAB],
    chromeExtras: {
      tabs: {
        query: async () => [TAB],
        get: async () => ({ ...TAB }),
        sendMessage: (tabId, message) =>
          new Promise((resolve, reject) => {
            if (message.action === 'overlay:showToast') noticeMs ||= performance.now() - openedAt;
            if (!overlayListener) reject(new Error('Receiving end does not exist.'));
            else if (!overlayListener(structuredClone(message), {}, resolve)) realTimeout(resolve, 0);
          }),
        onUpdated: { addListener: (fn) => (updated = fn) },
        onRemoved: listener,
        onCreated: listener,
        onActivated: listener,
      },
      scripting: {
        getRegisteredContentScripts: async () => [],
        executeScript: async ({ files, args, func }) => {
          await wait(4);
          if (files) {
            scripts.files += 1;
            if (files.includes('job-overlay.js')) {
              window.__linearJobOverlayAuto = true;
              overlay = loadOverlay(window, overlaySource);
            }
            return [];
          }
          if (func.isPageDep || !args) return [];
          const form = args[0] === null;
          scripts[form ? 'form' : 'page'] += 1;
          return [{ frameId: 0, result: form ? false : structuredClone(JOB) }];
        },
      },
    },
  });
  send = background.send;
  globalThis.setTimeout = quickDwell;
  t.after(async () => {
    globalThis.setTimeout = realTimeout;
    overlay?.controller.teardown();
    await window.happyDOM.close();
  });
  openedAt = performance.now();
  updated(TAB.id, { status: 'complete' }, TAB);
  await wait(1200);
  const count = (path) => calls.filter((call) => call.path === path).length;
  t.diagnostic(
    `${mode}: page reads ${scripts.page}, form probes ${scripts.form}, status ${count('/applications/status')}, catalog ${count('/catalog/match')}, fit ${count('/job-fit')}, notice after ${Math.round(noticeMs)} ms`,
  );
  return { scripts, count, shadow: overlay.shadow };
}

test('a new job that is only asked about is read once and looked up once', async (t) => {
  const { scripts, count, shadow } = await openJobPage(t, { mode: 'ask' });
  assert.match(shadow.querySelector('.lj-toast').textContent, /New job/);
  assert.equal(shadow.querySelector('.lj-pill').hidden, false);
  assert.deepEqual([scripts.page, scripts.form], [1, 1]);
  assert.equal(count('/applications/status'), 1);
  assert.equal(count('/catalog/match'), 1);
  assert.equal(count('/job-fit'), 1);
});

test('a job added by itself is read once and looked up again after the write', async (t) => {
  const { scripts, count, shadow } = await openJobPage(t, { mode: 'automatic' });
  assert.match(shadow.querySelector('.lj-toast').textContent, /Added to your pipeline/);
  assert.deepEqual([scripts.page, scripts.form], [1, 1]);
  assert.ok(count('/applications/status') <= 3);
  assert.equal(shadow.getElementById('ljSummary').textContent, 'Saved', 'the pill shows the new stage');
  assert.equal(shadow.getElementById('ljSaveBtn').hidden, true);
});

test('a job already in the pipeline is read once and looked up once', async (t) => {
  const { scripts, count, shadow } = await openJobPage(t, { mode: 'automatic', tracked: true });
  assert.match(shadow.querySelector('.lj-toast').textContent, /Already in your pipeline/);
  assert.deepEqual([scripts.page, scripts.form], [1, 1]);
  assert.equal(count('/applications/status'), 1);
  assert.equal(count('/applications/by-url'), 0);
});
