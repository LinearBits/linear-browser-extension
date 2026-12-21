import {
  Clapperboard,
  Ellipsis,
  Flag,
  LayoutTemplate,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorPlay,
  Redo2,
  RotateCcw,
  Timer,
  Trash2,
  Undo2,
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
import { DOCK_KEYS, MENU_KEYS, barKeyProps } from './shortcuts';
import type { MicController } from './dockTrayTypes';
import type { DockActionResult, DockTarget } from './useCaptureLink';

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
  action: (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
  select: (tool: RecordingTool) => void;
  send: Send;
  toggleMenu: (id: MenuId) => void;
  toggleSlim: () => void;
  openPrompter: () => void;
  closePrompter: () => void;
}

const Separator = () => <span className="dock-sep" aria-hidden="true" />;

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
  action,
  select,
  send,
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
  const toolbar = {
    role: 'toolbar',
    'aria-orientation': vertical ? 'vertical' : 'horizontal',
  } as const;

  if (slim)
    return (
      <div className="dock-bar" {...toolbar} aria-label="LinearBits Creators (slim)">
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
          aria-label="Next ink colour"
          title="Next ink colour (1 to 8 pick one)"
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
        {undo}
        {clear}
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
      </div>
    );

  return (
    <div className="dock-bar" {...toolbar} aria-label="LinearBits Creators">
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
        aria-label="Ink colour and stroke"
        aria-expanded={menu === 'color'}
        {...barKeyProps(MENU_KEYS.color)}
        title="Ink colour and stroke (⇧I)"
        disabled={!linked}
        onClick={() => toggleMenu('color')}
      >
        <span className="dock-color-dot" style={{ background: currentColor }} aria-hidden="true" />
      </button>
      <Separator />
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
        label="Clear everything: annotations, boards, overlays, timer, filters and hidden elements"
        shortcut={DOCK_KEYS.reset}
        disabled={!linked || !hasPageEffects(snapshot)}
        onClick={() => send({ type: 'reset-all' })}
      />
      <Separator />
      <IconButton
        icon={Clapperboard}
        label="Stage: boards, guides and overlays"
        shortcut={MENU_KEYS.stage}
        expanded={menu === 'stage'}
        disabled={!linked}
        onClick={() => toggleMenu('stage')}
      />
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
      <Separator />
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
    </div>
  );
}
