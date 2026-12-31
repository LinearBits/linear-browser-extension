import assert from 'node:assert/strict';
import test from 'node:test';

// A small in-memory Chrome: storage, tabs and messaging, enough to drive the session and the
// page kit the way the dock and the recorded page do.
const EXTENSION = 'chrome-extension://creators-test';
/** The name the page kit gives the camera frame it makes. */
const TICKET = 'ticket-from-the-kit';
let local;
let session;
let tabs;
let sent;
let injected;
let tabUpdates;
let zooms;
/** Tabs whose page has the kit loaded, and what each replies. */
let kitPages;

function area(values) {
  return {
    async get(keys) {
      const list = keys === null ? Object.keys(values()) : Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(
        list.filter((key) => key in values()).map((key) => [key, values()[key]]),
      );
    },
    async set(next) {
      Object.assign(values(), structuredClone(next));
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete values()[key];
    },
  };
}

globalThis.chrome = {
  runtime: { id: 'creators-test', getURL: (path) => `${EXTENSION}/${path}` },
  storage: { local: area(() => local), session: area(() => session) },
  tabs: {
    async sendMessage(tabId, message, options) {
      sent.push(options ? { tabId, message, options } : { tabId, message });
      if (message.type === 'capture-metrics') return { innerWidth: 1280, innerHeight: 720 };
      if (message.type === 'creators-camera') return { ok: true, sdp: `answer to ${message.sdp}` };
      if (message.op === 'camera-ticket') return { ok: message.ticket === TICKET };
      if (!kitPages.has(tabId)) throw new Error('Receiving end does not exist.');
      return message.op === 'apply' ? { ok: true, kit: true, tidied: 2 } : { ok: true, kit: true };
    },
    async update(tabId, change) {
      tabUpdates.push({ tabId, ...change });
      Object.assign(tabs.get(tabId), change.url ? { url: change.url } : {});
      return tabs.get(tabId);
    },
    async getZoom() {
      return 1.25;
    },
    async setZoom(tabId, zoom) {
      zooms.push({ tabId, zoom });
    },
    async setZoomSettings() {},
  },
  scripting: {
    async executeScript({ target, files }) {
      injected.push({ tabId: target.tabId, files });
      kitPages.add(target.tabId);
    },
  },
  windows: { get: async () => ({ state: 'normal' }) },
};

const { createSessionHandlers } = await import('../public/background-session.js');
const { createKitHandlers, normalizeKit, kitActive, KIT_SCRIPTS } =
  await import('../public/background-kit.js');

let clock;
let target;
let dockIsOpen;
let broadcasts;
let notices;

function setup() {
  local = {};
  session = {};
  tabs = new Map([
    [1, { id: 1, windowId: 9, url: 'https://example.com/', title: 'Home', incognito: false }],
    [
      2,
      { id: 2, windowId: 9, url: 'https://example.com/private', title: 'Private', incognito: true },
    ],
  ]);
  sent = [];
  injected = [];
  tabUpdates = [];
  zooms = [];
  kitPages = new Set();
  clock = 1_700_000_000_000;
  target = 1;
  dockIsOpen = true;
  broadcasts = 0;
  notices = [];
  return handlers();
}

/** New handlers over the storage that is there: what a restarted service worker has. */
function handlers() {
  const desk = createSessionHandlers({
    targetTab: async () => tabs.get(target) ?? null,
    dockOpen: async () => dockIsOpen,
    broadcast: () => (broadcasts += 1),
    now: () => clock,
  });
  const kit = createKitHandlers({
    targetTab: async () => tabs.get(target) ?? null,
    dockOpen: async () => dockIsOpen,
    session: desk,
    colorOf: () => '#ff8dc6',
    tellDock: (message) => notices.push(message),
    broadcast: () => (broadcasts += 1),
    now: () => clock,
  });
  return { desk, kit, act: (action, extra = {}) => desk.sessionAction({ action, ...extra }) };
}

