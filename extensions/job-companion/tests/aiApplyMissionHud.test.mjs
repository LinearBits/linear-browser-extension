import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';
import { aiApplyStageInfo } from '../ai-apply-helpers.js';
import {
  AI_APPLY_NOTIFICATION_PREFIX,
  AI_APPLY_STATE_KEY,
  createAiApplyRunner,
} from '../ai-apply.js';
import { createSurfaceHandlers } from '../background-surfaces.js';

import { loadOverlay } from './overlayHarness.mjs';

const overlaySourceUrl = new URL('../job-overlay.js', import.meta.url);
const popupHtmlUrl = new URL('../popup.html', import.meta.url);

test('aiApplyStageInfo maps runner steps onto the 5-stage progress model', () => {
  assert.deepEqual(aiApplyStageInfo('open'), { index: 1, label: 'Open' });
  assert.deepEqual(aiApplyStageInfo('verify'), { index: 2, label: 'Sign in' });
  assert.deepEqual(aiApplyStageInfo('fill'), { index: 3, label: 'Fill' });
  assert.deepEqual(aiApplyStageInfo('upload'), { index: 3, label: 'Fill' });
  assert.deepEqual(aiApplyStageInfo('answers'), { index: 3, label: 'Fill' });
  assert.deepEqual(aiApplyStageInfo('review'), { index: 4, label: 'Review' });
  assert.deepEqual(aiApplyStageInfo('confirm'), { index: 5, label: 'Submitted' });
});

test('popup Apply panel promotes AI Apply Mission Strip to the top and keeps it open', async () => {
  const html = await readFile(popupHtmlUrl, 'utf8');
  const applyIdx = html.indexOf('id="panel-apply"');
  const missionIdx = html.indexOf('id="aiApplyRunnerBar"');
  const autofillIdx = html.indexOf('class="apply-start span-full"');
  assert.ok(applyIdx > 0 && missionIdx > applyIdx && missionIdx < autofillIdx);
  assert.match(html, /<details id="aiApplyRunnerBar"[^>]*\bopen\b/);
  assert.ok(html.includes('id="aiApplyStageMeter"'));
  assert.ok(html.includes('id="aiApplyNeedsJump"'));
  assert.ok(html.includes('id="aiApplyFocusNeedsBtn"'));
});

