import {
  createSpeechSession,
  type Recognizer,
} from "@linearbits/recording-tools/browser-media";
import {
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { resolveRedlineText } from "./promptTranscript";
import type { ParsedTranscriptLine, TeleprompterSettings } from "./types";
import {
  FILLER_WORDS,
  plainWords,
  speechBlocked,
  speechRecognitionCtor,
} from "./teleprompterModalHelpers";

export interface UseTeleprompterVoiceFollowParams {
  voiceActive: boolean;
  isPlaying: boolean;
  mode: TeleprompterSettings["mode"];
  fillerDetector: boolean | undefined;
  redlineMode: NonNullable<TeleprompterSettings["redlineMode"]>;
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
    const shouldListen =
      voiceActive || (isPlaying && mode === "Voice Follow (Web Speech)");
    if (!shouldListen || typeof window === "undefined") return;

    const SpeechRec = speechRecognitionCtor();
    if (!SpeechRec) {
      setVoiceStatus("Web Speech API unavailable — using Auto WPM");
      return;
    }

    let blocked = false;
    const session = createSpeechSession({
      create: () => new SpeechRec() as Recognizer,
      onStart: () => {
        blocked = false;
        setVoiceStatus("Listening to voice...");
      },
      onPause: () => {
        if (!blocked) setVoiceStatus("Mic paused");
      },
      onError: (error) => {
        blocked = speechBlocked(error);
        setVoiceStatus(
          blocked
            ? "Chrome blocked the microphone. Allow it for LinearBits Creators, then try again"
            : "Mic paused",
        );
      },
      restartDelay: (attempt) =>
        attempt > 5 ? null : Math.min(4000, 250 * 2 ** (attempt - 1)),
      onResult({ spoken, finals }) {
        const finalWords = finals.flatMap(plainWords);
        if (fillerDetector) {
          const fillersHit = finalWords.filter((w) =>
            FILLER_WORDS.has(w),
          ).length;
          if (fillersHit > 0) setFillerCount((c) => c + fillersHit);
        }
        if (finalWords.length > 0)
          setSpokenWordTally((c) => c + finalWords.length);

        const tokens = plainWords(spoken).filter((w) => w.length > 2);
        if (tokens.length === 0) return;

        // Match spoken tokens against current and next 4 visible speech lines
        const curPos = Math.max(
          0,
          visibleLines.findIndex((l) => l.index === activeLineIdxRef.current),
        );
        const windowSlice = visibleLines.slice(curPos, curPos + 5);
        for (const candidate of windowSlice) {
          const lineWords = plainWords(
            resolveRedlineText(
              candidate.text,
              redlineMode === "original" ? "original" : "replacement",
            ),
          );
          let matchHits = 0;
          let lastMatchedWordIdx = 0;
          for (const t of tokens.slice(-6)) {
            const foundIdx = lineWords.findIndex(
              (lw) => lw === t || lw.startsWith(t),
            );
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
      },
    });
    session.start();
    return session.stop;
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
