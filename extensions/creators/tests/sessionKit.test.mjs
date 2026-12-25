import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIMITS,
  addMark,
  addStep,
  addVisit,
  buildChapters,
  chaptersText,
  clockLabel,
  elapsedOf,
  linksText,
  newSession,
  normalizeHistory,
  normalizeRunSheet,
  normalizeSession,
  pageOf,
  pauseClock,
  runIndexOf,
  runSheetFrom,
  showNotes,
  startClock,
  stepsText,
  summarize,
  worthKeeping,
} from '../public/session-kit.js';

const T0 = 1_700_000_000_000;
const running = (at = T0) => startClock(newSession(at), at);
const tab = (url, title = 'Page') => ({ url, title });

test('the clock label reads as a video timestamp', () => {
  assert.equal(clockLabel(0), '0:00');
  assert.equal(clockLabel(75_000), '1:15');
  assert.equal(clockLabel(3_723_000), '1:02:03');
  assert.equal(clockLabel(-5), '0:00');
  assert.equal(clockLabel(Number.NaN), '0:00');
});

test('the take clock banks time across pauses', () => {
  let session = running();
  assert.equal(elapsedOf(session, T0 + 4000), 4000);
  session = pauseClock(session, T0 + 4000);
  assert.equal(session.running, false);
  assert.equal(elapsedOf(session, T0 + 60_000), 4000);
  session = startClock(session, T0 + 60_000);
  assert.equal(elapsedOf(session, T0 + 61_500), 5500);
  assert.equal(session.startedAt, T0, 'the session still began at the first start');
  assert.equal(startClock(session, T0 + 99_000), session, 'starting twice changes nothing');
});

test('only real web pages are listed, without tracking or sign-in details', () => {
  assert.deepEqual(pageOf('https://example.com/a?utm_source=x&id=7&fbclid=abc#part'), {
    url: 'https://example.com/a?id=7',
    host: 'example.com',
    path: '/a?id=7',
  });
  for (const bad of [
    'chrome://extensions',
    'chrome-extension://abc/dock.html',
    'file:///Users/me/secret.txt',
    'about:blank',
    'javascript:alert(1)',
    'https://user:pass@example.com/',
    'not a url',
    undefined,
  ])
    assert.equal(pageOf(bad), null, String(bad));
});

test('a visit is timed from the clock, and the page already in front is not listed twice', () => {
  let session = running();
  session = addVisit(session, tab('https://example.com/', 'Home'), T0 + 1000);
  session = addVisit(session, tab('https://example.com/#top', 'Home'), T0 + 2000);
  assert.equal(session.visits.length, 1);
  session = addVisit(session, tab('https://example.com/', 'Home · loaded'), T0 + 3000);
  assert.deepEqual(session.visits, [
    { at: 1000, url: 'https://example.com/', host: 'example.com', title: 'Home · loaded' },
  ]);
  session = addVisit(session, tab('https://example.com/pricing', ''), T0 + 9000);
  assert.equal(session.visits[1].title, 'example.com', 'a page with no title is named by its host');
  assert.equal(session.visits[1].at, 9000);
  assert.equal(addVisit(session, tab('chrome://settings'), T0 + 9500), session);
});

test('the visit list keeps the newest pages when it is full', () => {
  let session = running();
  for (let index = 0; index < LIMITS.visits + 5; index += 1)
    session = addVisit(session, tab(`https://example.com/${index}`), T0 + index);
  assert.equal(session.visits.length, LIMITS.visits);
  assert.equal(session.visits.at(-1).url, `https://example.com/${LIMITS.visits + 4}`);
});

