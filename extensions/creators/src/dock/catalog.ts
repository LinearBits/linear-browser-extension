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
import { ALL_RECORDING_TOOLS, type RecordingTool } from '@linearbits/recording-tools';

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

const TOOL_HINTS: Partial<Record<RecordingTool, string>> = {
  pointer: 'Click and scroll the page normally',
  laser: 'A glowing dot that follows the cursor',
  highlight: 'Marker strokes that stay on the page',
  pen: 'Thin precise ink',
  vanish: 'Ink that fades after a few seconds',
  arrow: 'Drag to point at something',
  rect: 'Drag to frame a region',
  ellipse: 'Drag to circle a region',
  line: 'Drag a straight line',
  step: 'Click to drop numbered badges',
  text: 'Click to place a callout',
  stamp: 'Click to drop the chosen stamp',
  erase: 'Click a mark to remove it',
  zoom: 'Drag a region to zoom into it',
  spotlight: 'Drag a region; the rest dims',
  loupe: 'Magnifier under the cursor',
  measure: 'Drag to measure pixels',
  blur: 'Drag to blur private details',
  zap: 'Click an element to hide it',
  'dom-snap': 'Hover to outline page elements',
};

// Short names that fit the dock's tool grid and tooltips.
const TOOL_LABELS: Record<RecordingTool, string> = {
  pointer: 'Interact',
  laser: 'Laser',
  highlight: 'Highlight',
  pen: 'Pen',
  vanish: 'Vanishing ink',
  arrow: 'Arrow',
  rect: 'Box',
  ellipse: 'Circle',
  line: 'Line',
  step: 'Step badge',
  text: 'Callout',
  stamp: 'Stamp',
  erase: 'Erase',
  zoom: 'Zoom',
  spotlight: 'Spotlight',
  loupe: 'Magnifier',
  measure: 'Ruler',
  blur: 'Blur',
  zap: 'Hide element',
  'dom-snap': 'Inspect',
};

export interface ToolEntry {
  id: RecordingTool;
  label: string;
  key: string;
  hint: string;
}

export const TOOLS: Record<RecordingTool, ToolEntry> = Object.fromEntries(
  ALL_RECORDING_TOOLS.map((tool) => [
    tool.id,
    { id: tool.id, label: TOOL_LABELS[tool.id], key: tool.key, hint: TOOL_HINTS[tool.id] ?? '' },
  ]),
) as Record<RecordingTool, ToolEntry>;

export type GroupId = 'mark' | 'shape' | 'focus' | 'privacy';

export type MenuId =
  | GroupId
  | 'color'
  | 'stage'
  | 'scenes'
  | 'session'
  | 'studio'
  | 'prompter'
  | 'layout'
  | 'more'
  | 'retakes'
  | 'keys'
  | 'palette';

export const MENU_TITLES: Record<MenuId, string> = {
  mark: 'Mark',
  shape: 'Shapes',
  focus: 'Focus',
  privacy: 'Privacy',
  color: 'Ink',
  stage: 'Stage',
  scenes: 'Timer & scenes',
  session: 'Session',
  studio: 'Studio',
  prompter: 'Prompter',
  layout: 'Layout',
  more: 'More',
  retakes: 'Take markers',
  keys: 'Keyboard shortcuts',
  palette: 'Search',
};

export const GROUPS: ReadonlyArray<{ id: GroupId; label: string; tools: RecordingTool[] }> = [
  { id: 'mark', label: 'Mark', tools: ['highlight', 'pen', 'vanish', 'laser'] },
  {
    id: 'shape',
    label: 'Shapes',
    tools: ['arrow', 'rect', 'ellipse', 'line', 'step', 'text', 'stamp'],
  },
  { id: 'focus', label: 'Focus', tools: ['spotlight', 'zoom', 'loupe', 'measure'] },
  { id: 'privacy', label: 'Privacy', tools: ['blur', 'zap', 'dom-snap'] },
];

export function groupOf(tool: RecordingTool | undefined): GroupId | null {
  return GROUPS.find((group) => tool && group.tools.includes(tool))?.id ?? null;
}