const fromPage = (tabId) => ({
  id: 'creators-test',
  tab: tabs.get(tabId),
  url: tabs.get(tabId).url,
});
const fromCamera = (tabId) => ({
  id: 'creators-test',
  tab: tabs.get(tabId),
  frameId: 7,
  documentId: `doc-${tabId}`,
  url: `${EXTENSION}/camera.html#mirror`,
});

test('starting the clock notes the page in front, and pages are noted only while it runs', async () => {
  const { desk, act } = setup();
  await desk.noteTarget(tabs.get(1));
  assert.equal(
    (await act('session:read')).session.visits.length,
    0,
    'nothing is noted before the clock starts',
  );

  assert.deepEqual(await act('session:toggle'), { ok: true, running: true });
  clock += 30_000;
  tabs.get(1).url = 'https://example.com/pricing?utm_campaign=x';
  tabs.get(1).title = 'Pricing';
  await desk.noteTarget(tabs.get(1));
  const read = await act('session:read');
  assert.deepEqual(
    read.session.visits.map((visit) => [visit.at, visit.url, visit.title]),
    [
      [0, 'https://example.com/', 'Home'],
      [30_000, 'https://example.com/pricing', 'Pricing'],
    ],
  );
  const view = await desk.view();
  assert.deepEqual(
    { running: view.running, elapsed: view.elapsed, pages: view.pages },
    { running: true, elapsed: 30_000, pages: 2 },
  );

  await act('session:pause');
  tabs.get(1).url = 'https://example.com/after';
  await desk.noteTarget(tabs.get(1));
  assert.equal(
    (await act('session:read')).session.visits.length,
    2,
    'a paused clock notes nothing',
  );
});

test('a private window is never noted, and page notes can be switched off', async () => {
  const { desk, act } = setup();
  target = 2;
  await act('session:start');
  await desk.noteTarget(tabs.get(2));
  assert.equal((await act('session:read')).session.visits.length, 0);

  target = 1;
  await act('session:set', { logPages: false });
  await desk.noteTarget(tabs.get(1));
  assert.equal((await act('session:read')).session.visits.length, 0);
  assert.equal(local.creatorsSessionPrefsV1.logPages, false, 'the choice is remembered');
});

test('chapter marks are timed, renamed and removed', async () => {
  const { act } = setup();
  await act('session:start');
  clock += 12_000;
  const first = await act('session:mark', { kind: 'chapter', label: '' });
  assert.deepEqual(first, { ok: true, at: 12_000, label: 'Chapter 1', running: true });
  clock += 40_000;
  await act('session:mark', { kind: 'chapter', label: 'The trick' });
  let read = await act('session:read');
  assert.equal(read.exports.chapters.text, '0:00 Intro\n0:12 Chapter 1\n0:52 The trick');
  assert.deepEqual(read.exports.chapters.problems, []);

  const [one, two] = read.session.marks;
  await act('session:edit-mark', { id: one.id, label: 'Setup' });
  await act('session:edit-mark', { id: two.id, label: '   ' });
  await act('session:remove-mark', { id: two.id });
  read = await act('session:read');
  assert.deepEqual(
    read.session.marks.map((mark) => mark.label),
    ['Setup'],
  );
});

test('finishing saves the session to history and starts a fresh one', async () => {
  const { act } = setup();
  assert.deepEqual(
    await act('session:finish'),
    { ok: true, saved: false },
    'an empty session is not kept',
  );
  await act('session:set', { title: 'Two Sum' });
  await act('session:start');
  clock += 65_000;
  await act('session:mark', { kind: 'good' });
  assert.deepEqual(await act('session:finish'), { ok: true, saved: true });

  const read = await act('session:read');
  assert.equal(read.session.running, false);
  assert.equal(read.session.visits.length, 0);
  assert.deepEqual(
    read.history.map((item) => [item.title, item.duration, item.pages, item.good]),
    [['Two Sum', 65_000, 1, 1]],
  );
  const saved = await act('history:read', { id: read.history[0].id });
  assert.equal(saved.exports.links, 'Home: https://example.com/');
  assert.equal((await act('history:export')).sessions.length, 1);
  await act('history:remove', { id: read.history[0].id });
  assert.equal((await act('session:read')).history.length, 0);
});

