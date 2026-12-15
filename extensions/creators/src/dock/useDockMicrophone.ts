import { useCallback, useEffect, useRef, useState } from 'react';

const LEVEL_INTERVAL_MS = 100;

export function useDockMicrophone(onError: (message: string) => void) {
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const frame = useRef(0);
  const generation = useRef(0);
  const pending = useRef(false);
  const error = useRef(onError);
  error.current = onError;

  const release = useCallback(() => {
    cancelAnimationFrame(frame.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    void context.current?.close().catch(() => {});
    context.current = null;
  }, []);

  const stopMic = useCallback(() => {
    generation.current += 1;
    pending.current = false;
    release();
    setStarting(false);
    setActive(false);
    setMuted(false);
    setLevel(0);
  }, [release]);

  const startMic = useCallback(async () => {
    if (pending.current || stream.current) return;
    pending.current = true;
    setStarting(true);
    const attempt = ++generation.current;
    try {
      const next = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== generation.current) {
        next.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = next;
      const audio = new AudioContext();
      context.current = audio;
      await audio.resume();
      if (attempt !== generation.current) return;
      const analyser = audio.createAnalyser();
      analyser.fftSize = 64;
      audio.createMediaStreamSource(next).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      // The level is Dock state; publishing it every frame re-rendered the dock 60 times a second.
      let publishedAt = Number.NEGATIVE_INFINITY;
      const loop = (now: number = performance.now()) => {
        if (attempt !== generation.current) return;
        if (now - publishedAt >= LEVEL_INTERVAL_MS) {
          publishedAt = now;
          analyser.getByteFrequencyData(data);
          const sum = data.reduce((total, value) => total + value, 0);
          setLevel(
            next.getAudioTracks().some((track) => track.enabled)
              ? Math.min(100, Math.round((sum / data.length / 128) * 100))
              : 0,
          );
        }
        frame.current = requestAnimationFrame(loop);
      };
      for (const track of next.getAudioTracks())
        track.addEventListener('ended', stopMic, { once: true });
      loop();
      setActive(true);
      setMuted(false);
    } catch {
      if (attempt !== generation.current) return;
      release();
      setActive(false);
      setLevel(0);
      error.current('Microphone unavailable. Check Chrome microphone permission and try again.');
    } finally {
      if (attempt === generation.current) {
        pending.current = false;
        setStarting(false);
      }
    }
  }, [release, stopMic]);

  const toggleMute = useCallback(() => {
    const tracks = stream.current?.getAudioTracks();
    if (!tracks?.length) return;
    const next = tracks.some((track) => track.enabled);
    tracks.forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
    if (next) setLevel(0);
  }, []);

  useEffect(
    () => () => {
      generation.current += 1;
      pending.current = false;
      release();
    },
    [release],
  );

  return { active, starting, level, muted, startMic, stopMic, toggleMute };
}
