import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DEFAULT_DOCK_EDGE, isVerticalEdge, type DockEdge } from './catalog';

export type PanelDirection = 'up' | 'down' | 'left' | 'right';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Both paddings of `.dock-shell`. */
const SHELL_PADDING = 8;
const TOLERANCE = 3;
const MAX_CLAMP_RETRIES = 2;

const OPENS: Record<DockEdge, PanelDirection> = {
  'bottom-center': 'up',
  'top-center': 'down',
  left: 'right',
  right: 'left',
};
const OPPOSITE: Record<PanelDirection, PanelDirection> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function fitToArea(content: number, frame: number, available: number) {
  const measured = Math.ceil(content) + frame;
  return available > frame ? Math.min(measured, Math.floor(available)) : measured;
}

function screenArea(): Rect {
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  return {
    left: s.availLeft ?? 0,
    top: s.availTop ?? 0,
    width: s.availWidth,
    height: s.availHeight,
  };
}

const close = (a: Rect, b: Rect) =>
  Math.abs(a.left - b.left) <= TOLERANCE &&
  Math.abs(a.top - b.top) <= TOLERANCE &&
  Math.abs(a.width - b.width) <= TOLERANCE &&
  Math.abs(a.height - b.height) <= TOLERANCE;

/** Where a bar of `size` sits for a dock that lives at `home` on `edge`. */
function barAt(home: Rect, size: { width: number; height: number }, edge: DockEdge) {
  const middleX = home.left + (home.width - size.width) / 2;
  const middleY = home.top + (home.height - size.height) / 2;
  switch (edge) {
    case 'left':
      return { left: home.left, top: middleY };
    case 'right':
      return { left: home.left + home.width - size.width, top: middleY };
    case 'top-center':
      return { left: middleX, top: home.top };
    case 'bottom-center':
      return { left: middleX, top: home.top + home.height - size.height };
  }
}

/**
 * Sizes the dock's popup window to its content and keeps the bar pinned in place: a menu grows
 * the window away from the dock's edge (or back over it when that side has no room), so the bar
 * itself never jumps. `onFirstSettle` receives the collapsed bounds once, for make-room.
 */
