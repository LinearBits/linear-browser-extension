// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Dock } from './Dock';
import { checkLines } from './DockCheckTab';
import { searchCommands, type PaletteCommand } from './DockPalette';
import { useDraft } from './deskPrimitives';
import { deskFixture } from './deskFixture';
import { clockLabel } from './deskTypes';
import type { DockTrayProps } from './dockTrayTypes';
import { useDockCaptions } from './useDockCaptions';

vi.mock('./PinnedPrompter', () => ({ default: () => null, PinnedPrompter: () => null }));

let posted: unknown[];
let actions: Array<Record<string, unknown>>;
let copied: string[];
let state: Record<string, unknown>;
/** What the service worker answers when the dock reads the session, and when it marks a chapter. */
let detail: unknown;
let clockRunning: boolean;
let pageCheck: Record<string, unknown>;

beforeEach(() => {
  detail = deskFixture.detail;
  clockRunning = true;
  pageCheck = { ok: true, linked: true, zoom: 1, viewport: { width: 1280, height: 720 } };
  posted = [];
  actions = [];
  copied = [];
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  state = {
    type: 'state',
    target: { tabId: 1, windowId: 1, title: 'Page', host: 'example.com', path: '/' },
    snapshot: { tool: 'pointer', color: '#ffe66d', marks: 0, canUndo: false, canRedo: false },
    prompterOpen: false,
    cleanWindow: false,
    studio: false,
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
        if (message.action === 'session:read') return detail;
        if (message.action === 'kit:check') return pageCheck;
        if (message.action === 'kit:read') return { ok: true, prefs: deskFixture.prefs };
        if (message.action === 'session:toggle') return { ok: true, running: true };
        if (message.action === 'session:mark')
          return {
            ok: true,
            at: 95_000,
            label: message.label || 'Chapter 2',
            running: clockRunning,
          };
        if (message.action === 'run:go') return { ok: true, index: 1, title: 'Pricing', cue: '' };
        return { ok: true };
      }),
      onMessage: event(),
    },
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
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

const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

async function openDock() {
  render(<Dock />);
  await settle();
}

async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    fireEvent.keyDown(document.body, { key, ...init });
    await Promise.resolve();
  });
}

const sentActions = (name: string) => actions.filter((message) => message.action === name);
const tray = () => document.querySelector<HTMLElement>('.dock-tray-body')!;
const cell = (text: string) =>
  [...tray().querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    (button.textContent ?? '').trim().startsWith(text),
  )!;

test('the bar shows the take clock, and . w > work with no menu open', async () => {
  await openDock();
  const clock = screen.getByRole('button', { name: /^Take clock 1:35, paused/ });
  expect(clock.textContent).toContain('1 ch · 2 pg');
  await press('.');
  expect(sentActions('session:toggle')).toHaveLength(1);
  expect(document.querySelector('.dock-notice')?.textContent).toContain('Take clock running.');
  await press('w');
  expect(sentActions('session:mark')).toEqual([
    expect.objectContaining({ kind: 'chapter', label: '' }),
  ]);
  await press('>', { shiftKey: true });
  expect(sentActions('run:go')).toEqual([expect.objectContaining({ to: 'next' })]);
  expect(document.querySelector('.dock-notice')?.textContent).toContain('Pricing');
});

test('a retake flag is also timed on the take clock', async () => {
  await openDock();
  await press('r');
  expect(sentActions('session:mark')).toEqual([expect.objectContaining({ kind: 'retake' })]);
});

test('Clear everything also clears what the studio put on the page', async () => {
  await openDock();
  await press('C', { shiftKey: true });
  expect(posted).toContainEqual({ type: 'reset-all' });
  expect(sentActions('kit:reset')).toHaveLength(1);
});

test('the Session menu names a chapter, lists it, and asks twice before starting over', async () => {
  await openDock();
  await press('E', { shiftKey: true });
  await settle();
  expect(screen.getByLabelText<HTMLInputElement>('Chapter at 0:30').value).toBe('The hash map');
  const name = screen.getByLabelText('Name the next chapter, then press Enter');
  fireEvent.change(name, { target: { value: 'Edge cases' } });
  await act(async () => {
    fireEvent.submit(name.closest('form')!);
    await Promise.resolve();
  });
  expect(sentActions('session:mark')).toEqual([
    expect.objectContaining({ kind: 'chapter', label: 'Edge cases' }),
  ]);

  await press('x');
  expect(sentActions('session:reset')).toHaveLength(0);
  expect(cell('Throw it away?')).toBeTruthy();
  fireEvent.click(cell('Throw it away?'), { detail: 2 });
  expect(sentActions('session:reset'), 'a double-click only asks').toHaveLength(0);
  await press('x');
  expect(sentActions('session:reset')).toHaveLength(1);

  await press('Backspace');
  expect(sentActions('session:remove-mark')).toEqual([expect.objectContaining({ id: 1 })]);
});

