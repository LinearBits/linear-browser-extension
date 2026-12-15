import { type CSSProperties, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_COLOR_NAMES,
  type RecordingTool,
  type RecordingToolsCommand,
  type RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import { GROUPS, TOOLS, TOOL_ICONS, type GroupId } from './catalog';
import type { DockTarget } from './useCaptureLink';

export type MenuId = GroupId | 'color' | 'stage' | 'prompter' | 'layout' | 'more' | 'retakes';
export type Send = (command: RecordingToolsCommand) => void;

export interface RetakeMarker {
  id: number;
  time: string;
  type: 'retake' | 'good';
  label: string;
}

export interface LayoutInfo {
  viewport: { width: number; height: number };
  scale: number;
  cropTop: number;
  fitted: boolean;
  clean: boolean;
  reservedBelow: number;
}

export const RETAKES_KEY = 'linearbits.dock.retakes';
export const GROUP_TOOLS_KEY = 'linearbits.dock.groupTools';
export const SLIM_KEY = 'linearbits.dock.slim';

export const PROMPTER_MENU_KEYS: Partial<Record<string, string>> = {
  '-': '-',
  '=': '=',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  '[': '[',
  ']': ']',
  b: 'b',
  B: 'b',
  r: 'r',
  R: 'r',
};

const WIDTHS = [
  [4, 'Fine'],
  [10, 'Medium'],
  [18, 'Bold'],
] as const;

const STYLES = [
  ['solid', 'Solid'],
  ['dashed', 'Dashed'],
  ['glow', 'Glow'],
] as const;

export const pinningSupported = () => 'documentPictureInPicture' in window;

export function readSavedRetakes(): RetakeMarker[] {
  try {
    const raw = sessionStorage.getItem(RETAKES_KEY);
    const items: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(items)
      ? items
          .filter(
            (item): item is RetakeMarker =>
              Boolean(item) &&
              Number.isFinite((item as RetakeMarker).id) &&
              typeof (item as RetakeMarker).time === 'string' &&
              typeof (item as RetakeMarker).label === 'string' &&
              ['retake', 'good'].includes((item as RetakeMarker).type),
          )
          .slice(0, 500)
      : [];
  } catch {
    return [];
  }
}

export function saveRetakes(items: RetakeMarker[]) {
  try {
    sessionStorage.setItem(RETAKES_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage unavailability.
  }
}

/** Annotations: what Clear (C) removes — marks, blurs, the spotlight and a zoom. */
export function hasAnnotations(snapshot: RecordingToolsSnapshot | null): boolean {
  return Boolean(
    snapshot &&
      (snapshot.marks > 0 || snapshot.spotlight || typeof snapshot.zoomScale === 'number'),
  );
}

/** Anything at all on the page: what Clear everything (⇧C) undoes, saved scenes aside. */
export function hasPageEffects(snapshot: RecordingToolsSnapshot | null): boolean {
  if (!snapshot) return false;
  return (
    hasAnnotations(snapshot) ||
    (snapshot.boardMode ?? 'off') !== 'off' ||
    (snapshot.gridMode ?? 'off') !== 'off' ||
    (snapshot.safeFrame ?? 'off') !== 'off' ||
    (snapshot.pageFilter ?? 'none') !== 'none' ||
    Boolean(snapshot.zappedCount) ||
    Boolean(snapshot.autoRedactedCount) ||
    [
      snapshot.lowerThird,
      snapshot.watermark,
      snapshot.complexityBadge,
      snapshot.letterbox,
      snapshot.agendaCard,
      snapshot.timerVisible,
      snapshot.readingGuide,
      snapshot.crosshair,
      snapshot.clickRipple,
      snapshot.cursorHalo,
      snapshot.keystrokeHud,
      snapshot.cometTrail,
      snapshot.designMode,
      snapshot.freezeAnimations,
      snapshot.scrollLock,
      snapshot.autoScroll,
    ].some(Boolean)
  );
}

export function readSlim(): boolean {
  try {
    return localStorage.getItem(SLIM_KEY) === 'true';
  } catch {
    return false;
  }
}

export function readGroupTools(): Record<GroupId, RecordingTool> {
  const fallback = Object.fromEntries(GROUPS.map((group) => [group.id, group.tools[0]])) as Record<
    GroupId,
    RecordingTool
  >;
  try {
    const saved = JSON.parse(localStorage.getItem(GROUP_TOOLS_KEY) || '{}') as Record<
      string,
      string
    >;
    for (const group of GROUPS) {
      const tool = saved[group.id] as RecordingTool | undefined;
      if (tool && group.tools.includes(tool)) fallback[group.id] = tool;
    }
  } catch {
    // Storage is unavailable; use each group's first tool.
  }
  return fallback;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="dock-kbd">{children}</kbd>;
}

export function IconButton({
  icon: Icon,
  label,
  shortcut,
  active = false,
  disabled = false,
  expanded,
  className = '',
  onClick,
  children,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string | undefined;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  expanded?: boolean | undefined;
  className?: string | undefined;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`dock-btn ${active ? 'is-active' : ''} ${className}`}
      aria-label={label}
      aria-pressed={expanded === undefined ? active : undefined}
      aria-expanded={expanded}
      aria-keyshortcuts={shortcut}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={18} strokeWidth={2} aria-hidden="true" />
      {children}
    </button>
  );
}

export function SplitButton({
  icon,
  label,
  shortcut,
  active,
  open,
  disabled,
  onMain,
  onMenu,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string | undefined;
  active: boolean;
  open: boolean;
  disabled?: boolean | undefined;
  onMain: () => void;
  onMenu: () => void;
}) {
  return (
    <span className={`dock-split ${open ? 'is-open' : ''}`}>
      <IconButton
        icon={icon}
        label={label}
        {...(shortcut ? { shortcut } : {})}
        active={active}
        disabled={Boolean(disabled)}
        onClick={onMain}
      />
      <button
        type="button"
        className="dock-caret"
        aria-label={`${label} options`}
        aria-expanded={open}
        title={`${label} options`}
        disabled={disabled}
        onClick={onMenu}
      >
        <ChevronDown size={12} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </span>
  );
}

export function Section({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean | undefined;
}) {
  return (
    <section className={`dock-section ${wide ? 'is-wide' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function Chip({
  active = false,
  onClick,
  children,
  title,
  disabled = false,
}: {
  active?: boolean | undefined;
  onClick: () => void;
  children: ReactNode;
  title?: string | undefined;
  disabled?: boolean | undefined;
}) {
  return (
    <button
      type="button"
      className={`dock-chip ${active ? 'is-active' : ''}`}
      aria-pressed={active}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function ToolGrid({
  tools,
  current,
  onPick,
}: {
  tools: RecordingTool[];
  current: RecordingTool | undefined;
  onPick: (tool: RecordingTool) => void;
}) {
  return (
    <div className="dock-tool-grid" role="group" aria-label="Tools">
      {tools.map((id) => {
        const tool = TOOLS[id];
        const Icon = TOOL_ICONS[id];
        return (
          <button
            key={id}
            type="button"
            className={`dock-tool ${current === id ? 'is-active' : ''}`}
            aria-pressed={current === id}
            title={tool.hint}
            onClick={() => onPick(id)}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{tool.label}</span>
            {tool.key ? <Kbd>{tool.key}</Kbd> : null}
          </button>
        );
      })}
    </div>
  );
}

export function Palette({
  snapshot,
  send,
  compact = false,
}: {
  snapshot: RecordingToolsSnapshot | null;
  send: Send;
  compact?: boolean | undefined;
}) {
  const isCustomColor = Boolean(
    snapshot?.color &&
      !HIGHLIGHT_COLORS.includes(snapshot.color as (typeof HIGHLIGHT_COLORS)[number]),
  );

  return (
    <>
      <div className="dock-swatches" role="group" aria-label="Colour">
        {HIGHLIGHT_COLORS.map((hex, index) => (
          <button
            key={hex}
            type="button"
            className={`dock-swatch ${snapshot?.color === hex ? 'is-active' : ''}`}
            style={{ '--swatch': hex } as CSSProperties}
            aria-label={HIGHLIGHT_COLOR_NAMES[index]}
            aria-pressed={snapshot?.color === hex}
            title={`${HIGHLIGHT_COLOR_NAMES[index]} (${index + 1})`}
            onClick={() => send({ type: 'color', color: hex })}
          />
        ))}
        <label
          className={`dock-swatch dock-swatch-custom ${isCustomColor ? 'is-active' : ''}`}
          style={{ '--swatch': snapshot?.color || '#34d399' } as CSSProperties}
          title={`Custom Hex Color (${snapshot?.color || '#34d399'})`}
        >
          <input
            type="color"
            value={
              snapshot?.color && /^#[0-9a-fA-F]{6}$/i.test(snapshot.color)
                ? snapshot.color
                : '#34d399'
            }
            className="dock-color-picker-input"
            onChange={(e) => send({ type: 'custom-color', color: e.target.value })}
          />
          <span className="dock-custom-plus">+</span>
        </label>
      </div>
      {compact ? null : (
        <div className="dock-row">
          <div className="dock-chips" role="group" aria-label="Stroke width">
            {WIDTHS.map(([width, label]) => (
              <Chip
                key={width}
                active={snapshot?.strokeWidth === width}
                onClick={() => send({ type: 'stroke-width', width })}
              >
                <span
                  className="dock-stroke"
                  style={{ height: Math.max(2, width / 3) }}
                  aria-hidden="true"
                />
                {label}
              </Chip>
            ))}
          </div>
          <div className="dock-chips" role="group" aria-label="Stroke style">
            {STYLES.map(([style, label]) => (
              <Chip
                key={style}
                active={snapshot?.strokeStyle === style}
                onClick={() => send({ type: 'stroke-style', style })}
              >
                {label}
              </Chip>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function Toggle({
  on,
  label,
  onClick,
  title,
}: {
  on: boolean | undefined;
  label: string;
  onClick: () => void;
  title?: string | undefined;
}) {
  return (
    <Chip active={Boolean(on)} onClick={onClick} {...(title ? { title } : {})}>
      <span className={`dock-led ${on ? 'is-on' : ''}`} aria-hidden="true" />
      {label}
    </Chip>
  );
}

export function TargetChip({
  connected,
  target,
  onFocus,
  onOpenSite,
}: {
  connected: boolean;
  target: DockTarget | null;
  onFocus: () => void;
  onOpenSite: () => void;
}) {
  if (!connected)
    return (
      <span className="dock-target is-idle" role="status">
        <span className="dock-dot" aria-hidden="true" />
        <span className="dock-target-text">Connecting…</span>
      </span>
    );
  if (!target)
    return (
      <button
        type="button"
        className="dock-target is-missing"
        onClick={onOpenSite}
        title="Open a LinearBits page to record"
      >
        <span className="dock-dot" aria-hidden="true" />
        <span className="dock-target-text">
          <b>Open LinearBits</b>
          <small>No page linked</small>
        </span>
      </button>
    );
  return (
    <button
      type="button"
      className="dock-target is-linked"
      onClick={onFocus}
      title={`Drawing on “${target.title}”. Click to show that page.`}
    >
      <span className="dock-dot" aria-hidden="true" />
      <span className="dock-target-text">
        <b>{target.host}</b>
        <small>{target.path === '/' ? target.title : target.path}</small>
      </span>
    </button>
  );
}

export function OBSGuide() {
  return (
    <ol className="dock-steps">
      <li>
        In OBS add <b>macOS Screen Capture</b> → Method <b>Window Capture</b>, and pick the
        LinearBits page window.
      </li>
      <li>The dock and prompter are separate windows, so the recording never shows them.</li>
      <li>
        <b>Display Capture</b> records the whole screen, controls included. Use Window Capture.
      </li>
    </ol>
  );
}