/** Letter → tool, the same single-key layout the page overlay uses with Alt+Shift. */
export function toolForKey(key: string): RecordingTool | null {
  const upper = key.toUpperCase();
  return ALL_RECORDING_TOOLS.find((tool) => tool.key && tool.key === upper)?.id ?? null;
}

export const BOARDS = [
  ['off', 'Page', '1'],
  ['whiteboard', 'White', '2'],
  ['blackboard', 'Black', '3'],
  ['blueprint', 'Blueprint', '4'],
  ['dots', 'Dots', '5'],
  ['split-board', 'Split', '6'],
] as const;

export const GRIDS = [
  ['off', 'None', 'shift+1'],
  ['thirds', 'Thirds', 'shift+2'],
  ['golden', 'Golden', 'shift+3'],
  ['square', 'Square', 'shift+4'],
  ['center', 'Centre', 'shift+5'],
] as const;

export const SAFE_FRAMES = [
  ['off', 'None', 'q'],
  ['16:9', '16:9', 'w'],
  ['9:16', '9:16', 'e'],
  ['4:3', '4:3', 't'],
] as const;

export const PAGE_FILTERS = [
  ['none', 'None', '1'],
  ['grayscale', 'Mono', '2'],
  ['contrast', 'Contrast', '3'],
  ['invert', 'Invert', '4'],
  ['sepia', 'Sepia', '5'],
] as const;

export const RECORDING_SIZES = [
  ['fit', 'Fit screen', '1'],
  ['720p', '1280×720', '2'],
  ['1080p', '1920×1080', '3'],
] as const;

export type RecordingSize = (typeof RECORDING_SIZES)[number][0];

export const VANISH_DURATIONS = [
  [2, '2s', 'shift+1'],
  [4, '4s', 'shift+2'],
  [8, '8s', 'shift+3'],
  [15, '15s', 'shift+4'],
] as const;

export const ARROW_STYLES = [
  ['straight', 'Straight', 's'],
  ['curved', 'Curved', 'v'],
  ['double', 'Double', 'd'],
] as const;

export const LOUPE_FACTORS = [
  [1.5, '1.5×', 'shift+1'],
  [2, '2×', 'shift+2'],
  [3, '3×', 'shift+3'],
  [4, '4×', 'shift+4'],
] as const;

export const BLUR_STYLES = [
  ['gaussian', 'Soft', 'g'],
  ['pixelate', 'Mosaic', 'm'],
] as const;

export const HIGHLIGHT_BLENDS = [
  ['multiply', 'Translucent', 't'],
  ['screen', 'Luminous', 'n'],
  ['normal', 'Solid', 'o'],
] as const;

export const CALLOUT_SIZES = [
  ['standard', 'Standard', 'k'],
  ['large', 'Large', 'l'],
  ['display', 'Display', 'z'],
] as const;

export const CALLOUT_THEMES = [
  ['dark', 'Dark', 'g'],
  ['accent', 'Accent', 'x'],
  ['outline', 'Outline', 'q'],
] as const;

export const LETTERBOX_RATIOS = [
  ['cinema', '2.35:1', 'i', 'Cinema'],
  ['2.39:1', '2.39:1', 'a', 'Anamorphic'],
  ['1.85:1', '1.85:1', 'f', 'Flat'],
  ['1:1', '1:1', 's', 'Square'],
] as const;

export const DOCK_EDGES = [
  ['left', 'Left', 'shift+ArrowLeft'],
  ['bottom-center', 'Bottom', 'shift+ArrowDown'],
  ['top-center', 'Top', 'shift+ArrowUp'],
  ['right', 'Right', 'shift+ArrowRight'],
] as const;

export type DockEdge = (typeof DOCK_EDGES)[number][0];

export const DEFAULT_DOCK_EDGE: DockEdge = 'bottom-center';

export const isDockEdge = (value: unknown): value is DockEdge =>
  DOCK_EDGES.some(([edge]) => edge === value);

export const isVerticalEdge = (edge: DockEdge) => edge === 'left' || edge === 'right';
