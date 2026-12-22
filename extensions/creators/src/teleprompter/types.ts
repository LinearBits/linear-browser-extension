import type { Block } from '../scriptBlocks';

type ProductionStatus = 'draft' | 'review' | 'ready' | 'recorded' | 'published';

type ScriptVersionStage = 'raw' | 'problem' | 'method' | 'merged' | 'flagship' | 'edited' | 'final';

type TagColor = 'emerald' | 'amber' | 'sky' | 'violet' | 'rose';

type ScriptCategoryId =
  | 'all'
  | 'flagship'
  | 'merged'
  | 'patterns'
  | 'problems'
  | 'methods'
  | 'curriculum'
  | 'origin'
  | 'platform'
  | 'founder'
  | 'campaigns'
  | 'shorts'
  | 'archive';

interface YouTubeScriptTag {
  id: string;
  scriptId: string;
  tag: string;
  color: TagColor;
  createdAt?: string;
}

export interface YouTubeScriptBookmark {
  id: string;
  scriptId: string;
  versionId: string;
  lineIndex: number;
  blockId?: string;
  chapterTitle: string;
  timestampLabel: string;
  excerpt: string;
  note: string;
  color: TagColor;
  createdAt?: string;
  updatedAt?: string;
}

export interface YouTubeChapter {
  time: string;
  title: string;
}

interface YouTubeScreenshot {
  file: string;
  caption: string;
  chapter?: string;
}

export interface YouTubeScriptVersion {
  id: string;
  scriptId: string;
  versionNumber: number;
  versionLabel: string;
  stage: ScriptVersionStage;
  sourceScriptId?: string;
  title: string;
  durationLabel: string;
  estSeconds: number;
  spokenWords: number;
  transcript: string;
  blocks?: Block[];
  chapters: YouTubeChapter[];
  notes?: string;
  createdAt: string;
}

export interface YouTubeScriptRetake {
  id?: string;
  time: string;
  lineIndex: number;
  text: string;
  versionId?: string;
  kind?: 'retake' | 'golden';
  takeNumber?: number;
}

interface YouTubeReviewAudit {
  status?: string;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  summary?: string;
  verifiedClaims?: string[];
  actionItems?: string[];
  mechanicalIssues?: string[];
}

export interface YouTubeScriptItem {
  id: string;
  captureSourceId?: string;
  captureNotesByVersion?: Record<string, { bookmarkIds: string[]; retakeKeys: string[] }>;
  title: string;
  alternateTitles?: string[];
  categoryId: Exclude<ScriptCategoryId, 'all'>;
  series: string;
  pattern: string;
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'All Levels';
  leetcodeNumber?: number | undefined;
  productionStatus: ProductionStatus;
  activeVersionId: string;
  activeVersionNumber: number;
  isBookmarked: boolean;
  isPinned: boolean;
  isFeatured?: boolean;
  isStaged?: boolean;
  stagedNote?: string;
  stagedAt?: string;
  isArchived?: boolean;
  archivedAt?: string;
  keyConcept: string;
  thumbnailIdea: string;
  youtubeDesc: string;
  pinnedComment?: string;
  estimatedMinutes?: number;
  slug?: string;
  shortsHooks?: string[];
  assetBase?: string;
  visualCues: string[];
  screenshots?: YouTubeScreenshot[];
  review?: YouTubeReviewAudit;
  retakes?: YouTubeScriptRetake[];
  versions: YouTubeScriptVersion[];
  tags: YouTubeScriptTag[];
  bookmarks: YouTubeScriptBookmark[];
  createdAt: string;
  updatedAt: string;
}

type ParsedLineKind =
  | 'chapter'
  | 'cue-camera'
  | 'cue-demo'
  | 'cue-action'
  | 'cue-shot'
  | 'cue-code'
  | 'callout-key'
  | 'callout-trap'
  | 'callout-complexity'
  | 'bullet'
  | 'speech';

export type TeleprompterRedlineMode = 'speculate' | 'replacement' | 'original';

