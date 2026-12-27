import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Window } from 'happy-dom';

const [source, defaultOrigins] = await Promise.all([
  readFile(new URL('../public/content.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/capture-origins.js', import.meta.url), 'utf8'),
]);
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function bootBridge({
  url = 'https://linearbits.com/learn/arrays',
  reply = () => ({}),
  origins = defaultOrigins,
} = {}) {
  const window = new Window({ url, width: 1280, height: 720 });
  const sent = [];
  const runtimeListeners = [];
  window.chrome = {
    runtime: {
      id: 'test',
      onMessage: { addListener: (listener) => runtimeListeners.push(listener) },
      sendMessage: async (message) => {
        sent.push(JSON.parse(JSON.stringify(message)));
        return reply(message);
      },
    },
    storage: { local: { get: async () => ({}) } },
  };
  window.eval(origins);
  window.eval(source);
  await settle();
  const commands = [];
  window.addEventListener('linearbits:recording-tools-command', (event) =>
    commands.push(event.detail),
  );
  return {
    window,
    sent,
    commands,
    async runtime(message) {
      let response;
      for (const listener of runtimeListeners) listener(message, {}, (value) => (response = value));
      await settle();
      return response;
    },
    // The site overlay always portals a `.recording-tools-root` into the page DOM.
    publish: (snapshot) => {
      if (!window.document.querySelector('.recording-tools-root')) {
        const root = window.document.createElement('div');
        root.className = 'recording-tools-root';
        window.document.body.append(root);
      }
      window.dispatchEvent(
        new window.CustomEvent('linearbits:recording-tools-state', { detail: snapshot }),
      );
    },
    // The injected engine renders inside its own shadow root, so nothing shows in the page DOM.
    publishFromEngine: (snapshot) =>
      window.dispatchEvent(
        new window.CustomEvent('linearbits:recording-tools-state', { detail: snapshot }),
      ),
    // The script's own `window` (not the host object) must be the event source.
    post: (data) => {
      window.__postData = data;
      window.eval(
        `window.dispatchEvent(new MessageEvent('message', { data: window.__postData, origin: location.origin, source: window }))`,
      );
    },
    close: () => window.happyDOM.close(),
  };
}

const SNAPSHOT = {
  open: true,
  tool: 'pointer',
  color: '#ffe66d',
  marks: 0,
  canUndo: false,
  canRedo: false,
};

test('the bridge adds nothing visible to the page', async () => {
  const page = await bootBridge();
  try {
    assert.equal(page.window.document.body.children.length, 0);
    assert.equal(
      page.window.document.documentElement.querySelectorAll('[id^="linearbits"]').length,
      0,
    );
    assert.deepEqual(page.sent[0], { type: 'capture-hello' });
  } finally {
    await page.close();
  }
});

test('an open dock marks the page attached so the site overlay hides its own panel', async () => {
  const page = await bootBridge({
    reply: (m) => (m.type === 'capture-hello' ? { attached: true } : {}),
  });
  try {
    await settle();
    assert.equal(page.window.document.documentElement.dataset.linearbitsCaptureRemote, 'true');
    let remoteEvents = 0;
    page.window.addEventListener('linearbits:recording-tools-remote', () => (remoteEvents += 1));
    await page.runtime({ type: 'capture-remote-detached' });
    assert.equal(page.window.document.documentElement.dataset.linearbitsCaptureRemote, undefined);
    await page.runtime({ type: 'capture-remote-attached' });
    assert.equal(page.window.document.documentElement.dataset.linearbitsCaptureRemote, 'true');
    assert.equal(remoteEvents, 2);
  } finally {
    await page.close();
  }
});

