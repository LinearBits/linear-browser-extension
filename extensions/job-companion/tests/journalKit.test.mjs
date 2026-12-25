import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';

const DAY = 86_400_000;
const NOW = new Date(2030, 0, 15, 12).getTime();
const pay = (low, high) => ({
  display: `$${low / 1000}k–$${high / 1000}k`,
  min: low,
  max: high,
  currency: 'USD',
  unit: 'year',
});
const job = (over = {}) => ({
  url: 'https://jobs.test/role',
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme Inc',
  location: 'Remote',
  description: 'Build things with React.',
  insights: { skills: ['React', 'Rust'], salary: pay(100000, 120000) },
  ...over,
});
const entry = (over = {}) => ({
  key: 'https://jobs.test/a',
  title: 'Engineer',
  company: 'Acme',
  lastAt: NOW,
  ...over,
});

test('a job is logged once, and a second look the same hour is the same visit', () => {
  const visit = kit.visitFromJob(job(), { fit: 84.4, status: 'untracked', missing: ['Rust'] });
  const first = kit.recordVisit([], visit, NOW);
  assert.equal(first.isNew, true);
  assert.equal(first.entry.visits, 1);
  assert.equal(first.entry.fit, 84);
  assert.equal(first.entry.matched, true);
  assert.deepEqual(first.entry.missing, ['Rust']);
  assert.equal(first.entry.payMin, 100000);
  assert.equal(kit.seenText(first.entry), '');

  const again = kit.recordVisit(first.journal, visit, NOW + 10 * 60_000);
  assert.equal(again.isNew, false);
  assert.equal(again.entry.visits, 1);

  const later = kit.recordVisit(again.journal, visit, NOW + 2 * DAY);
  assert.equal(later.entry.visits, 2);
  assert.equal(later.entry.firstAt, NOW);
  assert.match(kit.seenText(later.entry), /^Seen 2 times since /);
  assert.equal(later.journal.length, 1);

  assert.equal(kit.visitFromJob(job({ title: '' })), null);
  assert.equal(kit.visitFromJob(job({ url: 'chrome://extensions', canonicalUrl: '' })), null);
});

test('pay by the hour and by the year are kept as one yearly range', () => {
  assert.deepEqual(kit.yearlyPay({ min: 50, max: 60, unit: 'hour', currency: 'usd' }), {
    min: 104000,
    max: 124800,
    currency: 'USD',
  });
  assert.deepEqual(kit.yearlyPay({ value: 90000 }), { min: 90000, max: 90000, currency: 'USD' });
  assert.equal(kit.yearlyPay({ min: 'soon' }), null);
});

test('a changed pay or text is noticed; a first reading without text is not an edit', () => {
  const first = kit.recordVisit([], kit.visitFromJob(job()), NOW);
  const raised = kit.recordVisit(
    first.journal,
    kit.visitFromJob(job({ insights: { skills: [], salary: pay(110000, 130000) } })),
    NOW + DAY,
  );
  assert.deepEqual(raised.changed, ['pay']);
  assert.equal(kit.changeText(raised.entry, NOW + DAY), 'Pay changed: $100k–$120k → $110k–$130k');
  assert.equal(kit.changeText(raised.entry, NOW + 16 * DAY), '');

  const edited = kit.recordVisit(
    first.journal,
    kit.visitFromJob(job({ description: 'Build things with Vue.' })),
    NOW + DAY,
  );
  assert.deepEqual(edited.changed, ['text']);
  assert.equal(kit.changeText(edited.entry, NOW + DAY), 'Posting edited since your last visit');

  const bare = kit.recordVisit([], kit.visitFromJob(job({ description: '' })), NOW);
  const filled = kit.recordVisit(bare.journal, kit.visitFromJob(job()), NOW + DAY);
  assert.deepEqual(filled.changed, []);
  assert.equal(kit.changeText(filled.entry, NOW + DAY), '');
});

