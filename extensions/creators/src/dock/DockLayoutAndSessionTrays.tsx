import { useId, useRef, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Flag,
  LayoutTemplate,
  RotateCcw,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { DOCK_EDGES, RECORDING_SIZES } from './catalog';
import {
  Chip,
  Kbd,
  OBSGuide,
  Section,
  Toggle,
  hasPageEffects,
  saveRetakes,
} from './dockPrimitives';
import type { DockTrayProps } from './dockTrayTypes';

/** Layout, session retake markers, and settings/shortcuts tray panels. */
export function DockLayoutTray({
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
  return (
    <>
      <Section title="Dock position edge" wide>
        <p className="dock-note">
          Snap the dock to any display edge to prevent blocking UI elements.
        </p>
        <div className="dock-chips">
          {DOCK_EDGES.map(([edge, label]) => (
            <Chip key={edge} active={dockEdge === edge} onClick={() => void handleSnapEdge(edge)}>
              {label}
            </Chip>
          ))}
        </div>
      </Section>
      <Section title="Recording window" wide>
        <p className="dock-note">
          Lays the screen out for recording: prompter under the camera, the page in the middle at an
          exact 16:9 size, the dock along the bottom. Nothing overlaps, so clicking the page never
          hides the controls.
        </p>
        <div className="dock-row">
          <div className="dock-chips" role="group" aria-label="Page size">
            {RECORDING_SIZES.map(([id, label]) => (
              <Chip key={id} active={size === id} onClick={() => onChangeSize(id)}>
                {label}
              </Chip>
            ))}
          </div>
          <Toggle
            on={cleanDefault}
            label="Hide tabs & address bar"
            title="Moves the page into its own chromeless window for a clean frame"
            onClick={onToggleCleanDefault}
          />
        </div>
        <div className="dock-row">
          <button
            type="button"
            className="dock-primary"
            disabled={!linked || arranging}
            onClick={() => void arrange()}
          >
            <LayoutTemplate size={15} aria-hidden="true" />{' '}
            {arranging ? 'Arranging…' : 'Arrange windows'}
          </button>
          {cleanWindow ? (
            <Chip onClick={() => void action('restore-window').then(onClearLayoutInfo)}>
              Back to tabs
            </Chip>
          ) : null}
        </div>
        {layoutInfo ? (
          <p className="dock-readout" role="status">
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
          <p className="dock-note">
            The macOS Dock takes {layoutInfo.reservedBelow}px of this screen. Hide it (
            <Kbd>⌥⌘D</Kbd>) and arrange again for a larger page.
          </p>
        ) : null}
      </Section>
      <Section title="OBS" wide>
        <OBSGuide />
      </Section>
    </>
  );
}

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
  const flagRef = useRef<HTMLButtonElement>(null);
  const activeFilterRef = useRef<HTMLButtonElement>(null);
  const visible = filter === 'all' ? retakes : retakes.filter((item) => item.type === filter);
  const good = retakes.filter((item) => item.type === 'good').length;
  const groups = [
    { id: 'all', label: 'All', count: retakes.length },
    { id: 'retake', label: 'Retakes', count: retakes.length - good },
    { id: 'good', label: 'Good takes', count: good },
  ] as const;
  const mark = (type: 'good' | 'retake') => {
    if (filter !== type) setFilter('all');
    addRetake(type);
  };

  return (
    <Section title="Session Markers" wide>
      <div className="dock-row">
        <button ref={flagRef} type="button" className="dock-primary" onClick={() => mark('retake')}>
          <Flag size={14} aria-hidden="true" /> Flag Retake (R)
        </button>
        <button type="button" className="dock-chip is-active" onClick={() => mark('good')}>
          <Star size={14} aria-hidden="true" /> Good Take (⇧R)
        </button>
      </div>
      {removedRetakes && (
        <Chip
          title="Restore the last removed markers"
          onClick={() => {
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
        </Chip>
      )}
      {retakes.length === 0 ? (
        <p className="dock-note">
          No retake markers flagged yet in this session. Flag retakes (R) or good takes (⇧R) during
          recording to export timestamps.
        </p>
      ) : (
        <div className="dock-retakes-tray">
          <div className="dock-marker-filters" role="group" aria-label="Filter session markers">
            {groups.map((group) => (
              <button
                key={group.id}
                type="button"
                ref={filter === group.id ? activeFilterRef : undefined}
                aria-pressed={filter === group.id}
                onClick={() => setFilter(group.id)}
              >
                {group.label} <strong>{group.count}</strong>
              </button>
            ))}
          </div>
          <div className="dock-chips">
            {filter !== 'all' && (
              <span className="dock-note">Copy and clear affect all markers.</span>
            )}
            <Chip onClick={copyChapters} title="Copy wall-clock timestamps in recording order">
              Copy Markers
            </Chip>
            <Chip
              onClick={copyCsv}
              title="Copy CSV table for NLE timeline markers (Premiere / DaVinci Resolve)"
            >
              Copy CSV
            </Chip>
            <Chip onClick={clearRetakes} title="Clear session markers">
              Clear All
            </Chip>
          </div>
          <div className="dock-marker-list" role="group" aria-label="Visible markers">
            {!visible.length && (
              <p className="dock-note" role="status">
                No markers match this filter.
              </p>
            )}
            {visible.map((item) => (
              <div key={item.id} className="dock-retake-item" data-type={item.type}>
                <span className="dock-retake-time">{item.time}</span>
                {item.type === 'good' ? (
                  <Star size={14} aria-label="Good take" role="img" />
                ) : (
                  <Flag size={14} aria-label="Retake" role="img" />
                )}
                <span id={`${markerId}-${item.id}`}>{item.label}</span>
                <button
                  type="button"
                  className="dock-mini"
                  aria-label={`Remove marker at ${item.time}`}
                  aria-describedby={`${markerId}-${item.id}`}
                  onClick={(event) => {
                    const next = retakes.filter((marker) => marker.id !== item.id);
                    if (document.activeElement === event.currentTarget) {
                      (next.length ? activeFilterRef : flagRef).current?.focus();
                    }
                    setRemovedRetakes([item]);
                    setRetakes(next);
                    saveRetakes(next);
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
}

export function DockMoreTray({
  linked,
  studio,
  snapshot,
  retakesCount,
  send,
  action,
  toggleMenu,
}: Pick<DockTrayProps, 'linked' | 'studio' | 'snapshot' | 'send' | 'action' | 'toggleMenu'> & {
  retakesCount: number;
}) {
  return (
    <>
      <Section title="LinearBits">
        <div className="dock-chips">
          {studio ? (
            <Chip onClick={() => void action('open-studio')}>
              <ExternalLink size={13} aria-hidden="true" /> Script studio
            </Chip>
          ) : null}
          <Chip
            onClick={() => send({ type: 'reset-all' })}
            disabled={!linked || !hasPageEffects(snapshot)}
            title="Annotations, boards, overlays, timer, filters and hidden elements (⇧C)"
          >
            <RotateCcw size={13} aria-hidden="true" /> Clear everything
          </Chip>
          <Chip
            onClick={() => send({ type: 'request-snapshot' })}
            title="Export rasterized canvas PNG snapshot"
          >
            <Camera size={13} aria-hidden="true" /> Snapshot PNG
          </Chip>
          <Chip onClick={() => toggleMenu('retakes')} title="Session retake markers">
            <Flag size={13} aria-hidden="true" /> Retake markers ({retakesCount})
          </Chip>
          <Chip onClick={() => void action('open-options')}>
            <Settings size={13} aria-hidden="true" /> Settings
          </Chip>
        </div>
      </Section>
      <Section title="Keys in the dock" wide>
        <dl className="dock-keys">
          <div>
            <dt>
              <Kbd>H</Kbd> <Kbd>P</Kbd> <Kbd>A</Kbd> <Kbd>B</Kbd> …
            </dt>
            <dd>Pick a tool (letters on each tool)</dd>
          </div>
          <div>
            <dt>
              <Kbd>Esc</Kbd>
            </dt>
            <dd>Back to Interact / close menu</dd>
          </div>
          <div>
            <dt>
              <Kbd>1</Kbd>–<Kbd>8</Kbd>
            </dt>
            <dd>Colour</dd>
          </div>
          <div>
            <dt>
              <Kbd>⌘Z</Kbd> <Kbd>⇧⌘Z</Kbd>
            </dt>
            <dd>Undo / redo</dd>
          </div>
          <div>
            <dt>
              <Kbd>C</Kbd>
            </dt>
            <dd>Clear annotations</dd>
          </div>
          <div>
            <dt>
              <Kbd>⇧C</Kbd>
            </dt>
            <dd>Clear everything on the page</dd>
          </div>
          <div>
            <dt>
              <Kbd>Space</Kbd>
            </dt>
            <dd>Play / pause prompter</dd>
          </div>
          <div>
            <dt>
              <Kbd>`</Kbd>
            </dt>
            <dd>Slim / full dock</dd>
          </div>
          <div>
            <dt>
              <Kbd>R</Kbd> / <Kbd>⇧R</Kbd>
            </dt>
            <dd>Flag retake / good take marker</dd>
          </div>
          <div>
            <dt>
              <Kbd>⌥⇧</Kbd> + letter
            </dt>
            <dd>Same tools while the page has focus</dd>
          </div>
        </dl>
      </Section>
    </>
  );
}
