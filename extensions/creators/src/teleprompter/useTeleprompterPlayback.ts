import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ParsedTranscriptLine, TeleprompterSettings } from './types';
import {
  clock,
  playSyncBeep,
  speechRecognitionCtor,
  writeProgress,
} from './teleprompterModalHelpers';
import { resolveRedlineText } from './promptTranscript';
import { useTeleprompterVoiceFollow } from './useTeleprompterVoiceFollow';

interface UseTeleprompterPlaybackArgs {
  settings: TeleprompterSettings;
  storageKey: string;
  isPlaying: boolean;
  setIsPlaying: (value: boolean | ((prev: boolean) => boolean)) => void;
  countdown: number | null;
  setCountdown: (value: number | null | ((prev: number | null) => number | null)) => void;
  activeLineIdx: number;
  setActiveLineIdx: (value: number | ((prev: number) => number)) => void;
  activeWordIdx: number;
  setActiveWordIdx: (value: number | ((prev: number) => number)) => void;
  elapsedSeconds: number;
  setElapsedSeconds: (value: number | ((prev: number) => number)) => void;
  allLines: ParsedTranscriptLine[];
  visibleLines: ParsedTranscriptLine[];
  chapters: ParsedTranscriptLine[];
  currentLine: ParsedTranscriptLine | undefined;
  redlineMode: NonNullable<TeleprompterSettings['redlineMode']>;
  hasHost: boolean;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  lineRefs: RefObject<Map<number, HTMLElement>>;
  updateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
  showNotice: (message: string) => void;
  clearResume: () => void;
}

