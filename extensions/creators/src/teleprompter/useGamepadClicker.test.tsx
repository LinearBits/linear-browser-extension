// @vitest-environment happy-dom
import { act, useCallback, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGamepadClicker } from './useGamepadClicker';

let root: Root;
let buttons: { pressed: boolean }[];
let pads: Array<{ buttons: { pressed: boolean }[] } | null>;
const press = (pressed: boolean) => {
  buttons[0]!.pressed = pressed;
};
let playing: boolean;

function Probe() {
  const [isPlaying, setIsPlaying] = useState(false);
  playing = isPlaying;
  // Like the teleprompter's own handler: its identity changes with the state it flips.
  const togglePlayback = useCallback(() => setIsPlaying(!isPlaying), [isPlaying]);
  useGamepadClicker(true, { togglePlayback, stepLine: () => {}, markRetake: () => {} });
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  pads = [{ buttons }];
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => pads,
  });
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a held button toggles playback once, even though the toggle re-renders the prompter', async () => {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
  press(true);
  await act(async () => vi.advanceTimersByTime(120));
  expect(playing).toBe(true);
  await act(async () => vi.advanceTimersByTime(480));
  expect(playing).toBe(true);
  press(false);
  await act(async () => vi.advanceTimersByTime(120));
  press(true);
  await act(async () => vi.advanceTimersByTime(120));
  expect(playing).toBe(false);
});

test('accepts the clicker after a gamepad at an earlier index disconnects', async () => {
  pads = [null, { buttons }];
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
  press(true);
  await act(async () => vi.advanceTimersByTime(120));
  expect(playing).toBe(true);
});

test('accepts a mapped click while an unrelated button is held', async () => {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
  buttons[11]!.pressed = true;
  await act(async () => vi.advanceTimersByTime(120));
  expect(playing).toBe(false);
  press(true);
  await act(async () => vi.advanceTimersByTime(120));
  expect(playing).toBe(true);
});