test('in-page closed Shadow DOM Agent HUD renders live progress, enforces trusted clicks, and supports Take over + Queue AI Apply', async (t) => {
  const source = await readFile(overlaySourceUrl, 'utf8');
  const window = new Window({ url: 'https://boards.greenhouse.io/acme/jobs/12345' });
  const sent = [];
  let runtimeListener = null;
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message);
        if (message.action === 'overlay:getState') {
          return {
            ok: true,
            pillEnabled: true,
            snoozed: false,
            hasJob: true,
            hasApplyForm: false,
            status: 'untracked',
            statusLabel: 'Untracked',
            canQueueAiApply: true,
            aiApplyHud: null,
          };
        }
        if (message.action === 'overlay:queueAiApply') return { ok: true, queued: 1 };
        if (message.action === 'overlay:aiApplyTakeOver') {
          return {
            ok: true,
            takenOver: true,
            hud: {
              state: 'needs_user',
              runId: 'run-1',
              title: 'Staff Engineer',
              company: 'Acme',
              step: 'You took over — review and submit when ready',
              stageIndex: 3,
              stageLabel: 'Fill',
              totalStages: 5,
              filledCount: 7,
            },
          };
        }
        if (message.action === 'overlay:openAiApply') return { ok: true };
        return { ok: true };
      },
      onMessage: {
        addListener(fn) {
          runtimeListener = fn;
        },
        removeListener() {},
      },
    },
  };

  const { controller, host, shadow, mode } = loadOverlay(window, source);
  t.after(async () => {
    controller.teardown();
    await window.happyDOM.close();
  });

  assert.equal(mode, 'closed');
  assert.equal(host.shadowRoot, null);

  await controller.refresh();
  const queueBtn = shadow.getElementById('ljQueueAiBtn');
  assert.equal(queueBtn.hidden, false);

  // Untrusted synthetic click must be ignored.
  sent.length = 0;
  queueBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(!sent.some((message) => message?.action === 'overlay:queueAiApply'));

  // Trusted click queues AI Apply cleanly.
  const trustedQueue = new window.MouseEvent('click', { bubbles: true });
  Object.defineProperty(trustedQueue, 'isTrusted', { value: true });
  queueBtn.dispatchEvent(trustedQueue);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(sent.some((message) => message?.action === 'overlay:queueAiApply'));

  // Push live running HUD telemetry to the closed shadow DOM.
  runtimeListener(
    {
      action: 'overlay:aiApplyHud',
      hud: {
        state: 'running',
        runId: 'run-1',
        title: 'Staff Engineer',
        company: 'Acme',
        step: 'Filling work history',
        stageIndex: 3,
        stageLabel: 'Fill',
        totalStages: 5,
        filledCount: 7,
      },
    },
    {},
    () => {},
  );

  const hud = shadow.getElementById('ljAgentHud');
  const pill = shadow.querySelector('.lj-pill');
  assert.equal(hud.hidden, false);
  assert.equal(pill.hidden, true);
  assert.equal(shadow.getElementById('ljHudKickerText').textContent, 'AI Apply · 3/5 Fill');
  assert.equal(shadow.getElementById('ljHudFields').textContent, '7 fields');
  assert.equal(shadow.querySelectorAll('.lj-hud-seg[data-active="true"]').length, 3);

  // Untrusted click on Take over must do nothing.
  sent.length = 0;
  shadow.getElementById('ljHudTakeOverBtn').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(!sent.some((message) => message?.action === 'overlay:aiApplyTakeOver'));

  // Trusted click on Take over pauses AI Apply and switches HUD to needs_user.
  const trustedTakeOver = new window.MouseEvent('click', { bubbles: true });
  Object.defineProperty(trustedTakeOver, 'isTrusted', { value: true });
  shadow.getElementById('ljHudTakeOverBtn').dispatchEvent(trustedTakeOver);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(sent.some((message) => message?.action === 'overlay:aiApplyTakeOver'));
  assert.equal(hud.dataset.state, 'needs_user');
  assert.equal(shadow.getElementById('ljHudTakeOverBtn').hidden, true);
});

test('overlay:queueAiApply maps boolean queued, runCreated, and object skipped responses', async () => {
  const responses = [
    { queued: true, runCreated: true, runnerEnabled: true, runnerStarted: true },
    { queued: true, runCreated: false, runnerEnabled: true, runnerStarted: false },
    {
      queued: false,
      runCreated: false,
      skipped: { id: 'app-1', title: 'Staff Eng', reason: 'possible-previous-submit' },
    },
  ];
  let idx = 0;
  const surfaces = createSurfaceHandlers({
    extensionApi: {},
    getSettings: async () => ({ appBase: 'https://linearbits.com/jobs', connectionToken: 'tok' }),
    getCachedAppBase: () => 'https://linearbits.com/jobs',
    readOverlayPrefs: async () => ({ pillEnabled: true, snoozedDomains: [] }),
    writeOverlayPrefs: async () => {},
    extractFromTab: async () => ({
      title: 'Staff Eng',
      company: 'Acme',
      url: 'https://boards.greenhouse.io/acme/jobs/1',
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    }),
    importAndAiApply: async () => responses[idx++],
    boundedText: (v, n) => String(v || '').slice(0, n),
  });

  const sender = { tab: { id: 12, url: 'https://boards.greenhouse.io/acme/jobs/1' } };
  const first = await surfaces.handleOverlayMessage({ action: 'overlay:queueAiApply' }, sender);
  assert.equal(first.ok, true);
  assert.equal(first.queued, 1);
  assert.equal(first.alreadyOpen, 0);
  assert.equal(first.skipped, 0);
  assert.equal(first.runnerStarted, true);

  const second = await surfaces.handleOverlayMessage({ action: 'overlay:queueAiApply' }, sender);
  assert.equal(second.ok, true);
  assert.equal(second.queued, 0);
  assert.equal(second.alreadyOpen, 1);
  assert.equal(second.skipped, 0);

  const third = await surfaces.handleOverlayMessage({ action: 'overlay:queueAiApply' }, sender);
  assert.equal(third.ok, true);
  assert.equal(third.queued, 0);
  assert.equal(third.alreadyOpen, 0);
  assert.equal(third.skipped, 1);
  assert.equal(third.skippedReason, 'possible-previous-submit');
});

