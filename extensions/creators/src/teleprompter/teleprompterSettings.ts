import type { TeleprompterSettings } from './types';

const PROMPTER_SETTINGS_KEY = 'linear-youtube-studio:prompter-settings:v2';

const DEFAULT_TELEPROMPTER_SETTINGS: TeleprompterSettings = {
  wpm: 145,
  countInSeconds: 0,
  scrollSpeedPx: 38,
  fontSize: 38,
  lineHeight: 1.55,
  mirrorX: false,
  mirrorY: false,
  eyeLinePercent: 34,
  showEyeLine: true,
  showCues: true,
  uppercase: false,
  theme: 'studio-dark',
  surfaceOpacity: 45,
  mode: 'Auto WPM Karaoke',
  windowMode: 'docked',
  popOut: true,
  recordMic: false,
  focusLines: false,
  columnWidth: 'wide',
  speedRamp: false,
  punctuationPause: 'natural',
  chapterPauseMs: 0,
  autoPauseOnDemo: false,
  phraseChunkWords: 1,
  countInBeep: false,
  targetDurationSec: 300,
  pointsMinutes: 0,
  loopStartLine: null,
  loopEndLine: null,
  bionicReading: false,
  fontFamily: 'sans',
  fontWeight: 'medium',
  letterSpacing: 'normal',
  textAlign: 'left',
  focusWindowSize: 3,
  readingRuler: false,
  cameraTargetPosition: 'off',
  highlightNumbers: false,
  showPhonetics: true,
  glassBlurPx: 14,
  fillerDetector: true,
  overtimeAlertMin: 0,
  showSubChapterMinimap: true,
  showLineNumbers: true,
  redlineMode: 'speculate',
  gamepadEnabled: false,
  autoHideControlsOnPlay: false,
  pipPresetSize: 'standard',
};

const choices: Partial<Record<keyof TeleprompterSettings, readonly unknown[]>> = {
  countInSeconds: [0, 1, 3, 5, 10],
  theme: [
    'studio-dark',
    'high-contrast',
    'amber-broadcast',
    'transparent',
    'teletext-green',
    'cyber-neon',
    'sepia-warm',
    'paper-light',
  ],
  mode: ['Auto WPM Karaoke', 'Voice Follow (Web Speech)', 'Smooth Scroll', 'Manual Step'],
  windowMode: ['docked', 'floating', 'pill', 'obs-pip'],
  columnWidth: ['narrow', 'medium', 'wide', 'webcam-strip'],
  punctuationPause: ['off', 'natural', 'dramatic'],
  chapterPauseMs: [0, 800, 1500, 2500],
  phraseChunkWords: [1, 2, 3],
  fontFamily: ['sans', 'mono', 'serif', 'dyslexia'],
  fontWeight: ['normal', 'medium', 'bold'],
  letterSpacing: ['tight', 'normal', 'wide'],
  textAlign: ['left', 'center', 'justify'],
  focusWindowSize: [1, 3, 5],
  cameraTargetPosition: ['off', 'top-center', 'top-left', 'top-right'],
  redlineMode: ['speculate', 'replacement', 'original'],
  pipPresetSize: ['compact', 'webcam', 'standard', 'tall'],
};

function settingsFrom(input: unknown, base = DEFAULT_TELEPROMPTER_SETTINGS): TeleprompterSettings {
  const result = { ...base };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  for (const key of Object.keys(DEFAULT_TELEPROMPTER_SETTINGS) as (keyof TeleprompterSettings)[]) {
    if (!Object.hasOwn(input, key)) continue;
    const value: unknown = (input as Record<string, unknown>)[key];
    const valid = choices[key];
    if (valid) {
      if (!valid.includes(value)) continue;
    } else if (key === 'loopStartLine' || key === 'loopEndLine') {
      if (
        value !== null &&
        !(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
      )
        continue;
    } else {
      if (typeof value !== typeof DEFAULT_TELEPROMPTER_SETTINGS[key]) continue;
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) ||
          value < 0 ||
          (value === 0 &&
            ['wpm', 'fontSize', 'lineHeight', 'scrollSpeedPx', 'targetDurationSec'].includes(key)))
      )
        continue;
    }
    Object.assign(result, { [key]: value });
  }
  result.surfaceOpacity = Math.min(90, Math.max(20, result.surfaceOpacity));
  result.eyeLinePercent = Math.min(100, result.eyeLinePercent);
  return result;
}

export function loadTeleprompterSettings(): TeleprompterSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_TELEPROMPTER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(PROMPTER_SETTINGS_KEY);
    return settingsFrom(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_TELEPROMPTER_SETTINGS };
  }
}

export function persistTeleprompterSettings(
  next: Partial<TeleprompterSettings>,
): TeleprompterSettings {
  const merged = settingsFrom(next, loadTeleprompterSettings());
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PROMPTER_SETTINGS_KEY, JSON.stringify(merged));
    } catch {
      // Settings still apply for this session.
    }
  }
  return merged;
}

const COUNT_IN_EVENT = 'linearbits:count-in';

/** Sets the count-in from outside the prompter, and tells one that is open. */
export function setCountIn(countInSeconds: TeleprompterSettings['countInSeconds']) {
  persistTeleprompterSettings({ countInSeconds });
  window.dispatchEvent(new Event(COUNT_IN_EVENT));
}

/** The pinned prompter shares the dock's window; one in its own window hears it from storage. */
export function onCountIn(listener: (seconds: TeleprompterSettings['countInSeconds']) => void) {
  const tell = () => listener(loadTeleprompterSettings().countInSeconds);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PROMPTER_SETTINGS_KEY) tell();
  };
  window.addEventListener(COUNT_IN_EVENT, tell);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(COUNT_IN_EVENT, tell);
    window.removeEventListener('storage', onStorage);
  };
}