test('the run sheet steps the recorded page through its pages', async () => {
  const { desk, act } = setup();
  assert.equal((await act('run:go', { to: 'next' })).ok, false);
  await act('run:add-current');
  assert.match((await act('run:add-current')).error, /already/);
  tabs.get(1).url = 'https://example.com/pricing';
  tabs.get(1).title = 'Pricing';
  await act('run:add-current');
  tabs.get(1).url = 'https://example.com/docs';
  tabs.get(1).title = 'Docs';
  await act('run:add-current');
  let read = await act('session:read');
  assert.deepEqual(
    read.run.items.map((item) => item.title),
    ['Home', 'Pricing', 'Docs'],
  );
  assert.equal(read.run.index, 2, 'the page in front is the place in the sheet');

  await act('run:cue', { id: read.run.items[0].id, cue: 'Say hello' });
  await act('run:move', { id: read.run.items[2].id, by: -1 });
  read = await act('session:read');
  assert.deepEqual(
    read.run.items.map((item) => item.title),
    ['Home', 'Docs', 'Pricing'],
  );

  assert.deepEqual(await act('run:go', { to: 'next' }), {
    ok: true,
    index: 2,
    title: 'Pricing',
    cue: '',
  });
  assert.match((await act('run:go', { to: 'next' })).error, /last page/);
  const back = await act('run:go', { to: 0 });
  assert.deepEqual(back, { ok: true, index: 0, title: 'Home', cue: 'Say hello' });
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, url: 'https://example.com/' });
  const view = await desk.view();
  assert.deepEqual(view.run, { total: 3, index: 0, title: 'Home', cue: 'Say hello', next: 'Docs' });
  assert.match((await act('run:go', { to: 'prev' })).error, /first page/);

  await act('run:clear');
  assert.equal((await desk.view()).run.total, 0);
});

test('kit state is rebuilt from known fields only', () => {
  const kit = normalizeKit({
    camera: { on: 1, shape: 'star', size: 'xl', corner: 'tl', at: { x: 4, y: -1 } },
    pointer: { size: 9, hideWhenStill: 'yes' },
    clickZoom: { on: true, scale: 5 },
    zoom: 3.3,
    muted: 'true',
    extra: 1,
  });
  assert.deepEqual(kit.camera, {
    on: false,
    shape: 'circle',
    size: 'm',
    corner: 'tl',
    mirror: true,
    at: { x: 1, y: 0 },
  });
  assert.deepEqual(kit.pointer, { size: 1, hideWhenStill: false });
  assert.deepEqual(kit.clickZoom, { on: true, scale: 1.35 });
  assert.equal(kit.zoom, 1);
  assert.equal(kit.muted, false);
  assert.equal('extra' in kit, false);
  assert.equal(kitActive(normalizeKit({})), false);
  assert.equal(kitActive(kit), true);
});

test('switching something on brings the kit into the page and applies it', async () => {
  const { kit } = setup();
  assert.deepEqual(await kit.kitAction({ action: 'kit:set', part: 'bogus', value: 1 }), {
    ok: false,
    error: 'Unknown kit setting.',
  });
  const result = await kit.kitAction({ action: 'kit:set', part: 'tidy', value: { on: true } });
  assert.deepEqual(result, { ok: true, tidied: 2 });
  assert.deepEqual(injected, [{ tabId: 1, files: KIT_SCRIPTS }]);
  const applied = sent.at(-1).message;
  assert.equal(applied.op, 'apply');
  assert.equal(applied.state.tidy.on, true);
  assert.equal(applied.state.accent, '#ff8dc6', 'cards and pop-ups take the ink color');

  await kit.kitAction({ action: 'kit:set', part: 'pointer', value: { size: 2 } });
  assert.equal(injected.length, 1, 'a page that has the kit is not injected twice');
  assert.equal(local.creatorsKitPrefsV1.pointer.size, 2, 'looks are remembered');
  assert.equal((await kit.view()).active, true);
});

