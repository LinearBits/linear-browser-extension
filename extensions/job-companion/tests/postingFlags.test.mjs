import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';

const ids = (description, job = {}) =>
  Object.entries(kit.postingFlags({ description, ...job })).flatMap(([tone, list]) =>
    list.map(({ id }) => `${tone}:${id}`),
  );

test('a phrase the posting denies is not flagged', () => {
  for (const description of [
    'No nights or weekends.',
    'We do not expect long hours.',
    'This is not a fast-paced environment.',
    'Overtime is required: no.',
    'There is no on-call rota for this team.',
    'You won’t need to wear many hats here.',
    'We never ask anyone to work hard, play hard.',
  ])
    assert.deepEqual(ids(description), [], description);
});

test('a denial in another sentence, or after a comma, does not hide a flag', () => {
  assert.deepEqual(ids('No degree needed. You will work nights and weekends.'), ['check:hours']);
  assert.deepEqual(ids('Not a desk job, expect long hours on site.'), ['check:hours']);
  assert.deepEqual(ids('No experience? No problem — we offer mentorship from day one.'), ['good:mentor']);
  assert.deepEqual(ids('If you cannot work nights and weekends, this role is not for you.'), [
    'check:hours',
  ]);
});

test('the second place a phrase appears counts when the first is denied', () => {
  const flags = kit.postingFlags({
    description: 'We do not offer relocation assistance outside the EU.\nRelocation assistance is offered within the EU.',
  });
  assert.deepEqual(
    flags.good.map(({ id, quote }) => [id, quote]),
    [['relocation', 'Relocation assistance is offered within the EU.']],
  );
});

test('wording that names what the posting lacks is still flagged', () => {
  assert.deepEqual(ids('This is a commission-only role with no base salary.'), ['check:unpaid']);
  assert.deepEqual(ids('We are like a family here.'), ['check:family']);
  assert.deepEqual(ids('You must be flexible with your hours.'), ['check:flexible-you']);
  assert.deepEqual(ids('We pay into your pension from day one.'), ['good:retirement']);
  assert.deepEqual(ids('You get equity in the company.'), ['good:equity']);
});

test('your own deal-breaker words are shown even in a sentence that says no', () => {
  const flags = kit.postingFlags(
    { description: 'No security clearance is needed for this role.' },
    { words: ['clearance'] },
  );
  assert.deepEqual(flags.yours, [
    { id: 'word:clearance', label: 'clearance', quote: 'No security clearance is needed for this role.' },
  ]);
});

test('years asked for come from what the posting wants, not from the employer’s age', () => {
  const brief = (description) => kit.postingBrief({ description }).years?.min ?? null;
  assert.equal(brief('We have over 30 years of experience in the industry.\nYou have 3 years of experience in sales.'), 3);
  assert.equal(brief('Founded in 1990, we bring decades of experience.'), null);
  assert.equal(
    brief('About us\nA team with 12 years of experience building tools.\nRequirements\n4+ years of experience with Go.'),
    4,
  );
  assert.equal(kit.postingBrief({ description: 'A master’s degree in nursing is preferred.' }).education, 'Master’s degree');
  assert.equal(kit.postingBrief({ description: 'You will support our Scrum Masters.' }).education, '');
});