test('runner takeOverTab preserves needsUser HUD metadata across reloads and clears on tab removal', async (t) => {
  const storage = new Map([[AI_APPLY_STATE_KEY, { enabled: true, runnerId: 'runner-1' }]]);
  const notificationsCleared = [];
  const hudMessages = [];
  let focusedTarget = null;
  let takeOverCalled = false;

  let claimCount = 0;
  const fakeApi = {
    storage: {
      local: {
        get: async (key) => ({ [key]: storage.get(key) }),
        set: async (patch) => {
          for (const [k, v] of Object.entries(patch)) storage.set(k, v);
        },
      },
    },
    tabs: {
      create: async () => ({
        id: 42,
        windowId: 7,
        url: 'https://boards.greenhouse.io/acme/jobs/1',
      }),
      get: async (id) => ({
        id,
        windowId: 7,
        url: 'https://boards.greenhouse.io/acme/jobs/1',
        status: 'complete',
      }),
      update: async (id, update) => {
        focusedTarget = { id, update };
        return { id, windowId: 7 };
      },
      sendMessage: async (tabId, msg) => {
        hudMessages.push({ tabId, msg });
      },
      remove: async () => {},
    },
    windows: {
      update: async () => {},
    },
    scripting: {
      executeScript: async () => {
        if (!takeOverCalled) {
          takeOverCalled = true;
          // Trigger takeOver right while the runner is executing inside the tab.
          await runner.takeOverTab(42);
        }
        return [
          {
            result: {
              kind: 'form',
              pageHref: 'https://boards.greenhouse.io/acme/jobs/1',
              fields: [],
            },
          },
        ];
      },
    },
    notifications: {
      create: async () => {},
      clear: async (id) => {
        notificationsCleared.push(id);
      },
    },
    permissions: { contains: async () => true },
    alarms: { create: () => {}, clear: async () => {} },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  };

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/status')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ enabled: true, queued: 1, mode: 'auto' }),
      };
    }
    if (String(url).endsWith('/claim')) {
      claimCount += 1;
      if (claimCount > 1) return { ok: true, status: 204, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          run: {
            id: 'run-takeover',
            applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
            atsProvider: 'greenhouse',
          },
          packet: {
            job: {
              title: 'Staff Engineer',
              company: 'Acme',
              applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
            },
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  t.after(() => {
    globalThis.fetch = prevFetch;
  });

  const runner = createAiApplyRunner({
    extensionApi: fakeApi,
    getSettings: async () => ({
      apiBase: 'https://linearbits.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'tok',
    }),
    timing: {
      heartbeatCheckMs: 5000,
      heartbeatMs: 5000,
      tabLoadTimeoutMs: 500,
      navigationChangeMs: 100,
      tabPollMs: 10,
    },
  });

  await runner.tick();

  // No HUD flicker back to running once taken over.
  const hudStatesAfterTakeover = hudMessages
    .slice(hudMessages.findIndex((entry) => entry.msg?.hud?.reason === 'taken-over'))
    .map((entry) => entry.msg?.hud?.state);
  assert.ok(!hudStatesAfterTakeover.includes('running'));

  // Reload/navigation query on tab 42 preserves taken-over state and Jump to blocker works.
  const hud = await runner.hudForTab(42);
  assert.equal(hud?.state, 'needs_user');
  assert.equal(hud?.runId, 'run-takeover');
  assert.equal(hud?.reason, 'taken-over');

  const focused = await runner.focusNeedsUser();
  assert.equal(focused.focused, true);
  assert.equal(focusedTarget?.id, 42);

  // Closing the tab clears both needsUser and needsUserHud.
  runner.handleTabRemoved(42);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await runner.hudForTab(42), null);
  const afterClose = await runner.focusNeedsUser();
  assert.equal(afterClose.focused, false);
  assert.ok(notificationsCleared.includes(`${AI_APPLY_NOTIFICATION_PREFIX}run-takeover`));
});
