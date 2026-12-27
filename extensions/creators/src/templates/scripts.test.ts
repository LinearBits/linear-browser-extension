import { expect, test } from 'vitest';
import { looksLikeOutline, readPoints, serializePoints } from '../points/outline';
import {
  calculateTranscriptTelemetry,
  parseTranscriptLines,
} from '../teleprompter/promptTranscript';
import {
  answersFor,
  buildOwn,
  buildScript,
  hookLines,
  lengthLabel,
  lengthsFor,
  makeField,
  ownFields,
  templateFields,
  wordsLeft,
} from './build';
import { fieldsIn, fill, gapsIn } from './fill';
import { SCRIPT_GROUPS, SCRIPT_TEMPLATES } from './library';
import { dropOwn, noteUse, putOwn, readShelf, star } from './shelf';

const template = (id: string) => SCRIPT_TEMPLATES.find((item) => item.id === id)!;
/** Every field answered with its own example. */
const examples = (id: string, seconds?: number) =>
  Object.fromEntries(
    templateFields(template(id), seconds).map(({ key, placeholder = '', defaultValue }) => [
      key,
      defaultValue ?? placeholder,
    ]),
  );

test('fields, defaults and conditions read as the shared template language does', () => {
  const say = (source: string, values = {}) => fill(source, values).text;
  expect(say('Hi {{name}}', { name: 'Sam' })).toBe('Hi Sam');
  expect(fill('Hi {{ guestName }}', {})).toEqual({
    text: 'Hi [[Guest name]]',
    missing: ['Guest name'],
  });
  expect(say('Hi {{name | default: "there"}}')).toBe('Hi there');
  expect(say('{{topic | capitalize}}', { topic: 'heaps' })).toBe('Heaps');
  expect(say('{{#if a}}A {{a}}{{else}}none{{/if}}', { a: '1' })).toBe('A 1');
  expect(say('{{#if a}}A {{a}}{{else}}none{{/if}}')).toBe('none');
  expect(say('{{#unless a}}none{{/unless}}')).toBe('none');
  expect(say('{{#if tone is "formal"}}Dear{{else}}Hi{{/if}}', { tone: 'formal' })).toBe('Dear');
  // Names every object answers to are still plain field names.
  expect(say('{{constructor}} {{toString | valueOf}}')).toBe('[[Constructor]] [[To string]]');
  // Words typed into a field are never read as template code.
  expect(say('{{a}}', { a: '{{b}} $& $1' })).toBe('{{b}} $& $1');
});

test('fields are listed once, and only the ones a script cannot go without are required', () => {
  expect(fieldsIn('{{a}} {{#if b}}{{b}}{{/if}} {{c | default: "x"}} {{a}} {{Guest name}}')).toEqual(
    [
      { key: 'a', label: 'A', optional: false },
      { key: 'b', label: 'B', optional: true },
      { key: 'c', label: 'C', optional: true },
      { key: 'guest_name', label: 'Guest name', optional: false },
    ],
  );
});

test('there are at least 14 structures, in groups, each with a script and points', () => {
  expect(SCRIPT_TEMPLATES.length).toBeGreaterThanOrEqual(14);
  expect(new Set(SCRIPT_TEMPLATES.map(({ id }) => id)).size).toBe(SCRIPT_TEMPLATES.length);
  for (const { id } of SCRIPT_GROUPS) {
    expect(SCRIPT_TEMPLATES.some(({ group }) => group === id)).toBe(true);
  }
});

