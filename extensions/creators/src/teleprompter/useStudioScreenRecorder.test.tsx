// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useStudioScreenRecorder } from './useStudioScreenRecorder';

const createRecorder = vi.fn();

beforeEach(() => {
  createRecorder.mockReset();
  vi.stubGlobal('MediaRecorder', createRecorder);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function screenTrack() {
  const track = {
    readyState: 'live',
    stop: vi.fn(),
    getSettings: () => ({ displaySurface: 'browser' }),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
    getAudioTracks: () => [],
  } as unknown as MediaStream;
  return { track, stream };
}

test('coalesces start commands before the browser picker resolves', async () => {
  const choice = deferred<MediaStream>();
  const getDisplayMedia = vi.fn(() => choice.promise);
  const captureWindow = { navigator: { mediaDevices: { getDisplayMedia } } } as unknown as Window;
  const { result } = renderHook(() => useStudioScreenRecorder('Demo'));

  await act(async () => {
    const first = result.current.begin(captureWindow, false);
    await expect(result.current.begin(captureWindow, false)).resolves.toBe(false);
    expect(getDisplayMedia).toHaveBeenCalledOnce();
    choice.reject(new DOMException('Cancelled', 'NotAllowedError'));
    await expect(first).resolves.toBe(false);
  });

  expect(result.current.status).toBe('idle');
  expect(result.current.error).toBeNull();
});

test('recovers the captured video when the browser refuses to stop the recorder', async () => {
  const video = Object.assign(new EventTarget(), {
    readyState: 'live', stop: vi.fn(), getSettings: () => ({ displaySurface: 'browser' }),
  });
  const stream = { getTracks: () => [video], getVideoTracks: () => [video], getAudioTracks: () => [] };
  const recorder = Object.assign(new EventTarget(), {
    mimeType: 'video/webm', state: 'recording', start: vi.fn(), stop: vi.fn(() => {
      throw new DOMException('The recording can no longer stop normally', 'InvalidStateError');
    }),
  });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported() { return true; }
    constructor() { return recorder; }
  });
  const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recovered-clip');
  const startDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const captureWindow = { navigator: { mediaDevices: { getDisplayMedia: async () => stream } } } as unknown as Window;
  const { result, unmount } = renderHook(() => useStudioScreenRecorder('Demo'));

  await act(async () => { await expect(result.current.begin(captureWindow, false)).resolves.toBe(true); });
  recorder.dispatchEvent(Object.assign(new Event('dataavailable'), {
    data: new Blob(['already captured video'], { type: 'video/webm' }),
  }));
  act(() => result.current.stop());

  expect(result.current.status).toBe('ready');
  expect(result.current.hasClip).toBe(true);
  expect(video.stop).toHaveBeenCalledOnce();
  expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ size: 22 }));
  expect(startDownload).toHaveBeenCalledOnce();
  unmount();
  createObjectURL.mockRestore();
  startDownload.mockRestore();
});

test('releases capture if sharing ends while the prompter moves to another window', async () => {
  const { track, stream } = screenTrack();
  const getDisplayMedia = vi.fn(async () => stream);
  const captureWindow = { navigator: { mediaDevices: { getDisplayMedia } } } as unknown as Window;
  const { result } = renderHook(() => useStudioScreenRecorder('Demo'));

  await act(async () => {
    const started = await result.current.begin(captureWindow, false, () => {
      track.readyState = 'ended';
    });
    expect(started).toBe(false);
  });

  expect(createRecorder).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(result.current.error).toBe('The selected screen stopped sharing.');
});

test('releases screen sharing immediately on unmount while microphone access is pending', async () => {
  const display = screenTrack();
  const microphone = screenTrack();
  const permission = deferred<MediaStream>();
  const getDisplayMedia = vi.fn(async () => display.stream);
  const getUserMedia = vi.fn(() => permission.promise);
  const captureWindow = {
    navigator: { mediaDevices: { getDisplayMedia, getUserMedia } },
  } as unknown as Window;
  const { result, unmount } = renderHook(() => useStudioScreenRecorder('Demo'));
  let starting!: Promise<boolean>;

  await act(async () => {
    starting = result.current.begin(captureWindow, true);
  });
  expect(getUserMedia).toHaveBeenCalledOnce();
  unmount();
  expect(display.track.stop).toHaveBeenCalledOnce();

  permission.resolve(microphone.stream);
  await expect(starting).resolves.toBe(false);
  expect(microphone.track.stop).toHaveBeenCalledOnce();
});

