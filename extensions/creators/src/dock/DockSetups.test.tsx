// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadTeleprompterSettings, onCountIn } from '../teleprompter/teleprompterSettings';
import { Dock } from './Dock';
import { deskFixture } from './deskFixture';
import { READY_SETUPS, SETUPS_KEY, describeLook, readSetups, sameLook } from './setups';

vi.mock('./PinnedPrompter', () => ({ default: () => null, PinnedPrompter: () => null }));

let posted: unknown[];
let actions: Array<Record<string, unknown>>;
let stored: Record<string, unknown>;
let state: Record<string, unknown>;
let arrangeFails: boolean;
let tellDock: (message: unknown) => void;

beforeEach(() => {
  arrangeFails = false;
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
          addListener: (listener: (message: unknown) => void) => {
            tellDock = listener;
            queueMicrotask(() => listener(state));
          },
          removeListener: vi.fn(),
        },
      }),
      sendMessage: vi.fn(async (message: Record<string, unknown>) => {
        actions.push(message);
        if (message['action'] !== 'arrange') return { ok: true };
        if (arrangeFails) return { ok: false, error: 'This screen is too small.' };
        return {
          ok: true,
          viewport: { width: 1920, height: 1080 },
          scale: 1,
          dock: { left: 0, top: 0, width: 600, height: 72 },
        };
      }),
      onMessage: event(),
    },
    storage: {
      local: {
        get: async () => ({ ...stored }),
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

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const press = async (key: string, init: KeyboardEventInit = {}) => {
  fireEvent.keyDown(document.body, { key, ...init });
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
const sent = (name: string) => actions.filter((message) => message['action'] === name);
const saved = () => readSetups(stored[SETUPS_KEY]);

async function openLayout() {
  render(<Dock />);
  await settle();
  await press('L', { shiftKey: true });
}

async function saveAs(name: string) {
  fireEvent.change(screen.getByLabelText('Name, like Weekly lesson'), { target: { value: name } });
  await click('Save setup');
}

test('one press puts a whole setup in place, and one more takes it back', async () => {
  await openLayout();
  const heard: number[] = [];
  const stop = onCountIn((seconds) => heard.push(seconds));
  await press('!', { code: 'Digit1', shiftKey: true });
  stop();

  expect(sent('kit:set').map(({ part, value }) => [part, value])).toEqual([
    ['pointer', { size: 1.5 }],
    ['camera', { on: true, shape: 'circle', size: 's', corner: 'br' }],
  ]);
  expect(sent('snap-edge')[0]).toMatchObject({ position: 'left' });
  expect(sent('arrange')[0]).toMatchObject({ size: '1080p', clean: true, position: 'left' });
  expect(heard).toEqual([3]);
  expect(loadTeleprompterSettings().countInSeconds).toBe(3);
  expect(stored).toMatchObject({ captureRecordingSize: '1080p', captureCleanDefault: true });

  await act(async () => {
    tellDock({
      ...state,
      cleanWindow: true,
      kit: {
        ...deskFixture.kit,
        pointer: { size: 1.5, hideWhenStill: false },
        camera: { ...deskFixture.kit.camera, on: true, size: 's' },
      },
    });
  });
  expect(button('Code lesson').getAttribute('aria-pressed')).toBe('true');

  await click('Back to how it was');
  expect(sent('kit:set').slice(2)).toMatchObject([
    { part: 'pointer', value: { size: 1 } },
    { part: 'camera', value: { on: false, size: 'm' } },
  ]);
  expect(sent('snap-edge')[1]).toMatchObject({ position: 'bottom-center' });
  // The page was in its tab before, so that is where it goes.
  expect(sent('restore-window')).toHaveLength(1);
  expect(sent('arrange')).toHaveLength(1);
  expect(loadTeleprompterSettings().countInSeconds).toBe(0);
  expect(stored).toMatchObject({ captureRecordingSize: 'fit' });
});

test('the vertical setup shows its guide, and turns captions on only when it is picked', async () => {
  await openLayout();
  expect(sent('kit:set')).toEqual([]);
  await click('Vertical clip');
  expect(posted).toContainEqual({ type: 'safe-frame', frame: '9:16' });
  expect(sent('kit:set')).toMatchObject([
    { part: 'pointer' },
    { part: 'captions', value: { on: true } },
  ]);
});

test('how things are now is saved, renamed, replaced, deleted and brought back', async () => {
  await openLayout();
  await saveAs('  Weekly   lesson ');
  await saveAs('Live demo');
  expect(saved().map(({ name }) => name)).toEqual(['Weekly lesson', 'Live demo']);

  await click('Rename Weekly lesson');
  const field = screen.getByLabelText('New name for Weekly lesson');
  fireEvent.change(field, { target: { value: 'Never mind' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  await settle();
  expect(saved()[0]!.name).toBe('Weekly lesson');
  await click('Rename Weekly lesson');
  fireEvent.change(screen.getByLabelText('New name for Weekly lesson'), {
    target: { value: 'Monday lesson' },
  });
  fireEvent.keyDown(screen.getByLabelText('New name for Weekly lesson'), { key: 'Enter' });
  await settle();
  expect(saved()[0]!.name).toBe('Monday lesson');

  fireEvent.click(within(screen.getByRole('region', { name: 'Page size' })).getByText('1920×1080'));
  await saveAs('monday lesson');
  expect(saved()).toHaveLength(2);
  expect(saved()[0]!.look.size).toBe('1080p');
  await click(/^Undo the change to/);
  expect(saved()[0]!.look.size).toBe('fit');

  await click('Delete Monday lesson');
  expect(saved().map(({ name }) => name)).toEqual(['Live demo']);
  await click('Rename Live demo');
  const other = screen.getByLabelText('New name for Live demo');
  fireEvent.change(other, { target: { value: 'Demo day' } });
  fireEvent.keyDown(other, { key: 'Enter' });
  await settle();
  await click('Bring back Monday lesson');
  expect(saved().map(({ name }) => name)).toEqual(['Monday lesson', 'Demo day']);
});

test('a setup that could not be put in place does not say that it was', async () => {
  await openLayout();
  arrangeFails = true;
  await click('Product demo');
  expect(screen.queryByText('Product demo is in place.')).toBeNull();
  expect(screen.getByText('This screen is too small.')).toBeTruthy();
  arrangeFails = false;
  await click('Product demo');
  expect(screen.getByText('Product demo is in place.')).toBeTruthy();
});

test('without a page, a setup waits but can still be saved', async () => {
  state = { ...state, target: null };
  await openLayout();
  expect(button('Code lesson').hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('Open the web page you will record, then pick a setup.')).toBeTruthy();
  await saveAs('Desk');
  expect(saved()).toHaveLength(1);
});

test('a saved setup is rebuilt from values the dock knows', () => {
  const [fixed, ...rest] = readSetups([
    { id: 'a', name: ' A  b ', look: { edge: 'middle', size: '8k', countIn: 4, pointer: 9 } },
    { id: 'a', name: 'Twice' },
    { id: 'b', name: '' },
    'nothing',
  ]);
  expect(rest).toEqual([]);
  expect(fixed!.name).toBe('A b');
  expect(sameLook(fixed!.look, READY_SETUPS.at(-1)!.look)).toBe(true);
  expect(readSetups('x')).toEqual([]);
});

test('each ready setup differs from the others and says what it does', () => {
  const lines = READY_SETUPS.map(({ look }) => describeLook(look));
  expect(new Set(lines).size).toBe(READY_SETUPS.length);
  expect(lines[0]).toBe(
    '1920×1080, no tabs, round camera, 1.5× pointer, 3 s count-in, dock on the left',
  );
});