test('the kit follows the recorded page, and a page that reloads gets it again', async () => {
  const { kit } = setup();
  await kit.kitAction({ action: 'kit:set', part: 'captions', value: { on: true } });
  kit.reloaded(1);
  kitPages.delete(1);
  await kit.onTargetReady();
  assert.equal(injected.length, 2);
  assert.equal(sent.at(-1).message.state.captions.on, true);

  // Another tab comes to the front: the first page gets everything back.
  tabs.set(3, {
    id: 3,
    windowId: 9,
    url: 'https://example.com/other',
    title: 'Other',
    incognito: false,
  });
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  target = 3;
  await kit.onTargetReady();
  assert.ok(
    sent.some(({ tabId, message }) => tabId === 1 && message.op === 'reset'),
    'the page left behind is cleared',
  );
  assert.ok(tabUpdates.some((update) => update.tabId === 1 && update.muted === false));
  assert.deepEqual(tabUpdates.at(-1), { tabId: 3, muted: true });
  assert.equal(sent.at(-1).tabId, 3);
  assert.equal(sent.at(-1).message.state.captions.on, true);

  dockIsOpen = false;
  const before = sent.length;
  await kit.onTargetReady();
  assert.equal(sent.length, before, 'nothing reaches the page once the dock is closed');
});

test('the dock’s camera picture only goes to the bubble on the recorded page', async () => {
  const { kit } = setup();
  const hello = { event: 'camera-hello', peer: 'frame-one-1234', ticket: TICKET };
  const offer = (peer = hello.peer) =>
    kit.kitAction({ action: 'kit:camera-offer', peer, sdp: 'v=0 offer' });
  assert.deepEqual(await kit.onEvent(hello, fromCamera(1)), { ok: false }, 'camera is off');
  assert.deepEqual(await offer(), { ok: false }, 'no frame asked');
  await kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: true } });
  assert.deepEqual(await kit.onEvent(hello, fromCamera(1)), { ok: true });
  assert.deepEqual(notices.at(-1), { type: 'camera', op: 'want', peer: hello.peer });
  const asked = notices.length;
  assert.deepEqual(await kit.onEvent(hello, fromCamera(2)), { ok: false }, 'another tab');
  assert.deepEqual(await kit.onEvent(hello, fromPage(1)), { ok: false }, 'not the camera frame');
  assert.deepEqual(
    await kit.onEvent({ ...hello, peer: '<bad>' }, fromCamera(1)),
    { ok: false },
    'a made-up id',
  );
  assert.deepEqual(
    await kit.onEvent({ ...hello, peer: 'frame-sneaked-99', ticket: 'a-guess' }, fromCamera(1)),
    { ok: false },
    'a camera frame the website put there itself',
  );
  assert.deepEqual(
    await kit.onEvent(hello, { ...fromCamera(1), id: 'someone-else' }),
    { ok: false },
    'another extension',
  );
  dockIsOpen = false;
  assert.deepEqual(await kit.onEvent(hello, fromCamera(1)), { ok: false }, 'dock closed');
  dockIsOpen = true;
  assert.equal(notices.length, asked, 'the dock is asked only for the recorded page');

  // The offer goes to that one frame, and its answer comes back to the dock.
  assert.deepEqual(await offer(), { ok: true, sdp: 'answer to v=0 offer' });
  assert.deepEqual(sent.at(-1), {
    tabId: 1,
    message: { type: 'creators-camera', op: 'offer', peer: hello.peer, sdp: 'v=0 offer' },
    options: { documentId: 'doc-1' },
  });
  assert.deepEqual(await offer('frame-two-5678'), { ok: false }, 'a frame that never asked');
  assert.deepEqual(
    await kit.kitAction({ action: 'kit:camera-offer', peer: hello.peer, sdp: 'x'.repeat(20_001) }),
    { ok: false },
  );
  target = 2;
  assert.deepEqual(await offer(), { ok: false }, 'the recorded tab changed');
  target = 1;

  await kit.onEvent({ event: 'camera-moved', at: { x: 0.25, y: 0.5 } }, fromPage(1));
  await kit.sync();
  assert.deepEqual(sent.at(-1).message.state.camera.at, { x: 0.25, y: 0.5 });
  await kit.kitAction({ action: 'kit:set', part: 'camera', value: { corner: 'tl' } });
  assert.equal(sent.at(-1).message.state.camera.at, null, 'picking a corner puts the bubble back');

  // The dock could not open the camera: the bubble leaves the page and the dock says why.
  assert.deepEqual(await kit.kitAction({ action: 'kit:camera-fault', fault: 'blocked' }), {
    ok: true,
  });
  const after = await kit.view();
  assert.equal(after.camera.on, false);
  assert.equal(after.cameraFault, 'blocked');
  assert.match(notices.at(-1).error, /blocked the camera/);
  assert.equal(sent.at(-1).message.state.camera.on, false);
  assert.deepEqual(await offer(), { ok: false });
  await kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: true } });
  assert.equal((await kit.view()).cameraFault, '', 'showing it again clears the fault');
});

