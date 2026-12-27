import test from 'node:test';
import assert from 'node:assert/strict';
import '../companion-kit-sites.js';
import '../companion-kit-history.js';
import '../companion-kit-brief.js';
import '../companion-kit-people.js';
import '../companion-kit-prep.js';
import '../companion-kit-zones.js';
import '../companion-kit-tools.js';
import '../companion-kit.js';

const kit = globalThis.LinearJobKit;
const DAY = 86_400_000;
const MINUTE = 60_000;
const at = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const iso = (...parts) => new Date(at(...parts)).toISOString();

// Node re-reads TZ when it is assigned, so one test can run as a browser in another time zone.
function inZone(zone, task) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return task();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

const nurse = {
  canonicalUrl: 'https://www.acme.com/careers/123/?utm_source=mail#apply',
  title: '  Staff   Nurse ',
  company: 'Acme Health',
  location: 'Leeds, UK',
  salary: '£40,000 a year',
  datePosted: '2031-06-01',
};
const ward = { url: 'https://acme.com/jobs/1', title: 'Staff Nurse', company: 'Acme Health' };
const board = { ...ward, url: 'https://boards.greenhouse.io/acme/jobs/9' };
const seen = (url, firstAt, extra = {}) => ({
  url,
  title: 'Staff Nurse',
  company: 'Acme Health',
  role: 'acme health|staff nurse',
  firstAt,
  lastAt: firstAt,
  count: 1,
  ...extra,
});
const flagged = (job, options) =>
  Object.entries(kit.postingFlags(job, options)).flatMap(([tone, list]) =>
    list.map(({ id }) => `${tone}:${id}`),
  );

test('the toolkit helpers are published on the frozen kit', () => {
  assert.equal(Object.isFrozen(kit), true);
  for (const name of [
    'recordVisit',
    'postingRecord',
    'searchHistory',
    'historyCsv',
    'addLater',
    'makeCopy',
    'checklistFor',
    'postingBrief',
    'postingFlags',
    'companyLinks',
    'emailGuesses',
    'interviewQuestions',
    'calendarFile',
    'searchStats',
    'payTable',
    'fillSnippet',
    'boardVerdict',
    'readBackup',
  ]) {
    assert.equal(typeof kit[name], 'function', name);
  }
});

test('recordVisit notes a first visit with the facts the posting gives', () => {
  const now = at(2031, 6, 10, 9);
  const { history, visit, isNew } = kit.recordVisit([], nurse, now);
  assert.equal(isNew, true);
  assert.deepEqual(visit, {
    url: 'https://acme.com/careers/123',
    title: 'Staff Nurse',
    company: 'Acme Health',
    location: 'Leeds, UK',
    host: 'acme.com',
    pay: '£40,000 a year',
    mark: '',
    changes: [],
    status: '',
    missing: [],
    yearlyPay: 0,
    currency: '',
    posted: '2031-06-01',
    role: 'acme health|staff nurse',
    firstAt: now,
    lastAt: now,
    count: 1,
  });
  assert.deepEqual(history, [visit]);
  const paid = { url: 'https://beta.org/jobs/2', title: 'Chef', salary: 'DOE' };
  paid.insights = { salary: { display: '$25 an hour' } };
  assert.equal(kit.recordVisit([], paid, now).visit.pay, '$25 an hour');
});

test('history detects posting changes without retaining the description', () => {
  const now = at(2031, 6, 10);
  const first = kit.recordVisit([], { ...nurse, description: 'First version' }, now);
  const changed = kit.recordVisit(first.history, { ...nurse, description: 'Second version' }, now + 1000);
  assert.deepEqual(changed.visit.changes, ['Posting']);
  assert.equal(JSON.stringify(changed.history).includes('Second version'), false);
  assert.equal(kit.historyInsights(changed.history, now + 1000).weeks[11], 1);
});

test('time zone overlap accounts for daylight saving', () => {
  const options = { mine: 'America/Chicago', theirs: 'Europe/London' };
  assert.equal(kit.zoneOverlap(options, Date.UTC(2031, 2, 19)).shared, 3);
  assert.equal(kit.zoneOverlap(options, Date.UTC(2031, 6, 19)).shared, 2);
});

test('opening a posting again within 30 minutes is the same visit; later it counts', () => {
  const now = at(2031, 6, 10, 9);
  const first = kit.recordVisit([], nurse, now);
  const sameLink = { ...nurse, canonicalUrl: 'https://acme.com/careers/123?utm_medium=x' };
  const soon = kit.recordVisit(first.history, sameLink, now + 30 * MINUTE);
  assert.equal(soon.isNew, false);
  assert.equal(soon.history.length, 1);
  assert.deepEqual(
    [soon.visit.count, soon.visit.firstAt, soon.visit.lastAt],
    [1, now, now + 30 * MINUTE],
  );
  const later = kit.recordVisit(soon.history, nurse, now + 60 * MINUTE + 1);
  assert.deepEqual([later.visit.count, later.visit.firstAt], [2, now]);
  assert.equal(later.history.length, 1);
  assert.equal(later.isNew, false);
});

test('a repeat visit moves the posting to the top and keeps facts the page no longer shows', () => {
  const now = at(2031, 6, 10, 9);
  let { history } = kit.recordVisit([], nurse, now);
  ({ history } = kit.recordVisit(
    history,
    { url: 'https://beta.org/jobs/2', title: 'Chef' },
    now + DAY,
  ));
  assert.deepEqual(
    history.map(({ url }) => url),
    ['https://beta.org/jobs/2', 'https://acme.com/careers/123'],
  );
  const bare = { url: 'https://acme.com/careers/123', title: 'Staff Nurse (closed)' };
  const { history: after, visit } = kit.recordVisit(history, bare, now + 2 * DAY);
  assert.equal(after[0].url, 'https://acme.com/careers/123');
  assert.equal(after.length, 2);
  assert.deepEqual(
    [visit.title, visit.company, visit.location, visit.pay, visit.posted, visit.role, visit.count],
    [
      'Staff Nurse (closed)',
      'Acme Health',
      'Leeds, UK',
      '£40,000 a year',
      '2031-06-01',
      'acme health|staff nurse',
      2,
    ],
  );
});

test('a page with no title or no web address is not recorded', () => {
  const { history } = kit.recordVisit([], nurse, at(2031, 6, 10));
  const pages = [
    { url: 'https://acme.com/jobs/2' },
    { title: 'Nurse' },
    { title: 'Nurse', url: 'chrome://newtab' },
    null,
  ];
  for (const page of pages) {
    assert.deepEqual(kit.recordVisit(history, page, at(2031, 6, 11)), {
      history,
      visit: null,
      isNew: false,
    });
  }
});

test('history keeps the 600 postings opened most recently', () => {
  const start = at(2031, 1, 1);
  const stored = Array.from({ length: kit.MAX_HISTORY }, (_, index) => ({
    url: `https://acme.com/jobs/${index}`,
    title: `Job ${index}`,
    firstAt: start + index * MINUTE,
    lastAt: start + index * MINUTE,
  }));
  const opened = { url: 'https://acme.com/jobs/new', title: 'New' };
  const { history } = kit.recordVisit(stored, opened, at(2031, 6, 10));
  assert.equal(kit.MAX_HISTORY, 600);
  assert.equal(history.length, 600);
  assert.equal(history[0].url, 'https://acme.com/jobs/new');
  assert.equal(history.at(-1).url, 'https://acme.com/jobs/1');
  assert.equal(
    history.some(({ url }) => url === 'https://acme.com/jobs/0'),
    false,
  );
});

test('normalizeHistory drops broken entries and keeps one line per posting, newest first', () => {
  const history = kit.normalizeHistory([
    seen('https://acme.com/jobs/1', at(2031, 6, 1)),
    seen('https://www.acme.com/jobs/1?utm_source=x', at(2031, 6, 2)),
    seen('https://beta.org/jobs/2', at(2031, 6, 5), { posted: 'last week', count: 0, lastAt: 5 }),
    seen('ftp://acme.com/jobs/3', at(2031, 6, 6)),
    { url: 'https://acme.com/jobs/4', title: 'No date' },
    'https://acme.com/jobs/5',
    null,
  ]);
  assert.deepEqual(
    history.map(({ url }) => url),
    ['https://beta.org/jobs/2', 'https://acme.com/jobs/1'],
  );
  assert.deepEqual(
    [history[0].posted, history[0].count, history[0].lastAt, history[0].host],
    ['', 1, at(2031, 6, 5), 'beta.org'],
  );
  assert.deepEqual(kit.normalizeHistory('nope'), []);
});

test('roleKey names the same role at the same employer whatever the punctuation', () => {
  assert.equal(
    kit.roleKey({ company: 'Café  Zürich, Inc.', title: 'Sr. Barista (m/f/d)' }),
    'cafe zurich inc|sr barista m f d',
  );
  assert.equal(kit.roleKey({ title: 'Barista' }), '');
  assert.equal(kit.roleKey({ company: 'Acme' }), '');
});

test('postingRecord reads new, aging and old from the day the posting was first opened', () => {
  const now = at(2031, 6, 30, 9);
  const record = (firstAt, extra) =>
    kit.postingRecord(kit.normalizeHistory([seen(ward.url, firstAt, extra)]), ward, now);
  assert.deepEqual(kit.postingRecord([], ward, now), {
    visit: null,
    earlier: null,
    seenDays: 0,
    postedDays: null,
    openDays: 0,
    reposted: false,
    level: 'new',
    label: 'New today',
    lines: [],
  });
  const today = record(at(2031, 6, 30, 1));
  assert.deepEqual([today.level, today.label, today.lines], ['new', 'New today', []]);
  const yesterday = record(at(2031, 6, 29, 23));
  assert.deepEqual(
    [yesterday.level, yesterday.label, yesterday.lines],
    ['new', 'Open 1 day', ['You first opened it yesterday']],
  );
  const twenty = record(at(2031, 6, 10));
  assert.deepEqual([twenty.level, twenty.label, twenty.seenDays], ['new', 'Open 20 days', 20]);
  const aging = record(at(2031, 6, 9));
  assert.deepEqual(
    [aging.level, aging.label, aging.lines],
    ['aging', 'Open 21 days', ['You first opened it 3 weeks ago']],
  );
  assert.equal(record(at(2031, 5, 17)).level, 'aging');
  const old = record(at(2031, 5, 16), { count: 4 });
  assert.deepEqual(
    [old.level, old.label, old.openDays, old.reposted],
    ['old', 'Open 45 days', 45, false],
  );
  assert.deepEqual(old.lines, ['You first opened it 6 weeks ago', 'Opened 4 times']);
  assert.equal(old.visit.count, 4);
});

test('postingRecord calls it posted again when the role was seen under another link before', () => {
  const now = at(2031, 6, 30, 9);
  const history = (gapStart) =>
    kit.normalizeHistory([seen(ward.url, gapStart), seen(board.url, at(2031, 6, 24))]);
  const record = kit.postingRecord(history(at(2031, 6, 10)), board, now);
  assert.equal(record.reposted, true);
  assert.equal(record.label, 'Posted again');
  assert.equal(record.level, 'new');
  assert.equal(record.earlier.url, ward.url);
  assert.equal(record.visit.url, board.url);
  assert.equal(record.seenDays, 20);
  assert.deepEqual(record.lines, [
    'You first opened it 3 weeks ago',
    'Seen before on acme.com, 3 weeks ago',
  ]);
  const close = kit.postingRecord(history(at(2031, 6, 11)), board, now);
  assert.deepEqual([close.reposted, close.label], [false, 'Open 19 days']);
  assert.equal(close.earlier.url, ward.url);
  const firstLook = kit.postingRecord(history(at(2031, 6, 10)).slice(1), board, now);
  assert.deepEqual(
    [firstLook.visit, firstLook.reposted, firstLook.label],
    [null, true, 'Posted again'],
  );
  assert.deepEqual(firstLook.lines, ['Seen before on acme.com, 3 weeks ago']);
  const otherRole = kit.postingRecord(history(at(2031, 6, 10)), { ...board, title: 'Porter' }, now);
  assert.deepEqual([otherRole.earlier, otherRole.reposted], [null, false]);
});

test('postingRecord calls it posted again when the posting date is after the first visit', () => {
  const now = at(2031, 6, 30, 9);
  const history = kit.normalizeHistory([seen(ward.url, at(2031, 6, 1))]);
  const redated = kit.postingRecord(history, { ...ward, datePosted: '2031-06-20' }, now);
  assert.deepEqual([redated.reposted, redated.label], [true, 'Posted again']);
  const older = kit.postingRecord(history, { ...ward, datePosted: '2031-05-20' }, now);
  assert.deepEqual([older.reposted, older.level, older.seenDays], [false, 'aging', 29]);
  const remembered = kit.normalizeHistory([
    seen(ward.url, at(2031, 6, 1), { posted: '2031-06-20' }),
  ]);
  assert.equal(kit.postingRecord(remembered, ward, now).reposted, true);
});

