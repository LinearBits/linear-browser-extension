// The jobs a member has opened, the ones kept for later, the copies of postings
// they keep, and the checklist for each job. Kept in this browser only.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const DAY_MS = 86_400_000;
  const MAX_HISTORY = 600;
  const MAX_LATER = 200;
  const MAX_COPIES = 25;
  const MAX_COPY_TEXT = 12_000;
  const MAX_CHECKLISTS = 300;
  const MAX_STEPS = 12;
  const MAX_STEP_LISTS = 12;
  // One job is worked through with several lists: applying, the interview, the offer.
  const MAX_DONE = 60;
  // Opening the same posting again within this time is the same visit.
  const SAME_VISIT_MS = 30 * 60_000;
  const REPOST_GAP_DAYS = 14;
  const DEFAULT_STEPS = Object.freeze([
    'Read the whole posting',
    'Tailor my résumé',
    'Write a cover note',
    'Ask for a referral',
    'Send the application',
    'Set a follow-up',
  ]);

  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const time = (value) => {
    const ms = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  };
  const plainKey = (value, max = 200) =>
    clean(value, max)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();

  function jobUrl(job) {
    const raw = clean(job?.canonicalUrl || job?.url, 2048);
    const canonical = globalThis.LinearJobKit?.canonicalizeJobUrl?.(raw);
    return canonical || (/^https?:\/\//i.test(raw) ? raw : '');
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  /** A short, stable mark of a text: enough to tell that it changed. */
  function textMark(text) {
    let hash = 5381;
    const value = String(text || '');
    for (let index = 0; index < value.length; index += 1) {
      hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
    }
    return (hash >>> 0).toString(36);
  }

  /** The same role at the same employer, whichever link it is opened from. */
  function roleKey(job) {
    const company = plainKey(job?.company);
    const title = plainKey(job?.title);
    return company && title ? `${company}|${title}` : '';
  }

  function payText(job) {
    return clean(job?.insights?.salary?.display || job?.salary, 80);
  }

  const dayOf = (ms) => {
    const date = new Date(ms);
    const two = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  };
  // A day written as YYYY-MM-DD is that day where the member is, not midnight in UTC.
  const dayTime = (day) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    return match
      ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime()
      : time(day);
  };

  function postedDay(job) {
    const raw = clean(job?.datePosted, 40);
    if (/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(raw) && time(raw)) return raw.slice(0, 10);
    const posted = time(job?.datePosted);
    if (posted) return dayOf(posted);
    const age = Number(job?.insights?.postingHealth?.ageDays);
    return Number.isFinite(age) && age >= 0 && job?.seenAt
      ? dayOf(time(job.seenAt) - age * DAY_MS)
      : '';
  }

  function normalizeVisit(raw) {
    if (!isRecord(raw)) return null;
    const url = jobUrl(raw);
    const firstAt = time(raw.firstAt);
    if (!url || !firstAt) return null;
    return {
      url,
      title: clean(raw.title, 160),
      company: clean(raw.company, 120),
      location: clean(raw.location, 120),
      host: clean(raw.host, 80) || hostOf(url),
      pay: clean(raw.pay, 80),
      mark: clean(raw.mark, 16),
      changes: Array.isArray(raw.changes) ? raw.changes.filter((v) => ['Pay', 'Posting', 'Title'].includes(v)) : [],
      status: clean(raw.status, 32),
      missing: Array.isArray(raw.missing) ? raw.missing.map((v) => clean(v, 40)).filter(Boolean).slice(0, 24) : [],
      yearlyPay: Number.isFinite(raw.yearlyPay) ? raw.yearlyPay : 0,
      currency: clean(raw.currency, 3),
      posted: /^\d{4}-\d{2}-\d{2}$/.test(raw.posted || '') ? raw.posted : '',
      role: clean(raw.role, 330),
      firstAt,
      lastAt: Math.max(firstAt, time(raw.lastAt)),
      count: Math.min(9999, Math.max(1, Math.round(Number(raw.count)) || 1)),
    };
  }

  /** Newest first, one line per posting. */
  function normalizeHistory(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .map(normalizeVisit)
      .filter((visit) => visit && !seen.has(visit.url) && seen.add(visit.url))
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, MAX_HISTORY);
  }

  /** Adds a visit, or counts one more for a posting already in the list. */
  function recordVisit(raw, job, now = Date.now()) {
    const history = normalizeHistory(raw);
    const url = jobUrl(job);
    if (!url || !clean(job?.title)) return { history, visit: null, isNew: false };
    const known = history.find((visit) => visit.url === url);
    const mark = job.description ? textMark(copyText(job)) : known?.mark || '';
    const pay = payText(job) || known?.pay || '';
    const changes = [];
    const salary = globalThis.__linearJobKitParts.payFromJob?.(job);
    if (known?.pay && pay !== known.pay) changes.push('Pay');
    if (known?.mark && mark !== known.mark) changes.push('Posting');
    if (known?.title && clean(job.title, 160) !== known.title) changes.push('Title');
    const visit = {
      url,
      title: clean(job.title, 160),
      company: clean(job.company, 120) || known?.company || '',
      location: clean(job.location, 120) || known?.location || '',
      host: hostOf(url),
      pay,
      mark,
      changes: changes.length ? changes : known?.changes || [],
      status: known?.status || '',
      missing: known?.missing || [],
      yearlyPay: salary
        ? globalThis.__linearJobKitParts.payTable(salary.amount, salary.unit).year
        : known?.yearlyPay || 0,
      currency: salary?.currency || known?.currency || '',
      posted: postedDay({ ...job, seenAt: now }) || known?.posted || '',
      role: roleKey(job) || known?.role || '',
      firstAt: known?.firstAt || now,
      lastAt: now,
      count: known ? known.count + (now - known.lastAt > SAME_VISIT_MS ? 1 : 0) : 1,
    };
    return {
      history: [visit, ...history.filter((entry) => entry.url !== url)].slice(0, MAX_HISTORY),
      visit,
      isNew: !known,
    };
  }

  const findVisit = (history, job) => {
    const url = jobUrl(job);
    return (url && (Array.isArray(history) ? history : []).find((visit) => visit.url === url)) || null;
  };

  /** Visits that match every word typed, within the last `days` when given. */
  function searchHistory(history, { query = '', days = 0 } = {}, now = Date.now()) {
    const words = plainKey(query).split(' ').filter(Boolean);
    const since = days > 0 ? now - days * DAY_MS : 0;
    return (Array.isArray(history) ? history : []).filter((visit) => {
      if (visit.lastAt < since) return false;
      const text = plainKey(
        `${visit.title} ${visit.company} ${visit.location} ${visit.host}`,
        1200,
      );
      return words.every((word) => text.includes(word));
    });
  }

  const startOfDay = (ms) => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY_MS);

  function agoText(ms, now = Date.now()) {
    const days = daysBetween(ms, now);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.round(days / 7)} weeks ago`;
    return `${Math.round(days / 30)} months ago`;
  }

  /** Visits under Today, Yesterday, then the day they were last opened. */
  function historyDays(visits, now = Date.now()) {
    const groups = [];
    for (const visit of Array.isArray(visits) ? visits : []) {
      const day = startOfDay(visit.lastAt);
      const days = daysBetween(day, now);
      const label =
        days <= 0
          ? 'Today'
          : days === 1
            ? 'Yesterday'
            : new Date(day).toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              });
      const last = groups[groups.length - 1];
      if (last?.day === day) last.visits.push(visit);
      else groups.push({ day, label, visits: [visit] });
    }
    return groups;
  }

  /** "Opened 3 times · first 12 days ago", or nothing on a first visit. */
  function visitNote(visit, now = Date.now()) {
    if (!visit || (visit.count < 2 && daysBetween(visit.firstAt, now) < 1)) return '';
    const times = visit.count === 1 ? 'Opened once' : `Opened ${visit.count} times`;
    return `${times} · first ${agoText(visit.firstAt, now)}`;
  }

  /**
   * How long a posting has been around, from the day the member first opened it
   * and the date the posting gives. A repost is the same role seen before under
   * another link, or a posting date later than the member's first visit.
   */
  function postingRecord(history, job, now = Date.now()) {
    const list = Array.isArray(history) ? history : [];
    const visit = findVisit(list, job);
    const role = roleKey(job);
    const earlier =
      (role &&
        list
          .filter(
            (entry) =>
              entry.role === role &&
              entry.url !== visit?.url &&
              entry.firstAt < (visit?.firstAt ?? now),
          )
          .sort((a, b) => a.firstAt - b.firstAt)[0]) ||
      null;
    const posted = dayTime(postedDay({ ...job, seenAt: now }) || visit?.posted);
    const firstAt = Math.min(visit?.firstAt || now, earlier?.firstAt || now);
    const seenDays = daysBetween(firstAt, now);
    const postedDays = posted ? Math.max(0, daysBetween(posted, now)) : null;
    const reposted =
      (earlier && daysBetween(earlier.firstAt, visit?.firstAt || now) >= REPOST_GAP_DAYS) ||
      (posted > 0 && visit && daysBetween(visit.firstAt, posted) >= 7);
    const openDays = Math.max(seenDays, postedDays ?? 0);
    const lines = [];
    if (visit?.changes?.length) lines.push(visit.changes.join(' and ') + ' changed');
    if (visit?.company) {
      const other = list.filter((entry) =>
        entry.url !== visit.url && entry.role !== visit.role && plainKey(entry.company) === plainKey(visit.company),
      );
      const applied = other.filter(({status}) => ['applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response'].includes(status));
      if (applied.length) lines.push('You already applied here');
      else if (other.length) lines.push('Other roles seen here: ' + other.length);
    }
    if (postedDays !== null) lines.push(`Posted ${agoText(posted, now)}`);
    if (visit && seenDays > 0) lines.push(`You first opened it ${agoText(firstAt, now)}`);
    if (visit && visit.count > 1) lines.push(`Opened ${visit.count} times`);
    if (earlier) lines.push(`Seen before on ${earlier.host}, ${agoText(earlier.firstAt, now)}`);
    return {
      visit,
      earlier,
      seenDays,
      postedDays,
      openDays,
      reposted: Boolean(reposted),
      level: openDays >= 45 ? 'old' : openDays >= 21 ? 'aging' : 'new',
      label: reposted
        ? 'Posted again'
        : openDays >= 1
          ? `Open ${openDays} day${openDays === 1 ? '' : 's'}`
          : 'New today',
      lines,
    };
  }

  const csvCell = (value) => {
    let text = String(value ?? '');
    // A spreadsheet runs a cell that starts like this as a formula.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  function historyInsights(history, now = Date.now()) {
    const visits = normalizeHistory(history);
    const weeks = Array(12).fill(0);
    const sites = new Map();
    const gaps = new Map();
    const pay = new Map();
    for (const visit of visits) {
      const week = 11 - Math.floor((now - visit.lastAt) / (7 * DAY_MS));
      if (week >= 0 && week < weeks.length) weeks[week]++;
      if (visit.host) sites.set(visit.host, (sites.get(visit.host) || 0) + 1);
      for (const skill of new Set(visit.missing)) gaps.set(skill, (gaps.get(skill) || 0) + 1);
      if (visit.yearlyPay > 0 && visit.currency) {
        const values = pay.get(visit.currency) || [];
        values.push(visit.yearlyPay);
        pay.set(visit.currency, values);
      }
    }
    const top = (counts) => [...counts].sort((a,b) => b[1] - a[1]).slice(0, 6);
    const funnel = [
      ['Seen', visits.length],
      ['Saved', visits.filter((v) => v.status && v.status !== 'untracked').length],
      ['Applied', visits.filter((v) => ['applied','interviewing','offer','accepted','rejected','no_response'].includes(v.status)).length],
      ['Interview', visits.filter((v) => ['interviewing','offer','accepted'].includes(v.status)).length],
      ['Offer', visits.filter((v) => ['offer','accepted'].includes(v.status)).length],
    ];
    return { weeks, funnel, sites: top(sites), gaps: top(gaps), pay: [...pay].map(([currency, values]) => [currency, Math.min(...values), Math.max(...values)]) };
  }

  function historyCsv(history) {
    const rows = [['title', 'company', 'location', 'site', 'pay', 'opened', 'first', 'last', 'url']];
    for (const visit of Array.isArray(history) ? history : []) {
      rows.push([
        visit.title,
        visit.company,
        visit.location,
        visit.host,
        visit.pay,
        visit.count,
        new Date(visit.firstAt).toISOString(),
        new Date(visit.lastAt).toISOString(),
        visit.url,
      ]);
    }
    return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  }

  // ---------------------------------------------------------------- Later

  function normalizeLaterItem(raw, now = Date.now()) {
    if (!isRecord(raw)) return null;
    const url = jobUrl(raw);
    if (!url) return null;
    return {
      url,
      title: clean(raw.title, 160) || hostOf(url),
      company: clean(raw.company, 120),
      host: hostOf(url),
      addedAt: time(raw.addedAt) || now,
    };
  }

  function normalizeLater(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .map((item) => normalizeLaterItem(item))
      .filter((item) => item && !seen.has(item.url) && seen.add(item.url))
      .slice(0, MAX_LATER);
  }

  /** Newest first. Adding a job that is already kept moves nothing. */
  function addLater(raw, items, now = Date.now()) {
    const later = normalizeLater(raw);
    const known = new Set(later.map((item) => item.url));
    const added = [];
    for (const item of Array.isArray(items) ? items : [items]) {
      const next = normalizeLaterItem({ ...item, addedAt: now }, now);
      if (!next || known.has(next.url)) continue;
      known.add(next.url);
      added.push(next);
    }
    const all = [...added, ...later];
    return {
      later: all.slice(0, MAX_LATER),
      added: added.length,
      dropped: Math.max(0, all.length - MAX_LATER),
    };
  }

  const removeLater = (raw, url) => normalizeLater(raw).filter((item) => item.url !== url);
  const isLater = (later, job) => {
    const url = jobUrl(job);
    return Boolean(url) && (Array.isArray(later) ? later : []).some((item) => item.url === url);
  };

  // ---------------------------------------------------------------- Copies

  const copyText = (job) =>
    String(job?.description || '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, MAX_COPY_TEXT);

  /** What the posting says now, kept so it can be read after it is taken down. */
  function makeCopy(job, now = Date.now()) {
    const url = jobUrl(job);
    const text = copyText(job);
    if (!url || !clean(job?.title) || !text) return null;
    return {
      url,
      title: clean(job.title, 160),
      company: clean(job.company, 120),
      location: clean(job.location, 120),
      pay: payText(job),
      text,
      mark: textMark(text),
      savedAt: now,
    };
  }

  function normalizeCopies(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .filter((copy) => isRecord(copy) && jobUrl(copy) && typeof copy.text === 'string')
      .map((copy) => ({
        url: jobUrl(copy),
        title: clean(copy.title, 160),
        company: clean(copy.company, 120),
        location: clean(copy.location, 120),
        pay: clean(copy.pay, 80),
        text: copy.text.slice(0, MAX_COPY_TEXT),
        mark: clean(copy.mark, 16) || textMark(copy.text.slice(0, MAX_COPY_TEXT)),
        savedAt: time(copy.savedAt) || Date.now(),
      }))
      .filter((copy) => !seen.has(copy.url) && seen.add(copy.url))
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_COPIES);
  }

  const putCopy = (raw, copy) =>
    copy ? normalizeCopies([copy, ...normalizeCopies(raw).filter(({ url }) => url !== copy.url)]) : normalizeCopies(raw);
  const findCopy = (copies, job) => {
    const url = jobUrl(job);
    return (url && (Array.isArray(copies) ? copies : []).find((copy) => copy.url === url)) || null;
  };

  /** What is different between the kept copy and the posting as it reads now. */
  function copyChanges(copy, job) {
    if (!copy || !job) return { changed: false, fields: [], added: [], removed: [] };
    const fields = [
      ['Title', copy.title, clean(job.title, 160)],
      ['Company', copy.company, clean(job.company, 120)],
      ['Place', copy.location, clean(job.location, 120)],
      ['Pay', copy.pay, payText(job)],
    ]
      .filter(([, before, after]) => before !== after && (before || after))
      .map(([label, before, after]) => ({ label, before, after }));
    const now = copyText(job);
    let added = [];
    let removed = [];
    if (now && textMark(now) !== copy.mark) {
      const before = new Set(copy.text.split('\n'));
      const after = new Set(now.split('\n'));
      added = [...after].filter((line) => !before.has(line));
      removed = [...before].filter((line) => !after.has(line));
    }
    return {
      changed: fields.length > 0 || added.length > 0 || removed.length > 0,
      fields,
      added,
      removed,
    };
  }

  function copyMarkdown(copy) {
    if (!copy) return '';
    const facts = [copy.company, copy.location, copy.pay].filter(Boolean).join(' · ');
    return [
      `# ${copy.title}`,
      facts,
      `Kept ${new Date(copy.savedAt).toISOString().slice(0, 10)} from ${copy.url}`,
      '',
      copy.text,
    ]
      .filter((line, index) => line || index === 3)
      .join('\n');
  }

  // ---------------------------------------------------------------- Checklist

  const stepId = (label) => plainKey(label).replace(/ /g, '-').slice(0, 60);

  function normalizeSteps(raw) {
    const seen = new Set();
    const steps = (Array.isArray(raw) ? raw : [])
      .map((label) => clean(label, 80))
      .filter((label) => stepId(label) && !seen.has(stepId(label)) && seen.add(stepId(label)))
      .slice(0, MAX_STEPS);
    return steps.length ? steps : [...DEFAULT_STEPS];
  }

  /** Lists of steps the person named and kept, to switch between. */
  function normalizeStepLists(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .filter(isRecord)
      .map((list) => ({ id: clean(list.id, 60), title: clean(list.title, 60), steps: list.steps }))
      .filter(({ id, title, steps }) => id && title && Array.isArray(steps) && steps.length)
      .filter(({ id }) => !seen.has(id) && seen.add(id))
      .slice(0, MAX_STEP_LISTS)
      .map((list) => ({ ...list, steps: normalizeSteps(list.steps) }));
  }

  function normalizeChecklists(raw) {
    const entries = Object.entries(isRecord(raw) ? raw : {})
      .filter(([url, entry]) => /^https?:\/\//i.test(url) && isRecord(entry))
      .map(([url, entry]) => [
        url,
        {
          done: [...new Set((Array.isArray(entry.done) ? entry.done : []).map((id) => clean(id, 60)))]
            .filter(Boolean)
            .slice(-MAX_DONE),
          at: time(entry.at) || Date.now(),
        },
      ])
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_CHECKLISTS);
    return Object.fromEntries(entries);
  }

  /** The steps for one job, each with whether it is done. */
  function checklistFor(steps, checklists, job) {
    const done = new Set(checklists?.[jobUrl(job)]?.done || []);
    const items = normalizeSteps(steps).map((step) => ({
      id: stepId(step),
      label: globalThis.__linearJobKitParts.stepText(step, job),
      done: done.has(stepId(step)),
    }));
    const count = items.filter((item) => item.done).length;
    return { items, done: count, total: items.length, label: `${count} of ${items.length} done` };
  }

  function setStepDone(raw, job, id, done, now = Date.now()) {
    const url = jobUrl(job);
    const checklists = normalizeChecklists(raw);
    if (!url || !clean(id)) return checklists;
    const before = checklists[url]?.done || [];
    const next = done ? [...new Set([...before, id])] : before.filter((step) => step !== id);
    if (next.length) checklists[url] = { done: next, at: now };
    else delete checklists[url];
    return normalizeChecklists(checklists);
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    DEFAULT_STEPS,
    MAX_HISTORY,
    addLater,
    agoText,
    checklistFor,
    copyChanges,
    copyMarkdown,
    findCopy,
    findVisit,
    historyCsv,
    historyInsights,
    historyDays,
    isLater,
    jobUrl,
    makeCopy,
    normalizeChecklists,
    normalizeCopies,
    normalizeHistory,
    normalizeLater,
    normalizeStepLists,
    normalizeSteps,
    postingRecord,
    putCopy,
    recordVisit,
    removeLater,
    roleKey,
    searchHistory,
    setStepDone,
    visitNote,
  };
})();