test('the Publish tab copies the description, chapters and links', async () => {
  await openDock();
  await press('E', { shiftKey: true });
  await settle();
  await press('3');
  expect(tray().querySelector('.dock-preview')?.textContent).toBe('0:00 Intro\n0:30 The hash map');
  expect(tray().textContent).toContain('Mark 1 more');
  await press('d');
  await press('c');
  await press('l');
  expect(copied).toEqual([
    deskFixture.detail.exports.notes,
    deskFixture.detail.exports.chapters.text,
    deskFixture.detail.exports.links,
  ]);
  await press('p');
  expect(sentActions('session:set')).toContainEqual(expect.objectContaining({ usePages: true }));
});

test('the Pages tab lists pages shown and steps through the run sheet', async () => {
  await openDock();
  await press('E', { shiftKey: true });
  await settle();
  await press('2');
  const rows = [...tray().querySelectorAll('.dock-row')].map((row) => row.textContent);
  expect(rows[0]).toContain('0:00');
  expect(rows[1]).toContain('0:42');
  expect(rows[1]).toContain('Pricing');
  expect(tray().querySelector('.dock-row.is-current')?.textContent).toContain('Home');
  await press('>', { shiftKey: true });
  expect(sentActions('run:go')).toEqual([expect.objectContaining({ to: 'next' })]);
  // A run sheet is there already, with cues: replacing it asks once more.
  await press('f');
  expect(sentActions('run:from-session')).toHaveLength(0);
  expect(cell('Replace yours?')).toBeTruthy();
  await press('f');
  expect(sentActions('run:from-session')).toHaveLength(1);
  await press('x');
  expect(sentActions('run:clear')).toHaveLength(0);
  await press('x');
  expect(sentActions('run:clear')).toHaveLength(1);
  await press('Backspace');
  expect(sentActions('session:remove-visit')).toEqual([
    expect.objectContaining({ at: 42_000, url: 'https://example.com/pricing' }),
  ]);
});

test('the Studio menu switches the camera on and shows a card', async () => {
  await openDock();
  await press('D', { shiftKey: true });
  await settle();
  await press('c');
  expect(sentActions('kit:set')).toEqual([
    expect.objectContaining({ part: 'camera', value: { on: true } }),
  ]);
  await press('2');
  await press('t');
  await settle();
  expect(sentActions('kit:card')).toEqual([expect.objectContaining({ which: 'title' })]);
  await press('f');
  expect(sentActions('kit:react')).toEqual([expect.objectContaining({ emoji: 'confetti' })]);
});

test('the search finds a command by any word and Enter runs it', async () => {
  await openDock();
  await press('/');
  const input = screen.getByRole('combobox', { name: 'Search every command' });
  expect(document.activeElement).toBe(input);
  expect(screen.getAllByRole('option').length).toBe(9);
  fireEvent.change(input, { target: { value: 'subtitles' } });
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Show live captionsStudio',
  ]);
  fireEvent.change(input, { target: { value: 'conf' } });
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' });
    await Promise.resolve();
  });
  expect(sentActions('kit:react')).toEqual([expect.objectContaining({ emoji: 'confetti' })]);
  expect(document.querySelector('.dock-tray-body')).toBeNull();

  await press('k', { metaKey: true });
  const again = screen.getByRole('combobox');
  fireEvent.change(again, { target: { value: 'open stage' } });
  await act(async () => {
    fireEvent.keyDown(again, { key: 'Enter' });
    await Promise.resolve();
  });
  expect(screen.getByRole('region', { name: 'Stage options' })).toBeTruthy();
});

test('search ranks names that start with what was typed, and needs every word', () => {
  const make = (id: string, label: string, words = ''): PaletteCommand => ({
    id,
    label,
    group: 'Studio',
    words,
    run: () => {},
  });
  const commands = [
    make('a', 'Show the camera bubble', 'webcam'),
    make('b', 'Camera corner', ''),
    make('c', 'Mark a chapter here', 'youtube'),
    make('d', 'Arrange windows', 'camera layout'),
  ];
  expect(searchCommands(commands, 'cam').map((command) => command.id)).toEqual(['b', 'a', 'd']);
  expect(searchCommands(commands, 'camera bubble').map((command) => command.id)).toEqual(['a']);
  expect(searchCommands(commands, 'YOUTUBE').map((command) => command.id)).toEqual(['c']);
  expect(searchCommands(commands, '   ')).toBe(commands);
  expect(searchCommands(commands, 'nothing here')).toEqual([]);
});

