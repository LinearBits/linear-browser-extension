// The Tools tab: numbers about the search, applications gone quiet, a timed
// sprint, pay in other periods, text snippets, what to mark on job boards, and
// one file that holds everything Companion keeps in this browser.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const DAY_MS = 86_400_000;
  const WEEKS_SHOWN = 8;
  const MAX_SNIPPETS = 30;
  const MAX_BACKUP_BYTES = 4_000_000;
  const DAYS_PER_WEEK = 5;
  const PAY_UNITS = ['hour', 'day', 'week', 'month', 'year'];
  const BOARD_MODES = ['dim', 'hide'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const STAGE_ORDER = ['saved', 'applied', 'interviewing', 'offer'];
  const DEFAULT_SNIPPETS = Object.freeze([
    {
      id: 'follow-up',
      name: 'Follow up after applying',
      text: 'Hi {recruiter},\n\nI applied for the {role} role at {company} and wanted to check where things stand. I am still very interested, and happy to send anything else you need.\n\nThank you,\n{name}',
    },
    {
      id: 'thank-you',
      name: 'Thank you after an interview',
      text: 'Hi {recruiter},\n\nThank you for your time today. I enjoyed learning more about the {role} role and the team at {company}, and I am even more interested now.\n\nPlease let me know if I can add anything.\n\nBest,\n{name}',
    },
    {
      id: 'referral',
      name: 'Ask for a referral',
      text: 'Hi {recruiter},\n\nI saw that {company} is hiring a {role}. My background is in {skills}, and it looks like a strong match. Would you be open to a short chat, or to referring me?\n\nThanks,\n{name}',
    },
    {
      id: 'pay',
      name: 'Asked about pay',
      text: 'Thank you for asking. Before I give a number, could you share the range budgeted for the {role} role? I am sure we can find something that works for both of us.',
    },
  ]);

  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const whole = (value, min, max, fallback) => {
    const number = Math.round(Number(value));
    return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
  };
  const startOfDay = (ms) => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  const startOfWeek = (ms) => {
    const day = new Date(startOfDay(ms));
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 6) % 7)).getTime();
  };
  const median = (numbers) => {
    const sorted = [...numbers].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    if (!sorted.length) return null;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };

  // ---------------------------------------------------------------- Stats

  /**
   * The search in numbers, from the stage changes recorded in this browser:
   * applications a week, how far jobs got, and how long replies took.
   */
  function searchStats(activity, now = Date.now()) {
    const jobs = new Map();
    const applied = [];
    for (const entry of Array.isArray(activity) ? activity : []) {
      const at = Date.parse(entry?.at);
      const key = clean(entry?.key, 300);
      if (!key || !Number.isFinite(at) || !STAGE_ORDER.includes(entry.status)) continue;
      const job = jobs.get(key) || {};
      job[entry.status] = Math.min(job[entry.status] || at, at);
      jobs.set(key, job);
      if (entry.status === 'applied') applied.push(at);
    }
    const thisWeek = startOfWeek(now);
    const weeks = Array.from({ length: WEEKS_SHOWN }, (_, index) => {
      const start = new Date(thisWeek);
      start.setDate(start.getDate() - (WEEKS_SHOWN - 1 - index) * 7);
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      return {
        start: start.getTime(),
        label: start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        count: applied.filter((at) => at >= start.getTime() && at < end.getTime()).length,
        current: index === WEEKS_SHOWN - 1,
      };
    });
    const reached = (stage) =>
      [...jobs.values()].filter((job) =>
        STAGE_ORDER.slice(STAGE_ORDER.indexOf(stage)).some((later) => job[later]),
      ).length;
    const funnel = STAGE_ORDER.map((stage) => ({ stage, count: reached(stage) }));
    const appliedJobs = [...jobs.values()].filter((job) => job.applied);
    const replied = appliedJobs.filter((job) => job.interviewing || job.offer);
    const waits = replied
      .map((job) => ((job.interviewing || job.offer) - job.applied) / DAY_MS)
      .filter((days) => days >= 0);
    const byDay = new Array(7).fill(0);
    for (const at of applied) byDay[new Date(at).getDay()] += 1;
    const top = Math.max(...byDay);
    const active = weeks.filter((week) => week.count > 0);
    return {
      weeks,
      most: Math.max(1, ...weeks.map((week) => week.count)),
      funnel,
      applied: appliedJobs.length,
      replyRate: appliedJobs.length >= 3 ? Math.round((replied.length / appliedJobs.length) * 100) : null,
      replyDays: waits.length ? Math.round(median(waits)) : null,
      bestDay: applied.length >= 3 && top > 0 ? WEEKDAYS[byDay.indexOf(top)] : '',
      perWeek: active.length
        ? Math.round((active.reduce((sum, week) => sum + week.count, 0) / active.length) * 10) / 10
        : 0,
      empty: jobs.size === 0,
    };
  }

  /** Applications sent at least `days` ago that have not moved since. Oldest first. */
  function quietApplications(items, { days = 21 } = {}, now = Date.now()) {
    return (Array.isArray(items) ? items : [])
      .map((item) => {
        const at = Date.parse(item?.at || item?.updatedAt || '');
        return {
          id: clean(item?.id ?? item?.applicationId, 80),
          title: clean(item?.title, 160) || 'Untitled role',
          company: clean(item?.company, 120),
          url: clean(item?.url || item?.canonicalUrl, 2048),
          status: clean(item?.status, 24),
          at,
          days: Number.isFinite(at) ? Math.floor((now - at) / DAY_MS) : -1,
        };
      })
      .filter((item) => item.status === 'applied' && item.days >= days)
      .sort((a, b) => a.at - b.at);
  }

  // ---------------------------------------------------------------- Sprint

  function normalizeSprint(raw) {
    if (!isRecord(raw)) return null;
    const startedAt = Number(raw.startedAt);
    const minutes = whole(raw.minutes, 5, 180, 25);
    if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
    return {
      startedAt,
      minutes,
      target: whole(raw.target, 1, 50, 3),
      endsAt: startedAt + minutes * 60_000,
    };
  }

  const startSprint = ({ minutes, target } = {}, now = Date.now()) =>
    normalizeSprint({ startedAt: now, minutes, target });

  /** Time left and applications sent since the sprint began. */
  function sprintProgress(raw, activity, now = Date.now()) {
    const sprint = normalizeSprint(raw);
    if (!sprint) return { on: false, running: false, sent: 0, target: 0, clock: '', label: '' };
    const sent = (Array.isArray(activity) ? activity : []).filter((entry) => {
      const at = Date.parse(entry?.at);
      return entry?.status === 'applied' && at >= sprint.startedAt && at <= sprint.endsAt;
    }).length;
    const left = Math.max(0, sprint.endsAt - now);
    const seconds = Math.ceil(left / 1000);
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const running = left > 0;
    return {
      on: true,
      running,
      sent,
      target: sprint.target,
      reached: sent >= sprint.target,
      clock,
      endsAt: sprint.endsAt,
      part: Math.min(1, (now - sprint.startedAt) / (sprint.endsAt - sprint.startedAt)),
      label: running
        ? `${clock} left · ${sent} of ${sprint.target} sent`
        : `Sprint over · ${sent} of ${sprint.target} sent`,
    };
  }

  // ---------------------------------------------------------------- Pay

  /** One amount in every period, for the hours a week the member works. */
  function payTable(amount, unit, { hoursPerWeek = 40, weeksPerYear = 52 } = {}) {
    const value = Number(amount);
    const hours = Math.min(80, Math.max(1, Number(hoursPerWeek) || 40));
    const weeks = Math.min(52, Math.max(1, Number(weeksPerYear) || 52));
    if (!Number.isFinite(value) || value <= 0 || !PAY_UNITS.includes(unit)) return null;
    const perYear = { hour: hours * weeks, day: DAYS_PER_WEEK * weeks, week: weeks, month: 12, year: 1 };
    const year = value * perYear[unit];
    return Object.fromEntries(PAY_UNITS.map((period) => [period, year / perYear[period]]));
  }

  function money(value, currency = '') {
    const number = Number(value);
    if (!Number.isFinite(number)) return '';
    const digits = number < 100 ? 2 : 0;
    const code = clean(currency, 3).toUpperCase();
    try {
      return new Intl.NumberFormat(undefined, {
        ...(/^[A-Z]{3}$/.test(code) ? { style: 'currency', currency: code } : {}),
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(number);
    } catch {
      return number.toFixed(digits);
    }
  }

  /** The posting's pay as a starting point: its lowest figure and period. */
  function payFromJob(job) {
    const salary = job?.insights?.salary;
    const unit = clean(salary?.unit, 12).toLowerCase() || 'year';
    const amount = [salary?.min, salary?.value, salary?.max]
      .map(Number)
      .find((number) => Number.isFinite(number) && number > 0);
    if (!amount || !PAY_UNITS.includes(unit)) return null;
    return {
      amount,
      max: Number(salary?.max) > amount ? Number(salary.max) : null,
      unit,
      currency: clean(salary?.currency, 3).toUpperCase(),
    };
  }

  // ---------------------------------------------------------------- Snippets

  /** Gives each item without an id one that no other item has; a repeated id keeps the first. */
  function withIds(list, prefix) {
    const taken = new Set(list.map((item) => item.id).filter(Boolean));
    const seen = new Set();
    return list.filter((item, index) => {
      if (!item.id) {
        let number = index + 1;
        while (taken.has(`${prefix}-${number}`)) number += 1;
        item.id = `${prefix}-${number}`;
        taken.add(item.id);
      }
      return !seen.has(item.id) && seen.add(item.id);
    });
  }

  function normalizeSnippets(raw) {
    const snippets = (Array.isArray(raw) ? raw : []).filter(isRecord).map((snippet) => ({
      id: clean(snippet.id, 40),
      name: clean(snippet.name, 60),
      text: String(snippet.text ?? '').slice(0, 2000).trim(),
    }));
    return withIds(snippets, 'snippet')
      .filter((snippet) => snippet.name && snippet.text)
      .slice(0, MAX_SNIPPETS);
  }

  /** The words a snippet can use, from the job on the page and the member's profile. */
  function snippetValues(job, profile, now = new Date()) {
    const name = clean(profile?.name || profile?.fullName, 80);
    // "Hiring Team" stands in when a posting names no one.
    const contact = clean(job?.contacts?.[0]?.name, 80);
    const person = /\b(?:team|hiring|recruit\w*|talent|careers?|hr|human resources|department)\b/i.test(contact)
      ? ''
      : contact;
    const skills = (Array.isArray(job?.insights?.skills) ? job.insights.skills : [])
      .slice(0, 3)
      .map((skill) => clean(skill, 40))
      .filter(Boolean);
    return {
      company: clean(job?.company, 80),
      role: clean(job?.title, 120),
      recruiter: person.split(' ')[0] || '',
      name,
      firstName: name.split(' ')[0] || '',
      skills: skills.join(', '),
      site: clean(job?.source, 80),
      today: now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
    };
  }

  /** {company} and the like filled in. A word with no value stays, and is named. */
  function fillSnippet(text, values) {
    const missing = new Set();
    const filled = String(text || '').replace(/\{([a-zA-Z]+)\}/g, (token, name) => {
      if (!Object.hasOwn(values || {}, name)) return token;
      if (values[name]) return values[name];
      missing.add(name);
      return token;
    });
    return { text: filled, missing: [...missing] };
  }

  // -------------------------------------------------------------- Time zones
  // Enough places to guess a posting's zone from its location; the member can change it.
  const ZONE_HINTS = [
    [
      /\b(?:san francisco|bay area|los angeles|seattle|portland|san diego|san jose|california|washington state|pacific time|\bpst\b|\bpdt\b)\b/i,
      'America/Los_Angeles',
    ],
    [
      /\b(?:denver|salt lake|boulder|phoenix|colorado|utah|arizona|mountain time|\bmst\b)\b/i,
      'America/Denver',
    ],
    [
      /\b(?:chicago|austin|dallas|houston|minneapolis|nashville|texas|illinois|central time|\bcst\b)\b/i,
      'America/Chicago',
    ],
    [
      /\b(?:new york|boston|atlanta|miami|washington,? d\.?c\.?|philadelphia|pittsburgh|eastern time|\best\b|\bedt\b|\bnyc\b)\b/i,
      'America/New_York',
    ],
    [/\b(?:toronto|ottawa|montreal|ontario|quebec)\b/i, 'America/Toronto'],
    [/\b(?:vancouver|british columbia)\b/i, 'America/Vancouver'],
    [/\b(?:mexico city|guadalajara|mexico)\b/i, 'America/Mexico_City'],
    [/\b(?:são paulo|sao paulo|rio de janeiro|brazil|brasil)\b/i, 'America/Sao_Paulo'],
    [/\b(?:buenos aires|argentina)\b/i, 'America/Argentina/Buenos_Aires'],
    [
      /\b(?:london|manchester|edinburgh|united kingdom|\buk\b|england|scotland)\b/i,
      'Europe/London',
    ],
    [/\b(?:dublin|ireland)\b/i, 'Europe/Dublin'],
    [/\b(?:lisbon|portugal)\b/i, 'Europe/Lisbon'],
    [/\b(?:berlin|munich|hamburg|frankfurt|germany|deutschland)\b/i, 'Europe/Berlin'],
    [/\b(?:paris|lyon|france)\b/i, 'Europe/Paris'],
    [/\b(?:madrid|barcelona|spain)\b/i, 'Europe/Madrid'],
    [/\b(?:amsterdam|rotterdam|netherlands)\b/i, 'Europe/Amsterdam'],
    [/\b(?:rome|milan|italy)\b/i, 'Europe/Rome'],
    [/\b(?:stockholm|sweden)\b/i, 'Europe/Stockholm'],
    [/\b(?:warsaw|krakow|poland)\b/i, 'Europe/Warsaw'],
    [/\b(?:zurich|geneva|switzerland)\b/i, 'Europe/Zurich'],
    [/\b(?:istanbul|turkey|türkiye)\b/i, 'Europe/Istanbul'],
    [/\b(?:cairo|egypt)\b/i, 'Africa/Cairo'],
    [/\b(?:lagos|nigeria)\b/i, 'Africa/Lagos'],
    [/\b(?:nairobi|kenya)\b/i, 'Africa/Nairobi'],
    [/\b(?:johannesburg|cape town|south africa)\b/i, 'Africa/Johannesburg'],
    [/\b(?:dubai|abu dhabi|uae|united arab emirates)\b/i, 'Asia/Dubai'],
    [/\b(?:riyadh|jeddah|saudi arabia)\b/i, 'Asia/Riyadh'],
    [/\b(?:tel aviv|israel)\b/i, 'Asia/Jerusalem'],
    [/\b(?:karachi|lahore|pakistan)\b/i, 'Asia/Karachi'],
    [/\b(?:bangalore|bengaluru|mumbai|delhi|hyderabad|pune|chennai|india)\b/i, 'Asia/Kolkata'],
    [/\b(?:singapore)\b/i, 'Asia/Singapore'],
    [/\b(?:hong kong)\b/i, 'Asia/Hong_Kong'],
    [/\b(?:shanghai|beijing|shenzhen|china)\b/i, 'Asia/Shanghai'],
    [/\b(?:tokyo|osaka|japan)\b/i, 'Asia/Tokyo'],
    [/\b(?:seoul|korea)\b/i, 'Asia/Seoul'],
    [/\b(?:manila|philippines)\b/i, 'Asia/Manila'],
    [/\b(?:jakarta|indonesia)\b/i, 'Asia/Jakarta'],
    [/\b(?:sydney|melbourne|brisbane|australia)\b/i, 'Australia/Sydney'],
    [/\b(?:auckland|wellington|new zealand)\b/i, 'Pacific/Auckland'],
  ];

  // US state codes count only as written after a comma: "Austin, TX", not the word "or".
  const STATE_ZONES = {
    'America/Los_Angeles': ['CA', 'WA', 'OR', 'NV'],
    'America/Denver': ['CO', 'UT', 'AZ', 'NM', 'ID', 'MT', 'WY'],
    'America/Chicago': [
      'TX',
      'IL',
      'MN',
      'WI',
      'MO',
      'TN',
      'LA',
      'OK',
      'KS',
      'IA',
      'AL',
      'AR',
      'NE',
    ],
    'America/New_York': [
      'NY',
      'MA',
      'FL',
      'GA',
      'NC',
      'SC',
      'VA',
      'PA',
      'NJ',
      'OH',
      'MI',
      'CT',
      'MD',
      'DC',
      'ME',
      'NH',
      'VT',
      'RI',
      'DE',
      'IN',
      'KY',
    ],
  };

  const ZONE_NAMES = Object.freeze([...new Set(ZONE_HINTS.map(([, zone]) => zone))].sort());

  function guessZone(location) {
    const text = clean(location, 200);
    const named = ZONE_HINTS.find(([pattern]) => pattern.test(text))?.[1];
    if (named) return named;
    const state = /,\s*([A-Z]{2})\b/.exec(text)?.[1];
    return Object.keys(STATE_ZONES).find((zone) => STATE_ZONES[zone].includes(state)) || '';
  }

  /** Minutes ahead of UTC in a zone at a moment, or null for a zone this browser lacks. */
  function zoneOffset(zone, at = Date.now()) {
    try {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
          timeZone: zone,
          hourCycle: 'h23',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
        })
          .formatToParts(new Date(at))
          .map(({ type, value }) => [type, Number(value)]),
      );
      const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
      return Math.round((local - Math.floor(at / 60_000) * 60_000) / 60_000);
    } catch {
      return null;
    }
  }

  function hourText(hour) {
    const wrapped = ((hour % 24) + 24) % 24;
    const whole = Math.floor(wrapped);
    const minutes = Math.round((wrapped - whole) * 60);
    return `${String(whole).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  /** Their working day in the member's clock, and the hours both are at work. */
  function zoneOverlap(
    { mine, theirs, theirStart = 9, theirEnd = 17, myStart = 9, myEnd = 17 },
    at = Date.now(),
  ) {
    const mineOffset = zoneOffset(mine, at);
    const theirOffset = zoneOffset(theirs, at);
    if (mineOffset === null || theirOffset === null) return null;
    const shift = (mineOffset - theirOffset) / 60;
    const start = theirStart + shift;
    const end = theirEnd + shift;
    // Their day may fall on my yesterday or tomorrow, so it is tried on all three.
    const shared = [-24, 0, 24]
      .map((move) => Math.min(end + move, myEnd) - Math.max(start + move, myStart))
      .reduce((most, hours) => Math.max(most, hours), 0);
    const ahead = -shift;
    return {
      shift,
      start: ((start % 24) + 24) % 24,
      end: ((end % 24) + 24) % 24,
      shared: Math.round(shared * 10) / 10,
      theirDay: `${hourText(start)} to ${hourText(end)}`,
      difference:
        ahead === 0
          ? 'Same time as you'
          : `${Math.abs(ahead)} hour${Math.abs(ahead) === 1 ? '' : 's'} ${ahead > 0 ? 'ahead of' : 'behind'} you`,
    };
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
    const url = globalThis.__linearJobKitParts.jobUrl(raw);
    const at = Number(raw?.at);
    if (!url || !Number.isFinite(at) || at <= 0) return null;
    const id = typeof raw.id === 'string' && /^[a-z0-9-]{1,42}$/.test(raw.id) ? raw.id : 'nudge-' + crypto.randomUUID();
    return {
      id, url, at,
      title: clean(raw.title, 160) || 'Job',
      company: clean(raw.company, 120),
      fired: raw.fired === true,
    };
  }

  /** Soonest first. One that rang more than two weeks ago is dropped. */
  function normalizeNudges(raw, now = Date.now()) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .map(normalizeNudge)
      .filter((nudge) => {
        if (!nudge || seen.has(nudge.url)) return false;
        seen.add(nudge.url);
        return !(nudge.fired && now - nudge.at > 14 * DAY_MS);
      })
      .sort((a, b) => a.at - b.at)
      .slice(0, 50);
  }

  /** One reminder for each page: setting it again moves it. */
  function setNudge(raw, nudge, now = Date.now()) {
    const next = normalizeNudge(nudge);
    if (!next) return normalizeNudges(raw, now);
    return normalizeNudges([next, ...(Array.isArray(raw) ? raw : []).filter((item) => item?.url !== next.url)], now);
  }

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
  const normalizeScratch = (raw) => typeof raw === 'string' ? raw.slice(0, 6000) : '';

  // ---------------------------------------------------------------- Preferences

  function normalizeToolPrefs(raw) {
    const value = isRecord(raw) ? raw : {};
    const board = isRecord(value.board) ? value.board : {};
    const parts = globalThis.__linearJobKitParts || {};
    return {
      history: value.history !== false,
      discreet: value.discreet === true,
      zone: clean(value.zone, 60),
      dayStart: whole(value.dayStart, 0, 23, 9),
      dayEnd: whole(value.dayEnd, 1, 24, 17),
      words: parts.normalizeWords ? parts.normalizeWords(value.words) : [],
      steps: parts.normalizeSteps ? parts.normalizeSteps(value.steps) : [],
      school: clean(value.school, 80),
      quietDays: whole(value.quietDays, 7, 120, 21),
      hoursPerWeek: whole(Number(value.hoursPerWeek) * 2, 2, 160, 80) / 2,
      board: {
        on: board.on === true,
        mode: BOARD_MODES.includes(board.mode) ? board.mode : 'dim',
        applied: board.applied !== false,
        opened: board.opened === true,
        skipped: board.skipped !== false,
        words: board.words !== false,
      },
    };
  }

  /**
   * Whether a job in a board's list should be dimmed or hidden, and why. The
   * first reason that applies wins, strongest first.
   */
  function boardVerdict(card, { prefs, status = '', opened = false, skipped = false } = {}) {
    const board = prefs?.board;
    if (!board?.on) return null;
    const parts = globalThis.__linearJobKitParts || {};
    const found = board.words && parts.wordsFound ? parts.wordsFound(prefs.words, card?.title) : [];
    const why =
      board.applied && status && !['saved', 'tentative', 'untracked'].includes(status)
        ? 'Applied'
        : board.skipped && skipped
          ? 'A company you skip'
          : found.length
            ? `Has “${found[0]}”`
            : board.opened && opened
              ? 'Opened before'
              : '';
    return why ? { mode: board.mode, why } : null;
  }

  // ---------------------------------------------------------------- Backup

  /** One file with what Companion keeps here. Never the connection or its token. */
  function makeBackup(stored, { keys, version = '', now = new Date() } = {}) {
    const data = {};
    for (const key of Array.isArray(keys) ? keys : []) {
      if (stored?.[key] !== undefined && stored[key] !== null) data[key] = stored[key];
    }
    return JSON.stringify({ app: 'job-companion', format: 1, version, savedAt: now.toISOString(), data });
  }

  /** Reads a backup file, keeping only the keys Companion knows. */
  function readBackup(text, { keys } = {}) {
    const raw = String(text || '');
    if (!raw.trim()) return { ok: false, error: 'That file is empty.' };
    if (raw.length > MAX_BACKUP_BYTES) return { ok: false, error: 'That file is too large to be a Companion backup.' };
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'That file is not a Companion backup.' };
    }
    if (!isRecord(parsed) || parsed.app !== 'job-companion' || !isRecord(parsed.data)) {
      return { ok: false, error: 'That file is not a Companion backup.' };
    }
    if (parsed.format !== 1) {
      return { ok: false, error: 'This backup was made by a newer Companion. Update the extension first.' };
    }
    const known = new Set(Array.isArray(keys) ? keys : []);
    const data = Object.fromEntries(
      Object.entries(parsed.data).filter(
        ([key, value]) =>
          known.has(key) && value !== null && (typeof value === 'object' || Number.isFinite(value) || (key === 'linearJobScratchV1' && typeof value === 'string')),
      ),
    );
    return {
      ok: true,
      data,
      savedAt: Number.isFinite(Date.parse(parsed.savedAt)) ? parsed.savedAt : '',
      version: clean(parsed.version, 20),
      parts: Object.keys(data).length,
    };
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    DEFAULT_SNIPPETS,
    NUDGE_PRESETS,
    ZONE_NAMES,
    guessZone,
    nextNudgeAt,
    normalizeNudges,
    normalizeScratch,
    nudgeLabel,
    nudgeTime,
    setNudge,
    zoneOffset,
    zoneOverlap,
    PAY_UNITS,
    boardVerdict,
    fillSnippet,
    makeBackup,
    money,
    normalizeSnippets,
    normalizeSprint,
    normalizeToolPrefs,
    payFromJob,
    payTable,
    quietApplications,
    readBackup,
    searchStats,
    snippetValues,
    sprintProgress,
    startSprint,
  };
})();
