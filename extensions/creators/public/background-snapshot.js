import { recordingUrl } from './capture-hosts.js';

export const DOCK_PAGE = 'dock.html';
export const PROMPTER_PAGE = 'prompter.html';
export const OPTIONS_PAGE = 'options.html';
export const BRIDGE_SCRIPTS = ['capture-origins.js', 'content.js'];
export const DOCK_PORT = 'capture-dock';
export const DOCK_EDGES = ['bottom-center', 'top-center', 'left', 'right'];
/** Close to the dock's real size, so it barely moves when it measures itself. */
export const dockStart = (position) =>
  position === 'left' || position === 'right'
    ? { width: 86, height: 340 }
    : { width: 350, height: 96 };
export const FALLBACK_AREA = { left: 0, top: 0, width: 1440, height: 900 };
export const PROMPTER_KEYS = new Set([
  ' ',
  'ArrowDown',
  'ArrowUp',
  '=',
  '-',
  '+',
  '_',
  '[',
  ']',
  'b',
  'r',
  'g',
  'm',
  'f',
  'v',
  'n',
  'text-only',
]);

export const pageUrl = (page) => chrome.runtime.getURL(page);
export const settle = (ms = 180) => new Promise((resolve) => setTimeout(resolve, ms));
export const validId = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;

export function fromPage(sender, page) {
  const url = pageUrl(page);
  return sender?.url === url || Boolean(sender?.url?.startsWith(`${url}?`));
}

export function fromRecordingPage(sender) {
  return typeof sender?.tab?.id === 'number' && Boolean(recordingUrl(sender.url));
}

export function describe(tab) {
  const url = recordingUrl(tab.url);
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    title: tab.title || url.hostname,
    host: url.host,
    path: `${url.pathname}${url.search}`.slice(0, 160),
  };
}

export function validRect(rect) {
  return (
    Boolean(rect) &&
    ['left', 'top', 'width', 'height'].every((key) => Number.isFinite(rect[key])) &&
    rect.width >= 40 &&
    rect.height >= 40 &&
    rect.width <= 10000 &&
    rect.height <= 10000
  );
}

export function savedBounds(value) {
  return validRect(value) && value.width >= 320 && value.height >= 140 ? value : null;
}

export function respond(promise, sendResponse, fallback = { ok: false }) {
  promise.then(sendResponse).catch(() => sendResponse(fallback));
  return true;
}

const SNAPSHOT_FLAGS = [
  'open',
  'spotlight',
  'spotlightPulse',
  'countInActive',
  'canUndo',
  'canRedo',
  'readingGuide',
  'crosshair',
  'clickRipple',
  'cursorHalo',
  'keystrokeHud',
  'cometTrail',
  'lowerThird',
  'watermark',
  'complexityBadge',
  'letterbox',
  'agendaCard',
  'designMode',
  'freezeAnimations',
  'scrollLock',
  'autoScroll',
  'timerVisible',
  'timerRunning',
];
const SNAPSHOT_WORDS = [
  'tool',
  'strokeStyle',
  'activeStamp',
  'spotlightShape',
  'boardMode',
  'gridMode',
  'safeFrame',
  'pageFilter',
  'dockPosition',
  'arrowStyle',
  'blurStyle',
  'highlightBlend',
  'calloutSize',
  'calloutTheme',
  'letterboxRatio',
];
const SNAPSHOT_COUNTS = [
  'marks',
  'strokeWidth',
  'autoRedactedCount',
  'zappedCount',
  'timerSeconds',
  'vanishDuration',
  'loupeFactor',
  'loupeRadius',
];

/** Page state is untrusted: keep only known fields with the right shapes before the dock sees it. */
export function snapshotFrom(value) {
  if (!value || typeof value !== 'object' || typeof value.tool !== 'string') return null;
  const snapshot = {};
  for (const key of SNAPSHOT_FLAGS) if (typeof value[key] === 'boolean') snapshot[key] = value[key];
  for (const key of SNAPSHOT_WORDS)
    if (typeof value[key] === 'string' && value[key].length <= 32) snapshot[key] = value[key];
  for (const key of SNAPSHOT_COUNTS)
    if (Number.isFinite(value[key]) && value[key] >= 0) snapshot[key] = value[key];
  for (const key of ['lowerThirdTitle', 'lowerThirdSubtitle', 'watermarkText'])
    if (typeof value[key] === 'string' && value[key].length <= 100) snapshot[key] = value[key];
  if (typeof value.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color))
    snapshot.color = value.color;
  if (value.zoomScale === null || Number.isFinite(value.zoomScale))
    snapshot.zoomScale = value.zoomScale;
  if (Array.isArray(value.savedSlots))
    snapshot.savedSlots = value.savedSlots.filter((slot) => [0, 1, 2, 3, 4].includes(slot));
  return snapshot;
}
