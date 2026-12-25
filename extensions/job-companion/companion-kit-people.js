// Looking into an employer and the people there: searches to open, who to ask
// for a referral, and the likely shape of a work address. Links and guesses
// only; Companion opens what the member clicks and contacts no one.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const q = (text) => encodeURIComponent(text);
  const web = (text) => `https://www.google.com/search?q=${q(text)}`;
  const people = (keywords, extra = '') =>
    `https://www.linkedin.com/search/results/people/?keywords=${q(keywords)}${extra}`;

  // A posting on one of these is not on the employer's own domain: hiring
  // systems, then job boards, then personal mail.
  const NOT_EMPLOYER_HOSTS =
    /(?:^|\.)(?:greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|workday\.com|ashbyhq\.com|smartrecruiters\.com|icims\.com|workable\.com|bamboohr\.com|jobvite\.com|teamtailor\.com|recruitee\.com|breezy\.hr|personio\.(?:com|de)|taleo\.net|successfactors\.com|oraclecloud\.com|eightfold\.ai|pinpointhq\.com|rippling\.com|applytojob\.com|jazz\.co|paylocity\.com|paycomonline\.net|adp\.com|ultipro\.com|ukg\.(?:com|net)|dayforcehcm\.com|csod\.com|avature\.net|phenompeople\.com|freshteam\.com|zohorecruit\.com|comeet\.com|gem\.com|dover\.io|angel\.co|notion\.site|gmail\.com|googlemail\.com|hotmail\.[a-z.]+|live\.com|msn\.com|icloud\.com|me\.com|aol\.com|proton\.me|protonmail\.com|gmx\.[a-z]+|mail\.com|zoho\.com|yandex\.[a-z]+|fastmail\.com|hey\.com|ymail\.com)$/i;
  // Sites with an address in many countries, such as glassdoor.co.uk.
  const BOARD_NAMES = new Set(
    'linkedin indeed glassdoor ziprecruiter monster google yahoo outlook adzuna jooble talent simplyhired careerjet stepstone totaljobs reed seek jobstreet naukri xing'.split(
      ' ',
    ),
  );
  // "www.careers.acme.com" is acme.com; "jobs.com" stays as it is.
  function bare(host) {
    let name = host;
    for (let turn = 0; turn < 3; turn += 1) {
      const next = name.replace(/^(?:www|careers?|jobs?|boards?|apply|hire|hiring|work|join|app)\./, '');
      if (next === name || !next.includes('.')) break;
      name = next;
    }
    return name;
  }
  /** The name a site is registered under: "glassdoor" for glassdoor.co.uk. */
  function siteName(host) {
    const labels = host.split('.');
    const country = labels.length > 2 && labels.at(-1).length === 2 && labels.at(-2).length <= 3;
    return labels.at(country ? -3 : -2) || '';
  }
  let boards = null;
  /** The hosts of the job sites Companion lists, read once. */
  function boardHosts() {
    if (boards) return boards;
    const sites = globalThis.LinearJobKit?.JOB_SITES || globalThis.__linearJobKitParts?.JOB_SITES;
    const hosts = new Set();
    for (const site of Array.isArray(sites) ? sites : []) {
      try {
        hosts.add(bare(new URL(site.url).hostname));
      } catch {
        // A site without an address has no host to leave out.
      }
    }
    if (hosts.size) boards = hosts;
    return hosts;
  }
  const onBoard = (host) => [...boardHosts()].some((board) => host === board || host.endsWith(`.${board}`));
  // The team a title belongs to, and who usually hires for it.
  const TEAMS = [
    [/engineer|developer|programmer|software|devops|sre\b|architect|qa\b|full[- ]?stack|front[- ]?end|back[- ]?end/i, 'engineering', 'engineering manager'],
    [/design|ux\b|ui\b|creative|illustrat/i, 'design', 'design manager'],
    [/product (?:manager|owner|lead)|\bpm\b/i, 'product', 'head of product'],
    [/data|analyst|analytics|machine learning|\bml\b|\bai\b|scientist/i, 'data', 'data manager'],
    [/market|growth|seo\b|content|brand|communications/i, 'marketing', 'marketing manager'],
    [/sales|account (?:executive|manager)|business development|\bbdr\b|\bsdr\b/i, 'sales', 'sales manager'],
    [/customer|support|success/i, 'customer success', 'customer success manager'],
    [/recruit|talent|people|human resources|\bhr\b/i, 'people', 'head of people'],
    [/financ|account(?:ant|ing)|controller|audit/i, 'finance', 'finance manager'],
    [/nurse|clinical|physician|medical|care\b/i, 'clinical', 'nurse manager'],
    [/teacher|tutor|lecturer|instructor/i, 'teaching', 'head of department'],
    [/operations|logistics|supply chain|warehouse/i, 'operations', 'operations manager'],
  ];

  function teamOf(title) {
    const text = clean(title, 200);
    const found = TEAMS.find(([pattern]) => pattern.test(text));
    return found ? { team: found[1], manager: found[2] } : { team: '', manager: 'hiring manager' };
  }

  /** Searches about the employer, in groups, each one a link the member opens. */
  function companyLinks(company) {
    const name = clean(company, 80);
    if (!name) return [];
    const quoted = `"${name}"`;
    return [
      {
        group: 'What people say',
        links: [
          { label: 'Glassdoor', url: `https://www.glassdoor.com/Search/results.htm?keyword=${q(name)}` },
          { label: 'Blind', url: web(`${quoted} site:teamblind.com`) },
          { label: 'Reddit', url: `https://www.reddit.com/search/?q=${q(`${quoted} working at`)}` },
          { label: 'Interviews', url: web(`${quoted} interview questions`) },
        ],
      },
      {
        group: 'Pay',
        links: [
          { label: 'Levels.fyi', url: web(`${quoted} site:levels.fyi`) },
          { label: 'Salaries', url: web(`${quoted} salary`) },
        ],
      },
      {
        group: 'How it is doing',
        links: [
          { label: 'News', url: `https://news.google.com/search?q=${q(quoted)}` },
          { label: 'Layoffs', url: web(`${quoted} layoffs`) },
          { label: 'Funding', url: `https://www.crunchbase.com/textsearch?q=${q(name)}` },
        ],
      },
      {
        group: 'Hiring',
        links: [
          { label: 'LinkedIn page', url: `https://www.linkedin.com/search/results/companies/?keywords=${q(name)}` },
          { label: 'Careers page', url: web(`${quoted} careers`) },
          { label: 'Visa sponsorship', url: web(`${quoted} visa sponsorship H-1B`) },
        ],
      },
    ];
  }

  /**
   * People to ask about the job. LinkedIn searches by words, so each link
   * names the employer; the member checks that a person still works there.
   */
  function peopleLinks(company, { title = '', school = '' } = {}) {
    const name = clean(company, 80);
    if (!name) return [];
    const quoted = `"${name}"`;
    const { team, manager } = teamOf(title);
    const role = clean(title, 80);
    const links = [
      {
        label: 'People you know',
        about: 'Your first and second connections there',
        url: people(quoted, `&network=${q('["F","S"]')}`),
      },
      {
        label: 'Recruiters',
        about: 'Recruiters and talent partners',
        url: people(`${quoted} recruiter OR "talent acquisition" OR "talent partner"`),
      },
      {
        label: team ? `The ${team} lead` : 'The hiring manager',
        about: `Likely title: ${manager}`,
        url: people(`${quoted} "${manager}"`),
      },
    ];
    if (role) {
      links.push({
        label: 'People in this job',
        about: `${role} at ${name}`,
        url: people(`${quoted} "${role}"`),
      });
    }
    if (clean(school)) {
      links.push({
        label: 'From your school',
        about: clean(school, 80),
        url: people(`${quoted} "${clean(school, 80)}"`),
      });
    }
    return links;
  }

  /** The employer's own domain, or nothing when the address is a job board or an ATS. */
  function workDomain(raw) {
    const text = clean(raw, 300).toLowerCase();
    if (!text) return '';
    let host = '';
    try {
      host = new URL(/^[a-z]+:\/\//.test(text) ? text : `https://${text}`).hostname;
    } catch {
      return '';
    }
    host = bare(host);
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) return '';
    if (NOT_EMPLOYER_HOSTS.test(host) || BOARD_NAMES.has(siteName(host)) || onBoard(host)) return '';
    return host;
  }

  const namePart = (value) =>
    clean(value, 60)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z]/g, '');

  /**
   * The address shapes most employers use, most common first. They are guesses:
   * nothing is looked up and nothing is checked.
   */
  function emailGuesses(name, domain) {
    const host = workDomain(domain);
    const words = clean(name, 120)
      .replace(/\(.*?\)|,.*$/g, ' ')
      .split(/\s+/)
      .map(namePart)
      .filter(Boolean);
    if (!host || !words.length) return [];
    const first = words[0];
    const last = words.length > 1 ? words[words.length - 1] : '';
    const shapes = last
      ? [
          [`${first}.${last}`, 'first.last'],
          [`${first[0]}${last}`, 'flast'],
          [first, 'first'],
          [`${first}${last}`, 'firstlast'],
          [`${first}${last[0]}`, 'firstl'],
          [`${first}_${last}`, 'first_last'],
          [`${last}.${first}`, 'last.first'],
          [last, 'last'],
        ]
      : [[first, 'first']];
    const seen = new Set();
    return shapes
      .map(([local, shape]) => ({ address: `${local}@${host}`, shape }))
      .filter(({ address }) => !seen.has(address) && seen.add(address));
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    companyLinks,
    emailGuesses,
    peopleLinks,
    teamOf,
    workDomain,
  };
})();
