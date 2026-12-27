// The Tools tab and the Role tab's own tools: visit history, jobs kept for
// later, copies of postings, checklists, stories, snippets, the sprint timer,
// search numbers, quiet applications, board marks and the backup file. All of
// it lives in this browser; only quiet applications ask Linear Jobs anything.
import { boundedText, isRecord, openTabAnywhere } from './background-helpers.js';

export const HISTORY_KEY = 'linearJobHistoryV1';
export const LATER_KEY = 'linearJobLaterV1';
export const COPIES_KEY = 'linearJobCopiesV1';
export const CHECKLISTS_KEY = 'linearJobChecklistsV1';
export const STORIES_KEY = 'linearJobStoriesV1';
export const SNIPPETS_KEY = 'linearJobSnippetsV1';
export const TOOL_PREFS_KEY = 'linearJobToolPrefsV1';
export const SPRINT_KEY = 'linearJobSprintV1';
export const NUDGES_KEY = 'linearJobNudgesV1';
export const SCRATCH_KEY = 'linearJobScratchV1';
export const NUDGE_ALARM = 'linear-job-nudge';
export const NUDGE_NOTICE = 'linear-job-nudge:';
export const SPRINT_ALARM = 'linear-job-sprint';
export const SNIPPET_MENU = 'linear-job-snippet';
export const TOOLKIT_KEYS = [
  HISTORY_KEY,
  LATER_KEY,
  COPIES_KEY,
  CHECKLISTS_KEY,
  STORIES_KEY,
  TOOL_PREFS_KEY,
  SPRINT_KEY,
  SCRATCH_KEY,
  NUDGES_KEY,
];
const MAX_MENU_SNIPPETS = 12;
const MAX_PARKED_AT_ONCE = 40;
const MAX_QUIET_MARKED = 50;

/** Puts text where the cursor is, in a way page frameworks notice. Runs in the page. */
export function insertTextAtCursor(text) {
  const active = (root) => {
    let node = root.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return node;
  };
  const field = active(document);
  if (!field) return false;
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    if (field.readOnly || field.disabled) return false;
    const proto =
      field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    if (field.maxLength > 0) {
      // As a paste does: only what still fits goes in.
      text = text.slice(0, Math.max(0, field.maxLength - field.value.length + (end - start)));
      if (!text) return 'full';
    }
    const next = field.value.slice(0, start) + text + field.value.slice(end);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, next);
    try {
      field.setSelectionRange(start + text.length, start + text.length);
    } catch {
      // Some input types have no selection.
    }
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  if (field.isContentEditable) {
    field.focus();
    return document.execCommand('insertText', false, text);
  }
  return false;
}

