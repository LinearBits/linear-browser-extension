// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { useDockMicrophone } from './useDockMicrophone';

let root: Root;
let meter: ReturnType<typeof useDockMicrophone>;
const errors = vi.fn();
function Probe() {
  meter = useDockMicrophone(errors);
  return null;
}
async function mount(getUserMedia: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
}
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  vi.unstubAllGlobals();
  errors.mockClear();
});

test('coalesces repeated starts and releases a late permission stream after stop', async () => {
  let resolve!: (value: MediaStream) => void;
  const request = vi.fn(
    () =>
      new Promise<MediaStream>((done) => {
        resolve = done;
      }),
  );
  const stop = vi.fn();
  await mount(request);
  let first!: Promise<void>;
  await act(async () => {
    first = meter.startMic();
    void meter.startMic();
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(meter.starting).toBe(true);
  await act(async () => meter.stopMic());
  await act(async () => {
    resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await first;
  });
  expect(stop).toHaveBeenCalledOnce();
  expect(meter.active).toBe(false);
  expect(meter.starting).toBe(false);
});

test('releases microphone tracks if audio initialization fails and permits retry', async () => {
  const stop = vi.fn();
  const request = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        throw new Error('No audio device');
      }
    },
  );
  await mount(request);
  await act(async () => meter.startMic());
  expect(stop).toHaveBeenCalledOnce();
  expect(errors).toHaveBeenCalledWith(expect.stringContaining('Microphone unavailable'));
  expect(meter.starting).toBe(false);
  await act(async () => meter.startMic());
  expect(request).toHaveBeenCalledTimes(2);
});

test('stop releases the device and audio context after a successful start', async () => {
  const track = { enabled: true, stop: vi.fn(), addEventListener: vi.fn() };
  const close = vi.fn(async () => {});
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      close = close;
      createAnalyser = () => ({ fftSize: 0, frequencyBinCount: 2, getByteFrequencyData: () => {} });
      createMediaStreamSource = () => ({ connect: () => {} });
    },
  );
  await mount(vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })));
  await act(async () => meter.startMic());
  expect(meter.active).toBe(true);
  await act(async () => meter.toggleMute());
  expect(track.enabled).toBe(false);
  expect(meter.muted).toBe(true);
  await act(async () => meter.toggleMute());
  expect(track.enabled).toBe(true);
  await act(async () => meter.stopMic());
  expect(track.stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(meter.active).toBe(false);
});

test('publishes the meter level about ten times a second, not on every animation frame', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let tick = 0;
  const track = { enabled: true, stop: vi.fn(), addEventListener: vi.fn() };
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = async () => {};
      close = async () => {};
      createAnalyser = () => ({
        fftSize: 0,
        frequencyBinCount: 2,
        getByteFrequencyData: (data: Uint8Array) => data.fill((tick += 3) % 128),
      });
      createMediaStreamSource = () => ({ connect: () => {} });
    },
  );
  let renders = 0;
  function Counter() {
    renders += 1;
    meter = useDockMicrophone(errors);
    return null;
  }
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }),
    },
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Counter />));
  await act(async () => meter.startMic());
  const before = renders;
  const start = performance.now();
  for (let i = 1; i <= 60; i += 1) {
    await act(async () => {
      frames.shift()?.(start + i * 16.7);
    });
  }
  expect(renders - before).toBeLessThanOrEqual(11);
  expect(meter.level).toBeGreaterThan(0);
});
