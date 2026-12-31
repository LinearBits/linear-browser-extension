import { useMemo, useRef, useState } from 'react';
import type { PrompterView } from '../prompterView';
import {
  calculateTranscriptTelemetry,
  formatSecondsToTimestamp,
} from '../teleprompter/promptTranscript';
import {
  answersFor,
  buildOwn,
  buildScript,
  hookLines,
  lengthLabel,
  lengthsFor,
  ownFields,
  templateFields,
  wordsLeft,
} from './build';
import { noteUse, type ShelfTools } from './shelf';
import type { OwnScriptTemplate, ScriptField, ScriptTemplate, StartScript } from './types';

const roughWords = (count: number) => {
  const rounded = count > 50 ? Math.round(count / 10) * 10 : count;
  return `${rounded.toLocaleString('en-US')} word${rounded === 1 ? '' : 's'}`;
};

const LENGTH = 'length:seconds';
const TIMES = 'length:times';

/** Finished text with each open detail as a button that goes to its field. */
function Preview({ text, onGap }: { text: string; onGap: (label: string) => void }) {
  return (
    <div className="tpl-preview" aria-label="How it reads" role="group">
      {text.split('\n').map((line, index) => (
        <p
          key={index}
          data-line={
            /^(?:Chapter \d|# )/.test(line)
              ? 'title'
              : /^\s*(?:\[[A-Z]|>)/.test(line)
                ? 'cue'
                : 'text'
          }
        >
          {line.split(/(\[\[[^[\]]+\]\])/).map((part, at) =>
            at % 2 ? (
              <button
                key={at}
                type="button"
                className="tpl-gap"
                onClick={() => onGap(part.slice(2, -2))}
              >
                {part.slice(2, -2)}
              </button>
            ) : (
              part
            ),
          )}
          {line ? null : <br />}
        </p>
      ))}
    </div>
  );
}

function Field({
  field,
  value,
  picks,
  onChange,
}: {
  field: ScriptField;
  value: string;
  picks: readonly string[];
  onChange: (value: string) => void;
}) {
  const id = `tpl-${field.key}`;
  const props = {
    id,
    value,
    placeholder: field.placeholder ?? '',
    'aria-describedby': field.help ? `${id}-help` : undefined,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  const offered = picks.filter((pick) => pick !== value);
  return (
    <div className="tpl-field">
      <label htmlFor={id}>
        {field.label}
        {field.optional && !field.defaultValue ? <span> (optional)</span> : null}
      </label>
      {field.long ? (
        <textarea rows={2} {...props} />
      ) : (
        <input type="text" autoComplete="off" {...props} />
      )}
      {field.help ? (
        <p id={`${id}-help`} className="tpl-note">
          {field.help}
        </p>
      ) : null}
      {offered.length ? (
        <div
          className="tpl-picks"
          role="group"
          aria-label={`Ready answers for ${field.label.toLowerCase()}`}
        >
          {offered.map((pick) => (
            <button key={pick} type="button" onClick={() => onChange(pick)}>
              {pick}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TemplateForm({
  source,
  tools: { shelf, change },
  typed,
  onStart,
  onEdit,
}: {
  source: { template: ScriptTemplate } | { own: OwnScriptTemplate };
  tools: ShelfTools;
  /** What was typed into each template, kept by the gallery. */
  typed: Map<string, Record<string, string>>;
  onStart: (made: StartScript, view: PrompterView) => void;
  onEdit: (text: string) => void;
}) {
  const template = 'template' in source ? source.template : null;
  const own = 'own' in source ? source.own : null;
  const id = template?.id ?? own!.id;
  const [answers, setAnswers] = useState(() => typed.get(id) ?? {});
  const form = useRef<HTMLFormElement>(null);
  const [shownView, setShownView] = useState<PrompterView>('script');
  const seconds = Number(answers[LENGTH]) || (template?.length ?? 0);
  const showTimes = answers[TIMES] !== 'off';

  const answer = (key: string, value: string) => {
    const next = { ...answers, [key]: value };
    typed.set(id, next);
    setAnswers(next);
  };

  const fields = useMemo(
    () => (template ? templateFields(template, seconds) : own ? ownFields(own) : []),
    [own, seconds, template],
  );
  const values = answersFor(fields, answers, shelf.remembered);
  const made = template
    ? buildScript(template, values, { seconds, showTimes })
    : buildOwn(own!, values);
  const { spokenWords } = calculateTranscriptTelemetry(made.script);
  const written = Math.round((spokenWords / 145) * 60);
  const left = wordsLeft(seconds, spokenWords);
  // The opening line leans on the other answers, so it is asked for after them.
  const ordered = [
    ...fields.filter(({ key }) => key !== 'hook'),
    ...fields.filter(({ key }) => key === 'hook'),
  ];
  const picksFor = ({ key, options = [] }: ScriptField) =>
    template && key === 'hook' ? hookLines(template, values, seconds).slice(0, 4) : options;
  const preview = shownView === 'points' && made.points ? 'points' : 'script';

  const goTo = (label: string) => {
    const field = fields.find((item) => item.label === label);
    // Looked up inside the form: the prompter may be in its own window with its own document.
    if (field) form.current?.querySelector<HTMLElement>(`[id="tpl-${field.key}"]`)?.focus();
  };

  const start = (view: PrompterView) => {
    const remembered = Object.fromEntries(
      fields
        .filter(({ key, remember }) => remember && answers[key]?.trim())
        .map(({ key }) => [key, answers[key]!.trim()]),
    );
    void change((current) => noteUse(current, id, remembered));
    onStart(made, view);
  };

  return (
    <div className="tpl-form">
      <form ref={form} className="tpl-fields" onSubmit={(event) => event.preventDefault()}>
        {template ? (
          <div className="tpl-length">
            <span id="tpl-length-label">Length</span>
            <div className="tpl-picks" role="radiogroup" aria-labelledby="tpl-length-label">
              {lengthsFor(template).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={seconds === option}
                  onClick={() => answer(LENGTH, String(option))}
                >
                  {lengthLabel(option)}
                </button>
              ))}
            </div>
            <label className="tpl-check">
              <input
                type="checkbox"
                checked={showTimes}
                onChange={(event) => answer(TIMES, event.target.checked ? 'on' : 'off')}
              />
              Show the time for each part
            </label>
          </div>
        ) : null}
        {ordered.map((field) => (
          <Field
            key={field.key}
            field={field}
            value={values[field.key] ?? ''}
            picks={picksFor(field)}
            onChange={(value) => answer(field.key, value)}
          />
        ))}
        {fields.length ? null : (
          <p className="tpl-note">
            This template has no fields. Edit it and turn a word into one to fill it in next time.
          </p>
        )}
      </form>
      <section className="tpl-result" aria-label="Your script">
        {made.points ? (
          <div className="tpl-views" role="group" aria-label="Show as">
            {(['script', 'points'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={preview === option}
                onClick={() => setShownView(option)}
              >
                {option === 'script' ? 'Word for word' : 'Points'}
              </button>
            ))}
          </div>
        ) : null}
        <Preview text={made[preview]} onGap={goTo} />
        <div className="tpl-time" role="status">
          {template ? (
            <>
              <meter
                min={0}
                max={seconds}
                value={Math.min(written, seconds)}
                aria-label="How much of the length is written"
              />
              <p className="tpl-note" data-tone={left < 0 ? 'warn' : ''}>
                {formatSecondsToTimestamp(written)} to read out, of{' '}
                {formatSecondsToTimestamp(seconds)}.{' '}
                {left < 0
                  ? `About ${roughWords(-left)} too many. Cut some, or pick a longer video.`
                  : `Room for about ${roughWords(left)} more of your own.`}
              </p>
            </>
          ) : (
            <p className="tpl-note">{formatSecondsToTimestamp(written)} to read out.</p>
          )}
          {made.missing.length ? (
            <p className="tpl-note" data-tone="warn">
              Still to fill in: {made.missing.join(', ')}. They stay marked in the script.
            </p>
          ) : null}
        </div>
        <div className="capture-paste-actions tpl-actions">
          <button type="button" className="capture-primary" onClick={() => start('points')}>
            {made.points ? 'Speak from points' : 'Turn into points'}
          </button>
          <button type="button" className="capture-secondary" onClick={() => start('script')}>
            Read every word
          </button>
          <button type="button" className="capture-secondary" onClick={() => onEdit(made[preview])}>
            Edit it first
          </button>
        </div>
      </section>
    </div>
  );
}