test('steps come only from the recorded page, and only while steps are on', async () => {
  const { desk, kit } = setup();
  const step = { event: 'step', text: 'Click “Create project”' };
  assert.deepEqual(await kit.onEvent(step, fromPage(1)), { ok: false });
  await kit.kitAction({ action: 'kit:set', part: 'steps', value: { on: true } });
  assert.deepEqual(await kit.onEvent(step, fromPage(2)), { ok: false });
  assert.deepEqual(await kit.onEvent({ event: 'step', text: 7 }, fromPage(1)), { ok: false });
  assert.deepEqual(await kit.onEvent(step, fromPage(1)), { ok: true });
  assert.deepEqual(
    (await desk.live()).steps.map((item) => item.text),
    ['Click “Create project”'],
  );
});

test('cards use the episode title and the last chapter; captions need captions on', async () => {
  const { desk, kit } = setup();
  assert.match(
    (await kit.kitAction({ action: 'kit:card', which: 'title' })).error,
    /Write a title/,
  );
  assert.match(
    (await kit.kitAction({ action: 'kit:card', which: 'chapter' })).error,
    /Mark a chapter/,
  );
  await desk.sessionAction({ action: 'session:set', title: 'Two Sum' });
  await desk.sessionAction({ action: 'session:mark', kind: 'chapter', label: 'The trick' });
  await kit.kitAction({ action: 'kit:card', which: 'title' });
  assert.deepEqual(
    (({ op, title, seconds, tone }) => ({ op, title, seconds, tone }))(sent.at(-1).message),
    { op: 'card', title: 'Two Sum', seconds: 4, tone: 'dark' },
  );
  await kit.kitAction({ action: 'kit:card', which: 'chapter' });
  assert.equal(sent.at(-1).message.kicker, 'Chapter 1');
  assert.equal(sent.at(-1).message.title, 'The trick');
  await kit.kitAction({ action: 'kit:card', which: 'end' });
  assert.equal(sent.at(-1).message.title, 'Thanks for watching');
  assert.equal(sent.at(-1).message.seconds, 0, 'the end card stays until it is hidden');

  assert.deepEqual(await kit.kitAction({ action: 'kit:caption', text: 'hello' }), { ok: false });
  await kit.kitAction({ action: 'kit:set', part: 'captions', value: { on: true } });
  await kit.kitAction({ action: 'kit:caption', text: ' hello   there ', interim: 'and' });
  assert.deepEqual((({ op, text, interim }) => ({ op, text, interim }))(sent.at(-1).message), {
    op: 'caption',
    text: 'hello there',
    interim: 'and',
  });

  await kit.kitAction({
    action: 'kit:prefs',
    pop: 'Free cheat sheet below',
    typewriter: { text: 'npm i', speed: 'fast' },
  });
  await kit.kitAction({ action: 'kit:pop', kind: 'custom' });
  assert.equal(sent.at(-1).message.text, 'Free cheat sheet below');
  await kit.kitAction({ action: 'kit:type' });
  assert.deepEqual((({ op, text, speed }) => ({ op, text, speed }))(sent.at(-1).message), {
    op: 'type',
    text: 'npm i',
    speed: 'fast',
  });
  assert.equal((await kit.view()).typing, true);
  await kit.onEvent({ event: 'typed', finished: true }, fromPage(1));
  assert.equal((await kit.view()).typing, false);
});

