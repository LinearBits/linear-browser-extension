// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TOOLS } from './catalog';
import { Dock } from './Dock';
import { DOCK_KEYS, MENU_KEYS, PAGE_MENUS, eventKey, keycap } from './shortcuts';
import { deskFixture } from './deskFixture';

vi.mock('./PinnedPrompter', () => ({ default: () => null, PinnedPrompter: () => null }));

const EVENTS: Record<string, { key: string; code?: string }> = {
  '?': { key: '?', code: 'Slash' },
};
function press(shortcut: string) {
  const shift = shortcut.startsWith('shift+');
  const base = shift ? shortcut.slice(6) : shortcut;
  const digit = shift && /^\d$/.test(base);
  fireEvent.keyDown(document.body, {
    key: digit ? '!' : shift && base.length === 1 ? base.toUpperCase() : base,
    code: digit ? `Digit${base}` : '',
    shiftKey: shift || shortcut === '?',
    ...EVENTS[shortcut],
  });
}

let posted: unknown[];
let actions: Array<Record<string, unknown>>;
let stored: Record<string, unknown>;

beforeEach(() => {
  posted = [];
  actions = [];
  stored = {};
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  const state = {
    type: 'state',
    target: { tabId: 1, windowId: 1, title: 'Page', host: 'example.com', path: '/' },
    snapshot: {
      tool: 'pointer',
      color: '#ffe66d',
      marks: 1,
      zoomScale: null,
      spotlight: false,
      canUndo: true,
      canRedo: true,
      zappedCount: 1,
      savedSlots: [0, 1, 2, 3, 4],
    },
    prompterOpen: true,
    cleanWindow: true,
    studio: true,
    session: deskFixture.session,
    kit: deskFixture.kit,
  };
  vi.stubGlobal('chrome', {
    runtime: {
      connect: () => ({
        name: 'capture-dock',
        postMessage: (message: { type: string; command?: unknown }) => {
          if (message.type === 'command') posted.push(message.command);
        },
        disconnect: vi.fn(),
        onDisconnect: event(),
        onMessage: {
          addListener: (listener: (message: unknown) => void) =>
            queueMicrotask(() => listener(state)),
          removeListener: vi.fn(),
        },
      }),
      sendMessage: vi.fn(async (message: Record<string, unknown>) => {
        actions.push(message);
        if (message.action === 'session:read') return deskFixture.detail;
        if (message.action === 'kit:read') return { ok: true, prefs: deskFixture.prefs };
        return message.action === 'snap-edge'
          ? {
              ok: true,
              dock: { left: 8, top: 100, width: 90, height: 340 },
              workArea: { left: 0, top: 0, width: 1440, height: 900 },
            }
          : { ok: true };
      }),
      onMessage: event(),
    },
    storage: {
      local: {
        get: async () => stored,
        set: async (values: Record<string, unknown>) => void Object.assign(stored, values),
        remove: async () => {},
      },
      onChanged: event(),
    },
    windows: {
      getCurrent: async () => ({ id: 7, left: 400, top: 800, width: 600, height: 72 }),
      update: vi.fn(async () => ({})),
      onBoundsChanged: event(),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openDock() {
  render(<Dock />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getByRole('button', { name: 'Interact' })).toHaveProperty('disabled', false);
}

const tray = () => document.querySelector<HTMLElement>('.dock-tray-body');

test('every bar button names its shortcut', async () => {
  await openDock();
  const bare = [...document.querySelectorAll('.dock-bar button')].filter(
    (button) => !button.hasAttribute('aria-keyshortcuts'),
  );
  expect(bare.map((button) => button.getAttribute('aria-label'))).toEqual([]);
});

test.each(Object.entries(MENU_KEYS).filter(([menu]) => menu !== 'palette'))(
  'the %s menu opens with %s and every control in it has its own shortcut',
  async (menu, key) => {
    sessionStorage.setItem(
      'linearbits.dock.retakes',
      JSON.stringify([{ id: 1, time: '00:01', type: 'good', label: 'One' }]),
    );
    await openDock();
    await act(async () => press(key));
    const body = tray();
    expect(body).toBeTruthy();
    const controls = [...body!.querySelectorAll<HTMLElement>('button, input')];
    if (menu !== 'keys') expect(controls.length).toBeGreaterThan(2);
    const keys = controls.map((control) => control.dataset.key);
    expect(keys.every(Boolean), `${menu}: ${keys.join(' ')}`).toBe(true);
    expect(new Set(keys).size, `${menu}: ${keys.join(' ')}`).toBe(keys.length);
    // These always mean the same thing, so a menu may only reuse them for that.
    for (const reserved of ['Escape', '`', 'u', 'y']) expect(keys).not.toContain(reserved);
    press(key);
    expect(tray()).toBeNull();
  },
);

test('menu, tool and dock shortcuts have no collisions', () => {
  const tools = Object.values(TOOLS)
    .map((tool) => tool.key.toLowerCase())
    .filter(Boolean);
  const all = [...tools, ...Object.values(MENU_KEYS), ...Object.values(DOCK_KEYS), 'u', 'y', '0'];
  expect(new Set(all).size).toBe(all.length);
});

test('a cell shortcut runs that cell, and an input shortcut focuses the input', async () => {
  await openDock();
  press(MENU_KEYS.stage);
  press('3');
  expect(posted).toContainEqual({ type: 'board-mode', board: 'blackboard' });
  press('shift+2');
  expect(posted).toContainEqual({ type: 'grid-mode', grid: 'thirds' });
  press('v');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Watermark text');
  // Typing in the field is not a shortcut.
  const before = posted.length;
  fireEvent.keyDown(document.activeElement!, { key: 'h' });
  expect(posted.length).toBe(before);
});

test('the prompter menu follows the view, so its keys say what they do', async () => {
  stored = { capturePrompterView: 'points' };
  await openDock();
  press(MENU_KEYS.prompter);
  const body = tray()!;
  expect(body.textContent).toContain('Next');
  expect(body.textContent).not.toContain('Slower');
  expect(
    [...body.querySelectorAll<HTMLElement>('button')].some(({ dataset }) => dataset.key === 'n'),
  ).toBe(true);
  await act(async () => press('n'));
  expect(actions).toContainEqual(expect.objectContaining({ key: 'n' }));
});

test('a focused slider keeps its arrow keys and leaves every other shortcut working', async () => {
  await openDock();
  press(MENU_KEYS.focus);
  press('m');
  const slider = document.activeElement!;
  expect(slider.getAttribute('aria-label')).toBe('Spotlight dim');
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  expect(posted).toEqual([]);
  fireEvent.keyDown(slider, { key: 'x' });
  expect(posted).toEqual([{ type: 'toggle-crosshair' }]);
  fireEvent.keyDown(slider, { key: 'Escape' });
  expect(tray()).toBeNull();
});

test('Escape dismisses a notice', async () => {
  await openDock();
  press('shift+r');
  expect(document.querySelector('.dock-notice')).toBeTruthy();
  press('Escape');
  expect(document.querySelector('.dock-notice')).toBeNull();
});

test('with no menu open, digits pick ink and letters pick tools', async () => {
  await openDock();
  press('3');
  press('h');
  expect(posted).toEqual([
    { type: 'color', color: '#ff8dc6' },
    { type: 'select', tool: 'highlight' },
  ]);
});

test('Shift and an arrow key move the dock and turn its bar', async () => {
  await openDock();
  const bar = () => screen.getByRole('toolbar');
  expect(bar().getAttribute('aria-orientation')).toBe('horizontal');
  await act(async () => press('shift+ArrowLeft'));
  expect(bar().getAttribute('aria-orientation')).toBe('vertical');
  expect(actions).toContainEqual(
    expect.objectContaining({ action: 'snap-edge', position: 'left' }),
  );
  await act(async () => press('shift+ArrowDown'));
  expect(bar().getAttribute('aria-orientation')).toBe('horizontal');
  expect(PAGE_MENUS.has('layout')).toBe(false);
});

test('shortcut names survive shifted digits and symbols', () => {
  expect(eventKey({ key: '!', code: 'Digit1', shiftKey: true })).toBe('shift+1');
  expect(eventKey({ key: 'H', code: 'KeyH', shiftKey: false })).toBe('h');
  expect(eventKey({ key: '_', code: 'Minus', shiftKey: true })).toBe('_');
  expect(eventKey({ key: 'ArrowUp', code: 'ArrowUp', shiftKey: true })).toBe('shift+ArrowUp');
  expect(keycap('shift+c')).toBe('⇧C');
  expect(keycap(' ')).toBe('Space');
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  expect(keycap('mod+shift+z')).toBe('⇧⌘Z');
  vi.stubGlobal('navigator', { platform: 'Win32' });
  expect(keycap('mod+shift+z')).toBe('Ctrl+⇧Z');
});