test('commands go straight to a site overlay that has published state', async () => {
  const page = await bootBridge();
  try {
    page.publish(SNAPSHOT);
    assert.deepEqual(JSON.parse(JSON.stringify(await page.runtime({ type: 'capture-state' }))), {
      snapshot: SNAPSHOT,
    });
    await page.runtime({ type: 'capture-command', command: { type: 'select', tool: 'highlight' } });
    assert.deepEqual(page.commands, [{ type: 'select', tool: 'highlight' }]);
    assert.ok(!page.sent.some((m) => m.type === 'capture-inject-engine'), 'no second overlay');
    await settle(40);
    assert.deepEqual(page.sent.filter((m) => m.type === 'capture-snapshot').at(-1), {
      type: 'capture-snapshot',
      snapshot: SNAPSHOT,
    });
  } finally {
    await page.close();
  }
});

test('without a site overlay, commands wait for the injected engine and then replay', async () => {
  const page = await bootBridge();
  try {
    await page.runtime({ type: 'capture-command', command: { type: 'select', tool: 'pen' } });
    await page.runtime({ type: 'capture-command', command: { type: 'color', color: '#62e9ff' } });
    assert.deepEqual(page.commands, []);
    await settle(800);
    assert.equal(page.sent.filter((m) => m.type === 'capture-inject-engine').length, 1);
    page.window.eval('window.__linearbitsCaptureTools = true');
    page.publishFromEngine(SNAPSHOT);
    assert.deepEqual(page.commands, [
      { type: 'select', tool: 'pen' },
      { type: 'color', color: '#62e9ff' },
    ]);
  } finally {
    await page.close();
  }
});

test('a site overlay that publishes during the grace period wins over injection', async () => {
  const page = await bootBridge();
  try {
    await page.runtime({ type: 'capture-command', command: { type: 'clear' } });
    page.publish(SNAPSHOT);
    await settle(800);
    assert.ok(!page.sent.some((m) => m.type === 'capture-inject-engine'));
    assert.deepEqual(page.commands, [{ type: 'clear' }]);
  } finally {
    await page.close();
  }
});

test('the page reports its viewport for exact recording sizes', async () => {
  const page = await bootBridge();
  try {
    const metrics = await page.runtime({ type: 'capture-metrics' });
    assert.equal(metrics.innerWidth, 1280);
    assert.equal(metrics.innerHeight, 720);
    assert.equal(typeof metrics.devicePixelRatio, 'number');
  } finally {
    await page.close();
  }
});

test('Studio script handoff answers only on the Studio page', async () => {
  const studio = await bootBridge({
    url: 'https://linearbits.com/interview?boardMode=video-creatives',
    reply: (m) => (m.type === 'import-studio-script' ? { ok: true, action: 'imported' } : {}),
  });
  try {
    const replies = [];
    studio.window.addEventListener('message', (event) => {
      if (event.data?.type === 'import-result') replies.push(event.data);
    });
    studio.post({
      channel: 'linearbits-capture-transfer-v1',
      type: 'import-script',
      requestId: 'r1',
      payload: { title: 'x' },
    });
    await settle(30);
    assert.deepEqual(studio.sent.at(-1), {
      type: 'import-studio-script',
      payload: { title: 'x' },
      openPrompter: false,
    });
    assert.equal(replies[0]?.ok, true);
    assert.equal(replies[0]?.requestId, 'r1');
  } finally {
    await studio.close();
  }

  const learn = await bootBridge();
  try {
    learn.post({
      channel: 'linearbits-capture-transfer-v1',
      type: 'import-script',
      requestId: 'r2',
      payload: {},
    });
    await settle(30);
    assert.ok(!learn.sent.some((m) => m.type === 'import-studio-script'));
  } finally {
    await learn.close();
  }
});

test('custom builds forward scripts only from explicitly allowed studio origins', async () => {
  const origins = `
    globalThis.__captureTrustedOrigins = Object.freeze(['http://127.0.0.1:4412']);
    globalThis.__captureTrustLoopback = false;
  `;
  for (const [url, allowed] of [
    ['http://127.0.0.1:4412/creatives', true],
    ['http://127.0.0.1:4410/creatives', false],
    ['https://linearbits.com/creatives', false],
  ]) {
    const page = await bootBridge({ url, origins });
    try {
      page.post({
        channel: 'linearbits-capture-transfer-v1',
        type: 'import-script',
        requestId: url,
        payload: { title: 'Example' },
      });
      await settle(30);
      assert.equal(page.sent.some((message) => message.type === 'import-studio-script'), allowed);
    } finally {
      await page.close();
    }
  }
});

