// A recording session, as plain data: the take clock, the pages shown, chapter marks, and the
// text a creator pastes under the video. Nothing here touches Chrome, so it runs in tests.

export const LIMITS = {
  visits: 200,
  marks: 120,
  steps: 200,
  history: 30,
  runSheet: 40,
  title: 120,
  cue: 200,
  notes: 600,
  snippet: 4000,
};

/** YouTube shows chapters only from 0:00, with three or more, each at least ten seconds long. */
export const CHAPTER_MIN_GAP_MS = 10_000;
export const CHAPTER_MIN_COUNT = 3;

const TRACKING =
  /^(utm_\w+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|gad_source|gad_campaignid|msclkid|yclid|twclid|ttclid|li_fat_id|mc_eid|mc_cid|mkt_tok|igshid|ref_src|srsltid|_hsenc|_hsmi|_gl|_ga)$/i;
// Query keys that carry a sign-in or a signature. A link under a video must never hold one.
const SECRET =
  /^(.*[_-]?token|auth|authorization|jwt|code|key|(api|access)[_-]?key|sig|signature|(client[_-]?)?secret|sid|session[_-]?id|credentials?|password|passwd|pwd|otp|x-amz-.+|x-goog-.+)$/i;
const MAX_URL = 600;
// A page passed in under two seconds was a redirect. An address that only changes its query
// within ten seconds is one page being typed into or filtered, not a new page each time.
const PASSING_MS = 2000;
const SAME_PAGE_MS = 10_000;
const MARK_KINDS = ['chapter', 'good', 'retake'];

export const cleanText = (value, max) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

const wholeMs = (value) => (Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);

