// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PrompterSurface } from './PrompterSurface';
import { usePrompterScripts } from './prompterSession';

let stored: Record<string, unknown>;
let saves: Array<{ script: Record<string, unknown>; patch?: Record<string, unknown> }>;

beforeEach(() => {
  stored = { captureScriptsV2Migrated: true };
  saves = [];
  localStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async () => ({ ...stored }),
        set: async (values: Record<string, unknown>) => void Object.assign(stored, values),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {
      sendMessage: vi.fn(async (message: { type: string } & (typeof saves)[number]) => {
        if (message.type === 'save-prompter-script') saves.push(message);
        return { ok: true };
      }),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Harness() {
  return <PrompterSurface session={usePrompterScripts()} onClose={() => {}} />;
}

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const press = (key: string) => act(async () => void fireEvent.keyDown(window, { key }));
const field = () => screen.getByRole('textbox', { name: 'Script or points' });
const lead = () => document.querySelector('.pt-group.is-active .pt-lead')?.textContent;

async function open(text: string, button: RegExp) {
  render(<Harness />);
  await settle();
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: button }));
  await settle();
}

const OUTLINE = '# Open\n- Hook\n  = 3 steps\n- Promise\n# Close\n- Goodbye';

test('an outline opens in Points, and Space moves through it to the end', async () => {
  await open(OUTLINE, /Speak from points/);
  expect(stored['capturePrompterView']).toBe('points');
  expect(lead()).toBe('Hook');
  expect(screen.getByRole('list', { name: 'Facts' }).textContent).toBe('3 steps');

  await press(' '); // starts the clock
  expect(lead()).toBe('Hook');
  await press(' ');
  expect(lead()).toBe('Promise');
  await press(']');
  expect(lead()).toBe('Goodbye');
  await press(' ');
  const finish = screen.getByText('Not said yet: 1').parentElement!;
  fireEvent.click(within(finish).getByRole('button', { name: 'Promise' }));
  expect(lead()).toBe('Promise');
});

test('a line added while speaking is saved under the point, in the points and in the script', async () => {
  await open(OUTLINE, /Speak from points/);
  await press('a');
  const input = screen.getByRole('textbox', { name: 'Add your take' });
  fireEvent.change(input, { target: { value: 'I got this wrong once' } });
  await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }));
  expect(document.querySelector('.pt-item.is-own')?.textContent).toBe('I got this wrong once');
  // Leaving the view saves at once, without waiting for the typing pause.
  await press('n');
  const patch = saves.at(-1)?.patch;
  expect(patch?.['points']).toContain('  = 3 steps\n  ~ I got this wrong once\n- Promise');
  expect(patch?.['transcript']).toContain('- I got this wrong once');
});

test('a pasted script can be read in full or as points, and keeps the place between them', async () => {
  await open(
    'Chapter 1: Trick\nSolve Two Sum in one pass.\nChapter 2: Why\nThe order matters here.',
    /Read every word/,
  );
  expect(screen.queryByTestId('points-prompter')).toBeNull();
  expect(document.querySelector('.yt-tp-play-btn')).toBeTruthy();

  await press('n');
  expect(lead()).toBe('Solve Two Sum in one pass');
  await press(']');
  expect(lead()).toBe('The order matters here');
  fireEvent.click(screen.getByRole('button', { name: 'Script' }));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Points' }));
  await settle();
  expect(lead()).toBe('The order matters here');
  expect(saves.every(({ patch }) => !patch || !('points' in patch))).toBe(true);
});

test('editing made points leaves the script alone, and they can be made again from it', async () => {
  const transcript = 'Chapter 1: Trick\nSolve Two Sum in one pass.';
  await open(transcript, /Turn into points/);
  await press('e');
  const row = screen.getByDisplayValue('Solve Two Sum in one pass');
  fireEvent.change(row, { target: { value: 'One pass is enough' } });
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await settle();
  expect(lead()).toBe('One pass is enough');
  expect(saves.at(-1)?.patch).toEqual({ points: '# Trick\n- One pass is enough' });

  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remake from script' }));
  await settle();
  expect(lead()).toBe('Solve Two Sum in one pass');
  expect(saves.at(-1)?.patch).toEqual({ points: '' });
});

test('by voice, points tick off as they are said and the next one brings itself up', async () => {
  type Result = {
    resultIndex: number;
    results: Array<{ isFinal: boolean; 0: { transcript: string } }>;
  };
  let hear!: (event: Result) => void;
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      onstart?: () => void;
      onresult?: (event: Result) => void;
      start() {
        hear = (event) => this.onresult?.(event);
        this.onstart?.();
      }
      stop() {}
    },
  );
  const results: Result['results'] = [];
  const say = (transcript: string) =>
    act(async () => {
      results.push({ isFinal: true, 0: { transcript } });
      hear({ resultIndex: results.length - 1, results });
    });

  await open(
    '# Trick\n- Solve Two Sum in one pass\n  - Ask the map before you store\n- Order matters because numbers repeat',
    /Speak from points/,
  );
  await press('v');
  expect(document.querySelector('.is-voice-listening')).toBeTruthy();

  await say('we can solve two sum in just one pass');
  await say('let me tell you a story about my dog');
  expect(lead()).toBe('Solve Two Sum in one pass');
  expect(
    screen.getByRole('button', { name: 'Ask the map before you store', pressed: false }),
  ).toBeTruthy();
  await say('you ask the map and then store');
  expect(
    screen.getByRole('button', { name: 'Ask the map before you store', pressed: true }),
  ).toBeTruthy();
  await say('and the order matters since numbers can repeat');
  expect(lead()).toBe('Order matters because numbers repeat');
  // Hearing it is what moved here, so it counts as said.
  expect(document.querySelector('.pt-group.is-active')?.classList.contains('is-said')).toBe(true);
});

