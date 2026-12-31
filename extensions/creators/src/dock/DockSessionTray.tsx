import { useState } from 'react';
import {
  BookmarkPlus,
  ClipboardCheck,
  Copy,
  FileText,
  Globe,
  History,
  Link2,
  ListOrdered,
  Pause,
  Play,
  RotateCcw,
  Save,
  Send,
  Timer,
  X,
} from 'lucide-react';
import { DockCheckTab } from './DockCheckTab';
import { DockHistoryTab, DockPagesTab } from './DockSessionLists';
import { Cell, Field, Section } from './dockPrimitives';
import { TrayList, TrayTabs, cycle, useArmed, useDraft } from './deskPrimitives';
import { PLANNED_LENGTHS, clockLabel, plannedLabel } from './deskTypes';
import { DOCK_KEYS, keyProps, keycap } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

type SessionTab = 'take' | 'pages' | 'publish' | 'history' | 'check';

/** The recording session: the take clock, the pages shown, and what to paste under the video. */
export function DockSessionTray(props: DockTrayProps) {
  const { desk } = props;
  const [tab, setTab] = useState<SessionTab>('take');
  const session = desk.session;
  const detail = desk.detail;
  return (
    <>
      <TrayTabs
        label="Session"
        current={tab}
        onPick={setTab}
        tabs={[
          ['take', 'Take', Timer],
          ['pages', 'Pages', Globe, session?.pages || ''],
          ['publish', 'Publish', Send],
          ['history', 'History', History, detail?.history.length || ''],
          ['check', 'Check', ClipboardCheck],
        ]}
      />
      {tab === 'take' ? <TakeTab {...props} /> : null}
      {tab === 'pages' ? <DockPagesTab {...props} /> : null}
      {tab === 'publish' ? <PublishTab {...props} /> : null}
      {tab === 'history' ? <DockHistoryTab {...props} /> : null}
      {tab === 'check' ? <DockCheckTab {...props} /> : null}
      {session && !detail ? (
        <p className="dock-note is-wide" role="status">
          Reading the session…
        </p>
      ) : null}
      {!session ? (
        <p className="dock-note is-wide" role="status">
          Connecting…
          <button
            type="button"
            className="dock-link"
            onClick={() => void desk.refresh()}
            {...keyProps('r')}
          >
            Try again
          </button>
        </p>
      ) : null}
    </>
  );
}

function TakeTab({ desk, action, linked }: DockTrayProps) {
  const session = desk.session;
  const [chapter, setChapter] = useState('');
  const [title, setTitle] = useDraft(
    desk.detail?.session.title ?? session?.title ?? '',
    (value) => void action('session:set', { title: value }),
  );
  const planned = session?.planned ?? 0;
  const over = planned > 0 && desk.elapsed > planned * 1000;
  const marks = (desk.detail?.session.marks ?? []).filter((mark) => mark.kind === 'chapter');
  const mark = () => {
    void desk.markChapter(chapter);
    setChapter('');
  };
  const [sure, startOver] = useArmed(() => void action('session:reset'));
  const something = desk.elapsed > 0 || (session?.pages ?? 0) > 0 || (session?.chapters ?? 0) > 0;
  return (
    <>
      <div className={`dock-clock-face is-wide ${session?.running ? 'is-running' : ''}`}>
        <span role="timer" aria-label="Take clock" className={over ? 'is-over' : ''}>
          {clockLabel(desk.elapsed)}
        </span>
        <span>
          {session?.running ? 'Running' : desk.elapsed > 0 ? 'Paused' : 'Not started'}
          {planned > 0 ? ` · aim ${plannedLabel(planned)}` : ''}
          {over ? ' · over' : ''}
        </span>
      </div>
      <Section title="Take clock" cols={4} narrow={2} wide>
        <Cell
          shortcut={DOCK_KEYS.clock}
          icon={session?.running ? Pause : Play}
          primary
          title="Chapters, pages and markers are timed from this clock. Start it when you start recording"
          onClick={() => void desk.toggleClock()}
        >
          {session?.running ? 'Pause' : desk.elapsed > 0 ? 'Resume' : 'Start'}
        </Cell>
        <Cell
          shortcut={DOCK_KEYS.chapter}
          icon={BookmarkPlus}
          title="Mark a chapter at this moment"
          onClick={mark}
        >
          Mark chapter
        </Cell>
        <Cell
          shortcut="f"
          icon={Save}
          title="Stop the clock, keep this session in History and start a new one"
          onClick={() => void desk.finish()}
        >
          Finish & save
        </Cell>
        <Cell
          shortcut="x"
          icon={RotateCcw}
          active={sure}
          disabled={!something}
          title="Throw this session away and start again at 0:00. This cannot be undone"
          onClick={startOver}
        >
          {sure ? 'Throw it away?' : 'Start over'}
        </Cell>
      </Section>
      <form
        className="dock-form is-wide"
        onSubmit={(event) => {
          event.preventDefault();
          mark();
        }}
      >
        <Section title="Next chapter" cols={4} narrow={4} wide>
          <Field
            shortcut="n"
            label="Name the next chapter, then press Enter"
            value={chapter}
            maxLength={120}
            span={4}
            onChange={setChapter}
          />
        </Section>
      </form>
      <Section title="Episode" cols={4} narrow={2} wide>
        <Field
          shortcut="t"
          label="Episode title"
          value={title}
          maxLength={120}
          span={2}
          onChange={setTitle}
        />
        <Cell
          shortcut="l"
          title="How long the video should run. The clock turns red past it"
          onClick={() =>
            void action('session:set', { planned: cycle(PLANNED_LENGTHS, planned as never) })
          }
        >
          {`Aim: ${planned ? plannedLabel(planned) : 'no limit'}`}
        </Cell>
        <Cell
          shortcut="g"
          active={desk.kit?.progress.on === true}
          disabled={!linked || !planned}
          title="A thin bar across the top of the picture that fills as the clock runs toward the length you aim for, with a tick at each chapter"
          onClick={() => void desk.setKit('progress', { on: !desk.kit?.progress.on })}
        >
          Progress bar
        </Cell>
      </Section>
      <section className="dock-section is-wide" aria-label="Chapters">
        <h3>Chapters · {marks.length}</h3>
        <TrayList
          label="Chapter marks"
          empty="No chapters yet. Press W whenever a new part starts."
        >
          {marks.map((item, index) => (
            <ChapterRow
              key={item.id}
              at={item.at}
              label={item.label}
              latest={index === marks.length - 1}
              onRename={(label) => void action('session:edit-mark', { id: item.id, label })}
              onRemove={() => void action('session:remove-mark', { id: item.id })}
            />
          ))}
        </TrayList>
      </section>
    </>
  );
}