test('marks are named, numbered and kept apart by kind', () => {
  let session = running();
  session = addMark(session, { kind: 'chapter', label: '' }, T0 + 12_000);
  session = addMark(session, { kind: 'retake' }, T0 + 13_000);
  session = addMark(session, { kind: 'chapter', label: '  The   hash map ' }, T0 + 40_000);
  session = addMark(session, { kind: 'good' }, T0 + 41_000);
  assert.deepEqual(
    session.marks.map((mark) => [mark.at, mark.kind, mark.label]),
    [
      [12_000, 'chapter', 'Chapter 1'],
      [13_000, 'retake', 'Retake'],
      [40_000, 'chapter', 'The hash map'],
      [41_000, 'good', 'Good take'],
    ],
  );
  assert.equal(new Set(session.marks.map((mark) => mark.id)).size, 4, 'every mark has its own id');
  assert.equal(addMark(session, { kind: 'bogus' }, T0), session);
});

test('chapters open at 0:00, fold when too close, and say what YouTube still needs', () => {
  let session = running();
  for (const [at, label] of [
    [15_000, 'Setup'],
    [19_000, 'Too soon'],
    [80_000, 'The trick'],
  ])
    session = addMark(session, { kind: 'chapter', label }, T0 + at);
  const built = buildChapters(session);
  assert.equal(chaptersText(built.items), '0:00 Intro\n0:15 Setup\n1:20 The trick');
  assert.deepEqual(built.problems, [
    '1 chapter was less than 10 seconds after the one before and was folded into it.',
  ]);

  const early = buildChapters(addMark(running(), { kind: 'chapter', label: 'Hello' }, T0 + 3000));
  assert.equal(
    chaptersText(early.items),
    '0:00 Hello',
    'a chapter in the first seconds is the opening',
  );
  assert.match(early.problems[0], /Mark 2 more/);
  assert.equal(chaptersText(buildChapters(running()).items), '0:00 Intro');
});

test('pages can stand in as chapters, and a mark names the moment over the page', () => {
  let session = running();
  session = addVisit(session, tab('https://example.com/', 'Home'), T0);
  session = addVisit(session, tab('https://example.com/pricing', 'Pricing'), T0 + 30_000);
  session = addMark(session, { kind: 'chapter', label: 'What it costs' }, T0 + 33_000);
  session = addVisit(session, tab('https://example.com/docs', 'Docs'), T0 + 70_000);
  assert.equal(chaptersText(buildChapters(session).items), '0:00 Intro\n0:33 What it costs');
  assert.equal(
    chaptersText(buildChapters(session, { usePages: true }).items),
    '0:00 Home\n0:30 What it costs\n1:10 Docs',
  );
});

test('the description has an opening line, chapters, each link once and a closing line', () => {
  let session = running();
  session = addVisit(session, tab('https://example.com/', 'Home'), T0);
  session = addVisit(session, tab('https://example.com/pricing', 'Pricing'), T0 + 30_000);
  session = addVisit(session, tab('https://example.com/', 'Home'), T0 + 60_000);
  assert.equal(
    linksText(session.visits),
    'Home: https://example.com/\nPricing: https://example.com/pricing',
  );
  assert.equal(
    showNotes(session, { usePages: true, intro: 'Hello\r\n\n\n\nthere', outro: ' Bye ' }),
    'Hello\n\nthere\n\nChapters\n0:00 Home\n0:30 Pricing\n1:00 Home\n\nLinks\nHome: https://example.com/\nPricing: https://example.com/pricing\n\nBye',
  );
  assert.equal(
    showNotes(session),
    'Links\nHome: https://example.com/\nPricing: https://example.com/pricing',
    'fewer than three chapters are left out, because YouTube would ignore them',
  );
  assert.equal(showNotes(running()), '');
});

test('steps are numbered, and the same step twice in a row is noted once', () => {
  let session = running();
  session = addStep(session, 'Click “Create project”', T0 + 1000);
  session = addStep(session, 'Click “Create project”', T0 + 1500);
  session = addStep(session, '   ', T0 + 1600);
  session = addStep(session, 'Fill in “Name”', T0 + 2000);
  assert.equal(stepsText(session.steps), '1. Click “Create project”\n2. Fill in “Name”');
});