export function useDockWindow(
  shellRef: RefObject<HTMLElement | null>,
  mainRef: RefObject<HTMLElement | null>,
  panelOpen: boolean,
  onFirstSettle: (rect: Rect) => void,
  edge: DockEdge = DEFAULT_DOCK_EDGE,
) {
  const [direction, setDirection] = useState<PanelDirection>(OPENS[edge]);
  /** The closed dock's window; only a drag, a snap or Arrange moves it. */
  const home = useRef<Rect | null>(null);
  // Bounds this hook asked for; bounds events matching one are ours, not a user drag.
  const expected = useRef<Rect[]>([]);
  // After Arrange the dock's home can be on another display than `window.screen` reports.
  const areaOverride = useRef<Rect | null>(null);
  const windowId = useRef<number | null>(null);
  const barOffset = useRef(0);
  const busy = useRef(false);
  const dirty = useRef(false);
  const settled = useRef(false);
  const lastRequested = useRef<Rect | null>(null);
  const unchangedAttempts = useRef(0);
  // Read once: while Chrome resizes the window, `outerWidth` changes before `innerWidth` does.
  const [frame] = useState(() => ({
    x: Math.max(0, window.outerWidth - window.innerWidth),
    y: Math.max(0, window.outerHeight - window.innerHeight),
  }));
  const latest = useRef({ panelOpen, direction, edge, onFirstSettle });
  latest.current = { panelOpen, direction, edge, onFirstSettle };

  const measureBar = useCallback(
    () => ({
      width: Math.ceil(mainRef.current?.offsetWidth ?? 0) + SHELL_PADDING + frame.x,
      height: Math.ceil(mainRef.current?.offsetHeight ?? 0) + SHELL_PADDING + frame.y,
    }),
    [frame, mainRef],
  );

  const apply = useCallback(async () => {
    if (busy.current) {
      dirty.current = true;
      return;
    }
    const shell = shellRef.current;
    if (!shell || !mainRef.current) return;
    busy.current = true;
    try {
      const win = await chrome.windows.getCurrent();
      windowId.current = win.id;
      const state = latest.current;
      const vertical = isVerticalEdge(state.edge);
      const area = areaOverride.current ?? screenArea();
      const areaRight = area.left + area.width;
      const areaBottom = area.top + area.height;
      if (area.width > frame.x) shell.style.maxWidth = area.width - frame.x + 'px';
      const bar = measureBar();
      // The shell sizes the popup, so the collapsed viewport cannot bound a newly opened menu.
      const menuSpace = area.height - (vertical ? SHELL_PADDING + frame.y : bar.height);
      if (menuSpace > 0) shell.style.setProperty('--dock-tray-space', menuSpace + 'px');
      // The offset of the last menu must not count towards this one's height.
      shell.style.setProperty('--dock-bar-offset', '0px');
      const width = fitToArea(shell.scrollWidth, frame.x, area.width);
      const height = fitToArea(shell.scrollHeight, frame.y, area.height);

      home.current ??= { left: win.left, top: win.top, width: win.width, height: win.height };
      const at = barAt(home.current, bar, state.edge);
      const barLeft = clamp(at.left, area.left, Math.max(area.left, areaRight - bar.width));
      const barTop = clamp(at.top, area.top, Math.max(area.top, areaBottom - bar.height));

      const room: Record<PanelDirection, number> = {
        up: barTop - area.top,
        down: areaBottom - barTop - bar.height,
        left: barLeft - area.left,
        right: areaRight - barLeft - bar.width,
      };
      const extra = vertical ? width - bar.width : height - bar.height;
      const preferred = OPENS[state.edge];
      const flip =
        state.panelOpen && extra > room[preferred] && room[OPPOSITE[preferred]] > room[preferred];
      const wanted = flip ? OPPOSITE[preferred] : preferred;
      if (wanted !== state.direction) {
        setDirection(wanted);
        return;
      }

      const left = vertical
        ? wanted === 'right'
          ? barLeft
          : barLeft + bar.width - width
        : barLeft + (bar.width - width) / 2;
      const top = wanted === 'up' ? barTop + bar.height - height : barTop;
      const next = {
        left: Math.round(clamp(left, area.left, Math.max(area.left, areaRight - width))),
        top: Math.round(clamp(top, area.top, Math.max(area.top, areaBottom - height))),
        width,
        height,
      };
      barOffset.current = vertical ? Math.max(0, Math.round(barTop - next.top)) : 0;
      shell.style.setProperty('--dock-bar-offset', `${barOffset.current}px`);

      if (!close(next, win)) {
        if (lastRequested.current && close(lastRequested.current, next)) {
          unchangedAttempts.current += 1;
        } else {
          lastRequested.current = next;
          unchangedAttempts.current = 1;
        }
        if (unchangedAttempts.current <= MAX_CLAMP_RETRIES) {
          expected.current = [...expected.current.slice(-5), next];
          await chrome.windows.update(win.id, next);
        }
      } else {
        lastRequested.current = null;
        unchangedAttempts.current = 0;
      }
      if (!settled.current && !state.panelOpen) {
        settled.current = true;
        latest.current.onFirstSettle(next);
      }
    } catch {
      // The window is closing.
    } finally {
      busy.current = false;
      if (dirty.current) {
        dirty.current = false;
        void apply();
      }
    }
  }, [frame, mainRef, measureBar, shellRef]);

  useLayoutEffect(() => {
    void apply();
  }, [apply, panelOpen, direction, edge]);

  useEffect(() => {
    const observer = new ResizeObserver(() => void apply());
    if (shellRef.current) observer.observe(shellRef.current);
    if (mainRef.current) observer.observe(mainRef.current);
    return () => observer.disconnect();
  }, [apply, mainRef, shellRef]);

  const moveHome = useCallback((rect: Rect, area: Rect | null) => {
    home.current = rect;
    areaOverride.current = area;
    lastRequested.current = null;
    unchangedAttempts.current = 0;
  }, []);

  // The person dragged the dock somewhere else: remember the new spot as home.
  useEffect(() => {
    const onBounds = (win: ChromeWindow) => {
      if (win.id !== windowId.current || !home.current) return;
      const mine = expected.current.findIndex((rect) => close(win, rect));
      if (mine >= 0) {
        expected.current = expected.current.slice(mine + 1);
        return;
      }
      // An update still in flight lands later; only a settled window can be a user drag.
      if (busy.current) return;
      expected.current = [];
      const bar = measureBar();
      const { direction: opened, edge: side } = latest.current;
      const vertical = isVerticalEdge(side);
      moveHome(
        {
          left: vertical
            ? opened === 'right'
              ? win.left
              : win.left + win.width - bar.width
            : win.left + (win.width - bar.width) / 2,
          top: vertical
            ? win.top + barOffset.current
            : opened === 'up'
              ? win.top + win.height - bar.height
              : win.top,
          ...bar,
        },
        null,
      );
    };
    chrome.windows.onBoundsChanged?.addListener(onBounds);
    return () => chrome.windows.onBoundsChanged?.removeListener(onBounds);
  }, [measureBar, moveHome]);

  /** Re-home the dock (after a snap or Arrange) on `area`, which may be another display. */
  const placeAt = useCallback(
    (rect: Rect, area?: Rect) => {
      moveHome(rect, area ?? null);
      void apply();
    },
    [apply, moveHome],
  );

  const collapsedSize = useCallback(() => {
    const bar = measureBar();
    const area = areaOverride.current ?? screenArea();
    return { width: Math.min(bar.width, area.width || bar.width), height: bar.height };
  }, [measureBar]);

  return { direction, placeAt, collapsedSize };
}
