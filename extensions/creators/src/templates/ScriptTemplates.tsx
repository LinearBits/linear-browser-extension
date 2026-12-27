import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Pencil, Search, Star, Trash2 } from 'lucide-react';
import type { PrompterView } from '../prompterView';
import { lengthLabel } from './build';
import { SCRIPT_GROUPS, SCRIPT_TEMPLATES } from './library';
import { dropOwn, putOwn, star, type ShelfTools } from './shelf';
import { TemplateEditor } from './TemplateEditor';
import { TemplateForm } from './TemplateForm';
import type { OwnScriptTemplate, ScriptGroup, ScriptTemplate, StartScript } from './types';
import './templates.css';

type View = 'all' | 'starred' | 'recent' | 'own' | ScriptGroup;
type Item =
  | { kind: 'ready'; id: string; title: string; about: string; template: ScriptTemplate }
  | { kind: 'own'; id: string; title: string; about: string; own: OwnScriptTemplate };

const VIEWS: ReadonlyArray<{ id: View; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'starred', label: 'Starred' },
  { id: 'recent', label: 'Recent' },
  { id: 'own', label: 'Yours' },
  ...SCRIPT_GROUPS,
];
const EMPTY: Partial<Record<View, string>> = {
  starred: 'Star a template to keep it here.',
  recent: 'Templates you use show here.',
  own: 'Open a script, then choose “Save as a template” in the script menu. You can also write one here and save it.',
};

const READY: Item[] = SCRIPT_TEMPLATES.map((template) => ({
  kind: 'ready',
  id: template.id,
  title: template.title,
  about: `${template.about}. ${lengthLabel(template.length).replace(/^o/, 'O').replace(' ', '\u00a0')}`,
  template,
}));
const ownItem = (own: OwnScriptTemplate): Item => ({
  kind: 'own',
  id: own.id,
  title: own.name,
  about: own.script.replace(/\s+/g, ' ').slice(0, 90),
  own,
});
const searchable = (item: Item) =>
  (item.kind === 'own'
    ? `${item.title} ${item.own.script}`
    : `${item.title} ${item.about} ${item.template.group} ${item.template.parts.map(({ title }) => title).join(' ')}`
  ).toLowerCase();

