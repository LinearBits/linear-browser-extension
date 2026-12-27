import {
  ArrowUpRight,
  Circle,
  CircleDot,
  Crosshair,
  Eraser,
  EyeOff,
  Focus,
  Highlighter,
  ListOrdered,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Ruler,
  Search,
  Sparkles,
  Square,
  Stamp,
  Type,
  Zap,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { RecordingTool } from '@linearbits/recording-tools';
import type { TeleprompterSettings } from './types';
import { askInWindow } from './askInWindow';

export type SettingsDeckTab = 'pacing' | 'optics' | 'takes' | 'captions';

export const RECORDING_TOOLS: ReadonlyArray<{ id: RecordingTool; label: string; key: string }> = [
  { id: 'pointer', label: 'Interact', key: '' },
  { id: 'laser', label: 'Laser', key: 'L' },
  { id: 'highlight', label: 'Highlight', key: 'H' },
  { id: 'erase', label: 'Erase', key: 'E' },
  { id: 'zoom', label: 'Zoom region', key: 'Z' },
  { id: 'spotlight', label: 'Spotlight', key: 'S' },
];

export const TOOL_ICONS: Record<RecordingTool, LucideIcon> = {
  pointer: MousePointer2,
  laser: CircleDot,
  highlight: Highlighter,
  pen: PenTool,
  vanish: Sparkles,
  arrow: ArrowUpRight,
  rect: Square,
  ellipse: Circle,
  line: MoveHorizontal,
  step: ListOrdered,
  text: Type,
  stamp: Stamp,
  erase: Eraser,
  zoom: ZoomIn,
  spotlight: Focus,
  blur: EyeOff,
  loupe: Search,
  measure: Ruler,
  zap: Zap,
  'dom-snap': Crosshair,
};

export const POP_OUT_SIZE: Record<
  TeleprompterSettings['windowMode'],
  { width: number; height: number }
> = {
  docked: { width: 820, height: 320 },
  floating: { width: 760, height: 290 },
  pill: { width: 680, height: 250 },
  'obs-pip': { width: 820, height: 320 },
};

export const PIP_PRESET_SIZES: Record<
  NonNullable<TeleprompterSettings['pipPresetSize']>,
  { width: number; height: number }
> = {
  compact: { width: 620, height: 220 },
  webcam: { width: 720, height: 250 },
  standard: { width: 820, height: 320 },
  tall: { width: 860, height: 480 },
};

export const COLUMN_WIDTH: Record<TeleprompterSettings['columnWidth'], string> = {
  'webcam-strip': '22ch',
  narrow: '28ch',
  medium: '42ch',
  wide: 'none',
};

export const FONT_FAMILY_MAP: Record<NonNullable<TeleprompterSettings['fontFamily']>, string> = {
  sans: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  serif: 'Georgia, Cambria, "Times New Roman", Times, serif',
  dyslexia: '"Comic Sans MS", "Trebuchet MS", Verdana, sans-serif',
};

export const FONT_WEIGHT_MAP: Record<NonNullable<TeleprompterSettings['fontWeight']>, number> = {
  normal: 400,
  medium: 550,
  bold: 750,
};

export const LETTER_SPACING_MAP: Record<
  NonNullable<TeleprompterSettings['letterSpacing']>,
  string
> = {
  tight: '-0.02em',
  normal: '0em',
  wide: '0.04em',
};

export const THEMES: Array<[TeleprompterSettings['theme'], string]> = [
  ['studio-dark', 'Studio'],
  ['high-contrast', 'High contrast'],
  ['amber-broadcast', 'Amber'],
  ['transparent', 'Transparent'],
  ['teletext-green', 'Teletext'],
  ['cyber-neon', 'Cyber'],
  ['sepia-warm', 'Sepia'],
  ['paper-light', 'Paper'],
];

export const FILLER_WORDS = new Set([
  'um',
  'uh',
  'umm',
  'uhh',
  'like',
  'basically',
  'literally',
  'actually',
]);

export const SHORTCUTS: Array<[string, string]> = [
  ['Space', 'Play / pause'],
  ['↑ ↓ · PgUp PgDn', 'Previous / next line (clickers too)'],
  ['[ ]', 'Previous / next chapter'],
  ['- =', 'Slower / faster by 5 WPM'],
  ['_ +', 'Smaller / larger text'],
  ['B · R · G', 'Bookmark · retake · golden take'],
  ['E · / · S', 'Inline edit line · quick search · cycle redline mode'],
  ['V · F · M', 'Voice follow · focus lines · mirror'],
  ['1 – 6', 'Interact · laser · highlight · erase · zoom · spotlight'],
  ['U · Y · X · 0', 'Undo · redo · clear marks · reset zoom'],
  ['Ctrl/⌘+Z · Shift+Z', 'Undo / redo tool actions'],
  ['T', 'Transparent mode'],
  ['N', 'Switch to talking points'],
  ['P', 'Pop out always on top / dock'],
  ['Alt+Shift+P', 'Clean view'],
  ['Alt+Shift+K · J', 'Start / stop recording · pause / resume'],
  ['?', 'This sheet'],
  ['Esc', 'Close a panel, then the prompter'],
];

export function clock(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node || typeof node.tagName !== 'string') return false;
  return (
    node.tagName === 'INPUT' ||
    node.tagName === 'TEXTAREA' ||
    node.tagName === 'SELECT' ||
    node.isContentEditable
  );
}