test('the stage and the match survive a reading that does not know them', () => {
  const applied = kit.recordVisit(
    [],
    kit.visitFromJob(job(), { status: 'applied', fit: 70, missing: [] }),
    NOW,
  );
  assert.equal(applied.entry.status, 'applied');

  const unknown = kit.recordVisit(applied.journal, kit.visitFromJob(job()), NOW + DAY);
  assert.equal(unknown.entry.status, 'applied');
  assert.equal(unknown.entry.fit, 70);
  assert.equal(unknown.entry.matched, true);

  const odd = kit.recordVisit(
    unknown.journal,
    kit.visitFromJob(job(), { status: 'archived' }),
    NOW + 2 * DAY,
  );
  assert.equal(odd.entry.status, 'applied');

  const withdrawn = kit.recordVisit(
    odd.journal,
    kit.visitFromJob(job(), { status: 'untracked' }),
    NOW + 3 * DAY,
  );
  assert.equal(withdrawn.entry.status, 'untracked');
});

test('old pages are forgotten after a year, but a job kept for later stays', () => {
  const journal = kit.normalizeJournal(
    [
      entry({ key: 'https://jobs.test/old', lastAt: NOW - 400 * DAY }),
      entry({ key: 'https://jobs.test/kept', lastAt: NOW - 400 * DAY, later: true }),
      entry({ key: 'https://jobs.test/new', lastAt: NOW - DAY }),
      entry({ key: 'https://jobs.test/new', lastAt: NOW - 2 * DAY, title: 'Duplicate' }),
      entry({ key: 'ftp://jobs.test/x' }),
      entry({ key: 'https://jobs.test/untitled', title: '' }),
    ],
    NOW,
  );
  assert.deepEqual(
    journal.map(({ key }) => key),
    ['https://jobs.test/new', 'https://jobs.test/kept'],
  );
  assert.equal(journal[0].title, 'Engineer');

  const many = Array.from({ length: kit.MAX_JOURNAL_ENTRIES + 30 }, (_, index) =>
    entry({ key: `https://jobs.test/${index}`, lastAt: NOW - index * 1000 }),
  );
  assert.equal(kit.normalizeJournal(many, NOW).length, kit.MAX_JOURNAL_ENTRIES);

  assert.equal(
    kit.patchEntry(journal, 'https://jobs.test/new', { later: true }, NOW)[0].later,
    true,
  );
  assert.deepEqual(
    kit.removeEntry(journal, 'https://jobs.test/new', NOW).map(({ key }) => key),
    ['https://jobs.test/kept'],
  );
});

test('history is searched by word and filtered by what happened to the job', () => {
  const journal = [
    entry({ key: 'https://a.test/1', title: 'Designer', company: 'Acme', location: 'Berlin' }),
    entry({ key: 'https://a.test/2', title: 'Engineer', company: 'Beta', status: 'applied' }),
    entry({
      key: 'https://a.test/3',
      title: 'Engineer',
      company: 'Acme',
      status: 'saved',
      later: true,
    }),
    entry({ key: 'https://a.test/4', title: 'Analyst', company: 'Gamma', status: 'rejected' }),
  ];
  const keys = (options) =>
    kit.searchJournal(journal, options, NOW).map(({ key }) => key.slice(-1));
  assert.deepEqual(keys({ query: 'ACME engineer' }), ['3']);
  assert.deepEqual(keys({ query: 'berlin' }), ['1']);
  assert.deepEqual(keys({ filter: 'later' }), ['3']);
  assert.deepEqual(keys({ filter: 'unsaved' }), ['1']);
  assert.deepEqual(keys({ filter: 'applied' }).sort(), ['2', '4']);
  assert.deepEqual(kit.journalCounts(journal, NOW), { all: 4, later: 1, unsaved: 1, applied: 2 });

  const groups = kit.groupByDay(
    [entry({ lastAt: NOW }), entry({ lastAt: NOW - 1000 }), entry({ lastAt: NOW - DAY })],
    NOW,
  );
  assert.deepEqual(
    groups.map(({ label, entries }) => [label, entries.length]),
    [
      ['Today', 2],
      ['Yesterday', 1],
    ],
  );
});

