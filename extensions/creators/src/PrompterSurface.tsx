import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { pointsToTranscript, readPoints, serializePoints } from './points/outline';
import { contentWords } from './points/heard';
import { pointsFromScript } from './points/pointsFromScript';
import { PointsPrompter } from './points/PointsPrompter';
import { PasteScript } from './PasteScript';
import {
  openStudio,
  useStudioConfigured,
  type CaptureScript,
  type PrompterScripts,
} from './prompterSession';
import { usePrompterView, type PrompterView } from './prompterView';
import { SaveAsTemplate, unsavedKey } from './templates/SaveAsTemplate';
import { useTemplateShelf } from './templates/shelf';
import { formatSecondsToTimestamp, parseTranscriptLines } from './teleprompter/promptTranscript';
import { transcriptToEditorBlocks } from './teleprompter/scriptSerialization';
import { TeleprompterModal } from './teleprompter/TeleprompterModal';
import { isEditableTarget } from './teleprompter/teleprompterModalHelpers';
import type { PopOutHost } from './teleprompter/usePromptPopOut';
import { useStudioScreenRecorder } from './teleprompter/useStudioScreenRecorder';
import './extension-utilities.css';
import './prompter.css';

const NEW = 'action:new';
const STUDIO = 'action:studio';
const TEMPLATE = 'action:template';
const SAVE = 'action:save-template';

/** What has the window instead of the prompter: a new script, the templates, or saving one. */
type Composing = 'new' | 'template' | 'save';

/** Which view and which script: the first thing in the bar of either view. */
function BarLead({
  session,
  view,
  studioConfigured,
  unsavedTemplate,
  onView,
  onCompose,
}: {
  session: PrompterScripts;
  view: PrompterView;
  studioConfigured: boolean;
  /** Edits to a template of this script are waiting. */
  unsavedTemplate: boolean;
  onView: (view: PrompterView) => void;
  onCompose: (what: Composing) => void;
}) {
  return (
    <div className="prompter-lead">
      <div className="prompter-views" role="group" aria-label="View">
        {(['points', 'script'] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            title={id === 'points' ? 'Speak from points · N' : 'Read every word · N'}
            onClick={() => onView(id)}
          >
            {id === 'points' ? 'Points' : 'Script'}
          </button>
        ))}
      </div>
      <select
        aria-label="Prompter script"
        value={session.selected?.id}
        onChange={(event) => {
          const { value } = event.target;
          if (value === NEW) onCompose('new');
          else if (value === TEMPLATE) onCompose('template');
          else if (value === SAVE) onCompose('save');
          else if (value === STUDIO) openStudio();
          else session.selectScript(value);
          event.target.blur();
        }}
      >
        {session.scripts.map((script) => (
          <option key={script.id} value={script.id}>
            {script.title}
          </option>
        ))}
        <hr />
        <option value={NEW}>New script or points…</option>
        <option value={TEMPLATE}>New from a template…</option>
        <option value={SAVE}>
          {unsavedTemplate ? 'Finish your unsaved template…' : 'Save as a template…'}
        </option>
        {studioConfigured ? <option value={STUDIO}>Open script studio…</option> : null}
      </select>
    </div>
  );
}

/** The script line a point came from, so a take marked in Points lands in the script's log too. */
function lineOfPoint(transcript: string, point: string): number {
  const wanted = contentWords(point);
  let best = 0;
  let bestHits = 0;
  for (const line of parseTranscriptLines(transcript)) {
    const words = new Set(contentWords(line.text));
    const hits = wanted.filter((word) => words.has(word)).length;
    if (hits > bestHits) {
      best = line.index;
      bestHits = hits;
    }
  }
  return best;
}

const madePoints = (transcript: string) => serializePoints(pointsFromScript(transcript));

/**
 * The prompter for the selected script, in the view the creator chose. With `host` it renders
 * into that always-on-top window (the dock's pinned prompter owns it); without, in this page.
 */
