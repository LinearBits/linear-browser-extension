// One job search, and the link it becomes on each site; the member's own list of
// sites, saved searches and today's rounds, as stored values are read back.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const { JOB_SITES, DEFAULT_SITE_IDS } = globalThis.__linearJobKitParts;
  const BY_ID = new Map(JOB_SITES.map((item) => [item.id, item]));
  const POSTED = Object.freeze({ day: 'Past day', week: 'Past week', month: 'Past month' });
  const JOB_TYPES = Object.freeze({
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    internship: 'Internship',
  });
  const MAX_CUSTOM_SITES = 40;
  const MAX_SAVED_SEARCHES = 20;
  const MAX_SITE_IDS = 200;

  const record = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const words = (value, max = 120) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  // Letters stay as typed: StepStone finds 627 jobs for bürokaufmann and none for burokaufmann.
  const slug = (value) =>
    words(value)
      .toLowerCase()
      .normalize('NFC')
      .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, '-')
      .replace(/^-+|-+$/g, '');

  /** An http(s) address with no sign-in details in it, or ''. */
  function safeSiteUrl(raw) {
    const typed = String(raw ?? '').trim();
    if (!typed || typed.length > 2000) return '';
    try {
      const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
      return url.hostname.includes('.') || url.hostname === 'localhost' ? url.href : '';
    } catch {
      return '';
    }
  }

  function siteHost(raw) {
    try {
      return new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function normalizeSearch(raw) {
    const value = record(raw);
    return {
      role: words(value.role),
      place: words(value.place),
      posted: Object.hasOwn(POSTED, value.posted) ? value.posted : '',
      remote: value.remote === true,
      type: Object.hasOwn(JOB_TYPES, value.type) ? value.type : '',
    };
  }

  const searchKey = (search) =>
    JSON.stringify(Object.values(normalizeSearch(search))).toLowerCase();

  function searchLabel(raw) {
    const search = normalizeSearch(raw);
    return (
      [
        search.role,
        search.remote ? 'Remote' : '',
        search.place,
        JOB_TYPES[search.type],
        POSTED[search.posted],
      ]
        .filter(Boolean)
        .join(' · ') || 'Any job'
    );
  }

  function normalizeSavedSearches(raw) {
    const seen = new Set();
    return list(raw)
      .map((item) => normalizeSearch(item))
      .filter((search) => {
        const key = searchKey(search);
        if ((!search.role && !search.place) || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_SAVED_SEARCHES);
  }

  /** The roles set up in Linear Jobs, as searches, the main one first. */
  function roleSearches(roles) {
    return list(roles)
      .map(record)
      .filter((role) => !role.paused)
      .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)))
      .map((role) => ({
        name: role.name,
        search: normalizeSearch({
          role: role.titles?.[0] || role.name,
          place: role.locations?.[0] || '',
          remote: role.remotePref === 'remote',
          type: role.jobTypes?.length === 1 ? role.jobTypes[0] : '',
        }),
      }))
      .filter((role) => role.search.role);
  }

  /** Puts typed words into a template, then drops every parameter that stayed empty. */
  function fillTemplate(template, { role, place }) {
    const [path, query = ''] = template.split('?');
    const url = new URL(
      path
        .replaceAll('{role-slug}', encodeURIComponent(slug(role)))
        .replaceAll('{place-slug}', encodeURIComponent(slug(place)))
        .replaceAll('{role}', encodeURIComponent(role))
        .replaceAll('{place}', encodeURIComponent(place)),
    );
    for (const [key, raw] of new URLSearchParams(query)) {
      const value = words(raw.replaceAll('{role}', role).replaceAll('{place}', place), 300);
      if (value) url.searchParams.append(key, value);
    }
    return url;
  }

  /** A template for the member's own site, when its address already holds their search. */
  function searchTemplate(rawUrl, rawSearch) {
    const { role, place } = normalizeSearch(rawSearch);
    const address = safeSiteUrl(rawUrl);
    if (!address || !role) return '';
    const url = new URL(address);
    const same = (value, typed) => typed && words(value).toLowerCase() === typed.toLowerCase();
    let found = false;
    const pairs = [...url.searchParams].map(([key, value]) => {
      if (same(value, role)) {
        found = true;
        return `${encodeURIComponent(key)}={role}`;
      }
      return `${encodeURIComponent(key)}=${same(value, place) ? '{place}' : encodeURIComponent(value)}`;
    });
    return found ? `${url.origin}${url.pathname}?${pairs.join('&')}` : '';
  }

  /**
   * The link that runs `search` on `target`, and which parts of it the site takes.
   * A site whose link takes no search opens on its jobs page.
   */
  function siteLink(target, rawSearch = {}) {
    const search = normalizeSearch(rawSearch);
    const { role, place, posted, remote, type } = search;
    // Words that are part of the path are needed; ones in the query can be left out.
    const usable = (template) =>
      template &&
      [
        ['{role', role],
        ['{place', place],
      ].every(([part, typed]) => slug(typed) || !template.split('?')[0].includes(part));
    const template = [place && target.placed, target.search].find(usable);
    if (!template) return { url: target.url, carries: [] };
    const takesPlace = /\{place(?:-slug)?\}/.test(template);
    const remotePlace = remote && !place && target.remotePlace ? target.remotePlace : '';
    const url = fillTemplate(template, {
      role: remote && target.remoteWord ? `${role} remote`.trim() : role,
      place: place || remotePlace,
    });
    const carries = [...(role ? ['role'] : []), ...(place && takesPlace ? ['place'] : [])];
    const add = (part, params) => {
      if (!params) return;
      for (const [key, value] of new URLSearchParams(params)) url.searchParams.set(key, value);
      carries.push(part);
    };
    if (posted) add('posted', target.posted?.[posted]);
    if (type) add('type', target.type?.[type]);
    if (remote) {
      if (target.remote) add('remote', target.remote);
      else if (target.remoteOnly || remotePlace || target.remoteWord) carries.push('remote');
    }
    return carries.length ? { url: url.href, carries } : { url: target.url, carries };
  }

  const PART_NAMES = { place: 'place', posted: 'date posted', type: 'job type', remote: 'remote' };

  /** The parts of the search a site will not apply by itself, in words. */
  function leftOut(target, rawSearch) {
    const search = normalizeSearch(rawSearch);
    const { carries } = siteLink(target, search);
    if (searchKey(search) === searchKey({})) return [];
    if (!carries.length) return ['search'];
    return Object.keys(PART_NAMES)
      .filter((part) => search[part] && !carries.includes(part))
      .map((part) => PART_NAMES[part]);
  }

  function normalizeCustomSite(raw) {
    const value = record(raw);
    const url = safeSiteUrl(value.url);
    if (!url) return null;
    const host = siteHost(url);
    const template = safeSiteUrl(
      String(value.search ?? '').replaceAll(/\{(role|place)\}/g, '__$1__'),
    )
      ? String(value.search).trim()
      : '';
    return {
      id: /^own-[a-z0-9]{4,24}$/.test(value.id) ? value.id : `own-${hash(url)}`,
      name: words(value.name, 60) || host,
      group: 'own',
      url,
      ...(/\{role\}/.test(template) ? { search: template } : {}),
    };
  }

  function hash(value) {
    let result = 5381;
    for (const char of String(value)) result = ((result * 33) ^ char.codePointAt(0)) >>> 0;
    return result.toString(36).padStart(6, '0');
  }

  /** The stored list: which sites show, in what order, as a grid or a list. */
  function normalizeSites(raw) {
    const value = record(raw);
    const custom = [];
    for (const item of list(value.custom)) {
      const own = normalizeCustomSite(item);
      if (own && !custom.some(({ id }) => id === own.id)) custom.push(own);
      if (custom.length === MAX_CUSTOM_SITES) break;
    }
    const known = new Set([...BY_ID.keys(), ...custom.map(({ id }) => id)]);
    const order = Array.isArray(value.order)
      ? [...new Set(value.order)].filter((id) => known.has(id)).slice(0, MAX_SITE_IDS)
      : [...DEFAULT_SITE_IDS];
    return { view: value.view === 'list' ? 'list' : 'grid', order, custom };
  }

  function findSite(sites, id) {
    return BY_ID.get(id) || sites.custom.find((item) => item.id === id) || null;
  }

  const mySites = (sites) => sites.order.map((id) => findSite(sites, id)).filter(Boolean);

  function moveSite(sites, id, index) {
    const from = sites.order.indexOf(id);
    if (from < 0) return sites;
    const order = sites.order.filter((item) => item !== id);
    order.splice(Math.max(0, Math.min(order.length, index)), 0, id);
    return { ...sites, order };
  }

  function addSite(sites, site) {
    if (typeof site === 'string') {
      return BY_ID.has(site) && !sites.order.includes(site)
        ? { ...sites, order: [...sites.order, site] }
        : sites;
    }
    const own = normalizeCustomSite(site);
    if (!own) return sites;
    const known = sites.custom.some(({ id }) => id === own.id);
    if (!known && sites.custom.length >= MAX_CUSTOM_SITES) return sites;
    const custom = [...sites.custom.filter(({ id }) => id !== own.id), own];
    const order = sites.order.includes(own.id) ? sites.order : [...sites.order, own.id];
    return { ...sites, custom, order };
  }

  function removeSite(sites, id) {
    return {
      ...sites,
      order: sites.order.filter((item) => item !== id),
      custom: sites.custom.filter((item) => item.id !== id),
    };
  }

  const dateKey = (date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

  /** The sites opened today. Yesterday's rounds are forgotten, not kept as history. */
  function normalizeRounds(raw, now = new Date()) {
    const value = record(raw);
    const day = dateKey(now);
    return {
      day,
      done:
        value.day === day ? [...new Set(list(value.done).map(String))].slice(0, MAX_SITE_IDS) : [],
    };
  }

  function markOpened(rounds, ids, now = new Date()) {
    const today = normalizeRounds(rounds, now);
    return { ...today, done: [...new Set([...today.done, ...ids])].slice(0, MAX_SITE_IDS) };
  }

  function roundsProgress(sites, rounds, now = new Date()) {
    const today = normalizeRounds(rounds, now);
    const all = mySites(sites);
    const left = all.filter(({ id }) => !today.done.includes(id));
    return { total: all.length, checked: all.length - left.length, left, next: left[0] || null };
  }

  /** The site a page belongs to: one the member shows first, then any in the catalog. */
  function siteForUrl(sites, rawUrl) {
    const host = siteHost(rawUrl);
    if (!host) return null;
    const owns = (item) => {
      const itemHost = siteHost(item.url);
      return host === itemHost || host.endsWith(`.${itemHost}`);
    };
    return mySites(sites).find(owns) || JOB_SITES.find(owns) || null;
  }

  /** Reminder time as HH:MM on chosen weekdays (0 is Sunday). */
  function normalizeReminder(raw) {
    const value = record(raw);
    const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value.time ?? '')) || [];
    return {
      on: value.on === true,
      time: hour ? `${hour}:${minute}` : '09:00',
      weekdaysOnly: value.weekdaysOnly !== false,
    };
  }

  function nextReminderAt(raw, now = new Date()) {
    const reminder = normalizeReminder(raw);
    if (!reminder.on) return 0;
    const [hour, minute] = reminder.time.split(':').map(Number);
    for (let day = 0; day < 8; day += 1) {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hour, minute);
      const weekend = at.getDay() === 0 || at.getDay() === 6;
      if (at > now && !(reminder.weekdaysOnly && weekend)) return at.getTime();
    }
    return 0;
  }

  /** Whether today's reminder has come up and was not given yet. */
  function reminderDue(raw, remindedOn, now = new Date()) {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const at = nextReminderAt(raw, new Date(midnight.getTime() - 1));
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    return at > 0 && at <= now.getTime() && at < tomorrow && remindedOn !== dateKey(now);
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    POSTED,
    SEARCH_JOB_TYPES: JOB_TYPES,
    safeSiteUrl,
    siteHost,
    normalizeSearch,
    normalizeSavedSearches,
    roleSearches,
    MAX_CUSTOM_SITES,
    searchKey,
    searchLabel,
    searchTemplate,
    siteLink,
    leftOut,
    normalizeCustomSite,
    normalizeSites,
    findSite,
    mySites,
    moveSite,
    addSite,
    removeSite,
    normalizeRounds,
    markOpened,
    roundsProgress,
    siteForUrl,
    normalizeReminder,
    nextReminderAt,
    reminderDue,
    dateKey,
  };
})();
