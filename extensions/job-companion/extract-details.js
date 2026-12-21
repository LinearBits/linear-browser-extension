// Company website, pay-from-text, and skill vocabulary helpers for extract.js
// (pageDep registrar).
export function registerExtractDetails() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.details) return ns;

  const BOARD_HOST =
    /(^|\.)(?:linkedin|lnkd|indeed|glassdoor|ziprecruiter|monster|careerbuilder|simplyhired|dice|wellfound|angel|joinhandshake|builtin(?:[a-z]+)?|remoteok|weworkremotely|remotive|flexjobs|themuse|theladders|otta|welcometothejungle|adzuna|jooble|talent|seek|xing|stepstone|reed|totaljobs|google|ycombinator|workatastartup|himalayas|jobgether|simplify|hired|naukri|bayt|usajobs|craigslist|greenhouse|lever|ashbyhq|myworkdayjobs|myworkdaysite|workday|smartrecruiters|workable|icims|taleo|breezy|bamboohr|rippling|gem|jobvite|jazz|applytojob|recruitee|personio|pinpointhq|teamtailor|dover|successfactors|sapsf|eightfold|oraclecloud|paylocity|ultipro|dayforcehcm|adp|avature|comeet)\.(?:[a-z]{2,4})(?:\.[a-z]{2,3})?$/i;
  const SOCIAL_HOST =
    /(^|\.)(?:facebook|instagram|twitter|x|youtube|tiktok|github|medium|crunchbase|wikipedia|t|bit|goo|linktr)\.[a-z.]+$/i;
  const BOARD_NAME =
    /^(?:www\.)?(?:linkedin|indeed|glassdoor|zip\s?recruiter|monster|career\s?builder|simply\s?hired|dice|wellfound|angel\s?list|handshake|built\s?in(?:\s+\w+)?|remote\s?ok|we work remotely|remotive|flexjobs|the muse|the ladders|otta|welcome to the jungle|adzuna|jooble|seek|xing|stepstone|naukri|usajobs)(?:\.[a-z.]+)?(?:\s+jobs?)?$/i;

  const hostOf = (raw) => {
    try {
      const url = new URL(raw);
      return /^https?:$/.test(url.protocol) ? url.hostname.toLowerCase().replace(/^www\./, '') : '';
    } catch {
      return '';
    }
  };
  const jobBoardName = (value) => BOARD_NAME.test(ns.text(value, 120));
  const employerHost = (host) =>
    Boolean(host) && host.includes('.') && !BOARD_HOST.test(host) && !SOCIAL_HOST.test(host);

  // Only the employer's own site counts; a board profile is never passed off as one.
  function companyWebsite({ doc, pageUrl, posting, company, linkedinPostMode }) {
    const clean = (raw) => {
      if (!raw) return '';
      let href = '';
      try {
        href = new URL(String(raw || '').trim(), pageUrl).href;
      } catch {
        return '';
      }
      const host = hostOf(href);
      return employerHost(host) ? `https://${new URL(href).hostname}/` : '';
    };
    const organization = posting?.hiringOrganization;
    for (const raw of [organization?.sameAs, organization?.url].flat()) {
      if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) continue;
      const site = clean(raw);
      if (site) return site;
    }
    if (linkedinPostMode) return '';
    for (const selector of [
      '[data-testid="companyInfo-website"] a[href]',
      '[data-test="employer-website"] a[href]',
      'a[data-test="employer-website"]',
      'a[itemprop="sameAs"][href]',
      'a[data-tracking-control-name*="website"][href]',
    ]) {
      let anchor = null;
      try {
        anchor = doc.querySelector(selector);
      } catch {
        continue;
      }
      const site = clean(anchor?.href || anchor?.getAttribute?.('href'));
      if (site) return site;
    }
    let scanned = 0;
    for (const anchor of doc.querySelectorAll?.('a[href]') || []) {
      scanned += 1;
      if (scanned > 400) break;
      const label = ns.text(anchor.textContent || anchor.getAttribute?.('aria-label'), 60);
      if (!/^(?:visit\s+)?(?:(?:the\s+)?company(?:['’]s)?\s+|our\s+)?(?:website|web site|homepage)$/i.test(label))
        continue;
      const site = clean(anchor.href || anchor.getAttribute?.('href'));
      if (site) return site;
    }
    // An unlisted job board must not pass for the employer, so the host has to carry its name.
    const pageHost = hostOf(pageUrl).replace(/[^a-z0-9]/g, '');
    const name = ns
      .text(company, 120)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((word) => word.length >= 3 && word !== 'the');
    return name && pageHost.includes(name) ? clean(pageUrl) : '';
  }

  const CURRENCY = '(?:(?:US|CA|AU|NZ)?\\s?[$€£₹]|\\b(?:USD|CAD|EUR|GBP|AUD|NZD|CHF|INR)\\b)';
  const AMOUNT = `${CURRENCY}\\s?\\d[\\d,.]*\\s?[kK]?(?![\\w%])`;
  const UNIT =
    '(?:\\s*(?:(?:per|a|an|/)\\s*(?:year|yr|annum|hour|hr|month|week|day)\\b|annually\\b|yearly\\b|hourly\\b))';
  const PAY = new RegExp(
    `${AMOUNT}${UNIT}?(?:\\s*(?:-|–|—|to|and)\\s*(?:${CURRENCY}\\s?)?\\d[\\d,.]*\\s?[kK]?(?![\\w%])${UNIT}?)?(?:\\s*(?:USD|CAD|AUD|NZD)\\b)?${UNIT}?`,
    'g',
  );
  const PAY_CONTEXT =
    /\b(?:salary|pay|paid|compensation|wage|base|remuneration|ote|on[- ]target|hiring range|rate)\b/i;

  function payFromDescription(value, place = '') {
    const source = String(value || '').slice(0, 20000);
    for (const match of source.matchAll(PAY)) {
      const unit = new RegExp(UNIT, 'i').test(match[0]);
      const lead = source.slice(Math.max(0, match.index - 110), match.index).split('\n').slice(-2).join(' ');
      if (!unit && !PAY_CONTEXT.test(lead)) continue;
      if (/\b(?:bonus|stipend|reimburse\w*|sign[- ]on|401|referral|budget|allowance)\b[^.\n]{0,40}$/i.test(lead))
        continue;
      const display = match[0].replace(/\s+/g, ' ').replace(/[.,\s]+$/, '');
      const insight = ns.parsers.salaryFromText(display.replace(/\sand\s/i, ' - '));
      const low = insight.min ?? insight.value ?? insight.max;
      const high = insight.max ?? low;
      if (low === null || high === null || high > 5_000_000) continue;
      const annual = insight.unit === 'year' || (!insight.unit && low >= 10_000);
      if (annual ? low < 10_000 : low < 5 || !insight.unit) continue;
      // A bare "$" is US dollars unless the posting points at another dollar country.
      const local = `${place} ${match[0]}`;
      const currency =
        insight.currency ||
        (!display.includes('$')
          ? ''
          : /\bCA\s?\$|\bcanada\b|, (?:ON|BC|AB|QC)\b/i.test(local)
            ? 'CAD'
            : /\bAU\s?\$|\baustralia\b/i.test(local)
              ? 'AUD'
              : /\bNZ\s?\$|\bnew zealand\b/i.test(local)
                ? 'NZD'
                : /\b(?:singapore|hong kong|mexico|méxico)\b/i.test(local)
                  ? ''
                  : 'USD');
      return { ...insight, display, currency, unit: insight.unit || 'year' };
    }
    return null;
  }

  const SKILLS = [
    ['TypeScript', /\btypescript\b/gi],
    ['JavaScript', /\bjavascript\b/gi],
    ['React', /\bReact(?:\.js|JS)?\b(?!\s+Native)/g],
    ['React Native', /\breact native\b/gi],
    ['Next.js', /\bnext\.?js\b/gi],
    ['Vue', /\bvue(?:\.js|js)?\b/gi],
    ['Angular', /\bangular(?:js)?\b/gi],
    ['Svelte', /\bsvelte\b/gi],
    ['Node.js', /\bnode(?:\.js|js)?\b/gi],
    ['Python', /\bpython\b/gi],
    ['Django', /\bdjango\b/gi],
    ['FastAPI', /\bfastapi\b/gi],
    ['Flask', /\bFlask\b/g],
    ['Java', /\bjava\b/gi],
    ['Spring', /\bSpring(?:\s?Boot)?\b(?!\s+\d)/g],
    ['Kotlin', /\bkotlin\b/gi],
    ['Scala', /\bScala\b/g],
    ['Go', /\b(?:Go(?!\s+(?:to|above|beyond|the|live|further|for)\b)(?!-)|Golang|golang)\b/g],
    ['Rust', /\bRust\b/g],
    ['Ruby on Rails', /\b(?:ruby on rails|rails)\b/gi],
    ['Ruby', /\bruby\b(?!\s+on\s+rails)/gi],
    ['PHP', /\bphp\b/gi],
    ['Swift', /\bSwift\b/g],
    ['C++', /\bc\+\+/gi],
    ['C#', /\bc#/gi],
    ['.NET', /(?:^|[\s(,/])(?:asp)?\.net\b/gi],
    ['HTML', /\bhtml5?\b/gi],
    ['CSS', /\bcss3?\b/gi],
    ['SQL', /\bsql\b/gi],
    ['PostgreSQL', /\bpostgres(?:ql)?\b/gi],
    ['MySQL', /\bmysql\b/gi],
    ['MongoDB', /\bmongo(?:db)?\b/gi],
    ['Redis', /\bredis\b/gi],
    ['Elasticsearch', /\belastic\s?search\b/gi],
    ['Snowflake', /\bsnowflake\b/gi],
    ['BigQuery', /\bbigquery\b/gi],
    ['Databricks', /\bdatabricks\b/gi],
    ['Airflow', /\bairflow\b/gi],
    ['dbt', /\bdbt\b/g],
    ['AWS', /\b(?:aws|amazon web services)\b/gi],
    ['Azure', /\bazure\b/gi],
    ['Google Cloud', /\b(?:gcp|google cloud)\b/gi],
    ['Kubernetes', /\b(?:kubernetes|k8s)\b/gi],
    ['Docker', /\bdocker\b/gi],
    ['Terraform', /\bterraform\b/gi],
    ['Ansible', /\bansible\b/gi],
    ['CI/CD', /\bci\s?\/\s?cd\b/gi],
    ['Jenkins', /\bjenkins\b/gi],
    ['GitHub Actions', /\bgithub actions\b/gi],
    ['GraphQL', /\bgraphql\b/gi],
    ['gRPC', /\bgrpc\b/gi],
    ['REST', /\brest(?:ful)?\s+apis?\b/gi],
    ['Microservices', /\bmicro-?services?\b/gi],
    ['Git', /\bgit\b/gi],
    ['Linux', /\blinux\b/gi],
    ['Kafka', /\bkafka\b/gi],
    ['Spark', /\b(?:apache spark|pyspark)\b/gi],
    ['Machine learning', /\bmachine learning\b/gi],
    ['PyTorch', /\bpytorch\b/gi],
    ['TensorFlow', /\btensorflow\b/gi],
    ['LLMs', /\b(?:llms?|large language models?)\b/gi],
    ['Figma', /\bfigma\b/gi],
    ['Excel', /\bExcel\b/g],
    ['Tableau', /\btableau\b/gi],
    ['Power BI', /\bpower bi\b/gi],
    ['Looker', /\blooker\b/gi],
    ['Salesforce', /\bsalesforce\b/gi],
    ['HubSpot', /\bhubspot\b/gi],
    ['SAP', /\bSAP\b/g],
    ['QuickBooks', /\bquickbooks\b/gi],
    ['SEO', /\bSEO\b/g],
    ['Google Analytics', /\bgoogle analytics\b/gi],
    ['Jira', /\bjira\b/gi],
    ['Scrum', /\bscrum\b/gi],
    ['Project management', /\bproject management\b/gi],
    ['Financial modeling', /\bfinancial model(?:l)?ing\b/gi],
  ];

  function skillsFromText(value) {
    const source = String(value || '');
    return SKILLS.map(([label, pattern], order) => ({
      label,
      order,
      count: source.match(pattern)?.length || 0,
    }))
      .filter((item) => item.count > 0)
      .sort((left, right) => right.count - left.count || left.order - right.order)
      .map((item) => item.label);
  }

  ns.details = { jobBoardName, companyWebsite, payFromDescription, skillsFromText, hostOf, employerHost };
  return ns;
}
registerExtractDetails.isPageDep = true;
registerExtractDetails.provides = '__ljExtract.details';