test.each([true, false])('F076: releases tracks and recovers after an error with a final recorder chunk: %s', async (hasFinalChunk) => {
  const displayVideo = Object.assign(new EventTarget(), {
    readyState: 'live',
    stop: vi.fn(),
    getSettings: () => ({ displaySurface: 'browser' }),
  });
  const displayAudio = { readyState: 'live', stop: vi.fn() };
  const micAudio = Object.assign(new EventTarget(), { readyState: 'live', stop: vi.fn() });
  const mixedAudio = { readyState: 'live', stop: vi.fn() };
  const mixedStream = {
    getTracks: () => [mixedAudio],
    getAudioTracks: () => [mixedAudio],
  };
  const resume = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  class FakeAudioContext {
    state = 'suspended';
    resume = resume;
    close = close;
    createMediaStreamDestination() {
      return { stream: mixedStream };
    }
    createMediaStreamSource() {
      return { connect: vi.fn() };
    }
  }
  const createdStreams: Array<{ tracks: Array<{ stop: ReturnType<typeof vi.fn> }> }> = [];
  vi.stubGlobal(
    'MediaStream',
    class {
      tracks: Array<{ stop: ReturnType<typeof vi.fn> }>;
      constructor(tracks: Array<{ stop: ReturnType<typeof vi.fn> }> = []) {
        this.tracks = tracks;
        createdStreams.push(this);
      }
      getTracks() {
        return this.tracks;
      }
    },
  );
  let activeRecorder!: EventTarget & {
    mimeType: string;
    state: string;
    stream: unknown;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };
  vi.stubGlobal(
    'MediaRecorder',
    class {
      static isTypeSupported() {
        return true;
      }
      constructor(stream: unknown) {
        activeRecorder = Object.assign(new EventTarget(), {
          mimeType: 'video/webm',
          state: 'recording',
          stream,
          start: vi.fn(),
          stop: vi.fn(),
        });
        return activeRecorder;
      }
    },
  );
  const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mixed-clip');
  const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const startDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  const captureWindow = {
    AudioContext: FakeAudioContext,
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => ({
          getTracks: () => [displayVideo, displayAudio],
          getVideoTracks: () => [displayVideo],
          getAudioTracks: () => [displayAudio],
        }),
        getUserMedia: async () => ({
          getTracks: () => [micAudio],
          getAudioTracks: () => [micAudio],
        }),
      },
    },
  } as unknown as Window;

  try {
    const { result, unmount } = renderHook(() => useStudioScreenRecorder('Mix'));
    await act(async () => {
      await expect(result.current.begin(captureWindow, true)).resolves.toBe(true);
    });
    expect(resume).toHaveBeenCalledOnce();

    // Error event must finish cleanly without wedging sessionRef and must stop mixed tracks.
    activeRecorder.dispatchEvent(
      Object.assign(new Event('dataavailable'), {
        data: new Blob(['partial'], { type: 'video/webm' }),
      }),
    );
    await act(async () => {
      activeRecorder.state = 'inactive';
      activeRecorder.dispatchEvent(new Event('error'));
      if (hasFinalChunk) {
        activeRecorder.dispatchEvent(
          Object.assign(new Event('dataavailable'), {
            data: new Blob([' tail'], { type: 'video/webm' }),
          }),
        );
        activeRecorder.dispatchEvent(new Event('stop'));
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    });
    expect(result.current.status).toBe('ready');
    expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ size: hasFinalChunk ? 12 : 7 }));
    expect(startDownload).toHaveBeenCalledOnce();
    expect(mixedAudio.stop).toHaveBeenCalled();
    expect(displayVideo.stop).toHaveBeenCalled();
    expect(micAudio.stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();

    // Pending blob URL is revoked immediately on pagehide.
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mixed-clip');

    // Because sessionRef cleared on error, starting a new recording is not wedged, and
    // unmounting synchronously stops live streams even if recorder.stop() does not fire 'stop'.
    displayVideo.stop.mockClear();
    mixedAudio.stop.mockClear();
    await act(async () => {
      await expect(result.current.begin(captureWindow, true)).resolves.toBe(true);
    });
    unmount();
    expect(displayVideo.stop).toHaveBeenCalled();
    expect(mixedAudio.stop).toHaveBeenCalled();
  } finally {
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
    startDownload.mockRestore();
  }
});

test('a microphone that stops mid-take is reported, and closing the window asks first', async () => {
  const track = () =>
    Object.assign(new EventTarget(), {
      readyState: 'live',
      stop: vi.fn(),
      getSettings: () => ({ displaySurface: 'browser' }),
    });
  const video = track();
  const mic = track();
  const display = { getTracks: () => [video], getVideoTracks: () => [video], getAudioTracks: () => [] };
  const microphone = { getTracks: () => [mic], getAudioTracks: () => [mic] };
  const recorder = Object.assign(new EventTarget(), {
    mimeType: 'video/webm',
    state: 'recording',
    start: vi.fn(),
    stop: vi.fn(),
  });
  vi.stubGlobal('MediaStream', class {});
  vi.stubGlobal(
    'MediaRecorder',
    class {
      static isTypeSupported() {
        return true;
      }
      constructor() {
        return recorder;
      }
    },
  );
  const captureWindow = {
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => display,
        getUserMedia: async () => microphone,
      },
    },
  } as unknown as Window;
  const { result, unmount } = renderHook(() => useStudioScreenRecorder('Demo'));
  const leaving = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leaving()).toBe(false);
  await act(async () => void (await result.current.begin(captureWindow, true)));
  expect(result.current.status).toBe('recording');
  expect(leaving()).toBe(true);
  act(() => void mic.dispatchEvent(new Event('ended')));
  expect(result.current.error).toMatch(/microphone stopped/);
  unmount();
  expect(leaving()).toBe(false);
});
