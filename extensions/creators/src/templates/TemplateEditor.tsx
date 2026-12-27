import { useState } from 'react';
import { X } from 'lucide-react';
import { makeField } from './build';
import { fieldKey, fieldsIn } from './fill';
import type { OwnScriptTemplate } from './types';

interface Swap {
  words: string;
  name: string;
}

const countOf = (text: string, words: string) =>
  words.trim() ? (makeField(text, words, 'x').match(/\{\{x\}\}/g)?.length ?? 0) : 0;

/** Names a script and marks the words that change next time. */
export function TemplateEditor({
  own,
  suggested = '',
  onSave,
  onCancel,
}: {
  own: OwnScriptTemplate;
  /** Words worth turning into a field, like the script's title. */
  suggested?: string;
  onSave: (next: OwnScriptTemplate) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(own.name);
  const [script, setScript] = useState(own.script);
  const [points, setPoints] = useState(own.points ?? '');
  const [swaps, setSwaps] = useState<Swap[]>([]);
  const offered = suggested && countOf(own.script, suggested) ? suggested : '';
  const [words, setWords] = useState(offered);
  const [field, setField] = useState(offered ? 'Topic' : '');
  const [problem, setProblem] = useState('');

  const found = countOf(`${script}\n${points}`, words);
  const fields = fieldsIn(`${script}\n${points}`);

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
    const label = /^[a-z][A-Za-z0-9]*$/.test(key) ? key : called;
    setScript(makeField(script, words, label));
    setPoints(makeField(points, words, label));
    setSwaps([
      ...swaps.filter(({ name: other }) => other !== label),
      { words: words.trim(), name: label },
    ]);
    setWords('');
    setField('');
    setProblem('');
  };

  const putBack = (swap: Swap) => {
    const undo = (text: string) => text.replaceAll(`{{${swap.name}}}`, () => swap.words);
    setScript(undo(script));
    setPoints(undo(points));
    setSwaps(swaps.filter((other) => other !== swap));
  };

  const save = () => {
    if (!name.trim() || !script.trim()) {
      setProblem(name.trim() ? 'The template needs some text.' : 'Give the template a name.');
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
    void onSave({
      ...rest,
      name: name.trim(),
      script: script.trim(),
      ...(points.trim() ? { points } : {}),
      ...(Object.keys(examples).length ? { examples } : {}),
      updatedAt: new Date().toISOString(),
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
      <div className="tpl-field">
        <label htmlFor="tpl-name">Name</label>
        <input
          id="tpl-name"
          type="text"
          maxLength={80}
          value={name}
          autoFocus
          placeholder="Weekly problem video"
          onChange={(event) => setName(event.target.value)}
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
          onChange={(event) => setScript(event.target.value)}
        />
      </div>
      {own.points ? (
        <div className="tpl-field">
          <label htmlFor="tpl-points">Points</label>
          <textarea
            id="tpl-points"
            rows={7}
            value={points}
            onChange={(event) => setPoints(event.target.value)}
          />
        </div>
      ) : null}
      {problem ? (
        <p className="capture-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="capture-paste-actions tpl-actions">
        <button type="submit" className="capture-primary">
          Save template
        </button>
        <button type="button" className="capture-secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
