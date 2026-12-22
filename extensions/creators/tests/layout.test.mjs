import assert from 'node:assert/strict';
import test from 'node:test';
import { recordingUrl, studioUrl } from '../public/capture-hosts.js';
import { validCommand } from '../public/commands.js';
import {
  displayForBounds,
  fitSixteenNine,
  makeRoomAbove,
  makeRoomForDock,
  planDockPosition,
  planLayout,
  visibleShare,
} from '../public/layout.js';

const MACBOOK = { left: 0, top: 38, width: 1512, height: 944 };
const overlaps = (a, b) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

test('fitSixteenNine keeps whole pixels on both sides', () => {
  assert.deepEqual(fitSixteenNine(1512, 600), { width: 1056, height: 594 });
  assert.deepEqual(fitSixteenNine(1280, 720), { width: 1280, height: 720 });
  assert.deepEqual(fitSixteenNine(100, 10), { width: 16, height: 9 });
});

test('planLayout tiles prompter, page and dock with no overlap on a laptop screen', () => {
  const plan = planLayout({
    workArea: MACBOOK,
    frame: { x: 0, y: 28 },
    dock: { width: 900, height: 92 },
    prompter: { width: 700, height: 220 },
  });
  assert.equal(plan.viewport.width * 9, plan.viewport.height * 16);
  assert.ok(plan.viewport.height >= 540, `viewport ${plan.viewport.width}×${plan.viewport.height}`);
  assert.equal(plan.prompter.top, MACBOOK.top);
  assert.equal(plan.dock.top + plan.dock.height, MACBOOK.top + MACBOOK.height - 8);
  assert.ok(!overlaps(plan.target, plan.prompter));
  assert.ok(!overlaps(plan.target, plan.dock));
  assert.equal(plan.target.width, plan.viewport.width);
  assert.equal(plan.target.height, plan.viewport.height + 28);
  assert.equal(plan.fitted, true);
});

test('planLayout keeps prompter, page and dock apart on every dock edge', () => {
  for (const [position, dock] of [
    ['bottom-center', { width: 580, height: 62 }],
    ['top-center', { width: 580, height: 62 }],
    ['left', { width: 90, height: 340 }],
    ['right', { width: 90, height: 340 }],
  ]) {
    const plan = planLayout({
      workArea: MACBOOK,
      frame: { x: 0, y: 28 },
      dock,
      prompter: { width: 700, height: 220 },
      position,
    });
    assert.ok(!overlaps(plan.target, plan.prompter), `${position}: page and prompter`);
    assert.ok(!overlaps(plan.target, plan.dock), `${position}: page and dock`);
    assert.ok(!overlaps(plan.prompter, plan.dock), `${position}: prompter and dock`);
    assert.equal(plan.viewport.width * 9, plan.viewport.height * 16);
    for (const rect of [plan.target, plan.prompter, plan.dock]) {
      assert.ok(rect.left >= MACBOOK.left && rect.top >= MACBOOK.top, position);
      assert.ok(rect.left + rect.width <= MACBOOK.left + MACBOOK.width, position);
      assert.ok(rect.top + rect.height <= MACBOOK.top + MACBOOK.height, position);
    }
  }
});

test('a preset that does not fit falls back to the largest 16:9 that does', () => {
  const plan = planLayout({
    workArea: MACBOOK,
    frame: { x: 0, y: 80 },
    dock: { width: 900, height: 92 },
    size: '1080p',
  });
  assert.equal(plan.fitted, false);
  assert.ok(plan.viewport.width < 1920);
  const fits = planLayout({
    workArea: { left: 0, top: 25, width: 2560, height: 1415 },
    frame: { x: 0, y: 28 },
    dock: { width: 900, height: 92 },
    size: '1080p',
  });
  assert.deepEqual(fits.viewport, { width: 1920, height: 1080 });
  assert.equal(fits.fitted, true);
});

test('makeRoomAbove only shortens a window that actually covers the dock', () => {
  const dock = { left: 300, top: 890, width: 900, height: 92 };
  assert.deepEqual(makeRoomAbove({ left: 0, top: 38, width: 1512, height: 944 }, dock), {
    height: 846,
  });
  assert.equal(makeRoomAbove({ left: 0, top: 38, width: 1512, height: 800 }, dock), null);
  assert.equal(makeRoomAbove({ left: 1300, top: 38, width: 200, height: 944 }, dock), null);
  assert.equal(
    makeRoomAbove({ left: 0, top: 700, width: 1512, height: 282 }, dock),
    null,
    'too short to shrink',
  );
});