export function PrompterSurface({
  session,
  host = null,
  onClose,
}: {
  session: PrompterScripts;
  host?: PopOutHost | null;
  onClose: () => void;
}) {
  const { view, ready, choose } = usePrompterView();
  const studioConfigured = useStudioConfigured();
  const { selected } = session;
  const [composing, setComposing] = useState<Composing | null>(null);
  const templates = useTemplateShelf();
  // Owned here, so a recording keeps going while the view or the script changes.
  const capture = useStudioScreenRecorder(selected?.title ?? 'recording');
  const place = (node: ReactNode) => (host ? createPortal(node, host.mount) : node);

  if (!session.ready || !ready)
    return place(<main className="capture-loading">Loading scripts…</main>);
  const empty = !selected?.transcript.trim();
  return (
    <>
      {session.error && !empty && !composing
        ? place(
            <p className={`capture-error ${host ? 'is-floating' : ''}`} role="alert">
              {session.error}
            </p>,
          )
        : null}
      {selected && !empty ? (
        <ScriptPrompter
          key={selected.id}
          script={selected}
          session={session}
          capture={capture}
          host={host}
          view={view}
          hidden={composing !== null}
          studioConfigured={studioConfigured}
          unsavedTemplate={templates.drafts.has(unsavedKey(selected.transcript, selected.points))}
          onView={choose}
          onCompose={setComposing}
          onClose={onClose}
        />
      ) : null}
      {selected && composing === 'save'
        ? place(
            <SaveAsTemplate
              title={selected.title}
              script={selected.transcript}
              points={selected.points}
              tools={templates}
              compact={Boolean(host)}
              onDone={() => setComposing(null)}
            />,
          )
        : empty || composing
          ? place(
              <PasteScript
                key={composing ?? 'empty'}
                session={session}
                studioConfigured={studioConfigured}
                compact={Boolean(host)}
                templates={templates}
                fromTemplate={composing === 'template'}
                onReady={(next) => {
                  choose(next);
                  setComposing(null);
                }}
                onCancel={empty ? undefined : () => setComposing(null)}
              />,
            )
          : null}
    </>
  );
}

function ScriptPrompter({
  script,
  session,
  capture,
  host,
  view,
  hidden,
  studioConfigured,
  unsavedTemplate,
  onView,
  onCompose,
  onClose,
}: {
  script: CaptureScript;
  session: PrompterScripts;
  capture: ReturnType<typeof useStudioScreenRecorder>;
  host: PopOutHost | null;
  view: PrompterView;
  hidden: boolean;
  studioConfigured: boolean;
  unsavedTemplate: boolean;
  onView: (view: PrompterView) => void;
  onCompose: (what: Composing) => void;
  onClose: () => void;
}) {
  const { studio } = session;
  const { points, transcript } = script;
  const source = useMemo(() => points || madePoints(transcript), [points, transcript]);

  useEffect(() => {
    if (view !== 'script' || hidden) return;
    const win = host?.win ?? window;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'n' || isEditableTarget(event.target)) return;
      event.preventDefault();
      onView('points');
    };
    win.addEventListener('keydown', onKeyDown);
    return () => win.removeEventListener('keydown', onKeyDown);
  }, [hidden, host, onView, view]);

  if (hidden || !studio) return null;
  const lead = (
    <BarLead
      session={session}
      view={view}
      studioConfigured={studioConfigured}
      unsavedTemplate={unsavedTemplate}
      onView={onView}
      onCompose={onCompose}
    />
  );

  if (view === 'points') {
    const savePoints = (text: string) => {
      // Points that began as an outline have no other script, so the script keeps up with them.
      const wrote = points && pointsToTranscript(readPoints(points)) === transcript;
      const next = wrote && text ? pointsToTranscript(readPoints(text)) : null;
      session.updateSelected(
        {
          points: text,
          ...(next ? { transcript: next, blocks: transcriptToEditorBlocks(next) } : {}),
        },
        script.id,
      );
    };
    return (
      <PointsPrompter
        scriptId={script.id}
        source={source}
        edited={Boolean(points)}
        lead={lead}
        host={host}
        capture={capture}
        onSave={savePoints}
        onRebuild={
          points && pointsToTranscript(readPoints(points)) === transcript
            ? undefined
            : () => session.updateSelected({ points: '' }, script.id)
        }
        onTake={(kind, seconds, text) =>
          session.updateSelected({
            retakes: [
              ...script.retakes,
              {
                id: `${script.id}:${kind}:${Date.now().toString(36)}`,
                time: formatSecondsToTimestamp(seconds),
                lineIndex: lineOfPoint(transcript, text),
                text: `${kind === 'golden' ? '★ GOLDEN ' : ''}${text.slice(0, 64)}`,
                versionId: studio.version.id,
                kind,
              },
            ],
          })
        }
        onSwitchView={() => onView('script')}
        onCaptureSourceReady={session.prepareCapture}
        onClose={onClose}
      />
    );
  }

  return (
    <TeleprompterModal
      script={studio.script}
      activeVersion={studio.version}
      initialLineIndex={0}
      initialPopOut={false}
      pipHost={host}
      initialWindowMode="floating"
      recordingToolsEnabled={false}
      compactPopOut
      compactControls
      embedded
      lead={lead}
      capture={capture}
      onSwitchVersion={() => {}}
      onAddBookmark={session.addBookmark}
      onRemoveBookmark={session.removeBookmark}
      onUpdateRetakes={(retakes) => session.updateSelected({ retakes })}
      {...(!script.source
        ? {
            onUpdateTranscript: (next: string) =>
              session.updateSelected({ transcript: next, blocks: transcriptToEditorBlocks(next) }),
          }
        : {})}
      onCaptureSourceReady={session.prepareCapture}
      onClose={onClose}
    />
  );
}
