// Recording layout: prompter strip under the camera, the recorded page in the middle at an
// exact 16:9 viewport, and the control dock on one edge. Nothing overlaps, so clicking
// the page never buries the controls, and an OBS Window Capture of the page sees none of them.
// All values are Chrome window coordinates (DIPs).

export const RECORDING_SIZES = Object.freeze({
  fit: null,
  '720p': Object.freeze({ width: 1280, height: 720 }),
  '1080p': Object.freeze({ width: 1920, height: 1080 }),
});
const GAP = 6;
/** The dock floats this far off the screen edge. */
const DOCK_INSET = 8;
const MIN_VIEWPORT = Object.freeze({ width: 640, height: 360 });
const MAX_PROMPTER_SHARE = 0.32;

export function prompterDefaultSize(workArea) {
  return {
    width: Math.round(Math.min(880, Math.max(520, workArea.width * 0.46))),
    height: 260,
  };
}

function contains(rect, x, y) {
  return (
    x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height
  );
}

/** The display holding most of `bounds`, by its centre; the primary display otherwise. */
export function displayForBounds(displays, bounds) {
  if (!Array.isArray(displays) || displays.length === 0) return null;
  if (bounds) {
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const hit = displays.find((display) => display.bounds && contains(display.bounds, x, y));
    if (hit) return hit;
  }
  return displays.find((display) => display.isPrimary) ?? displays[0];
}

/** Largest 16:9 viewport inside `width`×`height`, on a 16-pixel grid so both sides stay whole. */
export function fitSixteenNine(width, height) {
  const units = Math.floor(Math.min(width / 16, height / 9));
  return { width: Math.max(0, units * 16), height: Math.max(0, units * 9) };
}

function centered(area, width) {
  return area.left + Math.round((area.width - width) / 2);
}

/** Centered on the screen (under the camera) unless that would leave `free`. */
function centeredIn(area, free, width) {
  return Math.max(free.left, Math.min(centered(area, width), free.left + free.width - width));
}

/** What the dock leaves of `area` on its own edge. */
function areaBesideDock(area, dock, position) {
  const right = area.left + area.width;
  const bottom = area.top + area.height;
  switch (position) {
    case 'top-center': {
      const top = dock.top + dock.height + GAP;
      return { ...area, top, height: bottom - top };
    }
    case 'left': {
      const left = dock.left + dock.width + GAP;
      return { ...area, left, width: right - left };
    }
    case 'right':
      return { ...area, width: dock.left - GAP - area.left };
    default:
      return { ...area, height: dock.top - GAP - area.top };
  }
}

/**
 * @param {{
 *   workArea: {left: number, top: number, width: number, height: number},
 *   frame: {x: number, y: number},
 *   dock: {width: number, height: number},
 *   prompter?: {width: number, height: number} | null,
 *   size?: keyof typeof RECORDING_SIZES,
 *   position?: string,
 * }} input
 */
export function planLayout({
  workArea,
  frame,
  dock,
  prompter = null,
  size = 'fit',
  position = 'bottom-center',
}) {
  const area = workArea;
  const dockRect = planDockPosition(area, dock, position);
  const free = areaBesideDock(area, dockRect, position);
  // A prompter dragged taller than a strip would starve the page; cap it to a third.
  const prompterSize = prompter
    ? {
        width: Math.min(prompter.width, free.width),
        height: Math.min(prompter.height, Math.round(area.height * MAX_PROMPTER_SHARE)),
      }
    : null;
  const prompterRect = prompterSize
    ? { left: centeredIn(area, free, prompterSize.width), top: free.top, ...prompterSize }
    : null;
  const regionTop = prompterRect ? prompterRect.top + prompterRect.height + GAP : free.top;
  const regionHeight = free.top + free.height - regionTop;
  const room = {
    width: free.width - frame.x,
    height: regionHeight - frame.y,
  };
  const wanted = RECORDING_SIZES[size] ?? null;
  const fitsWanted = Boolean(wanted && wanted.width <= room.width && wanted.height <= room.height);
  let viewport = fitsWanted ? { ...wanted } : fitSixteenNine(room.width, room.height);
  if (viewport.width < MIN_VIEWPORT.width) viewport = { ...MIN_VIEWPORT };
  const width = viewport.width + frame.x;
  const height = viewport.height + frame.y;
  // On a screen too small for all three, the page still stays on screen (Chrome refuses
  // bounds more than half off-screen); it may then sit under the prompter or dock.
  const top = Math.min(
    regionTop + Math.max(0, Math.round((regionHeight - height) / 2)),
    area.top + Math.max(0, area.height - height),
  );
  return {
    dock: dockRect,
    prompter: prompterRect,
    target: { left: centeredIn(area, free, width), top, width, height },
    viewport,
    // A preset that does not fit falls back to the largest 16:9 that does.
    fitted: wanted ? fitsWanted : true,
  };
}

