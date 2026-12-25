// Real-Chrome smoke test for the built extension (extensions/creators/dist), over raw CDP so it
// needs no browser-automation dependency. Run after `npm run build -w @linearbits/extension-creators`:
//   npm run test:browser -w @linearbits/extension-creators
// Branded Chrome ignores --load-extension, so the build loads through Extensions.loadUnpacked.
// Headless Chrome fixes the screen at 800×600; layout geometry is covered by layout.test.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIST = process.env.CREATORS_EXTENSION_DIR || fileURLToPath(new URL('../../dist', import.meta.url));
const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !existsSync(CHROME)
  ? 'Chrome is not installed (set CHROME_PATH)'
  : !existsSync(join(DIST, 'dock.html'))
    ? 'build the extension first'
    : false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ARTICLE = `<main style="font:18px/1.6 system-ui;max-width:900px;margin:40px auto;padding:0 24px">
  <h1>Two Sum, one pass</h1><p>Look up the complement before inserting the value.</p></main>`;
const PAGES = {
  '/plain': `<!doctype html><meta charset="utf-8"><title>Plain</title><body>${ARTICLE}</body>`,
  '/next': `<!doctype html><meta charset="utf-8"><title>Next</title><body>${ARTICLE}</body>`,
  // Stands in for Learn's own overlay: a .recording-tools-root in the page DOM, state events
  // from the page's world, and commands read back from the page's world.
  '/site': `<!doctype html><meta charset="utf-8"><title>Site</title><body>${ARTICLE}
    <div class="recording-tools-root"></div><script>
    window.__received = [];
    let state = { open: false, tool: 'pointer', color: '#ffe66d', marks: 0, zoomScale: null, spotlight: false, canUndo: false, canRedo: false };
    const publish = () => dispatchEvent(new CustomEvent('linearbits:recording-tools-state', { detail: { ...state } }));
    addEventListener('linearbits:recording-tools-command', (event) => {
      __received.push(JSON.stringify(event.detail));
      if (event.detail && event.detail.type === 'select') { state = { ...state, open: true, tool: event.detail.tool }; publish(); }
    });
    setTimeout(publish, 50);
  </script></body>`,
};

let chrome;
let server;
let profile;
let cdp;
let origin;
let extensionId;

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.waiting = new Map();
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const pending = this.waiting.get(message.id);
      if (!pending) return;
      this.waiting.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }
  open() {
    return new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true });
      this.socket.addEventListener('error', reject, { once: true });
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`Chrome timed out: ${method}`));
      }, 15_000);
      this.waiting.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  async attach(targetId) {
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    return sessionId;
  }
  async evaluate(sessionId, expression) {
    const { result, exceptionDetails } = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description ?? 'evaluate failed');
    return result.value;
  }
  async target(predicate, timeout = 10_000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const { targetInfos } = await this.send('Target.getTargets');
      const hit = targetInfos.find(predicate);
      if (hit) return hit;
      await sleep(100);
    }
    throw new Error('target did not appear');
  }
}

/** Polls `check` until `accept(value)` holds; returns the last value either way. */
async function waitFor(check, accept = Boolean, timeout = 6000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check();
    if (accept(last)) return last;
    await sleep(100);
  }
  return last;
}

before(async () => {
  if (skip) return;
  server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    const body = PAGES[url.pathname];
    response.writeHead(body ? 200 : 404, {
      'content-type': 'text/html',
      // Many sites forbid the camera in every frame.
      ...(url.searchParams.has('nocamera') ? { 'permissions-policy': 'camera=()' } : {}),
    });
    response.end(body ?? 'not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://annotations.creators.test:${server.address().port}`;
  profile = mkdtempSync(join(tmpdir(), 'lb-capture-e2e-'));
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--host-resolver-rules=MAP annotations.creators.test 127.0.0.1',
      '--no-proxy-server',
      '--remote-debugging-port=0',
      '--enable-unsafe-extension-debugging',
      // A made-up camera, so the camera bubble can be checked without a real one.
      '--use-fake-device-for-media-stream',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  await waitFor(() => existsSync(portFile), Boolean, 15_000);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  cdp = new Cdp(`ws://127.0.0.1:${port}${path}`);
  await cdp.open();
  ({ id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: DIST }));
});

