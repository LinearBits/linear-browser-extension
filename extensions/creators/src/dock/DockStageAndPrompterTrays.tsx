import {
  AArrowDown,
  AArrowUp,
  AppWindow,
  ArrowDown,
  ArrowUp,
  Bookmark,
  Camera,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Ear,
  ExternalLink,
  Flag,
  FlipHorizontal2,
  ListTree,
  Minus,
  Pin,
  Play,
  Plus,
  Save,
  ScrollText,
  Star,
  TextCursorInput,
  X,
} from 'lucide-react';
import { BOARDS, GRIDS, LETTERBOX_RATIOS, SAFE_FRAMES } from './catalog';
import { pictureInPictureWindow } from '../prompterKeys';
import { Cell, Field, Section, pinningSupported } from './dockPrimitives';
import { MENU_KEYS } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

/** Boards, framing, cursor effects and overlays drawn on the page. */
export function DockStageTray({
  snapshot,
  lowerThirdTitle,
  onChangeLowerThirdTitle,
  lowerThirdSubtitle,
  onChangeLowerThirdSubtitle,
  watermarkText,
  onChangeWatermarkText,
  send,
}: Pick<
  DockTrayProps,
  | 'snapshot'
  | 'lowerThirdTitle'
  | 'onChangeLowerThirdTitle'
  | 'lowerThirdSubtitle'
  | 'onChangeLowerThirdSubtitle'
  | 'watermarkText'
  | 'onChangeWatermarkText'
  | 'send'
>) {
  return (
    <>
      <Section title="Board" cols={6} wide>
        {BOARDS.map(([board, label, key]) => (
          <Cell
            key={board}
            shortcut={key}
            active={(snapshot?.boardMode ?? 'off') === board}
            onClick={() => send({ type: 'board-mode', board })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Grid" cols={5} wide>
        {GRIDS.map(([grid, label, key]) => (
          <Cell
            key={grid}
            shortcut={key}
            active={(snapshot?.gridMode ?? 'off') === grid}
            onClick={() => send({ type: 'grid-mode', grid })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Safe frame" cols={4} narrow={4}>
        {SAFE_FRAMES.map(([frame, label, key]) => (
          <Cell
            key={frame}
            shortcut={key}
            active={(snapshot?.safeFrame ?? 'off') === frame}
            onClick={() => send({ type: 'safe-frame', frame })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Cursor" cols={4} narrow={4}>
        <Cell
          shortcut="h"
          active={Boolean(snapshot?.cursorHalo)}
          onClick={() => send({ type: 'toggle-cursor-halo' })}
        >
          Halo
        </Cell>
        <Cell
          shortcut="p"
          active={Boolean(snapshot?.clickRipple)}
          title="Click ripple"
          onClick={() => send({ type: 'toggle-click-ripple' })}
        >
          Ripple
        </Cell>
        <Cell
          shortcut="k"
          active={Boolean(snapshot?.keystrokeHud)}
          title="Show the keys you press"
          onClick={() => send({ type: 'toggle-keystroke-hud' })}
        >
          Keys
        </Cell>
        <Cell
          shortcut="j"
          active={Boolean(snapshot?.cometTrail)}
          onClick={() => send({ type: 'toggle-comet-trail' })}
        >
          Trail
        </Cell>
      </Section>
      <Section title="Letterbox" cols={5} wide>
        <Cell
          shortcut="l"
          active={Boolean(snapshot?.letterbox)}
          title="Show the letterbox bars"
          onClick={() => send({ type: 'toggle-letterbox' })}
        >
          Show
        </Cell>
        {LETTERBOX_RATIOS.map(([ratio, label, key, name]) => (
          <Cell
            key={ratio}
            shortcut={key}
            active={snapshot?.letterboxRatio === ratio}
            title={`${name} ${label}`}
            onClick={() => send({ type: 'letterbox-ratio', ratio })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Overlays" cols={4} narrow={2} wide>
        <Cell
          shortcut="n"
          active={Boolean(snapshot?.lowerThird)}
          onClick={() => send({ type: 'toggle-lower-third' })}
        >
          Lower third
        </Cell>
        <Cell
          shortcut="m"
          active={Boolean(snapshot?.watermark)}
          onClick={() => send({ type: 'toggle-watermark' })}
        >
          Watermark
        </Cell>
        <Cell
          shortcut="o"
          active={Boolean(snapshot?.complexityBadge)}
          onClick={() => send({ type: 'toggle-complexity-badge' })}
        >
          Big-O badge
        </Cell>
        <Cell
          shortcut="g"
          active={Boolean(snapshot?.agendaCard)}
          onClick={() => send({ type: 'toggle-agenda-card' })}
        >
          Agenda
        </Cell>
      </Section>
      <form
        className="dock-form"
        onSubmit={(event) => {
          event.preventDefault();
          send({ type: 'set-lower-third', title: lowerThirdTitle, subtitle: lowerThirdSubtitle });
        }}
      >
        <Section title="Lower third text" cols={5} narrow={5}>
          <Field
            shortcut="d"
            label="Title"
            value={lowerThirdTitle}
            maxLength={100}
            span={2}
            onChange={onChangeLowerThirdTitle}
          />
          <Field
            shortcut="b"
            label="Subtitle"
            value={lowerThirdSubtitle}
            maxLength={150}
            span={2}
            onChange={onChangeLowerThirdSubtitle}
          />
          <Cell shortcut="x" type="submit" label="Apply lower third text">
            Set
          </Cell>
        </Section>
      </form>
      <form
        className="dock-form"
        onSubmit={(event) => {
          event.preventDefault();
          send({ type: 'set-watermark', text: watermarkText });
        }}
      >
        <Section title="Watermark text" cols={5} narrow={5}>
          <Field
            shortcut="v"
            label="Watermark text"
            value={watermarkText}
            maxLength={60}
            span={4}
            onChange={onChangeWatermarkText}
          />
          <Cell shortcut="z" type="submit" label="Apply watermark text">
            Set
          </Cell>
        </Section>
      </form>
    </>
  );
}

const TIMER_PRESETS = [
  [60, '1 min', 'q'],
  [300, '5 min', 'w'],
  [900, '15 min', 'e'],
  [0, 'Stopwatch', 'o'],
] as const;

const SLOTS = [0, 1, 2, 3, 4] as const;

/** Timer, count-in, saved scenes and exports. */
export function DockScenesTray({ snapshot, send }: Pick<DockTrayProps, 'snapshot' | 'send'>) {
  return (
    <>
      <Section title="Timer" cols={4} wide>
        <Cell
          shortcut="t"
          active={Boolean(snapshot?.timerVisible)}
          title="Show the timer"
          onClick={() => send({ type: 'timer-action', action: 'toggle' })}
        >
          Show
        </Cell>
        <Cell
          shortcut="s"
          title={snapshot?.timerRunning ? 'Pause the timer' : 'Start the timer'}
          onClick={() =>
            send({ type: 'timer-action', action: snapshot?.timerRunning ? 'pause' : 'start' })
          }
        >
          {snapshot?.timerRunning ? 'Pause' : 'Start'}
        </Cell>
        <Cell
          shortcut="x"
          title="Reset the timer"
          onClick={() => send({ type: 'timer-action', action: 'reset' })}
        >
          Reset
        </Cell>
        <Cell
          shortcut="i"
          title="Count in 3-2-1 on the page"
          onClick={() => send({ type: 'trigger-count-in', seconds: 3 })}
        >
          Count-in
        </Cell>
        {TIMER_PRESETS.map(([seconds, label, key]) => (
          <Cell
            key={key}
            shortcut={key}
            onClick={() => send({ type: 'timer-action', action: 'preset', seconds })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Recall scene" cols={5} narrow={5}>
        {SLOTS.map((slot) => (
          <Cell
            key={slot}
            shortcut={String(slot + 1)}
            icon={Play}
            label={`Recall scene ${slot + 1}`}
            disabled={!snapshot?.savedSlots?.includes(slot)}
            onClick={() => send({ type: 'load-scene', slot })}
          />
        ))}
      </Section>
      <Section title="Save marks as scene" cols={5} narrow={5}>
        {SLOTS.map((slot) => (
          <Cell
            key={slot}
            shortcut={`shift+${slot + 1}`}
            icon={Save}
            label={`Save marks as scene ${slot + 1}`}
            onClick={() => send({ type: 'save-scene', slot })}
          />
        ))}
      </Section>
      <Section title="Export" cols={2} wide>
        <Cell
          shortcut="shift+n"
          icon={Camera}
          title="Save the page and marks as a PNG"
          onClick={() => send({ type: 'request-snapshot' })}
        >
          Snapshot PNG
        </Cell>
        <Cell
          shortcut="v"
          icon={Download}
          title="Download the marks as an SVG"
          onClick={() => send({ type: 'export-svg' })}
        >
          Export SVG
        </Cell>
      </Section>
    </>
  );
}

/** Teleprompter playback, takes and window controls. */
export function DockPrompterTray({
  prompterShown,
  prompterView,
  pinned,
  onTop,
  studio,
  retakes,
  action,
  openPrompter,
  closePrompter,
  prompterKey,
  addRetake,
  toggleMenu,
  onToggleOnTop,
}: Pick<
  DockTrayProps,
  | 'prompterShown'
  | 'prompterView'
  | 'pinned'
  | 'onTop'
  | 'studio'
  | 'retakes'
  | 'action'
  | 'openPrompter'
  | 'closePrompter'
  | 'prompterKey'
  | 'addRetake'
  | 'toggleMenu'
  | 'onToggleOnTop'
>) {
  const keepOnTop = (
    <Cell
      shortcut="t"
      icon={Pin}
      active={onTop}
      title="Pin the prompter above every app (Chrome allows one such window)"
      onClick={onToggleOnTop}
    >
      Keep on top
    </Cell>
  );
  const scriptStudio = studio ? (
    <Cell shortcut="o" icon={ExternalLink} onClick={() => void action('open-studio')}>
      Script studio
    </Cell>
  ) : null;

  if (!prompterShown)
    return (
      <Section title="Teleprompter" narrow={2} wide>
        <Cell
          shortcut="j"
          icon={ScrollText}
          primary
          title="Floats your script above every app. Drag it under the camera once and Chrome keeps it there"
          onClick={openPrompter}
        >
          Open prompter
        </Cell>
        {keepOnTop}
        {scriptStudio}
      </Section>
    );

  return (
    <>
      {prompterView === 'points' ? (
        <Section title="Points" cols={3} narrow={2} wide>
          <Cell
            shortcut=" "
            icon={ArrowDown}
            title="Start, then tick this point off and show the next"
            onClick={() => prompterKey(' ')}
          >
            Next
          </Cell>
          <Cell shortcut="ArrowUp" icon={ArrowUp} onClick={() => prompterKey('ArrowUp')}>
            Back
          </Cell>
          <Cell
            shortcut="v"
            icon={Ear}
            title="Tick points off as you say them"
            onClick={() => prompterKey('v')}
          >
            By voice
          </Cell>
          <Cell
            shortcut="["
            icon={ChevronsLeft}
            title="Previous idea"
            onClick={() => prompterKey('[')}
          >
            Idea
          </Cell>
          <Cell
            shortcut="]"
            icon={ChevronsRight}
            title="Next idea"
            onClick={() => prompterKey(']')}
          >
            Idea
          </Cell>
          <Cell
            shortcut="n"
            icon={ScrollText}
            title="Read every word instead"
            onClick={() => prompterKey('n')}
          >
            Script
          </Cell>
        </Section>
      ) : (
        <Section title="Playback" cols={3} narrow={2} wide>
          <Cell shortcut=" " icon={Play} title="Play or pause" onClick={() => prompterKey(' ')}>
            Play
          </Cell>
          <Cell shortcut="-" icon={Minus} onClick={() => prompterKey('-')}>
            Slower
          </Cell>
          <Cell shortcut="=" icon={Plus} onClick={() => prompterKey('=')}>
            Faster
          </Cell>
          <Cell shortcut="b" icon={Bookmark} onClick={() => prompterKey('b')}>
            Bookmark
          </Cell>
          <Cell
            shortcut="ArrowUp"
            icon={ArrowUp}
            title="Previous line"
            onClick={() => prompterKey('ArrowUp')}
          >
            Line
          </Cell>
          <Cell
            shortcut="ArrowDown"
            icon={ArrowDown}
            title="Next line"
            onClick={() => prompterKey('ArrowDown')}
          >
            Line
          </Cell>
          <Cell
            shortcut="["
            icon={ChevronsLeft}
            title="Previous chapter"
            onClick={() => prompterKey('[')}
          >
            Chapter
          </Cell>
          <Cell
            shortcut="]"
            icon={ChevronsRight}
            title="Next chapter"
            onClick={() => prompterKey(']')}
          >
            Chapter
          </Cell>
          <Cell
            shortcut="n"
            icon={ListTree}
            title="Speak from points instead of every word"
            onClick={() => prompterKey('n')}
          >
            Points
          </Cell>
        </Section>
      )}
      <Section title="Takes">
        <Cell
          shortcut="r"
          icon={Flag}
          title="Flag a retake"
          onClick={() => {
            addRetake('retake');
            prompterKey('r');
          }}
        >
          Retake
        </Cell>
        <Cell
          shortcut="shift+r"
          icon={Star}
          title="Mark a good take"
          onClick={() => {
            addRetake('good');
            prompterKey('g');
          }}
        >
          Good
        </Cell>
        <Cell
          shortcut={MENU_KEYS.retakes}
          title="Show the take markers"
          onClick={() => toggleMenu('retakes')}
        >
          {`Takes ${retakes.length}`}
        </Cell>
      </Section>
      <Section title="Text">
        <Cell shortcut="_" icon={AArrowDown} onClick={() => prompterKey('_')}>
          Smaller
        </Cell>
        <Cell shortcut="+" icon={AArrowUp} onClick={() => prompterKey('+')}>
          Larger
        </Cell>
        <Cell
          shortcut="m"
          icon={FlipHorizontal2}
          title="Mirror for beam-splitter glass"
          onClick={() => prompterKey('m')}
        >
          Mirror
        </Cell>
      </Section>
      <Section title="Window" cols={4} narrow={2} wide>
        <Cell
          shortcut="s"
          icon={AppWindow}
          title="Bring the prompter forward"
          onClick={() =>
            pinned ? pictureInPictureWindow()?.focus() : void action('open-prompter')
          }
        >
          Show
        </Cell>
        <Cell
          shortcut="x"
          icon={TextCursorInput}
          title="Hide the prompter's own controls so it shows more script"
          onClick={() => prompterKey('text-only')}
        >
          Text only
        </Cell>
        {!pinned && onTop && pinningSupported() ? (
          <Cell
            shortcut="p"
            icon={Pin}
            title="Move the prompter above every app"
            onClick={openPrompter}
          >
            Pin on top
          </Cell>
        ) : (
          keepOnTop
        )}
        <Cell shortcut="j" icon={X} title="Close the prompter" onClick={closePrompter}>
          Close
        </Cell>
        {scriptStudio}
      </Section>
    </>
  );
}