test('postingRecord counts days from the posting date and the posting age (read in UTC)', () => {
  inZone('UTC', () => {
    const now = at(2031, 6, 30, 9);
    const today = kit.postingRecord([], { ...ward, datePosted: '2031-06-30' }, now);
    assert.deepEqual(
      [today.postedDays, today.label, today.lines],
      [0, 'New today', ['Posted today']],
    );
    const weeks = kit.postingRecord([], { ...ward, datePosted: '2031-05-21T08:00:00Z' }, now);
    assert.deepEqual(
      [weeks.postedDays, weeks.openDays, weeks.level, weeks.label, weeks.lines],
      [40, 40, 'aging', 'Open 40 days', ['Posted 6 weeks ago']],
    );
    const aged = { ...ward, insights: { postingHealth: { ageDays: 50 } } };
    const old = kit.postingRecord([], aged, now);
    assert.deepEqual([old.postedDays, old.level, old.lines], [50, 'old', ['Posted 7 weeks ago']]);
    const history = kit.normalizeHistory([seen(ward.url, at(2031, 6, 28), { count: 2 })]);
    const both = kit.postingRecord(history, { ...ward, datePosted: '2031-06-20' }, now);
    assert.deepEqual(both.lines, [
      'Posted 10 days ago',
      'You first opened it 2 days ago',
      'Opened 2 times',
    ]);
    assert.deepEqual([both.openDays, both.seenDays, both.reposted], [10, 2, false]);
  });
});

test('postingRecord reads a posting dated today as posted today west of UTC', () => {
  inZone('America/Chicago', () => {
    const now = at(2031, 6, 30, 9);
    const record = kit.postingRecord([], { ...ward, datePosted: '2031-06-30' }, now);
    assert.deepEqual(
      [record.postedDays, record.label, record.lines],
      [0, 'New today', ['Posted today']],
    );
  });
});

test('postingRecord says "seen before" only for a link opened before this one', () => {
  const now = at(2031, 6, 30, 9);
  const history = kit.normalizeHistory([
    seen(ward.url, at(2031, 6, 1)),
    seen(board.url, at(2031, 6, 29)),
  ]);
  const record = kit.postingRecord(history, ward, now);
  assert.equal(record.earlier, null);
  assert.deepEqual(record.lines, ['You first opened it 4 weeks ago']);
});

test('agoText and visitNote word the time since a visit', () => {
  const now = at(2031, 6, 30);
  assert.deepEqual(
    [-1, 0, 1, 13, 14, 59, 60, 90].map((days) => kit.agoText(now - days * DAY, now)),
    [
      'today',
      'today',
      'yesterday',
      '13 days ago',
      '2 weeks ago',
      '8 weeks ago',
      '2 months ago',
      '3 months ago',
    ],
  );
  assert.equal(kit.visitNote({ count: 1, firstAt: at(2031, 6, 30, 8) }, now), '');
  assert.equal(
    kit.visitNote({ count: 1, firstAt: at(2031, 6, 29) }, now),
    'Opened once · first yesterday',
  );
  assert.equal(
    kit.visitNote({ count: 3, firstAt: at(2031, 6, 18) }, now),
    'Opened 3 times · first 12 days ago',
  );
  assert.equal(
    kit.visitNote({ count: 2, firstAt: at(2031, 6, 30, 8) }, now),
    'Opened 2 times · first today',
  );
  assert.equal(kit.visitNote(null, now), '');
});

test('historyDays groups visits under Today, Yesterday and the day they were opened', () => {
  const now = at(2031, 6, 30, 15);
  const visits = [
    { url: 'a', lastAt: at(2031, 6, 30, 9) },
    { url: 'b', lastAt: at(2031, 6, 30, 8) },
    { url: 'c', lastAt: at(2031, 6, 29, 23) },
    { url: 'd', lastAt: at(2031, 6, 25) },
  ];
  const groups = kit.historyDays(visits, now);
  assert.deepEqual(
    groups.map((group) => group.visits.map(({ url }) => url)),
    [['a', 'b'], ['c'], ['d']],
  );
  assert.deepEqual(
    groups.slice(0, 2).map(({ label }) => label),
    ['Today', 'Yesterday'],
  );
  assert.deepEqual(
    groups.map(({ day }) => day),
    [at(2031, 6, 30, 0), at(2031, 6, 29, 0), at(2031, 6, 25, 0)],
  );
  assert.ok(groups[2].label.length > 0 && !/today|yesterday/i.test(groups[2].label));
  assert.deepEqual(kit.historyDays(null, now), []);
});

test('searchHistory needs every word typed, in any of title, company, place or site', () => {
  const history = kit.normalizeHistory([
    seen('https://acme.com/jobs/1', at(2031, 6, 1), { location: 'Leeds', lastAt: at(2031, 6, 9) }),
    {
      url: 'https://boards.greenhouse.io/zurich/jobs/2',
      title: 'Café Manager',
      company: 'Zürich Coffee',
      location: 'Zürich',
      firstAt: at(2031, 5, 1),
      lastAt: at(2031, 5, 2),
    },
    {
      url: 'https://jobs.lever.co/beta/3',
      title: 'Night Nurse',
      company: 'Beta Care',
      location: 'York',
      firstAt: at(2031, 6, 8),
      lastAt: at(2031, 6, 8),
    },
  ]);
  const now = at(2031, 6, 10);
  const titles = (options) => kit.searchHistory(history, options, now).map(({ title }) => title);
  assert.deepEqual(titles({ query: 'nurse' }), ['Staff Nurse', 'Night Nurse']);
  assert.deepEqual(titles({ query: '  NURSE   leeds ' }), ['Staff Nurse']);
  assert.deepEqual(titles({ query: 'zurich cafe' }), ['Café Manager']);
  assert.deepEqual(titles({ query: 'greenhouse.io' }), ['Café Manager']);
  assert.deepEqual(titles({ query: 'beta care york' }), ['Night Nurse']);
  assert.deepEqual(titles({ query: 'nurse plumber' }), []);
  assert.deepEqual(titles({ days: 7 }), ['Staff Nurse', 'Night Nurse']);
  assert.deepEqual(titles({ query: 'night', days: 1 }), []);
  assert.deepEqual(titles({}), ['Staff Nurse', 'Night Nurse', 'Café Manager']);
  assert.deepEqual(titles(undefined), ['Staff Nurse', 'Night Nurse', 'Café Manager']);
  assert.deepEqual(kit.searchHistory(null, { query: 'nurse' }, now), []);
});

test('searchHistory finds a posting by its place when the title and company are long', () => {
  const history = kit.normalizeHistory([
    {
      url: 'https://acme.com/jobs/1',
      title: 'Senior Staff Software Engineer, '.repeat(5),
      company: 'Acme International Holdings Corporation Limited',
      location: 'Edinburgh',
      firstAt: at(2031, 6, 1),
    },
  ]);
  assert.equal(kit.searchHistory(history, { query: 'edinburgh' }, at(2031, 6, 2)).length, 1);
});

test('historyCsv writes one quoted row per visit with CRLF line ends', () => {
  const visit = {
    title: 'Nurse, "Senior"',
    company: 'Acme\nHealth',
    location: 'Leeds',
    host: 'acme.com',
    pay: '£40k',
    count: 2,
    firstAt: Date.UTC(2031, 5, 1, 9),
    lastAt: Date.UTC(2031, 5, 3, 9),
    url: 'https://acme.com/1',
  };
  assert.equal(
    kit.historyCsv([visit]),
    [
      'title,company,location,site,pay,opened,first,last,url',
      '"Nurse, ""Senior""","Acme\nHealth",Leeds,acme.com,£40k,2,' +
        '2031-06-01T09:00:00.000Z,2031-06-03T09:00:00.000Z,https://acme.com/1',
    ].join('\r\n'),
  );
  assert.equal(kit.historyCsv([]), 'title,company,location,site,pay,opened,first,last,url');
  assert.equal(kit.historyCsv(null).split('\r\n').length, 1);
  assert.equal(
    kit.historyCsv([visit, { ...visit, title: 'Line\r\nbreak' }]).split('\r\n"').length,
    3,
  );
});