test('a site overlay that mounts after the engine takes over and the engine retires', async () => {
  const page = await bootBridge();
  try {
    let retired = 0;
    page.window.addEventListener('linearbits:capture-engine-retire', () => (retired += 1));
    page.window.eval('window.__linearbitsCaptureTools = true');
    page.publishFromEngine({ ...SNAPSHOT, tool: 'highlight' });
    assert.equal(retired, 0);
    assert.equal((await page.runtime({ type: 'capture-state' })).snapshot.tool, 'highlight');
    page.publish({ ...SNAPSHOT, tool: 'pen' });
    assert.equal(retired, 1, 'engine told to step aside');
    page.window.eval('window.__linearbitsCaptureTools = false');
    page.publishFromEngine(null);
    assert.equal(
      (await page.runtime({ type: 'capture-state' })).snapshot.tool,
      'pen',
      "the engine's unmount does not hide the site overlay",
    );
    await page.runtime({ type: 'capture-command', command: { type: 'clear' } });
    assert.deepEqual(page.commands.at(-1), { type: 'clear' });
    assert.ok(!page.sent.some((m) => m.type === 'capture-inject-engine'));
  } finally {
    await page.close();
  }
});

test("the site's popped-out prompter reaches the linked page through the bridge", async () => {
  const page = await bootBridge({
    url: 'https://linearbits.com/interview?boardMode=video-creatives',
    reply: (m) =>
      m.type === 'capture-bridge' ? { ok: true, target: 'linearbits.com', snapshot: null } : {},
  });
  try {
    const replies = [];
    page.window.addEventListener('message', (event) => {
      if (event.data?.source === 'linearbits-capture-extension') replies.push(event.data);
    });
    page.post({
      source: 'linearbits-capture-app',
      type: 'command',
      id: 4,
      command: { type: 'undo' },
    });
    page.post({ source: 'linearbits-capture-app', type: 'evil', id: 5 });
    await settle(30);
    assert.deepEqual(
      page.sent.filter((m) => m.type === 'capture-bridge'),
      [{ type: 'capture-bridge', action: 'command', command: { type: 'undo' } }],
    );
    assert.equal(replies.length, 1);
    assert.equal(replies[0].id, 4);
    assert.equal(replies[0].target, 'linearbits.com');
  } finally {
    await page.close();
  }
});

test('the clear shortcut with no dock does not bring in the engine', async () => {
  const page = await bootBridge();
  try {
    await page.runtime({ type: 'capture-command', command: { type: 'clear' }, inject: false });
    await settle(800);
    assert.ok(!page.sent.some((m) => m.type === 'capture-inject-engine'));
    assert.deepEqual(page.commands, []);
  } finally {
    await page.close();
  }
});

test('a re-injected bridge takes over and the orphaned copy goes quiet', async () => {
  const page = await bootBridge();
  try {
    const second = [];
    const secondListeners = [];
    page.window.chrome = {
      runtime: {
        id: 'new',
        onMessage: { addListener: (listener) => secondListeners.push(listener) },
        sendMessage: async (message) => {
          second.push(JSON.parse(JSON.stringify(message)));
          return {};
        },
      },
      storage: { local: { get: async () => ({}) } },
    };
    page.window.eval(source);
    await settle();
    assert.deepEqual(second[0], { type: 'capture-hello' }, 'the new copy started');
    assert.equal(
      await page.runtime({ type: 'capture-state' }),
      undefined,
      'the old copy no longer answers',
    );
    let answer;
    secondListeners[0]({ type: 'capture-state' }, {}, (value) => (answer = value));
    assert.ok(answer && 'snapshot' in answer, 'the new copy answers');
    page.publish(SNAPSHOT);
    await settle(40);
    assert.equal(
      second.filter((m) => m.type === 'capture-snapshot').length,
      1,
      'only one copy forwards state',
    );
  } finally {
    await page.close();
  }
});

