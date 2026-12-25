/** What the service worker tells the dock about the session and the page kit. */

export interface SessionView {
  rev: number;
  running: boolean;
  elapsed: number;
  asOf: number;
  planned: number;
  title: string;
  pages: number;
  chapters: number;
  lastChapter: string;
  steps: number;
  run: { total: number; index: number; title: string; cue: string; next: string };
}

export type CameraShape = 'circle' | 'rounded' | 'tall';
export type CameraSize = 's' | 'm' | 'l';
export type CameraCorner = 'br' | 'bl' | 'tl' | 'tr';
export type PointerSize = 1 | 1.5 | 2 | 3;

export interface KitView {
  camera: {
    on: boolean;
    shape: CameraShape;
    size: CameraSize;
    corner: CameraCorner;
    mirror: boolean;
  };
  captions: { on: boolean };
  pointer: { size: PointerSize; hideWhenStill: boolean };
  tidy: { on: boolean };
  clickZoom: { on: boolean; scale: number };
  steps: { on: boolean };
  progress: { on: boolean };
  zoom: number;
  muted: boolean;
  typing: boolean;
  cameraFault: string;
  active: boolean;
}

export type KitPart =
  | 'camera'
  | 'captions'
  | 'pointer'
  | 'tidy'
  | 'clickZoom'
  | 'steps'
  | 'progress'
  | 'zoom'
  | 'muted';

export interface KitPrefs {
  card: {
    title: string;
    subtitle: string;
    endTitle: string;
    endSubtitle: string;
    tone: 'dark' | 'light';
  };
  pop: string;
  typewriter: { text: string; speed: 'slow' | 'natural' | 'fast' };
}

export interface SessionVisit {
  at: number;
  url: string;
  host: string;
  title: string;
}

export interface SessionMark {
  id: number;
  at: number;
  kind: 'chapter' | 'good' | 'retake';
  label: string;
}

export interface RunItem {
  id: string;
  url: string;
  host: string;
  title: string;
  cue: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  startedAt: number | null;
  duration: number;
  pages: number;
  chapters: number;
  good: number;
  retakes: number;
  steps: number;
}

export interface SessionExports {
  chapters: { items: Array<{ at: number; title: string }>; problems: string[]; text: string };
  links: string;
  steps: string;
  notes: string;
}

export interface SessionDetail {
  rev: number;
  session: {
    title: string;
    running: boolean;
    planned: number;
    logPages: boolean;
    visits: SessionVisit[];
    marks: SessionMark[];
    steps: Array<{ at: number; text: string }>;
  };
  prefs: { logPages: boolean; usePages: boolean; planned: number; intro: string; outro: string };
  exports: SessionExports;
  history: SessionSummary[];
  run: { items: RunItem[]; index: number };
}

export interface PageCheck {
  linked: boolean;
  zoom?: number;
  viewport?: { width: number; height: number } | null;
  fullscreen?: boolean;
  audible?: boolean;
  muted?: boolean;
}

/** `75_000` → `1:15`; an hour or more → `1:02:03`. */
export function clockLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

export const PLANNED_LENGTHS = [0, 60, 180, 300, 600, 900, 1200, 1800, 2700, 3600] as const;

export const plannedLabel = (seconds: number) =>
  seconds > 0 ? `${Math.round(seconds / 60)} min` : 'Off';