test('historyCsv keeps a spreadsheet from running a title as a formula', () => {
  const visit = {
    title: '=HYPERLINK("https://example.com","Staff Nurse")',
    company: '+Acme',
    location: '',
    host: 'acme.com',
    pay: '',
    count: 1,
    firstAt: Date.UTC(2031, 5, 1, 9),
    lastAt: Date.UTC(2031, 5, 1, 9),
    url: 'https://acme.com/1',
  };
  const row = kit.historyCsv([visit]).split('\r\n')[1];
  assert.doesNotMatch(row, /^"?[=+\-@]/);
  assert.doesNotMatch(row, /,"?[=+\-@]/);
});

test('addLater keeps each job once, newest first, and reports how many were added', () => {
  const now = at(2031, 6, 10);
  const first = kit.addLater(
    [],
    [
      { url: 'https://www.acme.com/jobs/1?utm_source=x', title: ' Staff  Nurse ', company: 'Acme' },
      { url: 'https://acme.com/jobs/1' },
      { url: 'https://beta.org/jobs/2' },
      { url: 'mailto:jobs@acme.com', title: 'Not a page' },
      null,
    ],
    now,
  );
  assert.equal(first.added, 2);
  assert.deepEqual(first.later, [
    {
      url: 'https://acme.com/jobs/1',
      title: 'Staff Nurse',
      company: 'Acme',
      host: 'acme.com',
      addedAt: now,
    },
    {
      url: 'https://beta.org/jobs/2',
      title: 'beta.org',
      company: '',
      host: 'beta.org',
      addedAt: now,
    },
  ]);
  const one = { canonicalUrl: 'https://gamma.io/jobs/3', title: 'Chef' };
  const second = kit.addLater(first.later, one, now + DAY);
  assert.equal(second.added, 1);
  assert.deepEqual(
    second.later.map(({ url, addedAt }) => [url, addedAt]),
    [
      ['https://gamma.io/jobs/3', now + DAY],
      ['https://acme.com/jobs/1', now],
      ['https://beta.org/jobs/2', now],
    ],
  );
  const again = kit.addLater(second.later, [{ url: 'https://acme.com/jobs/1#top' }], now + 2 * DAY);
  assert.equal(again.added, 0);
  assert.deepEqual(again.later, second.later);
});

test('addLater holds 200 jobs and lets the oldest go', () => {
  const now = at(2031, 6, 10);
  const stored = Array.from({ length: 200 }, (_, index) => ({
    url: `https://acme.com/jobs/${index}`,
    title: `Job ${index}`,
    addedAt: now - index * MINUTE,
  }));
  const { later, added } = kit.addLater(
    stored,
    [{ url: 'https://beta.org/a' }, { url: 'https://beta.org/b' }],
    now + MINUTE,
  );
  assert.equal(added, 2);
  assert.equal(later.length, 200);
  assert.deepEqual(
    later.slice(0, 3).map(({ url }) => url),
    ['https://beta.org/a', 'https://beta.org/b', 'https://acme.com/jobs/0'],
  );
  assert.equal(later.at(-1).url, 'https://acme.com/jobs/197');
});

test('removeLater and isLater go by the cleaned link', () => {
  const { later } = kit.addLater(
    [],
    [{ url: 'https://acme.com/jobs/1' }, { url: 'https://beta.org/jobs/2' }],
    at(2031, 6, 10),
  );
  assert.equal(kit.isLater(later, { url: 'https://www.acme.com/jobs/1/?utm_medium=mail' }), true);
  assert.equal(kit.isLater(later, { canonicalUrl: 'https://beta.org/jobs/2' }), true);
  assert.equal(kit.isLater(later, { url: 'https://acme.com/jobs/9' }), false);
  assert.equal(kit.isLater(later, {}), false);
  assert.equal(kit.isLater(null, ward), false);
  assert.deepEqual(
    kit.removeLater(later, 'https://acme.com/jobs/1').map(({ url }) => url),
    ['https://beta.org/jobs/2'],
  );
  assert.equal(kit.removeLater(later, 'https://acme.com/jobs/9').length, 2);
  assert.deepEqual(kit.removeLater(null, 'https://acme.com/jobs/1'), []);
});

const posting = {
  ...ward,
  location: 'Leeds',
  insights: { salary: { display: '£40,000 a year' } },
  description: 'About the role\n\n  You will   lead the ward.  \n\nBenefits\n27 days holiday',
};

test('makeCopy keeps the posting text line by line with a mark of its content', () => {
  const savedAt = Date.UTC(2031, 5, 10, 8);
  const copy = kit.makeCopy(posting, savedAt);
  assert.deepEqual(
    { ...copy, mark: '' },
    {
      url: 'https://acme.com/jobs/1',
      title: 'Staff Nurse',
      company: 'Acme Health',
      location: 'Leeds',
      pay: '£40,000 a year',
      text: 'About the role\nYou will lead the ward.\nBenefits\n27 days holiday',
      mark: '',
      savedAt,
    },
  );
  assert.match(copy.mark, /^[0-9a-z]+$/);
  assert.equal(
    kit.makeCopy({ ...posting, description: `${posting.description}\n` }, 1).mark,
    copy.mark,
  );
  assert.notEqual(kit.makeCopy({ ...posting, description: 'Other text' }, 1).mark, copy.mark);
  assert.equal(
    kit.makeCopy({ ...posting, description: 'x'.repeat(13_000) }, 1).text.length,
    12_000,
  );
  assert.equal(kit.makeCopy({ ...posting, description: ' \n ' }, savedAt), null);
  assert.equal(kit.makeCopy({ ...posting, title: '' }, savedAt), null);
  assert.equal(kit.makeCopy({ ...posting, url: '' }, savedAt), null);
});

test('putCopy replaces the copy of the same posting and keeps the 25 newest', () => {
  const savedAt = Date.UTC(2031, 5, 10, 8);
  const old = kit.makeCopy(posting, savedAt);
  const fresh = kit.makeCopy({ ...posting, description: 'New text for the role' }, savedAt + DAY);
  const copies = kit.putCopy([old], fresh);
  assert.deepEqual(copies, [fresh]);
  assert.equal(
    kit.findCopy(copies, { url: 'https://www.acme.com/jobs/1?utm_source=x' }),
    copies[0],
  );
  assert.equal(kit.findCopy(copies, { url: 'https://acme.com/jobs/2' }), null);
  assert.equal(kit.findCopy(null, ward), null);
  const many = Array.from({ length: 25 }, (_, index) =>
    kit.makeCopy({ ...posting, url: `https://acme.com/jobs/${index}` }, savedAt + index * MINUTE),
  );
  const capped = kit.putCopy(
    many,
    kit.makeCopy({ ...posting, url: 'https://beta.org/1' }, savedAt + DAY),
  );
  assert.equal(capped.length, 25);
  assert.equal(capped[0].url, 'https://beta.org/1');
  assert.equal(capped.at(-1).url, 'https://acme.com/jobs/1');
  const stored = [
    old,
    { url: 'https://acme.com/jobs/7', title: 'No text' },
    { text: 'No link' },
    null,
  ];
  assert.deepEqual(kit.putCopy(stored, null), [old]);
});

test('copyChanges lists the facts that changed and the lines added and removed', () => {
  const copy = kit.makeCopy(posting, Date.UTC(2031, 5, 10, 8));
  const same = { changed: false, fields: [], added: [], removed: [] };
  assert.deepEqual(kit.copyChanges(copy, posting), same);
  assert.deepEqual(kit.copyChanges(null, posting), same);
  assert.deepEqual(kit.copyChanges(copy, null), same);
  assert.deepEqual(kit.copyChanges(copy, { ...posting, description: '' }), same);
  const now = {
    ...posting,
    title: 'Senior Staff Nurse',
    location: 'Leeds or York',
    insights: {},
    description:
      'About the role\nYou will lead the ward.\nNight shifts are required.\nBenefits\n25 days holiday',
  };
  assert.deepEqual(kit.copyChanges(copy, now), {
    changed: true,
    fields: [
      { label: 'Title', before: 'Staff Nurse', after: 'Senior Staff Nurse' },
      { label: 'Place', before: 'Leeds', after: 'Leeds or York' },
      { label: 'Pay', before: '£40,000 a year', after: '' },
    ],
    added: ['Night shifts are required.', '25 days holiday'],
    removed: ['27 days holiday'],
  });
  const renamed = kit.copyChanges(copy, { ...posting, company: 'Acme Health Group' });
  assert.deepEqual(renamed, {
    changed: true,
    fields: [{ label: 'Company', before: 'Acme Health', after: 'Acme Health Group' }],
    added: [],
    removed: [],
  });
});

test('copyMarkdown writes the copy as a short document', () => {
  const copy = kit.makeCopy(posting, Date.UTC(2031, 5, 10, 8));
  assert.equal(
    kit.copyMarkdown(copy),
    [
      '# Staff Nurse',
      'Acme Health · Leeds · £40,000 a year',
      'Kept 2031-06-10 from https://acme.com/jobs/1',
      '',
      'About the role',
      'You will lead the ward.',
      'Benefits',
      '27 days holiday',
    ].join('\n'),
  );
  assert.equal(
    kit.copyMarkdown({ ...copy, company: '', location: '', pay: '', text: 'One line' }),
    '# Staff Nurse\nKept 2031-06-10 from https://acme.com/jobs/1\n\nOne line',
  );
  assert.equal(kit.copyMarkdown(null), '');
});

test('normalizeSteps tidies the member’s steps and falls back to the usual six', () => {
  assert.deepEqual(
    kit.normalizeSteps([
      ' Read  it ',
      'read it',
      'Tailor my résumé',
      'Tailor my resume',
      '',
      '!!!',
    ]),
    ['Read it', 'Tailor my résumé'],
  );
  const defaults = kit.normalizeSteps([]);
  assert.deepEqual(defaults, [...kit.DEFAULT_STEPS]);
  assert.equal(defaults.length, 6);
  assert.equal(Object.isFrozen(defaults), false);
  assert.deepEqual(kit.normalizeSteps('Read it'), defaults);
  assert.deepEqual(kit.normalizeSteps(['', '  ']), defaults);
  const many = Array.from({ length: 15 }, (_, index) => `Step ${index + 1}`);
  assert.deepEqual(kit.normalizeSteps(many), many.slice(0, 12));
  assert.equal(kit.normalizeSteps(['x'.repeat(120)])[0].length, 80);
});

test('checklistFor and setStepDone track the steps done for one job', () => {
  const now = at(2031, 6, 10);
  const steps = ['Read the posting', 'Tailor my résumé', 'Apply'];
  const job = { url: 'https://www.acme.com/jobs/1?utm_source=mail', title: 'Staff Nurse' };
  const empty = kit.checklistFor(steps, {}, job);
  assert.deepEqual(empty, {
    items: [
      { id: 'read-the-posting', label: 'Read the posting', done: false },
      { id: 'tailor-my-resume', label: 'Tailor my résumé', done: false },
      { id: 'apply', label: 'Apply', done: false },
    ],
    done: 0,
    total: 3,
    label: '0 of 3 done',
  });
  let lists = kit.setStepDone({}, job, 'tailor-my-resume', true, now);
  assert.deepEqual(lists, { 'https://acme.com/jobs/1': { done: ['tailor-my-resume'], at: now } });
  lists = kit.setStepDone(lists, job, 'tailor-my-resume', true, now + MINUTE);
  lists = kit.setStepDone(lists, job, 'apply', true, now + 2 * MINUTE);
  assert.deepEqual(lists['https://acme.com/jobs/1'], {
    done: ['tailor-my-resume', 'apply'],
    at: now + 2 * MINUTE,
  });
  const some = kit.checklistFor(steps, lists, job);
  assert.deepEqual(
    some.items.map(({ done }) => done),
    [false, true, true],
  );
  assert.deepEqual([some.done, some.total, some.label], [2, 3, '2 of 3 done']);
  assert.equal(kit.checklistFor(steps, lists, { url: 'https://beta.org/jobs/2' }).done, 0);
  assert.equal(kit.checklistFor(['Apply'], lists, job).label, '1 of 1 done');
  assert.equal(kit.checklistFor(null, null, job).total, 6);
  assert.deepEqual(kit.setStepDone(lists, {}, 'apply', false, now), lists);
  assert.deepEqual(kit.setStepDone(lists, job, ' ', true, now), lists);
  lists = kit.setStepDone(lists, job, 'apply', false, now + 3 * MINUTE);
  assert.deepEqual(lists['https://acme.com/jobs/1'].done, ['tailor-my-resume']);
  assert.deepEqual(kit.setStepDone(lists, job, 'tailor-my-resume', false, now), {});
});

test('normalizeChecklists keeps only lists filed under a web address', () => {
  const now = at(2031, 6, 10);
  assert.deepEqual(
    kit.normalizeChecklists({
      'https://acme.com/jobs/1': { done: ['apply', 'apply', '', 'read'], at: now },
      'chrome://newtab': { done: ['apply'], at: now },
      'https://acme.com/jobs/2': ['apply'],
      'https://acme.com/jobs/3': { done: 'apply', at: now },
    }),
    {
      'https://acme.com/jobs/1': { done: ['apply', 'read'], at: now },
      'https://acme.com/jobs/3': { done: [], at: now },
    },
  );
  assert.deepEqual(kit.normalizeChecklists(null), {});
});

const headed = [
  'Acme Health runs 40 clinics across the north of England.',
  '',
  'What you’ll do',
  '• Lead a team of six nurses on the surgical ward.',
  '• Plan each shift with the ward manager and keep records up to date.',
  '- Train new starters',
  '- Be kind',
  '',
  'Requirements:',
  '* 5+ years of experience in acute care, with a current NMC registration.',
  '* Bachelor’s degree in nursing or equivalent experience.',
  '',
  'What we offer',
  '· 27 days holiday plus bank holidays',
  '· NHS pension and a learning budget of £1,000 a year',
  '',
  'About us',
  'We are an equal opportunity employer and value every application.',
].join('\n');

test('postingBrief files lines under the posting’s own headings', () => {
  const brief = kit.postingBrief({ description: headed });
  assert.deepEqual(brief.duties, [
    'Lead a team of six nurses on the surgical ward.',
    'Plan each shift with the ward manager and keep records up to date.',
    'Train new starters',
  ]);
  assert.deepEqual(brief.wants, [
    '5+ years of experience in acute care, with a current NMC registration.',
    'Bachelor’s degree in nursing or equivalent experience.',
  ]);
  assert.deepEqual(brief.offers, [
    '27 days holiday plus bank holidays',
    'NHS pension and a learning budget of £1,000 a year',
  ]);
  assert.deepEqual(brief.years, { min: 5, max: null, text: '5+ years' });
  assert.equal(brief.education, 'Bachelor’s degree, or the same experience');
  assert.deepEqual([brief.minutes, brief.empty], [1, false]);
});

test('postingBrief knows the usual headings and takes at most five short lines each', () => {
  const sections = {
    duties: ['Responsibilities', 'Key Responsibilities:', 'What You’ll Do', "What you'll do"],
    wants: ['Requirements', 'Qualifications', 'Who you are', 'Nice to have', 'About you'],
    offers: ['Benefits', 'Perks', 'What we offer', 'Why join us?'],
  };
  for (const [section, headings] of Object.entries(sections)) {
    for (const heading of headings) {
      const brief = kit.postingBrief({ description: `${heading}\nThis line belongs to it.` });
      assert.deepEqual(
        { duties: brief.duties.length, wants: brief.wants.length, offers: brief.offers.length },
        { duties: 0, wants: 0, offers: 0, [section]: 1 },
        heading,
      );
    }
  }
  const bullets = Array.from(
    { length: 7 },
    (_, index) => `Run clinic number ${index + 1} each week`,
  );
  const long = `Lead ${'the ward and its people '.repeat(10)}`.trim();
  const brief = kit.postingBrief({
    description: ['Responsibilities', long, ...bullets].join('\n'),
  });
  assert.equal(brief.duties.length, 5);
  assert.equal(brief.duties[0].length, 148);
  assert.equal(brief.duties[0], `${long.slice(0, 147).trimEnd()}…`);
  assert.deepEqual(brief.duties.slice(1), bullets.slice(0, 4));
});

test('postingBrief sorts lines by how they read when the posting has no headings', () => {
  const brief = kit.postingBrief({
    description: [
      'You will build and run the data pipelines behind our reports.',
      'Work closely with analysts to design new dashboards.',
      'We ask for 3-5 years of experience with SQL and Python.',
      'Strong written communication is a must.',
      'We offer health insurance, a pension and 25 days of annual leave.',
      'Acme is based in Leeds.',
    ].join('\n'),
  });
  assert.deepEqual(brief.duties, [
    'You will build and run the data pipelines behind our reports.',
    'Work closely with analysts to design new dashboards.',
  ]);
  assert.deepEqual(brief.wants, [
    'We ask for 3-5 years of experience with SQL and Python.',
    'Strong written communication is a must.',
  ]);
  assert.deepEqual(brief.offers, [
    'We offer health insurance, a pension and 25 days of annual leave.',
  ]);
  assert.deepEqual(brief.years, { min: 3, max: 5, text: '3-5 years' });
  assert.equal(brief.education, '');
});

test('postingBrief reads the years of experience asked for', () => {
  const years = (description) => kit.postingBrief({ description }).years;
  assert.deepEqual(years('5+ years of experience with Python'), {
    min: 5,
    max: null,
    text: '5+ years',
  });
  assert.deepEqual(years('At least 2 to 4 yrs experience in sales'), {
    min: 2,
    max: 4,
    text: '2 to 4 yrs',
  });
  assert.deepEqual(years('3–5 years of experience in nursing'), {
    min: 3,
    max: 5,
    text: '3–5 years',
  });
  assert.equal(
    years(
      '2 years of experience in support\n7 years experience with Java\n1 year working in a team',
    ).min,
    7,
  );
  assert.equal(years('You must be at least 18 years old and have some bar experience.'), null);
  assert.equal(years('We have a 10 year plan for the business.'), null);
  assert.equal(years('40 years of experience in something'), null);
  assert.equal(years(''), null);
});

test('postingBrief does not read an employer’s own years in business as years asked for', () => {
  const description = [
    'With over 25 years of experience serving customers, Acme is a leader in logistics.',
    'You need 2 years of experience in a warehouse.',
  ].join('\n');
  assert.equal(kit.postingBrief({ description }).years.min, 2);
});

test('postingBrief names the highest schooling the posting mentions', () => {
  const education = (description) => kit.postingBrief({ description }).education;
  assert.equal(education('A PhD in statistics is preferred.'), 'Doctorate');
  assert.equal(education('Master’s degree in nursing.'), 'Master’s degree');
  assert.equal(
    education('BSc in computer science or equivalent practical experience.'),
    'Bachelor’s degree, or the same experience',
  );
  assert.equal(education('A degree in any subject.'), 'A degree');
  assert.equal(education('No formal schooling is needed.'), '');
});

test('postingBrief does not take a Scrum Master for a master’s degree', () => {
  const description = 'Work closely with our Scrum Master to plan each sprint.';
  assert.equal(kit.postingBrief({ description }).education, '');
});

test('postingBrief counts words and reading time, and says when there is no text', () => {
  const lines = Array.from({ length: 44 }, () => 'ten words fill each of the lines in this text');
  const long = kit.postingBrief({ description: lines.join('\n') });
  assert.deepEqual([long.words, long.minutes, long.empty], [440, 2, false]);
  assert.equal(kit.postingBrief({ description: 'Short' }).minutes, 1);
  const empty = {
    duties: [],
    wants: [],
    offers: [],
    years: null,
    education: '',
    words: 0,
    minutes: 0,
    empty: true,
  };
  assert.deepEqual(kit.postingBrief({}), empty);
  assert.deepEqual(kit.postingBrief({ description: ' \n\t\n ' }), empty);
  assert.deepEqual(kit.postingBrief(null), empty);
});

test('postingFlags quotes the sentence behind each rule', () => {
  const rules = [
    ['check', 'unpaid', 'This role is commission-only for the first six months.'],
    ['check', 'pressure', 'You will thrive in a fast-paced environment with tight deadlines.'],
    ['check', 'hats', 'We are a small team, so you will wear many hats.'],
    ['check', 'hours', 'Some evenings and weekends are part of the rota.'],
    ['check', 'hours', 'You will join the on-call rotation one week in six.'],
    ['check', 'family', 'We are like a family here.'],
    ['check', 'rockstar', 'We are looking for a marketing rockstar.'],
    ['check', 'play-hard', 'We work hard and play hard.'],
    ['check', 'urgent', 'We are urgently hiring for this post.'],
    ['check', 'alone', 'You are a self-starter who can hit the ground running.'],
    ['check', 'flexible-you', 'You must be flexible, as rotating shifts are standard.'],
    ['check', 'vague-pay', 'We offer a competitive salary.'],
    ['note', 'unlimited-pto', 'We give unlimited PTO.'],
    ['note', 'travel', 'Up to 25% travel to client sites.'],
    ['note', 'relocate', 'Candidates must relocate to Austin.'],
    ['note', 'temp', 'This is a 6-month contract.'],
    ['good', 'four-day', 'We work a four-day week.'],
    ['good', 'days-off', 'You get 25 days holiday a year.'],
    ['good', 'parental', 'We offer 16 weeks of parental leave.'],
    ['good', 'learning', 'There is a learning budget of $1,000.'],
    ['good', 'health', 'Health insurance from day one.'],
    ['good', 'retirement', 'We match your 401(k) up to 4%.'],
    ['good', 'equity', 'You get stock options after one year.'],
    ['good', 'equity', 'You get a salary plus equity in the company.'],
    ['good', 'bonus', 'There is an annual bonus of up to 10%.'],
    ['good', 'flex', 'We have flexible working hours.'],
    ['good', 'home-office', 'A home office stipend of $500.'],
    ['good', 'sponsor', 'Visa sponsorship is available.'],
    ['good', 'relocation', 'We give relocation assistance.'],
    ['good', 'mentor', 'You get mentorship from senior staff.'],
  ];
  for (const [tone, id, sentence] of rules) {
    const flags = kit.postingFlags({ description: `Intro line.\n${sentence}\nLast line.` });
    assert.deepEqual(flagged({ description: sentence }), [`${tone}:${id}`], sentence);
    assert.equal(flags[tone][0].quote, sentence);
    assert.ok(flags[tone][0].label.length > 3);
  }
});

test('postingFlags sorts one posting into things to check, good signs and notes', () => {
  const description = [
    'This is a fast-paced ward. You will wear many hats and cover nights and weekends when needed.',
    'We offer a competitive salary, depending on experience.',
    'Benefits include private medical cover, a 5% pension match and 27 days holiday. Parental leave is 26 weeks at full pay.',
    'Travel up to 20% between our clinics. This is a 12-month contract.',
  ].join('\n');
  const flags = kit.postingFlags({ title: 'Nurse', description });
  assert.deepEqual(flagged({ title: 'Nurse', description }), [
    'check:pressure',
    'check:hats',
    'check:hours',
    'check:vague-pay',
    'good:days-off',
    'good:parental',
    'good:health',
    'good:retirement',
    'note:travel',
    'note:temp',
  ]);
  assert.deepEqual(flags.check[0], {
    id: 'pressure',
    label: 'Fast-paced or high pressure',
    quote: 'This is a fast-paced ward.',
  });
  assert.equal(
    flags.check[1].quote,
    'You will wear many hats and cover nights and weekends when needed.',
  );
  assert.equal(flags.good[1].quote, 'Parental leave is 26 weeks at full pay.');
  assert.equal(flags.note[1].quote, 'This is a 12-month contract.');
  assert.deepEqual(kit.flagsSummary(flags), {
    label: '4 to check · 4 good',
    tone: 'warn',
    check: 4,
    good: 4,
  });
});

test('postingFlags asks about vague pay only when no pay is stated', () => {
  const description = 'We offer a competitive salary and a pension.';
  assert.deepEqual(flagged({ description }), ['check:vague-pay', 'good:retirement']);
  assert.deepEqual(flagged({ description, salary: '£40,000' }), ['good:pay', 'good:retirement']);
  const stated = kit.postingFlags({ description, insights: { salary: { min: 40_000 } } });
  assert.deepEqual(stated.check, []);
  assert.deepEqual(stated.good[0], { id: 'pay', label: 'Pay is stated', quote: '' });
  assert.deepEqual(flagged({ description, insights: { salary: { display: '£40k' } } }), [
    'good:pay',
    'good:retirement',
  ]);
});

test('postingFlags reports limits on a remote job first, and only for remote jobs', () => {
  const description =
    'Work from home. You must be based in the UK or Ireland to apply. We meet monthly.';
  const limit = {
    id: 'remote-limits',
    label: 'Remote, with limits',
    quote: 'You must be based in the UK or Ireland to apply.',
  };
  assert.deepEqual(kit.postingFlags({ location: 'Remote', description }).check, [limit]);
  const typed = { insights: { workplaceType: 'Remote' }, description };
  assert.deepEqual(kit.postingFlags(typed).check, [limit]);
  assert.deepEqual(kit.postingFlags({ location: 'Leeds', description }).check, []);
  const hybrid = 'This is a fast-paced team. Hybrid, three days a week in the office.';
  assert.deepEqual(flagged({ location: 'Remote (UK)', description: hybrid }), [
    'check:remote-limits',
    'check:pressure',
  ]);
  assert.deepEqual(flagged({ location: 'Remote', description: 'Work from anywhere you like.' }), [
    'good:flex',
  ]);
});

test('postingFlags finds the member’s own words as whole words, in the title too', () => {
  const job = {
    title: 'Night Shift Nurse',
    description: 'You need an active security clearance.\nWe use JavaScript and C++ daily.',
  };
  const flags = kit.postingFlags(job, { words: 'Clearance, java, C++\nnight shift, clearance' });
  assert.deepEqual(flags.yours, [
    { id: 'word:clearance', label: 'clearance', quote: 'You need an active security clearance.' },
    { id: 'word:c++', label: 'c++', quote: 'We use JavaScript and C++ daily.' },
    { id: 'word:night shift', label: 'night shift', quote: 'Night Shift Nurse' },
  ]);
  assert.deepEqual(kit.flagsSummary(flags), {
    label: '3 deal-breakers',
    tone: 'danger',
    check: 3,
    good: 0,
  });
  assert.deepEqual(kit.postingFlags(job, { words: ['JAVA', 'shift nurses'] }).yours, []);
  assert.deepEqual(kit.postingFlags(job).yours, []);
  assert.deepEqual(
    kit.postingFlags({ title: 'Clearance Nurse' }, { words: ['clearance'] }).yours,
    [],
  );
});

test('normalizeWords and wordsFound keep the member’s words tidy', () => {
  assert.deepEqual(kit.normalizeWords(' Clearance, clearance\nNight   Shift, a, '), [
    'clearance',
    'night shift',
  ]);
  assert.deepEqual(kit.normalizeWords(['Senior', 'senior', 7, '']), ['senior']);
  assert.deepEqual(kit.normalizeWords(null), []);
  const many = Array.from({ length: 40 }, (_, index) => `word${index}`);
  assert.equal(kit.normalizeWords(many).length, 30);
  assert.equal(kit.normalizeWords(['x'.repeat(60)])[0].length, 40);
  assert.deepEqual(kit.wordsFound(['Senior', 'lead'], 'Senior Staff Nurse'), ['senior']);
  assert.deepEqual(kit.wordsFound(['senior'], 'Seniority matters'), []);
  assert.deepEqual(kit.wordsFound('c#, .net', 'C# and .NET developer'), ['c#', '.net']);
  assert.deepEqual(kit.wordsFound(['senior'], null), []);
});

test('postingFlags is not fooled by words that only look like a rule', () => {
  const none = [
    'We care about diversity, equity and inclusion.',
    'Our Diversity, Equity & Inclusion group meets monthly.',
    'Equity, diversity and inclusion matter here.',
    'We are a family-friendly employer.',
    'Visa sponsorship is not available for this role.',
    'We do not sponsor visas.',
    'No travel is needed.',
    'You must be at least 18 years old.',
  ];
  for (const description of none) assert.deepEqual(flagged({ description }), [], description);
  assert.deepEqual(flagged({ description: 'This is a maternity cover role.' }), ['note:temp']);
  assert.deepEqual(flagged({ description: 'This is an equity-only role until we raise funds.' }), [
    'check:unpaid',
  ]);
  assert.deepEqual(
    flagged({ description: 'We use JavaScript every day.' }, { words: ['java', 'script'] }),
    [],
  );
});

test('postingFlags does not read a good sign out of a sentence that says no', () => {
  const sentences = [
    'No visa sponsorship available for this role.',
    'Sponsorship available: no.',
    'Relocation assistance is not provided for this position.',
    'We do not offer relocation assistance.',
  ];
  assert.deepEqual(
    sentences.filter((description) =>
      flagged({ description }).some((id) => id.startsWith('good:')),
    ),
    [],
  );
});

test('postingFlags does not flag a rule word that is part of another phrase', () => {
  const sentences = [
    'Design and test suspension components for our vehicles.',
    'We are a family-owned bakery with 40 staff.',
    'We are committed to pay equity for all staff.',
    'We are a private equity backed software company.',
    'Enjoy flexibility in your schedule and work from home two days a week.',
  ];
  assert.deepEqual(
    sentences.filter((description) => flagged({ description }).length > 0),
    [],
  );
});

test('postingFlags quotes the words it flagged even in a long sentence', () => {
  const description = `${'We want someone who can do many things at once and '.repeat(4)}thrive in a fast-paced team.`;
  assert.match(kit.postingFlags({ description }).check[0].quote, /fast-paced/);
});

test('postingFlags and postingBrief read a paragraph to its end, however long', () => {
  const intro = 'Acme Health runs clinics across the north of England and is growing. '.repeat(6);
  const description = `${intro}You need an active security clearance and will work nights and weekends.`;
  const flags = kit.postingFlags({ description }, { words: ['clearance'] });
  assert.deepEqual(
    [flags.yours.map(({ id }) => id), flags.check.map(({ id }) => id)],
    [['word:clearance'], ['hours']],
  );
  assert.equal(kit.postingBrief({ description }).words, description.split(' ').length);
});

test('postingFlags and flagsSummary cope with nothing to read', () => {
  const empty = { check: [], good: [], note: [], yours: [] };
  assert.deepEqual(kit.postingFlags({}), empty);
  assert.deepEqual(kit.postingFlags(null, { words: ['x'] }), empty);
  assert.deepEqual(kit.flagsSummary(empty), { label: '', tone: '', check: 0, good: 0 });
  assert.deepEqual(kit.flagsSummary(null), { label: '', tone: '', check: 0, good: 0 });
  assert.deepEqual(kit.flagsSummary({ ...empty, good: [{}, {}] }), {
    label: '2 good',
    tone: 'good',
    check: 0,
    good: 2,
  });
  assert.deepEqual(kit.flagsSummary({ check: [{}], good: [{}], note: [{}], yours: [{}] }), {
    label: '1 deal-breaker · 1 to check · 1 good',
    tone: 'danger',
    check: 2,
    good: 1,
  });
});

test('companyLinks gives four groups of searches that carry the employer’s name', () => {
  const groups = kit.companyLinks('  AT&T   Inc. ');
  assert.deepEqual(
    groups.map(({ group, links }) => [group, links.map(({ label }) => label)]),
    [
      ['What people say', ['Glassdoor', 'Blind', 'Reddit', 'Interviews']],
      ['Pay', ['Levels.fyi', 'Salaries']],
      ['How it is doing', ['News', 'Layoffs', 'Funding']],
      ['Hiring', ['LinkedIn page', 'Careers page', 'Visa sponsorship']],
    ],
  );
  for (const { url } of groups.flatMap(({ links }) => links)) {
    const parsed = new URL(url);
    assert.equal(parsed.protocol, 'https:');
    assert.equal([...parsed.searchParams.values()].length, 1, url);
    assert.ok([...parsed.searchParams.values()][0].includes('AT&T Inc.'), url);
  }
  const [say, pay] = groups;
  assert.equal(new URL(say.links[0].url).searchParams.get('keyword'), 'AT&T Inc.');
  assert.equal(new URL(say.links[1].url).searchParams.get('q'), '"AT&T Inc." site:teamblind.com');
  assert.equal(new URL(pay.links[1].url).searchParams.get('q'), '"AT&T Inc." salary');
  assert.deepEqual(kit.companyLinks('   '), []);
  assert.deepEqual(kit.companyLinks(null), []);
});

test('peopleLinks searches LinkedIn for the people worth asking', () => {
  const links = kit.peopleLinks('Acme', {
    title: 'Senior Software Engineer',
    school: ' University of  Leeds ',
  });
  const keywords = (link) => new URL(link.url).searchParams.get('keywords');
  assert.deepEqual(
    links.map((link) => [link.label, link.about, keywords(link)]),
    [
      ['People you know', 'Your first and second connections there', '"Acme"'],
      [
        'Recruiters',
        'Recruiters and talent partners',
        '"Acme" recruiter OR "talent acquisition" OR "talent partner"',
      ],
      ['The engineering lead', 'Likely title: engineering manager', '"Acme" "engineering manager"'],
      [
        'People in this job',
        'Senior Software Engineer at Acme',
        '"Acme" "Senior Software Engineer"',
      ],
      ['From your school', 'University of Leeds', '"Acme" "University of Leeds"'],
    ],
  );
  for (const { url } of links) {
    assert.ok(url.startsWith('https://www.linkedin.com/search/results/people/?keywords='), url);
  }
  assert.equal(new URL(links[0].url).searchParams.get('network'), '["F","S"]');
  assert.deepEqual(
    kit.peopleLinks('Acme').map(({ label, about }) => [label, about]),
    [
      ['People you know', 'Your first and second connections there'],
      ['Recruiters', 'Recruiters and talent partners'],
      ['The hiring manager', 'Likely title: hiring manager'],
    ],
  );
  assert.deepEqual(kit.peopleLinks('', { title: 'Nurse' }), []);
});

test('teamOf guesses the team and who hires for it from the title', () => {
  const team = (title) => kit.teamOf(title);
  assert.deepEqual(team('Senior Software Engineer'), {
    team: 'engineering',
    manager: 'engineering manager',
  });
  assert.deepEqual(team('Product Designer'), { team: 'design', manager: 'design manager' });
  assert.deepEqual(team('Product Manager'), { team: 'product', manager: 'head of product' });
  assert.deepEqual(team('Staff Nurse'), { team: 'clinical', manager: 'nurse manager' });
  assert.deepEqual(team('Accountant'), { team: 'finance', manager: 'finance manager' });
  assert.deepEqual(team('Account Executive'), { team: 'sales', manager: 'sales manager' });
  assert.deepEqual(team('Barista'), { team: '', manager: 'hiring manager' });
  assert.deepEqual(team(null), { team: '', manager: 'hiring manager' });
});

test('workDomain gives the employer’s own domain and nothing for boards, ATS or mail hosts', () => {
  const employers = {
    'https://www.acme.com/careers/123': 'acme.com',
    'careers.acme.co.uk': 'acme.co.uk',
    'https://jobs.acme.com:8443/openings?id=7': 'acme.com',
    'ACME.COM': 'acme.com',
    'jane.doe@acme.com': 'acme.com',
    'https://acme.io': 'acme.io',
  };
  for (const [raw, domain] of Object.entries(employers))
    assert.equal(kit.workDomain(raw), domain, raw);
  const others = [
    'https://boards.greenhouse.io/acme/jobs/1',
    'https://jobs.lever.co/acme/1',
    'https://jobs.eu.lever.co/acme/1',
    'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/1',
    'https://jobs.ashbyhq.com/acme',
    'https://jobs.smartrecruiters.com/Acme/1',
    'https://careers-acme.icims.com/jobs/1',
    'https://apply.workable.com/acme/j/1',
    'https://acme.bamboohr.com/careers/1',
    'https://acme.teamtailor.com/jobs/1',
    'https://acme.recruitee.com/o/1',
    'https://acme.breezy.hr/p/1',
    'https://acme.jobs.personio.de/job/1',
    'https://www.linkedin.com/jobs/view/1',
    'https://uk.indeed.com/viewjob?jk=1',
    'https://www.glassdoor.com/job-listing/1',
    'https://www.ziprecruiter.com/jobs/1',
    'https://www.dice.com/job-detail/1',
    'https://wellfound.com/jobs/1',
    'https://acme.notion.site/Nurse-1',
    'https://www.google.com/search?q=acme+jobs',
    'jane@gmail.com',
    'jane@outlook.com',
    'jane@yahoo.com',
    'localhost',
    'not a web address',
    '',
    null,
  ];
  for (const raw of others) assert.equal(kit.workDomain(raw), '', String(raw));
});

test('workDomain gives nothing for the job sites Companion itself lists', () => {
  const taken = kit.JOB_SITES.filter(({ url }) => kit.workDomain(url)).map(({ id }) => id);
  assert.deepEqual(taken, []);
});

test('workDomain gives nothing for the other ATS and mail hosts', () => {
  const hosts = [
    'https://acme.applytojob.com/apply/1',
    'https://ats.rippling.com/acme/jobs/1',
    'https://acme.pinpointhq.com/jobs/1',
    'https://acme.eightfold.ai/careers/1',
    'https://acme.fa.oraclecloud.com/hcmUI/job/1',
    'https://acme.wd1.myworkdaysite.com/recruiting/1',
    'https://app.joinhandshake.com/jobs/1',
    'https://www.glassdoor.co.uk/job-listing/1',
    'jane@hotmail.com',
    'jane@icloud.com',
  ];
  assert.deepEqual(
    hosts.filter((raw) => kit.workDomain(raw)),
    [],
  );
});

test('emailGuesses lists the usual address shapes for a name at the employer', () => {
  assert.deepEqual(
    kit.emailGuesses('José Álvarez-García, PhD', 'https://careers.acme.com/jobs/1'),
    [
      { address: 'jose.alvarezgarcia@acme.com', shape: 'first.last' },
      { address: 'jalvarezgarcia@acme.com', shape: 'flast' },
      { address: 'jose@acme.com', shape: 'first' },
      { address: 'josealvarezgarcia@acme.com', shape: 'firstlast' },
      { address: 'josea@acme.com', shape: 'firstl' },
      { address: 'jose_alvarezgarcia@acme.com', shape: 'first_last' },
      { address: 'alvarezgarcia.jose@acme.com', shape: 'last.first' },
      { address: 'alvarezgarcia@acme.com', shape: 'last' },
    ],
  );
  assert.deepEqual(
    kit.emailGuesses('Jane (JD) Mary Doe', 'acme.com').map(({ address }) => address),
    [
      'jane.doe@acme.com',
      'jdoe@acme.com',
      'jane@acme.com',
      'janedoe@acme.com',
      'janed@acme.com',
      'jane_doe@acme.com',
      'doe.jane@acme.com',
      'doe@acme.com',
    ],
  );
  assert.deepEqual(kit.emailGuesses('Cher', 'acme.com'), [
    { address: 'cher@acme.com', shape: 'first' },
  ]);
  assert.deepEqual(kit.emailGuesses('Jane Doe', 'https://boards.greenhouse.io/acme'), []);
  assert.deepEqual(kit.emailGuesses('Jane Doe', ''), []);
  assert.deepEqual(kit.emailGuesses('  ', 'acme.com'), []);
  assert.deepEqual(kit.emailGuesses('123 !!', 'acme.com'), []);
});

test('interviewQuestions follows the posting’s skills, level and wording', () => {
  const job = {
    title: 'Senior Data Engineer',
    company: 'Acme',
    location: 'Remote (UK)',
    insights: { skills: ['Python', 'SQL', 'Airflow', 'dbt', 'Spark', 'Kafka'] },
  };
  const flags = { check: [{ id: 'hours' }, { id: 'hats' }, { id: 'remote-limits' }] };
  const groups = kit.interviewQuestions(job, { flags, record: { level: 'old' } });
  assert.deepEqual(
    groups.map(({ id, title }) => [id, title]),
    [
      ['you', 'About you'],
      ['skills', 'Your skills'],
      ['how', 'How you work'],
      ['ask', 'Questions to ask them'],
    ],
  );
  const [you, skills, how, ask] = groups.map(({ questions }) => questions);
  assert.deepEqual(you, [
    'Walk me through your background and what led you here.',
    'Why do you want to work at Acme?',
    'What makes you a good fit for Senior Data Engineer?',
  ]);
  assert.deepEqual(skills, [
    'Tell me about a project where you used Python. What was your part?',
    'What is the hardest problem you have solved with SQL?',
    'How would you explain Airflow to someone new to it?',
    'What do people often get wrong with dbt, and how do you avoid it?',
    'How do you keep your Spark skills up to date?',
  ]);
  assert.deepEqual(how.slice(2), [
    'Tell me about a decision you disagreed with. What did you do?',
    'How have you helped a less experienced colleague grow?',
    'Describe a project you led from the first idea to the result.',
    'How do you handle pressure and deadlines that compete?',
    'How do you stay in step with a team you do not sit with?',
  ]);
  assert.deepEqual(ask.slice(3), [
    'What is the pay range for this role?',
    'Are there places or time zones I must work from?',
    'How often are evenings, weekends or on-call shifts needed?',
    'Which of the duties listed take most of the week?',
    'The posting has been open a while. How far along is the search?',
    'What are the next steps, and when should I hear back?',
  ]);
});

test('interviewQuestions fits a junior or a plain posting, and one that states its pay', () => {
  const junior = kit.interviewQuestions({ title: 'Graduate Analyst', salary: '£30,000' });
  assert.deepEqual(
    junior.map(({ id }) => id),
    ['you', 'how', 'ask'],
  );
  assert.deepEqual(junior[1].questions.slice(2), [
    'Tell me about something you had to learn quickly.',
    'Describe feedback that changed how you work.',
  ]);
  assert.deepEqual(junior[2].questions, [
    'What would a good first 90 days look like in this job?',
    'Why is the role open?',
    'Who would I work with most, and how is the team set up?',
    'What are the next steps, and when should I hear back?',
  ]);
  const plain = kit.interviewQuestions({});
  assert.deepEqual(plain[0].questions.slice(1), [
    'Why do you want to work at this company?',
    'What makes you a good fit for this role?',
  ]);
  assert.deepEqual(plain[1].questions.slice(2), [
    'Tell me about a time you worked with someone difficult. What happened?',
  ]);
  assert.equal(plain[2].questions.includes('What is the pay range for this role?'), true);
  const bySeniority = kit.interviewQuestions({
    title: 'Nurse',
    insights: { seniority: 'Director' },
  });
  assert.equal(bySeniority[1].questions.length, 5);
  const reposted = kit.interviewQuestions({ title: 'Nurse' }, { record: { reposted: true } });
  assert.match(reposted[2].questions.at(-2), /open a while/);
  const pressure = kit.interviewQuestions(
    { title: 'Nurse' },
    { flags: { check: [{ id: 'pressure' }] } },
  );
  assert.equal(
    pressure[1].questions.at(-1),
    'How do you handle pressure and deadlines that compete?',
  );
});

test('interviewQuestions treats an internship as a junior role', () => {
  const how = kit.interviewQuestions({ title: 'Marketing Internship' })[1].questions;
  assert.equal(how.includes('Tell me about something you had to learn quickly.'), true);
});

test('questionsSheet writes the questions as plain text to copy', () => {
  const job = { title: 'Staff Nurse', company: 'Acme Health' };
  const groups = [
    { title: 'About you', questions: ['Why here?', 'Why now?'] },
    { title: 'Questions to ask them', questions: ['Why is the role open?'] },
  ];
  assert.equal(
    kit.questionsSheet(job, groups),
    [
      'Interview prep: Staff Nurse at Acme Health',
      '',
      'About you',
      '- Why here?',
      '- Why now?',
      '',
      'Questions to ask them',
      '- Why is the role open?',
    ].join('\n'),
  );
  assert.equal(kit.questionsSheet({}, null), 'Interview prep');
  assert.equal(kit.questionsSheet({ company: 'Acme' }, []), 'Interview prep: Acme');
});

test('normalizeStories keeps titled stories once each, and storyText lays one out', () => {
  const stories = kit.normalizeStories([
    {
      title: ' Saved   the launch ',
      situation: 's',
      task: 't',
      action: 'a',
      result: 'r',
      extra: 1,
    },
    null,
    'story',
    { id: 'untitled', title: '' },
    { id: 'kept', title: 'Kept' },
    { id: 'kept', title: 'Same id again' },
  ]);
  assert.deepEqual(stories, [
    {
      id: 'story-1',
      title: 'Saved the launch',
      situation: 's',
      task: 't',
      action: 'a',
      result: 'r',
    },
    { id: 'kept', title: 'Kept', situation: '', task: '', action: '', result: '' },
  ]);
  const many = Array.from({ length: 45 }, (_, index) => ({
    id: `s${index}`,
    title: `Story ${index}`,
  }));
  assert.equal(kit.normalizeStories(many).length, 40);
  const long = kit.normalizeStories([{ title: 'T'.repeat(150), action: 'a'.repeat(1000) }])[0];
  assert.deepEqual([long.title.length, long.action.length], [100, 900]);
  assert.deepEqual(kit.normalizeStories({ title: 'Not a list' }), []);
  assert.equal(
    kit.storyText({
      title: 'Launch',
      situation: 'Late',
      task: '',
      action: 'Cut scope',
      result: 'Shipped',
    }),
    'Launch\nSituation: Late\nAction: Cut scope\nResult: Shipped',
  );
  assert.equal(kit.storyText({ title: 'Only a title' }), 'Only a title');
  assert.equal(kit.storyText(null), '');
});

const interview = () =>
  kit.calendarEvent({
    title: ' Interview:  Nurse, Acme; panel ',
    start: new Date(Date.UTC(2031, 5, 14, 15, 30)),
    minutes: 45,
    details: 'Bring ID, certificates.\nAsk about shifts',
    url: 'https://acme.com/jobs/1?a=1,2',
  });

function readCalendar(file) {
  assert.ok(file.endsWith('\r\n'));
  assert.doesNotMatch(file.replaceAll('\r\n', ''), /[\r\n]/);
  for (const line of file.slice(0, -2).split('\r\n')) {
    assert.ok(Buffer.byteLength(line) <= 75, line);
  }
  const lines = file.replaceAll('\r\n ', '').slice(0, -2).split('\r\n');
  const open = [];
  for (const line of lines) {
    assert.match(line, /^[A-Z-]+(?:;[A-Z-]+=[A-Z-]+)*:./);
    const [, edge, name] = /^(BEGIN|END):(.+)$/.exec(line) || [];
    if (edge === 'BEGIN') open.push(name);
    if (edge === 'END') assert.equal(open.pop(), name);
  }
  assert.deepEqual(open, []);
  return lines;
}

test('calendarEvent makes a timed event or a whole day', () => {
  const event = interview();
  assert.deepEqual(
    { ...event, start: event.start.toISOString(), end: event.end.toISOString() },
    {
      title: 'Interview: Nurse, Acme; panel',
      start: '2031-06-14T15:30:00.000Z',
      end: '2031-06-14T16:15:00.000Z',
      allDay: false,
      details: 'Bring ID, certificates. Ask about shifts',
      url: 'https://acme.com/jobs/1?a=1,2',
    },
  );
  const hour = kit.calendarEvent({ title: 'Call', start: '2031-06-14T15:30:00Z' });
  assert.equal(hour.end - hour.start, 60 * MINUTE);
  const short = kit.calendarEvent({ title: 'Call', start: '2031-06-14T15:30:00Z', minutes: 1 });
  assert.equal(short.end - short.start, 5 * MINUTE);
  const day = kit.calendarEvent({ title: 'Apply', start: new Date(2031, 5, 20, 15), allDay: true });
  assert.equal(day.allDay, true);
  assert.equal(day.end.getTime(), at(2031, 6, 21, 0));
  assert.equal(
    kit.calendarEvent({ title: 'Call', start: hour.start, url: 'javascript:alert(1)' }).url,
    '',
  );
  assert.equal(kit.calendarEvent({ title: '  ', start: hour.start }), null);
  assert.equal(kit.calendarEvent({ title: 'Call', start: 'next week' }), null);
});

test('calendarFile writes a calendar file other apps can open', () => {
  const stamp = new Date(Date.UTC(2031, 5, 1, 8, 5));
  const day = kit.calendarEvent({
    title: 'Apply: Nurse at Acme',
    start: new Date(2031, 5, 20),
    allDay: true,
  });
  const file = kit.calendarFile([interview(), null, day], stamp);
  assert.deepEqual(readCalendar(file), [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LinearBits//Job Companion//EN',
    'BEGIN:VEVENT',
    'UID:20310614T153000Z-0-InterviewNurseAcmepanel@job-companion',
    'DTSTAMP:20310601T080500Z',
    'DTSTART:20310614T153000Z',
    'DTEND:20310614T161500Z',
    'SUMMARY:Interview: Nurse\\, Acme\\; panel',
    'DESCRIPTION:Bring ID\\, certificates. Ask about shifts\\nhttps://acme.com/jobs/1?a=1\\,2',
    'URL:https://acme.com/jobs/1?a=1,2',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:20310620-1-ApplyNurseatAcme@job-companion',
    'DTSTAMP:20310601T080500Z',
    'DTSTART;VALUE=DATE:20310620',
    'DTEND;VALUE=DATE:20310621',
    'SUMMARY:Apply: Nurse at Acme',
    'END:VEVENT',
    'END:VCALENDAR',
  ]);
  assert.match(file, /\r\nDESCRIPTION:[^\r\n]{1,63}\r\n [^\r\n]+\r\nURL:/);
  assert.deepEqual(readCalendar(kit.calendarFile(day, stamp)).slice(3, 5), [
    'BEGIN:VEVENT',
    'UID:20310620-0-ApplyNurseatAcme@job-companion',
  ]);
  assert.equal(kit.calendarFile([], stamp), '');
  assert.equal(kit.calendarFile([null], stamp), '');
  assert.equal(kit.calendarFile(null, stamp), '');
});

test('calendarFile folds long lines and escapes what a calendar reads as a separator', () => {
  const details = Array.from(
    { length: 30 },
    (_, index) => `Point ${index + 1}: bring this, and that`,
  );
  const event = kit.calendarEvent({
    title: 'Panel; C:\\temp, room 2',
    start: new Date(Date.UTC(2031, 5, 14, 15, 30)),
    details: details.join('; '),
  });
  const file = kit.calendarFile(event, new Date(Date.UTC(2031, 5, 1, 8, 5)));
  const lines = readCalendar(file);
  const value = (name) => lines.find((line) => line.startsWith(`${name}:`)).slice(name.length + 1);
  assert.equal(value('SUMMARY'), 'Panel\\; C:\\\\temp\\, room 2');
  assert.equal(value('DESCRIPTION'), event.details.replaceAll(',', '\\,').replaceAll(';', '\\;'));
  assert.equal(event.details.length, 800);
  assert.doesNotMatch(value('DESCRIPTION'), /(?<!\\)[,;]/);
  const physical = file.split('\r\n');
  const start = physical.findIndex((line) => line.startsWith('DESCRIPTION:'));
  const end = physical.findIndex((line) => line === 'END:VEVENT');
  assert.ok(end - start > 10);
  assert.ok(physical.slice(start + 1, end).every((line) => line.startsWith(' ')));
  assert.equal(lines.includes('URL:'), false);
});

test('calendarFile keeps every line within 75 bytes for a title that is not Latin', () => {
  const event = kit.calendarEvent({
    title: '面接'.repeat(30),
    start: new Date(Date.UTC(2031, 5, 14, 15, 30)),
  });
  const file = kit.calendarFile(event, new Date(Date.UTC(2031, 5, 1, 8, 5)));
  const longest = Math.max(...file.split('\r\n').map((line) => Buffer.byteLength(line)));
  assert.ok(longest <= 75, `longest line is ${longest} bytes`);
});

test('calendarLink opens the same event in Google Calendar', () => {
  const link = new URL(kit.calendarLink(interview()));
  assert.equal(`${link.origin}${link.pathname}`, 'https://calendar.google.com/calendar/render');
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    action: 'TEMPLATE',
    text: 'Interview: Nurse, Acme; panel',
    dates: '20310614T153000Z/20310614T161500Z',
    details: 'Bring ID, certificates. Ask about shifts\nhttps://acme.com/jobs/1?a=1,2',
  });
  const day = kit.calendarEvent({ title: 'Apply', start: new Date(2031, 5, 20), allDay: true });
  assert.deepEqual(Object.fromEntries(new URL(kit.calendarLink(day)).searchParams), {
    action: 'TEMPLATE',
    text: 'Apply',
    dates: '20310620/20310621',
  });
  assert.equal(kit.calendarLink(null), '');
});

