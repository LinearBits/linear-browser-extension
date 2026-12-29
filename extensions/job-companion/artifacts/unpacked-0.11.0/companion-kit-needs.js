// What the member said they need, checked against what a posting says; the
// companies they skip; and jobs set side by side.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_SKIPPED = 200;
  const MAX_COMPARE = 4;
  const YEARLY = { hour: 2080, day: 260, week: 52, month: 12, year: 1 };
  const LEVELS = {
    Intern: ['intern'],
    'Entry level': ['entry', 'junior'],
    'Mid level': ['mid'],
    Senior: ['senior'],
    Lead: ['lead'],
    Staff: ['staff'],
    Principal: ['principal'],
    Manager: ['manager'],
    Director: ['director'],
    Executive: ['executive'],
  };
  const LEVEL_NAMES = {
    intern: 'Intern',
    entry: 'Entry level',
    junior: 'Junior',
    mid: 'Mid level',
    senior: 'Senior',
    lead: 'Lead',
    staff: 'Staff',
    principal: 'Principal',
    manager: 'Manager',
    director: 'Director',
    executive: 'Executive',
  };
  const TITLE_LEVELS = [
    [/\b(?:senior|sr)\b/i, ['senior']],
    [/\bmid(?:[\s-]?level|[\s-]?senior)?\b/i, ['mid']],
    [/\b(?:junior|jr|graduate|entry[\s-]?level)\b/i, ['entry', 'junior']],
    [/\bintern(?:ship)?\b/i, ['intern']],
  ];
  // In a title these are as often the job itself: Project Manager, Staff Nurse, Lead Generation.
  const LOOSE_LEVELS = ['manager', 'staff', 'lead'];
  // Where a yearly amount without a unit is plain from its size.
  const LARGE_UNITS = ['USD', 'CAD', 'AUD', 'NZD', 'EUR', 'GBP', 'CHF'];
  const DOLLARS = ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD'];
  const TYPE_NAMES = {
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    temporary: 'Temporary',
    internship: 'Internship',
  };
  const REMOTE_NAMES = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' };

  const record = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = (value) =>
    Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  const words = (value, max = 160) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  const typeKey = (value) => {
    const text = words(value, 40)
      .toLowerCase()
      .replace(/[^a-z]+/g, '_');
    if (/intern/.test(text)) return 'internship';
    if (/part/.test(text)) return 'part_time';
    if (/contract|freelance/.test(text)) return 'contract';
    if (/temp|seasonal/.test(text)) return 'temporary';
    return /full|permanent/.test(text) ? 'full_time' : '';
  };
  const placeKey = (value) => {
    const text = words(value, 40).toLowerCase();
    if (/hybrid/.test(text)) return 'hybrid';
    if (/remote/.test(text)) return 'remote';
    return /on.?site|in.?office/.test(text) ? 'onsite' : '';
  };
  const money = (value, currency) => {
    const amount = value >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value));
    return currency === 'USD' || !currency ? `$${amount}` : `${amount} ${currency}`;
  };

  /** The posting's pay against a yearly floor, and what to ask when it cannot be told. */
  function checkPay(raw, floor, wantedCurrency) {
    const salary = record(raw);
    const display = words(salary.display, 60);
    const wanted = wantedCurrency || 'USD';
    const bare = !words(salary.currency, 3) && /(?:^|[^a-z])\$/i.test(display);
    const currency =
      words(salary.currency, 3).toUpperCase() || (bare && DOLLARS.includes(wanted) ? wanted : '');
    const amount = (value) => (Number(value) > 0 ? Number(value) : 0);
    const low = amount(salary.min);
    const top = amount(salary.max) || amount(salary.value);
    const stated = top || low;
    const says = display || (stated ? `${money(stated, currency)}` : '');
    if (!stated)
      return { says, answer: 'unknown', question: 'What is the pay range for this role?' };
    // The member can compare another currency; the posting has already said all it can.
    if (currency !== wanted) return { says, answer: 'unknown', question: '' };
    const unit =
      YEARLY[words(salary.unit, 12).toLowerCase()] ||
      (stated >= 20000 && LARGE_UNITS.includes(currency) ? YEARLY.year : 0);
    if (!unit)
      return {
        says,
        answer: 'unknown',
        question: `Is the stated pay of ${says} per hour, month or year?`,
      };
    if (stated * unit >= floor) return { says, answer: 'yes' };
    if (!top)
      return {
        says,
        answer: 'unknown',
        question: 'What is the top of the pay range for this role?',
      };
    return { says, answer: 'no' };
  }

  /** Every level the posting names. Only a clear one can count against the member. */
  function checkLevel(title, seniority, wanted) {
    const found = new Set(LEVELS[seniority] || []);
    for (const [pattern, levels] of TITLE_LEVELS)
      if (pattern.test(words(title))) levels.forEach((level) => found.add(level));
    const names = Object.keys(LEVEL_NAMES).filter((level) => found.has(level));
    return {
      says: names.map((level) => LEVEL_NAMES[level]).join(', '),
      answer: names.some((level) => wanted.includes(level))
        ? 'yes'
        : names.some((level) => !LOOSE_LEVELS.includes(level))
          ? 'no'
          : 'unknown',
    };
  }

  /**
   * One line per thing the member asked for in Linear Jobs. `answer` is yes, no or
   * unknown: a posting that says nothing about pay, or says it in a way that cannot
   * be compared, never counts as a bad match.
   */
  function checkNeeds(job, preferences, profile = {}) {
    if (!job) return [];
    const wants = record(preferences);
    const insights = record(job.insights);
    const checks = [];
    const add = (id, want, says, answer, question) =>
      checks.push({
        id,
        want,
        says: says || 'Not stated',
        answer,
        stated: Boolean(says),
        ...(answer === 'unknown' && question ? { question } : {}),
      });

    const where = placeKey(insights.workplaceType) || placeKey(job.location);
    if (REMOTE_NAMES[wants.remotePref]) {
      const fits =
        where === wants.remotePref || (wants.remotePref === 'hybrid' && where === 'remote');
      add(
        'workplace',
        REMOTE_NAMES[wants.remotePref],
        REMOTE_NAMES[where],
        !where ? 'unknown' : fits ? 'yes' : 'no',
        'Is this role remote, hybrid or on-site, and how many days are in the office?',
      );
    }

    const places = list(wants.locations)
      .map((item) => words(item, 80))
      .filter((item) => item && !placeKey(item));
    if (places.length && where !== 'remote') {
      const at = words(job.location, 200).toLowerCase();
      const fits = places.some((place) => {
        const city = place.toLowerCase().split(',')[0].trim();
        return (
          city.length > 1 &&
          new RegExp(
            `(^|[^\\p{L}])${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`,
            'iu',
          ).test(at)
        );
      });
      // A nearby town is not a wrong place, so a place that differs is left for the member to judge.
      add(
        'place',
        places.slice(0, 2).join(' or '),
        words(job.location, 80),
        fits ? 'yes' : 'unknown',
        'Which location is this role based in, and is relocation expected?',
      );
    }

    const wanted = words(wants.salaryCurrency, 3).toUpperCase();
    const floor = Number(wants.minSalary) || (Number(wants.minHourlyRate) || 0) * YEARLY.hour;
    if (floor > 0) {
      const pay = checkPay(insights.salary, floor, wanted);
      const want = Number(wants.minSalary)
        ? `${money(floor, wanted)} a year or more`
        : `${money(Number(wants.minHourlyRate), wanted)} an hour or more`;
      add('pay', want, pay.says, pay.answer, pay.question);
    }

    const types = list(wants.jobTypes).filter((item) => TYPE_NAMES[item]);
    if (types.length) {
      const found = list(insights.employmentTypes).map(typeKey).filter(Boolean);
      add(
        'type',
        types.map((item) => TYPE_NAMES[item]).join(' or '),
        found.map((item) => TYPE_NAMES[item]).join(', '),
        !found.length ? 'unknown' : found.some((item) => types.includes(item)) ? 'yes' : 'no',
        'Is this a full-time, part-time or contract role?',
      );
    }

    const levels = list(wants.experienceLevels).filter((item) => LEVEL_NAMES[item]);
    if (levels.length) {
      const level = checkLevel(job.title, insights.seniority, levels);
      add(
        'level',
        levels.map((item) => LEVEL_NAMES[item]).join(' or '),
        level.says,
        level.answer,
        'What level is this role?',
      );
    }

    if (record(profile).requiresSponsorship === true) {
      const says = record(insights.policySignals).sponsorship;
      add(
        'sponsorship',
        'Visa sponsorship',
        { yes: 'Offered', no: 'Not offered' }[says],
        says === 'yes' || says === 'no' ? says : 'unknown',
        'Do you sponsor work visas for this role?',
      );
    }
    return checks;
  }

  function needsSummary(checks) {
    const count = (answer) => checks.filter((check) => check.answer === answer).length;
    const met = count('yes');
    const missed = count('no');
    const unknown = count('unknown');
    const label = !checks.length
      ? ''
      : missed
        ? `${missed} must-have${missed === 1 ? '' : 's'} not met`
        : unknown === checks.length
          ? checks.some(({ stated }) => stated)
            ? 'Must-haves to check'
            : 'Must-haves not stated'
          : `${met} of ${checks.length} must-haves met`;
    return {
      met,
      missed,
      unknown,
      total: checks.length,
      label,
      tone: missed ? 'warn' : met ? 'ok' : '',
    };
  }

  /** Questions to send a recruiter: only what the posting left open. */
  function questionsText(job, checks) {
    const questions = checks
      .filter((check) => check.question)
      .map((check) => `- ${check.question}`);
    if (!questions.length) return '';
    const role = words(job?.title);
    const company = words(job?.company);
    const about = [role, company && `at ${company}`].filter(Boolean).join(' ');
    return `Questions about ${about || 'this role'}:\n${questions.join('\n')}`;
  }

  const companyKey = (value) =>
    words(value)
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\b(?:inc|llc|ltd|limited|corp|corporation|gmbh|plc|co|company)\b\s*$/u, '')
      .trim();

  function normalizeSkipped(raw) {
    const seen = new Set();
    return list(raw)
      .map((item) => words(item, 120))
      .filter((name) => {
        const key = companyKey(name);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_SKIPPED);
  }

  const isSkipped = (skipped, company) => {
    const key = companyKey(company);
    return Boolean(key) && list(skipped).some((name) => companyKey(name) === key);
  };

  function setSkipped(skipped, company, skip) {
    const rest = normalizeSkipped(skipped).filter(
      (name) => companyKey(name) !== companyKey(company),
    );
    return normalizeSkipped(skip ? [words(company, 120), ...rest] : rest);
  }

  function compareEntry(raw) {
    const value = record(raw);
    const insights = record(value.insights);
    const url =
      globalThis.LinearJobKit?.canonicalizeJobUrl?.(value.canonicalUrl || value.url) || '';
    const title = words(value.title);
    if (!url || !title) return null;
    const needs = record(value.needs);
    return {
      url,
      title,
      company: words(value.company, 120),
      place: words(value.location || value.place, 120),
      workplace: words(insights.workplaceType || value.workplace, 20),
      type: words(list(insights.employmentTypes).join(', ') || value.type, 60),
      level: words(insights.seniority || value.level, 40),
      pay: words(record(insights.salary).display || value.pay, 60),
      posted: words(value.datePosted || value.posted, 40),
      deadline: words(insights.validThrough || value.validThrough || value.deadline, 40),
      match: Number.isFinite(value.match)
        ? Math.max(0, Math.min(100, Math.round(value.match)))
        : null,
      stage: words(value.stage, 24),
      needs: { met: Number(needs.met) || 0, total: Number(needs.total) || 0 },
    };
  }

  function normalizeCompare(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .map(compareEntry)
      .filter((entry) => entry && !seen.has(entry.url) && seen.add(entry.url))
      .slice(0, MAX_COMPARE);
  }

  const COMPARE_ROWS = Object.freeze([
    ['pay', 'Pay'],
    ['place', 'Place'],
    ['workplace', 'Workplace'],
    ['type', 'Type'],
    ['level', 'Level'],
    ['match', 'Match'],
    ['needs', 'Must-haves'],
    ['posted', 'Posted'],
    ['deadline', 'Closes'],
    ['stage', 'Stage'],
  ]);

  /** Rows in reading order; one that no job has a value for is left out. */
  function compareRows(entries) {
    const show = (entry, id) => {
      if (id === 'match') return entry.match === null ? '' : `${entry.match}%`;
      if (id === 'needs')
        return entry.needs.total ? `${entry.needs.met} of ${entry.needs.total}` : '';
      return entry[id];
    };
    return COMPARE_ROWS.map(([id, label]) => ({
      id,
      label,
      values: entries.map((entry) => show(entry, id)),
    })).filter((row) => row.values.some(Boolean));
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    MAX_COMPARE,
    checkNeeds,
    needsSummary,
    questionsText,
    companyKey,
    normalizeSkipped,
    isSkipped,
    setSkipped,
    compareEntry,
    normalizeCompare,
    compareRows,
  };
})();
