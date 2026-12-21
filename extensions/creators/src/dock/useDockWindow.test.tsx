// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { useDockWindow } from './useDockWindow';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('F079: direction flip does not spin before commit and OS-clamped bounds cap windows.update retries', async () => {
  let resizeCallback: (() => void) | null = null;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
  );

  // OS always clamps the popup window to height 120, even when dock asks for 320.
  const clampedWin = { id: 42, left: 400, top: 40, width: 600, height: 120 };
  const update = vi.fn(async () => clampedWin);
  const getCurrent = vi.fn(async () => clampedWin);
  vi.stubGlobal('chrome', {
    windows: {
      getCurrent,
      update,
      onBoundsChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  });

  const shell = document.createElement('div');
  const main = document.createElement('div');
  Object.defineProperty(shell, 'scrollWidth', { configurable: true, value: 600 });
  let shellHeight = 80;
  Object.defineProperty(shell, 'scrollHeight', { configurable: true, get: () => shellHeight });
  Object.defineProperty(main, 'offsetHeight', { configurable: true, value: 64 });
  Object.defineProperty(main, 'offsetWidth', { configurable: true, value: 592 });

  const onFirstSettle = vi.fn();
  const { result, rerender, unmount } = renderHook(
    ({ trayOpen }) => {
      const shellRef = useRef<HTMLElement | null>(shell);
      const mainRef = useRef<HTMLElement | null>(main);
      return useDockWindow(shellRef, mainRef, trayOpen, onFirstSettle);
    },
    { initialProps: { trayOpen: false } },
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onFirstSettle).toHaveBeenCalledOnce();

  // Open tray near top of screen so direction flips from 'up' to 'down'.
  update.mockClear();
  getCurrent.mockClear();
  shellHeight = 320;
  await act(async () => {
    rerender({ trayOpen: true });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(result.current.direction).toBe('down');
  const updatesAfterOpen = update.mock.calls.length;
  expect(updatesAfterOpen).toBeGreaterThanOrEqual(1);

  // Repeated ResizeObserver ticks with identical clamped OS bounds must cap retries.
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      resizeCallback?.();
      await Promise.resolve();
      await Promise.resolve();
    });
  }
  expect(update.mock.calls.length).toBeLessThanOrEqual(2);
  const frameX = Math.max(0, window.outerWidth - window.innerWidth);
  const frameY = Math.max(0, window.outerHeight - window.innerHeight);
  await act(async () => {
    result.current.placeAt(clampedWin, {
      left: 0,
      top: 0,
      width: 480 + frameX,
      height: 560 + frameY,
    });
    await Promise.resolve();
  });
  expect(shell.style.maxWidth).toBe('480px');
  expect(update).toHaveBeenLastCalledWith(
    42,
    expect.objectContaining({ left: 0, width: 480 + frameX }),
  );
  expect(result.current.collapsedSize().width).toBe(480 + frameX);
  await act(async () => {
    result.current.placeAt(clampedWin, {
      left: -360 - frameX,
      top: 0,
      width: 360 + frameX,
      height: 560 + frameY,
    });
    await Promise.resolve();
  });
  expect(update).toHaveBeenLastCalledWith(
    42,
    expect.objectContaining({ left: -360 - frameX, width: 360 + frameX }),
  );
  expect(shell.style.getPropertyValue('--dock-tray-space')).toBe('488px');
  unmount();
});

test.each([
  ['bottom-center', 'up', { left: 200, top: 440, width: 408, height: 368 }],
  ['top-center', 'down', { left: 200, top: 700, width: 408, height: 368 }],
  ['left', 'right', { left: 300, top: 532, width: 408, height: 368 }],
  ['right', 'left', { left: 100, top: 532, width: 408, height: 368 }],
] as const)(
  'a menu on a %s dock opens %s and leaves the bar where it was',
  async (edge, direction, expected) => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const vertical = edge === 'left' || edge === 'right';
    const win = { id: 5, left: 300, top: 700, width: 208, height: 108 };
    const update = vi.fn(async (_id: number, next: object) => Object.assign(win, next));
    vi.stubGlobal('chrome', {
      windows: { getCurrent: async () => ({ ...win }), update },
    });
    const shell = document.createElement('div');
    const main = document.createElement('div');
    let open = false;
    const size = (node: HTMLElement, name: string, get: () => number) =>
      Object.defineProperty(node, name, { configurable: true, get });
    size(main, 'offsetWidth', () => 200);
    size(main, 'offsetHeight', () => 100);
    size(shell, 'scrollWidth', () => (open ? 408 : 208));
    size(shell, 'scrollHeight', () => (open ? 368 : 108));
    const flush = () =>
      act(async () => {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
      });
    const { result, rerender, unmount } = renderHook(
      ({ panelOpen }) =>
        useDockWindow(useRef(shell), useRef(main), panelOpen, () => {}, edge),
      { initialProps: { panelOpen: false } },
    );
    await flush();
    act(() =>
      result.current.placeAt(
        { left: 300, top: 700, width: 208, height: 108 },
        { left: 0, top: 0, width: 1400, height: edge === 'top-center' ? 1200 : 900 },
      ),
    );
    await flush();
    open = true;
    rerender({ panelOpen: true });
    await flush();
    expect(result.current.direction).toBe(direction);
    expect({ ...win, id: undefined }).toEqual({ ...expected, id: undefined });
    // The bar is 168px down a window that had to shift up to fit the screen.
    if (vertical) expect(shell.style.getPropertyValue('--dock-bar-offset')).toBe('168px');
    open = false;
    rerender({ panelOpen: false });
    await flush();
    expect(win).toMatchObject({ left: 300, top: 700, width: 208, height: 108 });
    unmount();
  },
);
