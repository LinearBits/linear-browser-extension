import {
  LIMITS,
  addMark,
  addStep,
  addVisit,
  buildChapters,
  chaptersText,
  cleanMultiline,
  cleanText,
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
} from './session-kit.js';

// The session being recorded lives in session storage and ends with the browser. Finished
// sessions, the run sheet and a few preferences stay in this Chrome profile. None of it is sent
// anywhere: the pages listed here are the ones shown on screen while the take clock ran.
export const LIVE_KEY = 'creatorsSession';
export const RUN_INDEX_KEY = 'creatorsRunIndex';
export const HISTORY_KEY = 'creatorsSessionsV1';
export const RUN_KEY = 'creatorsRunSheetV1';
export const PREFS_KEY = 'creatorsSessionPrefsV1';

const PLANNED = [0, 60, 180, 300, 600, 900, 1200, 1800, 2700, 3600];

function normalizePrefs(value) {
  const prefs = value && typeof value === 'object' ? value : {};
  return {
    logPages: prefs.logPages !== false,
    usePages: prefs.usePages === true,
    planned: PLANNED.includes(prefs.planned) ? prefs.planned : 0,
    intro: cleanMultiline(prefs.intro, LIMITS.notes),
    outro: cleanMultiline(prefs.outro, LIMITS.notes),
  };
}