/** Words without punctuation or accents: speech recognition writes "resume" for "résumé". */
export function plainWords(text: string): string[] {
  return text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s]/gu, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** Chrome's reasons for a microphone it will not open, which waiting does not fix. */
export const speechBlocked = (error: unknown): boolean =>
  error === 'not-allowed' || error === 'service-not-allowed';

export function speechRecognitionCtor(): (new () => unknown) | null {
  if (typeof window === 'undefined') return null;
  const speech = window as unknown as {
    SpeechRecognition?: new () => unknown;
    webkitSpeechRecognition?: new () => unknown;
  };
  return speech.SpeechRecognition || speech.webkitSpeechRecognition || null;
}

/** Asks before closing would end a running recording or drop an unsaved take. */
export async function confirmClosePrompter(
  win: Window,
  capture: () => { status: string; hasClip: boolean },
  stopRecording: () => void,
): Promise<boolean> {
  const isRecording = () => ['recording', 'paused'].includes(capture().status);
  if (isRecording()) {
    const stop = await askInWindow(win, {
      title: 'Stop the recording?',
      body: 'The prompter stays open so you can save the take.',
      confirmLabel: 'Stop recording',
      cancelLabel: 'Keep recording',
    });
    if (stop && isRecording()) stopRecording();
    return false;
  }
  if (capture().status !== 'saving' && !capture().hasClip) return true;
  return askInWindow(win, {
    title: 'Close the prompter?',
    body: 'Your last take is only kept here. Save it first if its download did not start.',
    confirmLabel: 'Close prompter',
    cancelLabel: 'Keep open',
  });
}

export function progressKey(scriptId: string, versionId: string): string {
  return `yt-tp-progress:${scriptId}:${versionId}`;
}

export function readProgress(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const line = raw ? Number((JSON.parse(raw) as { line?: unknown }).line) : NaN;
    return Number.isInteger(line) && line > 0 ? line : null;
  } catch {
    return null;
  }
}

export function writeProgress(key: string, line: number): void {
  try {
    if (line > 0) window.localStorage.setItem(key, JSON.stringify({ line, at: Date.now() }));
    else window.localStorage.removeItem(key);
  } catch {
    // Storage is a convenience here.
  }
}

export function playSyncBeep(frequency = 880, durationMs = 90): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    window.setTimeout(() => {
      try {
        osc.stop();
        void ctx.close();
      } catch {
        // Ignore audio context close error.
      }
    }, durationMs);
  } catch {
    // Ignore audio context restrictions in headless environments.
  }
}

export function splitBionicWord(word: string): [string, string] {
  if (word.length <= 1) return [word, ''];
  const boldLen = Math.max(1, Math.ceil(word.length * 0.45));
  return [word.slice(0, boldLen), word.slice(boldLen)];
}

export function isNumberOrComplexityToken(word: string): boolean {
  return /\d/.test(word) || /^O\([^)]+\)/i.test(word);
}

/** Builds viewport font, spacing, casing, alignment, and mirror transform CSS styles. */
export function buildPrompterTransformStyle(
  settings: TeleprompterSettings,
  compactControls: boolean,
): CSSProperties {
  return {
    transform:
      `${settings.mirrorX ? 'scaleX(-1)' : ''} ${settings.mirrorY ? 'scaleY(-1)' : ''}`.trim() ||
      undefined,
    fontSize: compactControls
      ? `min(${settings.fontSize}px, 5.4cqi)`
      : `min(${settings.fontSize}px, 8vw)`,
    lineHeight: settings.lineHeight,
    textTransform: settings.uppercase ? 'uppercase' : 'none',
    fontFamily: FONT_FAMILY_MAP[settings.fontFamily ?? 'sans'],
    fontWeight: FONT_WEIGHT_MAP[settings.fontWeight ?? 'medium'],
    letterSpacing: LETTER_SPACING_MAP[settings.letterSpacing ?? 'normal'],
    textAlign: settings.textAlign ?? 'left',
  };
}
