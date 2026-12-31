import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { makeField, putWordsBack, wordsIn } from './build';
import { fieldKey, fieldsIn } from './fill';
import { MAX_TEXT } from './shelf';
import type { FieldSwap, OwnScriptTemplate, TemplateDraft } from './types';

/** Names a script and marks the words that change next time. */
export function TemplateEditor({
  own,
  suggested = '',
  drafts,
  draftKey,
  onSave,
  onCancel,
}: {
  own: OwnScriptTemplate;
  /** Words worth turning into a field, like the script's title. */
  suggested?: string;
  /** Where edits wait when the editor is left without saving. */
  drafts: Map<string, TemplateDraft>;
  draftKey: string;
  onSave: (next: OwnScriptTemplate) => void | Promise<void>;
  onCancel: () => void;
}) {
  const saved: TemplateDraft = {
    name: own.name,
    script: own.script,
    points: own.points ?? '',
    swaps: [],
  };
  const [draft, setDraft] = useState(() => drafts.get(draftKey) ?? saved);
  const [restored, setRestored] = useState(() => drafts.has(draftKey));
  const { name, script, points, swaps } = draft;
  const fields = fieldsIn(`${script}\n${points}`);
  const isField = (key: string) => fields.some((field) => field.key === key);
  const offered = suggested && wordsIn(script, suggested).length ? suggested : '';
  const [words, setWords] = useState(offered);
  const [field, setField] = useState(offered && !isField('topic') ? 'Topic' : '');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const found = wordsIn(`${script}\n${points}`, words).length;

  const edit = (change: Partial<TemplateDraft>) => {
    const next = { ...draft, ...change };
    setDraft(next);
    const same =
      next.name === saved.name && next.script === saved.script && next.points === saved.points;
    if (same) drafts.delete(draftKey);
    else drafts.set(draftKey, next);
  };

  const add = () => {
    const called = field.replace(/[{}[\]|:]/g, '').trim();
    const key = fieldKey(called);
    if (!words.trim() || !key) {
      setProblem('Give the words and a name for the field.');
      return;
    }
    if (!found) {
      setProblem('Those words are not in the script.');
      return;
    }
    if (isField(key)) {
      setProblem(`There is already a field called ${called}. Give this one another name.`);
      return;
    }
    const label = /^[a-z][A-Za-z0-9]*$/.test(key) ? key : called;
    edit({
      script: makeField(script, words, label),
      points: makeField(points, words, label),
      swaps: [
        ...swaps,
        {
          words: words.trim(),
          name: label,
          script: wordsIn(script, words),
          points: wordsIn(points, words),
        },
      ],
    });
    setWords('');
    setField('');
    setProblem('');
  };

  const putBack = (swap: FieldSwap) =>
    edit({
      script: putWordsBack(script, swap.name, [...swap.script, swap.words]),
      points: putWordsBack(points, swap.name, [...swap.points, swap.words]),
      swaps: swaps.filter((other) => other !== swap),
    });

  const save = () => {
    if (savingRef.current) return;
    if (!name.trim() || !script.trim()) {
      setProblem(name.trim() ? 'The template needs some text.' : 'Give the template a name.');
      return;
    }
    const length = Math.max(script.trim().length, points.trim().length);
    if (length > MAX_TEXT) {
      setProblem(
        `A template takes up to ${MAX_TEXT.toLocaleString('en-US')} characters, and this has ${length.toLocaleString('en-US')}. Shorten it to save it.`,
      );
      return;
    }
    const used = new Set(fields.map(({ key }) => key));
    const examples = Object.fromEntries(
      Object.entries({
        ...own.examples,
        ...Object.fromEntries(swaps.map((swap) => [fieldKey(swap.name), swap.words])),
      }).filter(([key]) => used.has(key)),
    );
    const { points: _points, examples: _examples, ...rest } = own;
    savingRef.current = true;
    setSaving(true);
    void Promise.resolve(
      onSave({
        ...rest,
        name: name.trim(),
        script: script.trim(),
        ...(points.trim() ? { points } : {}),
        ...(Object.keys(examples).length ? { examples } : {}),
        updatedAt: new Date().toISOString(),
      }),
    ).finally(() => {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    });
  };

  return (
    <form
      className="tpl-editor"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {restored ? (
        <p className="tpl-note" role="status">
          These are the changes you did not save.{' '}
          <button
            type="button"
            className="tpl-link"
            onClick={() => {
              edit(saved);
              setRestored(false);
            }}
          >
            Start over
          </button>
        </p>
      ) : null}
      <div className="tpl-field">
        <label htmlFor="tpl-name">Name</label>
        <input
          id="tpl-name"
          type="text"
          maxLength={80}
          value={name}
          autoFocus
          placeholder="Weekly problem video"
          onChange={(event) => edit({ name: event.target.value })}
        />
      </div>
      <fieldset className="tpl-swap">
        <legend>What changes next time?</legend>
        <p className="tpl-note">
          Turn a word into a field, and you will be asked for it when you start from this template.
        </p>
        <div className="tpl-swap-row">
          <div className="tpl-field">
            <label htmlFor="tpl-words">Words in the script</label>
            <input
              id="tpl-words"
              type="text"
              value={words}
              placeholder="binary search"
              onChange={(event) => setWords(event.target.value)}
            />
          </div>
          <div className="tpl-field">
            <label htmlFor="tpl-field-name">Call it</label>
            <input
              id="tpl-field-name"
              type="text"
              maxLength={40}
              value={field}
              placeholder="Topic"
              onChange={(event) => setField(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                add();
              }}
            />
          </div>
          <button type="button" className="capture-secondary" onClick={add}>
            Make a field
          </button>
        </div>
        {words.trim() ? (
          <p className="tpl-note">
            {found === 1 ? 'Found once.' : found ? `Found ${found} times.` : 'Not in the script.'}
          </p>
        ) : null}
        {swaps.length ? (
          <ul className="tpl-swaps" aria-label="Fields you made">
            {swaps.map((swap) => (
              <li key={swap.name}>
                “{swap.words}” is now {swap.name}
                <button
                  type="button"
                  className="tpl-icon"
                  aria-label={`Put back ${swap.words}`}
                  onClick={() => putBack(swap)}
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {fields.length ? (
          <p className="tpl-note">Fields: {fields.map(({ label }) => label).join(', ')}.</p>
        ) : null}
      </fieldset>
      <div className="tpl-field">
        <label htmlFor="tpl-script">Script</label>
        <textarea
          id="tpl-script"
          rows={9}
          value={script}
          onChange={(event) => edit({ script: event.target.value })}
        />
      </div>
      {own.points ? (
        <div className="tpl-field">
          <label htmlFor="tpl-points">Points</label>
          <textarea
            id="tpl-points"
            rows={7}
            value={points}
            onChange={(event) => edit({ points: event.target.value })}
          />
        </div>
      ) : null}
      {problem ? (
        <p className="capture-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="capture-paste-actions tpl-actions">
        <button type="submit" className="capture-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save template'}
        </button>
        <button type="button" className="capture-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
