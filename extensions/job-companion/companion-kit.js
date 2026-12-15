// Pure helpers shared by the popup / side panel (classic <script>), the service
// worker (side-effect import, bundled by scripts/build.mjs), and the tests.
// No DOM, no chrome.* calls, no module syntax: the file must run unchanged as a
// classic script, so it publishes one frozen namespace on globalThis.
(() => {
  const DAY_MS = 86_400_000;
  const DEFAULT_WEEKLY_GOAL = 10;

  // The Jobs app's section hues (../linear-job-oss/web/apps/jobs/styles/jobs-design.css).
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
    version: '0.8.0',
    items: Object.freeze([
      'Clip hiring posts from your LinkedIn feed: role, company, author and apply link',
      'See whether a job is already in the LinearBits Jobs database before you save',
      'Saves link to the matching catalog job and carry visa, on-site and posting-health signals',
      'A calmer, brighter workspace background',
    ]),
  });

  function agoLabel(iso, now = Date.now()) {
    const at = Date.parse(String(iso || ''));
    if (!Number.isFinite(at)) return '';
    const days = Math.floor((now - at) / DAY_MS);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days}d ago`;
    if (days < 60) return `${Math.round(days / 7)}w ago`;
    return `${Math.round(days / 30)}mo ago`;
  }

  const MATCHED_BY = Object.freeze({
    applyUrl: 'same employer apply link',
    url: 'same posting link',
    atsId: 'same ATS posting id',
    fingerprint: 'same company, title and location',
    title: 'same company and a similar title',
  });

  // One verdict line for the catalog card from a /catalog/match response.
  function catalogSummary(result) {
    const match = result && typeof result === 'object' ? result : {};
    const company = match.company && typeof match.company === 'object' ? match.company : null;
    const openRoles = Number(company?.openRoles);
    const companyLine =
      company && Number.isFinite(openRoles) && openRoles > 0
        ? `${clean(company.name, 80)} has ${openRoles} open role${openRoles === 1 ? '' : 's'} with us`
        : '';
    if (match.disconnected) {
      return { state: 'offline', title: 'Pair to check our jobs database', hint: '' };
    }
    if (match.offline || match.unavailable) return { state: 'hidden', title: '', hint: '' };
    const confidence = clean(match.confidence, 16);
    if (match.matched && match.job && (confidence === 'exact' || confidence === 'strong')) {
      const posted = agoLabel(match.job.postedAt);
      const via = MATCHED_BY[match.matchedBy] || 'matching details';
      const status = clean(match.job.status, 24).toLowerCase();
      const closed = Boolean(status) && status !== 'active';
      return {
        state: 'matched',
        closed,
        title: closed
          ? 'In our database, no longer open'
          : confidence === 'exact'
            ? 'Already in our jobs database'
            : 'Found in our jobs database',
        hint: [
          `Matched by ${via}`,
          posted ? `posted ${posted}` : '',
          closed ? 'the employer closed it' : '',
        ]
          .filter(Boolean)
          .join(' · '),
        companyLine,
      };
    }
    const candidates = Array.isArray(match.candidates) ? match.candidates : [];
    if ((match.matched && match.job) || candidates.length) {
      const count = candidates.length || 1;
      return {
        state: 'possible',
        title: `${count} possible match${count === 1 ? '' : 'es'} in our database`,
        hint: 'Same company, similar title. Pick one to link it, or save as new.',
        companyLine,
      };
    }
    return {
      state: 'new',
      title: 'New to our jobs database',
      hint: companyLine || 'Saving adds it to your pipeline and our catalog.',
      companyLine,
    };
  }

  // The structured fields a save carries into the pipeline, for the
  // "N fields ready" line. Labels only; values stay on the page.
  function capturedFields(job) {
    if (!job || typeof job !== 'object') return [];
    const insights = job.insights && typeof job.insights === 'object' ? job.insights : {};
    const policy =
      insights.policySignals && typeof insights.policySignals === 'object'
        ? insights.policySignals
        : {};
    const fields = [];
    const add = (label, present) => {
      if (present) fields.push(label);
    };
    add('title', clean(job.title));
    add('company', clean(job.company));
    add('location', clean(job.location));
    add('description', clean(job.description, 400).length >= 80);
    add(
      'salary',
      insights.salary && (insights.salary.display || typeof insights.salary === 'string'),
    );
    add('work mode', clean(insights.workplaceType));
    add(
      'employment type',
      Array.isArray(insights.employmentTypes) && insights.employmentTypes.length,
    );
    add('contract type', clean(insights.contractType || job.contractType));
    add('seniority', clean(insights.seniority));
    add(
      Array.isArray(insights.skills) && insights.skills.length
        ? `${insights.skills.length} skills`
        : 'skills',
      Array.isArray(insights.skills) && insights.skills.length,
    );
    add('visa', policy.sponsorship && policy.sponsorship !== 'unspecified');
    add(
      'on-site days',
      typeof policy.onsiteDays === 'number' && Number.isFinite(policy.onsiteDays),
    );
    add('posting health', insights.postingHealth && typeof insights.postingHealth === 'object');
    add('applicants', insights.applicants != null && insights.applicants !== '');
    add('apply link', clean(job.applyUrl));
    add('post author', job.post && clean(job.post.author));
    add(
      Array.isArray(job.contacts) && job.contacts.length > 1
        ? `${job.contacts.length} contacts`
        : 'contact',
      Array.isArray(job.contacts) && job.contacts.length,
    );
    return fields;
  }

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

  // Role family drives outreach wording so a designer is never called an engineer.
  // Order matters: the first match wins, so "Software Engineer, Growth" is an
  // engineer and "Data Engineer" a data professional.
  const ROLE_FAMILIES = [
    {
      re: /\b(data scien|machine learning|ml |ai engineer|analyst|analytics|data engineer)/i,
      noun: 'data professional',
      craft: 'turning data into decisions',
    },
    {
      re: /\b(design|ux|ui\b|product designer|researcher)/i,
      noun: 'designer',
      craft: 'clear, well-crafted product experiences',
    },
    {
      re: /\b(product manager|product owner|\bpm\b|program manager)/i,
      noun: 'product manager',
      craft: 'shipping products customers love',
    },
    {
      re: /\b(engineer|developer|sre|devops|architect|programmer|swe\b|software)/i,
      noun: 'software engineer',
      craft: 'reliable, well-tested software',
    },
    {
      re: /\b(sales|account executive|business development|\bsdr\b|\bbdr\b|account manager)/i,
      noun: 'sales professional',
      craft: 'building pipeline and closing deals',
    },
    {
      re: /\b(marketing|growth|content|brand|seo|communications)/i,
      noun: 'marketer',
      craft: 'growing audiences and demand',
    },
    {
      re: /\b(recruit|talent|people|hr\b|human resources)/i,
      noun: 'people professional',
      craft: 'hiring and growing great teams',
    },
    {
      re: /\b(support|customer success|success manager|operations|ops\b)/i,
      noun: 'operations professional',
      craft: 'keeping customers and teams running smoothly',
    },
  ];

  // "an iOS Engineer", "an operations professional", but "a UX Designer".
  function withArticle(phrase) {
    const text = String(phrase || '').trim();
    const an = /^[aeio]/i.test(text) || (/^u/i.test(text) && !/^u(ni|s|x|i\b|k\b)/i.test(text));
    return `${an ? 'an' : 'a'} ${text}`;
  }

  function roleFamily(title) {
    const text = clean(title, 160);
    const match = ROLE_FAMILIES.find((family) => family.re.test(text));
    return match
      ? { noun: match.noun, craft: match.craft }
      : { noun: 'professional', craft: 'doing high-quality work' };
  }

  // Drafts claim experience only in skills the user's profile actually lists;
  // without a profile, the posting's skills are framed as interest, not expertise.
  function generatePitches(job, { profileSkills = null } = {}) {
    const title = clean(job?.title, 100) || 'the role';
    const company = clean(job?.company, 100) || 'your team';
    const jobSkills = Array.isArray(job?.insights?.skills) ? job.insights.skills.map(String) : [];
    const family = roleFamily(job?.title);
    const known = Array.isArray(profileSkills)
      ? new Set(profileSkills.map((skill) => String(skill).toLowerCase()))
      : null;
    const matched = known ? jobSkills.filter((skill) => known.has(skill.toLowerCase())) : [];
    const list = (items) => items.slice(0, 3).join(', ');
    const strength = matched.length
      ? `hands-on experience in ${list(matched)}`
      : `a track record of ${family.craft}`;
    const focus =
      !known && jobSkills.length
        ? ` The focus on ${list(jobSkills)} is exactly where I want to contribute.`
        : '';
    const hasPay = Boolean(job?.insights?.salary || job?.salary);
    return {
      inMail: `Hi, I saw that ${company} is hiring ${clean(job?.title, 100) ? withArticle(title) : 'for an open role'}. I'm ${withArticle(family.noun)} with ${strength}, and I'd love to learn more about the team and what success looks like in the first few months. Would you be open to a short chat?`,
      elevator: `I'm ${withArticle(family.noun)} with ${strength}. The ${title} opening at ${company} lines up with the work I enjoy most, and I'd be glad to share a couple of recent results that are relevant to it.${focus}`,
      salary: hasPay
        ? `Thanks for sharing the range for ${title} at ${company}. Based on the scope of the role and my experience, it looks aligned with what I'm targeting, and I'm happy to go into the details as we move forward.`
        : `For the ${title} role at ${company}, I'm flexible on compensation and happy to discuss a range that reflects the scope of the role once we've talked more about it.`,
      referral: `Hi! I noticed ${company} has an opening for ${title}, and it's a strong match for my background as ${withArticle(family.noun)}. Would you be comfortable referring me, or pointing me to the right person on the team? I'm happy to send my résumé and a short blurb to make it easy.`,
      thanks: `Thank you for taking the time to talk with me about the ${title} role. I enjoyed learning more about ${company} and the team's priorities, and our conversation made me even more excited about the opportunity. Please let me know if there is anything else I can share.`,
    };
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

  // Evidence score, not a calibrated probability of fraud. Missing data earns no credit.
  function ratePosting(job, catalog, now = Date.now()) {
    const factors = [];
    const add = (code, tone, points, title, detail, source) =>
      factors.push({ code, tone, points, title, detail, source });
    const host = (value) => {
      try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol)
          ? url.hostname.toLowerCase().replace(/^www\./, '')
          : '';
      } catch {
        return '';
      }
    };
    const daysAgo = (value) => {
      const age = (now - Date.parse(value || '')) / DAY_MS;
      return Number.isFinite(age) && age >= 0 ? Math.floor(age) : null;
    };
    const available =
      catalog &&
      !catalog.offline &&
      !catalog.unavailable &&
      !catalog.disconnected &&
      !catalog.checking;
    const matched = available && catalog.matched && catalog.job;
    const confidence = matched ? catalog.confidence : 'none';
    const strong = confidence === 'exact' || confidence === 'strong';
    const source = String(matched?.source || '').toLowerCase();
    const independent = strong && matched.origin === 'public_catalog' && !!source;
    if (strong) {
      add(
        'catalog',
        independent ? 'positive' : 'neutral',
        independent ? (confidence === 'exact' ? 25 : 15) : 0,
        confidence === 'exact'
          ? 'Matching posting in LinearBits'
          : 'Matching company, title and location',
        `${independent ? `Catalog employer source: ${source}` : 'Saved or unknown source; not independent confirmation'}. ${confidence === 'strong' ? 'Details match; posting identity is not exact.' : 'Posting identity matches.'}`,
        'LinearBits catalog',
      );
    } else {
      add(
        'catalog',
        'unknown',
        0,
        catalog?.checking
          ? 'Checking LinearBits…'
          : catalog?.disconnected
            ? 'Pair to check LinearBits'
            : !available
              ? 'Database check unavailable'
              : confidence === 'possible'
                ? 'Similar role, not a confirmed match'
                : 'No matching posting found',
        'Missing or similar records do not mean this posting is fake.',
        'LinearBits catalog',
      );
    }
    const company = available && catalog.company;
    const roles = Number(company?.openRoles);
    add(
      'company',
      company ? 'neutral' : 'unknown',
      0,
      company ? `${clean(company.name, 80)} is in our catalog` : 'Employer history not confirmed',
      company
        ? `${Number.isFinite(roles) ? Math.max(0, roles) : 0} open roles in LinearBits. A known company can still be impersonated.`
        : 'Company size, popularity and missing history are not fraud signals.',
      'LinearBits company data',
    );
    const employerName = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\b(?:inc|incorporated|corp|corporation|llc|ltd|limited)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const pageEmployer = employerName(job?.company);
    const recordEmployer = employerName(matched?.company);
    if (independent && pageEmployer && recordEmployer && pageEmployer !== recordEmployer) {
      add(
        'employer_mismatch',
        'warning',
        -15,
        'Employer names differ',
        `Page: ${clean(job.company, 80)}. Catalog: ${clean(matched.company, 80)}. Confirm the relationship; agencies and subsidiaries can use different names.`,
        'Page + LinearBits catalog',
      );
    }
    const lastSeen = independent ? daysAgo(matched.lastSeenAt) : null;
    if (independent && matched.status === 'gone') {
      add(
        'freshness',
        'warning',
        -25,
        'Catalog posting is closed',
        'This may be an outdated or copied ad; confirm current headcount.',
        'LinearBits catalog',
      );
    } else if (independent && matched.status === 'active' && lastSeen !== null && lastSeen <= 7) {
      add(
        'freshness',
        'positive',
        10,
        'Recently seen in our sources',
        `Last seen ${lastSeen} days ago. This is a source observation, not a hiring guarantee.`,
        'LinearBits catalog',
      );
    } else if (lastSeen !== null && lastSeen > 30) {
      add(
        'freshness',
        'warning',
        -10,
        'Catalog evidence is old',
        `Last seen ${lastSeen} days ago; verify the listing is still open.`,
        'LinearBits catalog',
      );
    } else {
      add(
        'freshness',
        'unknown',
        0,
        'Current hiring status not confirmed',
        'A recent post date or repost alone does not confirm an open position.',
        'LinearBits catalog',
      );
    }
    const pageHost = host(job?.applyUrl);
    const catalogHost = independent ? host(matched.applyUrl) : '';
    const boardHost = (value) =>
      /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|lnkd\.in|bit\.ly|t\.co)$/.test(
        value,
      );
    if (pageHost && catalogHost && !boardHost(pageHost) && !boardHost(catalogHost)) {
      const same = pageHost === catalogHost;
      add(
        'route',
        same ? 'positive' : 'warning',
        same ? 5 : -10,
        same ? 'Application domain matches our record' : 'Different application domain',
        same
          ? `${pageHost}; matching a domain is not proof of legitimacy.`
          : `Page: ${pageHost}. Catalog: ${catalogHost}. Recruiter redirects can be legitimate; verify before sharing data.`,
        'Page + LinearBits catalog',
      );
    } else {
      add(
        'route',
        'unknown',
        0,
        'Application destination not independently checked',
        'Open the employer’s careers site yourself and compare the role and requisition ID.',
        'Page + LinearBits catalog',
      );
    }
    const description = String(job?.description || '').slice(0, 30000);
    const sentences = description
      .split(/(?:[.!?](?:\s|$)|\n)+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const requests = sentences.filter(
      (s) =>
        !/\b(?:never|do not|does not|will not|won['’]t|don['’]t|no fees|not required|beware|scam|fraud|avoid)\b/i.test(
          s,
        ),
    );
    const signals = [
      [
        'payment',
        /(?:\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\s+|^)(?:pay|send|transfer|deposit|purchase|buy)\b.{0,70}\b(?:upfront|up.front|fee|deposit|gift cards?|cryptocurrency|bitcoin|equipment|training)\b|\b(?:application|processing|training|equipment) fee (?:is )?required\b/i,
        40,
        'Possible request for payment',
        'Verify independently; do not pay to obtain a job.',
      ],
      [
        'check',
        /\b(?:check|cheque)\b.{0,100}\b(?:send|wire|transfer|return|purchase|buy)\b|\b(?:deposit|cash)\b.{0,40}\b(?:check|cheque)\b/i,
        40,
        'Possible check-payment scheme',
        'Do not deposit an employer check and send money back or buy equipment.',
      ],
      [
        'identity',
        /(?:\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\s+|^)(?:send|provide|submit|share|upload)\b.{0,60}\b(?:social security|ssn|bank account|banking details|passport|driver['’]?s license)\b/i,
        25,
        'Sensitive information requested in the posting',
        'Verify the employer and hiring stage before sharing identity or banking information.',
      ],
      [
        'chat',
        /\b(?:interview|hiring|recruitment)\b.{0,50}\b(?:telegram|whatsapp|signal app|text.only|chat.only)\b|\b(?:telegram|whatsapp)\b.{0,50}\binterview\b/i,
        15,
        'Messaging-only hiring signal',
        'Confirm a company-domain contact and a real interview process.',
      ],
    ];
    let severe = false;
    for (const [code, pattern, penalty, title, advice] of signals) {
      const evidence = requests.find((sentence) => pattern.test(sentence));
      if (!evidence) continue;
      if (penalty >= 25) severe = true;
      add(
        code,
        'warning',
        -penalty,
        title,
        `“${clean(evidence, 180)}” — ${advice}`,
        'Posting text · FTC/FBI guidance',
      );
    }
    const health = job?.insights?.postingHealth;
    const age = Number.isFinite(health?.ageDays)
      ? health.ageDays
      : daysAgo(job?.insights?.datePosted);
    if (age !== null && age >= 60)
      add(
        'age',
        'neutral',
        0,
        'Long-running posting',
        `Posted about ${age} days ago. Long searches and ongoing hiring can be legitimate.`,
        'Posting text',
      );
    if (health?.reposted)
      add(
        'repost',
        'neutral',
        0,
        'Reposted listing',
        'Ask whether this is new headcount or an ongoing search; reposting is not proof of fraud.',
        'Posting text',
      );
    if (
      /\b(?:talent pool|evergreen|future opportunities|general interest application)\b/i.test(
        description,
      )
    )
      add(
        'pool',
        'neutral',
        0,
        'Talent-pool or future-opening language',
        'This may collect candidates without a current vacancy.',
        'Posting text',
      );
    const enoughText = description.trim().split(/\s+/).length >= 40;
    add(
      'content',
      enoughText ? 'neutral' : 'unknown',
      0,
      enoughText ? 'Posting text screened' : 'Limited posting text',
      enoughText
        ? 'Only explicit wording is screened; no detected warning does not prove safety.'
        : 'Expand the LinkedIn job description and rescan for a fuller check.',
      'Page text',
    );
    const warnings = factors.filter((f) => f.tone === 'warning');
    const hasEvidence = independent || warnings.length > 0 || enoughText;
    let score = hasEvidence
      ? Math.max(0, Math.min(90, 50 + factors.reduce((sum, f) => sum + f.points, 0)))
      : null;
    if (severe) score = Math.min(score, 25);
    const level =
      severe || (score !== null && score < 35)
        ? 'high'
        : warnings.length
          ? 'caution'
          : independent && score >= 75
            ? 'supported'
            : 'unverified';
    const label = {
      high: 'High concern',
      caution: 'Check carefully',
      supported: 'Supported by records',
      unverified: 'Unverified',
    }[level];
    const checked = [
      strong && independent,
      !!company,
      lastSeen !== null,
      !!pageHost && !!catalogHost && !boardHost(pageHost) && !boardHost(catalogHost),
      enoughText,
    ].filter(Boolean).length;
    return {
      score,
      level,
      label,
      factors,
      checked,
      total: 5,
      summary: warnings.length
        ? `${warnings.length} warning signal${warnings.length === 1 ? '' : 's'} to review before applying.`
        : level === 'supported'
          ? 'Our records support this posting; verify the recruiter independently.'
          : 'Not enough independent evidence to vouch for this posting.',
      checkedAt: new Date(now).toISOString(),
    };
  }

  function deriveContractType(text) {
    const raw = String(text || '').toLowerCase();
    if (!raw.trim()) return '';
    if (/\b(?:c2c|corp[\s-]*to[\s-]*corp|corp\s*2\s*corp)\b/.test(raw)) return 'c2c';
    if (/\b(?:contract[\s-]*to[\s-]*hire|temp[\s-]*to[\s-]*hire|c2h|right[\s-]*to[\s-]*hire)\b/.test(raw))
      return 'contract_to_hire';
    if (/\b(?:1099|independent\s+contractor)\b/.test(raw)) return '1099';
    if (/\b(?:w[\s-]?2\s*(?:contract|only|contractor|hourly|role|position)|contract\s*\(\s*w[\s-]?2\s*\))\b/.test(raw))
      return 'w2';
    if (/\b(?:fractional)\b/.test(raw)) return 'fractional';
    if (/\b(?:freelance|freelancer)\b/.test(raw)) return 'freelance';
    return '';
  }

  function normalizeEmploymentType(raw, text = '') {
    const combined = `${String(raw || '')} ${String(text || '')}`.toLowerCase();
    if (/\b(?:intern|internship|co[\s-]?op)\b/.test(combined)) return 'internship';
    if (/\b(?:part[\s-]*time|20\s*(?:hrs?|hours?)\s*(?:\/|\s*per\s*)?(?:wk|week)|25\s*(?:hrs?|hours?))\b/.test(combined))
      return 'part_time';
    if (/\b(?:contract|contractor|c2c|1099|w[\s-]?2\s*contract|freelance|fractional|temp[\s-]*to[\s-]*hire|contract[\s-]*to[\s-]*hire)\b/.test(combined))
      return 'contract';
    if (/\b(?:temporary|seasonal|fixed[\s-]*term)\b/.test(combined)) return 'temporary';
    if (/\b(?:full[\s-]*time|permanent|fte)\b/.test(combined)) return 'full_time';
    return '';
  }

  function buildPeopleSearchLinks(company, title = '', employmentType = '') {
    const co = clean(company, 80);
    if (!co) return [];
    const family = roleFamily(title);
    const shortTitle = clean(title, 60)
      .replace(/\b(?:senior|sr\.?|junior|jr\.?|staff|principal|lead|ii|iii|iv|remote|hybrid)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const isFastGig = ['contract', 'part_time', 'temporary'].includes(
      String(employmentType || '').toLowerCase(),
    );
    const links = [
      {
        id: 'hiring_manager',
        label: 'Hiring managers',
        description: `Engineering / team leads at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} ${shortTitle || family.noun} manager OR director OR head`)}`,
      },
      {
        id: 'recruiter',
        label: 'Recruiters',
        description: `Talent partners hiring at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} recruiter OR "talent acquisition"`)}`,
      },
      {
        id: 'hiring_posts',
        label: 'Hiring posts',
        description: `Recent LinkedIn hiring posts for ${co}`,
        url: `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(`"${co}" hiring ${shortTitle || ''}`.trim())}&sortBy=%22date_posted%22`,
      },
    ];
    if (isFastGig) {
      links.push({
        id: 'staffing',
        label: 'Staffing / vendor leads',
        description: `Agency recruiters placing ${shortTitle || 'contractors'}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"staffing" OR "technical recruiter" "${shortTitle || family.noun}" contract`)}`,
      });
    } else {
      links.push({
        id: 'peers',
        label: 'Team peers',
        description: `Potential referrals on the team at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} ${shortTitle || family.noun}`)}`,
      });
    }
    return links;
  }

  function buildFastTrackScripts({
    title = '',
    company = '',
    employmentType = '',
    contractType = '',
    skills = [],
    senderName = '',
  } = {}) {
    const role = clean(title, 100) || 'this role';
    const co = clean(company, 80) || 'your team';
    const family = roleFamily(role);
    const topSkills = (Array.isArray(skills) ? skills : []).map((s) => clean(s, 36)).filter(Boolean).slice(0, 3);
    const skillPhrase = topSkills.length
      ? `with hands-on experience in ${topSkills.join(', ')}`
      : `focused on ${family.craft}`;
    const emp = String(employmentType || '').toLowerCase();
    const ct = String(contractType || '').toLowerCase();
    const contractTag = ct ? ct.replace(/_/g, '-').toUpperCase() : 'contract';
    const signOff = clean(senderName, 60) ? `\n\nBest,\n${clean(senderName, 60)}` : '';
    const scripts = [
      {
        id: 'hiring_manager',
        label: 'Hiring manager',
        channel: 'linkedin',
        audience: 'hiring_manager',
        subject: `Quick note on ${role} at ${co}`,
        body: `Hi [Name] — I just applied for the ${role} opening at ${co}. I'm ${withArticle(family.noun)} ${skillPhrase}, and I can hit the ground running on what the team is shipping right now. Would you be open to a quick 10-minute chat this week?${signOff}`,
      },
      {
        id: 'recruiter',
        label: 'Recruiter',
        channel: 'linkedin',
        audience: 'recruiter',
        subject: `${role} at ${co}`,
        body: `Hi [Name], I saw ${co} is hiring for ${role} and submitted my application. My background is ${skillPhrase} — happy to share a concise summary or jump on a quick intro call if this aligns with what you're prioritizing.${signOff}`,
      },
    ];
    if (emp === 'contract' || emp === 'temporary' || ct) {
      scripts.push({
        id: 'staffing',
        label: `Contract (${contractTag})`,
        channel: 'email',
        audience: 'staffing',
        subject: `Available immediately: ${role} (${contractTag})`,
        body: `Hi [Name],\n\nI noticed the ${role} ${contractTag} opening${company ? ` for ${co}` : ''}. I'm ${withArticle(family.noun)} ${skillPhrase} and available to start quickly on a ${contractTag} engagement.\n\nIf you're submitting candidates this week, I'd love to send my updated résumé and rate expectations today.${signOff}`,
      });
    } else if (emp === 'part_time') {
      scripts.push({
        id: 'part_time',
        label: 'Part-time pitch',
        channel: 'linkedin',
        audience: 'hiring_manager',
        subject: `Part-time ${role} availability`,
        body: `Hi [Name], I saw the part-time ${role} opening at ${co}. I'm ${withArticle(family.noun)} ${skillPhrase} with flexible weekly hours and quick onboarding. Happy to share relevant work samples if helpful.${signOff}`,
      });
    } else {
      scripts.push({
        id: 'referral',
        label: 'Warm referral',
        channel: 'linkedin',
        audience: 'referral',
        subject: `Quick question about ${role} at ${co}`,
        body: `Hi [Name] — hope you're doing well! I noticed ${co} has an opening for ${role} that fits my background ${skillPhrase}. Would you be open to a 5-minute chat about the team, or comfortable submitting a referral if it looks like a match?${signOff}`,
      });
    }
    return scripts;
  }

  const EMPLOYMENT_LABELS = Object.freeze({
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    temporary: 'Temp',
    internship: 'Intern',
  });
  const CONTRACT_LABELS = Object.freeze({
    w2: 'W2',
    c2c: 'C2C',
    1099: '1099',
    contract_to_hire: 'C2H',
    freelance: 'Freelance',
    fractional: 'Fractional',
  });
  const LEAD_SOURCE_LABELS = Object.freeze({
    job_board: 'Job board',
    referral: 'Referral',
    recruiter_inbound: 'Recruiter',
    cold_outreach: 'Outreach',
    staffing_agency: 'Staffing',
    hiring_post: 'Hiring post',
    company_site: 'Company site',
    extension: 'Extension',
    ai_apply: 'AI Apply',
    email_forward: 'Email',
    other: 'Other',
  });
  const PRIORITY_TAGS = Object.freeze({ high: 'P1', medium: 'P2', low: 'P3' });

  function normalizeLeadPriority(value) {
    const v = String(value ?? '').trim().toLowerCase();
    return Object.hasOwn(PRIORITY_TAGS, v) ? v : '';
  }

  function normalizeLeadSource(value) {
    const v = String(value ?? '').trim().toLowerCase();
    return Object.hasOwn(LEAD_SOURCE_LABELS, v) ? v : '';
  }

  function formatLeadBadges(app) {
    if (!app || typeof app !== 'object') return [];
    const badges = [];
    const p = normalizeLeadPriority(app.priority);
    if (p === 'high') badges.push({ label: 'P1', tone: 'bad' });
    else if (p === 'medium') badges.push({ label: 'P2', tone: 'warn' });
    const emp = EMPLOYMENT_LABELS[String(app.employmentType || '').toLowerCase()] || '';
    const ct = CONTRACT_LABELS[String(app.contractType || '').toLowerCase()] || '';
    if (emp && ct) badges.push({ label: `${emp} · ${ct}`, tone: 'info' });
    else if (emp) badges.push({ label: emp, tone: '' });
    else if (ct) badges.push({ label: ct, tone: 'info' });
    const min = Number(app.compMin);
    const max = Number(app.compMax);
    const unit = String(app.compUnit || '').toLowerCase();
    if ((Number.isFinite(min) && min > 0) || (Number.isFinite(max) && max > 0)) {
      const fmt = (n) => (unit === 'hour' ? `$${Math.round(n)}` : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`);
      const suffix = unit === 'hour' ? '/hr' : unit === 'month' ? '/mo' : unit === 'day' ? '/day' : '/yr';
      const range =
        Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0 && min !== max
          ? `${fmt(min)}–${fmt(max)}${suffix}`
          : `${fmt(Number.isFinite(min) && min > 0 ? min : max)}${suffix}`;
      badges.push({ label: range, tone: 'good' });
    }
    const src = LEAD_SOURCE_LABELS[normalizeLeadSource(app.leadSource)] || '';
    if (src && src !== 'Extension' && src !== 'Job board') badges.push({ label: src, tone: '' });
    return badges.slice(0, 4);
  }

  globalThis.LinearJobKit = Object.freeze({
    ratePosting,
    ACCENTS,
    DEFAULT_WEEKLY_GOAL,
    WHATS_NEW,
    EMPLOYMENT_LABELS,
    CONTRACT_LABELS,
    LEAD_SOURCE_LABELS,
    PRIORITY_TAGS,
    normalizeLeadPriority,
    normalizeLeadSource,
    activityCsv,
    agoLabel,
    buildFastTrackScripts,
    buildPeopleSearchLinks,
    capturedFields,
    catalogSummary,
    companionSummary,
    dayKey,
    deriveContractType,
    dueLabel,
    followUpsDue,
    formatLeadBadges,
    generatePitches,
    goalHeadline,
    greeting,
    isAccent,
    isNewerVersion,
    normalizeEmploymentType,
    normalizeGoal,
    researchLinks,
    roleFamily,
    withArticle,
    salaryInPeriod,
    shareableUrl,
    startOfDay,
    weekStats,
    weeklyRecap,
    wordStats,
  });
})();
