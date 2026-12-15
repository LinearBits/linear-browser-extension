import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Camera,
  ChevronsLeft,
  ChevronsRight,
  Flag,
  Minus,
  Play,
  Plus,
  Save,
  ScrollText,
  Star,
} from 'lucide-react';
import { BOARDS, GRIDS, LETTERBOX_RATIOS, SAFE_FRAMES } from './catalog';
import { pictureInPictureWindow } from '../prompterKeys';
import { Chip, IconButton, Section, Toggle, pinningSupported } from './dockPrimitives';
import type { DockTrayProps } from './dockTrayTypes';

/** Stage overlays/boards/timer/scene tray panel. */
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
      <Section title="Board">
        <div className="dock-chips">
          {BOARDS.map(([board, label]) => (
            <Chip
              key={board}
              active={(snapshot?.boardMode ?? 'off') === board}
              onClick={() => send({ type: 'board-mode', board })}
            >
              {label}
            </Chip>
          ))}
        </div>
      </Section>
      <Section title="Framing & Aspect Ratio">
        <div className="dock-chips" role="group" aria-label="Grid">
          {GRIDS.map(([grid, label]) => (
            <Chip
              key={grid}
              active={(snapshot?.gridMode ?? 'off') === grid}
              onClick={() => send({ type: 'grid-mode', grid })}
            >
              {grid === 'off' ? 'No grid' : label}
            </Chip>
          ))}
        </div>
        <div className="dock-chips" role="group" aria-label="Safe frame">
          {SAFE_FRAMES.map((frame) => (
            <Chip
              key={frame}
              active={(snapshot?.safeFrame ?? 'off') === frame}
              onClick={() => send({ type: 'safe-frame', frame })}
            >
              {frame === 'off' ? 'No frame' : frame}
            </Chip>
          ))}
        </div>
        <div className="dock-chips" role="group" aria-label="Letterbox ratio">
          <Toggle
            on={snapshot?.letterbox}
            label="Letterbox"
            onClick={() => send({ type: 'toggle-letterbox' })}
          />
          {LETTERBOX_RATIOS.map(([r, label]) => (
            <Chip
              key={r}
              active={(snapshot?.letterboxRatio ?? '16-9') === r}
              onClick={() => send({ type: 'letterbox-ratio', ratio: r })}
            >
              {label}
            </Chip>
          ))}
        </div>
      </Section>
      <Section title="Cursor">
        <div className="dock-chips">
          <Toggle
            on={snapshot?.cursorHalo}
            label="Halo"
            onClick={() => send({ type: 'toggle-cursor-halo' })}
          />
          <Toggle
            on={snapshot?.clickRipple}
            label="Click ripple"
            onClick={() => send({ type: 'toggle-click-ripple' })}
          />
          <Toggle
            on={snapshot?.keystrokeHud}
            label="Show keys"
            onClick={() => send({ type: 'toggle-keystroke-hud' })}
          />
          <Toggle
            on={snapshot?.cometTrail}
            label="Trail"
            onClick={() => send({ type: 'toggle-comet-trail' })}
          />
        </div>
      </Section>
      <Section title="Overlays & Broadcast">
        <div className="dock-chips">
          <Toggle
            on={snapshot?.lowerThird}
            label="Lower third"
            onClick={() => send({ type: 'toggle-lower-third' })}
          />
          <Toggle
            on={snapshot?.watermark}
            label="Watermark"
            onClick={() => send({ type: 'toggle-watermark' })}
          />
          <Toggle
            on={snapshot?.complexityBadge}
            label="Big-O badge"
            onClick={() => send({ type: 'toggle-complexity-badge' })}
          />
          <Toggle
            on={snapshot?.agendaCard}
            label="Agenda"
            onClick={() => send({ type: 'toggle-agenda-card' })}
          />
          <Chip
            onClick={() => send({ type: 'trigger-count-in', seconds: 3 })}
            title="Trigger visual 3-2-1 countdown overlay with border flash"
          >
            ⏱️ 3-2-1 Count-in
          </Chip>
        </div>
        <form
          className="dock-inline-form"
          style={{ marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            send({
              type: 'set-lower-third',
              title: lowerThirdTitle,
              subtitle: lowerThirdSubtitle,
            });
          }}
        >
          <input
            type="text"
            placeholder="Lower third title"
            value={lowerThirdTitle}
            onChange={(e) => onChangeLowerThirdTitle(e.target.value)}
            style={{ width: 110 }}
          />
          <input
            type="text"
            placeholder="Subtitle"
            value={lowerThirdSubtitle}
            onChange={(e) => onChangeLowerThirdSubtitle(e.target.value)}
            style={{ width: 130 }}
          />
          <button type="submit" className="dock-chip">
            Apply
          </button>
        </form>
        <form
          className="dock-inline-form"
          style={{ marginTop: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            send({ type: 'set-watermark', text: watermarkText });
          }}
        >
          <input
            type="text"
            placeholder="Watermark text"
            value={watermarkText}
            onChange={(e) => onChangeWatermarkText(e.target.value)}
            style={{ width: 180 }}
          />
          <button type="submit" className="dock-chip">
            Apply
          </button>
        </form>
      </Section>
      <Section title="Timer">
        <div className="dock-chips">
          <Toggle
            on={snapshot?.timerVisible}
            label="Show"
            onClick={() => send({ type: 'timer-action', action: 'toggle' })}
          />
          <Chip
            onClick={() =>
              send({ type: 'timer-action', action: snapshot?.timerRunning ? 'pause' : 'start' })
            }
          >
            {snapshot?.timerRunning ? 'Pause' : 'Start'}
          </Chip>
          <Chip onClick={() => send({ type: 'timer-action', action: 'reset' })}>Reset</Chip>
          {([60, 300, 900] as const).map((seconds) => (
            <Chip
              key={seconds}
              onClick={() => send({ type: 'timer-action', action: 'preset', seconds })}
            >
              {seconds / 60} min
            </Chip>
          ))}
          <Chip onClick={() => send({ type: 'timer-action', action: 'preset', seconds: 0 })}>
            Stopwatch
          </Chip>
        </div>
      </Section>
      <Section title="Scenes & Snapshots">
        <div className="dock-chips">
          {[0, 1, 2, 3, 4].map((slot) => (
            <span key={slot} className="dock-scene">
              <Chip
                onClick={() => send({ type: 'load-scene', slot })}
                disabled={!snapshot?.savedSlots?.includes(slot)}
                title={`Recall scene ${slot + 1}`}
              >
                Scene {slot + 1}
              </Chip>
              <button
                type="button"
                className="dock-mini"
                aria-label={`Save marks as scene ${slot + 1}`}
                title={`Save marks as scene ${slot + 1}`}
                onClick={() => send({ type: 'save-scene', slot })}
              >
                <Save size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
          <Chip
            onClick={() => send({ type: 'request-snapshot' })}
            title="Export rasterized canvas PNG snapshot"
          >
            <Camera size={13} aria-hidden="true" /> Snapshot PNG
          </Chip>
          <Chip onClick={() => send({ type: 'export-svg' })} title="Download the marks as an SVG">
            Export SVG
          </Chip>
        </div>
      </Section>
    </>
  );
}

/** Teleprompter playback, window pinning, and retake launcher tray panel. */
export function DockPrompterTray({
  prompterShown,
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
  if (!prompterShown) {
    return (
      <Section title="Teleprompter" wide>
        <p className="dock-note">
          Floats your script above every app, from the first click. Drag it under the camera once
          and Chrome keeps it there; recordings of the page never include it.
        </p>
        <div className="dock-chips">
          <button type="button" className="dock-primary" onClick={openPrompter}>
            <ScrollText size={15} aria-hidden="true" /> Open prompter
          </button>
          {studio ? <Chip onClick={() => void action('open-studio')}>Script studio</Chip> : null}
          <Toggle
            on={onTop}
            label="Keep on top"
            title="Pin the prompter above every app (Chrome allows one such window)"
            onClick={onToggleOnTop}
          />
        </div>
      </Section>
    );
  }

  return (
    <>
      <Section title="Playback" wide>
        <div className="dock-transport">
          <IconButton
            icon={Play}
            label="Play or pause"
            shortcut="Space"
            onClick={() => prompterKey(' ')}
          >
            <span>Play / pause</span>
          </IconButton>
          <IconButton icon={Minus} label="Slower" shortcut="-" onClick={() => prompterKey('-')} />
          <IconButton icon={Plus} label="Faster" shortcut="=" onClick={() => prompterKey('=')} />
          <span className="dock-sep" aria-hidden="true" />
          <IconButton
            icon={ArrowUp}
            label="Previous line"
            shortcut="↑"
            onClick={() => prompterKey('ArrowUp')}
          />
          <IconButton
            icon={ArrowDown}
            label="Next line"
            shortcut="↓"
            onClick={() => prompterKey('ArrowDown')}
          />
          <IconButton
            icon={ChevronsLeft}
            label="Previous chapter"
            shortcut="["
            onClick={() => prompterKey('[')}
          />
          <IconButton
            icon={ChevronsRight}
            label="Next chapter"
            shortcut="]"
            onClick={() => prompterKey(']')}
          />
          <span className="dock-sep" aria-hidden="true" />
          <IconButton
            icon={Bookmark}
            label="Bookmark line"
            shortcut="B"
            onClick={() => prompterKey('b')}
          />
          <IconButton
            icon={Flag}
            label="Mark retake"
            shortcut="R"
            onClick={() => {
              addRetake('retake');
              prompterKey('r');
            }}
          />
          <IconButton
            icon={Star}
            label="Mark good take"
            shortcut="⇧R"
            onClick={() => {
              addRetake('good');
              prompterKey('g');
            }}
          />
        </div>
      </Section>
      <Section title="Window & Pacing">
        <div className="dock-chips">
          <Chip
            onClick={() => prompterKey('text-only')}
            title="Hide the prompter's own controls so the strip shows more script (the dock keeps playback)"
          >
            Text only
          </Chip>
          <Chip
            onClick={() =>
              pinned ? pictureInPictureWindow()?.focus() : void action('open-prompter')
            }
          >
            Show prompter
          </Chip>
          {!pinned && onTop && pinningSupported() ? (
            <Chip onClick={openPrompter} title="Move the prompter above every app">
              Pin on top
            </Chip>
          ) : null}
          <Chip onClick={closePrompter}>Close prompter</Chip>
        </div>
        <div className="dock-chips" style={{ marginTop: 8 }}>
          <Chip onClick={() => prompterKey('_')} title="Decrease prompter font size (-)">
            A- Font
          </Chip>
          <Chip onClick={() => prompterKey('+')} title="Increase prompter font size (+)">
            A+ Font
          </Chip>
          <Chip
            onClick={() => prompterKey('m')}
            title="Horizontal mirror flip for beam-splitter glass (M)"
          >
            Mirror X
          </Chip>
          <Chip onClick={() => toggleMenu('retakes')} title="View session retake markers">
            <Flag size={12} aria-hidden="true" /> Markers ({retakes.length})
          </Chip>
        </div>
        <p className="dock-note">
          {pinned
            ? 'Pinned above every app: drag it under your camera once and Chrome keeps it there.'
            : 'Space plays from anywhere in the dock. Turn on Keep on top to pin it above every app.'}
        </p>
      </Section>
    </>
  );
}
