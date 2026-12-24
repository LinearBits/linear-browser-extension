// The job sites on the Home tab: one search for all of them, buttons to reorder as
// a grid or a list, today's rounds, and the editor that adds and removes sites.
globalThis.LinearJobPopupSites = function createPopupSites(ctx) {
  const { extensionApi, kit, state, send, setStatus } = ctx;
  const $ = (id) => document.getElementById(id);
  const list = $('siteList');
  const SAVE_DELAY_MS = 300;
  let home = null;
  let search = kit.normalizeSearch(null);
  let editing = false;
  let saveTimer = null;
  let savingSites = 0;
  let listIsStale = false;
  let searchTouched = false;
  const icons = new Map();
  let blankIcon = null;

  const element = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const glyph = (id) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'i');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  };
  const fail = (error) => setStatus(error?.message || String(error), 'err');
  const announce = (text) => {
    $('siteAnnounce').textContent = text;
  };

  async function readIcon(pageUrl) {
    const url = extensionApi.runtime?.getURL?.(
      `/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`,
    );
    if (!url) return null;
    const response = await fetch(url);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      url,
      print: `${bytes.length}:${bytes.reduce((sum, byte) => (sum * 31 + byte) >>> 0, 7)}`,
    };
  }

  // Chrome returns a blank globe for a site this browser has not opened; its initial says more.
  async function siteIcon(site) {
    const host = kit.siteHost(site.url);
    if (!icons.has(host)) {
      blankIcon ||= readIcon('https://no-icon.invalid/').catch(() => null);
      icons.set(
        host,
        Promise.all([readIcon(site.url), blankIcon])
          .then(([own, blank]) => (own && own.print !== blank?.print ? own.url : ''))
          .catch(() => ''),
      );
    }
    return icons.get(host);
  }

  function iconFor(site) {
    const holder = element('span', 'site-icon', site.name.slice(0, 1).toUpperCase());
    holder.setAttribute('aria-hidden', 'true');
    holder.dataset.hue = companyHue(site.name);
    siteIcon(site).then((src) => {
      if (!src) return;
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      image.src = src;
      holder.replaceChildren(image);
      holder.dataset.icon = 'true';
    });
    return holder;
  }

  /** What the member will find there, said before they click. */
  function siteNote(site) {
    const missing = kit.leftOut(site, search);
    if (missing[0] === 'search') return 'Opens its jobs page. Type your search there.';
    return missing.length ? `Set ${missing.join(' and ')} on the site.` : '';
  }

  function siteTile(site, index, total) {
    const item = element('li', 'site');
    item.dataset.sortId = site.id;
    const link = element('a', 'site-tile');
    const opened = kit.normalizeRounds(home.rounds).done.includes(site.id);
    const note = siteNote(site);
    link.href = kit.siteLink(site, search).url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.draggable = false;
    link.dataset.focusKey = `open ${site.id}`;
    link.title = [site.name, note, opened ? 'Opened today.' : ''].filter(Boolean).join('\n');
    link.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
    const copy = element('span', 'site-copy');
    copy.append(element('span', 'site-name', site.name));
    if (home.sites.view === 'list' && note) copy.append(element('span', 'site-note', note));
    link.append(iconFor(site), copy);
    if (opened) {
      item.dataset.opened = 'true';
      const mark = element('span', 'site-opened');
      mark.append(glyph('i-check'), element('span', 'sr-only', 'Opened today'));
      link.append(mark);
    }
    link.addEventListener('click', (event) => {
      if (editing) {
        event.preventDefault();
        return;
      }
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        markOpened(site.id);
        return;
      }
      event.preventDefault();
      open([site.id]).catch(fail);
    });
    link.addEventListener('auxclick', (event) => {
      if (event.button === 1 && !editing) markOpened(site.id);
    });
    item.append(link);
    if (editing) item.append(editRow(site, index, total));
    return item;
  }

  function editRow(site, index, total) {
    const row = element('div', 'site-edit');
    const control = (action, label, icon, disabled, run) => {
      const button = element('button', 'icon-btn');
      button.dataset.action = action;
      button.dataset.focusKey = `${action} ${site.id}`;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.disabled = disabled;
      button.append(glyph(icon));
      button.addEventListener('click', run);
      row.append(button);
    };
    control('earlier', `Move ${site.name} earlier`, 'i-chev', index === 0, () =>
      move(site.id, index - 1, { action: 'earlier' }),
    );
    control('later', `Move ${site.name} later`, 'i-chev', index === total - 1, () =>
      move(site.id, index + 1, { action: 'later' }),
    );
    control('remove', `Remove ${site.name}`, 'i-x', false, () => remove(site));
    return row;
  }

  function renderList() {
    // Items under a finger or on their way to a new place stay until they rest.
    listIsStale = sortable.isBusy();
    if (listIsStale) return;
    const mine = kit.mySites(home.sites);
    list.dataset.view = home.sites.view;
    list.dataset.editing = String(editing);
    redrawKeepingFocus(
      list,
      mine.map((site, index) => siteTile(site, index, mine.length)),
    );
    list.hidden = !mine.length;
    $('siteEmpty').hidden = mine.length > 0;
    for (const view of ['grid', 'list']) {
      $(`siteView${view === 'grid' ? 'Grid' : 'List'}`).setAttribute(
        'aria-pressed',
        String(home.sites.view === view),
      );
    }
  }

  function renderRounds() {
    const { total, checked, left, next } = kit.roundsProgress(home.sites, home.rounds);
    $('siteProgress').textContent = !total || !checked ? '' : `${checked} of ${total} opened today`;
    const done = total > 0 && !left.length;
    $('siteRounds').hidden = !total || editing;
    $('openNextSite').hidden = done;
    $('openNextSite').textContent = next ? `Open ${next.name}` : '';
    $('openNextSite').title = 'Open the next site you have not opened today';
    $('openLeftSites').hidden = done || left.length < 2;
    const batch = Math.min(left.length, 12);
    $('openLeftSites').textContent = checked ? `Open the other ${batch}` : `Open all ${batch}`;
    $('restartRounds').hidden = !done;
  }

  function renderSearch() {
    if (document.activeElement !== $('siteRole')) $('siteRole').value = search.role;
    if (document.activeElement !== $('sitePlace')) $('sitePlace').value = search.place;
    $('sitePosted').value = search.posted;
    $('siteType').value = search.type;
    $('siteRemote').setAttribute('aria-checked', String(search.remote));
    $('siteRemote').textContent = search.remote ? 'On' : 'Off';
    const count = [search.posted, search.type, search.remote].filter(Boolean).length;
    $('siteFilterCount').textContent = count ? String(count) : '';
    $('siteFilterCount').hidden = !count;
    $('siteFiltersToggle').setAttribute('aria-label', count ? `Filters, ${count} on` : 'Filters');
    const saved = home.search.saved.some((item) => kit.searchKey(item) === kit.searchKey(search));
    $('saveSiteSearch').textContent = saved ? 'Remove saved search' : 'Save this search';
    $('saveSiteSearch').disabled = !search.role && !search.place;
    renderQuickSearches();
  }

  /** The roles set up in Linear Jobs, as searches. */
  function roleSearches() {
    const roles = state.settings.connected ? state.bootstrap?.searchRoles : null;
    return (Array.isArray(roles) ? roles : [])
      .filter((role) => !role.paused)
      .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)))
      .map((role) => ({
        name: role.name,
        search: kit.normalizeSearch({
          role: role.titles?.[0] || role.name,
          place: role.locations?.[0] || '',
          remote: role.remotePref === 'remote',
          type: role.jobTypes?.length === 1 ? role.jobTypes[0] : '',
        }),
      }))
      .filter((role) => role.search.role);
  }

  function renderQuickSearches() {
    const row = $('quickSearches');
    const seen = new Set();
    const quick = [
      ...home.search.saved.map((item) => ({
        name: kit.searchLabel(item),
        search: item,
        from: 'Saved search',
      })),
      ...roleSearches().map((role) => ({ ...role, from: 'From Linear Jobs' })),
    ].filter((item) => {
      const key = kit.searchKey(item.search);
      return seen.has(key) ? false : seen.add(key);
    });
    // One suggestion that is already in the box is nothing to choose from.
    const current = kit.searchKey(search);
    row.hidden = !quick.some((item) => kit.searchKey(item.search) !== current);
    redrawKeepingFocus(
      row,
      quick.slice(0, 12).map((item) => {
        const button = element('button', 'quick-search', item.name);
        button.dataset.focusKey = kit.searchKey(item.search);
        button.title = `${item.from}: ${kit.searchLabel(item.search)}`;
        button.setAttribute('aria-pressed', String(kit.searchKey(item.search) === current));
        button.addEventListener('click', () => setSearch(item.search, { now: true }));
        return button;
      }),
    );
  }

  function render(next) {
    if (next?.sites || home) {
      // What was read while a change is being saved is older than the change.
      home = { ...home, ...next, ...(savingSites ? { sites: home.sites } : {}) };
    }
    if (!home) return;
    if (!searchTouched) {
      search = home.search.set ? home.search.current : roleSearches()[0]?.search || search;
    }
    renderSearch();
    renderList();
    renderRounds();
    if (editing) renderPicker();
  }

  async function saveSearch(next) {
    clearTimeout(saveTimer);
    saveTimer = null;
    const result = await send('sites:saveSearch', { search: next });
    home.search = result.search;
    renderSearch();
  }

  function setSearch(next, { now = false } = {}) {
    search = kit.normalizeSearch(next);
    searchTouched = true;
    clearTimeout(saveTimer);
    if (now) {
      $('siteRole').value = search.role;
      $('sitePlace').value = search.place;
    }
    if (!home) return;
    renderSearch();
    renderList();
    saveTimer = setTimeout(
      () => saveSearch({ current: search }).catch(fail),
      now ? 0 : SAVE_DELAY_MS,
    );
  }

  const typedSearch = () => ({
    role: $('siteRole').value,
    place: $('sitePlace').value,
    posted: $('sitePosted').value,
    type: $('siteType').value,
    remote: $('siteRemote').getAttribute('aria-checked') === 'true',
  });

  async function saveSites(sites) {
    home.sites = sites;
    renderList();
    renderRounds();
    savingSites += 1;
    try {
      const result = await send('sites:save', { sites });
      if (savingSites === 1) home.sites = result.sites;
    } finally {
      savingSites -= 1;
    }
  }

  async function open(ids) {
    // Opening a site closes the popup, and a save still waiting with it.
    if (saveTimer) saveSearch({ current: search }).catch(() => {});
    const result = await send('sites:open', { ids, search });
    home.rounds = result.rounds;
    renderList();
    renderRounds();
    if (result.left) setStatus(`Opened ${result.opened.length}. ${result.left} more to go.`, 'ok');
    return result;
  }

  function markOpened(id) {
    send('sites:markOpened', { ids: [id] })
      .then(({ rounds }) => render({ rounds }))
      .catch(() => {});
  }

  function move(id, index, { action = '' } = {}) {
    const before = home.sites.order.indexOf(id);
    const sites = kit.moveSite(home.sites, id, index);
    saveSites(sites).catch(fail);
    const item = [...list.children].find(({ dataset }) => dataset.sortId === id);
    if (action) {
      const same = item?.querySelector(`[data-action="${action}"]`);
      (same?.disabled ? item.querySelector('[data-action="remove"]') : same)?.focus();
    }
    const name = kit.findSite(sites, id)?.name || 'Site';
    if (sites.order.indexOf(id) !== before) {
      announce(
        `${name} moved to position ${sites.order.indexOf(id) + 1} of ${sites.order.length}.`,
      );
    }
  }

  function remove(site) {
    const before = home.sites;
    saveSites(kit.removeSite(before, site.id)).then(renderPicker).catch(fail);
    setStatus(`${site.name} removed.`, 'ok', {
      action: { label: 'Undo', run: () => saveSites(before).then(renderPicker) },
    });
    if (!list.children.length) $('siteFind').focus();
  }

  const sortable = globalThis.LinearJobPopupSortable({
    list,
    onMove: move,
    onRest: () => listIsStale && renderList(),
  });

  function setEditing(next) {
    editing = next;
    $('editSites').textContent = editing ? 'Done' : 'Add or edit';
    $('editSites').setAttribute('aria-expanded', String(editing));
    $('siteEditor').hidden = !editing;
    renderList();
    renderRounds();
    if (editing) renderPicker();
  }

  function renderPicker() {
    const find = $('siteFind').value.trim().toLowerCase();
    const group = $('siteGroup').value;
    const found = kit.JOB_SITES.filter((site) =>
      find
        ? `${site.name} ${kit.siteHost(site.url)}`.toLowerCase().includes(find)
        : !group || site.group === group,
    );
    redrawKeepingFocus(
      $('siteChoices'),
      found.map((site) => {
        const added = home.sites.order.includes(site.id);
        const button = element('button', 'site-choice');
        button.dataset.site = site.id;
        button.dataset.focusKey = site.id;
        button.setAttribute('aria-pressed', String(added));
        button.title = kit.siteHost(site.url);
        button.append(iconFor(site), element('span', '', site.name));
        button.addEventListener('click', () => {
          const next = added
            ? kit.removeSite(home.sites, site.id)
            : kit.addSite(home.sites, site.id);
          saveSites(next).catch(fail);
          renderPicker();
          announce(added ? `${site.name} removed.` : `${site.name} added.`);
        });
        return button;
      }),
    );
    $('siteNoChoice').hidden = found.length > 0;
  }

  async function useThisPage() {
    const [tab] = (await extensionApi.tabs.query({ active: true, currentWindow: true })) || [];
    if (!kit.safeSiteUrl(tab?.url) || !/^https?:/.test(tab.url)) {
      setStatus('Open the job site in this window first.', 'warn');
      return;
    }
    $('ownSiteUrl').value = tab.url;
    $('ownSiteName').value = cleanText(tab.title, 60) || kit.siteHost(tab.url);
    $('ownSiteName').focus();
    $('ownSiteName').select();
  }

  async function addOwnSite() {
    const url = kit.safeSiteUrl($('ownSiteUrl').value);
    if (!url) {
      setStatus('Enter the address of a job site, such as jobs.example.com.', 'warn');
      $('ownSiteUrl').focus();
      return;
    }
    const template = kit.searchTemplate(url, search);
    const next = kit.addSite(home.sites, { name: $('ownSiteName').value, url, search: template });
    await saveSites(next);
    $('ownSiteUrl').value = '';
    $('ownSiteName').value = '';
    renderPicker();
    setStatus(template ? 'Site added. It will use your search too.' : 'Site added.', 'ok');
  }

  function bind() {
    $('siteGroup').replaceChildren(
      ...[...kit.SITE_GROUPS, { id: '', name: `All ${kit.JOB_SITES.length}` }].map(
        ({ id, name }) => {
          const option = element('option', '', name);
          option.value = id;
          return option;
        },
      ),
    );
    for (const [id, names] of [
      ['sitePosted', kit.POSTED],
      ['siteType', kit.SEARCH_JOB_TYPES],
    ]) {
      for (const [value, name] of Object.entries(names)) {
        const option = element('option', '', name);
        option.value = value;
        $(id).append(option);
      }
    }
    $('siteSearch').addEventListener('submit', (event) => {
      event.preventDefault();
      if (!home) return;
      setSearch(typedSearch());
      const { next } = kit.roundsProgress(home.sites, home.rounds);
      const first = next || kit.mySites(home.sites)[0];
      if (first) open([first.id]).catch(fail);
    });
    for (const id of ['siteRole', 'sitePlace'])
      $(id).addEventListener('input', () => setSearch(typedSearch()));
    for (const id of ['sitePosted', 'siteType'])
      $(id).addEventListener('change', () => setSearch(typedSearch()));
    $('siteRemote').addEventListener('click', () =>
      setSearch({ ...typedSearch(), remote: !search.remote }),
    );
    $('siteFiltersToggle').addEventListener('click', () => {
      const open = $('siteFilters').hidden;
      $('siteFilters').hidden = !open;
      $('siteFiltersToggle').setAttribute('aria-expanded', String(open));
    });
    $('saveSiteSearch').addEventListener('click', () => {
      const key = kit.searchKey(search);
      const rest = home.search.saved.filter((item) => kit.searchKey(item) !== key);
      const removing = rest.length !== home.search.saved.length;
      saveSearch({ current: search, saved: removing ? rest : [search, ...rest] })
        .then(() => setStatus(removing ? 'Saved search removed.' : 'Search saved.', 'ok'))
        .catch(fail);
    });
    for (const view of ['grid', 'list']) {
      $(`siteView${view === 'grid' ? 'Grid' : 'List'}`).addEventListener('click', () =>
        saveSites({ ...home.sites, view }).catch(fail),
      );
    }
    $('editSites').addEventListener('click', () => setEditing(!editing));
    $('addFirstSite').addEventListener('click', () => setEditing(true));
    $('siteFind').addEventListener('input', renderPicker);
    $('siteGroup').addEventListener('change', () => {
      $('siteFind').value = '';
      renderPicker();
    });
    $('useThisPage').addEventListener('click', () => useThisPage().catch(fail));
    $('ownSite').addEventListener('submit', (event) => {
      event.preventDefault();
      addOwnSite().catch(fail);
    });
    $('openNextSite').addEventListener('click', openNext);
    $('openLeftSites').addEventListener('click', () =>
      open(kit.roundsProgress(home.sites, home.rounds).left.map(({ id }) => id)).catch(fail),
    );
    $('restartRounds').addEventListener('click', () =>
      send('sites:resetRounds').then(render).catch(fail),
    );
  }

  function openNext() {
    const { next } = kit.roundsProgress(home.sites, home.rounds);
    if (next) open([next.id]).catch(fail);
    else setStatus('You opened every site today.', 'ok');
  }

  /** Lines for the command palette. */
  function commands() {
    if (!home) return [];
    return [
      { label: 'Open the next job site', kbd: 'Sites', run: openNext },
      ...kit.mySites(home.sites).map((site) => ({
        label: `Job site: ${site.name}`,
        kbd: 'Site',
        run: () => open([site.id]).catch(fail),
      })),
    ];
  }

  bind();
  return { render, setSearch, commands, openNext, setEditing };
};
