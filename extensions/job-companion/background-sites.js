// Job sites from the Home tab: opening them, today's rounds, the reminder, the
// skip list, and saving jobs that are already open in tabs. The lists themselves
// are read and checked by the pure helpers in companion-kit-search.js.
import { boundedText, isRecord } from './background-helpers.js';

export const SITES_KEY = 'linearJobSitesV1';
export const SITE_SEARCH_KEY = 'linearJobSiteSearchV1';
export const SITE_ROUNDS_KEY = 'linearJobSiteRoundsV1';
export const SITE_REMINDER_KEY = 'linearJobSiteReminderV1';
// The day the reminder was last given, so it comes once a day.
export const SITE_REMINDED_KEY = 'linearJobSiteRemindedV1';
export const SKIPPED_KEY = 'linearJobSkippedCompaniesV1';
export const COMPARE_KEY = 'linearJobCompareV1';
export const SITES_ALARM = 'linear-job-site-rounds';
const MAX_OPEN_AT_ONCE = 12;

export function createSites(deps) {
  const {
    extensionApi,
    companionKit: kit,
    withStorageKeyLock,
    readBootstrapCache,
    cacheBootstrap,
    apiRequest,
    getSettings,
    connectionIsCurrent,
    openJobPages,
    readTabJob,
    lookupStatuses,
    importJobs,
  } = deps;
  const read = async (key) => (await extensionApi.storage.local.get(key))?.[key];
  const write = (key, value) => extensionApi.storage.local.set({ [key]: value });

  const readSites = async () => kit.normalizeSites(await read(SITES_KEY));
  const readRounds = async () => kit.normalizeRounds(await read(SITE_ROUNDS_KEY));
  const readReminder = async () => kit.normalizeReminder(await read(SITE_REMINDER_KEY));
  async function readSearch() {
    const stored = await read(SITE_SEARCH_KEY);
    const value = isRecord(stored) ? stored : {};
    return {
      set: isRecord(value.current),
      current: kit.normalizeSearch(value.current),
      saved: kit.normalizeSavedSearches(value.saved),
    };
  }

  /** The search Home shows: the member's own, or the first role set up in Linear Jobs. */
  async function currentSearch() {
    const { set, current } = await readSearch();
    if (set) return current;
    const bootstrap = await readBootstrapCache().catch(() => null);
    return kit.roleSearches(bootstrap?.searchRoles)[0]?.search || current;
  }

  /** The companies to skip: this browser's list and the one kept in Linear Jobs. */
  async function readSkipped() {
    const [own, bootstrap] = await Promise.all([
      read(SKIPPED_KEY),
      readBootstrapCache().catch(() => null),
    ]);
    return kit.normalizeSkipped([
      ...(Array.isArray(own) ? own : []),
      ...(Array.isArray(bootstrap?.preferences?.excludedCompanies)
        ? bootstrap.preferences.excludedCompanies
        : []),
    ]);
  }

  async function getHome() {
    const [sites, search, rounds, reminder, skipped, compare, pages] = await Promise.all([
      readSites(),
      readSearch(),
      readRounds(),
      readReminder(),
      readSkipped(),
      read(COMPARE_KEY),
      openJobPages().catch(() => []),
    ]);
    return {
      sites,
      search,
      rounds,
      reminder,
      skipped,
      compare: kit.normalizeCompare(compare),
      openJobCount: pages.length,
    };
  }

  const saveSites = (raw) =>
    withStorageKeyLock(SITES_KEY, async () => {
      const sites = kit.normalizeSites(raw);
      await write(SITES_KEY, sites);
      await scheduleReminder();
      return { sites };
    });

  const saveSearch = (raw) =>
    withStorageKeyLock(SITE_SEARCH_KEY, async () => {
      const value = isRecord(raw) ? raw : {};
      const stored = await readSearch();
      const next = {
        current: kit.normalizeSearch(value.current ?? stored.current),
        saved: kit.normalizeSavedSearches(value.saved ?? stored.saved),
      };
      await write(SITE_SEARCH_KEY, next);
      return { search: { set: true, ...next } };
    });

  async function knownIds(ids) {
    const sites = await readSites();
    return (Array.isArray(ids) ? ids : []).filter((id) => kit.findSite(sites, id));
  }

  async function markOpened(ids) {
    return withStorageKeyLock(SITE_ROUNDS_KEY, async () => {
      const rounds = kit.markOpened(await read(SITE_ROUNDS_KEY), ids);
      await write(SITE_ROUNDS_KEY, rounds);
      return rounds;
    });
  }

  const resetRounds = () =>
    withStorageKeyLock(SITE_ROUNDS_KEY, async () => {
      const rounds = kit.normalizeRounds(null);
      await write(SITE_ROUNDS_KEY, rounds);
      return { rounds };
    });

  async function openTab(options) {
    try {
      return await extensionApi.tabs.create(options);
    } catch (error) {
      // A reminder can be clicked while the browser has no window.
      const opened = await extensionApi.windows?.create?.({ url: options.url, focused: true });
      if (!opened) throw error;
      return opened.tabs?.[0];
    }
  }

  /** Opens sites with the search in place: one in front, or several behind this tab in a group. */
  async function openSites(ids, { search, focus = false } = {}) {
    const sites = await readSites();
    const wanted = [...new Set(Array.isArray(ids) ? ids : [])]
      .map((id) => kit.findSite(sites, id))
      .filter(Boolean);
    if (!wanted.length) throw new Error('Pick a job site to open.');
    const batch = wanted.slice(0, MAX_OPEN_AT_ONCE);
    const query = search ? kit.normalizeSearch(search) : await currentSearch();
    const several = batch.length > 1;
    const opened = [];
    for (const site of batch) {
      const tab = await openTab({ url: kit.siteLink(site, query).url, active: !several });
      if (focus && Number.isInteger(tab?.windowId)) {
        await Promise.resolve(
          extensionApi.windows?.update?.(tab.windowId, { focused: true }),
        ).catch(() => {});
      }
      opened.push({ site: site.id, tabId: tab?.id });
    }
    const tabIds = opened.map(({ tabId }) => tabId).filter(Number.isInteger);
    if (several && tabIds.length > 1) {
      await Promise.resolve(extensionApi.tabs.group?.({ tabIds })).catch(() => {});
    }
    return {
      opened: opened.map(({ site }) => site),
      left: wanted.length - batch.length,
      rounds: await markOpened(opened.map(({ site }) => site)),
    };
  }

  /** The next site not opened today, with the current search. */
  async function openNextSite(options = {}) {
    const { next } = kit.roundsProgress(await readSites(), await readRounds());
    if (!next) return { opened: [], left: 0, rounds: await readRounds() };
    return openSites([next.id], options);
  }

  async function scheduleReminder(now = new Date()) {
    const when = kit.nextReminderAt(await read(SITE_REMINDER_KEY), now);
    if (when) await extensionApi.alarms?.create?.(SITES_ALARM, { when });
    else await Promise.resolve(extensionApi.alarms?.clear?.(SITES_ALARM)).catch(() => {});
    return when;
  }

  const saveReminder = (raw, now = new Date()) =>
    withStorageKeyLock(SITE_REMINDER_KEY, async () => {
      const reminder = kit.normalizeReminder(raw);
      await write(SITE_REMINDER_KEY, reminder);
      // A time that has already passed today starts tomorrow.
      await write(SITE_REMINDED_KEY, kit.reminderDue(reminder, '', now) ? kit.dateKey(now) : '');
      return { reminder, nextAt: await scheduleReminder(now) };
    });

  /** Reminds once a day: at the chosen time, or when Chrome starts later that day. */
  async function remind(now = new Date()) {
    await scheduleReminder(now);
    if (!kit.reminderDue(await readReminder(), await read(SITE_REMINDED_KEY), now)) return;
    await write(SITE_REMINDED_KEY, kit.dateKey(now));
    const { left, total } = kit.roundsProgress(await readSites(), await readRounds(), now);
    if (!left.length) return;
    await extensionApi.notifications?.create?.(SITES_ALARM, {
      type: 'basic',
      iconUrl: extensionApi.runtime?.getURL?.('icons/icon128.png') || '',
      title: 'Time for your job sites',
      message:
        left.length === total
          ? `${total} site${total === 1 ? '' : 's'} to check today. Click to open ${left[0].name}.`
          : `${left.length} of ${total} sites left today. Click to open ${left[0].name}.`,
      priority: 1,
    });
  }

  async function handleNotificationClicked() {
    extensionApi.notifications?.clear?.(SITES_ALARM);
    await openNextSite({ focus: true });
  }

  /** Changes the list kept with the member's preferences in Linear Jobs. */
  async function syncSkipped(settings, { add = [], remove = [] }) {
    const bootstrap = await readBootstrapCache();
    if (!bootstrap?.serverCapabilities?.includes('excluded-companies')) return false;
    // Linear Jobs removes a name as it was written there, such as "Acme, Inc.".
    const written = (bootstrap.preferences?.excludedCompanies || []).filter((name) =>
      kit.isSkipped(remove, name),
    );
    const { excludedCompanies } = await apiRequest(
      '/excluded-companies',
      { method: 'PATCH', body: { add, remove: [...new Set([...remove, ...written])] } },
      settings,
    );
    if (!Array.isArray(excludedCompanies)) return false;
    const latest = (await readBootstrapCache()) || bootstrap;
    await cacheBootstrap({
      ...latest,
      preferences: {
        ...latest.preferences,
        excludedCompanies: kit.normalizeSkipped(excludedCompanies),
      },
    });
    return true;
  }

  async function setCompanySkipped(company, skip) {
    const name = boundedText(company, 120);
    if (!kit.companyKey(name)) throw new Error('This posting has no company name to skip.');
    return withStorageKeyLock(SKIPPED_KEY, async () => {
      const settings = await getSettings();
      const sync = (change) => syncSkipped(settings, change).catch(() => false);
      const own = kit.setSkipped(await read(SKIPPED_KEY), name, skip);
      // A removal goes alone and first: the names still waiting here may not fit a full list.
      const removed = !skip && (await sync({ remove: [name] }));
      const added = own.length > 0 && (await sync({ add: own }));
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed. Try again.');
      }
      await write(SKIPPED_KEY, added ? [] : own);
      const skipped = await readSkipped();
      return {
        skipped,
        synced: skip ? added : removed,
        stillSkipped: !skip && kit.isSkipped(skipped, name),
      };
    });
  }

  const skipsCompany = async (company) => kit.isSkipped(await readSkipped(), company);

  const setCompare = (raw) =>
    withStorageKeyLock(COMPARE_KEY, async () => {
      const compare = kit.normalizeCompare(raw);
      await write(COMPARE_KEY, compare);
      return { compare };
    });

  /** The job pages open in this browser, with the stage of each when Linear Jobs knows it. */
  async function getOpenJobs() {
    const tabs = await openJobPages();
    const statuses = tabs.length
      ? await lookupStatuses(tabs.map(({ url }) => url)).catch(() => ({}))
      : {};
    return {
      jobs: tabs.map(({ id, title, url }) => ({
        id,
        title: boundedText(title, 160),
        host: kit.siteHost(url),
        url,
        status: boundedText(statuses?.[kit.canonicalizeJobUrl(url)]?.status, 24) || 'untracked',
      })),
    };
  }

  /** Saves the chosen tabs. A tab that cannot be read is named, not guessed at. */
  async function saveOpenJobs(tabIds) {
    const chosen = new Set((Array.isArray(tabIds) ? tabIds : []).map(Number));
    const tabs = (await openJobPages()).filter(({ id }) => chosen.has(id));
    if (!tabs.length) throw new Error('Pick at least one open job.');
    const read = await Promise.all(tabs.map((tab) => readTabJob(tab).catch(() => null)));
    const jobs = read.filter(Boolean);
    const result = jobs.length
      ? await importJobs(jobs, { evidence: 'tab-import' })
      : { savedCount: 0, remaining: 0 };
    return {
      ...result,
      unread: tabs
        .filter((_, index) => !read[index])
        .map((tab) => boundedText(tab.title, 80) || kit.siteHost(tab.url)),
    };
  }

  const actions = {
    'sites:getHome': getHome,
    'sites:save': ({ sites }) => saveSites(sites),
    'sites:saveSearch': ({ search }) => saveSearch(search),
    'sites:open': ({ ids, search }) => openSites(ids, { search }),
    'sites:markOpened': async ({ ids }) => ({ rounds: await markOpened(await knownIds(ids)) }),
    'sites:resetRounds': resetRounds,
    'sites:setReminder': ({ reminder }) => saveReminder(reminder),
    'sites:setSkipped': ({ company, skip }) => setCompanySkipped(company, skip === true),
    'sites:setCompare': ({ compare }) => setCompare(compare),
    'sites:getOpenJobs': getOpenJobs,
    'sites:saveOpenJobs': ({ tabIds }) => saveOpenJobs(tabIds),
  };

  return {
    handle: async (message) => ({ ok: true, ...(await actions[message.action](message)) }),
    skipsCompany,
    readSkipped,
    remind,
    handleNotificationClicked,
  };
}