test('displayForBounds picks the display under the window centre', () => {
  const displays = [
    { isPrimary: true, bounds: { left: 0, top: 0, width: 1512, height: 982 } },
    { isPrimary: false, bounds: { left: 1512, top: 0, width: 2560, height: 1440 } },
  ];
  assert.equal(
    displayForBounds(displays, { left: 2000, top: 100, width: 800, height: 600 }),
    displays[1],
  );
  assert.equal(displayForBounds(displays, null), displays[0]);
  assert.equal(displayForBounds([], null), null);
});

test('regular web pages are recording targets but privileged pages are excluded', () => {
  for (const url of [
    'https://linearbits.com/learn',
    'https://example.com/docs',
    'http://example.org/',
    'https://www.linearbits.com/',
    'https://learn-dev.linearbits.com/learn/arrays',
    'http://localhost:4321/learn',
    'http://127.0.0.1:5173/',
  ])
    assert.ok(recordingUrl(url), url);
  for (const url of [
    'https://user:pw@linearbits.com/',
    'chrome://extensions',
    'https://chromewebstore.google.com/detail/test',
    'https://chrome.google.com/webstore/detail/test',
    'javascript:alert(1)',
    'data:text/html,hello',
    'file:///Users/me/index.html',
    'not a url',
  ])
    assert.equal(recordingUrl(url), null, url);
});

test('the script studio is optional and must be on LinearBits or the local Video Studio', () => {
  assert.equal(studioUrl(undefined), null, 'no default studio');
  assert.equal(studioUrl(''), null);
  assert.equal(
    studioUrl('http://localhost:4321/learn/youtube-studio'),
    'http://localhost:4321/interview?boardMode=video-creatives',
  );
  assert.equal(studioUrl('http://localhost:4410/creatives'), 'http://localhost:4410/creatives');
  assert.equal(studioUrl('https://example.com/interview?boardMode=video-creatives'), null);
  assert.equal(studioUrl('https://linearbits.com/interview'), null);
});

test('command validation accepts the dock vocabulary and nothing else', () => {
  for (const command of [
    { type: 'select', tool: 'spotlight' },
    { type: 'color', color: '#34d399' },
    { type: 'custom-color', color: '#123456' },
    { type: 'vanish-duration', duration: 15 },
    { type: 'arrow-style', style: 'curved' },
    { type: 'arrow-style', style: 'double' },
    { type: 'loupe-config', factor: 3, radius: 100 },
    { type: 'blur-style', style: 'pixelate' },
    { type: 'highlight-blend', mode: 'screen' },
    { type: 'callout-style', size: 'display', theme: 'accent' },
    { type: 'toggle-spotlight-pulse' },
    { type: 'trigger-count-in', seconds: 5 },
    { type: 'letterbox-ratio', ratio: '2.39:1' },
    { type: 'set-lower-third', title: 'Presenter', subtitle: 'Role' },
    { type: 'set-watermark', text: 'CONFIDENTIAL' },
    { type: 'request-snapshot' },
    { type: 'load-scene', slot: 4 },
    { type: 'save-scene', slot: 3 },
    { type: 'stroke-width', width: 10 },
    { type: 'board-mode', board: 'whiteboard' },
    { type: 'timer-action', action: 'preset', seconds: 0 },
    { type: 'spotlight-darkness', darkness: 70 },
    { type: 'text-prompt', text: 'Key invariant' },
    { type: 'reset-all' },
    { type: 'focus-rect', mode: 'zoom', rect: { x: 10, y: 20, width: 300, height: 120 } },
    { type: 'zap-point', x: 40, y: 50 },
  ])
    assert.ok(validCommand(command), JSON.stringify(command));
  for (const command of [
    null,
    { type: 'select', tool: 'eval' },
    { type: 'color', color: '#123456' },
    { type: 'custom-color', color: 'rgb(0,0,0)' },
    { type: 'vanish-duration', duration: 120 },
    { type: 'arrow-style', style: 'wavy' },
    { type: 'loupe-config', factor: 99 },
    { type: 'blur-style', style: 'mosaic' },
    { type: 'highlight-blend', mode: 'difference' },
    { type: 'trigger-count-in', seconds: 0 },
    { type: 'letterbox-ratio', ratio: '4:3' },
    { type: 'load-scene', slot: 7 },
    { type: 'stroke-width', width: 99 },
    { type: 'timer-action', action: 'preset', seconds: -1 },
    { type: 'spotlight-darkness', darkness: 5 },
    { type: 'text-prompt', text: 'x'.repeat(201) },
    { type: 'navigate', url: 'https://evil.io' },
    { type: 'focus-rect', mode: 'delete', rect: { x: 0, y: 0, width: 10, height: 10 } },
    { type: 'focus-rect', mode: 'zoom', rect: { x: 0, y: 0, width: 0, height: 10 } },
    { type: 'focus-rect', mode: 'zoom', rect: { x: 'a', y: 0, width: 10, height: 10 } },
    { type: 'zap-point', x: Infinity, y: 0 },
  ])
    assert.ok(!validCommand(command), JSON.stringify(command));
});

