import type { CSSProperties, ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_COLOR_NAMES,
  type RecordingTool,
  type RecordingToolsCommand,
  type RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import { GROUPS, TOOLS, TOOL_ICONS, type GroupId } from './catalog';
import { barKeyProps, keyProps, keycap } from './shortcuts';
import type { DockTarget } from './useCaptureLink';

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

const WIDTHS = [
  [4, 'Fine', 'f'],
  [10, 'Medium', 'm'],
  [18, 'Bold', 'b'],
] as const;

const STYLES = [
  ['solid', 'Solid', 's'],
  ['dashed', 'Dashed', 'd'],
  ['glow', 'Glow', 'g'],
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

const withKey = (label: string, key?: string) => (key ? `${label} (${keycap(key)})` : label);

export function IconButton({
  icon: Icon,
  label,
  shortcut,
  active = false,
  disabled = false,
  expanded,
  onClick,
  children,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string | undefined;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  expanded?: boolean | undefined;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`dock-btn ${active || expanded ? 'is-active' : ''}`}
      aria-label={label}
      aria-pressed={expanded === undefined ? active : undefined}
      aria-expanded={expanded}
      {...barKeyProps(shortcut)}
      title={withKey(label, shortcut)}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={16} strokeWidth={2} aria-hidden="true" />
      {children}
    </button>
  );
}

export function SplitButton({
  icon,
  label,
  shortcut,
  menuShortcut,
  active,
  open,
  disabled,
  onMain,
  onMenu,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: string | undefined;
  menuShortcut: string;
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
        shortcut={shortcut}
        active={active}
        disabled={disabled}
        onClick={onMain}
      />
      <button
        type="button"
        className="dock-caret"
        aria-label={`${label} options`}
        aria-expanded={open}
        {...barKeyProps(menuShortcut)}
        title={withKey(`${label} options`, menuShortcut)}
        disabled={disabled}
        onClick={onMenu}
      >
        <ChevronDown size={10} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * A captioned grid of equal cells. `wide` spans the whole menu; `narrow` is the column count in
 * the slimmer menu of a side dock.
 */
export function Section({
  title,
  children,
  cols = 3,
  narrow = Math.min(cols, 3),
  wide = false,
}: {
  title: string;
  children: ReactNode;
  cols?: number;
  narrow?: number;
  wide?: boolean;
}) {
  return (
    <section className={`dock-section ${wide ? 'is-wide' : ''}`} aria-label={title}>
      <h3>{title}</h3>
      <div className="dock-grid" style={{ '--cols': cols, '--narrow': narrow } as CSSProperties}>
        {children}
      </div>
    </section>
  );
}

/** One action in a menu. The shortcut is required: it is drawn on the cell and runs it. */
export function Cell({
  shortcut,
  icon: Icon,
  label,
  children,
  active,
  primary = false,
  disabled = false,
  title,
  onClick,
  type = 'button',
}: {
  shortcut: string;
  icon?: LucideIcon | undefined;
  /** Accessible name when the visible content is not enough. */
  label?: string | undefined;
  children?: ReactNode;
  active?: boolean | undefined;
  primary?: boolean | undefined;
  disabled?: boolean | undefined;
  title?: string | undefined;
  onClick?: (() => void) | undefined;
  type?: 'button' | 'submit';
}) {
  const hint = title ?? label ?? (typeof children === 'string' ? children : undefined);
  return (
    <button
      type={type}
      className={`dock-cell ${active ? 'is-active' : ''} ${primary ? 'is-primary' : ''}`}
      aria-label={label}
      aria-pressed={active}
      title={hint ? withKey(hint, shortcut) : keycap(shortcut)}
      disabled={disabled}
      onClick={onClick}
      {...keyProps(shortcut)}
    >
      {Icon ? <Icon size={14} aria-hidden="true" /> : null}
      {children ? <span className="dock-cell-text">{children}</span> : null}
    </button>
  );
}

export function ToolCells({
  tools,
  current,
  onPick,
}: {
  tools: RecordingTool[];
  current: RecordingTool | undefined;
  onPick: (tool: RecordingTool) => void;
}) {
  return (
    <Section title="Tools" cols={4} narrow={2} wide>
      {tools.map((id) => (
        <Cell
          key={id}
          shortcut={TOOLS[id].key.toLowerCase()}
          icon={TOOL_ICONS[id]}
          active={current === id}
          title={TOOLS[id].hint}
          onClick={() => onPick(id)}
        >
          {TOOLS[id].label}
        </Cell>
      ))}
    </Section>
  );
}

interface InkProps {
  snapshot: RecordingToolsSnapshot | null;
  send: Send;
}

export function Swatches({ snapshot, send }: InkProps) {
  const color = snapshot?.color;
  const isCustom = Boolean(
    color && !HIGHLIGHT_COLORS.includes(color as (typeof HIGHLIGHT_COLORS)[number]),
  );
  const custom = color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#34d399';
  return (
    <Section title="Ink" cols={9} narrow={9}>
      {HIGHLIGHT_COLORS.map((hex, index) => (
        <button
          key={hex}
          type="button"
          className={`dock-swatch ${color === hex ? 'is-active' : ''}`}
          style={{ '--swatch': hex } as CSSProperties}
          aria-label={HIGHLIGHT_COLOR_NAMES[index]}
          aria-pressed={color === hex}
          title={`${HIGHLIGHT_COLOR_NAMES[index]} (${index + 1})`}
          onClick={() => send({ type: 'color', color: hex })}
          {...keyProps(String(index + 1))}
        />
      ))}
      <label
        className={`dock-swatch is-custom ${isCustom ? 'is-active' : ''}`}
        style={{ '--swatch': custom } as CSSProperties}
        title={`Custom colour ${custom} (9)`}
        data-keycap="9"
      >
        <input
          type="color"
          aria-label="Custom colour"
          value={custom}
          onChange={(event) => send({ type: 'custom-color', color: event.target.value })}
          {...keyProps('9')}
        />
      </label>
    </Section>
  );
}

export function InkSections({ snapshot, send }: InkProps) {
  return (
    <>
      <Swatches snapshot={snapshot} send={send} />
      <Section title="Stroke width">
        {WIDTHS.map(([width, label, key]) => (
          <Cell
            key={width}
            shortcut={key}
            active={snapshot?.strokeWidth === width}
            onClick={() => send({ type: 'stroke-width', width })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Stroke style">
        {STYLES.map(([style, label, key]) => (
          <Cell
            key={style}
            shortcut={key}
            active={snapshot?.strokeStyle === style}
            onClick={() => send({ type: 'stroke-style', style })}
          >
            {label}
          </Cell>
        ))}
      </Section>
    </>
  );
}

export function TargetButton({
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
      <span className="dock-target is-idle" role="status" title="Connecting…">
        <span className="dock-dot" aria-hidden="true" />
        <span className="dock-sr">Connecting…</span>
      </span>
    );
  return (
    <button
      type="button"
      className={`dock-target ${target ? 'is-linked' : 'is-missing'}`}
      {...barKeyProps('q')}
      title={
        target
          ? `Drawing on “${target.title}”. Click to show that page. (Q)`
          : 'No page linked. Open a LinearBits page to record (Q)'
      }
      onClick={target ? onFocus : onOpenSite}
    >
      <span className="dock-dot" aria-hidden="true" />
      <span className="dock-sr">
        {target ? `Linked to ${target.host}. Show the page` : 'Open LinearBits'}
      </span>
    </button>
  );
}

/** A text input in a menu grid. Its shortcut focuses it; Enter submits, Esc leaves. */
export function Field({
  shortcut,
  label,
  value,
  maxLength,
  span = 1,
  onChange,
}: {
  shortcut: string;
  label: string;
  value: string;
  maxLength: number;
  span?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label
      className="dock-field"
      style={{ gridColumn: `span ${span}` }}
      data-keycap={keycap(shortcut)}
      title={withKey(label, shortcut)}
    >
      <input
        type="text"
        aria-label={label}
        placeholder={label}
        value={value}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        {...keyProps(shortcut)}
      />
    </label>
  );
}
