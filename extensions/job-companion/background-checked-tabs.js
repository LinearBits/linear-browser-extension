// The last job checked in each open tab. Kept for the browser session, so a tab the
// user comes back to does not show the same notice again after Chrome put the
// extension to sleep. It holds marks of the page, never its address or text.
import { isRecord } from './background-helpers.js';

const CHECKED_TABS_KEY = 'linearJobCheckedTabsV1';

const NOTICE_MARKS_KEY = 'linearJobNoticeMarksV1';

export const createCheckedTabs = (extensionApi) => createTabMarks(extensionApi, CHECKED_TABS_KEY);
/** What a tab's latest notice was about, so its buttons outlive the worker. */
export const createNoticeMarks = (extensionApi) => createTabMarks(extensionApi, NOTICE_MARKS_KEY);

function createTabMarks(extensionApi, storageKey) {
  let loading = null;

  function area() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  function load() {
    loading ??= Promise.resolve(area()?.get(storageKey))
      .catch(() => null)
      .then((stored) => {
        const tabs = stored?.[storageKey];
        return new Map(Object.entries(isRecord(tabs) ? tabs : {}));
      });
    return loading;
  }

  async function save(tabs) {
    await Promise.resolve(area()?.set({ [storageKey]: Object.fromEntries(tabs) })).catch(() => {});
  }

  async function get(tabId) {
    return (await load()).get(String(tabId)) || null;
  }

  async function set(tabId, record) {
    const tabs = await load();
    if (record) tabs.set(String(tabId), record);
    else if (!tabs.delete(String(tabId))) return;
    await save(tabs);
  }

  /** The tab's record if it is the one named, handed out only once. */
  async function take(tabId, id) {
    const tabs = await load();
    const record = tabs.get(String(tabId));
    if (!record || record.id !== id) return null;
    tabs.delete(String(tabId));
    await save(tabs);
    return record;
  }

  return { get, set, take };
}
