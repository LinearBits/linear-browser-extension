// History: the jobs Companion has read, the ones kept for later and the reminders
// set on them. Shows on Home (what it remembers about this job, where to pick up)
// and in Track → History. Everything it shows is kept in this browser.
globalThis.LinearJobDom = (() => {
  /** A node from a tag, its properties and its children; `on` holds listeners. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'on') {
        for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
      } else if (key === 'data') Object.assign(node.dataset, value);
      else if (key.startsWith('aria-') || key === 'role' || key === 'for') {
        node.setAttribute(key, String(value));
      } else node[key] = value;
    }
    node.append(...children.flat().filter((child) => child || child === 0));
    return node;
  }

  function icon(name, className = 'i') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('class', className);
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  /** A button that asks once more before it acts, such as Clear. */
  function confirmButton(button, askText, run) {
    const label = button.textContent;
    let timer = 0;
    const reset = () => {
      clearTimeout(timer);
      button.textContent = label;
      delete button.dataset.confirm;
    };
    button.addEventListener('click', () => {
      if (button.dataset.confirm) {
        reset();
        run();
        return;
      }
      button.dataset.confirm = 'true';
      button.textContent = typeof askText === 'function' ? askText() : askText;
      timer = setTimeout(reset, 4000);
    });
    button.addEventListener('blur', reset);
  }

  /** Replaces a node's children, leaving out the ones a condition turned off. */
  function put(node, ...children) {
    node.replaceChildren(...children.flat().filter((child) => child || child === 0));
    return node;
  }

  return { el, icon, put, confirmButton };
})();

