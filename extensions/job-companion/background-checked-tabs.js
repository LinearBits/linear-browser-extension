// The last job checked in each open tab. Kept for the browser session, so a tab the
// user comes back to does not show the same notice again after Chrome put the
// extension to sleep. It holds marks of the page, never its address or text.
import { isRecord } from './background-helpers.js';

const CHECKED_TABS_KEY = 'linearJobCheckedTabsV1';

export function createCheckedTabs(extensionApi) {
  let loading = null;

  function area() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  function load() {
    loading ??= Promise.resolve(area()?.get(CHECKED_TABS_KEY))
      .catch(() => null)
      .then((stored) => {
        const tabs = stored?.[CHECKED_TABS_KEY];
        return new Map(Object.entries(isRecord(tabs) ? tabs : {}));
      });
    return loading;
  }

  async function get(tabId) {
    return (await load()).get(String(tabId)) || null;
  }

  async function set(tabId, record) {
    const tabs = await load();
    if (record) tabs.set(String(tabId), record);
    else if (!tabs.delete(String(tabId))) return;
    await Promise.resolve(
      area()?.set({ [CHECKED_TABS_KEY]: Object.fromEntries(tabs) }),
    ).catch(() => {});
  }

  return { get, set };
}
