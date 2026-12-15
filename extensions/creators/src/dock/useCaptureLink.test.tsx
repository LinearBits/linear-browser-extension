// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { useCaptureLink } from './useCaptureLink';

let root: Root;
let link: ReturnType<typeof useCaptureLink>;
const onError = vi.fn();

function Probe() {
  link = useCaptureLink(onError);
  return null;
}

function makePort() {
  let messageListener: (message: unknown) => void;
  let disconnectListener: () => void;
  return {
    postMessage: vi.fn(),
    disconnect: vi.fn(() => disconnectListener()),
    onMessage: {
      addListener(listener: (message: unknown) => void) {
        messageListener = listener;
      },
    },
    onDisconnect: {
      addListener(listener: () => void) {
        disconnectListener = listener;
      },
    },
    receive: (message: unknown) => messageListener(message),
    drop: () => disconnectListener(),
  };
}

async function mount(connect: ReturnType<typeof vi.fn>) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', { runtime: { connect } });
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  onError.mockClear();
});

test('replays remaining dock commands in order when a reconnect fails partway', async () => {
  const original = makePort();
  const interrupted = makePort();
  const recovered = makePort();
  interrupted.postMessage.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
    throw new Error('disconnected during replay');
  });

  const connect = vi.fn()
    .mockReturnValueOnce(original)
    .mockReturnValueOnce(interrupted)
    .mockReturnValueOnce(recovered);
  await mount(connect);
  await act(async () => original.drop());
  link.send({ type: 'undo' });
  link.send({ type: 'redo' });
  link.send({ type: 'clear' });
  link.tell({ pinned: true });

  await act(async () => vi.advanceTimersByTime(250));
  expect(interrupted.disconnect).toHaveBeenCalledOnce();
  expect(interrupted.postMessage.mock.calls).toEqual([
    [{ type: 'command', command: { type: 'undo' } }],
    [{ type: 'command', command: { type: 'redo' } }],
  ]);
  await act(async () => vi.advanceTimersByTime(250));
  expect(recovered.postMessage.mock.calls).toEqual([
    [{ type: 'command', command: { type: 'redo' } }],
    [{ type: 'command', command: { type: 'clear' } }],
    [{ type: 'facts', pinned: true }],
  ]);

  await act(async () => {
    recovered.receive({ type: 'state', prompterOpen: true });
    original.receive({ type: 'state', prompterOpen: false });
    interrupted.drop();
    vi.advanceTimersByTime(250);
  });
  expect(link.connected).toBe(true);
  expect(link.prompterOpen).toBe(true);
  expect(connect).toHaveBeenCalledTimes(3);
});

test('recovers when Chrome transiently refuses to open the dock port', async () => {
  const recovered = makePort();
  const connect = vi.fn().mockImplementationOnce(() => {
    throw new Error('runtime temporarily unavailable');
  }).mockReturnValueOnce(recovered);
  await mount(connect);
  link.send({ type: 'undo' });

  await act(async () => vi.advanceTimersByTime(250));
  expect(recovered.postMessage).toHaveBeenCalledWith({ type: 'command', command: { type: 'undo' } });
});
