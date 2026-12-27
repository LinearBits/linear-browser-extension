// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useDockCamera } from './useDockCamera';

class FakeConnection extends EventTarget {
  static made: FakeConnection[] = [];
  connectionState = 'new';
  iceGatheringState = 'complete';
  localDescription: { sdp: string } | null = null;
  remote: unknown = null;
  tracks: unknown[] = [];
  closed = false;
  constructor() {
    super();
    FakeConnection.made.push(this);
  }
  addTrack(track: unknown) {
    this.tracks.push(track);
    return {
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async () => {},
    };
  }
  async createOffer() {
    return { type: 'offer', sdp: `offer ${FakeConnection.made.length}` };
  }
  async setLocalDescription(description: { sdp: string }) {
    this.localDescription = description;
  }
  async setRemoteDescription(description: unknown) {
    this.remote = description;
  }
  close() {
    this.closed = true;
    this.connectionState = 'closed';
  }
  become(state: string) {
    this.connectionState = state;
    this.dispatchEvent(new Event('connectionstatechange'));
  }
}

let listeners: Set<(message: unknown) => void>;
let track: EventTarget & { stop: ReturnType<typeof vi.fn> };
let getUserMedia: ReturnType<typeof vi.fn>;
const listen = (listener: (message: unknown) => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const want = (peer: string) =>
  act(async () => {
    for (const listener of listeners) listener({ type: 'camera', op: 'want', peer });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
const settle = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

beforeEach(() => {
  FakeConnection.made = [];
  listeners = new Set();
  track = Object.assign(new EventTarget(), { stop: vi.fn() });
  getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
  vi.stubGlobal('RTCPeerConnection', FakeConnection);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('the dock opens the camera and offers the picture to each frame that asks', async () => {
  const action = vi.fn(async (_name: string, extra?: Record<string, unknown>) => ({
    ok: true,
    sdp: `answer to ${String(extra?.sdp)}`,
  }));
  const { result, rerender } = renderHook(({ on }) => useDockCamera({ on, action, listen }), {
    initialProps: { on: false },
  });
  expect(result.current).toBe('off');
  expect(getUserMedia).not.toHaveBeenCalled();

  rerender({ on: true });
  expect(result.current).toBe('starting');
  await settle();
  expect(result.current).toBe('live');
  expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));

  await want('frame-a');
  expect(action).toHaveBeenCalledWith('kit:camera-offer', { peer: 'frame-a', sdp: 'offer 1' });
  const first = FakeConnection.made[0]!;
  expect(first.tracks).toEqual([track]);
  expect(first.remote).toEqual({ type: 'answer', sdp: 'answer to offer 1' });

  // The frame keeps asking until the picture arrives: one link is enough.
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(1);
  // Still asking four seconds on means that link is stuck: it is replaced, not waited for.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 4100);
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(2);
  expect(first.closed).toBe(true);
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(2);
  clock.mockRestore();

  // The page moved on: its new frame gets a link of its own, and a lost one is made again.
  await want('frame-b');
  expect(FakeConnection.made).toHaveLength(3);
  const second = FakeConnection.made[1]!;
  act(() => second.become('failed'));
  expect(second.closed).toBe(true);
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(4);

  rerender({ on: false });
  expect(result.current).toBe('off');
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(FakeConnection.made.every((connection) => connection.closed)).toBe(true);
  expect(listeners.size).toBe(0);
});

test('a frame whose offer gets no answer is dropped, so it can ask again', async () => {
  const action = vi.fn(async () => ({ ok: false }));
  renderHook(() => useDockCamera({ on: true, action, listen }));
  await settle();
  await want('frame-a');
  expect(FakeConnection.made[0]!.closed).toBe(true);
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(2);
});

test('a blocked or missing camera is reported, and no frame is offered anything', async () => {
  const action = vi.fn(async () => ({ ok: true }));
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
  const blocked = renderHook(() => useDockCamera({ on: true, action, listen }));
  await settle();
  expect(blocked.result.current).toBe('blocked');
  expect(action).toHaveBeenCalledWith('kit:camera-fault', { fault: 'blocked' });
  await want('frame-a');
  expect(FakeConnection.made).toHaveLength(0);
  blocked.unmount();

  getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotFoundError' }));
  const missing = renderHook(() => useDockCamera({ on: true, action, listen }));
  await settle();
  expect(missing.result.current).toBe('missing');
  expect(action).toHaveBeenLastCalledWith('kit:camera-fault', { fault: 'missing' });
});

test('a camera another app holds, or one that is unplugged, is named as that', async () => {
  const action = vi.fn(async () => ({ ok: true }));
  getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotReadableError' }));
  const busy = renderHook(() => useDockCamera({ on: true, action, listen }));
  await settle();
  expect(busy.result.current).toBe('busy');
  expect(action).toHaveBeenCalledWith('kit:camera-fault', { fault: 'busy' });
  busy.unmount();

  const lost = renderHook(() => useDockCamera({ on: true, action, listen }));
  await settle();
  expect(lost.result.current).toBe('live');
  act(() => void track.dispatchEvent(new Event('ended')));
  expect(lost.result.current).toBe('lost');
  expect(action).toHaveBeenLastCalledWith('kit:camera-fault', { fault: 'lost' });
  lost.unmount();
  track.dispatchEvent(new Event('ended'));
  expect(action).toHaveBeenCalledTimes(2);
});

test('a camera that opens after the bubble was switched off is closed at once', async () => {
  let open: (stream: unknown) => void = () => {};
  getUserMedia.mockReturnValueOnce(new Promise((resolve) => (open = resolve)));
  const { rerender } = renderHook(
    ({ on }) => useDockCamera({ on, action: vi.fn(async () => ({ ok: true })), listen }),
    { initialProps: { on: true } },
  );
  rerender({ on: false });
  await act(async () => {
    open({ getTracks: () => [track] });
    await Promise.resolve();
  });
  expect(track.stop).toHaveBeenCalledTimes(1);
});