test('jobDates offers the closing day and the follow-up day as whole-day events', () => {
  const now = new Date(2031, 5, 10, 9);
  const job = {
    title: 'Staff Nurse',
    company: 'Acme',
    url: 'https://acme.com/jobs/1',
    validThrough: '2031-06-20',
  };
  const dates = kit.jobDates(job, { followUpAt: '2031-06-12' }, now);
  assert.deepEqual(
    dates.map(({ id, label, event }) => [id, label, event.title, event.allDay, event.url]),
    [
      ['deadline', 'Application closes', 'Apply: Staff Nurse at Acme', true, job.url],
      ['follow-up', 'Follow up', 'Follow up: Staff Nurse at Acme', true, job.url],
    ],
  );
  const lines = readCalendar(
    kit.calendarFile(
      dates.map(({ event }) => event),
      now,
    ),
  );
  assert.deepEqual(
    lines.filter((line) => /^DT(?:START|END);/.test(line)),
    [
      'DTSTART;VALUE=DATE:20310620',
      'DTEND;VALUE=DATE:20310621',
      'DTSTART;VALUE=DATE:20310612',
      'DTEND;VALUE=DATE:20310613',
    ],
  );
  assert.equal(
    new URL(kit.calendarLink(dates[0].event)).searchParams.get('dates'),
    '20310620/20310621',
  );
  const ids = (...args) => kit.jobDates(...args).map(({ id }) => id);
  assert.deepEqual(ids(job, {}, now), ['deadline']);
  assert.deepEqual(ids(job, undefined, now), ['deadline']);
  assert.deepEqual(ids({ ...job, validThrough: '2031-06-01' }, {}, now), []);
  assert.deepEqual(ids({ ...job, validThrough: 'soon' }, { followUpAt: 'later' }, now), []);
  assert.deepEqual(ids({ title: 'Nurse' }, { followUpAt: '2031-06-12' }, now), ['follow-up']);
  const fromInsights = kit.jobDates(
    { title: 'Nurse', insights: { validThrough: '2031-06-20' } },
    {},
    now,
  );
  assert.deepEqual(
    fromInsights.map(({ id, event }) => [id, event.title, event.url]),
    [['deadline', 'Apply: Nurse', '']],
  );
});

