import { expect, test } from 'vitest';
import { contentWords, isHeard } from './heard';
import { pointsFromScript } from './pointsFromScript';

const shape = (transcript: string) =>
  pointsFromScript(transcript).map((node) => `${node.kind}: ${node.text}`);

test('a script becomes short points with its numbers lifted out as facts', () => {
  expect(
    shape(
      [
        'Chapter 1: The trick',
        '[ON CAMERA]',
        "So today we're going to solve Two Sum in one pass, and the whole thing comes down to a single question you ask before you store anything. Most people write the double loop first. That's O(n^2), and on 100,000 numbers it's about 5 billion comparisons.",
      ].join('\n'),
    ),
  ).toEqual([
    'idea: The trick',
    'cue: ON CAMERA',
    'point: Solve Two Sum in one pass',
    'sub: The whole thing comes down to a single question you ask before you store anything',
    'sub: Most people write the double loop first',
    'fact: O(n^2)',
    "fact: On 100,000 numbers it's about 5 billion comparisons",
  ]);
});

test('a warning in the second half of a sentence is kept', () => {
  const points = shape(
    'This greedy approach works on every example so far, but it breaks with negative numbers.',
  );
  expect(points.join('\n')).toMatch(/breaks with negative numbers/);
});

test('a condition stays with what depends on it', () => {
  expect(
    shape("If the map has it, you're done and you can return both of the indexes right away.")[0],
  ).toMatch(/If the map has it, you're done/);
});

test('an empty script gives no points', () => {
  expect(shape('  \n ')).toEqual([]);
});

test('a point counts as said in the creator’s own words', () => {
  const heard = (text: string) => new Set(contentWords(text));
  const point = 'Ask the map for its complement before you store it';
  expect(isHeard(point, heard('before storing anything we ask our map about the complement'))).toBe(
    true,
  );
  expect(isHeard(point, heard('so the map is a nice data structure'))).toBe(false);
  expect(isHeard('Order matters', heard('the order is fixed'))).toBe(false);
  expect(isHeard('It is', heard('it is'))).toBe(false);
});

test('an accent in the script does not stop a point from being heard', () => {
  expect(isHeard('Open the résumé café list', new Set(contentWords('open the resume cafe list')))).toBe(
    true,
  );
});