test('an attach that lands while hello is in flight is not undone by the hello reply', async () => {
  let answerHello;
  const page = await bootBridge({
    reply: (m) =>
      m.type === 'capture-hello' ? new Promise((resolve) => (answerHello = resolve)) : {},
  });
  try {
    await page.runtime({ type: 'capture-remote-attached' });
    answerHello({ attached: false });
    await settle();
    assert.equal(page.window.document.documentElement.dataset.linearbitsCaptureRemote, 'true');
  } finally {
    await page.close();
  }
});

test('capture-notes-updated acknowledges non-Studio pages with ok: false instead of hanging sendResponse', async () => {
  const learn = await bootBridge({ url: 'https://linearbits.com/learn/arrays' });
  try {
    const reply = await learn.runtime({
      type: 'capture-notes-updated',
      accountId: 'a1',
      scriptId: 's1',
      versionId: 'v1',
    });
    assert.deepEqual(JSON.parse(JSON.stringify(reply)), { ok: false });
  } finally {
    await learn.close();
  }
});

test('F075: capture-bridge refuses to forward messages from non-studio pages', async () => {
  for (const url of ['https://linearbits.com/learn/arrays', 'https://example.com/']) {
    const page = await bootBridge({ url });
    try {
      page.post({
        source: 'linearbits-capture-app',
        type: 'command',
        id: 7,
        command: { type: 'undo' },
      });
      await settle(30);
      assert.equal(
        page.sent.filter((m) => m.type === 'capture-bridge').length,
        0,
        `must not forward capture-bridge from ${url}`,
      );
    } finally {
      await page.close();
    }
  }
});

test('F077: third-party pages skip capture-hello and defer contextmenu layout queries until requested', async () => {
  const page = await bootBridge({ url: 'https://example.com/article' });
  try {
    assert.equal(
      page.sent.filter((m) => m.type === 'capture-hello').length,
      0,
      'third-party page should not wake SW with capture-hello',
    );
    const box = page.window.document.createElement('div');
    let rectCalls = 0;
    box.getBoundingClientRect = () => {
      rectCalls += 1;
      return { left: 10, top: 20, width: 200, height: 80, right: 210, bottom: 100 };
    };
    page.window.document.body.append(box);
    let elementsFromPointCalls = 0;
    page.window.document.elementsFromPoint = () => {
      elementsFromPointCalls += 1;
      return [box];
    };

    box.dispatchEvent(
      new page.window.MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 60 }),
    );
    assert.equal(rectCalls, 0, 'no layout query during contextmenu');
    assert.equal(elementsFromPointCalls, 0, 'no hit test during contextmenu');

    const resolved = await page.runtime({ type: 'capture-context-target' });
    assert.ok(rectCalls > 0, 'layout query runs only when capture-context-target is requested');
    assert.deepEqual(JSON.parse(JSON.stringify(resolved.rect)), {
      x: 10,
      y: 20,
      width: 200,
      height: 80,
    });
  } finally {
    await page.close();
  }
});

test('after an extension update, Studio is told to reload instead of waiting', async () => {
  const studio = await bootBridge({
    url: 'https://linearbits.com/interview?boardMode=video-creatives',
  });
  try {
    const replies = [];
    studio.window.addEventListener('message', (event) => {
      if (event.data?.type === 'import-result') replies.push(event.data);
    });
    studio.window.chrome.runtime.id = undefined;
    studio.post({
      channel: 'linearbits-capture-transfer-v1',
      type: 'import-script',
      requestId: 'r9',
      payload: {},
    });
    await settle(30);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].ok, false);
    assert.match(replies[0].error, /Reload this page/);
  } finally {
    await studio.close();
  }
});
