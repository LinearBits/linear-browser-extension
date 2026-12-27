import type { KeyboardEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { isFull, putOwn, type ShelfTools } from './shelf';
import { TemplateEditor } from './TemplateEditor';
import type { OwnScriptTemplate } from './types';
import './templates.css';

/** A detail left open in the script is one to ask for next time. */
const openFields = (text: string) => text.replace(/\[\[([^[\]\n{}|]+)\]\]/g, '{{$1}}');

/** Keeps a script as a template to start from again. */
export function SaveAsTemplate({
  title,
  script,
  points,
  tools: { shelf, change, error },
  compact,
  onDone,
}: {
  title: string;
  script: string;
  points?: string | undefined;
  tools: ShelfTools;
  compact: boolean;
  onDone: (saved: boolean) => void;
}) {
  const start: OwnScriptTemplate = {
    id: '',
    name: title,
    script: openFields(script),
    ...(points ? { points: openFields(points) } : {}),
    updatedAt: '',
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onDone(false);
  };
  return (
    <main
      className={`capture-prompter-popup yt-studio-shell tpl-screen ${compact ? 'is-compact' : ''}`}
      onKeyDown={onKeyDown}
    >
      <header className="tpl-top">
        <button type="button" className="tpl-back" onClick={() => onDone(false)}>
          <ArrowLeft size={15} /> Back
        </button>
        <h1>Save as a template</h1>
      </header>
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : null}
      {isFull(shelf) ? (
        <p className="tpl-empty">
          You have {shelf.own.length} templates, which is the most. Delete one first.
        </p>
      ) : (
        <TemplateEditor
          own={start}
          suggested={title}
          onCancel={() => onDone(false)}
          onSave={async (made) => {
            const id = `own-${crypto.randomUUID()}`;
            if (await change((current) => putOwn(current, { ...made, id }))) onDone(true);
          }}
        />
      )}
    </main>
  );
}