test('a script without chapters keeps its points as points', async () => {
  await open(
    'Most people write the double loop first, because it is the obvious way to do it. The map remembers what you saw.',
    /Turn into points/,
  );
  expect(lead()).toBe('Most people write the double loop first');
  expect(document.querySelector('.pt-idea')).toBeNull();
});

test('a line still being typed is kept when the prompter moves on', async () => {
  await open(OUTLINE, /Speak from points/);
  await press(' ');
  await press('a');
  fireEvent.change(screen.getByRole('textbox', { name: 'Add your take' }), {
    target: { value: 'Half a story' },
  });
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Next' })));
  expect(lead()).toBe('Promise');
  expect(screen.queryByRole('textbox', { name: 'Add your take' })).toBeNull();
  await press('n');
  expect(saves.at(-1)?.patch?.['points']).toContain('  = 3 steps\n  ~ Half a story\n- Promise');
});

test('a held key moves one point only', async () => {
  await open(OUTLINE, /Speak from points/);
  await press(' ');
  await press(' ');
  for (let i = 0; i < 5; i += 1)
    await act(async () => void fireEvent.keyDown(window, { key: ' ', repeat: true }));
  expect(lead()).toBe('Promise');
});

test('an emptied outline stays empty while it is rewritten, and Done brings the last one back', async () => {
  await open('- Only point\n- Other', /Speak from points/);
  await press('e');
  for (const text of ['Only point', 'Other'])
    fireEvent.change(screen.getByDisplayValue(text), { target: { value: '' } });
  await act(async () => void (await new Promise((done) => setTimeout(done, 450))));
  expect(screen.queryByDisplayValue('Only point')).toBeNull();
  expect(saves.some(({ patch }) => patch?.['points'] === '')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await settle();
  expect(lead()).toBe('Only point');
});

test('one recorder outlives a change of script', async () => {
  const added = vi.spyOn(window, 'addEventListener');
  const removed = vi.spyOn(window, 'removeEventListener');
  await open(OUTLINE, /Speak from points/);
  fireEvent.change(screen.getByRole('combobox', { name: 'Prompter script' }), {
    target: { value: 'action:new' },
  });
  fireEvent.change(field(), { target: { value: '- Second script\n- More' } });
  fireEvent.click(screen.getByRole('button', { name: /Speak from points/ }));
  await settle();
  expect(lead()).toBe('Second script');
  // The recorder mounts before any script, so the first pagehide listener is its own. It lets go
  // of it only when it unmounts, which ends a recording.
  const recorder = added.mock.calls.find(([type]) => type === 'pagehide')?.[1];
  expect(recorder).toBeTypeOf('function');
  expect(removed.mock.calls.filter(([, listener]) => listener === recorder)).toEqual([]);
});

test('a save that fails is shown in the prompter itself, pinned or not', async () => {
  await open('# Trick\n- Solve it in one pass\n- Order matters', /Speak from points/);
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ ok: false } as never);
  await press('a');
  const input = screen.getByRole('textbox', { name: 'Add your take' });
  fireEvent.change(input, { target: { value: 'One more thing' } });
  await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }));
  await press('n');
  await settle();
  expect(screen.getByRole('alert').textContent).toMatch(/could not save/);
});

test('rapid retake and golden marks in Points view keep both markers', async () => {
  await open(OUTLINE, /Speak from points/);
  await act(async () => {
    fireEvent.keyDown(window, { key: 'r' });
    fireEvent.keyDown(window, { key: 'g' });
  });
  await settle();
  const saved = saves.at(-1)?.patch?.['retakes'] as Array<{ kind?: string }>;
  expect(saved.map((item) => item.kind)).toEqual(['retake', 'golden']);
});

test('Escape after clearing an existing outline restores the last saved points instead of closing', async () => {
  const onClose = vi.fn();
  function ClosableHarness() {
    return <PrompterSurface session={usePrompterScripts()} onClose={onClose} />;
  }
  render(<ClosableHarness />);
  await settle();
  fireEvent.change(field(), { target: { value: '- Only point\n- Other' } });
  fireEvent.click(screen.getByRole('button', { name: /Speak from points/ }));
  await settle();
  await press('e');
  for (const text of ['Only point', 'Other'])
    fireEvent.change(screen.getByDisplayValue(text), { target: { value: '' } });
  await press('Escape');
  await settle();
  expect(onClose).not.toHaveBeenCalled();
  expect(lead()).toBe('Only point');
});

test('Remake from script within 400ms of an edit discards the pending edit', async () => {
  const transcript = 'Chapter 1: Trick\nSolve Two Sum in one pass.';
  await open(transcript, /Turn into points/);
  await press('e');
  const row = screen.getByDisplayValue('Solve Two Sum in one pass');
  fireEvent.change(row, { target: { value: 'Saved edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await settle();
  // Queue another edit and immediately remake before the 400ms save timer fires.
  await press('e');
  fireEvent.change(screen.getByDisplayValue('Saved edit'), { target: { value: 'Pending edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remake from script' }));
  await act(async () => void (await new Promise((done) => setTimeout(done, 450))));
  expect(lead()).toBe('Solve Two Sum in one pass');
  expect(saves.at(-1)?.patch).toEqual({ points: '' });
});
