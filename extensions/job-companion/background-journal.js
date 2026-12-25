// The journal of job pages Companion has read, the jobs kept for later, and the
// reminders set on them. Everything here stays in this browser. The lists
// themselves are read and changed by the pure helpers in companion-kit-journal.js.
import { boundedText, isRecord } from './background-helpers.js';

export const JOURNAL_KEY = 'linearJobJournalV1';
export const JOURNAL_PAUSED_KEY = 'linearJobJournalPausedV1';
export const NUDGES_KEY = 'linearJobNudgesV1';
export const NUDGE_ALARM = 'linear-job-nudge';
export const NUDGE_NOTICE = 'linear-job-nudge:';
const LIST_LIMIT = 200;

export function createJournal(deps) {
  const { extensionApi, companionKit: kit, withStorageKeyLock, getActiveTab } = deps;
  const read = async (key) => (await extensionApi.storage.local.get(key))?.[key];
  const write = (key, value) => extensionApi.storage.local.set({ [key]: value });
  const paused = async () => (await read(JOURNAL_PAUSED_KEY)) === true;

  /** What Home and the Role tab say about a job that was seen before. */
  function about(journal, entry, nudges) {
    return {
      entry,
      seen: kit.seenText(entry),
      change: kit.changeText(entry),
      company: kit.companyMemory(journal, entry.company, entry.key),
      nudge: nudges.find(({ url, fired }) => url === entry.key && !fired) || null,
    };
  }

  /** Adds one reading of a job page. Nothing is kept while the journal is paused. */
  async function noteVisit(job, extra = {}) {
    const visit = kit.visitFromJob(job, extra);
    if (!visit || (await paused())) return { entry: null };
    return withStorageKeyLock(JOURNAL_KEY, async () => {
      const result = kit.recordVisit(await read(JOURNAL_KEY), visit);
      await write(JOURNAL_KEY, result.journal);
      return {
        ...about(result.journal, result.entry, kit.normalizeNudges(await read(NUDGES_KEY))),
        isNew: result.isNew,
      };
    });
  }

  /** From the popup: the job on the tab in front, unless that tab is private. */
  async function visitFromPopup({ job, fit, status, missing }) {
    const tab = await Promise.resolve(getActiveTab?.()).catch(() => null);
    if (tab?.incognito) return { entry: null };
    return noteVisit(job, {
      fit,
      status: boundedText(status, 24),
      missing: Array.isArray(missing) ? missing : undefined,
    });
  }

  async function listJournal({ query, filter } = {}) {
    const [journal, nudges, isPaused] = await Promise.all([
      read(JOURNAL_KEY),
      read(NUDGES_KEY),
      paused(),
    ]);
    const wanted = Object.hasOwn(kit.JOURNAL_FILTERS, filter) ? filter : 'all';
    const found = kit.searchJournal(journal, { query: boundedText(query, 80), filter: wanted });
    return {
      entries: found.slice(0, LIST_LIMIT),
      found: found.length,
      counts: kit.journalCounts(journal),
      nudges: kit.normalizeNudges(nudges),
      paused: isPaused,
    };
  }

  /** The strip on Home: jobs for later, reminders, and the last jobs that were not saved. */
  async function homeStrip({ exceptKey } = {}) {
    const [journal, nudges] = await Promise.all([read(JOURNAL_KEY), read(NUDGES_KEY)]);
    const all = kit.normalizeJournal(journal);
    const waiting = kit.normalizeNudges(nudges).filter(({ fired }) => !fired);
    return {
      later: all.filter(({ later }) => later).length,
      nudges: waiting.length,
      nextNudge: waiting[0] || null,
      recent: all
        .filter(({ key, status }) => key !== exceptKey && status === 'untracked')
        .slice(0, 3),
      total: all.length,
    };
  }

  async function stats() {
    const journal = await read(JOURNAL_KEY);
    return {
      stats: kit.journalStats(journal),
      skills: kit.skillGaps(journal),
      pay: kit.payStats(journal),
    };
  }

  const setLater = ({ key, later, job }) =>
    withStorageKeyLock(JOURNAL_KEY, async () => {
      let journal = kit.normalizeJournal(await read(JOURNAL_KEY));
      let link = boundedText(key, 600);
      // "Later" on a page that was never logged, such as while the journal is paused.
      if (!journal.some((entry) => entry.key === link) && isRecord(job)) {
        const visit = kit.visitFromJob(job);
        if (visit) {
          journal = kit.recordVisit(journal, visit).journal;
          link = visit.key;
        }
      }
      if (!journal.some((entry) => entry.key === link)) {
        throw new Error('Open the job first, then keep it for later.');
      }
      journal = kit.patchEntry(journal, link, { later: later === true });
      await write(JOURNAL_KEY, journal);
      return { later: later === true, key: link };
    });

  const forget = ({ key }) =>
    withStorageKeyLock(JOURNAL_KEY, async () => {
      await write(JOURNAL_KEY, kit.removeEntry(await read(JOURNAL_KEY), boundedText(key, 600)));
      return {};
    });

  const clear = () =>
    withStorageKeyLock(JOURNAL_KEY, async () => {
      await write(JOURNAL_KEY, []);
      return {};
    });

  async function setPaused({ paused: next }) {
    await write(JOURNAL_PAUSED_KEY, next === true);
    return { paused: next === true };
  }

  async function exportJournal({ format }) {
    const [journal, nudges] = await Promise.all([read(JOURNAL_KEY), read(NUDGES_KEY)]);
    const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
      .toISOString()
      .slice(0, 10);
    if (format === 'json') {
      return {
        name: `job-companion-history-${day}.json`,
        type: 'application/json',
        text: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            history: kit.normalizeJournal(journal),
            reminders: kit.normalizeNudges(nudges),
          },
          null,
          2,
        ),
      };
    }
    return {
      name: `job-companion-history-${day}.csv`,
      type: 'text/csv',
      text: kit.journalCsv(journal),
    };
  }

  // ---------------------------------------------------------------- Reminders
  async function scheduleNudges(now = Date.now()) {
    const when = kit.nextNudgeAt(await read(NUDGES_KEY), now);
    if (when) await extensionApi.alarms?.create?.(NUDGE_ALARM, { when });
    else await Promise.resolve(extensionApi.alarms?.clear?.(NUDGE_ALARM)).catch(() => {});
    return when;
  }

  const setNudge = ({ url, title, company, preset, at }) =>
    withStorageKeyLock(NUDGES_KEY, async () => {
      const when = Number(at) > Date.now() ? Number(at) : kit.nudgeTime(preset);
      const link = kit.canonicalizeJobUrl(boundedText(url, 1200)) || boundedText(url, 1200);
      if (!when || !/^https?:\/\//i.test(link)) {
        throw new Error('Open the page you want to be reminded about.');
      }
      const nudges = kit.setNudge(await read(NUDGES_KEY), {
        url: link,
        title: boundedText(title, 160),
        company: boundedText(company, 120),
        at: when,
      });
      await write(NUDGES_KEY, nudges);
      await scheduleNudges();
      return { nudges, nudge: nudges.find((item) => item.url === link) || null };
    });

  const removeNudge = ({ id, url }) =>
    withStorageKeyLock(NUDGES_KEY, async () => {
      const nudges = kit
        .normalizeNudges(await read(NUDGES_KEY))
        .filter((nudge) => nudge.id !== id && nudge.url !== url);
      await write(NUDGES_KEY, nudges);
      await scheduleNudges();
      return { nudges };
    });

  /** Shows every reminder that is due, once, and sets the alarm for the next one. */
  async function ring(now = Date.now()) {
    await withStorageKeyLock(NUDGES_KEY, async () => {
      const nudges = kit.normalizeNudges(await read(NUDGES_KEY), now);
      const due = kit.dueNudges(nudges, now);
      if (!due.length) return;
      for (const nudge of due) {
        await extensionApi.notifications?.create?.(`${NUDGE_NOTICE}${nudge.id}`, {
          type: 'basic',
          iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
          title: 'Back to this job',
          message: nudge.company ? `${nudge.title} at ${nudge.company}` : nudge.title,
          priority: 1,
        });
      }
      const rung = new Set(due.map(({ id }) => id));
      await write(
        NUDGES_KEY,
        nudges.map((nudge) => (rung.has(nudge.id) ? { ...nudge, fired: true } : nudge)),
      );
    });
    await scheduleNudges(now);
  }

  /** A click on a reminder opens its page and takes the reminder off the list. */
  async function handleNotificationClicked(noticeId) {
    const id = String(noticeId).slice(NUDGE_NOTICE.length);
    extensionApi.notifications?.clear?.(noticeId);
    const nudge = kit.normalizeNudges(await read(NUDGES_KEY)).find((item) => item.id === id);
    if (!nudge) return;
    await removeNudge({ id });
    try {
      await extensionApi.tabs.create({ url: nudge.url });
    } catch {
      // Chrome may have no window when the notice is clicked.
      await extensionApi.windows?.create?.({ url: nudge.url, focused: true });
    }
  }

  const actions = {
    'journal:visit': visitFromPopup,
    'journal:list': listJournal,
    'journal:home': homeStrip,
    'journal:stats': stats,
    'journal:setLater': setLater,
    'journal:forget': forget,
    'journal:clear': clear,
    'journal:setPaused': setPaused,
    'journal:export': exportJournal,
    'journal:setNudge': setNudge,
    'journal:removeNudge': removeNudge,
  };

  return { actions, noteVisit, ring, scheduleNudges, handleNotificationClicked };
}
