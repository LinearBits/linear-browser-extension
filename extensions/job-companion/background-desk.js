// One front door for the journal and the Tools tab, so the service worker wires
// a single service: its messages, alarms, notifications and right-click menu.
import { createJournal, JOURNAL_KEY, NUDGE_ALARM, NUDGE_NOTICE } from './background-journal.js';
import { createTools, SNIPPETS_KEY, SPRINT_ALARM } from './background-tools.js';

export const DESK_ALARMS = [NUDGE_ALARM, SPRINT_ALARM];

export function createDesk(deps) {
  const { extensionApi, companionKit: kit } = deps;
  const journal = createJournal(deps);

  /** The job the journal has for a page, in the shape a snippet reads. */
  async function readJournalEntry(url) {
    const key = kit.canonicalizeJobUrl(String(url || ''));
    const stored = (await extensionApi.storage.local.get(JOURNAL_KEY))?.[JOURNAL_KEY];
    const entry = kit.normalizeJournal(stored).find((item) => item.key === key);
    return entry ? { ...entry, canonicalUrl: entry.key } : null;
  }

  const tools = createTools({ ...deps, readJournalEntry });
  const actions = { ...journal.actions, ...tools.actions };

  extensionApi.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === 'local' && changes?.[SNIPPETS_KEY]) tools.buildMenus();
  });

  return {
    handles: (action) => Object.hasOwn(actions, action),
    handle: async (message) => ({ ok: true, ...(await actions[message.action](message)) }),
    noteVisit: journal.noteVisit,
    buildMenus: () => tools.buildMenus(),
    handleMenuClick: tools.handleMenuClick,
    /** After Chrome starts: reminders that came due while it was closed. */
    resume: () => journal.ring().catch(() => {}),
    handleAlarm(name) {
      if (name === NUDGE_ALARM) journal.ring().catch(() => {});
      else if (name === SPRINT_ALARM) tools.finishSprint().catch(() => {});
      else return false;
      return true;
    },
    handleNotificationClicked(id) {
      if (id === SPRINT_ALARM) extensionApi.notifications?.clear?.(id);
      else if (String(id).startsWith(NUDGE_NOTICE)) {
        journal.handleNotificationClicked(id).catch(() => {});
      } else return false;
      return true;
    },
  };
}
