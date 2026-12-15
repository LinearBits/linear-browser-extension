import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export type TrayDirection = 'up' | 'down';

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Anchor {
  centerX: number;
  /** Bottom edge of the window while no menu is open. */
  bottom: number;
}

const SHELL_PADDING = 16;
const TOLERANCE = 3;

function fitToArea(content: number, frame: number, available: number) {
  const measured = Math.ceil(content) + frame;
  return available > frame ? Math.min(measured, Math.floor(available)) : measured;
}
const MAX_CLAMP_RETRIES = 2;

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

/**
 * Sizes the dock's popup window to its content and keeps the bar pinned in place: menus grow
 * the window upward (or downward when the dock sits near the top of the screen), so the bar
 * itself never jumps. `onFirstSettle` receives the collapsed bounds once, for make-room.
 */
export function useDockWindow(
  shellRef: RefObject<HTMLElement | null>,
  mainRef: RefObject<HTMLElement | null>,
  trayOpen: boolean,
  onFirstSettle: (rect: Rect) => void,
) {
  const [direction, setDirection] = useState<TrayDirection>('up');
  const anchor = useRef<Anchor | null>(null);
  // Bounds this hook asked for; bounds events matching one are ours, not a user drag.
  const expected = useRef<Rect[]>([]);
  // After Arrange the dock's home can be on another display than `window.screen` reports.
  const areaOverride = useRef<Rect | null>(null);
  const collapsedHeight = useRef(0);
  const windowId = useRef<number | null>(null);
  const busy = useRef(false);
  const dirty = useRef(false);
  const settled = useRef(false);
  const lastRequested = useRef<Rect | null>(null);
  const unchangedAttempts = useRef(0);
  const trayOpenRef = useRef(trayOpen);
  trayOpenRef.current = trayOpen;
  const directionRef = useRef(direction);
  directionRef.current = direction;
  const onFirstSettleRef = useRef(onFirstSettle);
  onFirstSettleRef.current = onFirstSettle;

  const apply = useCallback(async () => {
    if (busy.current) {
      dirty.current = true;
      return;
    }
    const shell = shellRef.current;
    const main = mainRef.current;
    if (!shell || !main) return;
    busy.current = true;
    try {
      const win = await chrome.windows.getCurrent();
      windowId.current = win.id;
      const frameX = Math.max(0, window.outerWidth - window.innerWidth);
      const frameY = Math.max(0, window.outerHeight - window.innerHeight);
      const area = areaOverride.current ?? screenArea();
      if (area.width > frameX) shell.style.maxWidth = area.width - frameX + 'px';
      const collapsed = Math.ceil(main.offsetHeight) + SHELL_PADDING + frameY;
      // The shell sizes the popup, so the collapsed viewport cannot bound a newly opened tray.
      if (area.height > collapsed) {
        shell.style.setProperty('--dock-tray-space', area.height - collapsed + 'px');
      }
      const width = fitToArea(shell.scrollWidth, frameX, area.width);
      const height = fitToArea(shell.scrollHeight, frameY, area.height);
      collapsedHeight.current = collapsed;
      anchor.current ??= { centerX: win.left + win.width / 2, bottom: win.top + win.height };
      const tray = height - collapsed;
      const roomAbove = anchor.current.bottom - collapsed - area.top;
      const nextDirection: TrayDirection =
        trayOpenRef.current && tray > 0 && roomAbove < tray ? 'down' : 'up';
      if (trayOpenRef.current && nextDirection !== directionRef.current) {
        setDirection(nextDirection);
        return;
      }
      const top =
        directionRef.current === 'down' && trayOpenRef.current
          ? anchor.current.bottom - collapsed
          : anchor.current.bottom - height;
      const left = Math.round(
        Math.max(
          area.left,
          Math.min(anchor.current.centerX - width / 2, area.left + area.width - width),
        ),
      );
      const next = {
        left,
        top: Math.round(Math.max(area.top, Math.min(top, area.top + area.height - height))),
        width,
        height,
      };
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
      if (!settled.current && !trayOpenRef.current) {
        settled.current = true;
        onFirstSettleRef.current(next);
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
  }, [mainRef, shellRef]);

  useLayoutEffect(() => {
    if (!trayOpen) setDirection('up');
    void apply();
  }, [apply, trayOpen, direction]);

  useEffect(() => {
    const observer = new ResizeObserver(() => void apply());
    if (shellRef.current) observer.observe(shellRef.current);
    if (mainRef.current) observer.observe(mainRef.current);
    return () => observer.disconnect();
  }, [apply, mainRef, shellRef]);

  // The person dragged the dock somewhere else: remember the new spot as home.
  useEffect(() => {
    const onBounds = (win: ChromeWindow) => {
      if (win.id !== windowId.current || !anchor.current) return;
      const mine = expected.current.findIndex((rect) => close(win, rect));
      if (mine >= 0) {
        expected.current = expected.current.slice(mine + 1);
        return;
      }
      // An update still in flight lands later; only a settled window can be a user drag.
      if (busy.current) return;
      expected.current = [];
      areaOverride.current = null;
      lastRequested.current = null;
      unchangedAttempts.current = 0;
      const barTop =
        trayOpenRef.current && directionRef.current === 'up'
          ? win.top + win.height - collapsedHeight.current
          : win.top;
      anchor.current = {
        centerX: win.left + win.width / 2,
        bottom: barTop + collapsedHeight.current,
      };
    };
    chrome.windows.onBoundsChanged?.addListener(onBounds);
    return () => chrome.windows.onBoundsChanged?.removeListener(onBounds);
  }, []);

  /** Re-home the dock (after Arrange) on `area`, which may be another display. */
  const placeAt = useCallback(
    (rect: Rect, area?: Rect) => {
      anchor.current = { centerX: rect.left + rect.width / 2, bottom: rect.top + rect.height };
      areaOverride.current = area ?? null;
      lastRequested.current = null;
      unchangedAttempts.current = 0;
      void apply();
    },
    [apply],
  );

  const collapsedSize = useCallback(() => {
    const shell = shellRef.current;
    const frameX = Math.max(0, window.outerWidth - window.innerWidth);
    return {
      width: fitToArea(
        shell?.scrollWidth ?? 0,
        frameX,
        (areaOverride.current ?? screenArea()).width,
      ),
      height: collapsedHeight.current || 96,
    };
  }, [shellRef]);

  return { direction, placeAt, collapsedSize };
}
