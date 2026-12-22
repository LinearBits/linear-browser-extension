import { expect, test } from 'vitest';
import {
  looksLikeOutline,
  parsePoints,
  pointsToTranscript,
  sectionPoints,
  serializePoints,
} from './outline';

const OUTLINE = [
  '# Why hash maps win',
  '- One pass, no double loop',
  '  - Ask before you store',
  '  = 100,000 numbers, 5 billion checks',
  '  ~ I failed an interview on this',
  '  > SCREEN: open the visualizer',
  '- The order matters',
].join('\n');

const shape = (source: string) => parsePoints(source).map((node) => `${node.kind}: ${node.text}`);

test('an outline reads into ideas, points and detail, and writes back unchanged', () => {
  expect(shape(OUTLINE)).toEqual([
    'idea: Why hash maps win',
    'point: One pass, no double loop',
    'sub: Ask before you store',
    'fact: 100,000 numbers, 5 billion checks',
    'own: I failed an interview on this',
    'cue: SCREEN: open the visualizer',
    'point: The order matters',
  ]);
  expect(serializePoints(parsePoints(OUTLINE))).toBe(OUTLINE);
});

test.each([
  [
    'numbered ideas with bullets',
    '1. Setup\n   - Pick a map\n2. Loop\n   - Ask first',
    ['idea: Setup', 'point: Pick a map', 'idea: Loop', 'point: Ask first'],
  ],
  [
    'titles over bullets',
    'Setup\n• Pick a map\n  ◦ Not a list\nLoop\n• Ask first',
    ['idea: Setup', 'point: Pick a map', 'sub: Not a list', 'idea: Loop', 'point: Ask first'],
  ],
  [
    'nested bullets alone',
    '- Setup\n\t- Pick a map\n\t\t- Not a list',
    ['idea: Setup', 'point: Pick a map', 'sub: Not a list'],
  ],
  ['a flat list', '- Pick a map\n- Ask first', ['point: Pick a map', 'point: Ask first']],
  [
    'words for the prefixes',
    '- Fact: O(n) time\n- My take: I like it',
    ['fact: O(n) time', 'own: I like it'],
  ],
])('pasted text reads as points: %s', (_name, source, expected) => {
  expect(shape(source)).toEqual(expected);
});

test('an outline is told apart from a script', () => {
  expect(looksLikeOutline(OUTLINE)).toBe(true);
  expect(looksLikeOutline('Setup\n- Pick a map\n- Ask first')).toBe(true);
  expect(looksLikeOutline('Chapter 1: Intro\nToday we solve Two Sum.\nIt takes one pass.')).toBe(
    false,
  );
  expect(looksLikeOutline('- one line')).toBe(false);
});

test('each stop holds one point with its detail', () => {
  const [first, ...rest] = sectionPoints(parsePoints(OUTLINE));
  expect(rest).toEqual([]);
  expect(first?.idea?.text).toBe('Why hash maps win');
  expect(first?.groups.map((group) => [group.lead.text, group.detail.length])).toEqual([
    ['One pass, no double loop', 4],
    ['The order matters', 0],
  ]);
});

test('a cue before the first point goes with that point, and an idea alone is its own stop', () => {
  const sections = sectionPoints(
    parsePoints('# Open\n> ON CAMERA\n- Hook\n# Pause\n# Close\n= 3 steps\n- Bye'),
  );
  expect(
    sections.map(({ groups }) =>
      groups.map(({ lead, detail }) => [lead.text, ...detail.map(({ text }) => text)]),
    ),
  ).toEqual([[['Hook', 'ON CAMERA']], [['Pause']], [['Close', '3 steps'], ['Bye']]]);
});

test('points become a script the word-for-word view can read', () => {
  expect(pointsToTranscript(parsePoints('# Open\n> ON CAMERA\n- Hook\n  = 3 steps\n> wave'))).toBe(
    'Chapter 1: Open\n[ON CAMERA]\n- Hook\n- 3 steps\n[ACTION: wave]',
  );
});