test('the pre-flight check names what would spoil a take', () => {
  const desk = {
    session: deskFixture.session,
    kit: deskFixture.kit,
    elapsed: 95_000,
    setKit: vi.fn(),
    finish: vi.fn(),
  };
  const props = {
    linked: true,
    cleanWindow: false,
    snapshot: { marks: 2 },
    mic: { active: false, muted: false, level: 0, startMic: vi.fn(), toggleMute: vi.fn() },
    prompterShown: false,
    desk,
    send: vi.fn(),
    action: vi.fn(),
    arrange: vi.fn(),
    openPrompter: vi.fn(),
  } as unknown as DockTrayProps;
  const lines = checkLines({
    page: { linked: true, zoom: 1.25, viewport: { width: 1280, height: 633 }, audible: true },
    battery: { level: 0.12, charging: false },
    props,
  });
  const byId = Object.fromEntries(lines.map((line) => [line.id, line]));
  expect(byId.zoom).toMatchObject({ level: 'warn', text: expect.stringContaining('125%') });
  expect(byId.size).toMatchObject({ level: 'warn', text: expect.stringContaining('1280×633') });
  expect(byId.marks?.level).toBe('warn');
  expect(byId.sound?.level).toBe('warn');
  expect(byId.clock?.text).toContain('1:35');
  expect(byId.battery?.text).toContain('12%');
  byId.zoom?.fix?.run();
  expect(desk.setKit).toHaveBeenCalledWith('zoom', 1);
  // The clock's fix keeps the take: it goes to History, nothing is thrown away.
  byId.clock?.fix?.run();
  expect(desk.finish).toHaveBeenCalledTimes(1);
  expect(props.action).not.toHaveBeenCalled();

  const ready = checkLines({
    page: { linked: true, zoom: 1, viewport: { width: 1920, height: 1080 }, fullscreen: true },
    battery: { level: 0.9, charging: false },
    props: {
      ...props,
      snapshot: { marks: 0 },
      prompterShown: true,
      mic: { ...props.mic, active: true, level: 40 },
      desk: { ...desk, elapsed: 0 },
    } as unknown as DockTrayProps,
  });
  expect(ready.filter((line) => line.level !== 'ok')).toEqual([]);
  expect(checkLines({ page: null, battery: null, props })[0]?.text).toContain('No page to record');
});

test('captions send what was heard to the page, and say when the microphone is blocked', async () => {
  vi.useFakeTimers();
  const made: Array<Record<string, (event?: unknown) => void> & { stop: () => void }> = [];
  vi.stubGlobal(
    'webkitSpeechRecognition',
    class {
      start = vi.fn();
      stop = vi.fn();
      constructor() {
        made.push(this as never);
      }
    },
  );
  const action = vi.fn(async () => ({ ok: true }));
  const { result, rerender } = renderHook(({ on }) => useDockCaptions({ on, action }), {
    initialProps: { on: false },
  });
  expect(result.current).toBe('off');
  rerender({ on: true });
  const speech = made[0]!;
  act(() => speech.onstart?.());
  expect(result.current).toBe('listening');
  const heard = (text: string, isFinal: boolean) =>
    speech.onresult?.({
      resultIndex: 0,
      results: [Object.assign([{ transcript: text }], { isFinal })],
    });
  act(() => heard('look up the', false));
  await act(async () => void vi.advanceTimersByTime(200));
  expect(action).toHaveBeenLastCalledWith('kit:caption', { text: '', interim: 'look up the' });
  act(() => heard('look up the complement', true));
  await act(async () => void vi.advanceTimersByTime(200));
  expect(action).toHaveBeenLastCalledWith('kit:caption', {
    text: 'look up the complement',
    interim: '',
  });
  act(() => speech.onerror?.({ error: 'not-allowed' }));
  expect(result.current).toBe('blocked');
  rerender({ on: false });
  expect(result.current).toBe('off');
  vi.useRealTimers();
});

test('the clock label matches the one the service worker writes', () => {
  expect(clockLabel(0)).toBe('0:00');
  expect(clockLabel(75_000)).toBe('1:15');
  expect(clockLabel(3_723_000)).toBe('1:02:03');
});