/** The chapter marked last is the one corrected most, so it has the keys: E renames, ⌫ removes. */
function ChapterRow({
  at,
  label,
  latest,
  onRename,
  onRemove,
}: {
  at: number;
  label: string;
  latest: boolean;
  onRename: (label: string) => void;
  onRemove: () => void;
}) {
  const [value, setValue, revert] = useDraft(label, onRename, 600, { requireNonEmpty: true });
  return (
    <div className="dock-row">
      <span className="dock-row-time">{clockLabel(at)}</span>
      <input
        type="text"
        className="dock-row-input"
        aria-label={`Chapter at ${clockLabel(at)}`}
        value={value}
        maxLength={120}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (!value.trim()) revert();
        }}
        {...(latest ? keyProps('e') : {})}
      />
      <button
        type="button"
        className="dock-mini"
        aria-label={`Remove chapter ${label}`}
        title={latest ? `Remove (${keycap('Backspace')})` : 'Remove'}
        onClick={onRemove}
        {...(latest ? keyProps('Backspace') : {})}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}

function PublishTab({ desk, action }: DockTrayProps) {
  const detail = desk.detail;
  const [intro, setIntro] = useDraft(
    detail?.prefs.intro ?? '',
    (value) => void action('session:set', { intro: value }),
  );
  const [outro, setOutro] = useDraft(
    detail?.prefs.outro ?? '',
    (value) => void action('session:set', { outro: value }),
  );
  if (!detail) return null;
  const { chapters, links, notes, steps } = detail.exports;
  return (
    <>
      <Section title="Copy for the video description" cols={4} narrow={2} wide>
        <Cell
          shortcut="d"
          icon={FileText}
          primary
          title="Your opening line, chapters, links and closing line, in one piece"
          onClick={() => void desk.copy(notes, 'the description')}
        >
          Description
        </Cell>
        <Cell
          shortcut="c"
          icon={Copy}
          title="Timestamps in the form YouTube turns into chapters"
          onClick={() => void desk.copy(chapters.text, 'the chapters')}
        >
          Chapters
        </Cell>
        <Cell
          shortcut="l"
          icon={Link2}
          title="Every page you showed, once each"
          onClick={() => void desk.copy(links, 'the links')}
        >
          Links
        </Cell>
        <Cell
          shortcut="s"
          icon={ListOrdered}
          disabled={!steps}
          title="The step guide recorded from your clicks"
          onClick={() => void desk.copy(steps, 'the steps')}
        >
          Steps
        </Cell>
      </Section>
      <Section title="Chapters come from" cols={2} wide>
        <Cell
          shortcut="m"
          active={!detail.prefs.usePages}
          onClick={() => void action('session:set', { usePages: false })}
        >
          Chapter marks
        </Cell>
        <Cell
          shortcut="p"
          active={detail.prefs.usePages}
          title="Each page you open starts a chapter named after the page"
          onClick={() => void action('session:set', { usePages: true })}
        >
          Marks and pages
        </Cell>
      </Section>
      <pre className="dock-preview is-wide" aria-label="Chapters preview">
        {chapters.text}
      </pre>
      {chapters.problems.map((problem) => (
        <p key={problem} className="dock-note is-wide is-warn" role="status">
          {problem}
        </p>
      ))}
      <Section title="Around the chapters" cols={2} narrow={1} wide>
        <Field
          shortcut="i"
          label="Opening line"
          value={intro}
          maxLength={300}
          onChange={setIntro}
        />
        <Field
          shortcut="o"
          label="Closing line"
          value={outro}
          maxLength={300}
          onChange={setOutro}
        />
      </Section>
    </>
  );
}