/** Shrink `bounds` from the bottom so it ends above `obstacle`; null when nothing overlaps. */
export function makeRoomAbove(bounds, obstacle, minHeight = 360) {
  const overlapsX =
    bounds.left < obstacle.left + obstacle.width && obstacle.left < bounds.left + bounds.width;
  const bottom = bounds.top + bounds.height;
  if (!overlapsX || bottom <= obstacle.top || bounds.top >= obstacle.top) return null;
  const height = obstacle.top - GAP - bounds.top;
  return height >= minHeight ? { height } : null;
}

/** Float the dock just off one display edge (bottom, top, left or right). */
export function planDockPosition(area, { width, height }, position = 'bottom-center') {
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  const insetX = Math.min(DOCK_INSET, area.width - w);
  const insetY = Math.min(DOCK_INSET, area.height - h);
  const middle = area.top + Math.round((area.height - h) / 2);
  const size = { width: w, height: h };
  switch (position) {
    case 'top-center':
      return { left: centered(area, w), top: area.top + insetY, ...size };
    case 'left':
      return { left: area.left + insetX, top: middle, ...size };
    case 'right':
      return { left: area.left + area.width - w - insetX, top: middle, ...size };
    default:
      return { left: centered(area, w), top: area.top + area.height - h - insetY, ...size };
  }
}

/** Shrink or shift `bounds` to make room for `obstacle` positioned on any edge. */
export function makeRoomForDock(bounds, obstacle, position = 'bottom-center', minSize = 360) {
  if (position === 'bottom-center') return makeRoomAbove(bounds, obstacle, minSize);
  const overlapsX =
    bounds.left < obstacle.left + obstacle.width && obstacle.left < bounds.left + bounds.width;
  const overlapsY =
    bounds.top < obstacle.top + obstacle.height && obstacle.top < bounds.top + bounds.height;
  if (position === 'top-center') {
    if (!overlapsX) return null;
    const obstacleBottom = obstacle.top + obstacle.height;
    if (bounds.top >= obstacleBottom) return null;
    const nextTop = obstacleBottom + GAP;
    const nextHeight = bounds.top + bounds.height - nextTop;
    return nextHeight >= minSize ? { top: nextTop, height: nextHeight } : null;
  }
  if (position === 'left') {
    if (!overlapsY) return null;
    const obstacleRight = obstacle.left + obstacle.width;
    if (bounds.left >= obstacleRight) return null;
    const nextLeft = obstacleRight + GAP;
    const nextWidth = bounds.left + bounds.width - nextLeft;
    return nextWidth >= minSize ? { left: nextLeft, width: nextWidth } : null;
  }
  if (position === 'right') {
    if (!overlapsY) return null;
    if (bounds.left + bounds.width <= obstacle.left) return null;
    const nextWidth = obstacle.left - GAP - bounds.left;
    return nextWidth >= minSize ? { width: nextWidth } : null;
  }
  return null;
}

/** Share (0–1) of `rect` that lies inside any of the work areas. */
export function visibleShare(rect, areas) {
  const total = rect.width * rect.height;
  if (!(total > 0)) return 0;
  let seen = 0;
  for (const area of areas) {
    const width =
      Math.min(rect.left + rect.width, area.left + area.width) - Math.max(rect.left, area.left);
    const height =
      Math.min(rect.top + rect.height, area.top + area.height) - Math.max(rect.top, area.top);
    if (width > 0 && height > 0) seen += width * height;
  }
  return Math.min(1, seen / total);
}