test.each(SCRIPT_TEMPLATES.map(({ id }) => id))('%s reads well filled in, in both views', (id) => {
  const item = template(id);
  for (const seconds of lengthsFor(item)) {
    const made = buildScript(item, examples(id, seconds), { seconds });
    expect(made.missing).toEqual([]);
    expect(gapsIn(made.script + made.points)).toEqual([]);
    expect(`${made.script}${made.points}`).not.toMatch(
      /—|\{\{|\}\}|[^.]\.\.(?!\.)|\?\.|undefined| {2,}(?![-=~>])\S/,
    );
    const lines = parseTranscriptLines(made.script);
    expect(lines.filter(({ kind }) => kind === 'chapter').length).toBe(
      item.parts.filter(({ from = 0 }) => seconds >= from).length,
    );
    // Advice to the creator is a cue, so it is never read out.
    expect(lines.filter(({ kind }) => kind.startsWith('cue-')).length).toBeGreaterThan(0);
    expect(serializePoints(readPoints(made.points))).toBe(made.points);
    expect(looksLikeOutline(made.points)).toBe(true);
  }
  const lines = hookLines(item, examples(id), item.length);
  expect(lines.length).toBeGreaterThanOrEqual(2);
  expect(lines.join('\n')).not.toMatch(/\[\[|\{\{/);
  // What is written fits the usual length, so there is room to speak freely.
  const { spokenWords } = calculateTranscriptTelemetry(buildScript(item, examples(id)).script);
  expect(wordsLeft(item.length, spokenWords)).toBeGreaterThanOrEqual(0);
});

test('nothing is made up: only the ending has a default, and gaps stay marked', () => {
  for (const item of SCRIPT_TEMPLATES) {
    const fields = templateFields(item);
    expect(fields.filter(({ defaultValue }) => defaultValue).map(({ key }) => key)).toEqual([
      'cta',
    ]);
    for (const field of fields) {
      expect(field.placeholder, `${item.id} ${field.key}`).toBeTruthy();
      expect(field.placeholder).not.toBe(field.label);
    }
    const made = buildScript(item, answersFor(fields, {}));
    expect(made.missing).toContain('Opening line');
    expect(made.script).toContain('[[Opening line]]');
    expect(made.title).toBe(item.title);
  }
});

test('no code for a moving date reaches a field, a ready answer or the script', () => {
  for (const item of SCRIPT_TEMPLATES) {
    for (const seconds of lengthsFor(item)) {
      const fields = templateFields(item, seconds);
      const values = answersFor(fields, {});
      const built = buildScript(item, examples(item.id, seconds), { seconds });
      const lines = hookLines(item, examples(item.id, seconds), seconds);
      expect(JSON.stringify([fields, values, built, lines]), item.id).not.toMatch(/@/);
    }
  }
});

test('a longer video gets more parts, and the times follow the length', () => {
  const short = buildScript(template('tutorial'), examples('tutorial'), { seconds: 90 });
  const long = buildScript(template('tutorial'), examples('tutorial'), { seconds: 900 });
  expect(short.script).not.toContain('If it does not work');
  expect(long.script).toContain('If it does not work');
  expect(short.points).toContain('  > About 20 seconds');
  expect(long.script).toContain('[TIME: about 3.5 minutes]');
  const plain = buildScript(template('tutorial'), examples('tutorial'), { showTimes: false });
  expect(plain.script + plain.points).not.toMatch(/TIME|About \d/);
  expect([45, 60, 90, 180].map(lengthLabel)).toEqual([
    '45 seconds',
    'one minute',
    '90 seconds',
    '3 minutes',
  ]);
});

test('opening lines are offered once they can be said in full', () => {
  const tutorial = template('tutorial');
  expect(hookLines(tutorial, {}, 480)).toEqual([]);
  expect(hookLines(tutorial, { topic: 'heaps' }, 480)[0]).toBe(
    'If heaps never made sense to you, give me 8 minutes.',
  );
  expect(hookLines(template('bug-fix'), { topic: 'the cart emptied itself' }, 360)[0]).toMatch(
    /^The cart emptied itself\. The cause/,
  );
});

test('a saved script asks for its own fields, with the old words as the example', () => {
  const script = 'Chapter 1: Heaps\nHeaps are simple. A heap is a tree. Use heaps for queues.';
  const marked = makeField(script, 'heaps', 'topic');
  expect(marked).toBe(
    'Chapter 1: {{topic}}\n{{topic}} are simple. A heap is a tree. Use {{topic}} for queues.',
  );
  expect(makeField(marked, 'topic', 'other')).toBe(marked);
  const own = {
    id: 'own-1',
    name: 'Structures',
    script: marked,
    points: '# {{topic}}\n- Simple',
    examples: { topic: 'heaps' },
    updatedAt: '',
  };
  expect(ownFields(own)).toMatchObject([{ key: 'topic', label: 'Topic', placeholder: 'heaps' }]);
  expect(buildOwn(own, {}).missing).toEqual(['Topic']);
  const made = buildOwn(own, { topic: 'tries' });
  expect(made).toMatchObject({ title: 'tries', points: '# tries\n- Simple', missing: [] });
  expect(made.script).toContain('Use tries for queues.');
});

test('the shelf keeps good templates, drops broken ones, and remembers answers', () => {
  const own = { id: 'a', name: 'A', script: 'Hi', updatedAt: '' };
  let shelf = readShelf({
    own: [own, own, { id: 'b' }, null],
    starred: ['a', 'a', 3],
    recent: 'x',
  });
  expect(shelf).toEqual({ own: [own], starred: ['a'], recent: [], remembered: {} });
  shelf = star(noteUse(shelf, 'demo', { audience: 'nurses' }), 'demo', true);
  expect(shelf).toMatchObject({
    starred: ['demo', 'a'],
    recent: ['demo'],
    remembered: { audience: 'nurses' },
  });
  const without = dropOwn(shelf, 'a');
  expect(without.own).toEqual([]);
  expect(putOwn(without, own, 0).own).toEqual([own]);
  expect(readShelf(undefined).own).toEqual([]);
});
