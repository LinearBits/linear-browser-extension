import { createAudioMeter } from "@linearbits/recording-tools/browser-media";
import { useCallback, useEffect, useRef, useState } from "react";

const LEVEL_INTERVAL_MS = 100;

export function useDockMicrophone(onError: (message: string) => void) {
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const error = useRef(onError);
  error.current = onError;

  const reset = useCallback(() => {
    setStarting(false);
    setActive(false);
    setMuted(false);
    setLevel(0);
  }, []);
  const [meter] = useState(() =>
    createAudioMeter({
      fftSize: 64,
      intervalMs: LEVEL_INTERVAL_MS,
      resume: true,
      onStart() {
        setStarting(false);
        setActive(true);
        setMuted(false);
      },
      onSample(data, stream) {
        const sum = data.reduce((total, value) => total + value, 0);
        setLevel(
          stream.getAudioTracks().some((track) => track.enabled)
            ? Math.min(100, Math.round((sum / data.length / 128) * 100))
            : 0,
        );
      },
      onEnded: reset,
      onError() {
        reset();
        error.current(
          "Microphone unavailable. Check Chrome microphone permission and try again.",
        );
      },
    }),
  );
  const stopMic = useCallback(() => {
    meter.stop();
    reset();
  }, [meter, reset]);
  const startMic = useCallback(() => {
    if (!meter.tracks().length) setStarting(true);
    return meter.start();
  }, [meter]);

  const toggleMute = useCallback(() => {
    const tracks = meter.tracks();
    if (!tracks?.length) return;
    const next = tracks.some((track) => track.enabled);
    tracks.forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
    if (next) setLevel(0);
  }, [meter]);

  useEffect(() => meter.stop, [meter]);

  return { active, starting, level, muted, startMic, stopMic, toggleMute };
}
