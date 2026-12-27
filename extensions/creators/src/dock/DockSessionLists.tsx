import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Globe,
  ListPlus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Cell, Section } from './dockPrimitives';
import { TrayList, useArmed, useDraft } from './deskPrimitives';
import { clockLabel, type RunItem, type SessionExports } from './deskTypes';
import { DOCK_KEYS, keyProps, keycap } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

/** Pages shown during this take, and the run sheet: the pages to show, in order. */
export function DockPagesTab({ desk, action, linked }: DockTrayProps) {
  const detail = desk.detail;
  const [sureSheet, replaceSheet] = useArmed(() => void action('run:from-session'));
  const [sureClear, clearSheet] = useArmed(() => void action('run:clear'));
  if (!detail) return null;
  const visits = detail.session.visits;
  const run = detail.run;
  const makeSheet = () => void action('run:from-session');
  return (
    <>
      <Section title="Pages shown" cols={3} narrow={1} wide>
        <Cell
          shortcut="g"
          icon={Globe}
          active={detail.prefs.logPages}
          title="While the clock runs, note each page you show and when. Private windows are never noted"
          onClick={() => void action('session:set', { logPages: !detail.prefs.logPages })}
        >
          Note pages
        </Cell>
        <Cell
          shortcut="c"
          icon={Copy}
          disabled={!visits.length}
          onClick={() => void desk.copy(detail.exports.links, 'the links')}
        >
          Copy links
        </Cell>
        <Cell
          shortcut="f"
          icon={ListPlus}
          disabled={!visits.length}
          active={sureSheet}
          title="Turn the pages you showed into a run sheet for the next take. It replaces the run sheet you have, cues included"
          onClick={run.items.length ? replaceSheet : makeSheet}
        >
          {sureSheet ? 'Replace yours?' : 'Make run sheet'}
        </Cell>
      </Section>
      <TrayList
        label="Pages shown"
        empty={
          detail.prefs.logPages
            ? 'Nothing yet. Start the clock and each page you show is listed here with its time.'
            : 'Page notes are off.'
        }
      >
        {visits.map((visit, index) => (
          <div key={`${visit.at}:${visit.url}`} className="dock-row" title={visit.url}>
            <span className="dock-row-time">{clockLabel(visit.at)}</span>
            <span className="dock-row-text">
              <b>{visit.title || visit.host}</b>
              <i>{visit.host}</i>
            </span>
            <button
              type="button"
              className="dock-mini"
              aria-label={`Remove ${visit.title || visit.host} from the list`}
              title={index === visits.length - 1 ? `Remove (${keycap('Backspace')})` : 'Remove'}
              onClick={() => void action('session:remove-visit', { at: visit.at, url: visit.url })}
              {...(index === visits.length - 1 ? keyProps('Backspace') : {})}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        ))}
      </TrayList>
      <Section title={`Run sheet · ${run.items.length}`} cols={4} narrow={2} wide>
        <Cell
          shortcut={DOCK_KEYS.runPrev}
          icon={ChevronLeft}
          disabled={!linked || run.index <= 0}
          onClick={() => void desk.runGo('prev')}
        >
          Previous
        </Cell>
        <Cell
          shortcut={DOCK_KEYS.runNext}
          icon={ChevronRight}
          primary
          disabled={!linked || !run.items.length || run.index >= run.items.length - 1}
          title="Open the next page of the run sheet in the page you are recording"
          onClick={() => void desk.runGo('next')}
        >
          Next page
        </Cell>
        <Cell
          shortcut="a"
          icon={Plus}
          disabled={!linked}
          onClick={() => void action('run:add-current')}
        >
          Add this page
        </Cell>
        <Cell
          shortcut="x"
          icon={Trash2}
          disabled={!run.items.length}
          active={sureClear}
          title="Empty the run sheet, cues included. This cannot be undone"
          onClick={clearSheet}
        >
          {sureClear ? 'Clear it all?' : 'Clear'}
        </Cell>
      </Section>
      <TrayList
        label="Run sheet"
        empty="No run sheet. Add the pages you plan to show, then step through them with > and <."
      >
        {run.items.map((item, index) => (
          <RunRow
            key={item.id}
            item={item}
            index={index}
            current={index === run.index}
            last={index === run.items.length - 1}
            linked={linked}
            onGo={() => void desk.runGo(index)}
            onCue={(cue) => void action('run:cue', { id: item.id, cue })}
            onMove={(by) => void action('run:move', { id: item.id, by })}
            onRemove={() => void action('run:remove', { id: item.id })}
          />
        ))}
      </TrayList>
    </>
  );
}