/** The script gallery: find a structure, fill it in, and start from it. */
export function ScriptTemplates({
  tools,
  compact,
  openFirst = '',
  onStart,
  onEdit,
  onBack,
}: {
  tools: ShelfTools;
  compact: boolean;
  /** A template to open straight away. */
  openFirst?: string;
  onStart: (made: StartScript, view: PrompterView) => void;
  onEdit: (text: string) => void;
  onBack: () => void;
}) {
  const { shelf, change, error, drafts } = tools;
  const [view, setView] = useState<View>('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState(openFirst);
  const [editing, setEditing] = useState<OwnScriptTemplate | null>(null);
  // Left without saving; the edits wait in `drafts`.
  const [unsaved, setUnsaved] = useState<OwnScriptTemplate | null>(null);
  const [deleted, setDeleted] = useState<{ item: OwnScriptTemplate; at: number } | null>(null);
  // Answers stay while the gallery is open, so looking at another template loses nothing.
  const typed = useRef(new Map<string, Record<string, string>>());

  const items = useMemo(() => [...shelf.own.map(ownItem), ...READY], [shelf.own]);
  const named = (ids: readonly string[]) =>
    ids.map((id) => items.find((item) => item.id === id)).filter((item) => item !== undefined);
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  const inView =
    view === 'all'
      ? items
      : view === 'starred'
        ? named(shelf.starred)
        : view === 'recent'
          ? named(shelf.recent)
          : view === 'own'
            ? items.filter(({ kind }) => kind === 'own')
            : items.filter((item) => item.kind === 'ready' && item.template.group === view);
  const shown = wanted.length
    ? inView.filter((item) => wanted.every((word) => searchable(item).includes(word)))
    : inView;
  const open = items.find(({ id }) => id === openId);

  const leaveEditor = () => {
    setUnsaved(editing && drafts.has(editing.id) ? editing : null);
    setEditing(null);
  };

  const leave = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    if (editing) leaveEditor();
    else if (open) setOpenId('');
    else onBack();
  };

  const remove = (item: OwnScriptTemplate) => {
    const at = shelf.own.findIndex(({ id }) => id === item.id);
    void change((current) => dropOwn(current, item.id)).then((done) => {
      if (done) setDeleted({ item, at });
    });
  };

  const starButton = ({ id, title }: Item) => {
    const on = shelf.starred.includes(id);
    return (
      <button
        type="button"
        className="tpl-icon is-star"
        aria-pressed={on}
        aria-label={`Star ${title}`}
        onClick={() => void change((current) => star(current, id, !on))}
      >
        <Star size={15} fill={on ? 'currentColor' : 'none'} />
      </button>
    );
  };

  return (
    <main
      className={`capture-prompter-popup yt-studio-shell tpl-screen ${compact ? 'is-compact' : ''}`}
      onKeyDown={leave}
    >
      <header className="tpl-top">
        <button
          type="button"
          className="tpl-back"
          onClick={() => (editing ? leaveEditor() : open ? setOpenId('') : onBack())}
        >
          <ArrowLeft size={15} /> {editing || open ? 'All templates' : 'Back'}
        </button>
        <h1>{editing ? 'Edit your template' : (open?.title ?? 'Start from a template')}</h1>
        {open && !editing ? starButton(open) : null}
      </header>
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : null}
      {editing ? (
        <TemplateEditor
          own={editing}
          drafts={drafts}
          draftKey={editing.id}
          onCancel={leaveEditor}
          onSave={async (next) => {
            if (!(await change((current) => putOwn(current, next)))) return;
            drafts.delete(next.id);
            leaveEditor();
          }}
        />
      ) : open ? (
        <TemplateForm
          key={open.id}
          source={open.kind === 'own' ? { own: open.own } : { template: open.template }}
          tools={tools}
          typed={typed.current}
          onStart={onStart}
          onEdit={onEdit}
        />
      ) : (
        <>
          <label className="tpl-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              autoFocus
              aria-label="Search script templates"
              placeholder="Search, like “bug” or “interview”"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="tpl-views" role="group" aria-label="Which templates to show">
            {VIEWS.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </div>
          {unsaved ? (
            <p className="tpl-note" role="status">
              Your changes to “{unsaved.name}” were not saved.{' '}
              <button type="button" className="tpl-link" onClick={() => setEditing(unsaved)}>
                Bring them back
              </button>
            </p>
          ) : null}
          {deleted ? (
            <p className="tpl-note" role="status">
              Deleted “{deleted.item.name}”.{' '}
              <button
                type="button"
                className="tpl-link"
                onClick={() => {
                  void change((current) => putOwn(current, deleted.item, deleted.at)).then(
                    (done) => done && setDeleted(null),
                  );
                }}
              >
                Undo
              </button>
            </p>
          ) : null}
          {shown.length ? (
            <ul className="tpl-list" aria-label="Script templates">
              {shown.map((item) => (
                <li key={item.id}>
                  <button type="button" className="tpl-open" onClick={() => setOpenId(item.id)}>
                    <strong>{item.title}</strong>
                    <span>{item.about}</span>
                  </button>
                  {item.kind === 'own' ? (
                    <>
                      <button
                        type="button"
                        className="tpl-icon"
                        aria-label={`Edit ${item.title}`}
                        onClick={() => setEditing(item.own)}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        className="tpl-icon"
                        aria-label={`Delete ${item.title}`}
                        onClick={() => remove(item.own)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  ) : null}
                  {starButton(item)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="tpl-empty">
              {wanted.length
                ? 'No template has those words. Try fewer.'
                : (EMPTY[view] ?? 'Nothing here yet.')}
            </p>
          )}
        </>
      )}
    </main>
  );
}