globalThis.LinearJobPopupJournal = function createPopupJournal(ctx) {
  const {
    extensionApi,
    kit,
    elements,
    state,
    send,
    setStatus,
    activateTab,
    fitScore,
    statusLabel,
  } = ctx;
  const { el, icon, put, confirmButton } = globalThis.LinearJobDom;
  const $ = (id) => document.getElementById(id);
  if (!$('trackHistory')) return null;

  const VIEWS = ['week', 'history', 'insights'];
  let about = null;
  let sentMark = '';
  let visitTimer = 0;
  let view = 'week';
  let filter = 'all';
  let searchTimer = 0;
  let listing = { entries: [], counts: {}, nudges: [], paused: false, found: 0 };

  const fail = (error) => setStatus(error?.message || String(error), 'err');
  const jobKey = () => (state.job ? kit.journalKey(state.job) : '');
  const openPage = (url) => extensionApi.tabs.create({ url }).catch(fail);
  const ago = (at) => {
    const text = relativeVisitTime(at);
    return text === 'now' ? 'just now' : `${text} ago`;
  };

  // ------------------------------------------------- The job on this page
  /** Logs this reading of the page once its match and stage are known, not on every render. */
  function renderJob() {
    const scanning = elements['panel-job'].dataset.view === 'scanning';
    const key = scanning ? '' : jobKey();
    $('homeJobMore').hidden = !key;
    if (!key) {
      about = null;
      sentMark = '';
      $('homeRemindMenu').hidden = true;
      $('homeRemind').setAttribute('aria-expanded', 'false');
      return;
    }
    if (about?.entry?.key !== key) renderMemory(null);
    const fit = Number(fitScore()?.value);
    const status = state.checkingStatus ? '' : state.currentStatus;
    const matched = Number.isFinite(fit) && Array.isArray(state.missingSkills);
    const mark = [key, Number.isFinite(fit) ? Math.round(fit) : '', status, matched].join('|');
    if (mark === sentMark) return;
    sentMark = mark;
    const log = () =>
      send('journal:visit', {
        job: state.job,
        fit: Number.isFinite(fit) ? fit : undefined,
        status,
        missing: matched ? state.missingSkills : undefined,
      })
        .then((result) => {
          if (jobKey() !== key) return;
          renderMemory(result.entry ? result : null);
          loadHomeStrip().catch(() => {});
        })
        .catch(() => {});
    if (typeof setTimeout !== 'function') {
      log();
      return;
    }
    clearTimeout(visitTimer);
    visitTimer = setTimeout(log, 350);
  }

  function renderMemory(next) {
    about = next;
    const notes = [];
    if (about?.change) notes.push([about.change, 'warn']);
    if (about?.company?.applied) notes.push([about.company.text, 'warn']);
    if (about?.seen) notes.push([about.seen, '']);
    if (about?.company?.seen && !about.company.applied) notes.push([about.company.text, '']);
    $('homeMemory').replaceChildren(
      ...notes
        .slice(0, 2)
        .map(([text, tone]) => el('span', { class: `memory ${tone}`.trim(), text })),
    );
    const later = about?.entry?.later === true;
    $('homeLater').setAttribute('aria-pressed', String(later));
    $('homeLater').title = later ? 'Kept for later. Click to remove (B)' : 'Keep for later (B)';
    const nudge = about?.nudge;
    $('homeRemind').setAttribute('aria-pressed', String(Boolean(nudge)));
    $('homeRemind').title = nudge ? `Reminder: ${kit.nudgeLabel(nudge.at)}` : 'Remind me';
  }

  async function toggleLater() {
    const key = jobKey();
    if (!key) return;
    const later = about?.entry?.later !== true;
    const result = await send('journal:setLater', { key, later, job: state.job });
    if (jobKey() !== key) return;
    renderMemory({
      ...(about || {}),
      entry: { ...(about?.entry || { key: result.key }), later: result.later },
    });
    setStatus(later ? 'Kept for later. Find it in Track → History.' : 'Removed from later.', 'ok');
    loadHomeStrip().catch(() => {});
  }

  function renderRemindMenu() {
    const menu = $('homeRemindMenu');
    put(
      menu,
      el('span', { class: 'eyebrow inline', text: 'Remind me' }),
      ...kit.NUDGE_PRESETS.map(({ id, label }) =>
        el('button', {
          type: 'button',
          class: 'btn btn-xs',
          text: label,
          title: kit.nudgeLabel(kit.nudgeTime(id)),
          on: { click: () => setNudge(id).catch(fail) },
        }),
      ),
      about?.nudge &&
        el('button', {
          type: 'button',
          class: 'btn btn-xs btn-ghost',
          text: 'No reminder',
          on: { click: () => clearNudge().catch(fail) },
        }),
    );
  }

  function toggleRemindMenu(open = $('homeRemindMenu').hidden) {
    if (open) renderRemindMenu();
    $('homeRemindMenu').hidden = !open;
    $('homeRemind').setAttribute('aria-expanded', String(open));
  }

  async function setNudge(preset) {
    const key = jobKey();
    if (!key) return;
    const { nudge } = await send('journal:setNudge', {
      url: key,
      title: state.job.title,
      company: state.job.company,
      preset,
    });
    toggleRemindMenu(false);
    if (jobKey() === key) renderMemory({ ...(about || {}), nudge });
    setStatus(`Reminder set: ${kit.nudgeLabel(nudge.at)}.`, 'ok');
    loadHomeStrip().catch(() => {});
  }

  async function clearNudge() {
    const key = jobKey();
    await send('journal:removeNudge', { url: key });
    toggleRemindMenu(false);
    if (jobKey() === key) renderMemory({ ...(about || {}), nudge: null });
    setStatus('Reminder removed.', 'ok');
    loadHomeStrip().catch(() => {});
  }

  // ------------------------------------------------------------ Home strip
  function jobRow(entry, { compact = false } = {}) {
    const letter = (entry.company || entry.title || '?').trim().charAt(0).toUpperCase();
    const facts = [entry.company, entry.location].filter(Boolean).join(' · ');
    const pills = [];
    if (entry.status !== 'untracked') {
      pills.push(
        el('span', { class: `pill ${entry.status}`, text: statusLabel(entry.status, false) }),
      );
    } else if (entry.fit !== null) {
      pills.push(el('span', { class: 'pill', text: `${entry.fit}%` }));
    }
    return el(
      'button',
      {
        type: 'button',
        class: 'journal-open',
        title: `Open ${entry.title}`,
        on: { click: () => openPage(entry.key) },
      },
      el('span', {
        class: 'journal-avatar',
        text: letter,
        data: { hue: companyHue(entry.company || entry.host) },
        'aria-hidden': 'true',
      }),
      el(
        'span',
        { class: 'journal-copy' },
        el('strong', { class: 'private', text: entry.title }),
        el('span', {
          class: 'muted private',
          text: compact
            ? [facts, ago(entry.lastAt)].filter(Boolean).join(' · ')
            : facts || entry.host,
        }),
      ),
      ...pills,
    );
  }

  async function loadHomeStrip() {
    const home = {
      recent: [],
      later: 0,
      nudges: 0,
      ...(await send('journal:home', { exceptKey: jobKey() })),
    };
    const box = $('homeResume');
    $('homeResumeList').replaceChildren(
      ...home.recent.map((entry) => el('li', {}, jobRow(entry, { compact: true }))),
    );
    $('homeLaterLink').hidden = !home.later;
    $('homeLaterText').textContent =
      `${home.later} job${home.later === 1 ? '' : 's'} kept for later`;
    $('homeNudgeLink').hidden = !home.nextNudge;
    if (home.nextNudge) {
      $('homeNudgeText').textContent =
        home.nudges > 1
          ? `${home.nudges} reminders. Next: ${kit.nudgeLabel(home.nextNudge.at)}`
          : `Reminder: ${kit.nudgeLabel(home.nextNudge.at)}`;
    }
    box.hidden = !(home.recent.length || home.later || home.nextNudge);
  }

  // --------------------------------------------------------- Track → History
  function showView(next, options = {}) {
    view = VIEWS.includes(next) ? next : 'week';
    elements['panel-track'].dataset.view = view;
    $('trackWeek').hidden = view !== 'week';
    $('trackHistory').hidden = view !== 'history';
    $('trackInsights').hidden = view !== 'insights';
    for (const name of VIEWS) {
      $(`trackView${name[0].toUpperCase()}${name.slice(1)}`).setAttribute(
        'aria-pressed',
        String(name === view),
      );
    }
    if (options.filter) filter = options.filter;
    if (view === 'history') loadHistory().catch(fail);
    if (view === 'insights') ctx.loadInsights?.().catch(fail);
  }

  function openHistory(nextFilter = 'all') {
    activateTab('track', { focusTab: true });
    showView('history', { filter: nextFilter });
  }

  async function loadHistory() {
    listing = {
      entries: [],
      counts: {},
      nudges: [],
      paused: false,
      found: 0,
      ...(await send('journal:list', {
        query: $('journalSearch').value,
        filter: filter === 'nudges' ? 'all' : filter,
      })),
    };
    renderHistory();
  }

  function renderFilters() {
    const waiting = listing.nudges.filter(({ fired }) => !fired).length;
    const options = [
      ...Object.entries(kit.JOURNAL_FILTERS).map(([id, label]) => [id, label, listing.counts[id]]),
      ['nudges', 'Reminders', waiting],
    ];
    $('journalFilters').replaceChildren(
      ...options.map(([id, label, count]) =>
        el('button', {
          type: 'button',
          class: 'quick-search',
          'aria-pressed': String(id === filter),
          text: count ? `${label} ${count}` : label,
          on: {
            click: () => {
              filter = id;
              loadHistory().catch(fail);
            },
          },
        }),
      ),
    );
  }

  function rowTools(entry) {
    return el(
      'span',
      { class: 'journal-tools' },
      el(
        'button',
        {
          type: 'button',
          class: 'icon-btn',
          'aria-pressed': String(entry.later),
          'aria-label': entry.later
            ? `Remove ${entry.title} from later`
            : `Keep ${entry.title} for later`,
          title: entry.later ? 'Kept for later' : 'Keep for later',
          on: {
            click: () =>
              send('journal:setLater', { key: entry.key, later: !entry.later })
                .then(loadHistory)
                .catch(fail),
          },
        },
        icon('bookmark'),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'icon-btn',
          'aria-label': `Forget ${entry.title}`,
          title: 'Forget this job',
          on: {
            click: () => send('journal:forget', { key: entry.key }).then(loadHistory).catch(fail),
          },
        },
        icon('x'),
      ),
    );
  }

  function historyRow(entry) {
    const change = kit.changeText(entry);
    const nudge = listing.nudges.find(({ url, fired }) => url === entry.key && !fired);
    const facts = [
      entry.pay,
      entry.host,
      entry.visits > 1 ? `${entry.visits} visits` : '',
      ago(entry.lastAt),
    ].filter(Boolean);
    return el(
      'li',
      { class: 'journal-row' },
      jobRow(entry),
      rowTools(entry),
      el('span', { class: 'journal-facts muted', text: facts.join(' · ') }),
      change && el('span', { class: 'journal-facts memory warn', text: change }),
      nudge &&
        el('span', {
          class: 'journal-facts memory',
          text: `Reminder: ${kit.nudgeLabel(nudge.at)}`,
        }),
    );
  }

  function nudgeRow(nudge) {
    return el(
      'li',
      { class: 'journal-row' },
      el(
        'button',
        { type: 'button', class: 'journal-open', on: { click: () => openPage(nudge.url) } },
        el('span', { class: 'journal-avatar', 'aria-hidden': 'true' }, icon('bell')),
        el(
          'span',
          { class: 'journal-copy' },
          el('strong', { class: 'private', text: nudge.title }),
          el('span', { class: 'muted private', text: nudge.company }),
        ),
        el('span', {
          class: `pill ${nudge.fired ? 'warn' : ''}`.trim(),
          text: nudge.fired ? 'Rang' : kit.nudgeLabel(nudge.at),
        }),
      ),
      el(
        'span',
        { class: 'journal-tools' },
        el(
          'button',
          {
            type: 'button',
            class: 'icon-btn',
            'aria-label': `Remove the reminder for ${nudge.title}`,
            title: 'Remove reminder',
            on: {
              click: () =>
                send('journal:removeNudge', { id: nudge.id }).then(loadHistory).catch(fail),
            },
          },
          icon('x'),
        ),
      ),
    );
  }

  function renderHistory() {
    renderFilters();
    const list = $('journalList');
    const keep = $('journalKeep');
    keep.setAttribute('aria-checked', String(!listing.paused));
    keep.textContent = listing.paused ? 'Off' : 'On';
    if (filter === 'nudges') {
      list.replaceChildren(el('ul', { class: 'journal-day' }, ...listing.nudges.map(nudgeRow)));
      $('journalNote').textContent = listing.nudges.length
        ? ''
        : 'No reminders. Use the bell on Home to be reminded about a job.';
      return;
    }
    list.replaceChildren(
      ...kit
        .groupByDay(listing.entries)
        .flatMap(({ label, entries }) => [
          el('h3', { class: 'eyebrow', text: label }),
          el('ul', { class: 'journal-day' }, ...entries.map(historyRow)),
        ]),
    );
    const searching = Boolean($('journalSearch').value.trim());
    $('journalNote').textContent = listing.entries.length
      ? listing.found > listing.entries.length
        ? `Showing the newest ${listing.entries.length} of ${listing.found}. Search to find older ones.`
        : ''
      : searching || filter !== 'all'
        ? 'No jobs match.'
        : listing.paused
          ? 'History is off. Turn it on to keep the jobs you open.'
          : 'No jobs yet. Every job you open with Companion shows up here.';
  }

  async function exportHistory(format = 'csv') {
    const file = await send('journal:export', { format });
    downloadFile(file.name, file.text, file.type);
    setStatus(`Saved ${file.name}.`, 'ok');
  }

  $('homeLater').addEventListener('click', () => toggleLater().catch(fail));
  $('homeRemind').addEventListener('click', () => toggleRemindMenu());
  $('homeJobTools').addEventListener('click', () => ctx.openTools?.());
  $('homeHistory').addEventListener('click', () => openHistory('all'));
  $('homeLaterLink').addEventListener('click', () => openHistory('later'));
  $('homeNudgeLink').addEventListener('click', () => openHistory('nudges'));
  for (const name of VIEWS) {
    $(`trackView${name[0].toUpperCase()}${name.slice(1)}`).addEventListener('click', () =>
      showView(name),
    );
  }
  $('journalSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadHistory().catch(fail), 160);
  });
  $('journalKeep').addEventListener('click', () =>
    send('journal:setPaused', { paused: !listing.paused })
      .then(({ paused }) => {
        setStatus(paused ? 'History is off. Nothing new is kept.' : 'History is on.', 'ok');
        return loadHistory();
      })
      .catch(fail),
  );
  $('journalExport').addEventListener('click', () => exportHistory('csv').catch(fail));
  confirmButton(
    $('journalClear'),
    () => `Clear ${listing.counts.all || 0} jobs?`,
    () =>
      send('journal:clear')
        .then(() => {
          setStatus('History cleared.', 'ok');
          return Promise.all([loadHistory(), loadHomeStrip()]);
        })
        .catch(fail),
  );

  return {
    renderJob,
    loadHomeStrip,
    showView,
    openHistory,
    exportHistory,
    toggleLater: () => toggleLater().catch(fail),
    refresh: () => (view === 'history' ? loadHistory() : Promise.resolve()),
    currentView: () => view,
    commands: () => [
      { label: 'History: jobs you have seen', kbd: 'History', run: () => openHistory('all') },
      { label: 'Jobs kept for later', kbd: 'Later', run: () => openHistory('later') },
      { label: 'Reminders', kbd: 'Remind', run: () => openHistory('nudges') },
      {
        label: 'Insights: your search in numbers',
        kbd: 'Insights',
        run: () => {
          activateTab('track', { focusTab: true });
          showView('insights');
        },
      },
      {
        label: 'Export history as a spreadsheet',
        kbd: 'CSV',
        run: () => exportHistory('csv').catch(fail),
      },
      ...(state.job
        ? [
            { label: 'Keep this job for later', kbd: 'B', run: () => toggleLater().catch(fail) },
            ...kit.NUDGE_PRESETS.map(({ id, label }) => ({
              label: `Remind me about this job: ${label.toLowerCase()}`,
              kbd: 'Remind',
              run: () => setNudge(id).catch(fail),
            })),
          ]
        : []),
    ],
  };
};
