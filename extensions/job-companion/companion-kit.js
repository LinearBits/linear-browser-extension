// Pure helpers shared by the popup / side panel (classic <script>), the service
// worker (side-effect import, bundled by scripts/build.mjs), and the tests.
// No DOM, no chrome.* calls, no module syntax: the file must run unchanged as a
// classic script, so it merges companion-kit-{policy,rating,outreach}.js and
// publishes one frozen namespace on globalThis.
(() => {
  const DAY_MS = 86_400_000;
  const DEFAULT_WEEKLY_GOAL = 10;

  // The Jobs app's section hues (../linear-job/web/apps/jobs/styles/jobs-design.css).
  const ACCENTS = Object.freeze([
    { id: 'brand', label: 'LinearBits' },
    { id: 'indigo', label: 'Indigo' },
    { id: 'violet', label: 'Violet' },
    { id: 'teal', label: 'Teal' },
    { id: 'sky', label: 'Sky' },
    { id: 'fuchsia', label: 'Fuchsia' },
    { id: 'orange', label: 'Orange' },
  ]);
  const ACCENT_IDS = new Set(ACCENTS.map((accent) => accent.id));

  const WHATS_NEW = Object.freeze({
    version: '0.9.1',
    items: Object.freeze([
      'Apply Studio in the Side Panel: switch base résumés and tailored variants with search and best-fit picks',
      'Upload a PDF, DOCX, or TXT résumé directly from Apply Studio and attach it right away',
      'Manual Portal login card: copy your apply email or reveal/fill passwords on HTTPS sites with a 30s auto-clear',
      'Apply codes & address with verified employer links and direct access to full threads in Linear Jobs',
      'Always open in Side Panel toggle in Settings for a persistent docked workspace',
    ]),
  });

  function clean(value, max = 200) {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function dayKey(date) {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  }

  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  function normalizeGoal(value) {
    const goal = Math.round(Number(value));
    return Number.isFinite(goal) && goal >= 1 && goal <= 200 ? goal : DEFAULT_WEEKLY_GOAL;
  }

  function appliedEntries(activity) {
    return (Array.isArray(activity) ? activity : []).filter((entry) => {
      if (!entry || entry.status !== 'applied') return false;
      return !Number.isNaN(new Date(entry.at).getTime());
    });
  }

  // Monday-first local week. Streak counts consecutive days with an
  // application, ending today (or yesterday while today is still empty).
  function weekStats(activity, now = new Date()) {
    const applied = new Map();
    for (const entry of appliedEntries(activity)) {
      const key = dayKey(new Date(entry.at));
      applied.set(key, (applied.get(key) || 0) + 1);
    }
    const today = startOfDay(now);
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    const days = [];
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(monday, i);
      days.push({
        date,
        count: applied.get(dayKey(date)) || 0,
        isToday: dayKey(date) === dayKey(today),
        future: date > today,
      });
    }
    const total = days.reduce((sum, day) => sum + day.count, 0);
    let streak = 0;
    let cursor = applied.get(dayKey(today)) ? today : addDays(today, -1);
    while (applied.get(dayKey(cursor))) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    const best = days.reduce((top, day) => (day.count > (top?.count || 0) ? day : top), null);
    return {
      days,
      total,
      streak,
      appliedToday: applied.get(dayKey(today)) || 0,
      bestDay: best ? best.date : null,
      weekStart: monday,
    };
  }

  function followUpsDue(reminders, now = new Date()) {
    const endOfToday = startOfDay(now).getTime() + DAY_MS;
    return Object.values(reminders && typeof reminders === 'object' ? reminders : {})
      .filter((item) => item && Date.parse(item.targetDate) < endOfToday)
      .sort((a, b) => Date.parse(a.targetDate) - Date.parse(b.targetDate));
  }

  // What the LinearBits web app may read over the bridge: counts only.
  function companionSummary(input = {}, now = new Date()) {
    const goal = normalizeGoal(input.weeklyGoal);
    const stats = weekStats(input.activity, now);
    const count = (value) => (Array.isArray(value) ? value.length : 0);
    return {
      weekApplied: stats.total,
      weeklyGoal: goal,
      appliedToday: stats.appliedToday,
      streak: stats.streak,
      followUpsDue: followUpsDue(input.reminders, now).length,
      snippets: count(input.snippets),
      outbox: count(input.outbox),
    };
  }

  // A follow-up's due chip: "Overdue 2d", "Today", "Tomorrow", "In 5d".
  function dueLabel(targetDate, now = new Date()) {
    const target = new Date(targetDate);
    if (Number.isNaN(target.getTime())) return { label: '', tone: '' };
    const days = Math.round((startOfDay(target) - startOfDay(now)) / DAY_MS);
    if (days < 0) return { label: `Overdue ${-days}d`, tone: 'bad' };
    if (days === 0) return { label: 'Today', tone: 'warn' };
    if (days === 1) return { label: 'Tomorrow', tone: '' };
    return { label: `In ${days}d`, tone: '' };
  }

  function greeting(now = new Date()) {
    const hour = now.getHours();
    if (hour < 5) return 'Working late';
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  function goalHeadline(stats, goal, now = new Date()) {
    const left = goal - stats.total;
    const hello = greeting(now);
    if (left <= 0) return `${hello} · goal reached`;
    if (stats.appliedToday) return `${hello} · ${stats.appliedToday} today, ${left} to go`;
    return `${hello} · ${left} to go this week`;
  }

  function wordStats(text) {
    const value = String(text ?? '').trim();
    return { words: value ? value.split(/\s+/).length : 0, chars: value.length };
  }

  // Converts an annual figure for the salary period toggle.
  const PERIODS = Object.freeze({
    year: { divisor: 1, suffix: '/yr' },
    month: { divisor: 12, suffix: '/mo' },
    hour: { divisor: 2080, suffix: '/hr' },
  });
  const UNIT_TO_YEAR = { year: 1, month: 12, week: 52, day: 260, hour: 2080 };

  function salaryInPeriod(salary, period) {
    if (!salary || typeof salary !== 'object') return null;
    const unit = clean(salary.unit, 12).toLowerCase() || 'year';
    const factor = UNIT_TO_YEAR[unit];
    const target = PERIODS[period];
    if (!factor || !target) return null;
    const convert = (value) => {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? (number * factor) / target.divisor : null;
    };
    const min = convert(salary.min ?? salary.value);
    const max = convert(salary.max ?? salary.value);
    if (min === null && max === null) return null;
    return { min, max, currency: clean(salary.currency, 3).toUpperCase(), suffix: target.suffix };
  }

  function csvCell(value) {
    let text = String(value ?? '');
    // Spreadsheet formula injection guard.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  // Job-search activity log, newest first: what unemployment programs and
  // accountability partners usually ask for.
  function activityCsv(activity) {
    const rows = (Array.isArray(activity) ? activity : [])
      .filter((entry) => entry && !Number.isNaN(new Date(entry.at).getTime()))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const lines = [['Date', 'Status', 'Role', 'Company'].join(',')];
    for (const entry of rows) {
      const at = new Date(entry.at);
      const date = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
      lines.push(
        [date, clean(entry.status, 20), clean(entry.title, 160), clean(entry.company, 160)]
          .map(csvCell)
          .join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  function weeklyRecap(activity, goal, now = new Date()) {
    const stats = weekStats(activity, now);
    const weekStart = stats.weekStart.getTime();
    const thisWeek = appliedEntries(activity)
      .filter((entry) => Date.parse(entry.at) >= weekStart)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const fmt = (date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const lines = [
      `Job search · week of ${fmt(stats.weekStart)}`,
      `Applications: ${stats.total} of ${normalizeGoal(goal)} goal${stats.streak ? ` · ${stats.streak}-day streak` : ''}`,
    ];
    for (const entry of thisWeek) {
      const role = clean(entry.title, 100) || 'Role';
      const company = clean(entry.company, 80);
      lines.push(`• ${role}${company ? ` — ${company}` : ''}`);
    }
    return lines.join('\n');
  }

  function researchLinks(company) {
    const name = clean(company, 80);
    if (!name) return [];
    const q = encodeURIComponent(name);
    return [
      {
        label: 'LinkedIn',
        url: `https://www.linkedin.com/search/results/companies/?keywords=${q}`,
      },
      { label: 'Glassdoor', url: `https://www.glassdoor.com/Search/results.htm?keyword=${q}` },
      { label: 'News', url: `https://news.google.com/search?q=${q}` },
    ];
  }

  const EXTRA_TRACKING_KEYS = new Set([
    '_hsenc',
    '_hsmi',
    'ebp',
    'igshid',
    'li_fat_id',
    'lipi',
    'ref_src',
    'refid',
    'trackingid',
    'trk',
    'trkinfo',
    'yclid',
  ]);

  // Strips share-time tracking parameters on top of the popup's sanitizer.
  function shareableUrl(sanitized) {
    try {
      const url = new URL(sanitized);
      for (const key of [...url.searchParams.keys()]) {
        if (EXTRA_TRACKING_KEYS.has(key.toLowerCase())) url.searchParams.delete(key);
      }
      return url.toString();
    } catch {
      return '';
    }
  }

  function isAccent(id) {
    return ACCENT_IDS.has(String(id || ''));
  }

  function isNewerVersion(seen, current) {
    const parse = (value) =>
      String(value || '0')
        .split('.')
        .map((part) => Number.parseInt(part, 10) || 0);
    const [a, b] = [parse(seen), parse(current)];
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      if ((b[i] || 0) !== (a[i] || 0)) return (b[i] || 0) > (a[i] || 0);
    }
    return false;
  }

  function canonicalizeJobUrl(rawUrl) {
    try {
      const url = new URL(String(rawUrl || ''));
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      url.hash = '';
      url.username = '';
      url.password = '';
      url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
      const strip = new Set([
        'dclid',
        'fbclid',
        'gclid',
        'gh_src',
        'lever-source',
        'mc_cid',
        'mc_eid',
        'msclkid',
        'ref',
        'refid',
        'source',
        'src',
        'trk',
        'trkinfo',
      ]);
      for (const key of [...url.searchParams.keys()]) {
        const lower = key.toLowerCase();
        const ghToken =
          lower === 'token' &&
          /(^|\.)(greenhouse\.io|grnh\.se)$/.test(url.hostname) &&
          /\/(embed|jobs?)(\/|$)/i.test(url.pathname);
        if (!ghToken && (lower.startsWith('utm_') || strip.has(lower))) {
          url.searchParams.delete(key);
        }
      }
      url.searchParams.sort();
      url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return url.toString();
    } catch {
      return '';
    }
  }

  const parts = globalThis.__linearJobKitParts || {};
  globalThis.LinearJobKit = Object.freeze({
    ...parts,
    ACCENTS,
    DEFAULT_WEEKLY_GOAL,
    WHATS_NEW,
    activityCsv,
    canonicalizeJobUrl,
    companionSummary,
    dayKey,
    dueLabel,
    followUpsDue,
    goalHeadline,
    greeting,
    isAccent,
    isNewerVersion,
    normalizeGoal,
    researchLinks,
    salaryInPeriod,
    shareableUrl,
    startOfDay,
    weekStats,
    weeklyRecap,
    wordStats,
  });
})();