/** Manages playback intervals, voice follow, pacing metrics, scrolling, wake-lock, and navigation. */
export function useTeleprompterPlayback({
  settings,
  storageKey,
  isPlaying,
  setIsPlaying,
  countdown,
  setCountdown,
  activeLineIdx,
  setActiveLineIdx,
  activeWordIdx,
  setActiveWordIdx,
  elapsedSeconds,
  setElapsedSeconds,
  allLines,
  visibleLines,
  chapters,
  currentLine,
  redlineMode,
  hasHost,
  scrollContainerRef,
  lineRefs,
  updateSetting,
  showNotice,
  clearResume,
}: UseTeleprompterPlaybackArgs) {
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string>('Voice Ready');
  const [fillerCount, setFillerCount] = useState(0);
  const [spokenWordTally, setSpokenWordTally] = useState(0);
  const tapTimesRef = useRef<number[]>([]);

  const totalSpokenWords = useMemo(
    () => allLines.reduce((sum, l) => sum + l.spokenWords, 0),
    [allLines],
  );
  const wordsPerSecond = Math.max(1.2, settings.wpm / 60);
  const totalSeconds = useMemo(
    () => Math.round(totalSpokenWords / wordsPerSecond),
    [totalSpokenWords, wordsPerSecond],
  );
  const expectedSeconds = (currentLine?.cumulativeSeconds ?? 0) + activeWordIdx / wordsPerSecond;
  const remainingSeconds = Math.max(0, totalSeconds - expectedSeconds);
  const progress = totalSeconds > 0 ? Math.min(1, expectedSeconds / totalSeconds) : 0;
  // Positive: reading slower than the script's pace at this WPM.
  const paceDelta = Math.round(elapsedSeconds - expectedSeconds);
  const pace: { tone: 'on' | 'ahead' | 'behind'; label: string } | null =
    elapsedSeconds < 5
      ? null
      : Math.abs(paceDelta) < 4
        ? { tone: 'on', label: 'On pace' }
        : paceDelta > 0
          ? { tone: 'behind', label: `+${clock(paceDelta)}` }
          : { tone: 'ahead', label: `−${clock(-paceDelta)}` };

  const liveRollingWpm = useMemo(() => {
    if (elapsedSeconds < 5) return null;
    const wordsRead =
      allLines.filter((l) => l.index < activeLineIdx).reduce((acc, l) => acc + l.spokenWords, 0) +
      activeWordIdx;
    const effectiveWords = Math.max(wordsRead, spokenWordTally);
    return Math.max(60, Math.min(280, Math.round((effectiveWords / elapsedSeconds) * 60)));
  }, [activeLineIdx, activeWordIdx, allLines, elapsedSeconds, spokenWordTally]);

  const isOvertime =
    (settings.overtimeAlertMin ?? 0) > 0 && elapsedSeconds >= (settings.overtimeAlertMin ?? 0) * 60;

  const activeLineIdxRef = useRef(activeLineIdx);
  activeLineIdxRef.current = activeLineIdx;
  const activeWordIdxRef = useRef(activeWordIdx);
  activeWordIdxRef.current = activeWordIdx;
  const currentLineSpokenWordsRef = useRef(currentLine?.spokenWords || 4);
  currentLineSpokenWordsRef.current = currentLine?.spokenWords || 4;
  const visibleLinesRef = useRef(visibleLines);
  visibleLinesRef.current = visibleLines;

  const jumpTo = useCallback(
    (index: number) => {
      setActiveLineIdx(index);
      setActiveWordIdx(0);
    },
    [setActiveLineIdx, setActiveWordIdx],
  );

  const stepLine = useCallback(
    (direction: 1 | -1) => {
      const target =
        direction > 0
          ? visibleLines.find((l) => l.index > activeLineIdx)
          : [...visibleLines].reverse().find((l) => l.index < activeLineIdx);
      if (target) jumpTo(target.index);
    },
    [activeLineIdx, jumpTo, visibleLines],
  );

  const jumpChapter = useCallback(
    (direction: 1 | -1) => {
      const target =
        direction > 0
          ? chapters.find((c) => c.index > activeLineIdx)
          : [...chapters].reverse().find((c) => c.index < activeLineIdx);
      if (target) jumpTo(target.index);
    },
    [activeLineIdx, chapters, jumpTo],
  );

  const nudgeWpm = useCallback(
    (delta: number) => updateSetting('wpm', Math.min(220, Math.max(90, settings.wpm + delta))),
    [settings.wpm, updateSetting],
  );

  const nudgeFont = useCallback(
    (delta: number) =>
      updateSetting('fontSize', Math.min(64, Math.max(22, settings.fontSize + delta))),
    [settings.fontSize, updateSetting],
  );

  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const recent = [...tapTimesRef.current.filter((t) => now - t < 4000), now];
    tapTimesRef.current = recent;
    if (recent.length >= 2) {
      const intervals: number[] = [];
      for (let i = 1; i < recent.length; i++) {
        intervals.push(recent[i]! - recent[i - 1]!);
      }
      const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const tappedWpm = Math.min(220, Math.max(90, Math.round(60000 / Math.max(250, avgMs))));
      updateSetting('wpm', tappedWpm);
      showNotice(`Tap tempo: ${tappedWpm} WPM`);
    } else {
      showNotice('Tap again at your speaking rhythm...');
    }
  }, [showNotice, updateSetting]);

  const handleAutoFitTargetDuration = useCallback(
    (targetSec: number) => {
      const safeSec = Math.max(30, targetSec);
      const fittedWpm = Math.min(
        220,
        Math.max(90, Math.round((Math.max(10, totalSpokenWords) / safeSec) * 60)),
      );
      updateSetting('targetDurationSec', safeSec);
      updateSetting('wpm', fittedWpm);
      showNotice(`Auto-fit ${clock(safeSec)} → ${fittedWpm} WPM`);
    },
    [showNotice, totalSpokenWords, updateSetting],
  );

  const togglePlayback = useCallback(() => {
    if (isPlaying || countdown !== null) {
      setIsPlaying(false);
      setCountdown(null);
    } else if (settings.countInSeconds > 0) {
      setCountdown(settings.countInSeconds);
      if (settings.countInBeep) playSyncBeep(660, 80);
    } else {
      setIsPlaying(true);
    }
  }, [isPlaying, countdown, setCountdown, setIsPlaying, settings.countInBeep, settings.countInSeconds]);

  const resetPrompter = () => {
    setIsPlaying(false);
    setCountdown(null);
    jumpTo(0);
    setElapsedSeconds(0);
    writeProgress(storageKey, 0);
    clearResume();
  };

  useEffect(() => {
    if (countdown === null) return;
    const timer = window.setTimeout(() => {
      if (countdown > 1) {
        setCountdown(countdown - 1);
        if (settings.countInBeep) playSyncBeep(660, 80);
      } else {
        setCountdown(null);
        if (settings.countInBeep) playSyncBeep(987, 140);
        setIsPlaying(true);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, setCountdown, setIsPlaying, settings.countInBeep]);

  // Auto-advance timer when playing
  const hasVisibleLines = visibleLines.length > 0;
  useEffect(() => {
    if (!isPlaying || !hasVisibleLines) return;

    const voiceFollow = settings.mode === 'Voice Follow (Web Speech)';
    if (voiceFollow && speechRecognitionCtor()) return;

    if (settings.mode === 'Auto WPM Karaoke' || voiceFollow) {
      let timerId = 0;
      let cancelled = false;
      const chunkStep = settings.phraseChunkWords ?? 1;

      const computeDelayMs = () => {
        const lineIdx = activeLineIdxRef.current;
        const wordIdx = activeWordIdxRef.current;
        const rampMultiplier =
          settings.speedRamp && lineIdx < 5 ? 0.78 + lineIdx * 0.045 : 1;
        const effectiveWpm = Math.max(80, Math.round(settings.wpm * rampMultiplier));
        const baseMsPerWord = Math.max(180, Math.round((60 / effectiveWpm) * 1000));
        const curLineObj = visibleLinesRef.current.find((l) => l.index === lineIdx);
        const curLineSpoken = curLineObj
          ? resolveRedlineText(
              curLineObj.text,
              redlineMode === 'original' ? 'original' : 'replacement',
            )
          : '';
        const curWords = curLineSpoken.split(/\s+/).filter(Boolean);
        const curToken = curWords[wordIdx] ?? '';
        let punctExtra = 0;
        if (settings.punctuationPause && settings.punctuationPause !== 'off') {
          const mult = settings.punctuationPause === 'dramatic' ? 1.8 : 1.35;
          if (/[.?!—]$/.test(curToken)) punctExtra = Math.round(baseMsPerWord * (mult - 1));
          else if (/[,;:]$/.test(curToken)) punctExtra = Math.round(baseMsPerWord * 0.25);
        }
        return baseMsPerWord * chunkStep + punctExtra;
      };

      const scheduleNext = () => {
        if (cancelled) return;
        timerId = window.setTimeout(() => {
          if (cancelled) return;
          const wordsInCurrent = Math.max(1, currentLineSpokenWordsRef.current);
          const curWord = activeWordIdxRef.current;
          const curLine = activeLineIdxRef.current;
          if (curWord + chunkStep < wordsInCurrent) {
            activeWordIdxRef.current = curWord + chunkStep;
            setActiveWordIdx(curWord + chunkStep);
            scheduleNext();
            return;
          }
          const loopStart = settings.loopStartLine ?? null;
          const loopEnd = settings.loopEndLine ?? null;
          if (loopStart !== null && loopEnd !== null && curLine >= loopEnd) {
            activeLineIdxRef.current = loopStart;
            activeWordIdxRef.current = 0;
            setActiveLineIdx(loopStart);
            setActiveWordIdx(0);
            scheduleNext();
            return;
          }
          const nextItem = visibleLinesRef.current.find((l) => l.index > curLine);
          if (!nextItem) {
            setIsPlaying(false);
            return;
          }
          if (
            settings.autoPauseOnDemo &&
            (nextItem.kind === 'cue-demo' ||
              (nextItem.kind === 'cue-action' && /PAUSE|DEMO/i.test(nextItem.text)))
          ) {
            activeLineIdxRef.current = nextItem.index;
            activeWordIdxRef.current = 0;
            setActiveLineIdx(nextItem.index);
            setActiveWordIdx(0);
            setIsPlaying(false);
            showNotice(`Auto-paused at [${nextItem.cueTag ?? 'DEMO'}]`);
            return;
          }
          activeLineIdxRef.current = nextItem.index;
          activeWordIdxRef.current = 0;
          setActiveLineIdx(nextItem.index);
          setActiveWordIdx(0);
          scheduleNext();
        }, computeDelayMs());
      };

      scheduleNext();
      return () => {
        cancelled = true;
        window.clearTimeout(timerId);
      };
    }

    if (settings.mode === 'Manual Step') {
      return;
    }

    const scrollInterval = window.setInterval(() => {
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTop += Math.max(1, Math.round(settings.scrollSpeedPx / 15));
      }
    }, 66);
    return () => window.clearInterval(scrollInterval);
  }, [
    hasVisibleLines,
    isPlaying,
    redlineMode,
    scrollContainerRef,
    setActiveLineIdx,
    setActiveWordIdx,
    setIsPlaying,
    settings.autoPauseOnDemo,
    settings.loopEndLine,
    settings.loopStartLine,
    settings.mode,
    settings.phraseChunkWords,
    settings.punctuationPause,
    settings.scrollSpeedPx,
    settings.speedRamp,
    settings.wpm,
    showNotice,
  ]);

  // Elapsed timer
  useEffect(() => {
    if (!isPlaying) return;
    const t = window.setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [isPlaying, setElapsedSeconds]);

  // Keep the screen awake while reading.
  useEffect(() => {
    if (!isPlaying) return;
    const wakeLock = (
      navigator as Navigator & {
        wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> };
      }
    ).wakeLock;
    if (!wakeLock) return;
    let sentinel: { release(): Promise<void> } | null = null;
    let cancelled = false;
    wakeLock
      .request('screen')
      .then((lock) => {
        if (cancelled) void lock.release().catch(() => undefined);
        else sentinel = lock;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      void sentinel?.release().catch(() => undefined);
    };
  }, [isPlaying]);

  useTeleprompterVoiceFollow({
    voiceActive,
    isPlaying,
    mode: settings.mode,
    fillerDetector: settings.fillerDetector,
    redlineMode,
    visibleLines,
    activeLineIdxRef,
    activeWordIdxRef,
    setActiveLineIdx,
    setActiveWordIdx,
    setVoiceStatus,
    setFillerCount,
    setSpokenWordTally,
  });

  // Keep active line scrolled to eye-line band
  useEffect(() => {
    const node = lineRefs.current.get(activeLineIdx);
    const container = scrollContainerRef.current;
    if (!node || !container) return;
    const targetTop = node.offsetTop - container.clientHeight * (settings.eyeLinePercent / 100);
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: isPlaying ? 'smooth' : 'auto',
    });
  }, [activeLineIdx, settings.eyeLinePercent, isPlaying, hasHost, lineRefs, scrollContainerRef]);

  return {
    voiceActive,
    setVoiceActive,
    voiceStatus,
    fillerCount,
    setFillerCount,
    totalSeconds,
    remainingSeconds,
    progress,
    pace,
    liveRollingWpm,
    isOvertime,
    jumpTo,
    stepLine,
    jumpChapter,
    nudgeWpm,
    nudgeFont,
    handleTapTempo,
    handleAutoFitTargetDuration,
    togglePlayback,
    resetPrompter,
  };
}