test('each pre-flight fix keeps its own key when another line clears', async () => {
  pageCheck = { ...pageCheck, zoom: 1.25 };
  state.session = { ...deskFixture.session, running: false };
  await openDock();
  await press('E', { shiftKey: true });
  await settle();
  await press('5');
  await settle();
  const keyOf = (label: string) => cell(label)?.dataset.key;
  expect(keyOf('Set 100%')).toBe('a');
  expect(keyOf('Open')).toBe('h');
  expect(keyOf('Save & start new')).toBe('k');

  // The zoom line clears; the other keys must not slide up into its place.
  pageCheck = { ...pageCheck, zoom: 1 };
  await press('r');
  await settle();
  expect(cell('Set 100%')).toBeUndefined();
  expect(keyOf('Open')).toBe('h');
  expect(keyOf('Save & start new')).toBe('k');
  await press('k');
  expect(sentActions('session:finish')).toHaveLength(1);
  expect(sentActions('session:reset')).toHaveLength(0);
});

test('search copies the take as it is now, closes on a tool, and closes from its own field', async () => {
  await openDock();
  await press('/');
  await settle();
  // Chapters were marked after the dock last read the session.
  detail = {
    ...deskFixture.detail,
    exports: { ...deskFixture.detail.exports, notes: 'Notes with the new chapters' },
  };
  const input = screen.getByRole('combobox');
  fireEvent.change(input, { target: { value: 'copy description' } });
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(copied).toEqual(['Notes with the new chapters']);

  await press('/');
  const again = screen.getByRole('combobox');
  fireEvent.change(again, { target: { value: 'pen' } });
  await act(async () => {
    fireEvent.keyDown(again, { key: 'Enter' });
    await Promise.resolve();
  });
  expect(document.querySelector('.dock-tray-body')).toBeNull();

  await press('k', { metaKey: true });
  const field = screen.getByRole('combobox');
  await act(async () => {
    fireEvent.keyDown(field, { key: 'k', metaKey: true });
    await Promise.resolve();
  });
  expect(screen.queryByRole('combobox')).toBeNull();
});

test('a chapter marked with the clock stopped says so', async () => {
  clockRunning = false;
  await openDock();
  await press('w');
  await settle();
  expect(document.body.textContent).toContain('the take clock is stopped');
});

test('a field that saves as you type keeps the text under the cursor and saves what is left', () => {
  vi.useFakeTimers();
  try {
    const save = vi.fn();
    const { result, rerender, unmount } = renderHook(
      ({ stored }: { stored: string }) => useDraft(stored, save, 400),
      { initialProps: { stored: '' } },
    );
    act(() => result.current[1]('Two Sum '));
    act(() => void vi.advanceTimersByTime(400));
    expect(save).toHaveBeenLastCalledWith('Two Sum ');
    // What was saved comes back trimmed. The space just typed must stay for the next word.
    rerender({ stored: 'Two Sum' });
    expect(result.current[0]).toBe('Two Sum ');
    rerender({ stored: 'Renamed in History' });
    expect(result.current[0]).toBe('Renamed in History');

    act(() => result.current[1]('Typed just before the window closed'));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(save).toHaveBeenLastCalledWith('Typed just before the window closed');

    act(() => result.current[1]('Typed just before the menu closed'));
    unmount();
    expect(save).toHaveBeenLastCalledWith('Typed just before the menu closed');
  } finally {
    vi.useRealTimers();
  }
});

test('one saved session asks before it is deleted, and counts read as words', async () => {
  const [row] = deskFixture.detail.history;
  detail = { ...deskFixture.detail, history: [{ ...row, pages: 1 }] };
  await openDock();
  await press('E', { shiftKey: true });
  await settle();
  await press('4');
  expect(tray().textContent).toMatch(/1 page · 3 chapters/);
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Delete Earlier take' })));
  expect(sentActions('history:remove')).toHaveLength(0);
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: /for good/ })));
  expect(sentActions('history:remove')).toHaveLength(1);
});

test('clearing a chapter name does not send an empty rename and restores it on blur', async () => {
  vi.useFakeTimers();
  try {
    await openDock();
    await press('E', { shiftKey: true });
    await settle();
    const input = screen.getByLabelText<HTMLInputElement>('Chapter at 0:30');
    fireEvent.change(input, { target: { value: '   ' } });
    await act(async () => void vi.advanceTimersByTime(700));
    expect(sentActions('session:edit-mark')).toHaveLength(0);
    fireEvent.blur(input);
    expect(input.value).toBe('The hash map');
  } finally {
    vi.useRealTimers();
  }
});