test('text size and sound are put back when the dock closes or everything is cleared', async () => {
  const { kit } = setup();
  await kit.kitAction({ action: 'kit:set', part: 'zoom', value: 1.5 });
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 1.5 });
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: true });
  const check = await kit.kitAction({ action: 'kit:check' });
  assert.deepEqual(
    { linked: check.linked, zoom: check.zoom, viewport: check.viewport },
    { linked: true, zoom: 1.25, viewport: { width: 1280, height: 720 } },
  );

  await kit.kitAction({ action: 'kit:reset' });
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 0 }, 'zoom 0 is Chrome’s default for the site');
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: false });
  assert.equal(sent.at(-1).message.op, 'reset');
  assert.equal((await kit.view()).active, false);

  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  await kit.release();
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: false });
  assert.equal('creatorsKit' in session, false);
});

test('the progress bar follows the take clock and its chapters', async () => {
  const { desk, kit } = setup();
  await desk.sessionAction({ action: 'session:set', planned: 300 });
  await desk.sessionAction({ action: 'session:start' });
  clock += 20_000;
  await desk.sessionAction({ action: 'session:mark', kind: 'chapter', label: 'One' });
  await kit.kitAction({ action: 'kit:set', part: 'progress', value: { on: true } });
  const { progress } = sent.at(-1).message.state;
  assert.deepEqual(
    {
      on: progress.on,
      planned: progress.planned,
      running: progress.running,
      elapsed: progress.elapsed,
      ticks: progress.ticks,
    },
    { on: true, planned: 300, running: true, elapsed: 20_000, ticks: [20_000] },
  );
  const before = sent.length;
  await kit.onSessionChange();
  assert.equal(sent.length, before + 1, 'a clock change re-applies the bar');
});

test('nothing is noted once the dock is closed, and closing it stops the clock', async () => {
  const { desk, act } = setup();
  await act('session:start');
  clock += 30_000;
  dockIsOpen = false;
  tabs.get(1).url = 'https://example.com/after-the-take';
  await desk.noteTarget(tabs.get(1));
  assert.deepEqual(
    (await desk.live()).visits.map((visit) => visit.url),
    ['https://example.com/'],
    'only the page noted while the dock was open',
  );
  await desk.onDockClosed();
  clock += 60_000;
  const view = await desk.view();
  assert.equal(view.running, false);
  assert.equal(view.elapsed, 30_000);
});

test('a private window gives no steps and no run-sheet page', async () => {
  const { desk, kit, act } = setup();
  await kit.kitAction({ action: 'kit:set', part: 'steps', value: { on: true } });
  target = 2;
  await kit.sync();
  assert.equal(sent.at(-1).message.state.steps.on, false, 'the page is told not to note steps');
  assert.deepEqual(
    await kit.onEvent({ event: 'step', text: 'Open “Savings account”' }, fromPage(2)),
    { ok: false },
  );
  assert.equal((await desk.live()).steps.length, 0);
  assert.match((await act('run:add-current')).error, /private/);
  assert.equal((await act('session:read')).run.items.length, 0);
});

