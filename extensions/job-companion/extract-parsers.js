// Pure parsing, salary/date/seniority normalization, and DOM text utilities
// for extract.js (pageDep registrar).
export function registerExtractParsers() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.parsers) return ns;

  const text = (value, limit = 20000) => ns.text(value, limit);
  const atsFor = (raw) => ns.atsFor(raw);

  const normalizedEmploymentTypes = (values) => {
    const result = [];
    const add = (label) => {
      if (label && !result.includes(label)) result.push(label);
    };
    const inspect = (value, explicit = true) => {
      if (Array.isArray(value)) {
        for (const item of value) inspect(item, explicit);
        return;
      }
      if (typeof value !== 'string' && typeof value !== 'number') return;
      const raw = text(value, 1000);
      const patterns = [
        ['Full-time', /\bfull[\s_-]*time\b/i],
        ['Part-time', /\bpart[\s_-]*time\b/i],
        ['Contract', /\b(?:contract(?:or)?|freelance)\b/i],
        ['Temporary', /\b(?:temporary|temp)\b/i],
        ['Internship', /\b(?:internship|intern)\b/i],
        ['Volunteer', /\bvolunteer\b/i],
        ['Per diem', /\bper[\s_-]*diem\b/i],
      ];
      for (const [label, pattern] of patterns) {
        if (!pattern.test(raw)) continue;
        if (
          new RegExp(`\\b(?:not|no|isn't|is not)\\s+(?:an?\\s+)?${pattern.source}`, 'i').test(raw)
        ) {
          continue;
        }
        if (
          !explicit &&
          !new RegExp(
            `(?:this|the)\\s+(?:role|position|job|employment)\\s+is\\s+(?:an?\\s+)?${pattern.source}|${pattern.source}\\s+(?:role|position|job|employment)`,
            'i',
          ).test(raw)
        ) {
          continue;
        }
        add(label);
      }
    };
    for (const value of values) inspect(value.value, value.explicit);
    return result.slice(0, 7);
  };

  const workplaceFrom = (value) => {
    const raw = text(value, 500);
    if (!raw) return '';
    if (/\bhybrid\b/i.test(raw)) return 'Hybrid';
    if (/\b(?:remote|telecommut(?:e|ing)|work[\s-]+from[\s-]+home)\b/i.test(raw)) return 'Remote';
    if (/\b(?:on[\s-]*site|in[\s-]+office|office[\s-]+based)\b/i.test(raw)) return 'On-site';
    return '';
  };

  const salaryUnit = (value) => {
    const raw = text(value, 100).toLowerCase();
    if (
      /^(?:year|annual|annually|annum|yr|ann)$/.test(raw) ||
      /(?:\b(?:per|a)\s+|\/\s*)(?:year|yr|annum)\b|\b(?:year|annual)ly\b/.test(raw)
    )
      return 'year';
    if (
      /^(?:hour|hourly|hr|h)$/.test(raw) ||
      /(?:\b(?:per|an)\s+|\/\s*)(?:hour|hr)\b|\bhourly\b/.test(raw)
    )
      return 'hour';
    if (
      /^(?:month|monthly|mo)$/.test(raw) ||
      /(?:\bper\s+|\/\s*)(?:month|mo)\b|\bmonthly\b/.test(raw)
    )
      return 'month';
    if (/^(?:week|weekly|wk)$/.test(raw) || /(?:\bper\s+|\/\s*)(?:week|wk)\b|\bweekly\b/.test(raw))
      return 'week';
    if (/^(?:day|daily)$/.test(raw) || /(?:\bper\s+|\/\s*)day\b|\bdaily\b/.test(raw)) return 'day';
    return '';
  };

  const salaryCurrency = (value) => {
    const raw = text(value, 500);
    const code = raw.match(/\b(USD|CAD|EUR|GBP|AUD|NZD|CHF|JPY|INR)\b/i)?.[1];
    if (code) return code.toUpperCase();
    if (raw.includes('€')) return 'EUR';
    if (raw.includes('£')) return 'GBP';
    if (raw.includes('¥')) return 'JPY';
    if (raw.includes('₹')) return 'INR';
    return '';
  };

  const salaryNumber = (value) => {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
    const raw = text(value, 100);
    if (!/^\d[\d,.]*\s*[km]?$/i.test(raw)) return null;
    const suffix = raw.match(/[km]$/i)?.[0]?.toLowerCase();
    const numeric = raw.replace(/\s*[km]$/i, '');
    if (numeric.includes(',') && !/^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(numeric)) return null;
    if (!numeric.includes(',') && !/^\d+(?:\.\d+)?$/.test(numeric)) return null;
    const parsed = Number(numeric.replace(/,/g, ''));
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return parsed * (suffix === 'k' ? 1000 : suffix === 'm' ? 1000000 : 1);
  };

  const salaryFromText = (value) => {
    const display = text(value, 300);
    const empty = { display: '', value: null, min: null, max: null, currency: '', unit: '' };
    if (!display) return empty;
    const unit = salaryUnit(display);
    const currency = salaryCurrency(display);
    const amount = '(\\d[\\d,.]*(?:\\s*[km](?![a-z]))?)';
    const range = display.match(
      new RegExp(
        `${amount}\\s*(?:[$€£¥₹]\\s*)?(?:\\/\\s*(?:yr|year|hr|hour|mo|month|wk|week)\\b\\.?)?\\s*(?:-|–|—|to)\\s*(?:(?:USD|CAD|EUR|GBP|AUD|NZD|CHF|JPY|INR)\\s*|[$€£¥₹]\\s*)?${amount}`,
        'i',
      ),
    );
    const textNumber = (raw) =>
      salaryNumber(/^\d{1,3}(?:\.\d{3})+$/.test(raw) ? raw.replace(/\./g, '') : raw);
    const firstNumber = textNumber(display.match(new RegExp(amount, 'i'))?.[1]);
    if (range) {
      let lower = textNumber(range[1]);
      const upper = textNumber(range[2]);
      const upperSuffix = range[2].match(/[km]$/i)?.[0]?.toLowerCase();
      if (lower !== null && upperSuffix && !/[km]$/i.test(range[1]) && lower < 1000)
        lower *= upperSuffix === 'k' ? 1000 : 1000000;
      if (lower === null || upper === null) return { ...empty, display, currency, unit };
      return {
        display,
        value: null,
        min: Math.min(lower, upper),
        max: Math.max(lower, upper),
        currency,
        unit,
      };
    }
    if (firstNumber === null) return { ...empty, display, currency, unit };
    if (/\b(?:up to|maximum|max)\b/i.test(display)) {
      return { ...empty, display, max: firstNumber, currency, unit };
    }
    if (/\b(?:from|starting(?: at)?)\b/i.test(display)) {
      return { ...empty, display, min: firstNumber, currency, unit };
    }
    return { ...empty, display, value: firstNumber, currency, unit };
  };

  const structuredSalary = (baseSalary, fallbackCurrency) => {
    const empty = { display: '', value: null, min: null, max: null, currency: '', unit: '' };
    if (baseSalary === null || baseSalary === undefined) return empty;
    if (typeof baseSalary === 'string' || typeof baseSalary === 'number') {
      const parsed = salaryFromText(baseSalary);
      return { ...parsed, currency: parsed.currency || salaryCurrency(fallbackCurrency) };
    }
    if (typeof baseSalary !== 'object') return empty;
    const quantitative =
      typeof baseSalary.value === 'object' && baseSalary.value !== null
        ? baseSalary.value
        : baseSalary;
    const exact = salaryNumber(
      typeof baseSalary.value === 'number' || typeof baseSalary.value === 'string'
        ? baseSalary.value
        : quantitative.value,
    );
    const min = salaryNumber(quantitative.minValue);
    const max = salaryNumber(quantitative.maxValue);
    const statedCurrency = text(baseSalary.currency || fallbackCurrency, 12);
    // Structured data names any currency by its code, not only the common ones.
    const currency =
      salaryCurrency(statedCurrency) ||
      (/^[a-z]{3}$/i.test(statedCurrency) ? statedCurrency.toUpperCase() : '');
    const unit = salaryUnit(quantitative.unitText || quantitative.unitCode || baseSalary.unitText);
    if (exact === null && min === null && max === null) return empty;
    const numberText = (number) =>
      Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)));
    const amount =
      min !== null && max !== null
        ? `${numberText(min)}–${numberText(max)}`
        : exact !== null
          ? numberText(exact)
          : min !== null
            ? `from ${numberText(min)}`
            : `up to ${numberText(max)}`;
    return {
      display: `${currency ? `${currency} ` : ''}${amount}${unit ? ` per ${unit}` : ''}`,
      value: exact,
      min,
      max,
      currency,
      unit,
    };
  };

  const legacySalary = (baseSalary, insight) => {
    const primitive = (value) =>
      typeof value === 'string' || typeof value === 'number' ? value : null;
    return (
      primitive(baseSalary) ??
      primitive(baseSalary?.value) ??
      primitive(baseSalary?.value?.value) ??
      insight.display
    );
  };

  const normalizedDate = (value) => {
    const raw = text(value, 100);
    if (!raw) return '';
    const isoDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoDate) {
      const [, yearValue, monthValue, dayValue] = isoDate;
      const [year, month, day] = [yearValue, monthValue, dayValue].map(Number);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      if (
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
      ) {
        return '';
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    }
    const parsed = new Date(raw);
    if (!Number.isFinite(parsed.getTime())) return '';
    return parsed.toISOString();
  };

  const seniorityFrom = (value, titleMode = false) => {
    const raw = text(value, 500);
    if (!raw || (titleMode && /\bsenior care\b/i.test(raw))) return '';
    if (/\b(?:chief|c[etfo]o|vice president|vp)\b/i.test(raw)) return 'Executive';
    if (/\bdirector\b/i.test(raw)) return 'Director';
    if (/\bmanager\b/i.test(raw)) return 'Manager';
    if (/\bprincipal\b/i.test(raw)) return 'Principal';
    if (/\bstaff\b/i.test(raw)) return 'Staff';
    if (/\b(?:senior|sr\.)\b/i.test(raw)) return 'Senior';
    if (/\bmid[\s-]*(?:level|senior)?\b/i.test(raw)) return 'Mid level';
    if (/\b(?:junior|jr\.|entry[\s-]*level|graduate)\b/i.test(raw)) return 'Entry level';
    if (/\b(?:intern|internship)\b/i.test(raw)) return 'Intern';
    if (
      !titleMode ||
      /^lead\b|\blead\s+(?:engineer|developer|designer|scientist|analyst)\b/i.test(raw)
    ) {
      if (/\blead\b/i.test(raw)) return 'Lead';
    }
    return '';
  };

  const skillCandidates = (value) => {
    const result = [];
    const inspect = (item) => {
      if (Array.isArray(item)) {
        for (const child of item) inspect(child);
        return;
      }
      if (typeof item !== 'string' && typeof item !== 'number') return;
      for (const candidate of String(item).split(/[,;|•\n]/)) {
        const skill = text(candidate, 80).replace(/^[\s:-]+|[.\s]+$/g, '');
        if (skill.length >= 2 && skill.length <= 50 && skill.split(/\s+/).length <= 6)
          result.push(skill);
      }
    };
    inspect(value);
    return result;
  };

  const collectJobPostings = (value, found) => {
    if (!value || found.length >= 20) return;
    if (Array.isArray(value)) {
      for (const item of value) collectJobPostings(item, found);
      return;
    }
    if (typeof value !== 'object') return;
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.some((type) => String(type).toLowerCase() === 'jobposting')) found.push(value);
    else collectJobPostings(value['@graph'], found);
  };

  const queryOne = (root, selector) => {
    try {
      return root?.querySelector?.(selector) || null;
    } catch {
      return null;
    }
  };

  const queryAll = (root, selector) => {
    try {
      return Array.from(root?.querySelectorAll?.(selector) || []);
    } catch {
      return [];
    }
  };

  const tidyLines = (value, limit = 8000) =>
    String(value || '')
      .replace(/\r/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/hashtag\s*#/gi, '#')
      .split('\n')
      .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s*(?:…|\.{3})\s*(?:see\s+)?more$/i, '')
      .trim()
      .slice(0, limit);

  const richText = (root, limit = 8000) => {
    if (!root) return '';
    let output = '';
    let visited = 0;
    const walk = (node, depth) => {
      if (!node || output.length >= limit || visited > 6000 || depth > 60) return;
      visited += 1;
      if (node.nodeType === 3) {
        output += node.nodeValue || node.textContent || '';
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BR') {
        output += '\n';
        return;
      }
      if (/^(?:SCRIPT|STYLE|NOSCRIPT|BUTTON|SVG|TEMPLATE|IMG|HEAD)$/.test(tag)) return;
      const className =
        typeof node.className === 'string'
          ? node.className
          : String(node.getAttribute?.('class') || '');
      if (/(?:^|\s)visually-hidden(?:\s|$)/.test(className)) return;
      const block =
        /^(?:P|DIV|LI|UL|OL|H[1-6]|SECTION|ARTICLE|BLOCKQUOTE|TR|PRE|HEADER|FOOTER)$/.test(tag);
      if (block) output += '\n';
      const children = node.childNodes;
      if (children && typeof children.length === 'number') {
        for (const child of Array.from(children)) walk(child, depth + 1);
      } else {
        output += node.textContent || '';
      }
      if (block) output += '\n';
    };
    walk(root, 0);
    if (!output.trim()) output = root.textContent || root.innerText || root.content || '';
    return tidyLines(output, limit);
  };

  const htmlLines = (value) => {
    const raw = String(value || '');
    const markup = /&lt;\/?[a-z]/i.test(raw) && !/<[a-z]/i.test(raw) ? ns.decodeEntities(raw) : raw;
    return markup
      .replace(/<(?:br|\/(?:p|div|li|h[1-6]|tr|ul|ol|section|article))\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split('\n')
      .map((line) => ns.decodeEntities(line).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  };

  const personName = (value) => {
    let name = text(String(value || '').replace(/\n+/g, ' '), 240)
      .replace(/^View\s+(.+?)['’]s\s+(?:verified\s+)?(?:profile|page)$/i, '$1')
      .replace(/\s*[•·]\s*(?:1st|2nd|3rd\+?|Following|Follow|Author)\b.*$/i, '')
      .replace(/\s+(?:1st|2nd|3rd\+?)(?:\s+degree connection)?$/i, '')
      .replace(/\s*\((?:she|he|they)\/[a-z]+(?:\/[a-z]+)?\)/gi, '')
      .trim();
    const doubled = name.match(/^(.{2,}?)\s*\1$/);
    if (doubled) name = doubled[1].trim();
    return name.slice(0, 100);
  };

  const titleCase = (value) =>
    String(value || '')
      .replace(/\b([a-z])([a-z]*)/g, (word, first, rest) =>
        /^(?:of|and|for|the|in|at|to)$/.test(word) ? word : first.toUpperCase() + rest,
      )
      .replace(/\b(?:Sre|Qa|Ml|Ai|Ui|Ux|Ios|Hr|Vp|Cto|Devops)\b/g, (word) =>
        word === 'Devops' ? 'DevOps' : word === 'Ios' ? 'iOS' : word.toUpperCase(),
      )
      .replace(/^./, (first) => first.toUpperCase());

  const profileUrl = (raw, pageUrl) => {
    try {
      const url = new URL(raw, pageUrl || 'https://www.linkedin.com/');
      if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return '';
      const match = url.pathname.match(/^\/(in|company|school|showcase)\/([^/?#]+)/i);
      return match ? `https://www.linkedin.com/${match[1].toLowerCase()}/${match[2]}` : '';
    } catch {
      return '';
    }
  };

  const roleWord =
    /\b(?:engineers?|developers?|devs?|designers?|managers?|scientists?|analysts?|leads?|architects?|interns?|internship|specialists?|recruiters?|sre|devops|consultants?|directors?|administrators?|technicians?|coordinators?|researchers?|owners?|strategists?|executives?|representatives?|reps?|programmers?|testers?|qa|head\s+of|vp|vice\s+president|officers?|writers?|marketers?|accountants?|associates?|advocates?|generalists?|counsel|attorneys?|nurses?|teachers?|instructors?|editors?|producers?|planners?|controllers?|cto|cfo|coo|ciso)\b/i;

  const tidyRole = (raw) => {
    let value = String(raw || '').split('\n')[0];
    value = value.replace(/^[\s\p{Extended_Pictographic}️‍*•▪◦●►→>\-–—]+/u, '');
    value = value.replace(/^\d{1,2}[.)]\s+/, '');
    value = value.replace(
      /^(?:(?:an?|the|one|two|three|four|five|several|multiple|our|my|next|first|\d+\+?|new|talented|passionate|great|rockstar|experienced|motivated|driven|awesome|amazing|exceptional|strong|brilliant|skilled|curious|seasoned|dedicated|ambitious|incredible|world-class|hands-on)\s+)+/i,
      '',
    );
    const cut = value.search(
      /\s+(?:at|in(?!\s+test\b)|to|who|with|for|on|from|based|that|which|as|and\s+(?:a|an|we|you|i)|@)\s+|\s+[-–—|]\s+|[(!?:;|—–"“”[\]]|,\s|(?<!\b(?:sr|jr|snr|st|no))\.(?=\s|$)|\s+#|\s@|https?:\/\//i,
    );
    if (cut >= 0) value = value.slice(0, cut);
    value = value
      .replace(/[\s\p{Extended_Pictographic}️‍.,!:;*\-–—]+$/u, '')
      .replace(/\s+(?:role|position|opening|opportunity|job|vacancy)s?$/i, '')
      .replace(
        /\b(Engineer|Developer|Designer|Manager|Scientist|Analyst|Architect|Intern|Specialist|Recruiter|Consultant|Researcher)s$/i,
        '$1',
      )
      .replace(/\s+/g, ' ')
      .trim();
    if (value.length < 3 || value.length > 80 || value.split(' ').length > 9) return '';
    if (!roleWord.test(value) || /https?:|www\.|@/.test(value)) return '';
    if (
      /^(?:we|i|our|my|you|your|they|he|she|it|this|that|these|if|please|apply|dm|join|check|feel|know|send|reach|share|comment|tag|let|looking|hiring|role|position|job|opportunit\w*|here|there|what|why|how|when|who|mentor|build|own|work|drive|develop|collaborate|help|support|write|ship|scale|manage|create|maintain|improve|deliver|define|run|bring|have|be|are|is|will|can|must|should|need|want|love|enjoy|experience|knowledge|proficiency|familiarity|excellent|bachelor|master|degree|years?|bonus|nice|plus|competitive|salary|equity|benefits|congrats|congratulations|excited|thrilled|happy|proud|just|started|starting)\b/i.test(
        value,
      )
    )
      return '';
    if (/^\S+\s+(?:our|the|a|an|my|your|their|with|to)\b/i.test(value)) return '';
    return value === value.toLowerCase() ? titleCase(value) : value;
  };

  const roleCaptures = (body) => {
    const pieces = [];
    const firstSentence = (value) =>
      String(value || '').split(/\n|(?<!\b(?:sr|jr|snr|st))[.!?](?=\s|$)/i)[0];
    const splitList = (value) =>
      value.split(/,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+(?=[A-Z])|\s*;\s*|\s+\/\s+/);
    const patterns = [
      /\b(?:hiring|recruiting)\b(?!\s+(?:managers?|teams?|process|freeze|partners?|manager['’]s)\b)(?:\s+now)?\s*(?:for\s*)?[:!.\-–—]*\s*([^\n]{3,200})/gi,
      /\blooking\s+for\s+([^\n]{3,200})/gi,
      /\b(?:role|position|job\s*title|title|opening|vacancy)\s*[:\-–—]\s*([^\n]{3,160})/gi,
      /\b(?:open\s+(?:roles?|positions?|reqs?|jobs?)|(?:roles?|positions?)\s+(?:open|available))\b\s*(?:include|are)?\s*[:\-–—]?\s*([^\n]{3,240})/gi,
    ];
    for (const pattern of patterns) {
      for (const match of String(body || '').matchAll(pattern)) {
        pieces.push(...splitList(firstSentence(match[1])));
        if (pieces.length > 40) return pieces;
      }
    }
    return pieces;
  };

  const recoverUrl = (raw) => {
    const match = String(raw || '').match(
      /(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>"']*)?/i,
    );
    if (!match) return null;
    const truncated = /(?:…|\.{2,})$/.test(match[0]);
    let candidate = match[0].replace(/(?:…|\.{2,})+$/, '').replace(/[.,;:!?)]+$/, '');
    if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;
    try {
      const url = new URL(candidate);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (!host.includes('.') || host === 'lnkd.in') return null;
      return { url: url.href, truncated };
    } catch {
      return null;
    }
  };

  const atsTenant = (raw) => {
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      const parts = url.pathname.split('/').filter(Boolean);
      const provider = atsFor(url.href);
      const subdomain = host.split('.')[0];
      let slug = '';
      if (provider === 'greenhouse') slug = url.searchParams.get('for') || parts[0] || '';
      else if (
        ['lever', 'ashby', 'gem', 'jobvite', 'rippling', 'smartrecruiters'].includes(provider)
      )
        slug = parts[0] || '';
      else if (provider === 'workable')
        slug = /^(?:apply|jobs)$/.test(subdomain) ? parts[0] || '' : subdomain;
      else if (provider === 'icims') slug = subdomain.replace(/^(?:careers|jobs)-/, '');
      else if (
        [
          'workday',
          'recruitee',
          'breezy',
          'bamboohr',
          'jazzhr',
          'pinpoint',
          'personio',
          'eightfold',
        ].includes(provider)
      )
        slug = subdomain;
      slug = decodeURIComponent(slug);
      if (!slug || /^(?:jobs|careers|apply|boards|job-boards|www|app|embed|o|j|p|api)$/i.test(slug))
        return '';
      return titleCase(
        slug
          .replace(/[-_.]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      ).slice(0, 80);
    } catch {
      return '';
    }
  };

  const ageFromRelative = (value) => {
    const raw = text(value, 80).toLowerCase();
    if (!raw) return null;
    const match = raw.match(
      /(\d+)\s*(months?|mos?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|years?|yrs?|m|h|d|w|y)\b/,
    );
    if (!match) return /\bjust now\b|\bnow\b|\btoday\b/.test(raw) ? 0 : null;
    const amount = Number(match[1]);
    const unit = match[2];
    if (/^(?:m|mins?|minutes?|h|hrs?|hours?)$/.test(unit)) return 0;
    if (/^mo/.test(unit)) return amount * 30;
    if (/^d/.test(unit)) return amount;
    if (/^w/.test(unit)) return amount * 7;
    if (/^y/.test(unit)) return amount * 365;
    return null;
  };

  const applicantsFrom = (value) => {
    const display = text(value, 120);
    if (!display) return null;
    const match = display.match(/(\d[\d,]*)/);
    const count = match ? Number(match[1].replace(/,/g, '')) : null;
    const qualifier = /\b(?:over|more than)\b|\d\s*\+/i.test(display)
      ? 'over'
      : /\b(?:first|fewer than|less than|under)\b/i.test(display)
        ? 'under'
        : count === null
          ? 'unknown'
          : 'exact';
    return { count: Number.isFinite(count) ? count : null, display, qualifier };
  };

  ns.parsers = {
    normalizedEmploymentTypes,
    workplaceFrom,
    salaryUnit,
    salaryCurrency,
    salaryNumber,
    salaryFromText,
    structuredSalary,
    legacySalary,
    normalizedDate,
    seniorityFrom,
    skillCandidates,
    collectJobPostings,
    queryOne,
    queryAll,
    tidyLines,
    richText,
    htmlLines,
    personName,
    titleCase,
    profileUrl,
    tidyRole,
    roleCaptures,
    recoverUrl,
    atsTenant,
    ageFromRelative,
    applicantsFrom,
  };
  return ns;
}
registerExtractParsers.isPageDep = true;
registerExtractParsers.provides = '__ljExtract.parsers';