test('another job at the same employer is remembered, most of all one already applied to', () => {
  const journal = [
    entry({ key: 'https://a.test/1', company: 'Acme, Inc.' }),
    entry({ key: 'https://a.test/2', company: 'ACME', status: 'applied' }),
    entry({ key: 'https://a.test/3', company: 'Other' }),
  ];
  const memory = kit.companyMemory(journal, 'Acme', 'https://a.test/1', NOW);
  assert.equal(memory.seen, 1);
  assert.equal(memory.applied, 1);
  assert.equal(memory.text, 'You applied to another job at Acme');

  const seenOnly = kit.companyMemory(journal, 'Acme Inc', 'https://a.test/2', NOW);
  assert.equal(seenOnly.text, '1 other job seen at Acme Inc');
  assert.equal(kit.companyMemory(journal, '', '', NOW).text, '');
  assert.equal(kit.companyMemory(journal, 'Nobody', '', NOW).text, '');
});

test('insights count the funnel, twelve weeks of days, skill gaps and pay', () => {
  const journal = [
    entry({
      key: 'https://li.test/1',
      host: 'li.test',
      fit: 80,
      matched: true,
      missing: ['Rust', 'Go'],
      payMin: 100000,
      payMax: 120000,
      payCurrency: 'USD',
      pay: '$100k–$120k',
    }),
    entry({
      key: 'https://li.test/2',
      host: 'li.test',
      status: 'applied',
      fit: 60,
      matched: true,
      missing: ['rust'],
      payMin: 140000,
      payMax: 160000,
      payCurrency: 'USD',
      pay: '$140k–$160k',
      lastAt: NOW - DAY,
    }),
    entry({
      key: 'https://gh.test/3',
      host: 'gh.test',
      status: 'offer',
      matched: true,
      missing: [],
      lastAt: NOW - 10 * DAY,
    }),
    entry({
      key: 'https://gh.test/4',
      host: 'gh.test',
      status: 'saved',
      missing: ['Ignored'],
      payMin: 90000,
      payMax: 90000,
      payCurrency: 'EUR',
      lastAt: NOW - 100 * DAY,
      later: true,
    }),
  ];
  const stats = kit.journalStats(journal, NOW);
  assert.equal(stats.total, 4);
  assert.equal(stats.week, 2);
  assert.equal(stats.later, 1);
  assert.equal(stats.averageFit, 70);
  assert.deepEqual(
    stats.funnel.map(({ id, count }) => [id, count]),
    [
      ['seen', 4],
      ['saved', 3],
      ['applied', 2],
      ['interviewing', 1],
      ['offer', 1],
    ],
  );
  assert.equal(stats.heat.length, 84);
  assert.equal(stats.heat.at(-1).count, 1);
  assert.equal(stats.heat.at(-2).count, 1);
  assert.equal(
    stats.heat.reduce((sum, { count }) => sum + count, 0),
    3,
  );
  assert.deepEqual(stats.sites[0], { host: 'li.test', count: 2, applied: 1 });

  const gaps = kit.skillGaps(journal, 8, NOW);
  assert.equal(gaps.of, 3);
  assert.deepEqual(gaps.gaps, [
    { skill: 'Rust', missing: 2 },
    { skill: 'Go', missing: 1 },
  ]);

  const paid = kit.payStats(journal, NOW);
  assert.equal(paid.currency, 'USD');
  assert.equal(paid.count, 2);
  assert.equal(paid.of, 4);
  assert.equal(paid.low, 100000);
  assert.equal(paid.high, 160000);
  assert.equal(paid.median, 130000);
  assert.equal(paid.top.key, 'https://li.test/2');
  assert.equal(kit.payStats([entry()], NOW), null);
  assert.equal(kit.journalStats([], NOW).busiestDay, '');
});

test('the spreadsheet export quotes commas and cannot start a formula', () => {
  const csv = kit.journalCsv(
    [
      entry({
        title: '=HYPERLINK("https://evil.test")',
        company: 'Acme, Inc',
        fit: 72,
        status: 'applied',
        later: true,
      }),
    ],
    NOW,
  );
  const [head, row] = csv.trim().split('\n');
  assert.equal(head.split(',')[3], 'Title');
  assert.match(row, /"'=HYPERLINK\(""https:\/\/evil\.test""\)"/);
  assert.match(row, /"Acme, Inc"/);
  assert.match(row, /,72%,applied,yes,/);
  assert.ok(row.endsWith('https://jobs.test/a'));
});
