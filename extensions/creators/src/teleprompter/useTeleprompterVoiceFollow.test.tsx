// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { parseTranscriptLines } from './promptTranscript';
import { useTeleprompterVoiceFollow } from './useTeleprompterVoiceFollow';

interface Fake {
  onstart?: () => void;
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  onresult?: (event: unknown) => void;
}
let recognizer: Fake;

afterEach(() => vi.unstubAllGlobals());

function follow(transcript: string) {
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      constructor() {
        recognizer = this as unknown as Fake;
      }
      start() {
        recognizer.onstart?.();
      }
      stop() {}
    },
  );
  const setActiveLineIdx = vi.fn();
  const setVoiceStatus = vi.fn();
  const visibleLines = parseTranscriptLines(transcript, 140);
  const refs = { line: { current: 0 }, word: { current: 0 } };
  const noop = () => {};
  renderHook(() =>
    useTeleprompterVoiceFollow({
      voiceActive: true,
      isPlaying: false,
      mode: 'Manual Step',
      fillerDetector: false,
      redlineMode: 'replacement',
      visibleLines,
      activeLineIdxRef: refs.line,
      activeWordIdxRef: refs.word,
      setActiveLineIdx,
      setActiveWordIdx: noop,
      setVoiceStatus,
      setFillerCount: noop,
      setSpokenWordTally: noop,
    }),
  );
  return { setActiveLineIdx, setVoiceStatus, visibleLines };
}

test('the prompter follows a line whose words carry accents', () => {
  const { setActiveLineIdx, visibleLines } = follow(
    'Hello and welcome back.\n\nRésumé, café, naïve.',
  );
  act(() =>
    recognizer.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'resume cafe naive' } }],
    }),
  );
  expect(setActiveLineIdx).toHaveBeenLastCalledWith(visibleLines.at(-1)!.index);
});

test('a blocked microphone says so and is not covered by the pause that follows', () => {
  const { setVoiceStatus } = follow('One line to read.');
  act(() => {
    recognizer.onerror?.({ error: 'not-allowed' });
    recognizer.onend?.();
  });
  expect(setVoiceStatus.mock.lastCall?.[0]).toMatch(/blocked the microphone/);
});