after(async () => {
  try {
    cdp?.socket.close();
  } catch {
    // Already closed.
  }
  chrome?.kill('SIGTERM');
  server?.close();
  await sleep(300);
  if (profile) rmSync(profile, { recursive: true, force: true });
});

const ext = (path) => `chrome-extension://${extensionId}/${path}`;

test(
  'the dock drives the page from its own window and the page shows only marks',
  { skip },
  async () => {
    const { targetId: pageId } = await cdp.send('Target.createTarget', { url: `${origin}/plain` });
    const page = await cdp.attach(pageId);
    await sleep(700);
    assert.equal(
      await cdp.evaluate(page, `document.querySelectorAll('[id^="linearbits"]').length`),
      0,
      'the bridge adds nothing to the page',
    );

    const { targetId: optionsId } = await cdp.send('Target.createTarget', {
      url: ext('options.html'),
    });
    const options = await cdp.attach(optionsId);
    await sleep(400);
    await cdp.send('Target.activateTarget', { targetId: pageId });
    await cdp.evaluate(
      options,
      `chrome.runtime.sendMessage({ type: 'capture-menu-action', action: 'show-tools' })`,
    );
    const dockInfo = await cdp.target((info) => info.url.startsWith(ext('dock.html')));
    const dock = await cdp.attach(dockInfo.targetId);
    const linked = await waitFor(
      () => cdp.evaluate(dock, `document.querySelector('.dock-target')?.textContent ?? ''`),
      (text) => /annotations\.creators\.test/.test(text),
    );
    assert.match(linked, /annotations\.creators\.test/, 'the dock links the page');

    await cdp.evaluate(dock, `document.querySelector('button[aria-label="Highlight"]').click()`);
    assert.ok(
      await waitFor(() =>
        cdp.evaluate(page, `Boolean(document.getElementById('linearbits-cross-site-tools'))`),
      ),
      'the drawing engine is injected on the first tool pick',
    );
    assert.equal(
      await waitFor(
        () =>
          cdp.evaluate(
            dock,
            `document.querySelector('.dock-split .dock-btn.is-active')?.getAttribute('aria-label')`,
          ),
        (label) => label === 'Highlight',
      ),
      'Highlight',
    );
    const panel = await cdp.evaluate(
      page,
      `(() => { const root = document.getElementById('linearbits-cross-site-tools').shadowRoot;
      const hud = root.querySelector('.recording-tools-hud');
      return hud ? getComputedStyle(hud).display !== 'none' : false; })()`,
    );
    assert.equal(panel, false, 'no tool panel is painted on the page');

    const mouse = (type, x, y) =>
      cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, page);
    await mouse('mouseMoved', 120, 160);
    await mouse('mousePressed', 120, 160);
    for (let x = 140; x <= 520; x += 30) await mouse('mouseMoved', x, 160);
    await mouse('mouseReleased', 520, 160);
    assert.ok(
      await waitFor(() =>
        cdp.evaluate(
          dock,
          `!document.querySelector('button[aria-label^="Clear annotations"]').disabled`,
        ),
      ),
      'the stroke lands and the dock sees the mark',
    );

    if (process.env.CREATORS_SCREENSHOT_DIR) {
      mkdirSync(process.env.CREATORS_SCREENSHOT_DIR, { recursive: true });
      for (const [name, session] of [
        ['dock', dock],
        ['annotations', page],
      ]) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session);
        writeFileSync(
          join(process.env.CREATORS_SCREENSHOT_DIR, `${name}.png`),
          Buffer.from(data, 'base64'),
        );
      }
    }

    // While a drawing tool is up, the page itself takes the tool letters.
    for (const type of ['keyDown', 'keyUp'])
      await cdp.send(
        'Input.dispatchKeyEvent',
        {
          type,
          key: 'p',
          code: 'KeyP',
          windowsVirtualKeyCode: 80,
          ...(type === 'keyDown' ? { text: 'p' } : {}),
        },
        page,
      );
    assert.equal(
      await waitFor(
        () =>
          cdp.evaluate(
            dock,
            `document.querySelector('.dock-split .dock-btn.is-active')?.getAttribute('aria-label')`,
          ),
        (label) => label === 'Pen',
      ),
      'Pen',
      'a tool letter on the page switches tools while drawing',
    );

    // Clear covers every annotation: a spotlight on its own enables it, and Clear removes it.
    const clearDisabled = () =>
      cdp.evaluate(
        dock,
        `document.querySelector('button[aria-label^="Clear annotations"]').disabled`,
      );
    await cdp.evaluate(
      dock,
      `document.querySelector('button[aria-label^="Clear annotations"]').click()`,
    );
    assert.equal(
      await waitFor(clearDisabled, (value) => value === true),
      true,
      'nothing left to clear',
    );
    const sw = await cdp.attach(
      (await cdp.target((info) => info.type === 'service_worker' && info.url.includes(extensionId)))
        .targetId,
    );
    await cdp.evaluate(
      sw,
      `chrome.tabs.query({ url: 'http://annotations.creators.test/*' }).then(([tab]) => chrome.tabs.sendMessage(tab.id, { type: 'capture-command', command: { type: 'focus-rect', mode: 'spotlight', rect: { x: 80, y: 80, width: 320, height: 120 } } }))`,
    );
    assert.equal(
      await waitFor(clearDisabled, (value) => value === false),
      false,
      'a spotlight alone enables Clear',
    );
    const spotlightShown = () =>
      cdp.evaluate(
        page,
        `Boolean(document.getElementById('linearbits-cross-site-tools').shadowRoot.querySelector('[data-testid="recording-spotlight"]'))`,
      );
    assert.equal(await waitFor(spotlightShown), true);
    await cdp.evaluate(
      dock,
      `document.querySelector('button[aria-label^="Clear annotations"]').click()`,
    );
    assert.equal(
      await waitFor(spotlightShown, (value) => value === false),
      false,
      'Clear removes the spotlight',
    );
    assert.equal(
      await waitFor(
        () =>
          cdp.evaluate(
            dock,
            `document.querySelector('button[aria-label^="Clear everything"]').disabled`,
          ),
        (value) => value === true,
      ),
      true,
      'Clear everything has nothing left to do',
    );

    await cdp.send('Page.navigate', { url: `${origin}/site` }, page);
    await sleep(900);
    await cdp.evaluate(
      dock,
      `(document.querySelector('button[aria-label="Pen"]') ?? document.querySelector('button[aria-label="Highlight"]')).click()`,
    );
    const site = await waitFor(async () => {
      const state = await cdp.evaluate(
        page,
        `({ received: window.__received, remote: document.documentElement.dataset.linearbitsCaptureRemote, engine: Boolean(document.getElementById('linearbits-cross-site-tools')) })`,
      );
      return state.received.length ? state : null;
    });
    assert.ok(site, 'the site overlay receives dock commands across script worlds');
    assert.equal(site.remote, 'true', 'the site overlay is told the dock owns the controls');
    assert.equal(site.engine, false, 'no second engine on a page with its own overlay');

    const worker = await cdp.attach(
      (await cdp.target((info) => info.type === 'service_worker' && info.url.includes(extensionId)))
        .targetId,
    );
    await cdp.evaluate(
      worker,
      `chrome.storage.session.get('captureDockWindowId').then(({ captureDockWindowId }) => chrome.windows.remove(captureDockWindowId))`,
    );
    assert.equal(
      await waitFor(
        () =>
          cdp.evaluate(
            page,
            `document.documentElement.dataset.linearbitsCaptureRemote ?? 'detached'`,
          ),
        (value) => value === 'detached',
      ),
      'detached',
      'closing the dock hands the page back',
    );
  },
);

