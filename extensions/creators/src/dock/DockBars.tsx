import {
  Camera,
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
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  type RecordingTool,
  type RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import { GROUPS, TOOLS, TOOL_ICONS, type GroupId } from './catalog';
import {
  IconButton,
  SplitButton,
  TargetChip,
  hasAnnotations,
  hasPageEffects,
  type MenuId,
  type Send,
} from './dockPrimitives';
import type { DockActionResult, useCaptureLink } from './useCaptureLink';
import type { useDockMicrophone } from './useDockMicrophone';

type MicController = ReturnType<typeof useDockMicrophone>;
type DockTarget = ReturnType<typeof useCaptureLink>['target'];

interface DockBarsProps {
  pillMode: boolean;
  slim: boolean;
  linked: boolean;
  connected: boolean;
  target: DockTarget;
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
  onRestorePill: () => void;
  openPrompter: () => void;
  closePrompter: () => void;
  addRetake: (type: 'retake' | 'good') => void;
}

/** Pill, slim, and full Creators Studio dock toolbars. */
export function DockBars({
  pillMode,
  slim,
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
  onRestorePill,
  openPrompter,
  closePrompter,
  addRetake,
}: DockBarsProps) {
  const activeTool = tool && tool !== 'pointer' ? tool : lastTool;

  if (pillMode) {
    return (
      <div className="dock-bar is-pill" role="toolbar" aria-label="LinearBits Creators (floating pill)">
        <button
          type="button"
          className={`dock-status ${linked ? 'is-linked' : 'is-missing'}`}
          aria-label={linked ? `Linked to ${target?.host}. Show the page` : 'Open LinearBits'}
          title={linked ? `Drawing on “${target?.title}”` : 'Open a LinearBits page to record'}
          onClick={() => void action(linked ? 'focus-target' : 'open-site')}
        >
          <span className="dock-dot" aria-hidden="true" />
        </button>
        <IconButton
          icon={TOOL_ICONS[activeTool]}
          label={
            tool && tool !== 'pointer'
              ? `${TOOLS[tool].label} (click for Interact)`
              : `${TOOLS[lastTool].label}`
          }
          active={Boolean(tool && tool !== 'pointer')}
          disabled={!linked}
          onClick={() => select(tool && tool !== 'pointer' ? 'pointer' : lastTool)}
        />
        <IconButton
          icon={Undo2}
          label="Undo"
          shortcut="⌘Z"
          disabled={!linked || snapshot?.canUndo === false}
          onClick={() => send({ type: 'undo' })}
        />
        <IconButton
          icon={Flag}
          label="Flag retake"
          shortcut="R"
          onClick={() => addRetake('retake')}
        />
        {mic.active ? (
          <button
            type="button"
            aria-label={mic.muted ? 'Unmute microphone meter' : 'Mute microphone meter'}
            aria-pressed={mic.muted}
            className="dock-vu-dot"
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              background: mic.muted
                ? '#ef4444'
                : mic.level > 80
                  ? '#ef4444'
                  : mic.level > 40
                    ? '#f59e0b'
                    : '#10b981',
              alignSelf: 'center',
              cursor: 'pointer',
            }}
            title={`Mic: ${mic.level}% (Click to ${mic.muted ? 'unmute' : 'mute'})`}
            onClick={mic.toggleMute}
          />
        ) : null}
        <IconButton icon={Maximize2} label="Restore dock" onClick={onRestorePill} />
      </div>
    );
  }

  if (slim) {
    return (
      <div className="dock-bar is-slim" role="toolbar" aria-label="LinearBits Creators (slim)">
        <button
          type="button"
          className={`dock-status ${linked ? 'is-linked' : 'is-missing'}`}
          aria-label={linked ? `Linked to ${target?.host}. Show the page` : 'Open LinearBits'}
          title={linked ? `Drawing on “${target?.title}”` : 'Open a LinearBits page to record'}
          onClick={() => void action(linked ? 'focus-target' : 'open-site')}
        >
          <span className="dock-dot" aria-hidden="true" />
        </button>
        <IconButton
          icon={TOOL_ICONS[activeTool]}
          label={
            tool && tool !== 'pointer'
              ? `${TOOLS[tool].label} (click for Interact)`
              : `${TOOLS[lastTool].label}`
          }
          active={Boolean(tool && tool !== 'pointer')}
          disabled={!linked}
          onClick={() => select(tool && tool !== 'pointer' ? 'pointer' : lastTool)}
        />
        <button
          type="button"
          className="dock-btn dock-color"
          aria-label="Next ink colour"
          title="Next ink colour (1–8)"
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
          <span className="dock-color-dot" style={{ background: currentColor }} aria-hidden="true" />
        </button>
        <IconButton
          icon={Undo2}
          label="Undo"
          shortcut="⌘Z"
          disabled={!linked || snapshot?.canUndo === false}
          onClick={() => send({ type: 'undo' })}
        />
        <IconButton
          icon={Trash2}
          label="Clear annotations"
          shortcut="C"
          disabled={!linked || !hasAnnotations(snapshot)}
          onClick={() => send({ type: 'clear' })}
        />
        <IconButton
          icon={MonitorPlay}
          label={prompterShown ? 'Close prompter' : 'Open prompter'}
          active={prompterShown}
          onClick={prompterShown ? closePrompter : openPrompter}
        />
        <IconButton icon={Maximize2} label="Show every tool" shortcut="`" onClick={toggleSlim} />
      </div>
    );
  }

  return (
    <div className="dock-bar" role="toolbar" aria-label="LinearBits Creators">
      <TargetChip
        connected={connected}
        target={target}
        onFocus={() => void action('focus-target')}
        onOpenSite={() => void action('open-site')}
      />
      <div className="dock-mic-widget">
        {!mic.active ? (
          <button
            type="button"
            className="dock-btn"
            aria-label="Start microphone level meter"
            title="Microphone VU meter (one-click activation)"
            disabled={mic.starting}
            onClick={() => void mic.startMic()}
          >
            <Mic size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : (
          <div
            className="dock-vu-track"
            title={`Mic level: ${mic.level}% (Click to ${mic.muted ? 'unmute' : 'mute'})`}
            onClick={mic.toggleMute}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                mic.toggleMute();
              }
            }}
            role="button"
            tabIndex={0}
            aria-pressed={mic.muted}
            aria-label={mic.muted ? 'Unmute microphone meter' : 'Mute microphone meter'}
          >
            <span
              className={`dock-vu-fill ${mic.muted ? 'is-muted' : ''}`}
              style={{
                width: mic.muted ? '0%' : `${mic.level}%`,
                background: mic.muted
                  ? '#ef4444'
                  : mic.level > 85
                    ? '#ef4444'
                    : mic.level > 60
                      ? '#f59e0b'
                      : '#10b981',
              }}
            />
            {mic.muted ? (
              <MicOff size={11} className="dock-mic-icon" aria-hidden="true" />
            ) : (
              <Mic size={11} className="dock-mic-icon" aria-hidden="true" />
            )}
          </div>
        )}
        {mic.active && <IconButton icon={X} label="Stop microphone meter" onClick={mic.stopMic} />}
      </div>
      <span className="dock-sep" aria-hidden="true" />
      <IconButton
        icon={TOOL_ICONS.pointer}
        label="Interact"
        shortcut="Esc"
        active={tool === 'pointer' || !tool}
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
            {...(TOOLS[shown].key ? { shortcut: TOOLS[shown].key } : {})}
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
        shortcut="E"
        active={tool === 'erase'}
        disabled={!linked}
        onClick={() => select('erase')}
      />
      <button
        type="button"
        className={`dock-btn dock-color ${menu === 'color' ? 'is-active' : ''}`}
        aria-label="Ink colour and stroke"
        aria-expanded={menu === 'color'}
        title="Ink colour and stroke (1–8)"
        disabled={!linked}
        onClick={() => toggleMenu('color')}
      >
        <span className="dock-color-dot" style={{ background: currentColor }} aria-hidden="true" />
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <IconButton
        icon={Undo2}
        label="Undo"
        shortcut="⌘Z"
        disabled={!linked || snapshot?.canUndo === false}
        onClick={() => send({ type: 'undo' })}
      />
      <IconButton
        icon={Redo2}
        label="Redo"
        shortcut="⇧⌘Z"
        disabled={!linked || !snapshot?.canRedo}
        onClick={() => send({ type: 'redo' })}
      />
      <IconButton
        icon={Trash2}
        label="Clear annotations: marks, spotlight, zoom and blur"
        shortcut="C"
        disabled={!linked || !hasAnnotations(snapshot)}
        onClick={() => send({ type: 'clear' })}
      />
      <IconButton
        icon={RotateCcw}
        label="Clear everything: annotations, boards, overlays, timer, filters and hidden elements"
        shortcut="⇧C"
        disabled={!linked || !hasPageEffects(snapshot)}
        onClick={() => send({ type: 'reset-all' })}
      />
      <span className="dock-sep" aria-hidden="true" />
      <IconButton
        icon={Camera}
        label="Capture PNG Snapshot"
        disabled={!linked}
        onClick={() => send({ type: 'request-snapshot' })}
      />
      <button
        type="button"
        className={`dock-btn ${menu === 'retakes' ? 'is-active' : ''}`}
        aria-label="Session take markers"
        aria-expanded={menu === 'retakes'}
        title="Take markers (R = flag, click = view markers)"
        onClick={() => toggleMenu('retakes')}
      >
        <Flag size={17} strokeWidth={2} aria-hidden="true" />
        {retakesCount > 0 ? (
          <span className="dock-retake-badge" style={{ fontSize: 10, fontWeight: 700, marginLeft: 2 }}>
            {retakesCount}
          </span>
        ) : null}
      </button>
      <IconButton
        icon={Clapperboard}
        label="Stage: boards, guides, overlays, timer"
        expanded={menu === 'stage'}
        active={menu === 'stage'}
        disabled={!linked}
        onClick={() => toggleMenu('stage')}
      />
      <span className="dock-sep" aria-hidden="true" />
      <SplitButton
        icon={MonitorPlay}
        label={prompterShown ? 'Close prompter' : 'Open prompter'}
        active={prompterShown}
        open={menu === 'prompter'}
        onMain={prompterShown ? closePrompter : openPrompter}
        onMenu={() => toggleMenu('prompter')}
      />
      <IconButton
        icon={LayoutTemplate}
        label="Layout: arrange windows for recording"
        expanded={menu === 'layout'}
        active={menu === 'layout'}
        onClick={() => toggleMenu('layout')}
      />
      <IconButton
        icon={Ellipsis}
        label="More"
        expanded={menu === 'more'}
        active={menu === 'more'}
        onClick={() => toggleMenu('more')}
      />
      <IconButton icon={Minimize2} label="Slim dock" shortcut="`" onClick={toggleSlim} />
    </div>
  );
}