export function createToolkit(deps) {
  const {
    extensionApi,
    companionKit: kit,
    withStorageKeyLock,
    getSettings,
    openJobPages,
    readPageJob,
    readSkipped,
    readBootstrapCache,
    listPipelineItems,
    applicationSync,
    canonicalizeJobUrl,
    isValidatedJob,
    backupCleaners = {},
    afterRestore = async () => {},
    activityKey,
    version = () => extensionApi.runtime?.getManifest?.()?.version || '',
  } = deps;
  const read = async (key) => (await extensionApi.storage.local.get(key))?.[key];
  const write = (key, value) => extensionApi.storage.local.set({ [key]: value });
  const change = (key, task) =>
    withStorageKeyLock(key, async () => {
      const next = await task(await read(key));
      await write(key, next);
      return next;
    });

  const readPrefs = async () => kit.normalizeToolPrefs(await read(TOOL_PREFS_KEY));
  const readSnippets = async () => {
    const stored = await read(SNIPPETS_KEY);
    return Array.isArray(stored) ? kit.normalizeSnippets(stored) : kit.normalizeSnippets(kit.DEFAULT_SNIPPETS);
  };

  /** Everything the popup shows at once, with what is known about the job on the page. */
  async function getState({ job, status, missing } = {}) {
    const [prefs, history, later, copies, checklists, stories, snippets, sprint, activity, scratch, nudges] =
      await Promise.all([
        readPrefs(),
        read(HISTORY_KEY),
        read(LATER_KEY),
        read(COPIES_KEY),
        read(CHECKLISTS_KEY),
        read(STORIES_KEY),
        readSnippets(),
        read(SPRINT_KEY),
        read(activityKey),
        read(SCRATCH_KEY),
        read(NUDGES_KEY),
      ]);
    const visits = kit.normalizeHistory(history);
    const kept = kit.normalizeCopies(copies);
    const visit = kit.findVisit(visits, job);
    if (visit && prefs.history && (status || Array.isArray(missing))) {
      const tab = await extensionApi.tabs?.query?.({ active: true, currentWindow: true });
      if (!tab?.[0]?.incognito) {
        const [next] = kit.normalizeHistory([
          { ...visit, status: status || visit.status, missing: missing || visit.missing },
        ]);
        if (next && (next.status !== visit.status || next.missing.join() !== visit.missing.join())) {
          await change(HISTORY_KEY, (raw) =>
            kit.normalizeHistory(raw).map((item) =>
              item.url === visit.url ? { ...item, status: next.status, missing: next.missing } : item,
            ),
          );
          Object.assign(visit, next);
        }
      }
    }
    const about = isRecord(job) ? job : null;
    return {
      prefs,
      scratch: kit.normalizeScratch(scratch),
      nudges: kit.normalizeNudges(nudges),
      later: kit.normalizeLater(later),
      stories: kit.normalizeStories(stories),
      snippets,
      sprint: kit.sprintProgress(sprint, activity),
      week: kit.searchStats(activity).weeks.find((week) => week.current)?.count || 0,
      counts: { history: visits.length, copies: kept.length },
      record: about ? kit.postingRecord(visits, about) : null,
      copy: about ? kit.findCopy(kept, about) : null,
      checklist: about ? kit.checklistFor(prefs.steps, kit.normalizeChecklists(checklists), about) : null,
    };
  }

  /** Notes that a posting was opened. Off in Incognito and when history is paused. */
  async function recordVisit(job, tabId = 0) {
    if (!isRecord(job) || !isValidatedJob(job) || !(await readPrefs()).history) return null;
    if (tabId) {
      const tab = await Promise.resolve(extensionApi.tabs?.get?.(tabId)).catch(() => null);
      if (tab?.incognito) return null;
    }
    let visit = null;
    await change(HISTORY_KEY, (stored) => {
      const result = kit.recordVisit(stored, job);
      ({ visit } = result);
      return result.history;
    });
    return visit;
  }

  async function scheduleNudges() {
    const when = kit.nextNudgeAt(await read(NUDGES_KEY));
    if (when) await extensionApi.alarms?.create?.(NUDGE_ALARM, { when });
    else await extensionApi.alarms?.clear?.(NUDGE_ALARM);
  }

  async function setNudge({ job, preset }) {
    const url = kit.jobUrl(job);
    if (!url) throw new Error('Select a job first.');
    const tab = await extensionApi.tabs?.query?.({ active: true, currentWindow: true });
    if (preset && tab?.[0]?.incognito) throw new Error('Reminders are unavailable in Incognito.');
    const at = preset ? kit.nudgeTime(preset) : 0;
    if (preset && !at) throw new Error('Choose a reminder time.');
    const nudges = await change(NUDGES_KEY, (stored) =>
      at ? kit.setNudge(stored, { url, title: job.title, company: job.company, at }) :
        kit.normalizeNudges(stored).filter((item) => item.url !== url));
    await scheduleNudges();
    return { nudges };
  }

  async function ringNudges() {
    if (!(await read(NUDGES_KEY))) return;
    await change(NUDGES_KEY, async (stored) => {
      const now = Date.now();
      const nudges = kit.normalizeNudges(stored, now);
      for (const nudge of nudges) {
        if (nudge.fired || nudge.at > now) continue;
        nudge.fired = true;
        // One that Chrome refuses must not stop the others or ring again every time.
        await Promise.resolve(extensionApi.notifications?.create?.(NUDGE_NOTICE + nudge.id, {
          type: 'basic', iconUrl: extensionApi.runtime.getURL('icons/icon128.png'),
          title: 'Back to this job', message: nudge.title,
        })).catch(() => {});
      }
      return nudges;
    });
    await scheduleNudges();
  }

  async function openNudge(id) {
    const nudge = kit.normalizeNudges(await read(NUDGES_KEY)).find((item) => NUDGE_NOTICE + item.id === id);
    if (!nudge) return;
    await openTabAnywhere(extensionApi, { url: nudge.url });
    await extensionApi.notifications?.clear?.(id);
    await setNudge({ job: nudge });
  }

  const getHistory = async () => ({ history: kit.normalizeHistory(await read(HISTORY_KEY)) });

  const clearHistory = async ({ url } = {}) => ({
    history: await change(HISTORY_KEY, (stored) =>
      url ? kit.normalizeHistory(stored).filter((visit) => visit.url !== url) : [],
    ),
  });

  const setPrefs = async ({ prefs }) => {
    const next = await change(TOOL_PREFS_KEY, (stored) =>
      kit.normalizeToolPrefs({
        ...(isRecord(stored) ? stored : {}),
        ...(isRecord(prefs) ? prefs : {}),
        board: { ...(isRecord(stored?.board) ? stored.board : {}), ...(isRecord(prefs?.board) ? prefs.board : {}) },
      }),
    );
    return { prefs: next };
  };

  async function addLater({ items }) {
    let added = 0;
    let dropped = 0;
    const later = await change(LATER_KEY, (stored) => {
      const result = kit.addLater(stored, items);
      ({ added, dropped } = result);
      return result.later;
    });
    return { later, added, ...(dropped ? { dropped } : {}) };
  }

  const removeLater = async ({ url }) => ({
    later: await change(LATER_KEY, (stored) => kit.removeLater(stored, boundedText(url, 2048))),
  });

  /** Keeps the chosen open job pages for later and closes their tabs. */
  async function parkTabs({ tabIds }) {
    const chosen = new Set((Array.isArray(tabIds) ? tabIds : []).map(Number));
    const tabs = (await openJobPages())
      .filter(({ id }) => !chosen.size || chosen.has(id))
      .slice(0, MAX_PARKED_AT_ONCE);
    if (!tabs.length) throw new Error('No job pages are open to keep for later.');
    const result = await addLater({ items: tabs.map(({ url, title }) => ({ url, title })) });
    const kept = new Set(result.later.map((item) => item.url));
    const closing = tabs.filter(({ url }) => kept.has(kit.jobUrl({ url }))).map(({ id }) => id);
    await keepWindowsOpen(new Set(closing));
    const failed = await Promise.resolve(extensionApi.tabs.remove(closing)).then(() => false, () => true);
    return { ...result, kept: closing.length, closed: failed ? 0 : closing.length };
  }

  /** A window whose every tab is about to close gets an empty one, so it stays. */
  async function keepWindowsOpen(closing) {
    const tabs = (await Promise.resolve(extensionApi.tabs.query?.({})).catch(() => [])) || [];
    const staying = new Set(tabs.filter((tab) => !closing.has(tab.id)).map((tab) => tab.windowId));
    const emptied = new Set(
      tabs.filter((tab) => closing.has(tab.id) && !staying.has(tab.windowId)).map((tab) => tab.windowId),
    );
    for (const windowId of emptied)
      await Promise.resolve(extensionApi.tabs.create({ windowId, active: true })).catch(() => {});
  }

  async function openLater({ url, all = false }) {
    const later = kit.normalizeLater(await read(LATER_KEY));
    const wanted = all ? later.slice(0, 12) : later.filter((item) => item.url === url);
    if (!wanted.length) throw new Error('That job is no longer kept for later.');
    for (const [index, item] of wanted.entries()) {
      await extensionApi.tabs.create({ url: item.url, active: index === 0 && !all });
    }
    return { opened: wanted.length };
  }

  async function keepCopy({ job }) {
    const copy = kit.makeCopy(job);
    if (!copy) throw new Error('This page has no posting text to keep.');
    await change(COPIES_KEY, (stored) => kit.putCopy(stored, copy));
    return { copy };
  }

  const dropCopy = async ({ url }) => {
    await change(COPIES_KEY, (stored) =>
      kit.normalizeCopies(stored).filter((copy) => copy.url !== boundedText(url, 2048)),
    );
    return { copy: null };
  };

  async function setStep({ job, id, done }) {
    const checklists = await change(CHECKLISTS_KEY, (stored) =>
      kit.setStepDone(stored, job, boundedText(id, 60), done === true),
    );
    return { checklist: kit.checklistFor((await readPrefs()).steps, checklists, job) };
  }

  const saveStories = async ({ stories }) => ({
    stories: await change(STORIES_KEY, () => kit.normalizeStories(stories)),
  });

  async function saveSnippets({ snippets }) {
    const next = await change(SNIPPETS_KEY, () => kit.normalizeSnippets(snippets));
    setupMenus();
    return { snippets: next };
  }

  // ------------------------------------------------------------ Sprint

  async function startSprint({ minutes, target }) {
    const sprint = kit.startSprint({ minutes, target });
    await write(SPRINT_KEY, sprint);
    await extensionApi.alarms?.create?.(SPRINT_ALARM, { when: sprint.endsAt });
    return { sprint: kit.sprintProgress(sprint, await read(activityKey)) };
  }

  async function stopSprint() {
    await extensionApi.storage.local.remove(SPRINT_KEY);
    await Promise.resolve(extensionApi.alarms?.clear?.(SPRINT_ALARM)).catch(() => {});
    return { sprint: kit.sprintProgress(null, []) };
  }

  async function finishSprint() {
    const progress = kit.sprintProgress(await read(SPRINT_KEY), await read(activityKey));
    if (!progress.on) return;
    await extensionApi.notifications?.create?.(SPRINT_ALARM, {
      type: 'basic',
      iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
      title: progress.reached ? 'Sprint done. Target reached' : 'Sprint done',
      message: `You sent ${progress.sent} of ${progress.target} application${progress.target === 1 ? '' : 's'}.`,
      priority: 1,
    });
  }

  // ------------------------------------------------------------ Numbers

  const getStats = async () => ({ stats: kit.searchStats(await read(activityKey)) });

  /** Applications Linear Jobs still lists as applied, with no change for a while. */
  async function getQuiet() {
    const { quietDays } = await readPrefs();
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false, items: [], days: quietDays };
    const { items = [] } = await listPipelineItems({ status: 'applied', limit: 50 });
    const applied = items.map((item) => ({
      id: item?.id,
      title: item?.jobTitle || item?.job?.title || item?.title,
      company: item?.jobCompany || item?.job?.company || item?.company,
      url: item?.canonicalUrl || item?.sourceUrl || item?.job?.applyUrl,
      status: item?.status,
      at: item?.appliedAt || item?.updatedAt,
    }));
    return { connected: true, items: kit.quietApplications(applied, { days: quietDays }), days: quietDays };
  }

  /** Moves the chosen quiet applications to No response, through the usual queue. */
  async function markQuiet({ items }) {
    const settings = await getSettings();
    const chosen = (Array.isArray(items) ? items : [])
      .filter((item) => isRecord(item) && item.id)
      .slice(0, MAX_QUIET_MARKED);
    if (!chosen.length) throw new Error('Pick at least one application.');
    let last = null;
    for (const item of chosen) {
      last = await applicationSync.enqueuePatch(
        {
          applicationId: boundedText(item.id, 80),
          canonicalUrl: boundedText(item.url, 2048),
          title: boundedText(item.title, 300),
          company: boundedText(item.company, 300),
        },
        { status: 'no_response' },
        settings,
      );
    }
    const settled = last ? await applicationSync.settleAfterEnqueue(last) : {};
    return { marked: chosen.length, queued: Boolean(settled.queued) };
  }

  // ------------------------------------------------------------ Job boards

  /** Which listed jobs to dim or hide, by link. Nothing when the member left it off. */
  async function boardVerdicts(urls, cards, statuses) {
    const prefs = await readPrefs();
    if (!prefs.board.on) return {};
    const [history, skipped] = await Promise.all([
      prefs.board.opened ? read(HISTORY_KEY) : [],
      prefs.board.skipped ? readSkipped().catch(() => []) : [],
    ]);
    const opened = new Set(kit.normalizeHistory(history).map((visit) => visit.url));
    const verdicts = {};
    for (const raw of Array.isArray(urls) ? urls : []) {
      const url = canonicalizeJobUrl(raw) || raw;
      const card = cards?.get?.(url) || {};
      const verdict = kit.boardVerdict(
        { title: card.title || statuses?.[url]?.title, company: card.company },
        {
          prefs,
          status: statuses?.[url]?.status || '',
          // History is kept under the kit's own form of a link.
          opened: opened.has(kit.jobUrl({ canonicalUrl: url }) || url),
          skipped: kit.isSkipped(skipped, card.company || statuses?.[url]?.company),
        },
      );
      if (verdict) verdicts[raw] = verdict;
    }
    return verdicts;
  }

  // ------------------------------------------------------------ Snippet menu

  /** Right-click in any text box: one entry for each snippet. */
  function setupMenus() {
    const menus = extensionApi.contextMenus;
    if (!menus?.create) return;
    readSnippets()
      .then((snippets) => {
        const done = () => void extensionApi.runtime?.lastError;
        menus.remove?.(SNIPPET_MENU, () => {
          done();
          if (!snippets.length) return;
          menus.create({ id: SNIPPET_MENU, title: 'Insert a snippet', contexts: ['editable'] }, done);
          for (const snippet of snippets.slice(0, MAX_MENU_SNIPPETS)) {
            menus.create(
              {
                id: `${SNIPPET_MENU}:${snippet.id}`,
                parentId: SNIPPET_MENU,
                title: snippet.name,
                contexts: ['editable'],
              },
              done,
            );
          }
        });
      })
      .catch(() => {});
  }

  async function handleMenuClicked(info, tab) {
    const id = String(info?.menuItemId || '');
    if (!id.startsWith(`${SNIPPET_MENU}:`) || !tab?.id) return false;
    const snippet = (await readSnippets()).find((item) => `${SNIPPET_MENU}:${item.id}` === id);
    if (!snippet) return true;
    const [job, bootstrap] = await Promise.all([
      readPageJob(tab.id, tab.url).catch(() => null),
      readBootstrapCache().catch(() => null),
    ]);
    const { text, missing } = kit.fillSnippet(snippet.text, kit.snippetValues(job, bootstrap?.profileSummary));
    const [entry] = (await extensionApi.scripting.executeScript({
      target: { tabId: tab.id, ...(Number.isInteger(info.frameId) ? { frameIds: [info.frameId] } : {}) },
      func: insertTextAtCursor,
      args: [text],
    })) || [];
    if (entry?.result === 'full') return { notice: 'That box is full, so the snippet was not added.' };
    if (entry?.result === false)
      return { notice: 'Click in the text box first, then choose the snippet again.' };
    if (missing.length)
      return { notice: `Inserted. Fill in ${missing.map((word) => `{${word}}`).join(', ')} yourself.` };
    return true;
  }

  // ------------------------------------------------------------ Backup

  const cleaners = {
    [HISTORY_KEY]: kit.normalizeHistory,
    [NUDGES_KEY]: kit.normalizeNudges,
    [SCRATCH_KEY]: kit.normalizeScratch,
    [LATER_KEY]: kit.normalizeLater,
    [COPIES_KEY]: kit.normalizeCopies,
    [CHECKLISTS_KEY]: kit.normalizeChecklists,
    [STORIES_KEY]: kit.normalizeStories,
    [SNIPPETS_KEY]: kit.normalizeSnippets,
    [TOOL_PREFS_KEY]: kit.normalizeToolPrefs,
    ...backupCleaners,
  };
  const keys = Object.keys(cleaners);

  async function makeBackup() {
    const stored = await extensionApi.storage.local.get(keys);
    return {
      text: kit.makeBackup(stored, { keys, version: version() }),
      name: `job-companion-backup-${new Date().toISOString().slice(0, 10)}.json`,
    };
  }

  async function restoreBackup({ text }) {
    const backup = kit.readBackup(text, { keys });
    if (!backup.ok) throw new Error(backup.error);
    // Every part is checked the same way as when Companion wrote it itself.
    const next = Object.fromEntries(
      Object.entries(backup.data).map(([key, value]) => [key, cleaners[key](value)]),
    );
    if (!Object.keys(next).length) throw new Error('That backup has nothing Companion can restore.');
    await extensionApi.storage.local.set(next);
    setupMenus();
    await scheduleNudges();
    await afterRestore().catch(() => {});
    return { parts: Object.keys(next).length, savedAt: backup.savedAt };
  }

  const actions = {
    'tools:getState': getState,
    'tools:setNudge': setNudge,
    'tools:saveScratch': async ({ text }) => ({ scratch: await change(SCRATCH_KEY, () => kit.normalizeScratch(text)) }),
    'tools:getHistory': getHistory,
    'tools:clearHistory': clearHistory,
    'tools:setPrefs': setPrefs,
    'tools:addLater': addLater,
    'tools:removeLater': removeLater,
    'tools:openLater': openLater,
    'tools:parkTabs': parkTabs,
    'tools:keepCopy': keepCopy,
    'tools:dropCopy': dropCopy,
    'tools:setStep': setStep,
    'tools:saveStories': saveStories,
    'tools:saveSnippets': saveSnippets,
    'tools:startSprint': startSprint,
    'tools:stopSprint': stopSprint,
    'tools:getStats': getStats,
    'tools:getQuiet': getQuiet,
    'tools:markQuiet': markQuiet,
    'tools:makeBackup': makeBackup,
    'tools:restoreBackup': restoreBackup,
  };

  return {
    handle: async (message) => ({ ok: true, ...(await actions[message.action](message)) }),
    recordVisit,
    boardVerdicts,
    setupMenus,
    handleMenuClicked,
    finishSprint,
    ringNudges,
    openNudge,
  };
}