/** `75_000` → `1:15`; an hour or more → `1:02:03`. */
export function clockLabel(ms) {
  const total = Math.floor(wholeMs(ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/**
 * A page worth listing under a video: http or https, no sign-in details, no fragment and no
 * tracking parameters. Anything else is not logged at all.
 */
export function pageOf(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()])
    if (TRACKING.test(key) || SECRET.test(key)) url.searchParams.delete(key);
  // A cut address is a different address, so one that is too long loses its query instead.
  const short = url.href.length <= MAX_URL ? url : new URL(`${url.origin}${url.pathname}`);
  if (short.href.length > MAX_URL) return null;
  return {
    url: short.href,
    host: short.host,
    path: `${short.pathname}${short.search}`.slice(0, 160),
  };
}

const placeOf = (href) => href.split('?')[0];

/** One busy site must not push every other page out of the log. */
function trimVisits(visits) {
  if (visits.length <= LIMITS.visits) return visits;
  const counts = new Map();
  for (const visit of visits) counts.set(visit.host, (counts.get(visit.host) ?? 0) + 1);
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const drop = visits.findIndex((visit) => visit.host === busiest);
  return visits.filter((_, index) => index !== drop);
}

export function newSession(now, prefs = {}) {
  return {
    id: `ses_${now.toString(36)}`,
    title: '',
    startedAt: null,
    running: false,
    resumedAt: null,
    banked: 0,
    planned: Number.isInteger(prefs.planned) ? prefs.planned : 0,
    logPages: prefs.logPages !== false,
    visits: [],
    marks: [],
    steps: [],
  };
}

/** How long the take clock has run. */
export function elapsedOf(session, now) {
  if (!session) return 0;
  const live = session.running && Number.isFinite(session.resumedAt) ? now - session.resumedAt : 0;
  return wholeMs(session.banked) + Math.max(0, live);
}

export function startClock(session, now) {
  if (session.running) return session;
  return { ...session, running: true, resumedAt: now, startedAt: session.startedAt ?? now };
}

export function pauseClock(session, now) {
  if (!session.running) return session;
  return { ...session, running: false, resumedAt: null, banked: elapsedOf(session, now) };
}

/** A page shown during the take. Coming back to the page already in front is not a new visit. */
export function addVisit(session, tab, now) {
  const page = pageOf(tab?.url);
  if (!page) return session;
  const title = cleanText(tab.title, LIMITS.title) || page.host;
  const last = session.visits.at(-1);
  if (last?.url === page.url) {
    if (last.title === title) return session;
    return { ...session, visits: [...session.visits.slice(0, -1), { ...last, title }] };
  }
  const at = elapsedOf(session, now);
  const age = last ? at - (last.seen ?? last.at) : Infinity;
  const samePlace = Boolean(last) && placeOf(last.url) === placeOf(page.url);
  if (age < PASSING_MS || (samePlace && age < SAME_PAGE_MS)) {
    // The newest line moves on to this address and keeps the moment it was first shown.
    const before = session.visits.slice(0, -1);
    if (before.at(-1)?.url === page.url) return { ...session, visits: before };
    const moved = { at: last.at, seen: at, url: page.url, host: page.host, title };
    return { ...session, visits: [...before, moved] };
  }
  const visit = { at, url: page.url, host: page.host, title };
  return { ...session, visits: trimVisits([...session.visits, visit]) };
}

export function addMark(session, { kind, label }, now) {
  if (!MARK_KINDS.includes(kind)) return session;
  const at = elapsedOf(session, now);
  const id = Math.max(now, ...session.marks.map((mark) => mark.id + 1));
  const count = session.marks.filter((mark) => mark.kind === 'chapter').length;
  const fallback =
    kind === 'chapter' ? `Chapter ${count + 1}` : kind === 'good' ? 'Good take' : 'Retake';
  const mark = { id, at, kind, label: cleanText(label, LIMITS.title) || fallback };
  return { ...session, marks: [...session.marks, mark].slice(-LIMITS.marks) };
}

export function addStep(session, text, now) {
  const step = cleanText(text, LIMITS.title);
  if (!step || session.steps.at(-1)?.text === step) return session;
  return {
    ...session,
    steps: [...session.steps, { at: elapsedOf(session, now), text: step }].slice(-LIMITS.steps),
  };
}

/**
 * Chapters for the video's description. Chapter marks come first; pages can stand in as
 * chapters too. The list always opens at 0:00, and a chapter that starts less than ten seconds
 * after the one before is folded into it, because YouTube would ignore the whole list otherwise.
 */
export function buildChapters(session, { usePages = false, opening = 'Intro' } = {}) {
  const raw = [
    ...session.marks
      .filter((mark) => mark.kind === 'chapter')
      .map((mark) => ({ at: mark.at, title: mark.label, source: 'mark' })),
    ...(usePages
      ? session.visits.map((visit) => ({ at: visit.at, title: visit.title, source: 'page' }))
      : []),
  ].sort((a, b) => a.at - b.at || (a.source === 'mark' ? -1 : 1));
  // The first chapter moves to 0:00 before anything is folded, so the next one is measured from
  // where the list really starts.
  if (raw[0] && raw[0].at < CHAPTER_MIN_GAP_MS) raw[0] = { ...raw[0], at: 0 };

  const items = [];
  let folded = 0;
  for (const item of raw) {
    const previous = items.at(-1);
    if (previous && item.at - previous.at < CHAPTER_MIN_GAP_MS) {
      // A mark names the moment better than the page it happened on.
      if (previous.source === 'page' && item.source === 'mark')
        items[items.length - 1] = { ...item, at: previous.at };
      folded += 1;
      continue;
    }
    items.push(item);
  }
  if (items[0]?.at !== 0) items.unshift({ at: 0, title: opening, source: 'start' });

  const problems = [];
  if (items.length < CHAPTER_MIN_COUNT)
    problems.push(
      `YouTube shows chapters from ${CHAPTER_MIN_COUNT} up. Mark ${CHAPTER_MIN_COUNT - items.length} more.`,
    );
  if (folded)
    problems.push(
      `${folded} ${folded === 1 ? 'chapter was' : 'chapters were'} less than 10 seconds after the one before and ${folded === 1 ? 'was' : 'were'} folded into it.`,
    );
  return { items, problems };
}

export const chaptersText = (items) =>
  items.map((item) => `${clockLabel(item.at)} ${item.title}`).join('\n');

/** Each page once, in the order it was first shown. */
export function uniquePages(visits) {
  const seen = new Set();
  return visits.filter((visit) => !seen.has(visit.url) && seen.add(visit.url));
}

export const linksText = (visits) =>
  uniquePages(visits)
    .map((visit) => `${visit.title}: ${visit.url}`)
    .join('\n');

export const stepsText = (steps) =>
  steps.map((step, index) => `${index + 1}. ${step.text}`).join('\n');

/** The text to paste under the video. Empty parts leave no gap. */
export function showNotes(session, { usePages = false, intro = '', outro = '' } = {}) {
  const { items } = buildChapters(session, { usePages });
  const links = linksText(session.visits);
  return [
    cleanMultiline(intro, LIMITS.notes),
    items.length >= CHAPTER_MIN_COUNT ? `Chapters\n${chaptersText(items)}` : '',
    links ? `Links\n${links}` : '',
    cleanMultiline(outro, LIMITS.notes),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export const cleanMultiline = (value, max) =>
  typeof value === 'string'
    ? value
        .replace(/\r\n?/g, '\n')
        .replace(/[^\S\n]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, max)
    : '';

/** One line about a finished session, for the history list. */
export function summarize(session, now) {
  return {
    id: session.id,
    title: session.title,
    startedAt: session.startedAt,
    duration: elapsedOf(session, now),
    pages: uniquePages(session.visits).length,
    chapters: session.marks.filter((mark) => mark.kind === 'chapter').length,
    good: session.marks.filter((mark) => mark.kind === 'good').length,
    retakes: session.marks.filter((mark) => mark.kind === 'retake').length,
    steps: session.steps.length,
  };
}

/** Is there anything in this session worth keeping? */
export const worthKeeping = (session, now) =>
  elapsedOf(session, now) >= 5000 || session.marks.length > 0 || session.steps.length > 0;

function normalizeVisit(value) {
  const page = pageOf(value?.url);
  if (!page) return null;
  return {
    at: wholeMs(value.at),
    url: page.url,
    host: page.host,
    title: cleanText(value.title, LIMITS.title) || page.host,
  };
}

function normalizeMark(value) {
  if (!value || !MARK_KINDS.includes(value.kind) || !Number.isFinite(value.id)) return null;
  const label = cleanText(value.label, LIMITS.title);
  return label ? { id: value.id, at: wholeMs(value.at), kind: value.kind, label } : null;
}

/** Stored data is read back as untrusted: unknown fields go, wrong shapes go. */
export function normalizeSession(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || value.id.length > 40)
    return null;
  const list = (items, normalize, max) =>
    (Array.isArray(items) ? items : []).map(normalize).filter(Boolean).slice(-max);
  const running = value.running === true && Number.isFinite(value.resumedAt);
  return {
    id: value.id,
    title: cleanText(value.title, LIMITS.title),
    startedAt: Number.isFinite(value.startedAt) ? value.startedAt : null,
    running,
    resumedAt: running ? value.resumedAt : null,
    banked: wholeMs(value.banked),
    planned:
      Number.isInteger(value.planned) && value.planned >= 0 && value.planned <= 14_400
        ? value.planned
        : 0,
    logPages: value.logPages !== false,
    visits: list(value.visits, normalizeVisit, LIMITS.visits),
    marks: list(value.marks, normalizeMark, LIMITS.marks),
    steps: list(
      value.steps,
      (step) => {
        const text = cleanText(step?.text, LIMITS.title);
        return text ? { at: wholeMs(step.at), text } : null;
      },
      LIMITS.steps,
    ),
  };
}

export function normalizeHistory(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const session = normalizeSession(item);
      return session ? { ...session, running: false, resumedAt: null } : null;
    })
    .filter(Boolean)
    .slice(0, LIMITS.history);
}

export function normalizeRunSheet(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      const page = pageOf(item?.url);
      if (!page || typeof item.id !== 'string' || item.id.length > 40 || seen.has(item.id))
        return null;
      seen.add(item.id);
      return {
        id: item.id,
        url: page.url,
        host: page.host,
        title: cleanText(item.title, LIMITS.title) || page.host,
        cue: cleanText(item.cue, LIMITS.cue),
      };
    })
    .filter(Boolean)
    .slice(0, LIMITS.runSheet);
}

export function runSheetFrom(visits, now) {
  return uniquePages(visits)
    .slice(0, LIMITS.runSheet)
    .map((visit, index) => ({
      id: `run_${now.toString(36)}_${index}`,
      url: visit.url,
      host: visit.host,
      title: visit.title,
      cue: '',
    }));
}

/** Where a page sits in the run sheet, by its address without fragment or tracking. */
export function runIndexOf(items, url) {
  const page = pageOf(url);
  return page ? items.findIndex((item) => item.url === page.url) : -1;
}