test('text size and sound change one at a time, and only what the kit changed is put back', async () => {
  const { kit } = setup();
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  assert.deepEqual(zooms, [], 'muting leaves the text size alone');
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: false });
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: false });
  const updates = tabUpdates.length;
  await kit.kitAction({ action: 'kit:set', part: 'zoom', value: 1.25 });
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 1.25 });
  assert.equal(tabUpdates.length, updates, 'a text size leaves the sound alone');
  await kit.release();
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 0 });
  assert.equal(tabUpdates.length, updates);

  // A tab the creator muted themselves is theirs to un-mute.
  tabs.get(1).mutedInfo = { muted: true };
  const { kit: again } = handlers();
  await again.kitAction({ action: 'kit:set', part: 'muted', value: true });
  await again.release();
  assert.equal(tabUpdates.length, updates);
});

test('Set 100% reaches a page the creator zoomed themselves, and closing the dock gives it back', async () => {
  const { kit } = setup();
  assert.deepEqual(await kit.kitAction({ action: 'kit:set', part: 'zoom', value: 1 }), {
    ok: true,
    tidied: 0,
  });
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 1 });
  await kit.release();
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 0 });
});

test('a restarted service worker still takes the kit off the page and gives the tab back', async () => {
  const first = setup();
  await first.kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: true } });
  // Chrome restarted the worker: what it held in memory is gone, session storage is not.
  let { kit } = handlers();
  await kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: false } });
  assert.equal(sent.at(-1).message.op, 'apply');
  assert.equal(sent.at(-1).message.state.camera.on, false, 'the bubble leaves the page');

  await kit.kitAction({ action: 'kit:set', part: 'zoom', value: 1.5 });
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  ({ kit } = handlers());
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: false });
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: false }, 'un-muting reaches the tab');
  await kit.kitAction({ action: 'kit:set', part: 'muted', value: true });
  ({ kit } = handlers());
  await kit.release();
  assert.deepEqual(zooms.at(-1), { tabId: 1, zoom: 0 });
  assert.deepEqual(tabUpdates.at(-1), { tabId: 1, muted: false });
  assert.ok(sent.some(({ tabId, message }) => tabId === 1 && message.op === 'reset'));
});

test('the run sheet keeps its place when a row above it goes', async () => {
  const { desk, act } = setup();
  for (const [path, title] of [
    ['', 'Home'],
    ['b', 'B'],
    ['c', 'C'],
  ]) {
    Object.assign(tabs.get(1), { url: `https://example.com/${path}`, title });
    await act('run:add-current');
  }
  await act('run:go', { to: 1 });
  // B sent the browser on to an address that is not in the sheet.
  tabs.get(1).url = 'https://example.com/elsewhere';
  const [home] = (await act('session:read')).run.items;
  await act('run:remove', { id: home.id });
  assert.equal((await desk.view()).run.title, 'B');
  assert.deepEqual(await act('run:go', { to: 'next' }), {
    ok: true,
    index: 1,
    title: 'C',
    cue: '',
  });
});

test('a slow first read cannot put back an older session over a newer one', async () => {
  const { act } = setup();
  const realGet = chrome.storage.session.get;
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let reads = 0;
  // The first read of the session has its answer, then is held back until a change is written.
  chrome.storage.session.get = async (keys) => {
    const value = await realGet(keys);
    if (keys === 'creatorsSession' && (reads += 1) === 1) await held;
    return value;
  };
  try {
    const slow = act('session:read');
    await act('session:mark', { kind: 'chapter', label: 'One' });
    release();
    await slow;
    await act('session:mark', { kind: 'chapter', label: 'Two' });
    assert.deepEqual(
      (await act('session:read')).session.marks.map((mark) => mark.label),
      ['One', 'Two'],
    );
  } finally {
    chrome.storage.session.get = realGet;
  }
});

