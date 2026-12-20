import { canonicalizeJobUrl, detectAts } from './extract.js';

export const KNOWN_ATS_HOST =
  /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|ziprecruiter\.com|glassdoor\.[a-z.]+|indeed\.com|dice\.com|wellfound\.com|angel\.co|joinhandshake\.com|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|jazz\.co|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu)|eightfold\.ai|fa\.[a-z0-9-]+\.oraclecloud\.com|amazon\.jobs)$/i;

// Every status Linear Jobs stores (backend jobs/applications.go
// applicationStatuses). A tracked application the extension does not
// recognise reads as untracked, and deliver() then rejects the server's answer.
export const KNOWN_STATUSES = [
  'tentative', 'saved', 'in_progress', 'applied', 'interviewing',
  'offer', 'accepted', 'rejected', 'withdrawn', 'no_response',
];
export const STATUS_RANK = {
  tentative: -1, saved: 0, in_progress: 1, applied: 2, interviewing: 3,
  offer: 4, accepted: 5, rejected: 5, withdrawn: 5, no_response: 5,
};

const DETECTION_BUDGET_BYTES = 7600;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function successOriginAllowed(submittedUrl, pageUrl) {
  try {
    const submitted = new URL(String(submittedUrl || ''));
    const page = new URL(String(pageUrl || ''));
    if (!/^https?:$/.test(submitted.protocol) || !/^https?:$/.test(page.protocol)) return false;
    if (submitted.origin === page.origin) return true;
    // Allow same-provider ATS confirmation hosts only (avoid cross-ATS false positives).
    if (!KNOWN_ATS_HOST.test(page.hostname) || !KNOWN_ATS_HOST.test(submitted.hostname))
      return false;
    const submittedAts = detectAts(submitted.href);
    const pageAts = detectAts(page.href);
    return submittedAts !== 'generic' && submittedAts === pageAts;
  } catch {
    return false;
  }
}

export function uniqueId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function shortHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function boundedText(value, maxLength = 160) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return Array.from(String(value).trim()).slice(0, maxLength).join('');
}

export function boundedStringList(value, maxItems = 8, maxLength = 80) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(values.map((item) => boundedText(item, maxLength)).filter(Boolean))].slice(
    0,
    maxItems,
  );
}

