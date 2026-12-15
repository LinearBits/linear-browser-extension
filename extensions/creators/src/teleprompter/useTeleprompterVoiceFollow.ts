import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { resolveRedlineText } from './promptTranscript';
import type { ParsedTranscriptLine, TeleprompterSettings } from './types';
import { FILLER_WORDS, speechRecognitionCtor } from './teleprompterModalHelpers';

export interface UseTeleprompterVoiceFollowParams {
  voiceActive: boolean;
  isPlaying: boolean;
  mode: TeleprompterSettings['mode'];
  fillerDetector: boolean | undefined;
  redlineMode: NonNullable<TeleprompterSettings['redlineMode']>;
  visibleLines: ParsedTranscriptLine[];
  activeLineIdxRef: MutableRefObject<number>;
  activeWordIdxRef: MutableRefObject<number>;
  setActiveLineIdx: Dispatch<SetStateAction<number>>;
  setActiveWordIdx: Dispatch<SetStateAction<number>>;
  setVoiceStatus: Dispatch<SetStateAction<string>>;
  setFillerCount: Dispatch<SetStateAction<number>>;
  setSpokenWordTally: Dispatch<SetStateAction<number>>;
}

/** Drives Web Speech API voice tracking and filler-word detection during playback. */
export function useTeleprompterVoiceFollow({
  voiceActive,
  isPlaying,
  mode,
  fillerDetector,
  redlineMode,
  visibleLines,
  activeLineIdxRef,
  activeWordIdxRef,
  setActiveLineIdx,
  setActiveWordIdx,
  setVoiceStatus,
  setFillerCount,
  setSpokenWordTally,
}: UseTeleprompterVoiceFollowParams) {
  useEffect(() => {
    const shouldListen = voiceActive || (isPlaying && mode === 'Voice Follow (Web Speech)');
    if (!shouldListen || typeof window === 'undefined') return;

    const SpeechRec = speechRecognitionCtor();
    if (!SpeechRec) {
      setVoiceStatus('Web Speech API unavailable — using Auto WPM');
      return;
    }

    const recognition = new SpeechRec() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onstart: (() => void) | null;
      onresult:
        | ((ev: {
            resultIndex: number;
            results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
          }) => void)
        | null;
      onerror: ((ev: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const toWords = (text: string) =>
      text
        .toLowerCase()
        .replace(/[^\w\s]/g, '')
        .split(/\s+/)
        .filter(Boolean);
    let disposed = false;
    let blocked = false;
    let restarts = 0;
    let startedAt = 0;
    let restartTimer: number | null = null;
    // Interim results repeat on every event, so only final ones are tallied, each once.
    const talliedFinals = new Set<number>();
    const listen = () => {
      talliedFinals.clear();
      startedAt = Date.now();
      try {
        recognition.start();
      } catch {
        // Ignore start race
      }
    };
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onstart = () => setVoiceStatus('Listening to voice...');
    recognition.onresult = (event) => {
      restarts = 0;
      let spoken = '';
      const finalWords: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result?.[0]?.transcript || '';
        spoken += text;
        if (result?.isFinal && !talliedFinals.has(i)) {
          talliedFinals.add(i);
          finalWords.push(...toWords(text));
        }
      }
      if (fillerDetector) {
        const fillersHit = finalWords.filter((w) => FILLER_WORDS.has(w)).length;
        if (fillersHit > 0) setFillerCount((c) => c + fillersHit);
      }
      if (finalWords.length > 0) setSpokenWordTally((c) => c + finalWords.length);

      const rawWords = toWords(spoken);
      const tokens = rawWords.filter((w) => w.length > 2);
      if (tokens.length === 0) return;

      // Match spoken tokens against current and next 4 visible speech lines
      const curPos = Math.max(
        0,
        visibleLines.findIndex((l) => l.index === activeLineIdxRef.current),
      );
      const windowSlice = visibleLines.slice(curPos, curPos + 5);
      for (const candidate of windowSlice) {
        const lineWords = resolveRedlineText(
          candidate.text,
          redlineMode === 'original' ? 'original' : 'replacement',
        )
          .toLowerCase()
          .replace(/[^\w\s]/g, '')
          .split(/\s+/)
          .filter(Boolean);
        let matchHits = 0;
        let lastMatchedWordIdx = 0;
        for (const t of tokens.slice(-6)) {
          const foundIdx = lineWords.findIndex((lw) => lw === t || lw.startsWith(t));
          if (foundIdx !== -1) {
            matchHits += 1;
            lastMatchedWordIdx = Math.max(lastMatchedWordIdx, foundIdx);
          }
        }
        if (matchHits >= 2) {
          activeLineIdxRef.current = candidate.index;
          activeWordIdxRef.current = lastMatchedWordIdx;
          setActiveLineIdx(candidate.index);
          setActiveWordIdx(lastMatchedWordIdx);
          break;
        }
      }
    };
    recognition.onerror = (event) => {
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') blocked = true;
      setVoiceStatus('Mic paused');
    };
    // Chrome ends continuous recognition after silence or a network blip; keep following.
    recognition.onend = () => {
      if (disposed) return;
      if (Date.now() - startedAt > 10_000) restarts = 0;
      if (blocked || restarts >= 5) {
        setVoiceStatus('Mic paused');
        return;
      }
      restarts += 1;
      restartTimer = window.setTimeout(listen, Math.min(4000, 250 * 2 ** (restarts - 1)));
    };

    listen();
    return () => {
      disposed = true;
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      try {
        recognition.stop();
      } catch {
        // Ignore stop race
      }
    };
  }, [
    activeLineIdxRef,
    activeWordIdxRef,
    fillerDetector,
    isPlaying,
    mode,
    redlineMode,
    setActiveLineIdx,
    setActiveWordIdx,
    setFillerCount,
    setSpokenWordTally,
    setVoiceStatus,
    visibleLines,
    voiceActive,
  ]);
}