export interface RedlineSpan {
  index: number;
  annotationIndex?: number | undefined;
  kind: 'text' | 'redline' | 'comment';
  raw: string;
  start: number;
  end: number;
  text: string;
  originalText?: string | undefined;
  replacementText?: string | undefined;
  comment?: string | undefined;
}

export interface ScriptRedlineAuditItem {
  id: string;
  lineIndex: number;
  annotationIndex: number;
  kind: 'replacement' | 'strikethrough' | 'insertion' | 'comment';
  timestampLabel: string;
  chapterTitle: string;
  originalText: string;
  replacementText: string;
  comment: string;
  rawToken: string;
  lineExcerpt: string;
}

export interface ParsedTranscriptLine {
  index: number;
  raw: string;
  kind: ParsedLineKind;
  timestamp?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  cueTag?: string;
  cueBody?: string;
  shotFile?: string;
  shotCaption?: string;
  text: string;
  spokenWords: number;
  cumulativeSeconds: number;
  cumulativeTimestamp: string;
}

type TeleprompterTheme =
  | 'studio-dark'
  | 'high-contrast'
  | 'amber-broadcast'
  | 'transparent'
  | 'teletext-green'
  | 'cyber-neon'
  | 'sepia-warm'
  | 'paper-light';

type TeleprompterFontFamily = 'sans' | 'mono' | 'serif' | 'dyslexia';

type TeleprompterPunctuationPause = 'off' | 'natural' | 'dramatic';

type TeleprompterCameraTarget = 'off' | 'top-center' | 'top-left' | 'top-right';

export interface TeleprompterSettings {
  wpm: number;
  countInSeconds: 0 | 1 | 3 | 5 | 10;
  scrollSpeedPx: number;
  fontSize: number;
  lineHeight: number;
  mirrorX: boolean;
  mirrorY: boolean;
  eyeLinePercent: number;
  showEyeLine: boolean;
  showCues: boolean;
  uppercase: boolean;
  theme: TeleprompterTheme;
  surfaceOpacity: number;
  mode: 'Auto WPM Karaoke' | 'Voice Follow (Web Speech)' | 'Smooth Scroll' | 'Manual Step';
  windowMode: 'docked' | 'floating' | 'pill' | 'obs-pip';
  /** Open in an always-on-top picture-in-picture window when the browser allows it. */
  popOut: boolean;
  recordMic: boolean;
  /** Dim every line except the lines around the active one. */
  focusLines: boolean;
  columnWidth: 'narrow' | 'medium' | 'wide' | 'webcam-strip';
  // Pacing & Flow (50+ Studio features)
  speedRamp?: boolean;
  punctuationPause?: TeleprompterPunctuationPause;
  chapterPauseMs?: 0 | 800 | 1500 | 2500;
  autoPauseOnDemo?: boolean;
  phraseChunkWords?: 1 | 2 | 3;
  countInBeep?: boolean;
  targetDurationSec?: number;
  /** Talking points: the length to aim for, in minutes. 0 shows no target. */
  pointsMinutes?: number;
  loopStartLine?: number | null;
  loopEndLine?: number | null;
  // Optics & Bionic Reading
  bionicReading?: boolean;
  fontFamily?: TeleprompterFontFamily;
  fontWeight?: 'normal' | 'medium' | 'bold';
  letterSpacing?: 'tight' | 'normal' | 'wide';
  textAlign?: 'left' | 'center' | 'justify';
  focusWindowSize?: 1 | 3 | 5;
  readingRuler?: boolean;
  cameraTargetPosition?: TeleprompterCameraTarget;
  highlightNumbers?: boolean;
  showPhonetics?: boolean;
  glassBlurPx?: number;
  // Takes, Coaching & Session
  fillerDetector?: boolean;
  overtimeAlertMin?: number;
  showSubChapterMinimap?: boolean;
  showLineNumbers?: boolean;
  redlineMode?: TeleprompterRedlineMode;
  // Hardware & Layout
  gamepadEnabled?: boolean;
  autoHideControlsOnPlay?: boolean;
  pipPresetSize?: 'compact' | 'webcam' | 'standard' | 'tall';
}