test('changes sent at the same moment are all kept', async () => {
  const { act, kit } = setup();
  const [first, second] = await Promise.all([act('run:add-current'), act('run:add-current')]);
  assert.equal(first.ok, true);
  assert.equal(second.error, 'That page is already in the run sheet.');
  assert.equal((await act('session:read')).run.items.length, 1);

  await Promise.all([
    act('session:set', { intro: 'Hello' }),
    act('session:set', { outro: 'Goodbye' }),
  ]);
  const { prefs } = await act('session:read');
  assert.deepEqual([prefs.intro, prefs.outro], ['Hello', 'Goodbye']);

  await Promise.all([
    kit.kitAction({ action: 'kit:prefs', pop: 'Free sheet' }),
    kit.kitAction({ action: 'kit:prefs', card: { title: 'Two Sum' } }),
  ]);
  const saved = (await kit.kitAction({ action: 'kit:read' })).prefs;
  assert.deepEqual([saved.pop, saved.card.title], ['Free sheet', 'Two Sum']);
});

test('deleting one saved session while another finishes loses neither change', async () => {
  const { act } = setup();
  await act('session:start');
  clock += 60_000;
  await act('session:finish');
  const [old] = (await act('session:read')).history;
  await act('session:start');
  clock += 60_000;
  await Promise.all([act('session:finish'), act('history:remove', { id: old.id })]);
  const { history } = await act('session:read');
  assert.equal(history.length, 1);
  assert.notEqual(history[0].id, old.id);
});

test('a run sheet Chrome could not store is not shown as saved', async () => {
  const { act } = setup();
  const { set } = chrome.storage.local;
  chrome.storage.local.set = async () => {
    throw new Error('QUOTA_BYTES quota exceeded');
  };
  try {
    await assert.rejects(act('run:add-current'));
  } finally {
    chrome.storage.local.set = set;
  }
  assert.equal((await act('session:read')).run.items.length, 0);
});

test('a camera fault is told apart: in use, unplugged, blocked', async () => {
  const { kit } = setup();
  for (const [fault, words] of [
    ['busy', /other app/],
    ['lost', /camera stopped/],
    ['missing', /No camera/],
    ['toString', /blocked/],
  ]) {
    await kit.kitAction({ action: 'kit:camera-fault', fault });
    assert.match(notices.at(-1).error, words);
  }
});

test('a queued camera-moved event keeps concurrent camera updates and never turns a stopped camera back on', async () => {
  const { kit } = setup();
  await kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: true, shape: 'circle' } });

  const origSet = chrome.storage.session.set;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  try {
    // Queue a shape change and camera-moved concurrently.
    const moved = kit.onEvent({ event: 'camera-moved', at: { x: 0.4, y: 0.6 } }, fromPage(1));
    await kit.kitAction({ action: 'kit:set', part: 'camera', value: { shape: 'tall' } });
    await moved;
    let current = await kit.view();
    assert.equal(current.camera.shape, 'tall');
    assert.deepEqual(current.camera.at, { x: 0.4, y: 0.6 });

    // Even if camera-moved starts while camera.on is true and camera turns off before its write,
    // it must not resurrect camera.on.
    let paused = false;
    chrome.storage.session.set = async (next) => {
      if (!paused && next.creatorsKit?.camera?.shape === 'rounded') {
        paused = true;
        await origSet(next);
        await gate;
        return;
      }
      return origSet(next);
    };
    // Queue a shape change while camera.on is true and let camera-moved capture the old cached state.
    const shapeUpdate = kit.kitAction({ action: 'kit:set', part: 'camera', value: { shape: 'rounded' } });
    const offUpdate = kit.kitAction({ action: 'kit:set', part: 'camera', value: { on: false } });
    const staleMove = kit.onEvent({ event: 'camera-moved', at: { x: 0.1, y: 0.2 } }, fromPage(1));
    release();
    const [, , moveResult] = await Promise.all([shapeUpdate, offUpdate, staleMove]);
    current = await kit.view();
    assert.deepEqual(moveResult, { ok: false });
    assert.equal(current.camera.on, false);
    assert.equal(current.camera.shape, 'rounded');
  } finally {
    chrome.storage.session.set = origSet;
  }
});