export function createSessionHandlers({
  targetTab,
  dockOpen = async () => true,
  broadcast,
  now = () => Date.now(),
}) {
  let cached = null;
  let rev = 0;
  let queue = Promise.resolve();
  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  const readPrefs = async () =>
    normalizePrefs((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY]);
  const readHistory = async () =>
    normalizeHistory((await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY]);
  // The dock's state is sent on every stroke, so the run sheet is read from storage once.
  let runCache = null;
  // The run-sheet row last opened, by id: rows move and go, so a position would point elsewhere.
  let runAt;
  let runSeq = 0;
  const readRun = async () =>
    (runCache ??= normalizeRunSheet((await chrome.storage.local.get(RUN_KEY))[RUN_KEY]));

  async function live() {
    if (cached) return cached;
    const saved = normalizeSession((await chrome.storage.session.get(LIVE_KEY))[LIVE_KEY]);
    const fresh = saved ?? newSession(now(), await readPrefs());
    // Another read may have finished first and been changed since: that one stays.
    cached ??= fresh;
    return cached;
  }

  /** Every change to the live session goes through here, one at a time. */
  function change(update) {
    return serial(async () => {
      const current = await live();
      const next = await update(current);
      if (next && next !== current) {
        cached = next;
        rev += 1;
        await chrome.storage.session.set({ [LIVE_KEY]: next });
        broadcast();
      }
      return next ?? current;
    });
  }

  async function runPlace(items) {
    if (!items.length) return -1;
    const tab = await targetTab();
    const here = tab ? runIndexOf(items, tab.url) : -1;
    if (here >= 0) return here;
    if (runAt === undefined)
      runAt = (await chrome.storage.session.get(RUN_INDEX_KEY))[RUN_INDEX_KEY] ?? null;
    return typeof runAt === 'string' ? items.findIndex((item) => item.id === runAt) : -1;
  }

  /** The small part of the session the dock shows all the time. */
  async function view() {
    const [session, items] = await Promise.all([live(), readRun()]);
    const index = await runPlace(items);
    const chapters = session.marks.filter((mark) => mark.kind === 'chapter');
    return {
      rev,
      running: session.running,
      elapsed: elapsedOf(session, now()),
      asOf: now(),
      planned: session.planned,
      title: session.title,
      pages: session.visits.length,
      chapters: chapters.length,
      lastChapter: chapters.at(-1)?.label ?? '',
      steps: session.steps.length,
      run: {
        total: items.length,
        index,
        title: items[index]?.title ?? '',
        cue: items[index]?.cue ?? '',
        next: items[index + 1]?.title ?? '',
      },
    };
  }

  function exportsFor(session, prefs) {
    const chapters = buildChapters(session, { usePages: prefs.usePages });
    return {
      chapters: { ...chapters, text: chaptersText(chapters.items) },
      links: linksText(session.visits),
      steps: stepsText(session.steps),
      notes: showNotes(session, prefs),
    };
  }

  /** Everything the Session menu shows. */
  async function read() {
    const [session, prefs, history, run] = await Promise.all([
      live(),
      readPrefs(),
      readHistory(),
      readRun(),
    ]);
    return {
      ok: true,
      rev,
      session: { ...session, elapsed: elapsedOf(session, now()), asOf: now() },
      prefs,
      exports: exportsFor(session, prefs),
      history: history.map((item) => summarize(item, now())),
      run: { items: run, index: await runPlace(run) },
    };
  }

  async function logTarget(session) {
    const tab = await targetTab();
    return tab && !tab.incognito ? addVisit(session, tab, now()) : session;
  }

  /**
   * A page came to the front, or the page in front changed address or title. Pages are noted
   * only while the dock is open: with it closed there is nothing on screen to say a clock runs.
   */
  async function noteTarget(tab) {
    if (!tab || tab.incognito || !pageOf(tab.url)) return;
    const current = await live();
    if (!current.running || !current.logPages || !(await dockOpen())) return;
    await change((session) =>
      session.running && session.logPages ? addVisit(session, tab, now()) : session,
    );
  }

  const noteStep = (text) => change((session) => addStep(session, text, now()));

  /** The dock closed: the take clock stops with it, so nothing more is timed or noted. */
  const onDockClosed = () => change((session) => pauseClock(session, now()));

  async function finish() {
    let saved = false;
    await change(async (session) => {
      const done = pauseClock(session, now());
      if (worthKeeping(done, now())) {
        const history = [done, ...(await readHistory()).filter((item) => item.id !== done.id)];
        await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, LIMITS.history) });
        saved = true;
      }
      return { ...newSession(now(), await readPrefs()), id: `ses_${now().toString(36)}_n` };
    });
    return { ok: true, saved };
  }

  async function setPrefs(message) {
    const next = await serial(async () => {
      const merged = normalizePrefs({
        ...(await readPrefs()),
        ...Object.fromEntries(
          ['logPages', 'usePages', 'planned', 'intro', 'outro']
            .filter((key) => key in message)
            .map((key) => [key, message[key]]),
        ),
      });
      await chrome.storage.local.set({ [PREFS_KEY]: merged });
      return merged;
    });
    await change((session) => ({
      ...session,
      planned: next.planned,
      logPages: next.logPages,
      ...(typeof message.title === 'string'
        ? { title: cleanText(message.title, LIMITS.title) }
        : {}),
    }));
    return { ok: true };
  }

  async function saveRun(items) {
    const next = normalizeRunSheet(items);
    await chrome.storage.local.set({ [RUN_KEY]: next });
    runCache = next;
    rev += 1;
    broadcast();
    return next;
  }

  async function runAction(message) {
    const items = await readRun();
    switch (message.action) {
      case 'run:add-current': {
        const tab = await targetTab();
        const page = pageOf(tab?.url);
        if (!page) return { ok: false, error: 'Open a web page to add it.' };
        if (tab.incognito) return { ok: false, error: 'Pages in private windows are never kept.' };
        if (runIndexOf(items, page.url) >= 0)
          return { ok: false, error: 'That page is already in the run sheet.' };
        if (items.length >= LIMITS.runSheet)
          return { ok: false, error: `A run sheet holds ${LIMITS.runSheet} pages.` };
        await saveRun([
          ...items,
          { id: `run_${now().toString(36)}_${(runSeq += 1)}`, ...page, title: tab.title, cue: '' },
        ]);
        return { ok: true };
      }
      case 'run:from-session': {
        const session = await live();
        if (!session.visits.length)
          return { ok: false, error: 'No pages logged yet. Start the clock, then visit them.' };
        await saveRun(runSheetFrom(session.visits, now()));
        return { ok: true };
      }
      case 'run:remove':
        await saveRun(items.filter((item) => item.id !== message.id));
        return { ok: true };
      case 'run:clear':
        await saveRun([]);
        runAt = null;
        await chrome.storage.session.remove(RUN_INDEX_KEY);
        return { ok: true };
      case 'run:cue':
        await saveRun(
          items.map((item) => (item.id === message.id ? { ...item, cue: message.cue } : item)),
        );
        return { ok: true };
      case 'run:move': {
        const from = items.findIndex((item) => item.id === message.id);
        const to = from + (message.by === -1 ? -1 : 1);
        if (from < 0 || to < 0 || to >= items.length) return { ok: false };
        const next = [...items];
        [next[from], next[to]] = [next[to], next[from]];
        await saveRun(next);
        return { ok: true };
      }
      case 'run:go': {
        if (!items.length) return { ok: false, error: 'The run sheet is empty.' };
        const place = await runPlace(items);
        const to =
          message.to === 'next' ? place + 1 : message.to === 'prev' ? place - 1 : message.to;
        if (!Number.isInteger(to) || to < 0)
          return { ok: false, error: 'That is the first page of the run sheet.' };
        if (to >= items.length)
          return { ok: false, error: 'That was the last page of the run sheet.' };
        const tab = await targetTab();
        if (!tab) return { ok: false, error: 'Open a web page first.' };
        runAt = items[to].id;
        await chrome.storage.session.set({ [RUN_INDEX_KEY]: runAt });
        await chrome.tabs.update(tab.id, { url: items[to].url });
        rev += 1;
        broadcast();
        return { ok: true, index: to, title: items[to].title, cue: items[to].cue };
      }
      default:
        return { ok: false, error: 'Unknown run sheet action.' };
    }
  }

  async function historyAction(message) {
    const history = await readHistory();
    switch (message.action) {
      case 'history:read': {
        const session = history.find((item) => item.id === message.id);
        if (!session) return { ok: false, error: 'That session is no longer saved.' };
        return { ok: true, session, exports: exportsFor(session, await readPrefs()) };
      }
      case 'history:export':
        return { ok: true, sessions: history };
      case 'history:remove':
        await chrome.storage.local.set({
          [HISTORY_KEY]: history.filter((item) => item.id !== message.id),
        });
        rev += 1;
        return { ok: true };
      case 'history:clear':
        await chrome.storage.local.remove(HISTORY_KEY);
        rev += 1;
        return { ok: true };
      default:
        return { ok: false, error: 'Unknown history action.' };
    }
  }

  async function sessionAction(message) {
    const action = String(message.action);
    // Each of these reads a list and writes it back, so two at once would lose one change.
    if (action.startsWith('run:')) return serial(() => runAction(message));
    if (action.startsWith('history:')) return serial(() => historyAction(message));
    switch (action) {
      case 'session:read':
        return read();
      case 'session:toggle':
      case 'session:start':
      case 'session:pause': {
        const next = await change(async (session) => {
          const start =
            action === 'session:start' || (action === 'session:toggle' && !session.running);
          if (!start) return pauseClock(session, now());
          const started = startClock(session, now());
          return started.logPages ? logTarget(started) : started;
        });
        return { ok: true, running: next.running };
      }
      case 'session:finish':
        return finish();
      case 'session:reset':
        await change(async () => ({
          ...newSession(now(), await readPrefs()),
          id: `ses_${now().toString(36)}_r`,
        }));
        return { ok: true };
      case 'session:mark': {
        const next = await change((session) =>
          addMark(session, { kind: message.kind, label: message.label }, now()),
        );
        const mark = next.marks.at(-1);
        return mark
          ? { ok: true, at: mark.at, label: mark.label, running: next.running }
          : { ok: false };
      }
      case 'session:edit-mark':
        await change((session) => {
          const label = cleanText(message.label, LIMITS.title);
          if (!label) return session;
          return {
            ...session,
            marks: session.marks.map((mark) =>
              mark.id === message.id ? { ...mark, label } : mark,
            ),
          };
        });
        return { ok: true };
      case 'session:remove-mark':
        await change((session) => ({
          ...session,
          marks: session.marks.filter((mark) => mark.id !== message.id),
        }));
        return { ok: true };
      case 'session:remove-visit':
        await change((session) => ({
          ...session,
          visits: session.visits.filter(
            (visit) => !(visit.at === message.at && visit.url === message.url),
          ),
        }));
        return { ok: true };
      case 'session:clear-steps':
        await change((session) => ({ ...session, steps: [] }));
        return { ok: true };
      case 'session:set':
        return setPrefs(message);
      default:
        return { ok: false, error: 'Unknown session action.' };
    }
  }

  return { sessionAction, noteTarget, noteStep, onDockClosed, view, live };
}
