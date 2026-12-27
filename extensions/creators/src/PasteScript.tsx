import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { LayoutTemplate } from 'lucide-react';
import {
  looksLikeOutline,
  parsePoints,
  pointsToTranscript,
  serializePoints,
} from './points/outline';
import { openStudio, quickScript, type PrompterScripts } from './prompterSession';
import type { PrompterView } from './prompterView';
import { SCRIPT_TEMPLATES } from './templates/library';
import { ScriptTemplates } from './templates/ScriptTemplates';
import type { StartScript } from './templates/types';
import { SaveAsTemplate } from './templates/SaveAsTemplate';
import type { ShelfTools } from './templates/shelf';

/** Paste or write a script or an outline, and choose how to read it. */
export function PasteScript({
  session,
  studioConfigured,
  compact = false,
  templates,
  fromTemplate = false,
  onReady,
  onCancel,
}: {
  session: PrompterScripts;
  studioConfigured: boolean;
  /** In the small always-on-top window: drop the explainer so the text box gets the room. */
  compact?: boolean;
  templates: ShelfTools;
  /** Open on the templates, with the text box behind them. */
  fromTemplate?: boolean;
  onReady: (view: PrompterView) => void;
  /** Back to the script already open, when there is one. */
  onCancel?: (() => void) | undefined;
}) {
  const { error, saveScript, selectScript } = session;
  const [draft, setDraft] = useState('');
  // The template open in the gallery, '' for the gallery itself, or null for the text box.
  const [browsing, setBrowsing] = useState<string | null>(fromTemplate ? '' : null);
  const [saving, setSaving] = useState(false);
  // How saving this text as a template ended, until the text changes.
  const [outcome, setOutcome] = useState<'saved' | 'left' | null>(null);
  // Text a template took the place of, one click away.
  const [setAside, setSetAside] = useState('');
  const outline = looksLikeOutline(draft);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (browsing === null && !saving) field.current?.focus();
  }, [browsing, saving]);

  const start = (view: PrompterView) => {
    if (!draft.trim()) return;
    const nodes = outline ? parsePoints(draft) : null;
    const script = nodes
      ? quickScript(pointsToTranscript(nodes), serializePoints(nodes))
      : quickScript(draft);
    saveScript(script);
    selectScript(script.id);
    setDraft('');
    onReady(view);
  };

  const startMade = ({ script, points, title }: StartScript, view: PrompterView) => {
    const made = { ...quickScript(script, points), title };
    saveScript(made);
    selectScript(made.id);
    onReady(view);
  };

  if (saving) {
    const nodes = outline ? parsePoints(draft) : null;
    const script = nodes ? pointsToTranscript(nodes) : draft.trim();
    return (
      <SaveAsTemplate
        title={quickScript(script).title}
        script={script}
        points={nodes ? serializePoints(nodes) : undefined}
        tools={templates}
        compact={compact}
        onDone={(saved, unsaved) => {
          setSaving(false);
          setOutcome(saved ? 'saved' : unsaved ? 'left' : null);
        }}
      />
    );
  }

  if (browsing !== null)
    return (
      <ScriptTemplates
        tools={templates}
        openFirst={browsing}
        compact={compact}
        onStart={startMade}
        onEdit={(text) => {
          if (draft.trim() && draft !== text) setSetAside(draft);
          setDraft(text);
          setOutcome(null);
          setBrowsing(null);
        }}
        onBack={() => {
          if (fromTemplate && !draft.trim() && onCancel) onCancel();
          else setBrowsing(null);
        }}
      />
    );

  const usual = [
    ...new Set([
      ...templates.shelf.starred,
      ...templates.shelf.recent,
      'tutorial',
      'problem',
      'demo',
    ]),
  ]
    .map((id) => {
      const own = templates.shelf.own.find((item) => item.id === id);
      return { id, title: own?.name ?? SCRIPT_TEMPLATES.find((item) => item.id === id)?.title };
    })
    .filter(({ title }) => title)
    .slice(0, 3);

  // Tab makes a sub-point, as it would in any outline.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      start('points');
    } else if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Tab' && !event.shiftKey && outline) {
      event.preventDefault();
      const area = event.currentTarget;
      const line = draft.lastIndexOf('\n', area.selectionStart - 1) + 1;
      const caret = area.selectionStart + 2;
      flushSync(() => setDraft(`${draft.slice(0, line)}  ${draft.slice(line)}`));
      area.setSelectionRange(caret, caret);
    }
  };

  return (
    <main
      className={`capture-prompter-popup capture-empty-prompter yt-studio-shell ${compact ? 'is-compact' : ''}`}
    >
      <h1>{onCancel ? 'New script or points' : 'What are you going to say?'}</h1>
      {compact ? null : (
        <p>
          Paste a script or a list of points. You can speak from short points with your facts beside
          them, or read every word.
        </p>
      )}
      <form
        className="capture-paste"
        onSubmit={(event) => {
          event.preventDefault();
          start('points');
        }}
      >
        <textarea
          ref={field}
          value={draft}
          aria-label="Script or points"
          placeholder={
            '# Why hash maps win\n- One pass, no double loop\n  - Ask before you store\n  = 100,000 numbers: 5 billion checks down to 100,000\n\nor paste a full script'
          }
          onChange={(event) => {
            setDraft(event.target.value);
            setOutcome(null);
          }}
          onKeyDown={onKeyDown}
        />
        {setAside ? (
          <p className="tpl-note" role="status">
            What you typed was set aside.{' '}
            <button
              type="button"
              className="tpl-link"
              onClick={() => {
                setSetAside(draft);
                setDraft(setAside);
                setOutcome(null);
              }}
            >
              Bring it back
            </button>
          </p>
        ) : null}
        <div className="capture-paste-actions">
          <button type="submit" className="capture-primary" disabled={!draft.trim()}>
            {draft.trim() && !outline ? 'Turn into points' : 'Speak from points'}
          </button>
          <button
            type="button"
            className="capture-secondary"
            data-testid="read-full-script"
            disabled={!draft.trim()}
            onClick={() => start('script')}
          >
            Read every word
          </button>
          {onCancel ? (
            <button type="button" className="capture-secondary" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
          {studioConfigured ? (
            <button type="button" className="capture-secondary" onClick={openStudio}>
              Open studio
            </button>
          ) : null}
        </div>
        <div className="tpl-start">
          {compact ? null : <span aria-hidden="true">Or start from a template</span>}
          <div className="tpl-views" role="group" aria-label="Start from a template">
            {compact
              ? null
              : usual.map(({ id, title }) => (
                  <button key={id} type="button" onClick={() => setBrowsing(id)}>
                    {title}
                  </button>
                ))}
            <button type="button" onClick={() => setBrowsing('')}>
              <LayoutTemplate size={13} aria-hidden="true" /> All templates
            </button>
            {draft.trim() ? (
              <button type="button" onClick={() => setSaving(true)}>
                Save this as a template
              </button>
            ) : null}
          </div>
        </div>
        {outcome === 'saved' ? (
          <p className="tpl-note" role="status">
            Saved. You will find it under Yours.
          </p>
        ) : null}
        {outcome === 'left' ? (
          <p className="tpl-note" role="status">
            The template was not saved.{' '}
            <button type="button" className="tpl-link" onClick={() => setSaving(true)}>
              Bring it back
            </button>
          </p>
        ) : null}
      </form>
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : null}
    </main>
  );
}