test('a session is worth keeping once something happened in it', () => {
  const idle = newSession(T0);
  assert.equal(worthKeeping(idle, T0 + 99_000), false);
  assert.equal(worthKeeping(running(), T0 + 4000), false);
  assert.equal(worthKeeping(running(), T0 + 5000), true);
  assert.equal(worthKeeping(addMark(idle, { kind: 'chapter' }, T0), T0), true);
  const summary = summarize(
    addVisit(
      addMark(running(), { kind: 'good' }, T0 + 1000),
      tab('https://example.com/'),
      T0 + 2000,
    ),
    T0 + 8000,
  );
  assert.deepEqual(
    {
      duration: summary.duration,
      pages: summary.pages,
      chapters: summary.chapters,
      good: summary.good,
    },
    { duration: 8000, pages: 1, chapters: 0, good: 1 },
  );
});

test('stored sessions are read back as untrusted data', () => {
  assert.equal(normalizeSession(null), null);
  assert.equal(normalizeSession({ id: 7 }), null);
  const session = normalizeSession({
    id: 'ses_1',
    title: 'x'.repeat(500),
    startedAt: T0,
    running: 'yes',
    banked: -50,
    planned: 300,
    visits: [
      { at: 5, url: 'https://example.com/?utm_source=a', title: 'Home' },
      { at: 6, url: 'javascript:alert(1)', title: 'Bad' },
      'nope',
    ],
    marks: [
      { id: 1, at: 3, kind: 'chapter', label: 'One' },
      { id: 2, at: 3, kind: 'evil', label: 'Two' },
      { id: 3, at: 3, kind: 'chapter', label: '' },
    ],
    steps: [
      { at: 1, text: 'Click “Go”' },
      { at: 1, text: 7 },
    ],
    extra: '<script>',
  });
  assert.equal(session.title.length, LIMITS.title);
  assert.equal(session.running, false);
  assert.equal(session.banked, 0);
  assert.deepEqual(session.visits, [
    { at: 5, url: 'https://example.com/', host: 'example.com', title: 'Home' },
  ]);
  assert.deepEqual(session.marks, [{ id: 1, at: 3, kind: 'chapter', label: 'One' }]);
  assert.deepEqual(session.steps, [{ at: 1, text: 'Click “Go”' }]);
  assert.equal('extra' in session, false);
  assert.equal(normalizeHistory('nope').length, 0);
  assert.equal(
    normalizeHistory(Array.from({ length: 50 }, (_, index) => ({ id: `ses_${index}` }))).length,
    LIMITS.history,
  );
});

test('a run sheet holds each page once and finds the page in front', () => {
  const sheet = normalizeRunSheet([
    { id: 'a', url: 'https://example.com/?gclid=1', title: 'Home', cue: ' Say   hello ' },
    { id: 'a', url: 'https://example.com/two', title: 'Dupe id' },
    { id: 'b', url: 'ftp://example.com/', title: 'Not the web' },
    { id: 'c', url: 'https://example.com/pricing' },
  ]);
  assert.deepEqual(sheet, [
    { id: 'a', url: 'https://example.com/', host: 'example.com', title: 'Home', cue: 'Say hello' },
    {
      id: 'c',
      url: 'https://example.com/pricing',
      host: 'example.com',
      title: 'example.com',
      cue: '',
    },
  ]);
  assert.equal(runIndexOf(sheet, 'https://example.com/pricing#plans'), 1);
  assert.equal(runIndexOf(sheet, 'https://example.com/other'), -1);
  const made = runSheetFrom(
    [
      { at: 0, url: 'https://example.com/', host: 'example.com', title: 'Home' },
      { at: 9, url: 'https://example.com/', host: 'example.com', title: 'Home' },
      { at: 12, url: 'https://example.com/docs', host: 'example.com', title: 'Docs' },
    ],
    T0,
  );
  assert.deepEqual(
    made.map((item) => item.title),
    ['Home', 'Docs'],
  );
  assert.equal(normalizeRunSheet(made).length, 2, 'a made run sheet survives being stored');
});