const activity = [
  { key: 'a', status: 'saved', at: iso(2031, 6, 2) },
  { key: 'a', status: 'applied', at: iso(2031, 6, 3) },
  { key: 'a', status: 'interviewing', at: iso(2031, 6, 7) },
  { key: 'b', status: 'applied', at: iso(2031, 6, 3, 11) },
  { key: 'b', status: 'offer', at: iso(2031, 6, 9, 11) },
  { key: 'c', status: 'applied', at: iso(2031, 6, 10) },
  { key: 'd', status: 'applied', at: iso(2031, 5, 20) },
  { key: 'e', status: 'saved', at: iso(2031, 6, 11) },
  { key: 'f', status: 'rejected', at: iso(2031, 6, 11) },
  { key: '', status: 'applied', at: iso(2031, 6, 11) },
  { key: 'g', status: 'applied', at: 'not a date' },
  null,
];

test('searchStats counts applications a week, how far jobs got and how long replies took', () => {
  const now = at(2031, 6, 11, 15);
  const stats = kit.searchStats(activity, now);
  assert.equal(stats.weeks.length, 8);
  assert.deepEqual(
    stats.weeks.map(({ count }) => count),
    [0, 0, 0, 0, 1, 0, 2, 1],
  );
  assert.deepEqual(
    stats.weeks.map(({ current }) => current),
    [false, false, false, false, false, false, false, true],
  );
  assert.ok(stats.weeks.every(({ start }) => new Date(start).getDay() === 1));
  assert.ok(stats.weeks.every(({ label }) => typeof label === 'string' && label.length > 0));
  assert.deepEqual(
    stats.weeks.slice(-2).map(({ start }) => start),
    [at(2031, 6, 2, 0), at(2031, 6, 9, 0)],
  );
  assert.equal(stats.weeks[0].start, at(2031, 4, 21, 0));
  assert.deepEqual(stats.funnel, [
    { stage: 'saved', count: 5 },
    { stage: 'applied', count: 4 },
    { stage: 'interviewing', count: 2 },
    { stage: 'offer', count: 1 },
  ]);
  assert.deepEqual(
    {
      most: stats.most,
      applied: stats.applied,
      replyRate: stats.replyRate,
      replyDays: stats.replyDays,
      bestDay: stats.bestDay,
      perWeek: stats.perWeek,
      empty: stats.empty,
    },
    {
      most: 2,
      applied: 4,
      replyRate: 50,
      replyDays: 5,
      bestDay: 'Tuesday',
      perWeek: 1.3,
      empty: false,
    },
  );
});

