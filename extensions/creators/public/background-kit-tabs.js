// Which tabs the page kit has reached, and which it zoomed or muted. Kept in session storage:
// Chrome can restart the service worker at any time, and a restarted worker must still be able
// to put every tab back the way it found it.
export const KIT_TABS_KEY = 'creatorsKitTabs';

const GROUPS = ['kitted', 'zoomed', 'muted'];
const quiet = (job) => Promise.resolve(job).catch(() => {});

export function createKitTabs() {
  let loading = null;
  const load = () =>
    (loading ??= chrome.storage.session
      .get(KIT_TABS_KEY)
      .then(({ [KIT_TABS_KEY]: saved }) =>
        Object.fromEntries(
          GROUPS.map((group) => [
            group,
            new Set(Array.isArray(saved?.[group]) ? saved[group].filter(Number.isInteger) : []),
          ]),
        ),
      ));
  const save = (sets) =>
    chrome.storage.session.set({
      [KIT_TABS_KEY]: Object.fromEntries(GROUPS.map((group) => [group, [...sets[group]]])),
    });

  const has = async (group, tabId) => (await load())[group].has(tabId);

  async function add(group, tabId) {
    const sets = await load();
    if (sets[group].has(tabId)) return;
    sets[group].add(tabId);
    await save(sets);
  }

  async function drop(tabId, groups = GROUPS) {
    const sets = await load();
    let changed = false;
    for (const group of groups) changed = sets[group].delete(tabId) || changed;
    if (changed) await save(sets);
  }

  /**
   * Text size and sound are separate. Each is changed only when it was asked for, and a tab the
   * creator had muted themselves is theirs to un-mute. `setZoom` is the creator asking for a
   * size on this tab, 100% included.
   */
  async function apply(tab, kit, { setZoom = false } = {}) {
    if (kit.zoom !== 1 || setZoom || (await has('zoomed', tab.id))) {
      await add('zoomed', tab.id);
      await quiet(chrome.tabs.setZoomSettings?.(tab.id, { scope: 'per-tab' }));
      await quiet(chrome.tabs.setZoom?.(tab.id, kit.zoom));
    }
    if (kit.muted && !(await has('muted', tab.id)) && tab.mutedInfo?.muted !== true) {
      await add('muted', tab.id);
      await quiet(chrome.tabs.update(tab.id, { muted: true }));
    } else if (!kit.muted && (await has('muted', tab.id))) {
      await drop(tab.id, ['muted']);
      await quiet(chrome.tabs.update(tab.id, { muted: false }));
    }
  }

  /** The tab gets back the text size its site normally has, and its sound if the kit took it. */
  async function restore(tabId) {
    const [zoomed, muted] = await Promise.all([has('zoomed', tabId), has('muted', tabId)]);
    await drop(tabId, ['zoomed', 'muted']);
    if (zoomed) {
      await quiet(chrome.tabs.setZoom?.(tabId, 0));
      await quiet(chrome.tabs.setZoomSettings?.(tabId, { scope: 'per-origin' }));
    }
    if (muted) await quiet(chrome.tabs.update(tabId, { muted: false }));
  }

  /** Every tab the kit reached, except `keep`, gets its page, text size and sound back. */
  async function leave(keep = null) {
    const sets = await load();
    const pages = [...sets.kitted].filter((id) => id !== keep);
    const changed = [...new Set([...sets.zoomed, ...sets.muted])].filter((id) => id !== keep);
    for (const id of pages) sets.kitted.delete(id);
    if (pages.length) await save(sets);
    await Promise.all([
      ...pages.map((id) =>
        quiet(chrome.tabs.sendMessage(id, { type: 'creators-kit', op: 'reset' })),
      ),
      ...changed.map(restore),
    ]);
  }

  return { has, add, drop, apply, leave };
}
