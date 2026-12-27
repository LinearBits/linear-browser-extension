import { fill, fieldsIn, ownValue, type Values } from './fill';
import type { FieldNotes, OwnScriptTemplate, ScriptField, ScriptTemplate } from './types';

// Turns a template and the creator's answers into one script in both forms the prompter reads:
// word for word, and points to speak from.

const SHORT_LENGTHS = [30, 45, 60, 90];
const LENGTHS = [90, 180, 300, 480, 600, 900, 1200, 1800, 2700];
const SPOKEN_WORDS_PER_MINUTE = 145;

const COMMON: FieldNotes = {
  topic: { label: 'Topic', placeholder: 'binary search on a sorted list' },
  audience: {
    label: 'Who it is for',
    placeholder: 'people in their first month of Python',
    remember: true,
  },
  hook: {
    label: 'Opening line',
    placeholder: 'You can find one name in a million with twenty checks.',
    long: true,
    help: 'The first thing they hear. Fill in the rest, then pick a line or write your own.',
  },
  cta: {
    label: 'What you ask for at the end',
    placeholder: 'Subscribe for the next part.',
    options: [
      'Subscribe if you want the next part.',
      'Try it today, and tell me in the comments what broke.',
      'The link is in the description.',
      'Save this for the next time you need it.',
      'Send it to one person who needs it.',
    ],
    defaultValue: 'Subscribe if you want the next part.',
    remember: true,
  },
};

/** For a video that explains something. Most kinds bring their own. */
const GENERAL_HOOKS = [
  'If {{topic}} never made sense to you, give me {{length}}.',
  'By the end of this video, you can explain {{topic}} to someone else.',
  'There is one part of {{topic}} that most videos skip.',
  'What would you say if you had to explain {{topic}} tomorrow?',
];

export function lengthLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round((seconds / 60) * 2) / 2;
  if (minutes === 1) return 'one minute';
  return Number.isInteger(minutes) ? `${minutes} minutes` : `${seconds} seconds`;
}

export const lengthsFor = (template: ScriptTemplate): number[] =>
  [
    ...new Set([...(template.group === 'short' ? SHORT_LENGTHS : LENGTHS), template.length]),
  ].toSorted((a, b) => a - b);

const partsFor = (template: ScriptTemplate, seconds: number) =>
  template.parts.filter(({ from = 0 }) => seconds >= from);

/** What the form asks for, in the order the video uses it. */
export function templateFields(template: ScriptTemplate, seconds = template.length): ScriptField[] {
  // What names the script comes first: opening lines are made from it.
  const source = [
    template.name ?? '{{topic}}',
    ...(template.hooks ?? []),
    ...partsFor(template, seconds).flatMap(({ title, say, points }) => [title, ...say, ...points]),
  ].join('\n');
  return fieldsIn(source)
    .filter(({ key }) => key !== 'length')
    .map(({ key, label, optional }) => ({
      key,
      label,
      optional,
      ...ownValue(COMMON, key),
      ...ownValue(template.fields, key),
    }));
}

export const labelsOf = (fields: readonly ScriptField[]) =>
  Object.fromEntries(fields.map(({ key, label }) => [key, label]));

/** Typed answers over remembered ones over defaults. */
export function answersFor(
  fields: readonly ScriptField[],
  typed: Values,
  remembered: Values = {},
): Record<string, string> {
  return Object.fromEntries(
    fields.map(({ key, defaultValue = '', remember }) => [
      key,
      ownValue(typed, key) ?? (remember ? ownValue(remembered, key) : undefined) ?? defaultValue,
    ]),
  );
}

export interface BuiltScript {
  title: string;
  script: string;
  points: string;
  missing: string[];
}

const keepWritten = (lines: string[]) =>
  lines.map((line) => line.trimEnd()).filter((line) => line.trim());

const roundSeconds = (seconds: number) => Math.max(5, Math.round(seconds / 5) * 5);
const roughly = (seconds: number) => {
  if (seconds < 90) return `about ${roundSeconds(seconds)} seconds`;
  const minutes = Math.round((seconds / 60) * 2) / 2;
  return `about ${minutes} minutes`;
};

