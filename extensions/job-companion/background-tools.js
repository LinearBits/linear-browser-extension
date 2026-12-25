// The Tools tab: snippets and their right-click menu, parked tabs, the focus
// sprint, per-job checklists, the scratchpad and this browser's tool settings.
// The values are read and changed by the pure helpers in companion-kit-tools.js.
import { boundedText } from './background-helpers.js';

export const SNIPPETS_KEY = 'linearJobSnippetsV1';
export const SESSIONS_KEY = 'linearJobTabSetsV1';
export const SPRINT_KEY = 'linearJobSprintV1';
export const CHECKLISTS_KEY = 'linearJobChecklistsV1';
export const SCRATCH_KEY = 'linearJobScratchV1';
export const TOOL_PREFS_KEY = 'linearJobToolPrefsV1';
export const SPRINT_ALARM = 'linear-job-sprint';
export const SNIPPET_MENU = 'linear-job-snippet';
const MENU_SNIPPETS = 12;

/** Runs in the page: types into the field the member last clicked. Never submits. */
function insertIntoFocusedField(text) {
  let target = document.activeElement;
  while (target?.shadowRoot?.activeElement) target = target.shadowRoot.activeElement;
  if (!target) return false;
  const tag = target.tagName;
  const typed = tag === 'INPUT' ? String(target.type || 'text').toLowerCase() : '';
  if (tag === 'TEXTAREA' || (tag === 'INPUT' && /^(text|search|email|url|tel|)$/.test(typed))) {
    if (target.readOnly || target.disabled) return false;
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const next = `${target.value.slice(0, start)}${text}${target.value.slice(end)}`;
    // The page's framework only notices a value set through the element's own setter.
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(target, next);
    target.setSelectionRange?.(start + text.length, start + text.length);
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  if (target.isContentEditable) {
    target.focus();
    return document.execCommand('insertText', false, text);
  }
  return false;
}

export function createTools(deps) {
  const {
    extensionApi,
    companionKit: kit,
    withStorageKeyLock,
    getActiveTab,
    readBootstrapCache,
    readJournalEntry,
    ACTIVITY_KEY,
  } = deps;
  const read = async (key) => (await extensionApi.storage.local.get(key))?.[key];
  const write = (key, value) => extensionApi.storage.local.set({ [key]: value });

  async function getAll() {
    const stored = await extensionApi.storage.local.get([
      SNIPPETS_KEY,
      SESSIONS_KEY,
      SPRINT_KEY,
      SCRATCH_KEY,
      TOOL_PREFS_KEY,
      CHECKLISTS_KEY,
    ]);
    return {
      snippets: kit.normalizeSnippets(stored?.[SNIPPETS_KEY]),
      sessions: kit.normalizeSessions(stored?.[SESSIONS_KEY]),
      sprint: kit.normalizeSprint(stored?.[SPRINT_KEY]),
      scratch: kit.normalizeScratch(stored?.[SCRATCH_KEY]),
      prefs: kit.normalizeToolPrefs(stored?.[TOOL_PREFS_KEY]),
      checklistTemplate: kit.normalizeChecklists(stored?.[CHECKLISTS_KEY]).template,
    };
  }

  // ----------------------------------------------------------------- Snippets
  const saveSnippets = ({ snippets }) =>
    withStorageKeyLock(SNIPPETS_KEY, async () => {
      const next = kit.normalizeSnippets(snippets);
      await write(SNIPPETS_KEY, next);
      buildMenus(next);
      return { snippets: next };
    });

  const countUse = (id) =>
    withStorageKeyLock(SNIPPETS_KEY, async () => {
      const snippets = kit
        .normalizeSnippets(await read(SNIPPETS_KEY))
        .map((snippet) => (snippet.id === id ? { ...snippet, uses: snippet.uses + 1 } : snippet));
      await write(SNIPPETS_KEY, snippets);
    }).catch(() => {});

  /** The job a tab shows, as the journal knows it, so {company} and {role} have a value. */
  async function valuesFor(tab, job) {
    const profile = (await Promise.resolve(readBootstrapCache?.()).catch(() => null))
      ?.profileSummary;
    const known = job || (await Promise.resolve(readJournalEntry?.(tab?.url)).catch(() => null));
    return kit.snippetValues(known || {}, profile || {});
  }

  async function insertText(tab, text, frameId) {
    if (!tab?.id) throw new Error('Open the page with the form first.');
    const target = Number.isInteger(frameId)
      ? { tabId: tab.id, frameIds: [frameId] }
      : { tabId: tab.id };
    let done;
    try {
      [done] = await extensionApi.scripting.executeScript({
        target,
        func: insertIntoFocusedField,
        args: [text],
      });
    } catch {
      throw new Error('Companion cannot type on this page. The text was copied instead.');
    }
    if (!done?.result)
      throw new Error('Click the field first, then insert. The text was copied instead.');
    return true;
  }

  async function insertSnippet({ id, job }) {
    const snippet = kit.normalizeSnippets(await read(SNIPPETS_KEY)).find((item) => item.id === id);
    if (!snippet) throw new Error('That snippet is gone.');
    const tab = await getActiveTab();
    const { text, missing } = kit.fillSnippet(snippet.text, await valuesFor(tab, job));
    await insertText(tab, text);
    await countUse(id);
    return { inserted: true, missing };
  }

  /** The right-click menu in a text field: the snippets used most, to insert in place. */
  function buildMenus(snippets) {
    const menus = extensionApi.contextMenus;
    if (!menus?.create) return;
    Promise.resolve(snippets ?? read(SNIPPETS_KEY))
      .then(async (stored) => {
        const all = kit.normalizeSnippets(stored);
        await Promise.resolve(menus.remove?.(SNIPPET_MENU)).catch(() => {});
        if (!all.length) return;
        menus.create(
          { id: SNIPPET_MENU, title: 'Insert snippet', contexts: ['editable'] },
          () => void extensionApi.runtime?.lastError,
        );
        for (const snippet of [...all].sort((a, b) => b.uses - a.uses).slice(0, MENU_SNIPPETS)) {
          menus.create(
            {
              id: `${SNIPPET_MENU}:${snippet.id}`,
              parentId: SNIPPET_MENU,
              title: snippet.name.replace(/&/g, '&&'),
              contexts: ['editable'],
            },
            () => void extensionApi.runtime?.lastError,
          );
        }
      })
      .catch(() => {});
  }

  /** True when the click was on a snippet, which is then typed into that field. */
  async function handleMenuClick(info, tab) {
    const menuId = String(info?.menuItemId || '');
    if (!menuId.startsWith(`${SNIPPET_MENU}:`)) return false;
    const id = menuId.slice(SNIPPET_MENU.length + 1);
    const snippet = kit.normalizeSnippets(await read(SNIPPETS_KEY)).find((item) => item.id === id);
    if (!snippet) return true;
    const { text } = kit.fillSnippet(snippet.text, await valuesFor(tab));
    await insertText(tab, text, info.frameId).catch(() => {});
    await countUse(id);
    return true;
  }

  // -------------------------------------------------------------- Parked tabs
  async function windowTabs() {
    const tabs = await extensionApi.tabs.query({ currentWindow: true });
    return tabs.filter((tab) => /^https?:\/\//i.test(tab.url || '') && !tab.incognito);
  }

  /** Keeps the window's pages as one set, and closes them when asked. This tab stays. */
  const parkTabs = ({ name, close }) =>
    withStorageKeyLock(SESSIONS_KEY, async () => {
      const tabs = await windowTabs();
      const [session] = kit.normalizeSessions([
        { name: boundedText(name, 60), at: Date.now(), tabs },
      ]);
      if (!session) throw new Error('No web pages are open in this window.');
      const sessions = kit.normalizeSessions([
        session,
        ...kit.normalizeSessions(await read(SESSIONS_KEY)),
      ]);
      await write(SESSIONS_KEY, sessions);
      if (close === true) {
        const kept = new Set(session.tabs.map(({ url }) => url));
        const ids = tabs.filter((tab) => !tab.active && kept.has(tab.url)).map((tab) => tab.id);
        if (ids.length) await Promise.resolve(extensionApi.tabs.remove(ids)).catch(() => {});
      }
      return { sessions, parked: session.tabs.length };
    });

  async function openSession({ id }) {
    const session = kit.normalizeSessions(await read(SESSIONS_KEY)).find((item) => item.id === id);
    if (!session) throw new Error('That set of tabs is gone.');
    const tabIds = [];
    for (const { url } of session.tabs) {
      const tab = await extensionApi.tabs.create({ url, active: false });
      if (Number.isInteger(tab?.id)) tabIds.push(tab.id);
    }
    if (tabIds.length > 1) {
      const groupId = await Promise.resolve(extensionApi.tabs.group?.({ tabIds })).catch(
        () => null,
      );
      if (Number.isInteger(groupId)) {
        await Promise.resolve(
          extensionApi.tabGroups?.update?.(groupId, { title: session.name.slice(0, 30) }),
        ).catch(() => {});
      }
    }
    return { opened: tabIds.length };
  }

  const removeSession = ({ id }) =>
    withStorageKeyLock(SESSIONS_KEY, async () => {
      const sessions = kit
        .normalizeSessions(await read(SESSIONS_KEY))
        .filter((item) => item.id !== id);
      await write(SESSIONS_KEY, sessions);
      return { sessions };
    });

  // ------------------------------------------------------------- Focus sprint
  async function appliedToday(now = Date.now()) {
    const start = new Date(now).setHours(0, 0, 0, 0);
    const activity = await read(ACTIVITY_KEY);
    return (Array.isArray(activity) ? activity : []).filter(
      (item) => item?.status === 'applied' && Date.parse(item.at) >= start,
    ).length;
  }

  const startSprint = ({ minutes, goal }) =>
    withStorageKeyLock(SPRINT_KEY, async () => {
      const sprint = kit.startSprint(await read(SPRINT_KEY), {
        minutes,
        goal,
        applied: await appliedToday(),
      });
      await write(SPRINT_KEY, sprint);
      await extensionApi.alarms?.create?.(SPRINT_ALARM, {
        when: sprint.current.startedAt + sprint.current.minutes * 60_000,
      });
      return { sprint, applied: sprint.current.appliedAtStart };
    });

  const stopSprint = (now = Date.now()) =>
    withStorageKeyLock(SPRINT_KEY, async () => {
      const before = kit.normalizeSprint(await read(SPRINT_KEY));
      const applied = await appliedToday(now);
      const sprint = kit.endSprint(before, { applied }, now);
      await write(SPRINT_KEY, sprint);
      await Promise.resolve(extensionApi.alarms?.clear?.(SPRINT_ALARM)).catch(() => {});
      return {
        sprint,
        made: before.current ? Math.max(0, applied - before.current.appliedAtStart) : 0,
        goal: before.current?.goal || 0,
      };
    });

  /** The sprint's alarm: logs the sprint and tells the member how it went. */
  async function finishSprint() {
    const { made, goal, sprint } = await stopSprint();
    const minutes = sprint.log[0]?.minutes || 0;
    if (!minutes) return;
    await extensionApi.notifications?.create?.(SPRINT_ALARM, {
      type: 'basic',
      iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
      title: 'Sprint done',
      message: goal
        ? `${minutes} minutes. ${made} of ${goal} application${goal === 1 ? '' : 's'} sent. Take a break.`
        : `${minutes} minutes of job search. Take a break.`,
      priority: 1,
    });
  }

  async function sprintState() {
    return { sprint: kit.normalizeSprint(await read(SPRINT_KEY)), applied: await appliedToday() };
  }

  // -------------------------------------------- Checklists, scratchpad, prefs
  async function getChecklist({ key }) {
    const store = await read(CHECKLISTS_KEY);
    const link = boundedText(key, 600);
    return {
      items: kit.checklistFor(store, link),
      saved: Boolean(kit.normalizeChecklists(store).jobs[link]),
    };
  }

  const saveChecklist = ({ key, items, title }) =>
    withStorageKeyLock(CHECKLISTS_KEY, async () => {
      const link = boundedText(key, 600);
      const store = kit.saveChecklist(await read(CHECKLISTS_KEY), link, items, title);
      await write(CHECKLISTS_KEY, store);
      return { items: store.jobs[link]?.items || [] };
    });

  const saveChecklistTemplate = ({ template }) =>
    withStorageKeyLock(CHECKLISTS_KEY, async () => {
      const store = kit.normalizeChecklists({
        ...kit.normalizeChecklists(await read(CHECKLISTS_KEY)),
        template,
      });
      await write(CHECKLISTS_KEY, store);
      return { template: store.template };
    });

  async function saveScratch({ text }) {
    const scratch = kit.normalizeScratch(text);
    await write(SCRATCH_KEY, scratch);
    return { scratch };
  }

  const setPrefs = ({ prefs }) =>
    withStorageKeyLock(TOOL_PREFS_KEY, async () => {
      const next = kit.normalizeToolPrefs({
        ...kit.normalizeToolPrefs(await read(TOOL_PREFS_KEY)),
        ...(prefs && typeof prefs === 'object' ? prefs : {}),
      });
      await write(TOOL_PREFS_KEY, next);
      return { prefs: next };
    });

  const actions = {
    'tools:get': getAll,
    'tools:saveSnippets': saveSnippets,
    'tools:insertSnippet': insertSnippet,
    'tools:countSnippet': async ({ id }) => {
      await countUse(boundedText(id, 40));
      return {};
    },
    'tools:parkTabs': parkTabs,
    'tools:openSession': openSession,
    'tools:removeSession': removeSession,
    'tools:sprint': sprintState,
    'tools:startSprint': startSprint,
    'tools:stopSprint': () => stopSprint(),
    'tools:getChecklist': getChecklist,
    'tools:saveChecklist': saveChecklist,
    'tools:saveChecklistTemplate': saveChecklistTemplate,
    'tools:saveScratch': saveScratch,
    'tools:setPrefs': setPrefs,
  };

  return { actions, buildMenus, handleMenuClick, finishSprint };
}
