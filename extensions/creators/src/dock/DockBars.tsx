import type { ReactNode } from 'react';
import {
  BookmarkPlus,
  Clapperboard,
  Ellipsis,
  Flag,
  LayoutTemplate,
  ListVideo,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorPlay,
  Redo2,
  RotateCcw,
  Search,
  Timer,
  Trash2,
  Undo2,
  Video,
} from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  type RecordingTool,
  type RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import { GROUPS, TOOLS, TOOL_ICONS, type GroupId, type MenuId } from './catalog';
import {
  IconButton,
  SplitButton,
  TargetButton,
  hasAnnotations,
  hasPageEffects,
  type Send,
} from './dockPrimitives';
import { clockLabel, plannedLabel } from './deskTypes';
import { DOCK_KEYS, MENU_KEYS, barKeyProps, keycap } from './shortcuts';
import type { MicController } from './dockTrayTypes';
import type { DockActionResult, DockTarget } from './useCaptureLink';
import type { Desk } from './useDesk';

interface DockBarsProps {
  slim: boolean;
  vertical: boolean;
  linked: boolean;
  connected: boolean;
  target: DockTarget | null;
  snapshot: RecordingToolsSnapshot | null;
  tool: RecordingTool | undefined;
  lastTool: RecordingTool;
  groupTools: Record<GroupId, RecordingTool>;
  currentColor: string;
  menu: MenuId | null;
  retakesCount: number;
  prompterShown: boolean;
  mic: MicController;
  desk: Desk;
  action: (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
  select: (tool: RecordingTool) => void;
  send: Send;
  resetAll: () => Promise<void>;
  toggleMenu: (id: MenuId) => void;
  toggleSlim: () => void;
  openPrompter: () => void;
  closePrompter: () => void;
}

/** A group of related controls, two lanes deep. */
function Pod({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="dock-pod" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** The take clock: everything noted during a take is timed from it. */
function ClockButton({ desk }: { desk: Desk }) {
  const session = desk.session;
  const running = session?.running === true;
  const planned = session?.planned ?? 0;
  const over = planned > 0 && desk.elapsed > planned * 1000;
  const time = clockLabel(desk.elapsed);
  const state = running ? 'running' : desk.elapsed > 0 ? 'paused' : 'not started';
  return (
    <button
      type="button"
      className={`dock-clock ${running ? 'is-running' : ''} ${over ? 'is-over' : ''}`}
      aria-label={`Take clock ${time}, ${state}`}
      aria-pressed={running}
      disabled={!session}
      {...barKeyProps(DOCK_KEYS.clock)}
      title={`Take clock, ${state}${planned ? `, aiming for ${plannedLabel(planned)}` : ''}. Click to ${running ? 'pause' : 'start'} (${keycap(DOCK_KEYS.clock)})`}
      onClick={() => void desk.toggleClock()}
    >
      <span className="dock-clock-time">{time}</span>
      <span className="dock-clock-sub">
        {session && (session.chapters || session.pages)
          ? `${session.chapters} ch · ${session.pages} pg`
          : running
            ? 'Recording'
            : 'Take clock'}
      </span>
    </button>
  );
}

function MicMeter({ mic }: { mic: MicController }) {
  if (!mic.active) return null;
  const Icon = mic.muted ? MicOff : Mic;
  return (
    <button
      type="button"
      className={`dock-btn dock-mic ${mic.level > 85 ? 'is-hot' : mic.level > 60 ? 'is-loud' : ''}`}
      aria-label={mic.muted ? 'Unmute microphone meter' : 'Mute microphone meter'}
      aria-pressed={mic.muted}
      {...barKeyProps(DOCK_KEYS.mute)}
      title={`Mic level ${mic.level}%. Click to ${mic.muted ? 'unmute' : 'mute'} (⇧U), stop with ⇧V`}
      onClick={mic.toggleMute}
    >
      <Icon size={14} aria-hidden="true" />
      <span className="dock-vu" aria-hidden="true">
        <span style={{ width: `${mic.muted ? 0 : mic.level}%` }} />
      </span>
    </button>
  );
}

/** The dock toolbar: every tool, or the slim strip that keeps a take going. */
export function DockBars({
  slim,
  vertical,
  linked,
  connected,
  target,
  snapshot,
  tool,
  lastTool,
  groupTools,
  currentColor,
  menu,
  retakesCount,
  prompterShown,
  mic,
  desk,
  action,
  select,
  send,
  resetAll,
  toggleMenu,
  toggleSlim,
  openPrompter,
  closePrompter,
}: DockBarsProps) {
  const drawing = tool && tool !== 'pointer' ? tool : null;
  const targetButton = (
    <TargetButton
      connected={connected}
      target={target}
      onFocus={() => void action('focus-target')}
      onOpenSite={() => void action('open-site')}
    />
  );
  const undo = (
    <IconButton
      icon={Undo2}
      label="Undo"
      shortcut={DOCK_KEYS.undo}
      disabled={!linked || snapshot?.canUndo === false}
      onClick={() => send({ type: 'undo' })}
    />
  );
  const clear = (
    <IconButton
      icon={Trash2}
      label="Clear annotations: marks, spotlight, zoom and blur"
      shortcut={DOCK_KEYS.clear}
      disabled={!linked || !hasAnnotations(snapshot)}
      onClick={() => send({ type: 'clear' })}
    />
  );
  const chapter = (
    <IconButton
      icon={BookmarkPlus}
      label="Mark a chapter at this moment"
      shortcut={DOCK_KEYS.chapter}
      disabled={!desk.session}
      onClick={() => void desk.markChapter()}
    />
  );
  const toolbar = {
    role: 'toolbar',
    'aria-orientation': vertical ? 'vertical' : 'horizontal',
  } as const;

  if (slim)
    return (
      <div className="dock-bar" {...toolbar} aria-label="LinearBits Creators (slim)">
        <Pod label="Take">
          <ClockButton desk={desk} />
        </Pod>
        <Pod label="Draw">
          {targetButton}
          <IconButton
            icon={TOOL_ICONS[drawing ?? lastTool]}
            label={drawing ? `${TOOLS[drawing].label} (click for Interact)` : TOOLS[lastTool].label}
            shortcut={drawing ? 'Escape' : TOOLS[lastTool].key.toLowerCase()}
            active={Boolean(drawing)}
            disabled={!linked}
            onClick={() => select(drawing ? 'pointer' : lastTool)}
          />
          <button
            type="button"
            className="dock-btn"
            aria-label="Next ink color"
            title="Next ink color (1 to 8 pick one)"
            disabled={!linked}
            onClick={() => {
              const index = HIGHLIGHT_COLORS.indexOf(
                currentColor as (typeof HIGHLIGHT_COLORS)[number],
              );
              send({
                type: 'color',
                color: HIGHLIGHT_COLORS[(index + 1) % HIGHLIGHT_COLORS.length]!,
              });
            }}
          >
            <span
              className="dock-color-dot"
              style={{ background: currentColor }}
              aria-hidden="true"
            />
          </button>
          {chapter}
          {undo}
          {clear}
        </Pod>
        <Pod label="Windows">
          <MicMeter mic={mic} />
          <IconButton
            icon={MonitorPlay}
            label={prompterShown ? 'Close prompter' : 'Open prompter'}
            shortcut={DOCK_KEYS.prompter}
            active={prompterShown}
            onClick={prompterShown ? closePrompter : openPrompter}
          />
          <IconButton
            icon={Maximize2}
            label="Show every tool"
            shortcut={DOCK_KEYS.slim}
            onClick={toggleSlim}
          />
        </Pod>
      </div>
    );

  return (
    <div className="dock-bar" {...toolbar} aria-label="LinearBits Creators">
      <Pod label="Take">
        <ClockButton desk={desk} />
        <IconButton
          icon={ListVideo}
          label="Session: take clock, pages shown, chapters and pre-flight check"
          shortcut={MENU_KEYS.session}
          expanded={menu === 'session'}
          onClick={() => toggleMenu('session')}
        />
        {chapter}
      </Pod>
      <Pod label="Draw">
        {targetButton}
        <IconButton
          icon={TOOL_ICONS.pointer}
          label="Interact"
          shortcut="Escape"
          active={!drawing}
          disabled={!linked}
          onClick={() => select('pointer')}
        />
        {GROUPS.map((group) => {
          const shown = tool && group.tools.includes(tool) ? tool : groupTools[group.id];
          return (
            <SplitButton
              key={group.id}
              icon={TOOL_ICONS[shown]}
              label={TOOLS[shown].label}
              shortcut={TOOLS[shown].key.toLowerCase()}
              menuShortcut={MENU_KEYS[group.id]}
              active={Boolean(tool && group.tools.includes(tool))}
              open={menu === group.id}
              disabled={!linked}
              onMain={() => select(shown)}
              onMenu={() => toggleMenu(group.id)}
            />
          );
        })}
        <IconButton
          icon={TOOL_ICONS.erase}
          label="Erase"
          shortcut="e"
          active={tool === 'erase'}
          disabled={!linked}
          onClick={() => select('erase')}
        />
        <button
          type="button"
          className={`dock-btn ${menu === 'color' ? 'is-active' : ''}`}
          aria-label="Ink color and stroke"
          aria-expanded={menu === 'color'}
          {...barKeyProps(MENU_KEYS.color)}
          title="Ink color and stroke (⇧I)"
          disabled={!linked}
          onClick={() => toggleMenu('color')}
        >
          <span
            className="dock-color-dot"
            style={{ background: currentColor }}
            aria-hidden="true"
          />
        </button>
      </Pod>
      <Pod label="Edit">
        {undo}
        <IconButton
          icon={Redo2}
          label="Redo"
          shortcut={DOCK_KEYS.redo}
          disabled={!linked || !snapshot?.canRedo}
          onClick={() => send({ type: 'redo' })}
        />
        {clear}
        <IconButton
          icon={RotateCcw}
          label="Clear everything: annotations, boards, overlays, timer, filters, hidden elements and the studio"
          shortcut={DOCK_KEYS.reset}
          disabled={!linked || !(hasPageEffects(snapshot) || desk.kit?.active)}
          onClick={() => void resetAll()}
        />
      </Pod>
      <Pod label="Stage">
        <IconButton
          icon={Clapperboard}
          label="Stage: boards, guides and overlays"
          shortcut={MENU_KEYS.stage}
          expanded={menu === 'stage'}
          disabled={!linked}
          onClick={() => toggleMenu('stage')}
        />
        <IconButton
          icon={Video}
          label="Studio: camera, captions, cards, pointer and typewriter"
          shortcut={MENU_KEYS.studio}
          expanded={menu === 'studio'}
          disabled={!linked}
          onClick={() => toggleMenu('studio')}
        >
          {desk.kit?.active ? <span className="dock-live" aria-hidden="true" /> : null}
        </IconButton>
        <IconButton
          icon={Timer}
          label="Timer and scenes"
          shortcut={MENU_KEYS.scenes}
          expanded={menu === 'scenes'}
          disabled={!linked}
          onClick={() => toggleMenu('scenes')}
        />
        <IconButton
          icon={Flag}
          label="Session take markers"
          shortcut={MENU_KEYS.retakes}
          expanded={menu === 'retakes'}
          onClick={() => toggleMenu('retakes')}
        >
          {retakesCount > 0 ? <span className="dock-badge">{retakesCount}</span> : null}
        </IconButton>
      </Pod>
      <Pod label="Windows">
        <MicMeter mic={mic} />
        <SplitButton
          icon={MonitorPlay}
          label={prompterShown ? 'Close prompter' : 'Open prompter'}
          shortcut={DOCK_KEYS.prompter}
          menuShortcut={MENU_KEYS.prompter}
          active={prompterShown}
          open={menu === 'prompter'}
          onMain={prompterShown ? closePrompter : openPrompter}
          onMenu={() => toggleMenu('prompter')}
        />
        <IconButton
          icon={LayoutTemplate}
          label="Layout: dock position and recording window"
          shortcut={MENU_KEYS.layout}
          expanded={menu === 'layout'}
          onClick={() => toggleMenu('layout')}
        />
        <IconButton
          icon={Search}
          label="Search every command"
          shortcut={MENU_KEYS.palette}
          expanded={menu === 'palette'}
          onClick={() => toggleMenu('palette')}
        />
        <IconButton
          icon={Ellipsis}
          label="More"
          shortcut={MENU_KEYS.more}
          expanded={menu === 'more' || menu === 'keys'}
          onClick={() => toggleMenu('more')}
        />
        <IconButton
          icon={Minimize2}
          label="Slim dock"
          shortcut={DOCK_KEYS.slim}
          onClick={toggleSlim}
        />
      </Pod>
    </div>
  );
}
