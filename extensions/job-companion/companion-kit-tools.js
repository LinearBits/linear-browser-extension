// The Tools tab's own data: snippets, reminders, parked tabs, focus sprints,
// checklists and the scratchpad, as stored values are read back and changed.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_SNIPPETS = 50;
  const MAX_SNIPPET_TEXT = 2000;
  const MAX_NUDGES = 50;
  const MAX_SESSIONS = 20;
  const MAX_SESSION_TABS = 40;
  const MAX_CHECKLISTS = 200;
  const MAX_CHECKLIST_ITEMS = 20;
  const MAX_SPRINT_LOG = 120;
  const MAX_SCRATCH = 6000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const SPRINT_MINUTES = Object.freeze([15, 25, 45, 60]);

  const record = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const words = (value, max = 160) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const lines = (value, max) =>
    String(value ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+\n/g, '\n')
      .trim()
      .slice(0, max);
  const time = (value) => {
    const at = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(at) && at > 0 ? at : 0;
  };
  const idOf = (value) =>
    typeof value === 'string' && /^[a-z0-9-]{1,40}$/.test(value) ? value : '';
  const newId = (prefix, now = Date.now()) =>
    `${prefix}-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  const httpUrl = (value) => {
    const url = words(value, 1200);
    return /^https?:\/\//i.test(url) ? url : '';
  };

  // ---------------------------------------------------------------- Snippets
  const STARTER_SNIPPETS = Object.freeze([
    {
      name: 'Why this company',
      text: 'I want to join {company} because the {role} role matches the work I do best, and I admire how the team builds its product. I would bring focus, clear communication and a habit of finishing what I start.',
    },
    {
      name: 'Connection note',
      text: 'Hi {first name}, I am applying for the {role} role at {company} and would value a short chat about the team. Thank you for considering it.',
    },
    {
      name: 'Follow-up after applying',
      text: 'Hello, I applied for the {role} role at {company} on {date} and remain very interested. Is there anything else I can send to help with your review?',
    },
    {
      name: 'Thank you after interview',
      text: 'Thank you for the conversation about the {role} role today. I enjoyed learning how the team works and I am keen to contribute at {company}.',
    },
    {
      name: 'Notice period',
      text: 'I can start two weeks after an offer is confirmed.',
    },
  ]);

  function normalizeSnippet(raw) {
    const value = record(raw);
    // An earlier version kept a snippet as a label and a value.
    const text = lines(value.text ?? value.value, MAX_SNIPPET_TEXT);
    if (!text) return null;
    return {
      id: idOf(value.id) || newId('snip'),
      name: words(value.name ?? value.label, 60) || words(text, 40),
      text,
      uses: Math.max(0, Math.min(99999, Math.round(Number(value.uses) || 0))),
    };
  }

  function normalizeSnippets(raw) {
    const seen = new Set();
    return list(raw)
      .map(normalizeSnippet)
      .filter((snippet) => {
        if (!snippet || seen.has(snippet.id)) return false;
        seen.add(snippet.id);
        return true;
      })
      .slice(0, MAX_SNIPPETS);
  }

  /** The values a snippet can use on this job. An empty one leaves its {word} as written. */
  function snippetValues(job, profile, now = new Date()) {
    const value = record(job);
    const person = record(profile);
    const name = words(person.name || person.fullName, 80);
    const contact = record(list(value.contacts)[0]);
    return {
      company: words(value.company, 120),
      role: words(value.title, 160),
      title: words(value.title, 160),
      location: words(value.location, 120),
      name,
      'my name': name,
      'first name': words(contact.name, 80).split(' ')[0] || '',
      email: words(person.email, 120),
      date: now.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }),
      link: httpUrl(value.canonicalUrl || value.url),
    };
  }

  /** The words in braces that have no value yet, so the member can fill them in. */
  function fillSnippet(text, values = {}) {
    const missing = new Set();
    const filled = String(text ?? '').replace(/\{([a-z][a-z ]{1,20})\}/gi, (whole, raw) => {
      const value = values[raw.toLowerCase().replace(/\s+/g, ' ').trim()];
      if (value) return value;
      missing.add(whole);
      return whole;
    });
    return { text: filled, missing: [...missing] };
  }

  // --------------------------------------------------------------- Reminders
  const NUDGE_PRESETS = Object.freeze([
    { id: 'tonight', label: 'Tonight' },
    { id: 'tomorrow', label: 'Tomorrow' },
    { id: 'three', label: 'In 3 days' },
    { id: 'week', label: 'Next week' },
  ]);

  /** When a preset rings: 19:00 tonight, or 09:00 on a later day. */
  function nudgeTime(preset, now = new Date()) {
    const at = new Date(now);
    at.setSeconds(0, 0);
    if (preset === 'tonight') {
      at.setHours(19, 0);
      // Later than seven in the evening, tonight means in two hours.
      if (at.getTime() - now.getTime() < 30 * 60_000) return now.getTime() + 2 * 3600_000;
      return at.getTime();
    }
    const days = { tomorrow: 1, three: 3, week: 7 }[preset];
    if (!days) return 0;
    at.setDate(at.getDate() + days);
    at.setHours(9, 0);
    return at.getTime();
  }

  function normalizeNudge(raw) {
    const value = record(raw);
    const url = httpUrl(value.url);
    const at = time(value.at);
    if (!url || !at) return null;
    return {
      id: idOf(value.id) || newId('nudge'),
      url,
      title: words(value.title, 160) || 'Job',
      company: words(value.company, 120),
      at,
      fired: value.fired === true,
    };
  }

  /** Soonest first. One that rang more than two weeks ago is dropped. */
  function normalizeNudges(raw, now = Date.now()) {
    const seen = new Set();
    return list(raw)
      .map(normalizeNudge)
      .filter((nudge) => {
        if (!nudge || seen.has(nudge.url)) return false;
        seen.add(nudge.url);
        return !(nudge.fired && now - nudge.at > 14 * DAY_MS);
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, MAX_NUDGES);
  }

  /** One reminder for each page: setting it again moves it. */
  function setNudge(raw, nudge, now = Date.now()) {
    const next = normalizeNudge(nudge);
    if (!next) return normalizeNudges(raw, now);
    return normalizeNudges([next, ...list(raw).filter((item) => item?.url !== next.url)], now);
  }

  const dueNudges = (raw, now = Date.now()) =>
    normalizeNudges(raw, now).filter((nudge) => !nudge.fired && nudge.at <= now);

  const nextNudgeAt = (raw, now = Date.now()) =>
    normalizeNudges(raw, now).find((nudge) => !nudge.fired && nudge.at > now)?.at || 0;

  function nudgeLabel(at, now = Date.now()) {
    const date = new Date(at);
    const clock = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const start = (value) => new Date(value).setHours(0, 0, 0, 0);
    const days = Math.round((start(at) - start(now)) / DAY_MS);
    if (at <= now) return days === 0 ? `Due today, ${clock}` : 'Overdue';
    if (days === 0) return `Today, ${clock}`;
    if (days === 1) return `Tomorrow, ${clock}`;
    return `${date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock}`;
  }

  // ---------------------------------------------------------- Parked tabs
  function normalizeSession(raw) {
    const value = record(raw);
    const seen = new Set();
    const tabs = list(value.tabs)
      .map((tab) => ({ url: httpUrl(record(tab).url), title: words(record(tab).title, 120) }))
      .filter(({ url }) => {
        if (!url || seen.has(url)) return false;
        seen.add(url);
        return true;
      })
      .slice(0, MAX_SESSION_TABS);
    if (!tabs.length) return null;
    const at = time(value.at) || Date.now();
    return {
      id: idOf(value.id) || newId('set', at),
      name: words(value.name, 60) || defaultSessionName(at, tabs.length),
      at,
      tabs,
    };
  }

  function defaultSessionName(at, count) {
    const day = new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `${count} tab${count === 1 ? '' : 's'} from ${day}`;
  }

  const normalizeSessions = (raw) =>
    list(raw)
      .map(normalizeSession)
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_SESSIONS);

  // ----------------------------------------------------------- Focus sprint
  function normalizeSprint(raw) {
    const value = record(raw);
    const current = record(value.current);
    const startedAt = time(current.startedAt);
    const minutes = Math.round(Number(current.minutes));
    const running = startedAt > 0 && minutes >= 1 && minutes <= 180;
    return {
      current: running
        ? {
            startedAt,
            minutes,
            goal: Math.max(0, Math.min(50, Math.round(Number(current.goal) || 0))),
            appliedAtStart: Math.max(0, Math.round(Number(current.appliedAtStart) || 0)),
          }
        : null,
      log: list(value.log)
        .map((item) => ({
          at: time(record(item).at),
          minutes: Math.max(0, Math.min(180, Math.round(Number(record(item).minutes) || 0))),
          applied: Math.max(0, Math.min(999, Math.round(Number(record(item).applied) || 0))),
        }))
        .filter(({ at, minutes: spent }) => at && spent)
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_SPRINT_LOG),
    };
  }

  function startSprint(raw, { minutes, goal = 0, applied = 0 } = {}, now = Date.now()) {
    const sprint = normalizeSprint(raw);
    const length = SPRINT_MINUTES.includes(Number(minutes)) ? Number(minutes) : 25;
    return normalizeSprint({
      ...sprint,
      current: { startedAt: now, minutes: length, goal, appliedAtStart: applied },
    });
  }

  /** Ends the sprint and logs the minutes spent; under a minute leaves no trace. */
  function endSprint(raw, { applied = 0 } = {}, now = Date.now()) {
    const sprint = normalizeSprint(raw);
    if (!sprint.current) return sprint;
    const spent = Math.min(
      sprint.current.minutes,
      Math.round((now - sprint.current.startedAt) / 60_000),
    );
    const made = Math.max(0, applied - sprint.current.appliedAtStart);
    return normalizeSprint({
      current: null,
      log: spent >= 1 ? [{ at: now, minutes: spent, applied: made }, ...sprint.log] : sprint.log,
    });
  }

  function sprintProgress(raw, now = Date.now()) {
    const { current, log } = normalizeSprint(raw);
    const startToday = new Date(now).setHours(0, 0, 0, 0);
    const weekAgo = now - 7 * DAY_MS;
    const totals = {
      today: log.filter(({ at }) => at >= startToday).length,
      weekMinutes: log
        .filter(({ at }) => at >= weekAgo)
        .reduce((sum, item) => sum + item.minutes, 0),
    };
    if (!current) return { running: false, ...totals };
    const endsAt = current.startedAt + current.minutes * 60_000;
    const leftMs = Math.max(0, endsAt - now);
    return {
      running: leftMs > 0,
      over: leftMs === 0,
      endsAt,
      leftMs,
      part: Math.min(1, (now - current.startedAt) / (current.minutes * 60_000)),
      minutes: current.minutes,
      goal: current.goal,
      appliedAtStart: current.appliedAtStart,
      ...totals,
    };
  }

  function clockText(ms) {
    const seconds = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  // -------------------------------------------------------------- Checklists
  const DEFAULT_CHECKLIST = Object.freeze([
    'Read the whole posting',
    'Tailor my résumé',
    'Write a cover letter',
    'Find someone who works there',
    'Send the application',
    'Set a follow-up',
  ]);

  function normalizeItems(raw) {
    const seen = new Set();
    return list(raw)
      .map((item) => {
        const value = typeof item === 'string' ? { text: item } : record(item);
        return {
          id: idOf(value.id) || newId('step'),
          text: words(value.text, 120),
          done: value.done === true,
        };
      })
      .filter(({ id, text }) => {
        if (!text || seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .slice(0, MAX_CHECKLIST_ITEMS);
  }

  function normalizeChecklists(raw) {
    const value = record(raw);
    const template = normalizeItems(value.template).map(({ text }) => text);
    const jobs = Object.entries(record(value.jobs))
      .map(([key, job]) => ({
        key: httpUrl(key),
        title: words(record(job).title, 160),
        at: time(record(job).at),
        items: normalizeItems(record(job).items),
      }))
      .filter(({ key, items }) => key && items.length)
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_CHECKLISTS);
    return {
      template: template.length ? template : [...DEFAULT_CHECKLIST],
      jobs: Object.fromEntries(jobs.map(({ key, ...job }) => [key, job])),
    };
  }

  /** A job's own list, or a fresh one from the member's template. */
  function checklistFor(raw, key) {
    const store = normalizeChecklists(raw);
    const own = store.jobs[httpUrl(key)];
    return own ? own.items : normalizeItems(store.template);
  }

  function saveChecklist(raw, key, items, title = '', now = Date.now()) {
    const store = normalizeChecklists(raw);
    const link = httpUrl(key);
    if (!link) return store;
    const next = normalizeItems(items);
    const jobs = { ...store.jobs };
    if (next.length) jobs[link] = { title: words(title, 160), at: now, items: next };
    else delete jobs[link];
    return normalizeChecklists({ template: store.template, jobs });
  }

  function checklistProgress(items) {
    const all = list(items);
    const done = all.filter((item) => item?.done).length;
    return { done, total: all.length, part: all.length ? done / all.length : 0 };
  }

  // ------------------------------------------------- Scratchpad, preferences
  const normalizeScratch = (raw) => lines(typeof raw === 'string' ? raw : '', MAX_SCRATCH);

  function normalizeToolPrefs(raw) {
    const value = record(raw);
    const hour = (input, fallback) => {
      const number = Math.round(Number(input));
      return Number.isFinite(number) && number >= 0 && number <= 24 ? number : fallback;
    };
    return {
      discreet: value.discreet === true,
      zone: words(value.zone, 60),
      dayStart: hour(value.dayStart, 9),
      dayEnd: hour(value.dayEnd, 17),
      hoursPerWeek: Math.max(1, Math.min(100, Number(value.hoursPerWeek) || 40)),
      weeksPerYear: Math.max(1, Math.min(52, Number(value.weeksPerYear) || 52)),
    };
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    DEFAULT_CHECKLIST,
    NUDGE_PRESETS,
    SPRINT_MINUTES,
    STARTER_SNIPPETS,
    checklistFor,
    checklistProgress,
    clockText,
    dueNudges,
    endSprint,
    fillSnippet,
    nextNudgeAt,
    normalizeChecklists,
    normalizeNudges,
    normalizeScratch,
    normalizeSessions,
    normalizeSnippets,
    normalizeSprint,
    normalizeToolPrefs,
    nudgeLabel,
    nudgeTime,
    saveChecklist,
    setNudge,
    snippetValues,
    sprintProgress,
    startSprint,
  };
})();