test('searchStats holds back rates it cannot yet know, and reads an empty log', () => {
  const now = at(2031, 6, 11, 15);
  const few = kit.searchStats(activity.slice(0, 5), now);
  assert.deepEqual([few.applied, few.replyRate, few.replyDays, few.bestDay], [2, null, 5, '']);
  const early = [
    { key: 'a', status: 'applied', at: iso(2031, 6, 5) },
    { key: 'a', status: 'applied', at: iso(2031, 6, 3) },
    { key: 'a', status: 'interviewing', at: iso(2031, 6, 4) },
  ];
  assert.equal(kit.searchStats(early, now).replyDays, 1);
  for (const log of [[], null, [{ key: 'a', status: 'rejected', at: iso(2031, 6, 3) }]]) {
    const stats = kit.searchStats(log, now);
    assert.deepEqual(
      {
        counts: stats.weeks.map(({ count }) => count),
        most: stats.most,
        funnel: stats.funnel.map(({ count }) => count),
        applied: stats.applied,
        replyRate: stats.replyRate,
        replyDays: stats.replyDays,
        bestDay: stats.bestDay,
        perWeek: stats.perWeek,
        empty: stats.empty,
      },
      {
        counts: [0, 0, 0, 0, 0, 0, 0, 0],
        most: 1,
        funnel: [0, 0, 0, 0],
        applied: 0,
        replyRate: null,
        replyDays: null,
        bestDay: '',
        perWeek: 0,
        empty: true,
      },
    );
  }
});

