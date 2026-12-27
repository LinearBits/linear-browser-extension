import { useId, useRef, useState } from 'react';
import {
  AppWindow,
  Camera,
  Copy,
  ExternalLink,
  Flag,
  Keyboard,
  Mic,
  MicOff,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  RotateCcw,
  Settings,
  Star,
  Table,
  Trash2,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { DOCK_EDGES, GROUPS, RECORDING_SIZES, type DockEdge, type MenuId } from './catalog';
import { Cell, Kbd, Section, hasPageEffects, saveRetakes } from './dockPrimitives';
import { DockSetups } from './DockSetups';
import { DOCK_KEYS, KEY_HELP, MENU_KEYS, keyProps, keycap } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

const EDGE_ICONS: Record<DockEdge, LucideIcon> = {
  left: PanelLeft,
  'bottom-center': PanelBottom,
  'top-center': PanelTop,
  right: PanelRight,
};

/** Named setups, the dock edge, and the window arrangement for a recording. */
export function DockLayoutTray({
  setups,
  linked,
  cleanWindow,
  dockEdge,
  size,
  onChangeSize,
  cleanDefault,
  onToggleCleanDefault,
  arranging,
  layoutInfo,
  onClearLayoutInfo,
  action,
  arrange,
  handleSnapEdge,
}: Pick<
  DockTrayProps,
  | 'setups'
  | 'linked'
  | 'cleanWindow'
  | 'dockEdge'
  | 'size'
  | 'onChangeSize'
  | 'cleanDefault'
  | 'onToggleCleanDefault'
  | 'arranging'
  | 'layoutInfo'
  | 'onClearLayoutInfo'
  | 'action'
  | 'arrange'
  | 'handleSnapEdge'
>) {
  const [obs, setObs] = useState(false);
  return (
    <>
      <DockSetups setups={setups} linked={linked} />
      <Section title="Dock position" cols={4} narrow={2} wide>
        {DOCK_EDGES.map(([edge, label, key]) => (
          <Cell
            key={edge}
            shortcut={key}
            icon={EDGE_ICONS[edge]}
            active={dockEdge === edge}
            title={`Dock on the ${label.toLowerCase()}`}
            onClick={() => handleSnapEdge(edge)}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Page size" wide>
        {RECORDING_SIZES.map(([id, label, key]) => (
          <Cell key={id} shortcut={key} active={size === id} onClick={() => onChangeSize(id)}>
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Recording window" cols={2} wide>
        <Cell
          shortcut={DOCK_KEYS.arrange}
          primary
          disabled={!linked || arranging}
          title="Prompter under the camera, page at an exact 16:9 size, dock clear of both"
          onClick={() => void arrange()}
        >
          {arranging ? 'Arranging…' : 'Arrange windows'}
        </Cell>
        <Cell
          shortcut="h"
          active={cleanDefault}
          title="Arrange moves the page into its own window without tabs or an address bar"
          onClick={onToggleCleanDefault}
        >
          Hide tabs & bar
        </Cell>
        <Cell
          shortcut="b"
          icon={AppWindow}
          disabled={!cleanWindow}
          title="Put the page back in its tab"
          onClick={() => void action('restore-window').then(onClearLayoutInfo)}
        >
          Back to tabs
        </Cell>
        <Cell shortcut="o" active={obs} title="How to capture in OBS" onClick={() => setObs(!obs)}>
          OBS steps
        </Cell>
      </Section>
      {layoutInfo ? (
        <p className="dock-readout is-wide" role="status">
          Page {layoutInfo.viewport.width}×{layoutInfo.viewport.height}
          {layoutInfo.scale !== 1
            ? ` · records at ${Math.round(layoutInfo.viewport.width * layoutInfo.scale)}×${Math.round(layoutInfo.viewport.height * layoutInfo.scale)} px`
            : ''}
          {layoutInfo.cropTop > 0
            ? ` · crop ${Math.round(layoutInfo.cropTop * layoutInfo.scale)} px off the top in OBS`
            : ''}
          {layoutInfo.fitted
            ? ''
            : ' · that size does not fit this screen, so it uses the largest 16:9 that does'}
        </p>
      ) : null}
      {layoutInfo && layoutInfo.reservedBelow > 40 && /Mac/.test(navigator.platform) ? (
        <p className="dock-note is-wide">
          The macOS Dock takes {layoutInfo.reservedBelow}px of this screen. Hide it (<Kbd>⌥⌘D</Kbd>)
          and arrange again for a larger page.
        </p>
      ) : null}
      {obs ? (
        <ol className="dock-note is-wide">
          <li>
            In OBS add <b>macOS Screen Capture</b> → Method <b>Window Capture</b>, and pick the page
            window.
          </li>
          <li>The dock and prompter are separate windows, so the recording never shows them.</li>
          <li>
            <b>Display Capture</b> records the controls too. Use Window Capture.
          </li>
        </ol>
      ) : null}
    </>
  );
}

const FILTERS = [
  ['all', 'All', 'a'],
  ['retake', 'Retakes', 'f'],
  ['good', 'Good takes', 'g'],
] as const;

/** Retake and good-take markers for this session. */
export function DockRetakesTray({
  retakes,
  setRetakes,
  removedRetakes,
  setRemovedRetakes,
  addRetake,
  copyChapters,
  copyCsv,
  clearRetakes,
}: Pick<
  DockTrayProps,
  | 'retakes'
  | 'setRetakes'
  | 'removedRetakes'
  | 'setRemovedRetakes'
  | 'addRetake'
  | 'copyChapters'
  | 'copyCsv'
  | 'clearRetakes'
>) {
  const [filter, setFilter] = useState<'all' | 'good' | 'retake'>('all');
  const markerId = useId();
  const trayRef = useRef<HTMLDivElement>(null);
  const visible = filter === 'all' ? retakes : retakes.filter((item) => item.type === filter);
  const good = retakes.filter((item) => item.type === 'good').length;
  const counts = { all: retakes.length, retake: retakes.length - good, good };
  const mark = (type: 'good' | 'retake') => {
    if (filter !== type) setFilter('all');
    addRetake(type);
  };

  return (
    <div ref={trayRef} className="dock-markers is-wide">
      <Section title="Mark a take" narrow={2} wide>
        <Cell shortcut="r" icon={Flag} primary onClick={() => mark('retake')}>
          Flag Retake
        </Cell>
        <Cell shortcut="shift+r" icon={Star} onClick={() => mark('good')}>
          Good Take
        </Cell>
        <Cell
          shortcut="z"
          icon={Undo2}
          disabled={!removedRetakes}
          title="Restore the last removed markers"
          onClick={() => {
            if (!removedRetakes) return;
            const restored = [...retakes, ...removedRetakes]
              .filter(
                (item, index, all) => all.findIndex((other) => other.id === item.id) === index,
              )
              .sort((a, b) => b.id - a.id)
              .slice(0, 500);
            setFilter('all');
            setRetakes(restored);
            saveRetakes(restored);
            setRemovedRetakes(null);
          }}
        >
          Undo removal
        </Cell>
      </Section>
      {retakes.length === 0 ? (
        <p className="dock-note">No takes marked yet in this session.</p>
      ) : (
        <>
          <div role="group" aria-label="Filter session markers">
            <Section title="Show" wide>
              {FILTERS.map(([id, label, key]) => (
                <Cell key={id} shortcut={key} active={filter === id} onClick={() => setFilter(id)}>
                  {`${label} ${counts[id]}`}
                </Cell>
              ))}
            </Section>
          </div>
          <div className="dock-marker-list" role="group" aria-label="Visible markers">
            {!visible.length && (
              <p className="dock-note" role="status">
                No markers match this filter.
              </p>
            )}
            {visible.map((item, index) => (
              <div key={item.id} className="dock-retake-item" data-type={item.type}>
                <span className="dock-retake-time">{item.time}</span>
                {item.type === 'good' ? (
                  <Star size={12} aria-label="Good take" role="img" />
                ) : (
                  <Flag size={12} aria-label="Retake" role="img" />
                )}
                <span id={`${markerId}-${item.id}`}>{item.label}</span>
                <button
                  type="button"
                  className="dock-mini"
                  aria-label={`Remove marker at ${item.time}`}
                  aria-describedby={`${markerId}-${item.id}`}
                  title={index === 0 ? `Remove (${keycap('Backspace')})` : 'Remove'}
                  onClick={(event) => {
                    const next = retakes.filter((marker) => marker.id !== item.id);
                    if (document.activeElement === event.currentTarget) {
                      trayRef.current
                        ?.querySelector<HTMLElement>(
                          next.length ? '[role="group"] [aria-pressed="true"]' : '[data-key="r"]',
                        )
                        ?.focus();
                    }
                    setRemovedRetakes([item]);
                    setRetakes(next);
                    saveRetakes(next);
                  }}
                  {...(index === 0 ? keyProps('Backspace') : {})}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <Section title="All markers" narrow={2} wide>
            <Cell
              shortcut="m"
              icon={Copy}
              title="Copy every wall-clock timestamp in recording order"
              onClick={() => void copyChapters()}
            >
              Copy Markers
            </Cell>
            <Cell
              shortcut="v"
              icon={Table}
              title="Copy every marker as CSV for Premiere or DaVinci Resolve"
              onClick={() => void copyCsv()}
            >
              Copy CSV
            </Cell>
            <Cell
              shortcut="x"
              icon={Trash2}
              title="Clear every session marker"
              onClick={clearRetakes}
            >
              Clear All
            </Cell>
          </Section>
        </>
      )}
    </div>
  );
}

export function DockMoreTray({
  linked,
  studio,
  snapshot,
  mic,
  send,
  action,
  toggleMenu,
}: Pick<
  DockTrayProps,
  'linked' | 'studio' | 'snapshot' | 'mic' | 'send' | 'action' | 'toggleMenu'
>) {
  return (
    <Section title="Session" narrow={2} wide>
      <Cell
        shortcut={DOCK_KEYS.snapshot}
        icon={Camera}
        disabled={!linked}
        title="Save the page and marks as a PNG"
        onClick={() => send({ type: 'request-snapshot' })}
      >
        Snapshot PNG
      </Cell>
      <Cell
        shortcut={DOCK_KEYS.reset}
        icon={RotateCcw}
        disabled={!linked || !hasPageEffects(snapshot)}
        title="Annotations, boards, overlays, timer, filters and hidden elements"
        onClick={() => send({ type: 'reset-all' })}
      >
        Clear page
      </Cell>
      <Cell
        shortcut={MENU_KEYS.keys}
        icon={Keyboard}
        title="Every keyboard shortcut"
        onClick={() => toggleMenu('keys')}
      >
        Shortcuts
      </Cell>
      <Cell
        shortcut={DOCK_KEYS.mic}
        icon={Mic}
        active={mic.active}
        disabled={mic.starting}
        title={mic.active ? 'Stop the microphone meter' : 'Start the microphone meter'}
        onClick={mic.active ? mic.stopMic : () => void mic.startMic()}
      >
        Mic meter
      </Cell>
      <Cell
        shortcut={DOCK_KEYS.mute}
        icon={MicOff}
        active={mic.muted}
        disabled={!mic.active}
        title="Mute the microphone meter"
        onClick={mic.toggleMute}
      >
        Mute meter
      </Cell>
      <Cell
        shortcut={DOCK_KEYS.settings}
        icon={Settings}
        onClick={() => void action('open-options')}
      >
        Settings
      </Cell>
      {studio ? (
        <Cell shortcut="o" icon={ExternalLink} onClick={() => void action('open-studio')}>
          Script studio
        </Cell>
      ) : null}
    </Section>
  );
}

const MENU_HELP: ReadonlyArray<readonly [MenuId, string]> = [
  ...GROUPS.map(({ id, label }) => [id, label] as const),
  ['color', 'Ink'],
  ['stage', 'Stage'],
  ['scenes', 'Timer & scenes'],
  ['prompter', 'Prompter'],
  ['layout', 'Layout'],
  ['retakes', 'Takes'],
  ['more', 'More'],
  ['keys', 'This list'],
];

function KeyList({ rows }: { rows: ReadonlyArray<readonly [string[], string]> }) {
  return (
    <dl className="dock-keys">
      {rows.map(([keys, label]) => (
        <div key={label}>
          <dt>
            {keys.map((key) => (
              <Kbd key={key}>{keycap(key)}</Kbd>
            ))}
          </dt>
          <dd>{label}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DockKeysTray() {
  return (
    <>
      <section className="dock-section is-wide" aria-label="Menus">
        <h3>Menus · then press the letter on a cell</h3>
        <KeyList rows={MENU_HELP.map(([id, label]) => [[MENU_KEYS[id]], label] as const)} />
      </section>
      <section className="dock-section is-wide" aria-label="Actions">
        <h3>Anywhere in the dock · tool letters are in the tool menus</h3>
        <KeyList rows={KEY_HELP} />
      </section>
    </>
  );
}