test('planDockPosition floats the dock just off each display edge', () => {
  const area = { left: 100, top: 50, width: 1400, height: 900 };
  const dock = { width: 800, height: 80 };

  const bottom = planDockPosition(area, dock, 'bottom-center');
  assert.equal(bottom.top, area.top + area.height - dock.height - 8);
  assert.equal(bottom.left, area.left + (area.width - dock.width) / 2);

  const top = planDockPosition(area, dock, 'top-center');
  assert.equal(top.top, area.top + 8);
  assert.equal(top.left, area.left + (area.width - dock.width) / 2);

  const left = planDockPosition(area, dock, 'left');
  assert.equal(left.left, area.left + 8);

  const right = planDockPosition(area, dock, 'right');
  assert.equal(right.left, area.left + area.width - dock.width - 8);

  assert.deepEqual(planDockPosition(area, { width: 2000, height: 80 }, 'left').left, area.left);
});

test('makeRoomForDock shifts or resizes windows across all 4 edges', () => {
  const win = { left: 100, top: 50, width: 1200, height: 800 };
  const dockBottom = { left: 300, top: 780, width: 800, height: 80 };
  const dockTop = { left: 300, top: 40, width: 800, height: 80 };
  const dockLeft = { left: 90, top: 200, width: 120, height: 500 };
  const dockRight = { left: 1250, top: 200, width: 100, height: 500 };

  // Bottom dock shrinks window height so it stays above
  const roomBottom = makeRoomForDock(win, dockBottom, 'bottom-center');
  assert.ok(roomBottom);
  assert.ok(win.top + roomBottom.height <= dockBottom.top);

  // Top dock pushes window down so top is below dock
  const roomTop = makeRoomForDock(win, dockTop, 'top-center');
  assert.ok(roomTop);
  assert.ok(roomTop.top >= dockTop.top + dockTop.height);

  // Left dock pushes window right
  const roomLeft = makeRoomForDock(win, dockLeft, 'left');
  assert.ok(roomLeft);
  assert.ok(roomLeft.left >= dockLeft.left + dockLeft.width);

  // Right dock narrows window width
  const roomRight = makeRoomForDock(win, dockRight, 'right');
  assert.ok(roomRight);
  assert.ok(win.left + roomRight.width <= dockRight.left);
});

test('an oversized prompter is capped so the page keeps its room, and nothing leaves the screen', () => {
  const area = { left: 0, top: 0, width: 800, height: 600 };
  const plan = planLayout({
    workArea: area,
    frame: { x: 0, y: 0 },
    dock: { width: 827, height: 96 },
    prompter: { width: 1512, height: 982 },
  });
  assert.ok(plan.prompter.height <= 600 * 0.32);
  assert.ok(plan.prompter.width <= 800);
  assert.ok(plan.target.top >= area.top);
  assert.ok(plan.target.top + plan.target.height <= area.top + area.height);
});

test('visibleShare measures how much of a window is on any connected screen', () => {
  const areas = [{ left: 0, top: 25, width: 1512, height: 944 }];
  assert.equal(visibleShare({ left: 100, top: 100, width: 400, height: 200 }, areas), 1);
  assert.equal(visibleShare({ left: 1312, top: 100, width: 400, height: 200 }, areas), 0.5);
  assert.equal(visibleShare({ left: 3000, top: 100, width: 400, height: 200 }, areas), 0);
});