test('quietApplications lists applications with no change for a while, oldest first', () => {
  const now = at(2031, 6, 30, 15);
  const items = [
    {
      id: 1,
      title: 'Staff Nurse',
      company: 'Acme',
      url: 'https://acme.com/jobs/1',
      status: 'applied',
      at: iso(2031, 5, 20, 15),
    },
    { id: 2, title: '', status: 'applied', at: iso(2031, 4, 21, 15) },
    { id: 3, title: 'Too recent', status: 'applied', at: iso(2031, 6, 20) },
    { id: 4, title: 'Moved on', status: 'interviewing', at: iso(2031, 4, 1) },
    { id: 5, title: 'No date', status: 'applied', at: 'unknown' },
    {
      applicationId: 'x6',
      title: 'Chef',
      status: 'applied',
      updatedAt: iso(2031, 6, 9, 15),
      canonicalUrl: 'https://beta.org/jobs/6',
    },
    null,
  ];
  assert.deepEqual(kit.quietApplications(items, { days: 21 }, now), [
    {
      id: '2',
      title: 'Untitled role',
      company: '',
      url: '',
      status: 'applied',
      at: at(2031, 4, 21, 15),
      days: 70,
    },
    {
      id: '1',
      title: 'Staff Nurse',
      company: 'Acme',
      url: 'https://acme.com/jobs/1',
      status: 'applied',
      at: at(2031, 5, 20, 15),
      days: 41,
    },
    {
      id: 'x6',
      title: 'Chef',
      company: '',
      url: 'https://beta.org/jobs/6',
      status: 'applied',
      at: at(2031, 6, 9, 15),
      days: 21,
    },
  ]);
  const ids = (options) => kit.quietApplications(items, options, now).map(({ id }) => id);
  assert.deepEqual(ids(undefined), ['2', '1', 'x6']);
  assert.deepEqual(ids({ days: 22 }), ['2', '1']);
  assert.deepEqual(ids({ days: 60 }), ['2']);
  assert.deepEqual(kit.quietApplications(null, {}, now), []);
});

test('startSprint sets the length and the target within sensible bounds', () => {
  const now = at(2031, 6, 10, 9);
  assert.deepEqual(kit.startSprint({ minutes: 30, target: 2 }, now), {
    startedAt: now,
    minutes: 30,
    target: 2,
    endsAt: now + 30 * MINUTE,
  });
  const usual = { startedAt: now, minutes: 25, target: 3, endsAt: now + 25 * MINUTE };
  assert.deepEqual(kit.startSprint(undefined, now), usual);
  assert.deepEqual(kit.startSprint({ minutes: 4, target: 0 }, now), usual);
  assert.deepEqual(kit.startSprint({ minutes: 181, target: 51 }, now), usual);
  assert.deepEqual(kit.startSprint({ minutes: 'soon', target: 'many' }, now), usual);
  const edges = kit.startSprint({ minutes: '180', target: 50 }, now);
  assert.deepEqual([edges.minutes, edges.target, edges.endsAt], [180, 50, now + 180 * MINUTE]);
  assert.equal(kit.normalizeSprint(null), null);
  assert.equal(kit.normalizeSprint({ startedAt: 0, minutes: 25 }), null);
  assert.equal(kit.normalizeSprint({ startedAt: 'now' }), null);
  assert.equal(kit.normalizeSprint({ startedAt: now, endsAt: 1 }).endsAt, now + 25 * MINUTE);
});

test('sprintProgress shows the time left and the applications sent since the start', () => {
  const now = at(2031, 6, 10, 9);
  const sprint = kit.startSprint({ minutes: 30, target: 2 }, now);
  const sent = (...minutes) =>
    minutes.map((minute) => ({
      status: 'applied',
      at: new Date(now + minute * MINUTE).toISOString(),
    }));
  const log = [...sent(-1, 1), { status: 'saved', at: new Date(now + MINUTE).toISOString() }];
  const running = kit.sprintProgress(sprint, log, now + 10 * MINUTE + 500);
  assert.deepEqual(
    { ...running, part: Math.round(running.part * 1000) },
    {
      on: true,
      running: true,
      sent: 1,
      target: 2,
      reached: false,
      clock: '20:00',
      endsAt: now + 30 * MINUTE,
      part: 334,
      label: '20:00 left · 1 of 2 sent',
    },
  );
  assert.equal(kit.sprintProgress(sprint, log, now).clock, '30:00');
  assert.equal(kit.sprintProgress(sprint, log, now + 30 * MINUTE - 4_200).clock, '0:05');
  const over = kit.sprintProgress(sprint, sent(1, 30, 31), now + 31 * MINUTE);
  assert.deepEqual(
    [over.running, over.sent, over.reached, over.clock, over.part, over.label],
    [false, 2, true, '0:00', 1, 'Sprint over · 2 of 2 sent'],
  );
  const off = { on: false, running: false, sent: 0, target: 0, clock: '', label: '' };
  assert.deepEqual(kit.sprintProgress(null, log, now), off);
  assert.deepEqual(kit.sprintProgress({ minutes: 30 }, log, now), off);
  assert.equal(kit.sprintProgress(sprint, null, now).sent, 0);
});

test('payTable turns one amount into every period', () => {
  const hourly = kit.payTable(50, 'hour');
  assert.deepEqual(Object.keys(hourly), ['hour', 'day', 'week', 'month', 'year']);
  assert.deepEqual(
    [hourly.hour, hourly.day, hourly.week, Math.round(hourly.month * 100), hourly.year],
    [50, 400, 2000, 866_667, 104_000],
  );
  const partTime = kit.payTable(52_000, 'year', { hoursPerWeek: 20, weeksPerYear: 48 });
  assert.deepEqual(
    Object.values(partTime).map((amount) => Math.round(amount * 100) / 100),
    [54.17, 216.67, 1083.33, 4333.33, 52_000],
  );
  assert.equal(kit.payTable('3000', 'month').year, 36_000);
  assert.equal(kit.payTable(400, 'day').week, 2000);
  assert.equal(kit.payTable(2000, 'week').hour, 50);
  assert.equal(kit.payTable(8320, 'year', { hoursPerWeek: 200 }).hour, 2);
  assert.equal(kit.payTable(2080, 'year', { hoursPerWeek: 0, weeksPerYear: 0 }).hour, 1);
  assert.deepEqual(kit.PAY_UNITS, ['hour', 'day', 'week', 'month', 'year']);
  for (const [amount, unit] of [
    [0, 'hour'],
    [-5, 'hour'],
    ['lots', 'year'],
    [10, 'fortnight'],
    [10, undefined],
  ]) {
    assert.equal(kit.payTable(amount, unit), null);
  }
});