export function buildScript(
  template: ScriptTemplate,
  answers: Values,
  { seconds = template.length, showTimes = true } = {},
): BuiltScript {
  const parts = partsFor(template, seconds);
  const whole = parts.reduce((sum, { share }) => sum + share, 0);
  const labels = labelsOf(templateFields(template, seconds));
  const values = { ...answers, length: lengthLabel(seconds) };
  const missing = new Set<string>();
  const print = (line: string) => {
    const filled = fill(line, values, labels);
    for (const label of filled.missing) missing.add(label);
    // An answer that already ends in a full stop would leave two.
    return filled.text.replace(/(?<!\.)([.!?])\.(?=\s|$)/g, '$1');
  };
  const script: string[] = [];
  const points: string[] = [];
  parts.forEach(({ title, share, say, points: outline }, index) => {
    const time = roughly((seconds * share) / whole);
    const heading = print(title).replace(/\.$/, '');
    const [first, ...rest] = keepWritten(outline.map(print));
    script.push(`Chapter ${index + 1}: ${heading}`);
    if (showTimes) script.push(`[TIME: ${time}]`);
    script.push(...keepWritten(say.map(print)), '');
    points.push(`# ${heading}`);
    if (first) points.push(first);
    if (showTimes) points.push(`  > ${time.charAt(0).toUpperCase()}${time.slice(1)}`);
    points.push(...rest);
  });
  const name = fill(template.name ?? '{{topic | capitalize}}', values);
  return {
    title: name.missing.length ? template.title : name.text.slice(0, 80),
    script: script.join('\n').trim(),
    points: points.join('\n'),
    missing: [...missing],
  };
}

/** Opening lines that can be said with what is filled in so far. */
export function hookLines(template: ScriptTemplate, answers: Values, seconds: number): string[] {
  const values = { ...answers, length: lengthLabel(seconds) };
  const own = template.hooks ?? [];
  return [...own, ...(own.length < 2 ? GENERAL_HOOKS : [])]
    .map((line) => fill(line, values))
    .filter(({ missing }) => !missing.length)
    .map(({ text }) => text);
}

/** Words the creator can still say before the video is longer than planned. */
export const wordsLeft = (seconds: number, spokenWords: number) =>
  Math.round((seconds / 60) * SPOKEN_WORDS_PER_MINUTE) - spokenWords;

export function ownFields(own: OwnScriptTemplate): ScriptField[] {
  return fieldsIn(`${own.script}\n${own.points ?? ''}`).map((field) => {
    const placeholder = ownValue(own.examples, field.key);
    return { ...field, ...ownValue(COMMON, field.key), ...(placeholder ? { placeholder } : {}) };
  });
}

export function buildOwn(own: OwnScriptTemplate, answers: Values): BuiltScript {
  const labels = labelsOf(ownFields(own));
  const script = fill(own.script, answers, labels);
  const points = own.points ? fill(own.points, answers, labels) : null;
  const topic = (answers['topic'] ?? '').trim();
  return {
    title: topic || own.name,
    script: script.text.trim(),
    points: points?.text.trim() ?? '',
    missing: [...new Set([...script.missing, ...(points?.missing ?? [])])],
  };
}

function eachMatch(text: string, words: string, swap: (found: string) => string): string {
  const wanted = words.trim();
  if (!wanted) return text;
  const pattern = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return text
    .split(/(\{\{[^{}]*\}\})/)
    .map((part, index) =>
      index % 2
        ? part
        : part.replace(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'giu'), swap),
    )
    .join('');
}

/** Swaps words for a field wherever they appear, in any case. */
export const makeField = (text: string, words: string, name: string): string =>
  eachMatch(text, words, () => `{{${name}}}`);

/** The words as the text has them, once for each place: “Heaps” and “heaps”. */
export function wordsIn(text: string, words: string): string[] {
  const found: string[] = [];
  eachMatch(text, words, (match) => {
    found.push(match);
    return match;
  });
  return found;
}

/** Undoes `makeField`: each place gets back the words that were there. */
export function putWordsBack(text: string, name: string, places: readonly string[]): string {
  let place = 0;
  return text.replaceAll(`{{${name}}}`, () => places[place++] ?? places.at(-1)!);
}