export function boundedNumber(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

export function sanitizeSalaryInsight(value) {
  if (typeof value === 'string') return boundedText(value, 180);
  if (!isRecord(value)) return undefined;
  const salary = {};
  for (const key of ['formatted', 'display', 'currency', 'period', 'unit']) {
    const text = boundedText(value[key], key === 'currency' ? 12 : 120);
    if (text) salary[key] = text;
  }
  if (typeof value.value === 'string') {
    const text = boundedText(value.value, 120);
    if (text) salary.value = text;
  } else {
    const number = boundedNumber(value.value, 0, 1_000_000_000_000);
    if (number != null) salary.value = number;
  }
  for (const key of ['min', 'max']) {
    const number = boundedNumber(value[key], 0, 1_000_000_000_000);
    if (number != null) salary[key] = number;
  }
  return Object.keys(salary).length ? salary : undefined;
}

export function sanitizeSignals(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((signal) => {
      if (typeof signal === 'string') return boundedText(signal, 160);
      if (!isRecord(signal)) return null;
      const sanitized = {};
      for (const key of ['label', 'message', 'kind']) {
        const text = boundedText(signal[key], key === 'message' ? 200 : 80);
        if (text) sanitized[key] = text;
      }
      return Object.keys(sanitized).length ? sanitized : null;
    })
    .filter(Boolean)
    .slice(0, 8);
}

export function sanitizeInsights(value) {
  if (!isRecord(value)) return undefined;
  const insights = {};
  const employmentTypes = boundedStringList(value.employmentTypes);
  const normalizedEmploymentType = boundedText(value.normalizedEmploymentType, 40);
  const contractType = boundedText(value.contractType, 40);
  const workplaceType = boundedText(value.workplaceType, 80);
  const salary = sanitizeSalaryInsight(value.salary);
  const validThrough = boundedText(value.validThrough, 48);
  const seniority = boundedText(value.seniority, 80);
  const skills = boundedStringList(value.skills, 14, 80);
  const completeness = boundedNumber(value.completeness, 0, 100);
  const signals = sanitizeSignals(value.signals);
  if (employmentTypes.length) insights.employmentTypes = employmentTypes;
  if (normalizedEmploymentType) insights.normalizedEmploymentType = normalizedEmploymentType;
  if (contractType) insights.contractType = contractType;
  if (workplaceType) insights.workplaceType = workplaceType;
  if (salary) insights.salary = salary;
  if (validThrough) insights.validThrough = validThrough;
  if (seniority) insights.seniority = seniority;
  if (skills.length) insights.skills = skills;
  if (completeness != null) insights.completeness = completeness;
  if (signals.length) insights.signals = signals;
  if (isRecord(value.readingTime)) {
    insights.readingTime = {
      minutes: boundedNumber(value.readingTime.minutes, 1, 1000) || 1,
      display: boundedText(value.readingTime.display, 40),
      words: boundedNumber(value.readingTime.words, 0, 1_000_000) || 0,
    };
  }
  if (isRecord(value.complexity)) {
    insights.complexity = {
      level: boundedText(value.complexity.level, 40),
      score: boundedNumber(value.complexity.score, 0, 100) || 0,
      requirementsCount: boundedNumber(value.complexity.requirementsCount, 0, 1000) || 0,
    };
  }
  const companyDomain = boundedText(value.companyDomain, 120);
  if (companyDomain) insights.companyDomain = companyDomain;
  if (isRecord(value.postingHealth)) {
    const health = value.postingHealth;
    const flags = Array.isArray(health.flags)
      ? health.flags
          .filter(isRecord)
          .slice(0, 5)
          .map((flag) => ({
            code: boundedText(flag.code, 40),
            severity: boundedText(flag.severity, 16),
            label: boundedText(flag.label || flag.message, 160),
          }))
          .filter((flag) => flag.code && flag.label)
      : [];
    insights.postingHealth = {
      score: boundedNumber(health.score ?? health.healthScore, 0, 100) ?? 0,
      level: boundedText(health.level, 24),
      ...(boundedNumber(health.ageDays, 0, 3650) != null
        ? { ageDays: boundedNumber(health.ageDays, 0, 3650) }
        : {}),
      reposted: Boolean(health.reposted),
      ...(flags.length ? { flags } : {}),
    };
  }
  if (isRecord(value.policySignals)) {
    const policy = value.policySignals;
    const onsiteDays = boundedNumber(policy.onsiteDays, 0, 7);
    const evidence = boundedStringList(policy.evidence, 4, 140);
    insights.policySignals = {
      sponsorship: boundedText(policy.sponsorship, 24) || 'unspecified',
      clearance: boundedText(policy.clearance, 60) || 'none',
      citizenshipRequired: Boolean(policy.citizenshipRequired),
      relocation: boundedText(policy.relocation, 24) || 'unspecified',
      ...(onsiteDays != null ? { onsiteDays } : {}),
      ...(evidence.length ? { evidence } : {}),
    };
  }
  // LinkedIn's "Over 100 applicants" line: { count, display, qualifier }.
  const applicants = isRecord(value.applicants)
    ? {
        count: boundedNumber(value.applicants.count, 0, 1_000_000),
        display: boundedText(value.applicants.display, 60),
        qualifier: ['over', 'under', 'exact'].includes(value.applicants.qualifier)
          ? value.applicants.qualifier
          : 'unknown',
      }
    : typeof value.applicants === 'number'
      ? { count: boundedNumber(value.applicants, 0, 1_000_000), display: '', qualifier: 'exact' }
      : null;
  if (applicants && (applicants.count != null || applicants.display))
    insights.applicants = applicants;
  return Object.keys(insights).length ? insights : undefined;
}

export function isoTimestamp(value) {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function validLifecycleStatus(value) {
  const normalized = String(value || '').toLowerCase();
  return KNOWN_STATUSES.includes(normalized) ? normalized : '';
}

const ALLOWED_EMPLOYMENT_TYPES = new Set([
  'full_time',
  'part_time',
  'contract',
  'temporary',
  'internship',
]);
const ALLOWED_CONTRACT_TYPES = new Set([
  'w2',
  'c2c',
  '1099',
  'contract_to_hire',
  'freelance',
  'fractional',
]);
const ALLOWED_WORK_MODES = new Set(['remote', 'hybrid', 'on_site']);
const ALLOWED_COMP_UNITS = new Set(['year', 'hour', 'month', 'day']);
const ALLOWED_LEAD_SOURCES = new Set([
  'job_board',
  'referral',
  'recruiter_inbound',
  'cold_outreach',
  'staffing_agency',
  'hiring_post',
  'company_site',
  'extension',
  'ai_apply',
  'email_forward',
  'other',
]);
const PRIORITY_VALUES = new Set(['high', 'medium', 'low']);

function leadEnum(value) {
  return String(value).trim().toLowerCase();
}

export function sanitizeLeadFields(source) {
  if (!isRecord(source)) return {};
  const out = {};
  if (source.priority != null && source.priority !== '') {
    const p = leadEnum(source.priority);
    if (PRIORITY_VALUES.has(p)) out.priority = p;
  }
  if (typeof source.leadSource === 'string') {
    const ls = leadEnum(source.leadSource);
    if (ALLOWED_LEAD_SOURCES.has(ls)) out.leadSource = ls;
  }
  if (typeof source.employmentType === 'string') {
    const emp = source.employmentType.trim().toLowerCase();
    if (ALLOWED_EMPLOYMENT_TYPES.has(emp)) out.employmentType = emp;
    else if (emp === '') out.employmentType = '';
  }
  if (typeof source.contractType === 'string') {
    const ct = source.contractType.trim().toLowerCase();
    if (ALLOWED_CONTRACT_TYPES.has(ct)) out.contractType = ct;
    else if (ct === '') out.contractType = '';
  }
  if (typeof source.workMode === 'string') {
    const wm = leadEnum(source.workMode);
    if (ALLOWED_WORK_MODES.has(wm)) out.workMode = wm;
    else if (wm === '') out.workMode = '';
  }
  if (source.compMin !== undefined) {
    if (source.compMin === null || source.compMin === '') out.compMin = null;
    else {
      const n = boundedNumber(Number(source.compMin), 1, 10_000_000);
      if (n != null) out.compMin = Math.round(n);
    }
  }
  if (source.compMax !== undefined) {
    if (source.compMax === null || source.compMax === '') out.compMax = null;
    else {
      const n = boundedNumber(Number(source.compMax), 1, 10_000_000);
      if (n != null) out.compMax = Math.round(n);
    }
  }
  if (typeof source.compCurrency === 'string' && source.compCurrency.trim()) {
    out.compCurrency = boundedText(source.compCurrency, 8).toUpperCase();
  }
  if (typeof source.compUnit === 'string') {
    const unit = source.compUnit.trim().toLowerCase();
    if (ALLOWED_COMP_UNITS.has(unit)) out.compUnit = unit;
    else if (unit === '') out.compUnit = '';
  }
  if (source.nextFollowUpAt !== undefined) {
    if (source.nextFollowUpAt === null || source.nextFollowUpAt === '') {
      out.nextFollowUpAt = null;
    } else {
      const iso = isoTimestamp(source.nextFollowUpAt);
      if (iso) out.nextFollowUpAt = iso;
    }
  }
  if (typeof source.nextAction === 'string') {
    out.nextAction = boundedText(source.nextAction, 240);
  }
  if (source.snoozedUntil !== undefined) {
    if (source.snoozedUntil === null || source.snoozedUntil === '') {
      out.snoozedUntil = null;
    } else {
      const iso = isoTimestamp(source.snoozedUntil);
      if (iso) out.snoozedUntil = iso;
    }
  }
  if (Array.isArray(source.tags)) {
    out.tags = boundedStringList(source.tags, 16, 40);
  }
  return out;
}

export function normalizeStatus(body) {
  const value = String(body?.status || body?.application?.status || '').toLowerCase();
  return KNOWN_STATUSES.includes(value) ? value : 'untracked';
}

// The by-url capture response scores the job against the active resume
// (matchScore/matchVerdict); /applications/status does not, so the cached
// copy is the only place the popup can read it back from.
export function matchFields(source) {
  const score = Number(source?.matchScore);
  if (!Number.isFinite(score)) return {};
  const verdict = typeof source?.matchVerdict === 'string' ? source.matchVerdict : '';
  return { matchScore: Math.round(score), ...(verdict ? { matchVerdict: verdict } : {}) };
}

export function staleRecord(record, now, ttl) {
  if (!isRecord(record)) return true;
  const timestamp = Date.parse(String(record.updatedAt || record.submittedAt || ''));
  return !Number.isFinite(timestamp) || now - timestamp > ttl;
}

export function fitDetectionBudget(detection) {
  const size = () => new TextEncoder().encode(JSON.stringify(detection)).length;
  if (!isRecord(detection.insights) || size() <= DETECTION_BUDGET_BYTES) return detection;
  for (const key of ['signals', 'policySignals', 'postingHealth', 'complexity', 'readingTime']) {
    delete detection.insights[key];
    if (size() <= DETECTION_BUDGET_BYTES) return detection;
  }
  delete detection.insights;
  return detection;
}

export function catalogJobIdFrom(value) {
  const id = boundedText(value, 64);
  return UUID_PATTERN.test(id) ? id.toLowerCase() : '';
}

// Only the attribution strings of a LinkedIn post travel with the capture; the
// post text already rides along as the description.
export function postCapture(post) {
  if (!isRecord(post)) return null;
  const out = {};
  for (const key of ['kind', 'author', 'authorHeadline', 'authorUrl', 'url', 'postedAgo']) {
    const value = boundedText(post[key], 300);
    if (value) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

// Keyed by connection too: a lookup can return the paired account's own clips.
export function catalogMatchKey(job, settings) {
  return [
    settings.apiBase,
    settings.connectionToken,
    job.fingerprint || job.canonicalUrl || '',
    canonicalizeJobUrl(job.applyUrl || ''),
    boundedText(job.location, 300).toLowerCase(),
    boundedText(job.title, 160).toLowerCase(),
    boundedText(job.company, 160).toLowerCase(),
  ].join('|');
}

export function originPattern(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return `${url.origin}/*`;
  } catch {
    return '';
  }
}

export function originPatterns(rawUrls) {
  return [
    ...new Set((Array.isArray(rawUrls) ? rawUrls : [rawUrls]).map(originPattern).filter(Boolean)),
  ].sort();
}

export function escapeCsvField(value) {
  let text = String(value ?? '');
  // Titles and companies come from the posting's page: a cell starting with a
  // formula character runs as a formula when the export is opened.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

export function normalizeExportTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return isoTimestamp(value);
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function parseContentDispositionFilename(header, fallback = 'Resume.pdf') {
  const raw = String(header || '');
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(raw);
  if (star) {
    try {
      const clean = decodeURIComponent(star[1].trim()).replace(/["\\/:*?<>|]+/g, '_');
      if (clean) return boundedText(clean, 140);
    } catch {
      // Fall through.
    }
  }
  const plain = /filename\s*=\s*("([^"]+)"|[^;]+)/i.exec(raw);
  const picked = plain
    ? String(plain[2] || plain[1] || '')
        .trim()
        .replace(/["\\/:*?<>|]+/g, '_')
    : '';
  return boundedText(picked, 140) || fallback;
}

export function localAtsFallback(job = {}, cachedBootstrap = null) {
  const jdSkills = Array.isArray(job?.insights?.skills) ? job.insights.skills.map(String) : [];
  const userSkills = Array.isArray(cachedBootstrap?.profileSummary?.skills)
    ? cachedBootstrap.profileSummary.skills.map(String)
    : [];
  const lowerSet = new Set(userSkills.map((s) => s.toLowerCase()));
  const matchedKeywords = [];
  const missingKeywords = [];
  for (const skill of jdSkills) {
    if (lowerSet.has(skill.toLowerCase())) matchedKeywords.push(skill);
    else missingKeywords.push(skill);
  }
  // Without both the posting's skills and the profile's there is nothing to
  // measure, so report no score instead of inventing one.
  if (!jdSkills.length || !userSkills.length) {
    return {
      overallScore: null,
      verdict: '',
      matchedKeywords: [],
      missingKeywords: jdSkills,
      suggestions: [],
      source: 'local-fallback',
      estimate: true,
      label: 'Estimate (offline)',
      reason: userSkills.length
        ? 'This posting lists no skills to compare, and the Linear Jobs ATS score was unavailable.'
        : 'Connect Linear Jobs and add skills to your profile to score this posting.',
    };
  }
  const score = Math.round((matchedKeywords.length / jdSkills.length) * 100);
  return {
    overallScore: Math.max(15, Math.min(98, score)),
    verdict: score >= 75 ? 'strong' : score >= 50 ? 'moderate' : 'stretch',
    matchedKeywords,
    missingKeywords,
    suggestions: missingKeywords.length
      ? [
          `Add concrete bullets demonstrating ${missingKeywords.slice(0, 3).join(', ')} if you have hands-on experience.`,
          'Mirror exact role terminology in your summary and top two experience entries.',
        ]
      : ['Quantify outcomes on your top experience bullets before submitting.'],
    source: 'local-fallback',
    estimate: true,
    label: 'Estimate (offline)',
  };
}

export function deterministicCoverLetter(job = {}, tone = 'confident') {
  const role = job?.title ? `the ${job.title} role` : 'this opportunity';
  const company = job?.company || '';
  const atCompany = company ? ` at ${company}` : '';
  const opener =
    tone === 'concise'
      ? `I am applying for ${role}${atCompany}.`
      : `I am interested in ${role}${atCompany}.`;
  return [
    company ? `Dear ${company} hiring team,` : 'Dear hiring team,',
    '',
    opener,
    '',
    'I would welcome a conversation about the responsibilities and the experience your team is looking for.',
    '',
    'Thank you for your consideration.',
  ].join('\n');
}

export function deriveSkillBuckets(job, cachedBootstrap) {
  const jdSkills = Array.isArray(job?.insights?.skills) ? job.insights.skills.map(String) : [];
  const vaultSkills = Array.isArray(cachedBootstrap?.profileSummary?.skills)
    ? cachedBootstrap.profileSummary.skills.map(String)
    : [];
  const vaultLower = new Set(vaultSkills.map((s) => s.toLowerCase()));
  const matched = [];
  const missing = [];
  for (const skill of jdSkills) {
    if (vaultLower.has(skill.toLowerCase())) matched.push(skill);
    else missing.push(skill);
  }
  for (const vSkill of vaultSkills) {
    if (matched.length >= 16) break;
    if (!matched.some((m) => m.toLowerCase() === vSkill.toLowerCase())) {
      matched.push(vSkill);
    }
  }
  const risks = [];
  if (job?.insights?.policySignals?.sponsorship === 'no') {
    risks.push('no visa sponsorship', 'without sponsorship', 'not sponsor');
  }
  if (job?.insights?.policySignals?.clearance && job.insights.policySignals.clearance !== 'none') {
    risks.push('security clearance', 'ts/sci', 'secret clearance', 'us citizen');
  }
  return { matched: matched.slice(0, 20), missing: missing.slice(0, 14), risks };
}

export function bridgeAiApplyFields(aiApply, cachedBoot) {
  const activeRun = isRecord(aiApply?.active) ? aiApply.active : null;
  const status = isRecord(aiApply?.status) ? aiApply.status : null;
  return {
    aiApply,
    aiApplyEnabled: Boolean(aiApply?.enabled),
    aiApplyEntitled: status ? status.entitled !== false : true,
    aiApplyBusy: Boolean(activeRun),
    aiApplyPermission: typeof aiApply?.permission === 'boolean' ? aiApply.permission : null,
    aiApplyQueued: Math.max(0, Number(status?.queued) || 0),
    aiApplyNeedsUser: Math.max(0, Number(status?.needsUser) || 0),
    aiApplyActiveStep: activeRun?.step ? boundedText(activeRun.step, 120) : null,
    // 'scope' when this connection lacks apply:run (re-pair with AI Apply allowed).
    aiApplyPauseReason: boundedText(aiApply?.pauseReason, 20),
    activeRunTitle: activeRun?.title ? String(activeRun.title) : null,
    applyInboxAddress: cachedBoot?.applyInboxAddress || null,
  };
}

export function sameWorkspaceOrigin(left, right) {
  try {
    const normalize = (value) => {
      const url = new URL(value);
      if (url.hostname === 'www.linearbits.com') url.hostname = 'linearbits.com';
      if (url.hostname === '127.0.0.1') url.hostname = 'localhost';
      return url.origin;
    };
    return normalize(left) === normalize(right);
  } catch {
    return false;
  }
}

// Feed badges are inserted into the page's own DOM, where its scripts can read them. A page may
// only ask about links on its own site, never plant links to other boards to read your history.
export function samePageSiteUrls(urls, pageUrl) {
  let page;
  try {
    page = new URL(String(pageUrl || ''));
  } catch {
    return [];
  }
  const site = (url) => url.hostname.toLowerCase().replace(/^www\./, '');
  return (Array.isArray(urls) ? urls : []).filter((raw) => {
    try {
      const url = new URL(String(raw || ''));
      return url.protocol === page.protocol && site(url) === site(page);
    } catch {
      return false;
    }
  });
}

/** Up to 80 job links that canonicalize (matching server batch-status cap), each as [href as sent, canonical URL]. */
export function batchLookupUrls(urls) {
  return (Array.isArray(urls) ? urls : [])
    .map((u) => [String(u || ''), canonicalizeJobUrl(String(u || ''))])
    .filter(([, canonical]) => canonical)
    .slice(0, 80);
}

/**
 * Callers look a link up by the href they sent: `www.`, a trailing slash or a
 * tracking parameter made the canonical key miss on LinkedIn and Indeed.
 */
export function withSentUrlKeys(statuses, pairs) {
  for (const [raw, canonical] of pairs) {
    if (statuses[canonical] && !statuses[raw]) statuses[raw] = statuses[canonical];
  }
  return statuses;
}

export function escapeOmniboxXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