test('the prompter opens in its own window and reads a pasted script', { skip }, async () => {
  const worker = await cdp.attach(
    (await cdp.target((info) => info.type === 'service_worker' && info.url.includes(extensionId)))
      .targetId,
  );
  await cdp.evaluate(
    worker,
    `chrome.windows.create({ url: chrome.runtime.getURL('prompter.html?surface=compact'), type: 'popup' })`,
  );
  const prompterInfo = await cdp.target((info) => info.url.startsWith(ext('prompter.html')));
  const prompter = await cdp.attach(prompterInfo.targetId);
  const ready = await waitFor(() =>
    cdp.evaluate(prompter, `Boolean(document.querySelector('textarea, .yt-teleprompter-window'))`),
  );
  assert.ok(ready, 'the prompter page renders');
  await cdp.send('Target.closeTarget', { targetId: prompterInfo.targetId });
});

test(
  'after a mouse click in the dock, Space plays the prompter instead of re-pressing the button',
  { skip },
  async () => {
    const { targetId: pageId } = await cdp.send('Target.createTarget', { url: `${origin}/plain` });
    await cdp.attach(pageId);
    await sleep(500);
    const { targetId: optionsId } = await cdp.send('Target.createTarget', {
      url: ext('options.html'),
    });
    const options = await cdp.attach(optionsId);
    await sleep(300);
    await cdp.send('Target.activateTarget', { targetId: pageId });
    await cdp.evaluate(
      options,
      `chrome.runtime.sendMessage({ type: 'capture-menu-action', action: 'show-tools' })`,
    );
    const dock = await cdp.attach(
      (await cdp.target((info) => info.url.startsWith(ext('dock.html')))).targetId,
    );
    await waitFor(
      () => cdp.evaluate(dock, `document.querySelector('.dock-target')?.textContent ?? ''`),
      (text) => /annotations\.creators\.test/.test(text),
    );
    await cdp.evaluate(
      dock,
      `document.querySelector('button[aria-label="Open prompter"]').click()`,
    );
    const prompter = await cdp.attach(
      (await cdp.target((info) => info.url.startsWith(ext('prompter.html')))).targetId,
    );
    await waitFor(() => cdp.evaluate(prompter, `Boolean(document.querySelector('textarea'))`));
    await cdp.evaluate(
      prompter,
      `(() => { const area = document.querySelector('textarea');
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      set.call(area, 'Chapter 1: Intro\\nOne pass with a hash map.\\nChapter 2: Proof\\nEverything behind us is in the map.');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      setTimeout(() => document.querySelector('[data-testid="read-full-script"]').click(), 50); })()`,
    );
    const playing = () =>
      cdp.evaluate(
        prompter,
        `(() => { const button = document.querySelector('.yt-tp-play-btn');
        return button ? button.classList.contains('is-playing') || /Pause|Cancel/.test(button.textContent) : null; })()`,
      );
    assert.equal(
      await waitFor(playing, (value) => value === false),
      false,
      'the script is loaded, paused',
    );

    // A real mouse click on a dock control, then Space.
    await cdp.send('Page.bringToFront', {}, dock);
    const box = await cdp.evaluate(
      dock,
      `(() => { const r = document.querySelector('button[aria-label="Interact"]').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp.send(
        'Input.dispatchMouseEvent',
        { type, x: box.x, y: box.y, button: 'left', clickCount: 1 },
        dock,
      );
    assert.equal(
      await cdp.evaluate(dock, `document.activeElement?.getAttribute('aria-label') ?? 'body'`),
      'body',
      'a mouse click does not leave focus on the dock button',
    );
    const press = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
      for (const type of ['keyDown', 'keyUp'])
        await cdp.send(
          'Input.dispatchKeyEvent',
          {
            type,
            key,
            code,
            windowsVirtualKeyCode,
            modifiers,
            ...(type === 'keyDown' ? { text: key } : {}),
          },
          dock,
        );
    };
    await press(' ', 'Space', 32);
    assert.equal(
      await waitFor(playing, (value) => value === true),
      true,
      'Space started the prompter',
    );

    // The same keys drive the points: N shows them from the prompter menu, Space moves on.
    const point = () =>
      cdp.evaluate(prompter, `document.querySelector('.pt-group.is-active .pt-lead')?.textContent ?? ''`);
    const menuText = () =>
      cdp.evaluate(dock, `document.querySelector('.dock-tray-body')?.textContent ?? ''`);
    await press('P', 'KeyP', 80, 8);
    await waitFor(menuText, (text) => /Slower/.test(text));
    await press('n', 'KeyN', 78);
    assert.equal(await waitFor(point), 'One pass with a hash map');
    assert.match(await waitFor(menuText, (text) => /Next/.test(text)), /By voice/);
    await press(' ', 'Space', 32);
    await waitFor(() =>
      cdp.evaluate(prompter, `Boolean(document.querySelector('.pt-primary.is-running'))`),
    );
    await press(' ', 'Space', 32);
    assert.equal(
      await waitFor(point, (text) => text.startsWith('Everything')),
      'Everything behind us is in the map',
    );
    await press('P', 'KeyP', 80, 8);
  },
);

test('a full point fits the prompter strip and keeps every control in a tiny window', { skip }, async () => {
  const { targetId } = await cdp.send('Target.createTarget', { url: ext('prompter.html?surface=compact') });
  const prompter = await cdp.attach(targetId);
  const size = (width, height) =>
    cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile: false },
      prompter,
    );
  await size(760, 290);
  await cdp.evaluate(
    prompter,
    `chrome.storage.local.set({ capturePrompterView: 'points', captureSelectedScriptV2: 'fit',
      'captureScriptV2:fit': { id: 'fit', title: 'Fit', bookmarks: [], retakes: [],
        createdAt: '2026-11-01T12:00:00.000Z', updatedAt: '2026-11-01T12:00:00.000Z',
        transcript: 'Chapter 1: Fit',
        points: '# Fit\\n- Solve Two Sum in one pass\\n  - The whole thing comes down to a single question you ask before you store anything\\n  - Most people write the double loop first\\n  = On 100,000 numbers it is about 5 billion comparisons\\n- Next' } })
      .then(() => location.reload())`,
  );
  const overflow = () =>
    cdp.evaluate(
      prompter,
      `(() => { const point = document.querySelector('.pt-group.is-active');
      if (!point) return null;
      const close = document.querySelector('[aria-label="Close prompter"]').getBoundingClientRect();
      const picker = document.querySelector('[aria-label="Prompter script"]').getBoundingClientRect();
      return { below: Math.max(0, Math.round(point.getBoundingClientRect().bottom - innerHeight)),
        right: Math.max(0, Math.round(close.right - innerWidth)), picker: picker.width >= 20 }; })()`,
    );
  const fits = (value) => value && value.below === 0 && value.right === 0 && value.picker;
  assert.deepEqual(await waitFor(overflow, fits), { below: 0, right: 0, picker: true }, '760 × 290');
  await size(560, 213);
  assert.deepEqual(await waitFor(overflow, fits), { below: 0, right: 0, picker: true }, '560 × 213');
  await size(360, 320);
  assert.deepEqual(await waitFor(overflow, fits), { below: 0, right: 0, picker: true }, '360 × 320');
  await cdp.send('Target.closeTarget', { targetId });
});

test('Shift and an arrow key move the dock, and each edge opens its menus beside the bar', { skip }, async () => {
  const dock = await cdp.attach(
    (await cdp.target((info) => info.url.startsWith(ext('dock.html')))).targetId,
  );
  // The last test leaves a hint about pinning the prompter.
  await cdp.evaluate(dock, `document.querySelector('button[aria-label="Dismiss"]')?.click()`);
  const press = (key, code, modifiers = 0) =>
    cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers }, dock);
  const SHIFT = 8;
  const look = () =>
    cdp.evaluate(
      dock,
      `(async () => {
        const { left, top, width, height } = await chrome.windows.getCurrent();
        const { captureDockEdge: edge } = await chrome.storage.local.get('captureDockEdge');
        return { left, top, width, height, edge,
          right: screen.availLeft + screen.availWidth - left - width,
          bottom: screen.availTop + screen.availHeight - top - height,
          upright: document.querySelector('.dock-bar').getAttribute('aria-orientation') === 'vertical',
          menu: Boolean(document.querySelector('.dock-tray')),
          notice: document.querySelector('.dock-notice')?.textContent ?? '',
          clipped: document.querySelector('.dock-shell').scrollWidth > innerWidth };
      })()`,
    );
  for (const [arrow, edge, side] of [
    ['ArrowLeft', 'left', 'left'],
    ['ArrowRight', 'right', 'right'],
    ['ArrowUp', 'top-center', 'top'],
    ['ArrowDown', 'bottom-center', 'bottom'],
  ]) {
    await press(arrow, arrow, SHIFT);
    const upright = edge === 'left' || edge === 'right';
    const near = (state) => Math.abs(state[side] - 8) <= 12;
    const closed = await waitFor(
      look,
      (state) => state.edge === edge && state.upright === upright && near(state) && !state.clipped,
    );
    assert.equal(closed.edge, edge);
    assert.equal(closed.upright, upright, edge);
    assert.equal(closed.notice, '', edge);
    assert.ok(near(closed), `${edge}: ${JSON.stringify(closed)}`);
    await press('L', 'KeyL', SHIFT);
    const open = await waitFor(look, (state) => state.menu && state.width > closed.width && !state.clipped);
    assert.ok(open.menu && open.width > closed.width, `${edge}: ${JSON.stringify(open)}`);
    assert.ok(near(open), `${edge} stays put with a menu open: ${JSON.stringify(open)}`);
    await press('Escape', 'Escape');
    await waitFor(look, (state) => !state.menu && state.width === closed.width);
  }
});

test('marker removal is reversible and clipboard failures are visible', { skip }, async () => {
  const { targetId } = await cdp.send('Target.createTarget', { url: ext('dock.html') });
  const dock = await cdp.attach(targetId);
  await waitFor(() => cdp.evaluate(dock, `Boolean(document.querySelector('.dock-bar'))`));
  await cdp.evaluate(dock, `sessionStorage.setItem('linearbits.dock.retakes', '{"bad":true}')`);
  await cdp.send('Page.reload', {}, dock);
  await waitFor(() => cdp.evaluate(dock, `Boolean(document.querySelector('.dock-bar'))`));
  const clickText = (text) => cdp.evaluate(dock,
    `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)})?.click()`);
  await cdp.evaluate(dock, `document.querySelector('button[aria-label="Session take markers"]').click()`);
  await waitFor(() => cdp.evaluate(dock, `[...document.querySelectorAll('button')].some(b => b.textContent.includes('Flag Retake'))`));
  await cdp.evaluate(dock, `[...document.querySelectorAll('button')].find(b => b.textContent.includes('Flag Retake')).click()`);
  await waitFor(() => cdp.evaluate(dock, `document.querySelectorAll('.dock-retake-item').length`), n => n === 1);
  await cdp.evaluate(dock, `document.querySelector('button[aria-label^="Remove marker at"]').click()`);
  await waitFor(() => cdp.evaluate(dock, `document.querySelectorAll('.dock-retake-item').length`), n => n === 0);
  await clickText('Undo removal');
  await waitFor(() => cdp.evaluate(dock, `document.querySelectorAll('.dock-retake-item').length`), n => n === 1);
  await clickText('Clear All');
  await waitFor(() => cdp.evaluate(dock, `document.querySelectorAll('.dock-retake-item').length`), n => n === 0);
  await clickText('Undo removal');
  await waitFor(() => cdp.evaluate(dock, `document.querySelectorAll('.dock-retake-item').length`), n => n === 1);
  await cdp.evaluate(dock, `Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async () => { throw new Error('denied'); } })`);
  await clickText('Copy CSV');
  assert.match(await waitFor(() => cdp.evaluate(dock, `document.querySelector('.dock-notice')?.textContent || ''`), text => text.includes('Clipboard unavailable')), /Clipboard unavailable/);
  await cdp.evaluate(dock, `Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async (text) => { window.__copiedMarkers = text; } })`);
  await clickText('Copy CSV');
  assert.match(await waitFor(() => cdp.evaluate(dock, `window.__copiedMarkers || ''`)), /^Time,Type,Label\n"/);
  if (process.env.CREATORS_SCREENSHOT_DIR) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, dock);
    writeFileSync(join(process.env.CREATORS_SCREENSHOT_DIR, 'markers.png'), Buffer.from(data, 'base64'));
  }
  await cdp.send('Target.closeTarget', { targetId });
});

test(
  'a take is timed and logged, and the studio stays on the page until the dock closes',
  { skip },
  async () => {
    const { targetId: pageId } = await cdp.send('Target.createTarget', {
      url: `${origin}/plain?take=1`,
      newWindow: true,
    });
    const page = await cdp.attach(pageId);
    await sleep(700);
    const { targetId: optionsId } = await cdp.send('Target.createTarget', {
      url: ext('options.html'),
    });
    const options = await cdp.attach(optionsId);
    await sleep(400);
    await cdp.send('Target.activateTarget', { targetId: pageId });
    await cdp.evaluate(
      options,
      `chrome.runtime.sendMessage({ type: 'capture-menu-action', action: 'show-tools' })`,
    );
    const dock = await cdp.attach(
      (await cdp.target((info) => info.url.startsWith(ext('dock.html')))).targetId,
    );
    const act = (action, extra = {}) =>
      cdp.evaluate(
        dock,
        `chrome.runtime.sendMessage({ type: 'capture-dock-action', action: ${JSON.stringify(action)}, ...${JSON.stringify(extra)} })`,
      );
    const kitOnPage = () =>
      cdp.evaluate(page, `Boolean(document.getElementById('linearbits-creators-kit'))`);
    await waitFor(
      () => cdp.evaluate(dock, `document.title`),
      (title) => /annotations\.creators\.test/.test(title),
    );
    await act('session:reset');

    // The take clock, from the bar.
    await cdp.evaluate(dock, `document.querySelector('.dock-clock').click()`);
    assert.equal(
      await waitFor(
        () => cdp.evaluate(dock, `document.querySelector('.dock-clock').getAttribute('aria-pressed')`),
        (pressed) => pressed === 'true',
      ),
      'true',
      'the clock runs',
    );
    // A page left within two seconds counts as a redirect, so this one is shown for longer.
    await sleep(2100);
    await cdp.evaluate(
      page,
      `location.href = ${JSON.stringify(`${origin}/next?take=2&utm_source=test&token=secret`)}`,
    );
    const logged = await waitFor(
      () => act('session:read'),
      (read) => read.session.visits.length === 2,
    );
    assert.deepEqual(
      logged.session.visits.map((visit) => visit.url),
      [`${origin}/plain?take=1`, `${origin}/next?take=2`],
      'each page shown is noted once, without tracking parameters or sign-in tokens',
    );
    // A page that rewrites its own address while it is typed into stays one line.
    await cdp.evaluate(page, `history.replaceState(null, '', '/next?take=2&q=p')`);
    await sleep(300);
    await cdp.evaluate(page, `history.replaceState(null, '', '/next?take=2&q=price')`);
    const typed = await waitFor(
      () => act('session:read'),
      (read) => read.session.visits.at(-1)?.url.endsWith('q=price'),
    );
    assert.deepEqual(
      typed.session.visits.map((visit) => visit.url),
      [`${origin}/plain?take=1`, `${origin}/next?take=2&q=price`],
    );
    await act('session:mark', { kind: 'chapter', label: 'The trick' });
    assert.match(
      await waitFor(
        () => cdp.evaluate(dock, `document.querySelector('.dock-clock').textContent`),
        (text) => text.includes('1 ch · 2 pg'),
      ),
      /1 ch · 2 pg/,
    );
    assert.match((await act('session:read')).exports.links, /take=2/);

    // The studio: nothing on the page until something is switched on.
    assert.equal(await kitOnPage(), false);
    const cameraOn = () => act('kit:set', { part: 'camera', value: { on: true } });
    const cameraState = async () => {
      const { kit } = await act('kit:read');
      return `${kit.camera.on ? 'on' : 'off'}:${kit.cameraFault}`;
    };
    const pictureWidth = async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const frame = targetInfos.find((info) => info.url.startsWith(ext('camera.html')));
      if (!frame) return 0;
      const session = await cdp.attach(frame.targetId);
      return cdp.evaluate(session, `document.getElementById('camera').videoWidth`);
    };

    // Chrome has not allowed the camera yet: no dead bubble is left in the picture.
    await cameraOn();
    assert.equal(
      await waitFor(cameraState, (state) => state === 'off:blocked'),
      'off:blocked',
    );
    assert.equal(await waitFor(kitOnPage, (present) => present === false), false);
    assert.match(
      await cdp.evaluate(dock, `document.querySelector('.dock-notice')?.textContent ?? ''`),
      /blocked the camera/,
    );

    // The camera is allowed for the extension only. The dock opens it, never the website.
    await cdp.send('Browser.grantPermissions', {
      origin: `chrome-extension://${extensionId}`,
      permissions: ['videoCapture'],
    });
    assert.deepEqual(await cameraOn(), { ok: true, tidied: 0 });
    assert.ok(await waitFor(kitOnPage), 'the camera bubble is drawn on the page');
    assert.ok(
      await waitFor(pictureWidth, (width) => width > 0, 12_000),
      'the bubble shows the camera',
    );
    // A card fills the picture: ink already on the page waits underneath it.
    // The Mark button shows whichever mark tool was used last.
    await cdp.evaluate(
      dock,
      `document.querySelector(['Highlight', 'Pen', 'Vanishing ink', 'Laser']
        .map((name) => 'button[aria-label="' + name + '"]').join(', ')).click()`,
    );
    const inkShown = () =>
      cdp.evaluate(
        page,
        `(() => { const ink = document.getElementById('linearbits-cross-site-tools');
          return ink ? getComputedStyle(ink).visibility : 'none'; })()`,
      );
    assert.equal(await waitFor(inkShown, (state) => state === 'visible'), 'visible');
    assert.equal((await act('kit:card', { which: 'chapter' })).ok, true);
    assert.equal(await waitFor(inkShown, (state) => state === 'hidden'), 'hidden');
    await act('kit:card', { which: 'hide' });
    assert.equal(await waitFor(inkShown, (state) => state === 'visible'), 'visible');
    assert.equal((await act('kit:pop', { kind: 'subscribe' })).ok, true);

    // The same frame on a page the dock is not recording stays dark.
    const { targetId: otherId } = await cdp.send('Target.createTarget', {
      url: `${origin}/plain?other=1`,
      background: true,
    });
    const other = await cdp.attach(otherId);
    await sleep(500);
    await cdp.evaluate(
      other,
      `(() => { const frame = document.createElement('iframe'); frame.allow = 'camera'; frame.id = 'sneak';
        frame.src = ${JSON.stringify(ext('camera.html'))}; document.body.append(frame); })()`,
    );
    await sleep(1200);
    const { targetInfos } = await cdp.send('Target.getTargets');
    const frames = targetInfos.filter((info) => info.url.startsWith(ext('camera.html')));
    assert.equal(frames.length, 2, 'both camera frames loaded');
    const live = [];
    for (const frame of frames) {
      const session = await cdp.attach(frame.targetId);
      live.push(await cdp.evaluate(session, `Boolean(document.getElementById('camera').srcObject)`));
    }
    assert.deepEqual(live.sort(), [false, true], 'only the recorded page gets the camera');
    await cdp.send('Target.closeTarget', { targetId: otherId });

    // The recorded website cannot get the picture by framing the camera page itself: the page
    // kit only vouches for the frame it made.
    await cdp.evaluate(
      page,
      `(() => { const frame = document.createElement('iframe'); frame.id = 'sneak'; frame.name = 'guess';
        frame.src = ${JSON.stringify(ext('camera.html'))}; document.body.append(frame); })()`,
    );
    await sleep(2600);
    const onPage = (await cdp.send('Target.getTargets')).targetInfos.filter((info) =>
      info.url.startsWith(ext('camera.html')),
    );
    assert.equal(onPage.length, 2, 'the kit’s frame and the website’s copy');
    const lit = [];
    for (const frame of onPage) {
      const session = await cdp.attach(frame.targetId);
      lit.push(await cdp.evaluate(session, `Boolean(document.getElementById('camera').srcObject)`));
    }
    assert.deepEqual(lit.sort(), [false, true], 'the website’s copy of the frame stays dark');
    await cdp.evaluate(page, `document.getElementById('sneak').remove()`);

    // It follows the page to its next address, even one that forbids the camera in frames.
    await cdp.evaluate(
      page,
      `location.href = ${JSON.stringify(`${origin}/plain?take=3&nocamera=1`)}`,
    );
    await sleep(600);
    assert.ok(await waitFor(kitOnPage, Boolean, 8000), 'the bubble follows the page');
    assert.equal(await cdp.evaluate(page, `document.featurePolicy.allowsFeature('camera')`), false);
    assert.ok(
      await waitFor(pictureWidth, (width) => width > 0, 12_000),
      'the picture comes from the dock, so the site cannot forbid it',
    );

    // Closing the dock hands the page back, and stops the take clock with it.
    await act('session:start');
    await cdp.evaluate(
      options,
      `chrome.storage.session.get('captureDockWindowId').then(({ captureDockWindowId }) => chrome.windows.remove(captureDockWindowId))`,
    );
    assert.equal(
      await waitFor(kitOnPage, (present) => present === false),
      false,
      'closing the dock takes everything off the page',
    );
    const clockRuns = () =>
      cdp.evaluate(
        options,
        `chrome.storage.session.get('creatorsSession').then((saved) => saved.creatorsSession?.running)`,
      );
    assert.equal(
      await waitFor(clockRuns, (running) => running === false),
      false,
      'no clock runs, and no page is noted, with the dock closed',
    );
    await cdp.send('Target.closeTarget', { targetId: optionsId });
    await cdp.send('Target.closeTarget', { targetId: pageId });
  },
);