function RunRow({
  item,
  index,
  current,
  last,
  linked,
  onGo,
  onCue,
  onMove,
  onRemove,
}: {
  item: RunItem;
  index: number;
  current: boolean;
  last: boolean;
  linked: boolean;
  onGo: () => void;
  onCue: (cue: string) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [cue, setCue] = useDraft(item.cue, onCue, 600);
  const name = item.title || item.host;
  return (
    <div className={`dock-row is-run ${current ? 'is-current' : ''}`}>
      <button
        type="button"
        className="dock-row-go"
        disabled={!linked}
        aria-current={current ? 'step' : undefined}
        title={`Open ${item.url}`}
        onClick={onGo}
      >
        <span className="dock-row-time">{index + 1}</span>
        <b>{name}</b>
      </button>
      <input
        type="text"
        className="dock-row-input"
        aria-label={`What to say on ${name}`}
        placeholder="What to say here"
        value={cue}
        maxLength={200}
        onChange={(event) => setCue(event.target.value)}
        {...(current ? keyProps('q') : {})}
      />
      <button
        type="button"
        className="dock-mini"
        aria-label={`Move ${name} up`}
        title="Move up"
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowUp size={12} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="dock-mini"
        aria-label={`Move ${name} down`}
        title="Move down"
        disabled={last}
        onClick={() => onMove(1)}
      >
        <ArrowDown size={12} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="dock-mini"
        aria-label={`Remove ${name} from the run sheet`}
        title="Remove"
        onClick={onRemove}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`;

/** A saved session cannot be brought back, so its button asks once more before it deletes. */
function DeleteSession({ title, onDelete }: { title: string; onDelete: () => void }) {
  const [sure, press] = useArmed(onDelete);
  return (
    <button
      type="button"
      className={`dock-mini ${sure ? 'is-sure' : ''}`}
      aria-label={sure ? `Delete ${title} for good? Press again` : `Delete ${title}`}
      title={sure ? 'Press again to delete for good' : 'Delete'}
      onClick={press}
    >
      {sure ? <Trash2 size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />}
    </button>
  );
}

/** Finished sessions kept in this Chrome profile, newest first. */
export function DockHistoryTab({ desk, action }: DockTrayProps) {
  const history = desk.detail?.history ?? [];
  const [sure, deleteAll] = useArmed(() => void action('history:clear').then(desk.refresh));
  const copyFrom = async (id: string, part: 'notes' | 'chapters') => {
    const result = await action('history:read', { id });
    if (!result.ok) return;
    const saved = result.exports as SessionExports;
    await desk.copy(
      part === 'notes' ? saved.notes : saved.chapters.text,
      part === 'notes' ? 'the description' : 'the chapters',
    );
  };
  return (
    <>
      <Section title="Saved sessions" cols={2} wide>
        <Cell
          shortcut="e"
          icon={Download}
          disabled={!history.length}
          title="Save every session as one file on this computer"
          onClick={() =>
            void action('history:export').then((result) => {
              if (result.ok)
                download(
                  'linearbits-creators-sessions.json',
                  JSON.stringify(result.sessions, null, 2),
                );
            })
          }
        >
          Export all
        </Cell>
        <Cell
          shortcut="x"
          icon={Trash2}
          disabled={!history.length}
          active={sure}
          title="Deletes every saved session. This cannot be undone"
          onClick={deleteAll}
        >
          {sure ? 'Delete for good?' : 'Delete all'}
        </Cell>
      </Section>
      <TrayList
        label="Saved sessions"
        empty="No saved sessions. Finish & save on the Take tab keeps one here, on this computer only."
      >
        {history.map((item) => (
          <div key={item.id} className="dock-row">
            <span className="dock-row-time">{clockLabel(item.duration)}</span>
            <span className="dock-row-text">
              <b>{item.title || 'Untitled session'}</b>
              <i>
                {item.startedAt ? DAY.format(item.startedAt) : 'Not started'} ·{' '}
                {count(item.pages, 'page')} · {count(item.chapters, 'chapter')}
              </i>
            </span>
            <button
              type="button"
              className="dock-mini"
              aria-label={`Copy the description of ${item.title || 'this session'}`}
              title="Copy description"
              onClick={() => void copyFrom(item.id, 'notes')}
            >
              <FileText size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="dock-mini"
              aria-label={`Copy the chapters of ${item.title || 'this session'}`}
              title="Copy chapters"
              onClick={() => void copyFrom(item.id, 'chapters')}
            >
              <Copy size={12} aria-hidden="true" />
            </button>
            <DeleteSession
              title={item.title || 'this session'}
              onDelete={() => void action('history:remove', { id: item.id }).then(desk.refresh)}
            />
          </div>
        ))}
      </TrayList>
    </>
  );
}
