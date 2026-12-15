import { afterEach, expect, it, vi } from 'vitest';
import {
  calculateTranscriptTelemetry,
  formatSecondsToTimestamp,
  formatTranscriptAsSrt,
  formatTranscriptAsVtt,
  parseTranscriptLines,
  updateTranscriptLineText,
} from './promptTranscript';
import { loadTeleprompterSettings, persistTeleprompterSettings } from './teleprompterSettings';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps adjacent captions ordered with subsecond times and no cumulative rounding drift', () => {
  const text = 'One\n[PAUSE]\nTwo\nThree\nFour';
  const srt = formatTranscriptAsSrt(text, 150);
  expect(srt).toContain('00:00:00,000 --> 00:00:00,400\nOne');
  expect(srt).toContain('00:00:00,400 --> 00:00:00,800\nTwo');
  expect(srt).toContain('00:00:01,200 --> 00:00:02,700\nFour');
  expect(srt).not.toContain('PAUSE');
  expect(formatTranscriptAsVtt(text, 150)).toBe('WEBVTT\n\n' + srt.replaceAll(',', '.'));
});

it('encodes literal code and arrows as caption text in WebVTT', () => {
  expect(formatTranscriptAsVtt('List<T> & A --> B')).toContain('List&lt;T&gt; &amp; A --&gt; B');
});
it('reuses the same pace for timestamps, telemetry and captions', () => {
  const text = 'word '.repeat(120);
  expect(calculateTranscriptTelemetry(text, 72).estSeconds).toBe(100);
  for (const pace of [NaN, Infinity, -14, 0]) {
    expect(formatTranscriptAsSrt(text, pace)).toBe(formatTranscriptAsSrt(text));
    expect(calculateTranscriptTelemetry(text, pace).estSeconds).toBe(
      calculateTranscriptTelemetry(text).estSeconds,
    );
  }
  expect(formatSecondsToTimestamp(NaN)).toBe('00:00');
});

it('parses and edits CR, LF and CRLF scripts without changing untouched separators', () => {
  const text = 'One\r  Two\r\n\r\nThree\nFour';
  expect(parseTranscriptLines(text)).toHaveLength(4);
  expect(updateTranscriptLineText(text, 1, 'Replacement')).toBe(
    'One\r  Replacement\r\n\r\nThree\nFour',
  );
});

it('supports hour-long timestamps and continues explicit chapter numbers', () => {
  const lines = parseTranscriptLines(
    'Chapter 7: Start\n[1:02:03] Deep dive\n[120:10] Closing\n[07:99] invalid',
  );
  expect(lines[1]).toMatchObject({ chapterNumber: 8, timestamp: '1:02:03' });
  expect(lines[2]).toMatchObject({ chapterNumber: 9, timestamp: '120:10' });
  expect(lines[3]?.kind).toBe('speech');
});

it('keeps broken saved data and unknown keys out of the editor', () => {
  let saved = JSON.stringify({
    wpm: 0,
    theme: 'bad',
    mirrorX: 'false',
    surfaceOpacity: 125,
    loopStartLine: -4,
    extra: 1,
  });
  vi.stubGlobal('window', {
    localStorage: {
      getItem: () => saved,
      setItem: (_key: string, raw: string) => {
        saved = raw;
      },
    },
  });
  const settings = loadTeleprompterSettings();
  expect(settings).toMatchObject({
    wpm: 145,
    theme: 'studio-dark',
    mirrorX: false,
    surfaceOpacity: 90,
    loopStartLine: null,
  });
  expect(settings).not.toHaveProperty('extra');
  const next = persistTeleprompterSettings({
    wpm: 170,
    surfaceOpacity: 2,
    eyeLinePercent: 120,
    loopStartLine: 0,
  });
  expect(next).toMatchObject({
    wpm: 170,
    surfaceOpacity: 20,
    eyeLinePercent: 100,
    loopStartLine: 0,
  });
  expect(persistTeleprompterSettings({ wpm: NaN })).toEqual(next);
  expect(loadTeleprompterSettings()).toEqual(next);
});

it('never hands out the shared settings template', () => {
  const settings = loadTeleprompterSettings();
  settings.wpm = 300;
  expect(loadTeleprompterSettings().wpm).toBe(145);
});
