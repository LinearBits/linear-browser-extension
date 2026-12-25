// The journal: every job page Companion has read, kept in this browser. It answers
// "have I seen this?", "what changed?" and "where does my search go?" without a server.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_ENTRIES = 800;
  const TTL_MS = 365 * 24 * 60 * 60 * 1000;
  const MAX_CHANGES = 6;
  const MAX_SKILLS = 24;
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Opening the same page again within this time is the same visit.
  const SAME_VISIT_MS = 30 * 60 * 1000;
  const HEAT_WEEKS = 12;
  const TRACKED = new Set([
    'tentative',
    'saved',
    'in_progress',
    'applied',
    'interviewing',
    'offer',
    'accepted',
    'rejected',
    'withdrawn',
    'no_response',
  ]);
  // The stages that mean an application was sent.
  const SENT = ['applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response'];
  const FILTERS = Object.freeze({
    all: 'All',
    later: 'For later',
    unsaved: 'Not saved',
    applied: 'Applied',
  });
  const YEARLY = { hour: 2080, day: 260, week: 52, month: 12, year: 1 };

  const record = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const words = (value, max = 160) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const time = (value) => {
    const at = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(at) && at > 0 ? at : 0;
  };
  const plain = (value) =>
    words(value, 4000)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();

  /** A short, stable mark of a text, to notice when a posting was edited. */
  function textMark(value) {
    const text = plain(value);
    if (!text) return '';
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function journalKey(job) {
    const link = words(record(job).canonicalUrl || record(job).url, 600);
    const canonical = globalThis.LinearJobKit?.canonicalizeJobUrl?.(link) || link;
    return /^https?:\/\//i.test(canonical) ? canonical : '';
  }

  /** Pay as one yearly range, so jobs paid by the hour and by the year compare. */
  function yearlyPay(salary) {
    const value = record(salary);
    const factor = YEARLY[words(value.unit, 12).toLowerCase() || 'year'];
    const number = (raw) => {
      const amount = Number(raw);
      return Number.isFinite(amount) && amount > 0 && factor ? Math.round(amount * factor) : 0;
    };
    const min = number(value.min ?? value.value);
    const max = number(value.max ?? value.value);
    if (!min && !max) return null;
    return {
      min: min || max,
      max: max || min,
      currency: words(value.currency, 3).toUpperCase() || 'USD',
    };
  }

  const skillList = (value) =>
    [
      ...new Set(
        list(value)
          .map((skill) => words(skill, 40))
          .filter(Boolean),
      ),
    ].slice(0, MAX_SKILLS);

  /** What one reading of a job page adds to the journal. */
  function visitFromJob(job, extra = {}) {
    const value = record(job);
    const key = journalKey(value);
    if (!key || !words(value.title, 160)) return null;
    const insights = record(value.insights);
    const pay = yearlyPay(insights.salary);
    const fit = Number(extra.fit);
    return {
      key,
      url: words(value.url || key, 600),
      title: words(value.title, 160),
      company: words(value.company, 120),
      location: words(value.location, 120),
      host: hostOf(value.url || key),
      pay: words(record(insights.salary).display, 60),
      payMin: pay?.min || 0,
      payMax: pay?.max || 0,
      payCurrency: pay?.currency || '',
      fit: Number.isFinite(fit) && fit >= 0 && fit <= 100 ? Math.round(fit) : null,
      status: TRACKED.has(extra.status) ? extra.status : 'untracked',
      statusKnown: extra.status === 'untracked' || TRACKED.has(extra.status),
      skills: skillList(insights.skills),
      missing: extra.missing === undefined ? null : skillList(extra.missing),
      marks: {
        title: textMark(value.title),
        pay: textMark(record(insights.salary).display),
        text: textMark(value.description),
      },
    };
  }

  function normalizeChange(raw) {
    const value = record(raw);
    const kinds = list(value.kinds).filter((kind) => ['title', 'pay', 'text'].includes(kind));
    if (!time(value.at) || !kinds.length) return null;
    return {
      at: time(value.at),
      kinds,
      ...(words(value.from, 160) ? { from: words(value.from, 160) } : {}),
      ...(words(value.to, 160) ? { to: words(value.to, 160) } : {}),
    };
  }

  function normalizeEntry(raw) {
    const value = record(raw);
    const key = words(value.key, 600);
    const lastAt = time(value.lastAt);
    if (!/^https?:\/\//i.test(key) || !words(value.title, 160) || !lastAt) return null;
    const marks = record(value.marks);
    const fit = Number(value.fit);
    return {
      key,
      url: words(value.url || key, 600),
      title: words(value.title, 160),
      company: words(value.company, 120),
      location: words(value.location, 120),
      host: words(value.host, 120) || hostOf(key),
      pay: words(value.pay, 60),
      payMin: Math.max(0, Math.round(Number(value.payMin) || 0)),
      payMax: Math.max(0, Math.round(Number(value.payMax) || 0)),
      payCurrency: words(value.payCurrency, 3).toUpperCase(),
      fit: value.fit !== null && Number.isFinite(fit) ? Math.round(fit) : null,
      status: TRACKED.has(value.status) ? value.status : 'untracked',
      skills: skillList(value.skills),
      missing: skillList(value.missing),
      matched: value.matched === true,
      firstAt: Math.min(time(value.firstAt) || lastAt, lastAt),
      lastAt,
      visits: Math.max(1, Math.min(9999, Math.round(Number(value.visits) || 1))),
      later: value.later === true,
      marks: {
        title: words(marks.title, 12),
        pay: words(marks.pay, 12),
        text: words(marks.text, 12),
      },
      changes: list(value.changes).map(normalizeChange).filter(Boolean).slice(0, MAX_CHANGES),
    };
  }

  /** Newest first. Old pages go after a year; a job kept for later stays. */
  function normalizeJournal(raw, now = Date.now()) {
    const seen = new Set();
    return list(raw)
      .map(normalizeEntry)
      .filter((entry) => {
        if (!entry || seen.has(entry.key)) return false;
        seen.add(entry.key);
        return entry.later || now - entry.lastAt < TTL_MS;
      })
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, MAX_ENTRIES);
  }

  function changedKinds(before, visit) {
    const kinds = [];
    for (const kind of ['title', 'pay', 'text']) {
      const was = before.marks[kind];
      const is = visit.marks[kind];
      // A page that was read without a description is not an edited posting.
      if (was && is && was !== is) kinds.push(kind);
    }
    return kinds;
  }

  /** Adds a reading of a page. Says whether the job is new here and what changed. */
  function recordVisit(raw, visit, now = Date.now()) {
    const journal = normalizeJournal(raw, now);
    if (!visit?.key) return { journal, entry: null, isNew: false, changed: [] };
    const before = journal.find((entry) => entry.key === visit.key);
    const sameVisit = Boolean(before) && now - before.lastAt < SAME_VISIT_MS;
    const changed = before ? changedKinds(before, visit) : [];
    const changes = before?.changes || [];
    if (changed.length) {
      const named = changed.includes('pay') ? 'pay' : changed.includes('title') ? 'title' : '';
      changes.unshift({
        at: now,
        kinds: changed,
        ...(named ? { from: before[named], to: visit[named] } : {}),
      });
    }
    const matched = visit.missing !== null;
    const entry = normalizeEntry({
      ...before,
      ...visit,
      fit: visit.fit ?? before?.fit ?? null,
      status: visit.statusKnown ? visit.status : before?.status || 'untracked',
      missing: matched ? visit.missing : before?.missing,
      matched: matched || before?.matched === true,
      marks: {
        title: visit.marks.title || before?.marks.title,
        pay: visit.marks.pay || before?.marks.pay,
        text: visit.marks.text || before?.marks.text,
      },
      firstAt: before?.firstAt || now,
      lastAt: now,
      visits: before ? before.visits + (sameVisit ? 0 : 1) : 1,
      later: before?.later === true,
      changes,
    });
    return {
      journal: normalizeJournal([entry, ...journal.filter(({ key }) => key !== entry.key)], now),
      entry,
      isNew: !before,
      changed,
    };
  }

  function patchEntry(raw, key, patch, now = Date.now()) {
    return normalizeJournal(
      normalizeJournal(raw, now).map((entry) =>
        entry.key === key ? { ...entry, ...patch } : entry,
      ),
      now,
    );
  }

  const removeEntry = (raw, key, now = Date.now()) =>
    normalizeJournal(raw, now).filter((entry) => entry.key !== key);

  function searchJournal(raw, { query = '', filter = 'all' } = {}, now = Date.now()) {
    const terms = plain(query).split(' ').filter(Boolean);
    return normalizeJournal(raw, now).filter((entry) => {
      if (filter === 'later' && !entry.later) return false;
      if (filter === 'unsaved' && entry.status !== 'untracked') return false;
      if (filter === 'applied' && !SENT.includes(entry.status)) return false;
      if (!terms.length) return true;
      const hay = plain(`${entry.title} ${entry.company} ${entry.location} ${entry.host}`);
      return terms.every((term) => hay.includes(term));
    });
  }

  function journalCounts(raw, now = Date.now()) {
    const journal = normalizeJournal(raw, now);
    return Object.fromEntries(
      Object.keys(FILTERS).map((filter) => [
        filter,
        searchJournal(journal, { filter }, now).length,
      ]),
    );
  }

  const startOfDay = (at) => {
    const date = new Date(at);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  };

  function dayLabel(at, now = Date.now()) {
    const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return new Date(at).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(days > 300 ? { year: 'numeric' } : {}),
    });
  }

  /** The entries as they are shown: one group for each day, newest first. */
  function groupByDay(entries, now = Date.now()) {
    const groups = [];
    for (const entry of list(entries)) {
      const day = startOfDay(entry.lastAt);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.entries.push(entry);
      else groups.push({ day, label: dayLabel(entry.lastAt, now), entries: [entry] });
    }
    return groups;
  }

  const shortDate = (at) =>
    new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  /** "Seen 3 times since Dec 12", or nothing on a first visit. */
  function seenText(entry) {
    if (!entry || entry.visits < 2) return '';
    return `Seen ${entry.visits} times since ${shortDate(entry.firstAt)}`;
  }

  /** What changed on the posting since an earlier visit, in the member's words. */
  function changeText(entry, now = Date.now()) {
    const change = entry?.changes?.[0];
    if (!change || now - change.at > 14 * DAY_MS) return '';
    if (change.kinds.includes('pay')) {
      return change.from && change.to
        ? `Pay changed: ${change.from} → ${change.to}`
        : change.to
          ? `Pay added: ${change.to}`
          : 'Pay changed';
    }
    if (change.kinds.includes('title')) return 'Title changed since your last visit';
    return 'Posting edited since your last visit';
  }

  const companyKeyOf = (value) =>
    plain(value)
      .replace(/\b(inc|llc|ltd|gmbh|corp|corporation|co|company|plc|sa|ag|bv)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  /** The other jobs seen at this employer, so nobody applies twice by accident. */
  function companyMemory(raw, company, exceptKey = '', now = Date.now()) {
    const wanted = companyKeyOf(company);
    if (!wanted) return { seen: 0, applied: 0, text: '', jobs: [] };
    const jobs = normalizeJournal(raw, now).filter(
      (entry) => entry.key !== exceptKey && companyKeyOf(entry.company) === wanted,
    );
    const applied = jobs.filter(({ status }) => SENT.includes(status));
    const name = words(company, 60);
    let text = '';
    if (applied.length) {
      text = `You applied to ${applied.length === 1 ? 'another job' : `${applied.length} other jobs`} at ${name}`;
    } else if (jobs.length) {
      text = `${jobs.length} other job${jobs.length === 1 ? '' : 's'} seen at ${name}`;
    }
    return { seen: jobs.length, applied: applied.length, text, jobs: jobs.slice(0, 5) };
  }

  /** Counts for Insights: the funnel, the last twelve weeks, and where the jobs came from. */
  function journalStats(raw, now = Date.now()) {
    const journal = normalizeJournal(raw, now);
    const weekAgo = now - 7 * DAY_MS;
    const reached = (statuses) => journal.filter(({ status }) => statuses.includes(status)).length;
    const funnel = [
      { id: 'seen', label: 'Seen', count: journal.length },
      { id: 'saved', label: 'Saved', count: reached([...TRACKED]) },
      { id: 'applied', label: 'Applied', count: reached(SENT) },
      {
        id: 'interviewing',
        label: 'Interview',
        count: reached(['interviewing', 'offer', 'accepted']),
      },
      { id: 'offer', label: 'Offer', count: reached(['offer', 'accepted']) },
    ];
    const firstDay = startOfDay(now) - (HEAT_WEEKS * 7 - 1) * DAY_MS;
    const heat = Array.from({ length: HEAT_WEEKS * 7 }, (_, index) => ({
      day: firstDay + index * DAY_MS,
      count: 0,
    }));
    const weekdays = Array.from({ length: 7 }, () => 0);
    const sites = new Map();
    let fitSum = 0;
    let fitCount = 0;
    for (const entry of journal) {
      const slot = Math.round((startOfDay(entry.lastAt) - firstDay) / DAY_MS);
      if (slot >= 0 && slot < heat.length) heat[slot].count += 1;
      weekdays[new Date(entry.lastAt).getDay()] += 1;
      const site = sites.get(entry.host) || { host: entry.host, count: 0, applied: 0 };
      site.count += 1;
      if (SENT.includes(entry.status)) site.applied += 1;
      sites.set(entry.host, site);
      if (entry.fit !== null) {
        fitSum += entry.fit;
        fitCount += 1;
      }
    }
    const busiest = weekdays.indexOf(Math.max(...weekdays));
    return {
      total: journal.length,
      week: journal.filter(({ lastAt }) => lastAt >= weekAgo).length,
      later: journal.filter(({ later }) => later).length,
      funnel,
      heat,
      heatMax: Math.max(1, ...heat.map(({ count }) => count)),
      sites: [...sites.values()].sort((a, b) => b.count - a.count).slice(0, 6),
      averageFit: fitCount ? Math.round(fitSum / fitCount) : null,
      busiestDay: journal.length
        ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][busiest]
        : '',
    };
  }

  /** The skills the member's résumé lacked most often, across the jobs that were matched. */
  function skillGaps(raw, limit = 8, now = Date.now()) {
    const matched = normalizeJournal(raw, now).filter((entry) => entry.matched);
    const counts = new Map();
    for (const entry of matched) {
      for (const skill of entry.missing) {
        const id = skill.toLowerCase();
        const item = counts.get(id) || { skill, missing: 0 };
        item.missing += 1;
        counts.set(id, item);
      }
    }
    return {
      of: matched.length,
      gaps: [...counts.values()]
        .sort((a, b) => b.missing - a.missing || a.skill.localeCompare(b.skill))
        .slice(0, limit),
    };
  }

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[middle]
      : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  }

  /** Advertised pay across the jobs seen, for the currency seen most. */
  function payStats(raw, now = Date.now()) {
    const paid = normalizeJournal(raw, now).filter((entry) => entry.payMin > 0);
    if (!paid.length) return null;
    const byCurrency = new Map();
    for (const entry of paid) {
      byCurrency.set(entry.payCurrency, [...(byCurrency.get(entry.payCurrency) || []), entry]);
    }
    const [currency, jobs] = [...byCurrency.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    const middles = jobs.map((entry) => Math.round((entry.payMin + entry.payMax) / 2));
    const low = Math.min(...jobs.map((entry) => entry.payMin));
    const high = Math.max(...jobs.map((entry) => entry.payMax));
    const top = [...jobs].sort((a, b) => b.payMax - a.payMax)[0];
    return {
      currency,
      count: jobs.length,
      of: normalizeJournal(raw, now).length,
      low,
      high,
      median: median(middles),
      top: { title: top.title, company: top.company, key: top.key, pay: top.pay },
    };
  }

  function csvCell(value) {
    let text = String(value ?? '');
    // Spreadsheet formula injection guard.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  const isoDay = (at) => {
    const date = new Date(at);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };

  function journalCsv(raw, now = Date.now()) {
    const head = [
      'Last seen',
      'First seen',
      'Visits',
      'Title',
      'Company',
      'Place',
      'Pay',
      'Match',
      'Stage',
      'For later',
      'Site',
      'Link',
    ];
    const rows = normalizeJournal(raw, now).map((entry) =>
      [
        isoDay(entry.lastAt),
        isoDay(entry.firstAt),
        entry.visits,
        entry.title,
        entry.company,
        entry.location,
        entry.pay,
        entry.fit === null ? '' : `${entry.fit}%`,
        entry.status === 'untracked' ? '' : entry.status,
        entry.later ? 'yes' : '',
        entry.host,
        entry.key,
      ]
        .map(csvCell)
        .join(','),
    );
    return `${[head.join(','), ...rows].join('\n')}\n`;
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    JOURNAL_FILTERS: FILTERS,
    MAX_JOURNAL_ENTRIES: MAX_ENTRIES,
    changeText,
    companyMemory,
    groupByDay,
    journalCounts,
    journalCsv,
    journalKey,
    journalStats,
    normalizeJournal,
    patchEntry,
    payStats,
    recordVisit,
    removeEntry,
    searchJournal,
    seenText,
    skillGaps,
    textMark,
    visitFromJob,
    yearlyPay,
  };
})();