test('money shows pence only for small amounts, and a currency only when it is a code', () => {
  const format = (value, digits, currency) =>
    new Intl.NumberFormat(undefined, {
      ...(currency ? { style: 'currency', currency } : {}),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  assert.equal(kit.money(104_000, 'USD'), format(104_000, 0, 'USD'));
  assert.equal(kit.money(52.5, 'gbp'), format(52.5, 2, 'GBP'));
  assert.equal(kit.money(99.5), format(99.5, 2));
  assert.equal(kit.money(100), format(100, 0));
  assert.equal(kit.money(1234.4, 'US'), format(1234.4, 0));
  assert.equal(kit.money('2000', ''), format(2000, 0));
  assert.equal(kit.money('lots', 'USD'), '');
  assert.equal(kit.money(undefined), '');
});

test('payFromJob starts from the posting’s lowest figure and its period', () => {
  const from = (salary) => kit.payFromJob({ insights: { salary } });
  assert.deepEqual(from({ min: 40_000, max: 50_000, currency: 'gbp', unit: 'year' }), {
    amount: 40_000,
    max: 50_000,
    unit: 'year',
    currency: 'GBP',
  });
  assert.deepEqual(from({ value: 25, min: null, max: null, unit: 'Hour', currency: 'usd' }), {
    amount: 25,
    max: null,
    unit: 'hour',
    currency: 'USD',
  });
  assert.deepEqual(from({ value: null, min: null, max: 120_000, unit: '', currency: '' }), {
    amount: 120_000,
    max: null,
    unit: 'year',
    currency: '',
  });
  assert.equal(from({ min: 10, unit: 'fortnight' }), null);
  assert.equal(from({ display: 'Competitive', value: null, min: null, max: null }), null);
  assert.equal(kit.payFromJob({ salary: '£40,000' }), null);
  assert.equal(kit.payFromJob(null), null);
});

test('normalizeSnippets keeps named snippets with text, once each', () => {
  assert.deepEqual(
    kit.normalizeSnippets([
      { name: ' Say   hi ', text: '  Hello {name}\n\nBye  ' },
      { id: 'empty', name: 'No text', text: '   ' },
      { id: 'unnamed', name: '', text: 'Text' },
      'snippet',
      { id: 'pay', name: 'Pay', text: 'Range?' },
      { id: 'pay', name: 'Pay again', text: 'Range again?' },
    ]),
    [
      { id: 'snippet-1', name: 'Say hi', text: 'Hello {name}\n\nBye' },
      { id: 'pay', name: 'Pay', text: 'Range?' },
    ],
  );
  const many = Array.from({ length: 35 }, (_, index) => ({
    id: `s${index}`,
    name: 'N',
    text: 'T',
  }));
  assert.equal(kit.normalizeSnippets(many).length, 30);
  assert.equal(
    kit.normalizeSnippets([{ name: 'Long', text: 'x'.repeat(2500) }])[0].text.length,
    2000,
  );
  assert.deepEqual(kit.normalizeSnippets(null), []);
  const defaults = kit.normalizeSnippets(kit.DEFAULT_SNIPPETS);
  assert.deepEqual(defaults, [...kit.DEFAULT_SNIPPETS]);
  assert.deepEqual(
    defaults.map(({ id }) => id),
    ['follow-up', 'thank-you', 'referral', 'pay'],
  );
});

test('snippetValues takes its words from the job on the page and the member’s profile', () => {
  const now = new Date(2031, 5, 12, 12);
  const job = {
    company: 'Acme Health',
    title: 'Staff Nurse',
    source: 'linkedin',
    contacts: [{ name: 'Sam  Smith' }, { name: 'Lee Jones' }],
    insights: { skills: ['Triage', 'IV therapy', 'Charting', 'Rostering'] },
  };
  assert.deepEqual(kit.snippetValues(job, { fullName: 'Jane Mary Doe' }, now), {
    company: 'Acme Health',
    role: 'Staff Nurse',
    recruiter: 'Sam',
    name: 'Jane Mary Doe',
    firstName: 'Jane',
    skills: 'Triage, IV therapy, Charting',
    site: 'linkedin',
    today: now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
  });
  assert.equal(
    kit.snippetValues(job, { name: 'J. Doe', fullName: 'Jane Doe' }, now).name,
    'J. Doe',
  );
  const bare = kit.snippetValues(null, null, now);
  assert.deepEqual(
    { ...bare, today: '' },
    {
      company: '',
      role: '',
      recruiter: '',
      name: '',
      firstName: '',
      skills: '',
      site: '',
      today: '',
    },
  );
});

test('snippetValues does not greet the page’s stand-in contact name', () => {
  const job = { contacts: [{ name: 'Hiring Team', role: 'Recruiting / Hiring Team' }] };
  assert.equal(kit.snippetValues(job, null, new Date(2031, 5, 12, 12)).recruiter, '');
});

test('fillSnippet fills the words it has and names the ones it is missing', () => {
  const values = { recruiter: '', name: 'Jane', role: 'Staff Nurse', company: '' };
  assert.deepEqual(
    kit.fillSnippet(
      'Hi {recruiter}, I am {name}. {unknown} {role} at {company}. {recruiter}',
      values,
    ),
    {
      text: 'Hi {recruiter}, I am Jane. {unknown} Staff Nurse at {company}. {recruiter}',
      missing: ['recruiter', 'company'],
    },
  );
  assert.deepEqual(kit.fillSnippet('{name} {name} { name } {NAME} {toString}', values), {
    text: 'Jane Jane { name } {NAME} {toString}',
    missing: [],
  });
  assert.deepEqual(kit.fillSnippet('{name}', null), { text: '{name}', missing: [] });
  assert.deepEqual(kit.fillSnippet(null, values), { text: '', missing: [] });
  const job = { title: 'Staff Nurse', company: 'Acme Health', contacts: [{ name: 'Sam Smith' }] };
  const filled = kit.fillSnippet(
    kit.DEFAULT_SNIPPETS[0].text,
    kit.snippetValues(job, { fullName: 'Jane Doe' }, new Date(2031, 5, 12, 12)),
  );
  assert.deepEqual(filled.missing, []);
  assert.match(filled.text, /^Hi Sam,\n\nI applied for the Staff Nurse role at Acme Health and /);
  assert.match(filled.text, /\n\nThank you,\nJane Doe$/);
});

test('normalizeToolPrefs fills in the usual choices and keeps valid ones', () => {
  const usual = {
    history: true,
    discreet: false,
    zone: '',
    dayStart: 9,
    dayEnd: 17,
    words: [],
    steps: [...kit.DEFAULT_STEPS],
    school: '',
    quietDays: 21,
    hoursPerWeek: 40,
    board: { on: false, mode: 'dim', applied: true, opened: false, skipped: true, words: true },
  };
  assert.deepEqual(kit.normalizeToolPrefs(), usual);
  assert.deepEqual(kit.normalizeToolPrefs('prefs'), usual);
  assert.deepEqual(kit.normalizeToolPrefs({ board: 'on', quietDays: 6, hoursPerWeek: 81 }), usual);
  assert.deepEqual(
    kit.normalizeToolPrefs({ board: { on: 1, mode: 'blur' }, quietDays: 121 }),
    usual,
  );
  assert.deepEqual(
    kit.normalizeToolPrefs({
      history: false,
      words: 'Clearance, night shift',
      steps: ['One', 'one', 'Two'],
      school: ' University of  Leeds ',
      quietDays: '30',
      hoursPerWeek: 30,
      board: { on: true, mode: 'hide', applied: false, opened: true, skipped: false, words: false },
      extra: true,
    }),
    {
      history: false,
      discreet: false,
      zone: '',
      dayStart: 9,
      dayEnd: 17,
      words: ['clearance', 'night shift'],
      steps: ['One', 'Two'],
      school: 'University of Leeds',
      quietDays: 30,
      hoursPerWeek: 30,
      board: { on: true, mode: 'hide', applied: false, opened: true, skipped: false, words: false },
    },
  );
  const edges = kit.normalizeToolPrefs({ quietDays: 7, hoursPerWeek: 1 });
  assert.deepEqual([edges.quietDays, edges.hoursPerWeek], [7, 1]);
});

test('boardVerdict gives the strongest reason to mark a listed job, or none', () => {
  const prefs = kit.normalizeToolPrefs({ words: ['senior'], board: { on: true, opened: true } });
  const verdict = (title, facts, use = prefs) =>
    kit.boardVerdict({ title }, { prefs: use, ...facts });
  assert.deepEqual(verdict('Nurse', { status: 'applied' }), { mode: 'dim', why: 'Applied' });
  assert.deepEqual(verdict('Nurse', { status: 'interviewing' }), { mode: 'dim', why: 'Applied' });
  assert.deepEqual(verdict('Nurse', { status: 'saved', skipped: true }), {
    mode: 'dim',
    why: 'A company you skip',
  });
  assert.deepEqual(verdict('Senior Nurse', { status: 'untracked' }), {
    mode: 'dim',
    why: 'Has “senior”',
  });
  assert.deepEqual(verdict('Nurse', { opened: true }), { mode: 'dim', why: 'Opened before' });
  assert.equal(verdict('Nurse', {}), null);
  assert.equal(verdict('Nurse', { status: 'saved' }), null);
  assert.equal(verdict('Nurse', { status: 'tentative' }), null);
  assert.equal(verdict('Seniority Analyst', {}), null);
  const all = { status: 'applied', opened: true, skipped: true };
  assert.equal(verdict('Senior Nurse', all).why, 'Applied');
  assert.equal(verdict('Senior Nurse', { ...all, status: '' }).why, 'A company you skip');
  assert.equal(verdict('Senior Nurse', { opened: true }).why, 'Has “senior”');
  const off = kit.normalizeToolPrefs({ words: ['senior'] });
  assert.equal(verdict('Senior Nurse', all, off), null);
  assert.equal(kit.boardVerdict({ title: 'Senior Nurse' }), null);
  const narrow = kit.normalizeToolPrefs({
    words: ['senior'],
    board: { on: true, mode: 'hide', applied: false, skipped: false, words: false },
  });
  assert.equal(verdict('Senior Nurse', { status: 'applied', skipped: true }, narrow), null);
  assert.deepEqual(
    verdict('Senior Nurse', all, { ...narrow, board: { ...narrow.board, opened: true } }),
    {
      mode: 'hide',
      why: 'Opened before',
    },
  );
});

test('makeBackup and readBackup carry the kept data out and back in', () => {
  const stored = {
    history: [{ url: 'https://acme.com/jobs/1', title: 'Staff Nurse' }],
    prefs: { history: false },
    goal: 5,
    note: 'text',
    cleared: null,
    connection: { token: 'secret' },
  };
  const keys = ['history', 'prefs', 'goal', 'note', 'cleared', 'missing'];
  const now = new Date(Date.UTC(2031, 5, 12, 8));
  const text = kit.makeBackup(stored, { keys, version: '0.10.0', now });
  assert.deepEqual(JSON.parse(text), {
    app: 'job-companion',
    format: 1,
    version: '0.10.0',
    savedAt: '2031-06-12T08:00:00.000Z',
    data: { history: stored.history, prefs: stored.prefs, goal: 5, note: 'text' },
  });
  assert.equal(text.includes('secret'), false);
  assert.deepEqual(kit.readBackup(text, { keys }), {
    ok: true,
    data: { history: stored.history, prefs: stored.prefs, goal: 5 },
    savedAt: '2031-06-12T08:00:00.000Z',
    version: '0.10.0',
    parts: 3,
  });
  const fewer = kit.readBackup(text, { keys: ['prefs'] });
  assert.deepEqual([fewer.data, fewer.parts], [{ prefs: stored.prefs }, 1]);
  assert.deepEqual(kit.readBackup(text).data, {});
  assert.deepEqual(JSON.parse(kit.makeBackup(stored, { now })).data, {});
  assert.deepEqual(JSON.parse(kit.makeBackup(null, { keys, now })).data, {});
});

test('readBackup turns away files that are not a Companion backup', () => {
  const keys = ['history'];
  const file = (value) => kit.readBackup(JSON.stringify(value), { keys });
  const notOurs = { ok: false, error: 'That file is not a Companion backup.' };
  assert.deepEqual(kit.readBackup('', { keys }), { ok: false, error: 'That file is empty.' });
  assert.deepEqual(kit.readBackup('  \n ', { keys }), { ok: false, error: 'That file is empty.' });
  assert.deepEqual(kit.readBackup('{"app":"job-companion",', { keys }), notOurs);
  assert.deepEqual(kit.readBackup('title,company\nNurse,Acme', { keys }), notOurs);
  assert.deepEqual(file({ app: 'other-app', format: 1, data: { history: [] } }), notOurs);
  assert.deepEqual(file({ format: 1, data: { history: [] } }), notOurs);
  assert.deepEqual(file({ app: 'job-companion', format: 1, data: [] }), notOurs);
  assert.deepEqual(file({ app: 'job-companion', format: 1 }), notOurs);
  assert.deepEqual(file([{ app: 'job-companion' }]), notOurs);
  assert.deepEqual(file({ app: 'job-companion', format: 2, data: { history: [] } }), {
    ok: false,
    error: 'This backup was made by a newer Companion. Update the extension first.',
  });
  assert.deepEqual(
    kit.readBackup(`{"app":"job-companion","pad":"${'x'.repeat(4_000_000)}"}`, { keys }),
    {
      ok: false,
      error: 'That file is too large to be a Companion backup.',
    },
  );
  const odd = file({
    app: 'job-companion',
    format: 1,
    version: 'v'.repeat(40),
    savedAt: 'yesterday',
    data: { history: [], linearJobSettings: { connectionToken: 'x' }, __proto__: { a: 1 } },
  });
  assert.deepEqual(odd, {
    ok: true,
    data: { history: [] },
    savedAt: '',
    version: 'v'.repeat(20),
    parts: 1,
  });
});

test('names in other alphabets keep their own checklist steps, history and search', () => {
  const visit = (company, title, at) => ({ url: `https://jobs.test/${at}`, title, company, lastAt: at, firstAt: at, count: 1 });
  const now = Date.now();
  const history = kit.normalizeHistory([visit('楽天', '看護師', now), visit('ソニー', '料理人', now - 1000)]);
  assert.equal(kit.searchHistory(history, { query: 'ソニー' }).length, 1);
  assert.deepEqual(kit.postingRecord(history, { canonicalUrl: `https://jobs.test/${now}`, title: '看護師', company: '楽天' }).lines.filter((line) => /other/i.test(line)), []);
});
