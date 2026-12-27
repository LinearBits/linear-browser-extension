import { useCallback, useEffect, useRef, useState } from 'react';

type RecorderStatus = 'idle' | 'choosing' | 'recording' | 'paused' | 'saving' | 'ready';
type DisplaySurface = 'browser' | 'window' | 'monitor' | null;

interface RecordingSession {
  recorder: MediaRecorder;
  finish: () => void;
  stopStreams: () => void;
}

interface RecordedClip {
  url: string;
  fileName: string;
}

function stopTracks(stream: MediaStream | null | undefined): void {
  if (typeof stream?.getTracks !== 'function') return;
  stream.getTracks().forEach((track) => track.stop());
}

function recordingFileName(blob: Blob, title: string): string {
  const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const safeTitle =
    title
      .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'recording';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${safeTitle}-${stamp}.${extension}`;
}

function saveRecording(clip: RecordedClip): void {
  const link = document.createElement('a');
  link.href = clip.url;
  link.download = clip.fileName;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export function useStudioScreenRecorder(title: string) {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [surface, setSurface] = useState<DisplaySurface>(null);
  const [error, setError] = useState<string | null>(null);
  const [clip, setClipState] = useState<RecordedClip | null>(null);
  const clipRef = useRef<RecordedClip | null>(null);
  const pendingUrlsRef = useRef<Map<string, number>>(new Map());
  const sessionRef = useRef<RecordingSession | null>(null);
  const captureSetupRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const startedAtRef = useRef(0);
  const pausedAtRef = useRef(0);
  const pausedMsRef = useRef(0);

  // A download started from this URL may still be reading it, so release waits unless
  // the window hides or the hook unmounts, which revokes all pending URLs immediately.
  const scheduleReleaseClipUrl = useCallback((url: string) => {
    const existing = pendingUrlsRef.current.get(url);
    if (existing !== undefined) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      pendingUrlsRef.current.delete(url);
      URL.revokeObjectURL(url);
    }, 60_000);
    pendingUrlsRef.current.set(url, timer);
  }, []);

  const revokeAllClipUrls = useCallback(() => {
    for (const [url, timer] of pendingUrlsRef.current) {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    pendingUrlsRef.current.clear();
    if (clipRef.current) {
      URL.revokeObjectURL(clipRef.current.url);
      clipRef.current = null;
    }
  }, []);

  const setClip = useCallback(
    (next: RecordedClip | null) => {
      if (clipRef.current && clipRef.current.url !== next?.url) {
        scheduleReleaseClipUrl(clipRef.current.url);
      }
      clipRef.current = next;
      setClipState(next);
    },
    [scheduleReleaseClipUrl],
  );

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session || session.recorder.state === 'inactive') return;
    if (mountedRef.current) setStatus('saving');
    try {
      session.recorder.stop();
    } catch {
      session.finish();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    window.addEventListener('pagehide', revokeAllClipUrls);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', revokeAllClipUrls);
      captureSetupRef.current?.abort();
      const activeSession = sessionRef.current;
      stop();
      // Synchronously release live capture tracks even when recorder.stop() settles asynchronously.
      activeSession?.stopStreams();
      revokeAllClipUrls();
    };
  }, [revokeAllClipUrls, stop]);

  // The take is only in memory until it is saved, so a closed window asks first.
  useEffect(() => {
    if (!['recording', 'paused', 'saving'].includes(status)) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [status]);

  useEffect(() => {
    if (status !== 'recording') return;
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAtRef.current - pausedMsRef.current) / 1000);
      setElapsed(seconds);
    }, 250);
    return () => window.clearInterval(timer);
  }, [status]);

  const begin = useCallback(
    async (
      captureWindow: Window,
      includeMicrophone: boolean,
      onSourceReady?: (surface: DisplaySurface) => Promise<void> | void,
    ) => {
      if (!mountedRef.current || captureSetupRef.current || sessionRef.current) return false;
      if (
        !captureWindow.navigator.mediaDevices?.getDisplayMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setError('Screen recording is unavailable in this browser.');
        return false;
      }
      const setup = new AbortController();
      captureSetupRef.current = setup;
      setError(null);
      setStatus('choosing');
      let display: MediaStream | null = null;
      let microphone: MediaStream | null = null;
      let mixedStream: MediaStream | null = null;
      let recorderStream: MediaStream | null = null;
      let audioContext: AudioContext | null = null;
      let requestingMicrophone = false;
      const releaseSetup = () => {
        stopTracks(recorderStream);
        stopTracks(mixedStream);
        stopTracks(display);
        stopTracks(microphone);
        void audioContext?.close().catch(() => undefined);
        recorderStream = null;
        mixedStream = null;
        display = null;
        microphone = null;
        audioContext = null;
      };
      setup.signal.addEventListener('abort', releaseSetup, { once: true });
      try {
        display = await captureWindow.navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        if (setup.signal.aborted) {
          releaseSetup();
          return false;
        }
        if (includeMicrophone) {
          requestingMicrophone = true;
          microphone = await captureWindow.navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          });
          requestingMicrophone = false;
        }
        if (setup.signal.aborted) {
          releaseSetup();
          return false;
        }
        const video = display.getVideoTracks()[0];
        if (!video || video.readyState === 'ended')
          throw new Error('The selected screen stopped sharing.');
        const displaySurface =
          (video.getSettings().displaySurface as DisplaySurface | undefined) ?? null;

        const audioTracks = [...display.getAudioTracks(), ...(microphone?.getAudioTracks() ?? [])];
        const tracks: MediaStreamTrack[] = [video];
        if (audioTracks.length === 1) tracks.push(audioTracks[0]!);
        if (audioTracks.length > 1) {
          const AudioContextClass =
            (captureWindow as Window & { AudioContext?: typeof AudioContext }).AudioContext ??
            AudioContext;
          audioContext = new AudioContextClass();
          if (audioContext.state === 'suspended') {
            await audioContext.resume();
          }
          if (setup.signal.aborted) {
            releaseSetup();
            return false;
          }
          const destination = audioContext.createMediaStreamDestination();
          mixedStream = destination.stream;
          for (const track of audioTracks) {
            audioContext.createMediaStreamSource(new MediaStream([track])).connect(destination);
          }
          tracks.push(...destination.stream.getAudioTracks());
        }
        await onSourceReady?.(displaySurface);
        if (setup.signal.aborted) {
          releaseSetup();
          return false;
        }
        if (display.getVideoTracks()[0]?.readyState !== 'live') {
          throw new Error('The selected screen stopped sharing.');
        }

        const mimeType = [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ].find((type) => MediaRecorder.isTypeSupported(type));
        recorderStream = new MediaStream(tracks);
        const recorder = new MediaRecorder(
          recorderStream,
          mimeType ? { mimeType } : undefined,
        );
        const chunks: Blob[] = [];
        const capturedDisplay = display;
        const capturedMicrophone = microphone;
        const capturedMixed = mixedStream;
        const capturedRecorderStream = recorderStream;
        const capturedAudioContext = audioContext;
        let streamsStopped = false;
        const stopSessionStreams = () => {
          if (streamsStopped) return;
          streamsStopped = true;
          stopTracks(capturedRecorderStream);
          stopTracks(recorder.stream);
          stopTracks(capturedMixed);
          stopTracks(capturedDisplay);
          stopTracks(capturedMicrophone);
          void capturedAudioContext?.close().catch(() => undefined);
        };
        recorder.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) chunks.push(event.data);
        });
        let finished = false;
        const finish = (fromError = false) => {
          if (finished) return;
          finished = true;
          if (sessionRef.current?.recorder === recorder) {
            sessionRef.current = null;
          }
          stopSessionStreams();
          if (chunks.length === 0) {
            if (mountedRef.current) {
              if (!fromError) setError('No video was captured. Try recording again.');
              setStatus('idle');
            }
            return;
          }
          const result = new Blob(chunks, {
            type: recorder.mimeType || chunks[0]?.type || 'video/webm',
          });
          chunks.length = 0;
          const recorded = {
            url: URL.createObjectURL(result),
            fileName: recordingFileName(result, title),
          };
          if (mountedRef.current) {
            setClip(recorded);
            setStatus('ready');
          } else {
            scheduleReleaseClipUrl(recorded.url);
          }
          try {
            saveRecording(recorded);
          } catch {
            if (mountedRef.current) setError('Automatic save failed. Use Save recording again.');
          }
        };
        recorder.addEventListener('stop', () => finish(false), { once: true });
        recorder.addEventListener(
          'error',
          () => {
            if (mountedRef.current) {
              setStatus('saving');
              setError('Recording stopped unexpectedly. The captured part will be saved.');
            }
            stopSessionStreams();
            // MediaRecorder delivers the final dataavailable and stop after error in the same task.
            window.setTimeout(() => finish(true), 0);
          },
          { once: true },
        );
        video.addEventListener('ended', stop, { once: true });
        capturedMicrophone?.getAudioTracks()[0]?.addEventListener(
          'ended',
          () => {
            if (mountedRef.current && !finished && !streamsStopped)
              setError('The microphone stopped. The recording goes on without your voice.');
          },
          { once: true },
        );
        sessionRef.current = {
          recorder,
          finish: () => finish(false),
          stopStreams: stopSessionStreams,
        };
        try {
          recorder.start(1000);
        } catch (startCause) {
          sessionRef.current = null;
          throw startCause;
        }
        startedAtRef.current = Date.now();
        pausedAtRef.current = 0;
        pausedMsRef.current = 0;
        setElapsed(0);
        setSurface(displaySurface);
        setClip(null);
        setStatus('recording');
        return true;
      } catch (cause) {
        releaseSetup();
        if (setup.signal.aborted) return false;
        setStatus('idle');
        if (
          cause instanceof DOMException &&
          cause.name === 'NotAllowedError' &&
          !requestingMicrophone
        )
          return false;
        setError(
          cause instanceof DOMException && cause.name === 'InvalidStateError'
            ? 'Chrome blocked capture from this window. Dock, start recording, then pop out.'
            : requestingMicrophone
              ? 'Microphone access failed. Turn off Mic and try again.'
              : cause instanceof Error
                ? cause.message
                : 'Screen recording could not start. Try again.',
        );
        return false;
      } finally {
        setup.signal.removeEventListener('abort', releaseSetup);
        captureSetupRef.current = null;
      }
    },
    [scheduleReleaseClipUrl, setClip, stop, title],
  );

  const pause = useCallback(() => {
    const recorder = sessionRef.current?.recorder;
    if (!recorder || recorder.state !== 'recording') return;
    recorder.pause();
    pausedAtRef.current = Date.now();
    setStatus('paused');
  }, []);

  const resume = useCallback(() => {
    const recorder = sessionRef.current?.recorder;
    if (!recorder || recorder.state !== 'paused') return;
    recorder.resume();
    pausedMsRef.current += Date.now() - pausedAtRef.current;
    pausedAtRef.current = 0;
    setStatus('recording');
  }, []);

  const download = useCallback(() => {
    if (!clip) return;
    try {
      saveRecording(clip);
      setError(null);
    } catch {
      setError('Could not save this recording. Try again.');
    }
  }, [clip]);

  /** The take only lives in memory until the presenter says it is saved. */
  const dismissClip = useCallback(() => {
    setClip(null);
    setStatus((current) => (current === 'ready' ? 'idle' : current));
  }, [setClip]);

  return {
    status,
    elapsed,
    surface,
    error,
    hasClip: Boolean(clip),
    supported:
      typeof MediaRecorder !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia),
    begin,
    pause,
    resume,
    stop,
    download,
    dismissClip,
  };
}
