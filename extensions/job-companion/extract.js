const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'gh_src', 'lever-source', 'mc_cid', 'mc_eid']);
const SENSITIVE_PARAMS = new Set([
  'access_token',
  'api_key',
  'apikey',
  'auth',
  'authorization',
  'candidate',
  'candidate_id',
  'code',
  'cv',
  'email',
  'id_token',
  'invite_token',
  'jwt',
  'refresh_token',
  'resume',
  'secret',
  'session',
  'session_id',
  'sessionid',
  'signature',
  'token',
]);
// Host-bound tracking params for aggregators. These carry board/search context,
// never the public job identity (LinkedIn currentJobId, Indeed jk), so removing
// them lets two clips of the same posting share one canonical URL.
const LINKEDIN_TRACKING = new Set([
  'refid',
  'trackingid',
  'trk',
  'origin',
  'originaltrackingid',
  'position',
  'pagenum',
  'savedsearchid',
  'eblasttrackingid',
  'ebp',
]);
const INDEED_TRACKING = new Set(['from', 'tk', 'advn', 'vjs', 'xkcb', 'xpse', 'xfps', 'sjdu']);
const GLASSDOOR_TRACKING = new Set(['vt', 'pos', 'guid', 'cs', 'cb', 'joblistingid', 'src', 'ao']);
const ZIPRECRUITER_TRACKING = new Set(['lvk', 'tsid', 'mid', 'jid', 'campaign', 'ref', 'source']);

function removableQueryParam(key, url) {
  const value = key.toLowerCase();
  const host = url.hostname.toLowerCase();
  const publicGreenhouseToken =
    value === 'token' &&
    /(^|\.)(greenhouse\.io|grnh\.se)$/.test(host) &&
    /\/(embed|jobs?)(\/|$)/i.test(url.pathname);
  if (publicGreenhouseToken) return false;
  if (/(^|\.)linkedin\.com$/.test(host)) {
    if (value === 'currentjobid') return false;
    if (LINKEDIN_TRACKING.has(value)) return true;
  }
  if (/(^|\.)indeed\.com$/.test(host)) {
    if (value === 'jk') return false;
    if (INDEED_TRACKING.has(value)) return true;
  }
  if (/(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/.test(host)) {
    if (value === 'jl') return false;
    if (GLASSDOOR_TRACKING.has(value)) return true;
  }
  if (/(^|\.)ziprecruiter\.(com|co\.uk)$/.test(host)) {
    if (value === 'job_id') return false;
    if (ZIPRECRUITER_TRACKING.has(value)) return true;
  }
  return (
    value.startsWith('utm_') ||
    value.includes('token') ||
    TRACKING_PARAMS.has(value) ||
    SENSITIVE_PARAMS.has(value)
  );
}

function cleanText(value, limit = 20000) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function stableHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const APPLY_STEP_SEGMENT =
  /^(?:apply|application|applymanually|autofillwithresume|usemylastapplication)$/i;
const JOB_BOARDS = new Set([
  'linkedin',
  'indeed',
  'glassdoor',
  'ziprecruiter',
  'dice',
  'wellfound',
  'handshake',
]);

function withoutApplySteps(parts) {
  const kept = [...parts];
  while (kept.length > 1 && APPLY_STEP_SEGMENT.test(kept.at(-1))) kept.pop();
  return kept;
}

function trailingLinkedInId(value) {
  return [...String(value || '').matchAll(/\d{4,}/g)].at(-1)?.[0] || '';
}

// Mirrors the server's extensionATSTenant: job-board ids are global, while an
// ATS id is unique only within its tenant (`bamboohr:42` exists at many companies).
function identityTenant(rawUrl, ats) {
  if (!ats || ats === 'generic' || JOB_BOARDS.has(ats)) return '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return '';
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!host || ats === 'workday') return host;
  const board = ats === 'greenhouse' ? String(url.searchParams.get('for') || '').trim() : '';
  if (board) return `${host}/${board.toLowerCase()}`;
  const first = url.pathname.split('/').filter(Boolean)[0];
  if (!first) return host;
  let segment = first;
  try {
    segment = decodeURIComponent(first);
  } catch {
    segment = first;
  }
  return `${host}/${segment.toLowerCase()}`;
}

export function canonicalizeJobUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
    url.hash = '';
    url.username = '';
    url.password = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    for (const key of [...url.searchParams.keys()]) {
      if (removableQueryParam(key, url)) {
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

export function detectAts(rawUrl) {
  let hostname = '';
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return 'generic';
  }
  if (/(^|\.)(greenhouse\.io|grnh\.se)$/.test(hostname)) return 'greenhouse';
  if (/(^|\.)lever\.co$/.test(hostname)) return 'lever';
  if (/(^|\.)(myworkdayjobs\.com|myworkdaysite\.com)$/.test(hostname)) return 'workday';
  if (/(^|\.)ashbyhq\.com$/.test(hostname)) return 'ashby';
  if (/(^|\.)smartrecruiters\.com$/.test(hostname)) return 'smartrecruiters';
  if (/(^|\.)icims\.com$/.test(hostname)) return 'icims';
  if (/(^|\.)taleo\.net$/.test(hostname)) return 'taleo';
  if (/(^|\.)bamboohr\.com$/.test(hostname)) return 'bamboohr';
  if (/(^|\.)workable\.com$/.test(hostname)) return 'workable';
  if (/(^|\.)rippling\.com$/.test(hostname)) return 'rippling';
  if (/(^|\.)gem\.com$/.test(hostname)) return 'gem';
  if (/(^|\.)jobvite\.com$/.test(hostname)) return 'jobvite';
  if (/(^|\.)applytojob\.com$/.test(hostname)) return 'jazzhr';
  if (/(^|\.)recruitee\.com$/.test(hostname)) return 'recruitee';
  if (/(^|\.)personio\.(de|com)$/.test(hostname)) return 'personio';
  if (/(^|\.)pinpointhq\.com$/.test(hostname)) return 'pinpoint';
  if (/(^|\.)dover\.(com|io)$/.test(hostname)) return 'dover';
  if (/(^|\.)breezy\.hr$/.test(hostname)) return 'breezy';
  if (/(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu))$/.test(hostname)) return 'successfactors';
  if (/(^|\.)eightfold\.ai$/.test(hostname)) return 'eightfold';
  if (/(^|\.)oraclecloud\.com$/.test(hostname)) return 'oraclecloud';
  if (/(^|\.)linkedin\.com$/.test(hostname)) return 'linkedin';
  if (/(^|\.)indeed\.com$/.test(hostname)) return 'indeed';
  if (/(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/.test(hostname)) return 'glassdoor';
  if (/(^|\.)ziprecruiter\.(com|co\.uk)$/.test(hostname)) return 'ziprecruiter';
  if (/(^|\.)dice\.com$/.test(hostname)) return 'dice';
  if (/(^|\.)(wellfound|angel)\.co(m)?$/.test(hostname)) return 'wellfound';
  if (/(^|\.)joinhandshake\.com$/.test(hostname)) return 'handshake';
  return 'generic';
}

export function deriveAtsIdentity(rawUrl) {
  const canonicalUrl = canonicalizeJobUrl(rawUrl);
  let url;
  try {
    url = new URL(canonicalUrl);
  } catch {
    return { ats: 'generic', externalId: '' };
  }
  const ats = detectAts(canonicalUrl);
  const parts = url.pathname.split('/').filter(Boolean);
  let externalId = '';
  if (ats === 'greenhouse') {
    externalId =
      url.searchParams.get('gh_jid') ||
      url.searchParams.get('token') ||
      parts.at(-1)?.match(/[a-z0-9-]+/i)?.[0] ||
      '';
  }
  if (ats === 'lever' || ats === 'ashby') externalId = withoutApplySteps(parts).at(-1) || '';
  if (ats === 'smartrecruiters')
    externalId = parts.findLast?.((part) => /\d/.test(part)) || parts.at(-1) || '';
  if (ats === 'workday') {
    const slug = withoutApplySteps(parts).at(-1) || '';
    externalId =
      url.searchParams.get('jobId') ||
      url.searchParams.get('requisitionId') ||
      slug.match(/(?:^|[_-])([a-z]{1,6}-?\d{3,})$/i)?.[1] ||
      slug;
  }
  if (ats === 'icims') {
    const jobsIdx = parts.indexOf('jobs');
    externalId =
      (jobsIdx >= 0 ? parts[jobsIdx + 1] : '') ||
      url.searchParams.get('jobId') ||
      parts.findLast?.((part) => /^\d+$/.test(part)) ||
      parts.at(-1) ||
      '';
  }
  if (ats === 'taleo') {
    externalId =
      url.searchParams.get('job') ||
      url.searchParams.get('rid') ||
      parts.findLast?.((part) => /\d{3,}/.test(part)) ||
      parts.at(-1) ||
      '';
  }
  if (ats === 'bamboohr') {
    const jobsIdx = parts.indexOf('careers');
    externalId = (jobsIdx >= 0 ? parts[jobsIdx + 1] : parts.at(-1)) || '';
  }
  if (ats === 'jazzhr') {
    const applyIdx = parts.findIndex((part) => /^apply$/i.test(part));
    externalId = (applyIdx >= 0 ? parts[applyIdx + 1] : parts.at(-1)) || '';
  }
  if (
    [
      'workable',
      'rippling',
      'gem',
      'jobvite',
      'recruitee',
      'personio',
      'pinpoint',
      'dover',
      'breezy',
      'successfactors',
      'eightfold',
      'oraclecloud',
    ].includes(ats)
  ) {
    const cleanParts = parts.filter(
      (part) => !/^(apply|c|o|j|jobs|job|positions|openings|postings|careers)$/i.test(part),
    );
    externalId =
      url.searchParams.get('jobReqId') ||
      url.searchParams.get('jobId') ||
      cleanParts.at(-1) ||
      parts.at(-1) ||
      '';
  }
  if (ats === 'linkedin') {
    externalId = url.searchParams.get('currentJobId') || '';
    if (!externalId) {
      const viewIndex = parts.indexOf('view');
      externalId = (viewIndex >= 0 ? parts[viewIndex + 1] : parts.at(-1)) || '';
    }
    externalId = trailingLinkedInId(externalId);
  }
  if (ats === 'indeed') {
    externalId = url.searchParams.get('jk') || url.searchParams.get('vjk') || '';
  }
  if (ats === 'glassdoor') {
    externalId =
      url.searchParams.get('jl') ||
      url.searchParams.get('jobListingId') ||
      parts.at(-1)?.match(/(\d{6,})/)?.[1] ||
      '';
  }
  if (ats === 'ziprecruiter') {
    externalId =
      url.searchParams.get('job_id') || parts.at(-1)?.match(/([a-zA-Z0-9_-]{8,})/)?.[1] || '';
  }
  if (ats === 'dice') {
    externalId = parts.at(-1)?.match(/([a-zA-Z0-9-]{8,})/)?.[1] || parts.at(-1) || '';
  }
  if (ats === 'wellfound') {
    externalId = parts.at(-1)?.match(/(\d{5,})/)?.[1] || parts.at(-1) || '';
  }
  if (ats === 'handshake') {
    const jobsIdx = parts.indexOf('jobs');
    externalId = (jobsIdx >= 0 ? parts[jobsIdx + 1] : parts.at(-1)) || '';
  }
  return { ats, externalId };
}

export function fingerprintJob(job) {
  const canonicalUrl = canonicalizeJobUrl(job?.canonicalUrl || job?.url || '');
  const { ats, externalId } = deriveAtsIdentity(canonicalUrl);
  if (ats !== 'generic' && externalId) {
    return [ats, identityTenant(canonicalUrl, ats), externalId.toLowerCase()]
      .filter(Boolean)
      .join(':');
  }
  const identity = [canonicalUrl, cleanText(job?.company, 200), cleanText(job?.title, 200)]
    .join('|')
    .toLowerCase();
  return `url:${stableHash(identity)}`;
}

/**
 * This function is injected with scripting.executeScript, so every helper it
 * uses is deliberately defined inside the function body.
 */
export function extractJobPage(href, suppliedDocument) {
  const doc = suppliedDocument || document;
  const pageUrl = href || (typeof location !== 'undefined' ? location.href : '');
  const text = (value, limit = 20000) =>
    String(value || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit);
  const hash = (value) => {
    let result = 0x811c9dc5;
    for (const char of String(value || '')) {
      result ^= char.charCodeAt(0);
      result = Math.imul(result, 0x01000193);
    }
    return (result >>> 0).toString(36);
  };
  const tracking = new Set(['fbclid', 'gclid', 'gh_src', 'lever-source', 'mc_cid', 'mc_eid']);
  const sensitive = new Set([
    'access_token',
    'api_key',
    'apikey',
    'auth',
    'authorization',
    'candidate',
    'candidate_id',
    'code',
    'cv',
    'email',
    'id_token',
    'invite_token',
    'jwt',
    'refresh_token',
    'resume',
    'secret',
    'session',
    'session_id',
    'sessionid',
    'signature',
    'token',
  ]);
  const linkedinTracking = new Set([
    'refid',
    'trackingid',
    'trk',
    'origin',
    'originaltrackingid',
    'position',
    'pagenum',
    'savedsearchid',
    'eblasttrackingid',
    'ebp',
  ]);
  const indeedTracking = new Set(['from', 'tk', 'advn', 'vjs', 'xkcb', 'xpse', 'xfps', 'sjdu']);
  const glassdoorTracking = new Set(['vt', 'pos', 'guid', 'cs', 'cb', 'joblistingid', 'src', 'ao']);
  const ziprecruiterTracking = new Set(['lvk', 'tsid', 'mid', 'jid', 'campaign', 'ref', 'source']);
  const canonical = (raw) => {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
      url.hash = '';
      url.username = '';
      url.password = '';
      url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
      const host = url.hostname;
      const isLinkedIn = /(^|\.)linkedin\.com$/.test(host);
      const isIndeed = /(^|\.)indeed\.com$/.test(host);
      const isGlassdoor = /(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/.test(host);
      const isZipRecruiter = /(^|\.)ziprecruiter\.(com|co\.uk)$/.test(host);
      for (const key of [...url.searchParams.keys()]) {
        const lower = key.toLowerCase();
        const publicGreenhouseToken =
          lower === 'token' &&
          /(^|\.)(greenhouse\.io|grnh\.se)$/.test(host) &&
          /\/(embed|jobs?)(\/|$)/i.test(url.pathname);
        if (publicGreenhouseToken) continue;
        if (isLinkedIn && lower === 'currentjobid') continue;
        if (isIndeed && lower === 'jk') continue;
        if (isGlassdoor && lower === 'jl') continue;
        if (isZipRecruiter && lower === 'job_id') continue;
        const aggregatorTracking =
          (isLinkedIn && linkedinTracking.has(lower)) ||
          (isIndeed && indeedTracking.has(lower)) ||
          (isGlassdoor && glassdoorTracking.has(lower)) ||
          (isZipRecruiter && ziprecruiterTracking.has(lower));
        if (
          aggregatorTracking ||
          lower.startsWith('utm_') ||
          lower.includes('token') ||
          tracking.has(lower) ||
          sensitive.has(lower)
        )
          url.searchParams.delete(key);
      }
      url.searchParams.sort();
      url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return url.toString();
    } catch {
      return '';
    }
  };
  const atsFor = (raw) => {
    let hostname = '';
    try {
      hostname = new URL(raw).hostname.toLowerCase();
    } catch {
      return 'generic';
    }
    if (/(^|\.)(greenhouse\.io|grnh\.se)$/.test(hostname)) return 'greenhouse';
    if (/(^|\.)lever\.co$/.test(hostname)) return 'lever';
    if (/(^|\.)(myworkdayjobs\.com|myworkdaysite\.com)$/.test(hostname)) return 'workday';
    if (/(^|\.)ashbyhq\.com$/.test(hostname)) return 'ashby';
    if (/(^|\.)smartrecruiters\.com$/.test(hostname)) return 'smartrecruiters';
    if (/(^|\.)icims\.com$/.test(hostname)) return 'icims';
    if (/(^|\.)taleo\.net$/.test(hostname)) return 'taleo';
    if (/(^|\.)bamboohr\.com$/.test(hostname)) return 'bamboohr';
    if (/(^|\.)workable\.com$/.test(hostname)) return 'workable';
    if (/(^|\.)rippling\.com$/.test(hostname)) return 'rippling';
    if (/(^|\.)gem\.com$/.test(hostname)) return 'gem';
    if (/(^|\.)jobvite\.com$/.test(hostname)) return 'jobvite';
    if (/(^|\.)applytojob\.com$/.test(hostname)) return 'jazzhr';
    if (/(^|\.)recruitee\.com$/.test(hostname)) return 'recruitee';
    if (/(^|\.)personio\.(de|com)$/.test(hostname)) return 'personio';
    if (/(^|\.)pinpointhq\.com$/.test(hostname)) return 'pinpoint';
    if (/(^|\.)dover\.(com|io)$/.test(hostname)) return 'dover';
    if (/(^|\.)breezy\.hr$/.test(hostname)) return 'breezy';
    if (/(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu))$/.test(hostname)) return 'successfactors';
    if (/(^|\.)eightfold\.ai$/.test(hostname)) return 'eightfold';
    if (/(^|\.)oraclecloud\.com$/.test(hostname)) return 'oraclecloud';
    if (/(^|\.)linkedin\.com$/.test(hostname)) return 'linkedin';
    if (/(^|\.)indeed\.com$/.test(hostname)) return 'indeed';
    if (/(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/.test(hostname)) return 'glassdoor';
    if (/(^|\.)ziprecruiter\.(com|co\.uk)$/.test(hostname)) return 'ziprecruiter';
    if (/(^|\.)dice\.com$/.test(hostname)) return 'dice';
    if (/(^|\.)(wellfound|angel)\.co(m)?$/.test(hostname)) return 'wellfound';
    if (/(^|\.)joinhandshake\.com$/.test(hostname)) return 'handshake';
    return 'generic';
  };
  const atsIdentity = (raw) => {
    const cleanUrl = canonical(raw);
    const provider = atsFor(cleanUrl);
    if (provider === 'generic') return { ats: 'generic', externalId: '' };
    let identityUrl;
    try {
      identityUrl = new URL(cleanUrl);
    } catch {
      return { ats: provider, externalId: '' };
    }
    const parts = identityUrl.pathname.split('/').filter(Boolean);
    const slug = parts.at(-1) || '';
    const query = identityUrl.searchParams;
    const jobParts = [...parts];
    while (
      jobParts.length > 1 &&
      /^(?:apply|application|applymanually|autofillwithresume|usemylastapplication)$/i.test(
        jobParts.at(-1),
      )
    )
      jobParts.pop();
    const jobSlug = jobParts.at(-1) || '';
    let id = '';
    if (provider === 'greenhouse') {
      id = query.get('gh_jid') || query.get('token') || slug.match(/[a-z0-9-]+/i)?.[0] || '';
    } else if (provider === 'lever' || provider === 'ashby') {
      id = jobSlug;
    } else if (provider === 'smartrecruiters') {
      id = parts.findLast?.((part) => /\d/.test(part)) || slug;
    } else if (provider === 'workday') {
      id =
        query.get('jobId') ||
        query.get('requisitionId') ||
        jobSlug.match(/(?:^|[_-])([a-z]{1,6}-?\d{3,})$/i)?.[1] ||
        jobSlug;
    } else if (provider === 'icims') {
      const jobsIdx = parts.indexOf('jobs');
      id =
        (jobsIdx >= 0 ? parts[jobsIdx + 1] : '') ||
        query.get('jobId') ||
        parts.findLast?.((part) => /^\d+$/.test(part)) ||
        slug;
    } else if (provider === 'taleo') {
      id =
        query.get('job') ||
        query.get('rid') ||
        parts.findLast?.((part) => /\d{3,}/.test(part)) ||
        slug;
    } else if (provider === 'bamboohr') {
      const jobsIdx = parts.indexOf('careers');
      id = (jobsIdx >= 0 ? parts[jobsIdx + 1] : slug) || '';
    } else if (provider === 'jazzhr') {
      const applyIdx = parts.findIndex((part) => /^apply$/i.test(part));
      id = (applyIdx >= 0 ? parts[applyIdx + 1] : slug) || '';
    } else if (
      [
        'workable',
        'rippling',
        'gem',
        'jobvite',
        'recruitee',
        'personio',
        'pinpoint',
        'dover',
        'breezy',
        'successfactors',
        'eightfold',
        'oraclecloud',
      ].includes(provider)
    ) {
      const cleanParts = parts.filter(
        (part) => !/^(apply|c|o|j|jobs|job|positions|openings|postings|careers)$/i.test(part),
      );
      id = query.get('jobReqId') || query.get('jobId') || cleanParts.at(-1) || slug;
    } else if (provider === 'linkedin') {
      id = query.get('currentJobId') || '';
      if (!id) {
        const viewIndex = parts.indexOf('view');
        id = (viewIndex >= 0 ? parts[viewIndex + 1] : slug) || '';
      }
      id = [...id.matchAll(/\d{4,}/g)].at(-1)?.[0] || id;
    } else if (provider === 'indeed') {
      id = query.get('jk') || query.get('vjk') || '';
    } else if (provider === 'glassdoor') {
      id = query.get('jl') || query.get('jobListingId') || slug.match(/(\d{6,})/)?.[1] || '';
    } else if (provider === 'ziprecruiter') {
      id = query.get('job_id') || slug.match(/([a-zA-Z0-9_-]{8,})/)?.[1] || '';
    } else if (provider === 'dice') {
      id = slug.match(/([a-zA-Z0-9-]{8,})/)?.[1] || slug || '';
    } else if (provider === 'wellfound') {
      id = slug.match(/(\d{5,})/)?.[1] || slug || '';
    } else if (provider === 'handshake') {
      const jobsIdx = parts.indexOf('jobs');
      id = (jobsIdx >= 0 ? parts[jobsIdx + 1] : slug) || '';
    }
    return { ats: provider, externalId: id };
  };
  const jobBoards = [
    'linkedin',
    'indeed',
    'glassdoor',
    'ziprecruiter',
    'dice',
    'wellfound',
    'handshake',
  ];
  const identityTenant = (raw, provider) => {
    if (!provider || provider === 'generic' || jobBoards.includes(provider)) return '';
    let url;
    try {
      url = new URL(raw);
    } catch {
      return '';
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || provider === 'workday') return host;
    const board =
      provider === 'greenhouse' ? String(url.searchParams.get('for') || '').trim() : '';
    if (board) return `${host}/${board.toLowerCase()}`;
    const first = url.pathname.split('/').filter(Boolean)[0];
    if (!first) return host;
    let segment = first;
    try {
      segment = decodeURIComponent(first);
    } catch {
      segment = first;
    }
    return `${host}/${segment.toLowerCase()}`;
  };
  const queryText = (selectors) => {
    for (const selector of selectors) {
      let element = null;
      try {
        element = doc.querySelector(selector);
      } catch {
        continue;
      }
      const value = text(
        element?.content || element?.textContent || element?.getAttribute?.('content'),
      );
      if (value) return value;
    }
    return '';
  };
  const queryValue = (selectors, attributes = []) => {
    if (linkedinPostMode) return '';
    for (const selector of selectors) {
      let element = null;
      try {
        element = doc.querySelector(selector);
      } catch {
        continue;
      }
      if (!element) continue;
      if (element.closest?.('form')) continue;
      for (const attribute of attributes) {
        const value = text(element.getAttribute?.(attribute), 1000);
        if (value) return value;
      }
      const value = text(element.content || element.textContent, 1000);
      if (value) return value;
    }
    return '';
  };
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
      /(?:\bper\s+|\/\s*)(?:year|yr|annum)\b|\byearly\b/.test(raw)
    )
      return 'year';
    if (
      /^(?:hour|hourly|hr|h)$/.test(raw) ||
      /(?:\bper\s+|\/\s*)(?:hour|hr)\b|\bhourly\b/.test(raw)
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
    const amount = '(\\d[\\d,.]*(?:\\s*[km](?![a-z]))?)'; // k/m only as a suffix: not the "m" of "monthly" or "MXN"
    const range = display.match(
      new RegExp(
        `${amount}\\s*(?:[$€£¥₹]\\s*)?(?:\\/\\s*(?:yr|year|hr|hour|mo|month|wk|week)\\b\\.?)?\\s*(?:-|–|—|to)\\s*(?:(?:USD|CAD|EUR|GBP|AUD|NZD|CHF|JPY|INR)\\s*|[$€£¥₹]\\s*)?${amount}`,
        'i',
      ),
    );
    const textNumber = (raw) => salaryNumber(/^\d{1,3}(?:\.\d{3})+$/.test(raw) ? raw.replace(/\./g, '') : raw); // "€50.000" is 50,000
    const firstNumber = textNumber(display.match(new RegExp(amount, 'i'))?.[1]);
    if (range) {
      let lower = textNumber(range[1]);
      const upper = textNumber(range[2]);
      // "$180-220K": the suffix on the upper bound applies to a bare lower bound.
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
    const currency = salaryCurrency(baseSalary.currency || fallbackCurrency);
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
  // The legacy `salary` string predates `insights.salary`; only primitives may reach it,
  // otherwise a schema.org QuantitativeValue stringifies to "[object Object]".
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
  const jobPostings = [];
  for (const script of doc.querySelectorAll?.('script[type="application/ld+json"]') || []) {
    try {
      collectJobPostings(JSON.parse(script.textContent || 'null'), jobPostings);
    } catch {
      // Invalid third-party JSON-LD must not block DOM extraction.
    }
  }
  // Listing and "similar jobs" pages carry several postings: the one whose URL is
  // this page wins; one whose URL is another page of this site ranks last.
  const pageCanonical = canonical(pageUrl);
  const pageIdentity = atsIdentity(pageCanonical);
  const hostOf = (raw) => {
    try {
      return new URL(raw).hostname;
    } catch {
      return '';
    }
  };
  const postingFit = (candidate) => {
    const candidateUrl = canonical(candidate?.url);
    if (!candidateUrl) return 1;
    if (candidateUrl === pageCanonical) return 3;
    const identity = atsIdentity(candidateUrl);
    const sameJob =
      identity.ats !== 'generic' &&
      identity.ats === pageIdentity.ats &&
      Boolean(identity.externalId) &&
      identity.externalId.toLowerCase() === pageIdentity.externalId.toLowerCase();
    if (sameJob) return 2;
    return hostOf(candidateUrl) === hostOf(pageCanonical) ? 0 : 1;
  };
  let posting = null;
  let postingScore = -1;
  for (const candidate of jobPostings) {
    const score = postingFit(candidate);
    if (score > postingScore) {
      posting = candidate;
      postingScore = score;
    }
  }
  // LinkedIn job-page hardening and hiring-post mode. LinkedIn's DOM churns, so
  // every lookup is guarded and post analysis is scoped to a single update.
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
      .replace(/ /g, ' ')
      .replace(/hashtag\s*#/gi, '#')
      .split('\n')
      .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s*(?:…|\.{3})\s*(?:see\s+)?more$/i, '')
      .trim()
      .slice(0, limit);
  // Line-preserving text: <br> and block elements become newlines; screen-reader
  // duplicates (.visually-hidden), buttons and media are skipped.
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
  const profileUrl = (raw) => {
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
  let pageLocation = null;
  try {
    pageLocation = new URL(pageUrl);
  } catch {
    pageLocation = null;
  }
  const pageHost = String(pageLocation?.hostname || '')
    .toLowerCase()
    .replace(/^www\./, '');
  let pagePath = String(pageLocation?.pathname || '');
  try {
    pagePath = decodeURIComponent(pagePath);
  } catch {
    // Keep the encoded path.
  }
  const onLinkedIn = /(^|\.)linkedin\.com$/.test(pageHost);
  const linkedinPermalink = onLinkedIn && /^\/(?:posts\/|feed\/update\/)/i.test(pagePath);
  const linkedinPostMode =
    linkedinPermalink ||
    (onLinkedIn &&
      /^\/(?:feed(?:\/|$)|search\/results\/content|company\/[^/]+\/posts|in\/[^/]+\/recent-activity)/i.test(
        pagePath,
      ));
  const linkedinJobPage =
    onLinkedIn &&
    !linkedinPostMode &&
    (/^\/jobs(?:\/|$)/i.test(pagePath) || Boolean(pageLocation?.searchParams?.get('currentJobId')));
  if (linkedinPostMode) posting = null;
  const urnPattern = /urn:li:(activity|share|ugcPost):(\d{6,})/i;
  const pathUrnMatch =
    pagePath.match(urnPattern) || pagePath.match(/-(activity|ugcPost|share)-(\d{6,})/i);
  const pathUrn =
    linkedinPermalink && pathUrnMatch ? `urn:li:${pathUrnMatch[1]}:${pathUrnMatch[2]}` : '';
  const urnOf = (element) => {
    const read = (node) => {
      for (const attribute of ['data-urn', 'data-id', 'data-activity-urn', 'data-entity-urn']) {
        const match = String(node?.getAttribute?.(attribute) || '').match(urnPattern);
        if (match) return `urn:li:${match[1]}:${match[2]}`;
      }
      return '';
    };
    const own =
      read(element) ||
      read(
        queryOne(
          element,
          '[data-urn*="urn:li:activity"], [data-urn*="urn:li:share"], [data-urn*="urn:li:ugcPost"], [data-activity-urn]',
        ),
      );
    if (own) return own;
    for (const anchor of queryAll(element, 'a[href*="/feed/update/"], a[href*="/posts/"]').slice(
      0,
      8,
    )) {
      let href = String(anchor.getAttribute?.('href') || anchor.href || '');
      try {
        href = decodeURIComponent(href);
      } catch {
        // Keep the raw href.
      }
      const match = href.match(urnPattern) || href.match(/-(activity|ugcPost|share)-(\d{6,})/i);
      if (match) return `urn:li:${match[1]}:${match[2]}`;
    }
    return '';
  };
  const analyzeLinkedInPost = (container, selectionText = '') => {
    const commentScope =
      '.comments-comments-list, .comments-comment-item, .comments-comment-entity, .comments-container, .feed-shared-update-v2__comments-container, .comments-comment-list__container';
    const inComments = (element) => {
      try {
        return Boolean(element?.closest?.(commentScope));
      } catch {
        return false;
      }
    };
    const within = (parent, child) => {
      try {
        return parent === child || Boolean(parent?.contains?.(child));
      } catch {
        return false;
      }
    };
    const root = container === doc ? doc.body || doc : container;
    const textNodes = [];
    for (const selector of [
      '.update-components-text',
      '.feed-shared-inline-show-more-text',
      '.feed-shared-update-v2__description',
      '.feed-shared-update-v2__commentary',
      '[data-test-id="main-feed-activity-card__commentary"]',
      '.attributed-text-segment-list__content',
    ]) {
      for (const element of queryAll(root, selector)) {
        if (textNodes.length >= 4 || inComments(element)) continue;
        if (textNodes.some((node) => within(node, element))) continue;
        for (let index = textNodes.length - 1; index >= 0; index -= 1) {
          if (within(element, textNodes[index])) textNodes.splice(index, 1);
        }
        textNodes.push(element);
      }
    }
    let body = tidyLines(
      textNodes
        .map((node) => richText(node))
        .filter(Boolean)
        .join('\n\n'),
    );
    if (!body) body = richText(root);
    if (!body && linkedinPermalink)
      body = tidyLines(queryText(['meta[property="og:description"]', 'meta[name="description"]']));

    const actorTitle =
      queryOne(root, '.update-components-actor__title') ||
      queryOne(root, '.update-components-actor__name') ||
      queryOne(root, '.feed-shared-actor__name') ||
      queryOne(root, '.update-components-actor__single-line-truncate');
    const actorLink =
      [
        'a.update-components-actor__meta-link',
        '.update-components-actor__container a[href*="/in/"]',
        '.update-components-actor__container a[href*="/company/"]',
        'a.update-components-actor__image',
        '.update-components-actor a[href*="/in/"]',
        '.update-components-actor a[href*="/company/"]',
        '[data-test-id="main-feed-activity-card__entity-lockup"] a[href]',
        '.feed-shared-actor a[href]',
      ]
        .map((selector) => queryOne(root, selector))
        .find(Boolean) ||
      queryAll(root, 'a[href*="/in/"], a[href*="/company/"]').find(
        (anchor) =>
          !inComments(anchor) &&
          !textNodes.some((node) => within(node, anchor)) &&
          !anchor.closest?.('.update-components-header'),
      ) ||
      null;
    const authorUrl = profileUrl(actorLink?.getAttribute?.('href') || actorLink?.href || '');
    const authorIsCompany = /\/(?:company|showcase|school)\//i.test(authorUrl);
    const author =
      personName(richText(actorTitle, 300)) ||
      personName(richText(actorLink, 300).split('\n')[0]) ||
      personName(actorLink?.getAttribute?.('aria-label'));
    const authorHeadline = text(
      richText(
        queryOne(root, '.update-components-actor__description') ||
          queryOne(root, '.feed-shared-actor__description'),
        300,
      ).replace(/\n+/g, ' '),
      160,
    );
    const agoRaw = text(
      richText(
        queryOne(root, '.update-components-actor__sub-description') ||
          queryOne(root, '.feed-shared-actor__sub-description') ||
          queryOne(root, 'time'),
        160,
      ).replace(/\n+/g, ' '),
      160,
    );
    const postedAgo = text(agoRaw.split(/\s*[•·]\s*/)[0], 40);

    const links = [];
    const atsUrls = [];
    const jobCards = [];
    const mentions = [];
    const companyMentions = [];
    const emails = [];
    const addEmail = (raw) => {
      const email = text(raw, 140).toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !emails.includes(email) && emails.length < 3)
        emails.push(email);
    };
    const pushAts = (realUrl, shortUrl = '', truncated = false) => {
      const provider = atsFor(realUrl);
      if (provider === 'generic' || provider === 'linkedin' || provider === 'indeed') return;
      const key = canonical(realUrl);
      if (!key || atsUrls.some((item) => canonical(item.url) === key)) return;
      atsUrls.push({ url: realUrl, shortUrl, truncated });
    };
    const jobCardFrom = (anchor, id) => {
      const card =
        anchor.closest?.(
          '.update-components-entity, .feed-shared-job-card, .update-components-job, .feed-shared-entity, .job-card-container, .update-components-article, [data-job-id]',
        ) || anchor;
      const firstLine = (element) => text(richText(element, 400).split('\n')[0], 160);
      let cardTitle =
        firstLine(
          queryOne(
            card,
            '[class*="entity__title"], [class*="job-card__title"], [class*="__title"], h3, h2, strong',
          ),
        ) ||
        text(anchor.getAttribute?.('aria-label'), 160) ||
        firstLine(anchor);
      if (/https?:|www\.|linkedin\.com|^lnkd\.in/i.test(cardTitle)) cardTitle = '';
      const subtitle = text(
        richText(
          queryOne(card, '[class*="entity__subtitle"], [class*="__subtitle"], [class*="company"]'),
          300,
        ).replace(/\n+/g, ' '),
        200,
      );
      const caption = text(
        richText(
          queryOne(
            card,
            '[class*="entity__description"], [class*="__caption"], [class*="location"]',
          ),
          300,
        ).replace(/\n+/g, ' '),
        160,
      );
      const [companyPart = '', ...rest] = subtitle.split(/\s*[·•]\s*/);
      return {
        id,
        url: `https://www.linkedin.com/jobs/view/${id}`,
        title: cardTitle,
        company: text(companyPart, 120),
        location: text(rest.join(' · ') || caption, 120),
      };
    };
    for (const anchor of queryAll(root, 'a[href]').slice(0, 150)) {
      if (inComments(anchor)) continue;
      const rawHref = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
      if (!rawHref) continue;
      const label = text(anchor.textContent || anchor.getAttribute?.('aria-label'), 200);
      if (/^mailto:/i.test(rawHref)) {
        addEmail(rawHref.replace(/^mailto:/i, '').split('?')[0]);
        continue;
      }
      let resolved = null;
      try {
        resolved = new URL(rawHref, pageUrl);
      } catch {
        continue;
      }
      if (!/^https?:$/.test(resolved.protocol)) continue;
      const host = resolved.hostname.toLowerCase().replace(/^www\./, '');
      const inText = textNodes.some((node) => within(node, anchor));
      let realUrl = '';
      let truncated = false;
      if (/(^|\.)linkedin\.com$/.test(host)) {
        const path = resolved.pathname;
        if (/^\/(?:redir\/redirect|safety\/go)\/?$/i.test(path)) {
          const target = resolved.searchParams.get('url') || '';
          if (/^https?:\/\//i.test(target)) realUrl = target;
        } else {
          const jobId =
            path.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})(?:\/|$)/i)?.[1] ||
            (/^\/jobs\//i.test(path) ? resolved.searchParams.get('currentJobId') || '' : '');
          if (jobId) {
            if (!jobCards.some((card) => card.id === jobId) && jobCards.length < 5)
              jobCards.push(jobCardFrom(anchor, jobId));
          } else if (inText && /^\/in\//i.test(path)) {
            const url = profileUrl(resolved.href);
            if (url && url !== authorUrl && !mentions.some((item) => item.url === url))
              mentions.push({ name: personName(label), url });
          } else if (inText && /^\/company\//i.test(path) && personName(label)) {
            companyMentions.push(personName(label));
          }
          continue;
        }
      } else if (host === 'lnkd.in') {
        const recovered = recoverUrl(label);
        if (recovered) {
          realUrl = recovered.url;
          truncated = recovered.truncated;
        }
      } else {
        realUrl = resolved.href;
      }
      const shown = host === 'lnkd.in' ? resolved.href : realUrl;
      if (shown && links.length < 10 && !links.some((item) => item.url === shown)) {
        links.push({
          url: shown,
          label: text(label, 120),
          ats: atsFor(realUrl || resolved.href),
          resolvedUrl: realUrl,
          truncated,
        });
      }
      if (realUrl) pushAts(realUrl, host === 'lnkd.in' ? resolved.href : '', truncated);
    }
    const atsUrlPattern =
      /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:greenhouse\.io|grnh\.se|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|workable\.com|rippling\.com|jobvite\.com|recruitee\.com|breezy\.hr|bamboohr\.com|applytojob\.com|icims\.com|pinpointhq\.com|dover\.com|gem\.com|personio\.(?:de|com)|eightfold\.ai|successfactors\.(?:com|eu)|taleo\.net)\/[^\s<>"'()[\]{}]*/gi;
    for (const match of body.matchAll(atsUrlPattern)) {
      if (atsUrls.length >= 6) break;
      const recovered = recoverUrl(match[0]);
      if (recovered) pushAts(recovered.url, '', recovered.truncated);
    }
    for (const match of body.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])
      addEmail(match);
    const hashtags = [];
    for (const tag of body.match(/#[\p{L}\p{N}_]{2,40}/gu) || []) {
      if (
        !hashtags.some((item) => item.toLowerCase() === tag.toLowerCase()) &&
        hashtags.length < 10
      )
        hashtags.push(tag);
    }

    const roles = [];
    const addRole = (value, verbatim = false) => {
      const role = verbatim ? text(value, 120) : tidyRole(value);
      if (!role || /https?:|www\.|linkedin\.com/i.test(role)) return;
      if (!roles.some((item) => item.toLowerCase() === role.toLowerCase())) roles.push(role);
    };
    if (selectionText && selectionText.length <= 90) addRole(selectionText);
    for (const card of jobCards) if (card.title) addRole(card.title, true);
    for (const piece of roleCaptures(body)) addRole(piece);
    for (const line of body.split('\n').slice(0, 60)) {
      const role = tidyRole(line);
      if (!role) continue;
      const bullet = /^\s*(?:[-*•▪◦●►→>]|\p{Extended_Pictographic}|\d{1,2}[.)]\s)/u.test(line);
      const core = line
        .replace(/^[^\p{L}\p{N}]+/u, '')
        .replace(/\(.*?\)/g, '')
        .trim();
      if (bullet || role.length >= core.length * 0.5) addRole(role);
    }

    const companyToken = "[A-Z0-9][\\w&'’+.-]*";
    const cleanCompany = (value) => {
      const candidate = text(value, 120)
        .replace(/^[@\s]+/, '')
        .replace(/['’]s$/i, '')
        .replace(/[\s.,!:;)\]]+$/, '')
        .trim();
      if (!candidate || candidate.length > 80 || candidate.split(/\s+/).length > 6) return '';
      if (
        /^(?:we|i|he|she|they|it|team|my|our|this|that|who|everyone|someone|anyone|hiring|now|currently|us|you|the|a|an|and|linkedin|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(
          candidate,
        )
      )
        return '';
      if (!authorIsCompany && author && candidate.toLowerCase() === author.toLowerCase()) return '';
      return candidate;
    };
    let textCompany = '';
    for (const match of body.matchAll(
      new RegExp(
        `(?:^|[\\s(@])(${companyToken}(?:\\s+(?:${companyToken}|&|of))*?)\\s+(?:is|are)\\s+(?:now\\s+|actively\\s+|currently\\s+)?hiring\\b`,
        'gm',
      ),
    )) {
      textCompany = cleanCompany(match[1]);
      if (textCompany) break;
    }
    if (!textCompany) textCompany = companyMentions.map(cleanCompany).find(Boolean) || '';
    if (!textCompany) {
      const hiringSentences = body
        .split(/\n|(?<=[.!?])\s+/)
        .filter((sentence) =>
          /\bhiring\b|\bjoin\b|\blooking\s+for\b|\bopen\s+roles?\b/i.test(sentence),
        )
        .slice(0, 6);
      for (const sentence of hiringSentences) {
        const match = sentence.match(
          new RegExp(`(?:\\bat\\s+|@\\s?)(${companyToken}(?:\\s+${companyToken}){0,3})`),
        );
        textCompany = cleanCompany(match?.[1]);
        if (textCompany) break;
      }
    }
    const headlineCompany = cleanCompany(
      authorHeadline.match(/(?:\bat\s+|@\s*)([^|•·,;()\n]+?)(?=\s*(?:[|•·,;(]|\s[-–—]\s|$))/i)?.[1],
    );
    const tenantCompany = atsUrls.map((item) => atsTenant(item.url)).find(Boolean) || '';
    const company =
      jobCards.find((card) => card.company)?.company ||
      textCompany ||
      (authorIsCompany ? author : '') ||
      tenantCompany ||
      headlineCompany ||
      '';

    const techWords =
      /\b(?:python|java|go|golang|rust|kotlin|swift|react|node|typescript|javascript|ruby|scala|php|sql|aws|gcp|azure|kubernetes)\b/i;
    const placeCandidates = [
      body.match(/📍\s*([^\n]{2,80})/u)?.[1],
      body.match(/\blocation\s*[:\-–—]\s*([^\n]{2,80})/i)?.[1],
      body.match(/\bbased\s+(?:in|out\s+of)\s+([A-Z][\w '’-]*(?:,\s*[A-Z][\w '’-]*)?)/)?.[1],
      body.match(
        /\bin\s+([A-Z][a-zA-Z.'’-]+(?:\s+[A-Z][a-zA-Z.'’-]+){0,2},\s*(?:[A-Z]{2}\b|[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?))/,
      )?.[1],
    ];
    const place =
      placeCandidates
        .map((candidate) =>
          text(candidate, 80)
            .split(/\s+[|•·]\s+|\s+[-–—]\s+|\.(?:\s|$)|\s+(?:https?:\/\/|www\.)/)[0]
            .replace(/[.!;,]+$/, '')
            .trim(),
        )
        .find((candidate) => candidate && !techWords.test(candidate)) || '';
    const workplace = workplaceFrom(body.slice(0, 2500));
    const location =
      jobCards.find((card) => card.location)?.location ||
      (place && workplace && !new RegExp(workplace.replace('-', '[\\s-]*'), 'i').test(place)
        ? `${place} (${workplace})`
        : place || workplace);

    const strong = [];
    const weak = [];
    const check = (list, label, pattern) => {
      if (pattern.test(body) && !list.includes(label)) list.push(label);
    };
    check(
      strong,
      '#hiring',
      /#(?:hiring|nowhiring|wearehiring|werehiring|hiringnow|jobopening|jobopenings|opentohire)\b/i,
    );
    check(
      strong,
      "we're hiring",
      /\bwe(?:['’]re|\s+are)\s+(?:now\s+|actively\s+|currently\s+)?hiring\b/i,
    );
    check(strong, 'is hiring', /\bis\s+(?:now\s+|actively\s+|currently\s+)?hiring\b/i);
    check(
      strong,
      'hiring',
      /\b(?:i['’]m|i\s+am|now)\s+hiring\b|\bhiring\s+(?:an?\s|for\s|multiple\s|several\s|\d+\s)/i,
    );
    check(
      strong,
      'join our team',
      /\bjoin\s+(?:my|our)\s+(?:[\w-]+\s+){0,2}team\b|\bcome\s+(?:work|join)\s+(?:with\s+)?us\b/i,
    );
    check(
      strong,
      'open roles',
      /\bopen\s+(?:roles?|positions?|reqs?|headcount)\b|\b(?:roles?|positions?)\s+(?:open|available)\b/i,
    );
    check(strong, 'apply', /\bapply\s+(?:here|now|below|via|through|at|today|using)\b/i);
    check(weak, 'looking for', /\blooking\s+for\s+(?:an?|our)\s+/i);
    check(weak, 'DM me', /\b(?:dm|message|inbox)\s+me\b|\bsend\s+me\s+(?:a\s+)?(?:dm|message)\b/i);
    check(weak, 'referral', /\breferrals?\b|\brefer\s+(?:you|someone|a\s+friend)\b/i);
    const structural = [];
    if (jobCards.length) structural.push('LinkedIn job card');
    if (atsUrls.length) structural.push('ATS link');
    const seeker =
      /#opentowork\b|\bopen\s+to\s+work\b|\b(?:i['’]m|i\s+am)\s+(?:currently\s+|actively\s+)?(?:looking|searching|seeking)\s+(?:for\s+)?(?:a\s+|my\s+next\s+)?(?:new\s+)?(?:role|job|position|opportunit)/i.test(
        body,
      );
    const employerVoice =
      /\bwe(?:['’]re|\s+are)\s+hiring\b|\bis\s+hiring\b|\bjoin\s+(?:my|our)\b/i.test(body);
    let hiring =
      structural.length > 0 ||
      (roles.length > 0 && strong.length + weak.length > 0) ||
      strong.length >= 2;
    if (seeker && structural.length === 0 && !employerVoice) hiring = false;
    const hiringSignals = [...strong, ...weak, ...structural].slice(0, 10);
    const urn = urnOf(container) || pathUrn;
    return {
      container,
      urn,
      permalink: urn
        ? `https://www.linkedin.com/feed/update/${urn}`
        : linkedinPermalink
          ? pageUrl
          : '',
      text: body,
      author,
      authorHeadline,
      authorUrl,
      authorIsCompany,
      postedAgo,
      ageDays: ageFromRelative(postedAgo),
      roles: roles.slice(0, 5),
      title: roles[0] || '',
      company: text(company, 120),
      location: text(location, 120),
      links,
      atsUrls,
      jobCards,
      hashtags,
      emails,
      mentions: mentions.slice(0, 3),
      hiringSignals,
      hiring,
    };
  };
  const linkedinPost = (() => {
    if (!linkedinPostMode) return null;
    let containers = [];
    for (const selector of [
      '[data-urn*="urn:li:activity"]',
      '[data-urn*="urn:li:share"]',
      '[data-urn*="urn:li:ugcPost"]',
      'div[data-id^="urn:li:activity"]',
      '[data-activity-urn]',
      '.feed-shared-update-v2',
      '[data-test-id="main-feed-activity-card"]',
      'article',
    ]) {
      for (const element of queryAll(doc, selector)) {
        if (!containers.includes(element) && containers.length < 80) containers.push(element);
      }
    }
    containers = containers
      .filter(
        (element) =>
          !containers.some((other) => {
            try {
              return other !== element && Boolean(other.contains?.(element));
            } catch {
              return false;
            }
          }),
      )
      .slice(0, 30);
    let selectionNode = null;
    let selectionText = '';
    try {
      const selection = doc.getSelection?.() || doc.defaultView?.getSelection?.() || null;
      selectionText = text(selection?.toString?.(), 400);
      if (selectionText && selection.rangeCount !== 0) {
        const node = selection.anchorNode || selection.focusNode || null;
        selectionNode =
          node?.nodeType === 1 ? node : node?.parentElement || node?.parentNode || null;
      }
    } catch {
      selectionNode = null;
    }
    if (selectionNode) {
      const selected = containers.find((element) => {
        try {
          return element === selectionNode || Boolean(element.contains?.(selectionNode));
        } catch {
          return false;
        }
      });
      if (selected) return analyzeLinkedInPost(selected, selectionText);
    }
    if (linkedinPermalink) {
      const pathId = pathUrn.split(':').at(-1);
      const main =
        (pathId && containers.find((element) => urnOf(element).endsWith(`:${pathId}`))) ||
        containers[0] ||
        queryOne(doc, 'main') ||
        doc;
      return analyzeLinkedInPost(main);
    }
    let viewportHeight = 0;
    try {
      viewportHeight =
        Number(
          doc.defaultView?.innerHeight || (typeof window !== 'undefined' ? window.innerHeight : 0),
        ) || 0;
    } catch {
      viewportHeight = 0;
    }
    const scored = containers.map((element) => {
      let visible = 0;
      let height = 0;
      try {
        const rect = element.getBoundingClientRect?.();
        const top = Number(rect?.top);
        const bottom = Number(rect?.bottom);
        height = Number(rect?.height) || bottom - top || 0;
        if (viewportHeight > 0 && Number.isFinite(top) && Number.isFinite(bottom))
          visible = Math.max(0, Math.min(bottom, viewportHeight) - Math.max(top, 0));
      } catch {
        visible = 0;
      }
      const inView =
        visible > 0 &&
        (visible >= viewportHeight * 0.25 || (height > 0 && visible >= height * 0.5));
      return { element, visible, inView };
    });
    const geometry = scored.some((item) => item.visible > 0);
    const pool = geometry
      ? scored.filter((item) => item.inView).sort((left, right) => right.visible - left.visible)
      : scored;
    for (const item of pool) {
      const analysis = analyzeLinkedInPost(item.element);
      if (analysis.hiring) return analysis;
    }
    return null;
  })();
  // "(3) Senior Engineer | Acme | LinkedIn" or "Acme hiring Senior Engineer in Austin, TX | LinkedIn".
  const linkedinDocTitle = (() => {
    if (!onLinkedIn || linkedinPostMode) return { title: '', company: '', location: '' };
    const raw = text(doc.title, 400).replace(/^\(\d+\+?\)\s*/, '');
    const hiring = raw.match(/^(.+?)\s+hiring\s+(.+?)\s*\|\s*LinkedIn\s*$/i);
    if (hiring) {
      const rest = hiring[2];
      const index = rest.lastIndexOf(' in ');
      const location = index > 0 ? rest.slice(index + 4).trim() : '';
      const locationLike = /,|\bremote\b|\bunited\b|\barea\b/i.test(location);
      return {
        company: text(hiring[1], 200),
        title: text(locationLike ? rest.slice(0, index) : rest, 200),
        location: locationLike ? text(location, 120) : '',
      };
    }
    const parts = raw.split(/\s+\|\s+/);
    if (parts.length >= 3 && /^linkedin$/i.test(parts.at(-1)) && !/\bjobs\b/i.test(parts[0])) {
      return { title: text(parts[0], 200), company: text(parts[1], 200), location: '' };
    }
    return { title: '', company: '', location: '' };
  })();
  const address = posting?.jobLocation?.address || posting?.jobLocation?.[0]?.address || {};
  const locationText =
    text(typeof posting?.jobLocation === 'string' ? posting.jobLocation : '') ||
    text(
      [address.addressLocality, address.addressRegion, address.addressCountry]
        .filter(Boolean)
        .join(', '),
    );
  const organization = posting?.hiringOrganization;
  // A post's identity is its permalink, never the /feed/ URL it was clipped from.
  const postPermalink = linkedinPost ? canonical(linkedinPost.permalink) : '';
  const canonicalUrl = postPermalink || canonical(posting?.url) || canonical(pageUrl);
  let { ats, externalId } = atsIdentity(canonicalUrl);
  // Only numeric LinkedIn job ids are identities (not /feed, /in/<slug>, activity ids).
  if (ats === 'linkedin' && !/^\d{4,}$/.test(externalId)) externalId = '';
  if (linkedinPostMode) externalId = '';
  const rawIdentifier =
    typeof posting?.identifier?.value === 'string'
      ? posting.identifier.value
      : typeof posting?.identifier === 'string'
        ? posting.identifier
        : '';
  const identifierId = text(rawIdentifier, 300);
  if (identifierId) externalId = identifierId;
  // D.2 Aggregator canonicalization: LinkedIn/Indeed (or a bare career page) often
  // link out to the employer's real ATS. When the outbound apply target is an
  // unambiguous employer ATS, prefer that identity so the same role from the feed
  // and from the clip resolve to one record. Conservative: exactly one distinct ATS
  // identity, and only when the page itself is an aggregator or generic host.
  const applyCandidates = [];
  const pushCandidate = (raw) => {
    if (!raw) return;
    let resolved = '';
    try {
      resolved = new URL(raw, pageUrl).href;
    } catch {
      return;
    }
    if (!applyCandidates.includes(resolved)) applyCandidates.push(resolved);
  };
  if (linkedinPostMode) {
    // Feed pages hold many posts: only the chosen post's links may become identities.
    for (const item of linkedinPost?.atsUrls || []) pushCandidate(item.url);
  } else {
    pushCandidate(posting?.hiringOrganization?.url);
    pushCandidate(posting?.hiringOrganization?.sameAs);
    pushCandidate(posting?.url);
    for (const selector of [
      'a.jobs-apply-button[href]',
      'a[data-testid="apply-button"]',
      '[data-testid="apply-button"] a[href]',
      'a[aria-label*="apply" i][href]',
      'a[href][class*="apply" i]',
      'a[id*="apply" i][href]',
    ]) {
      let anchor = null;
      try {
        anchor = doc.querySelector(selector);
      } catch {
        continue;
      }
      if (anchor && !anchor.closest?.('form'))
        pushCandidate(anchor.href || anchor.getAttribute?.('href'));
    }
    let scanned = 0;
    for (const anchor of doc.querySelectorAll?.('a[href]') || []) {
      if (scanned > 60) break;
      scanned += 1;
      if (anchor.closest?.('form')) continue;
      const label = text(anchor.textContent || anchor.getAttribute?.('aria-label'), 60);
      if (/\bapply\b/i.test(label)) pushCandidate(anchor.href || anchor.getAttribute?.('href'));
    }
    for (const frame of doc.querySelectorAll?.('iframe[src]') || []) {
      pushCandidate(frame.src || frame.getAttribute?.('src'));
    }
  }
  const advertisedIdentities = [];
  let applyUrl = '';
  for (const candidate of applyCandidates) {
    const identity = atsIdentity(candidate);
    if (identity.ats === 'generic' || identity.ats === 'linkedin' || identity.ats === 'indeed')
      continue;
    if (!identity.externalId) continue;
    const key = `${identity.ats}:${identity.externalId.toLowerCase()}`;
    if (!advertisedIdentities.some((item) => item.key === key)) {
      advertisedIdentities.push({
        key,
        ats: identity.ats,
        externalId: identity.externalId,
        url: canonical(candidate),
      });
    }
  }
  let aggregatorPreferred = false;
  let tenantUrl = canonicalUrl;
  if (
    advertisedIdentities.length === 1 &&
    (ats === 'linkedin' || ats === 'indeed' || ats === 'generic')
  ) {
    const preferred = advertisedIdentities[0];
    ats = preferred.ats;
    externalId = preferred.externalId;
    applyUrl = preferred.url;
    tenantUrl = preferred.url;
    aggregatorPreferred = true;
  } else if (advertisedIdentities.length >= 1) {
    applyUrl = advertisedIdentities[0].url;
  }
  let postJobCardPreferred = false;
  if (linkedinPost) {
    const cardIds = [...new Set(linkedinPost.jobCards.map((card) => card.id))];
    if (!aggregatorPreferred && cardIds.length === 1) {
      ats = 'linkedin';
      externalId = cardIds[0];
      postJobCardPreferred = true;
      applyUrl = applyUrl || canonical(linkedinPost.jobCards[0].url);
    }
    // A URL recovered from truncated anchor text may be cut short; the lnkd.in
    // redirect it came from still lands on the full posting.
    const appliedFrom = linkedinPost.atsUrls.find((item) => canonical(item.url) === applyUrl);
    if (appliedFrom?.truncated && appliedFrom.shortUrl) applyUrl = appliedFrom.shortUrl;
    if (!applyUrl && linkedinPost.hiring) {
      const applyLink = linkedinPost.links.find(
        (link) =>
          /\b(?:apply|careers?|jobs?|positions?|openings?)\b/i.test(link.label) ||
          /\/(?:jobs?|careers?|apply|positions?|openings?)(?:\/|$|\?)/i.test(link.resolvedUrl),
      );
      applyUrl = applyLink ? applyLink.resolvedUrl || applyLink.url : '';
    }
  }
  const linkedinTitle = linkedinJobPage
    ? queryText([
        '.job-details-jobs-unified-top-card__job-title h1',
        '.job-details-jobs-unified-top-card__job-title',
        '.jobs-unified-top-card__job-title',
        '.top-card-layout__title',
        'h1.topcard__title',
        '.jobs-details-top-card__job-title',
      ]) || linkedinDocTitle.title
    : '';
  const title = linkedinPostMode
    ? linkedinPost?.title || ''
    : text(posting?.title, 300) ||
      linkedinTitle ||
      queryText([
        '[data-automation-id="jobPostingHeader"]',
        '.top-card-layout__title',
        '.job-details-jobs-unified-top-card__job-title',
        'h1.topcard__title',
        '.jobsearch-JobInfoHeader-title',
        'h1.jobsearch-JobInfoHeader-title',
        '[data-testid="job-title"]',
        '[data-test="job-title"]',
        'h1.job_title',
        '[data-name="job_title"]',
        'h1[data-cy="jobTitle"]',
        'h1.styles_title__',
        'h1.heading_Heading__',
        '.posting-headline h2',
        '.app-title',
        'meta[property="og:title"]',
        'h1',
      ]);
  const linkedinCompany = linkedinJobPage
    ? queryText([
        '.job-details-jobs-unified-top-card__company-name a',
        '.job-details-jobs-unified-top-card__company-name',
        '.jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
        '.top-card-layout__card .topcard__flavor a',
      ]) || linkedinDocTitle.company
    : '';
  const company = linkedinPostMode
    ? linkedinPost?.company || ''
    : text(typeof organization === 'string' ? organization : organization?.name, 300) ||
      linkedinCompany ||
      queryText([
        '[data-automation-id="jobPostingCompany"]',
        '.topcard__org-name-link',
        '.job-details-jobs-unified-top-card__company-name',
        '[data-company-name]',
        '.jobsearch-CompanyInfoContainer a',
        '[data-testid="company-name"]',
        '[data-test="employer-name"]',
        '[data-name="hiring_company_text"]',
        '[data-cy="companyName"]',
        '.EmployerProfile_employerName__',
        'a[class*="startupName"]',
        'a[class*="employer"]',
        '.posting-headline .company',
        '.company-name',
        '[itemprop="hiringOrganization"]',
        'meta[property="og:site_name"]',
      ]);
  // "Austin, TX · 2 days ago · Over 100 applicants" (older DOM leads with the company).
  const linkedinMeta = (() => {
    const empty = { location: '', ageText: '', applicants: null };
    if (!linkedinJobPage) return empty;
    const line = [
      '.job-details-jobs-unified-top-card__tertiary-description-container',
      '.job-details-jobs-unified-top-card__primary-description-container',
      '.jobs-unified-top-card__primary-description',
      '.job-details-jobs-unified-top-card__primary-description-without-tagline',
    ]
      .map((selector) => queryText([selector]))
      .filter(Boolean)
      .join(' · ');
    let location = '';
    let ageText = '';
    let applicantsText = '';
    for (const segment of line.split(/\s*[·•]\s*/).map((part) => text(part, 120))) {
      if (!segment) continue;
      if (/\b(?:applicants?|clicked\s+apply)\b/i.test(segment)) {
        applicantsText = applicantsText || segment;
      } else if (/\bago\b|\b(?:reposted|posted)\b/i.test(segment)) {
        ageText = ageText || segment;
      } else if (
        !location &&
        segment.length <= 80 &&
        segment.toLowerCase() !== company.toLowerCase() &&
        !/\b(?:promoted|responses?\s+managed|actively\s+(?:hiring|reviewing)|easy\s+apply|no\s+longer\s+accepting)\b/i.test(
          segment,
        )
      ) {
        location = segment;
      }
    }
    applicantsText =
      applicantsText ||
      queryText([
        '.num-applicants__caption',
        '.jobs-unified-top-card__applicant-count',
        '.job-details-jobs-unified-top-card__applicant-count',
      ]);
    return { location, ageText, applicants: applicantsFrom(applicantsText) };
  })();
  const locationValue = linkedinPostMode
    ? linkedinPost?.location || ''
    : locationText ||
      linkedinMeta.location ||
      queryText([
        '[data-automation-id="locations"]',
        '.topcard__flavor--bullet',
        '.job-details-jobs-unified-top-card__bullet',
        '[data-testid="inlineHeader-companyLocation"]',
        '.jobsearch-JobInfoHeader-subtitle div',
        '[data-testid="job-location"]',
        '[data-test="job-location"]',
        '[data-name="job_location"]',
        '[data-cy="jobLocation"]',
        '.posting-categories .location',
        '.location',
        '[itemprop="jobLocation"]',
      ]) ||
      linkedinDocTitle.location;
  const linkedinDescriptionSelectors = linkedinJobPage
    ? [
        '.jobs-description__content .jobs-box__html-content',
        '#job-details',
        '.jobs-box__html-content',
        '.jobs-description-content__text',
        '.jobs-description__content',
        '.show-more-less-html__markup',
        '.description__text',
      ]
    : [];
  const pageDescriptionSelectors = [
    '[data-automation-id="jobPostingDescription"]',
    '.description__text',
    '.jobs-description__content',
    '#jobDescriptionText',
    '[data-testid="job-description"]',
    '[data-test="jobDescriptionContent"]',
    '.job_description',
    '[data-name="job_description"]',
    '#jobdescSec',
    '[data-cy="jobDescription"]',
    '.posting-page .content',
    '#content',
    '[itemprop="description"]',
    'meta[property="og:description"]',
  ];
  const description = linkedinPostMode
    ? linkedinPost?.text || ''
    : text(posting?.description) ||
      queryText(linkedinDescriptionSelectors) ||
      queryText(pageDescriptionSelectors);
  // The same description with its line breaks, for rules that stop at a line end.
  const htmlLines = (value) =>
    String(value || '')
      .replace(/<(?:br|\/(?:p|div|li|h[1-6]|tr|ul|ol|section|article))\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  const queryLines = (selectors) => {
    for (const selector of selectors) {
      let element = null;
      try {
        element = doc.querySelector(selector);
      } catch {
        continue;
      }
      const flat = text(element?.content || element?.textContent || element?.getAttribute?.('content'));
      if (!flat) continue;
      return element.content || element.getAttribute?.('content') || richText(element, 16000) || flat;
    }
    return '';
  };
  const descriptionLines = linkedinPostMode
    ? description
    : text(posting?.description)
      ? htmlLines(posting.description)
      : queryLines([...linkedinDescriptionSelectors, ...pageDescriptionSelectors]);
  const genericTitle =
    /^(?:careers?|jobs?|job openings?|opportunities|join (?:us|our team)|work with us|home)(?:\s+(?:at|with)\s+[^|—-]+)?(?:\s*(?:\||—|-)\s*.+)?$/i.test(
      title,
    );
  const heuristicEligible = linkedinPostMode
    ? Boolean(linkedinPost?.hiring && (title || company))
    : Boolean(posting || (title && !genericTitle && (company || description)));
  // LinkedIn insight pills: "$150K/yr - $190K/yr", "Remote", "Full-time", criteria rows.
  const linkedinPills = (() => {
    if (!linkedinJobPage) return [];
    const segments = [];
    for (const selector of [
      '.job-details-jobs-unified-top-card__job-insight',
      '.job-details-fit-level-preferences button',
      '.job-details-preferences-and-skills__pill',
      '.jobs-unified-top-card__job-insight',
      '.description__job-criteria-item',
    ]) {
      for (const element of queryAll(doc, selector).slice(0, 12)) {
        if (element.closest?.('form')) continue;
        for (const part of richText(element, 400).split(/\s*[·•\n]\s*/)) {
          const segment = text(part, 120);
          if (
            segment &&
            segment.length <= 60 &&
            !/\bskills?\b|\bmatch(?:es)?\b|\bapplicants?\b/i.test(segment) &&
            !segments.includes(segment)
          )
            segments.push(segment);
        }
      }
    }
    return segments.slice(0, 24);
  })();
  const pillWorkplace =
    linkedinPills.find((segment) => segment.length <= 30 && workplaceFrom(segment)) || '';
  const pillEmployment = linkedinPills.filter((segment) => segment.length <= 40);
  const pillSalary =
    linkedinPills.find((segment) =>
      /(?:[$€£¥₹]|\b(?:USD|CAD|EUR|GBP|AUD)\b)\s*\d|\d\s*[kK]?\s*\/\s*(?:yr|hr|mo|year|hour|month)\b/.test(
        segment,
      ),
    ) || '';
  const employmentNode = queryValue([
    '[itemprop="employmentType"]',
    '[data-testid="job-employment-type"]',
    '[data-automation-id="time"]',
    '.employment-type',
  ]);
  const employmentTypes = normalizedEmploymentTypes([
    { value: posting?.employmentType, explicit: true },
    { value: heuristicEligible ? employmentNode : '', explicit: true },
    { value: heuristicEligible ? pillEmployment : [], explicit: true },
    {
      value: heuristicEligible && !employmentNode ? description.slice(0, 3000) : '',
      explicit: false,
    },
  ]);
  const structuredWorkplace = workplaceFrom(posting?.jobLocationType);
  const workplaceNode = queryValue([
    '[itemprop="jobLocationType"]',
    '[data-testid="job-workplace-type"]',
    '[data-automation-id="job-location-type"]',
    '.workplace-type',
  ]);
  const workplaceType =
    structuredWorkplace ||
    (heuristicEligible
      ? workplaceFrom(workplaceNode) || workplaceFrom(pillWorkplace) || workplaceFrom(locationValue)
      : '');
  let salaryInsight = structuredSalary(posting?.baseSalary, posting?.salaryCurrency);
  let salarySource = salaryInsight.display ? 'structured' : '';
  if (!salaryInsight.display && heuristicEligible) {
    const salaryNode = queryValue([
      '[itemprop="baseSalary"]',
      '[data-testid="job-salary"]',
      '[data-automation-id="salary"]',
      '.salary-range',
      '.salary',
      '.compensation',
    ]);
    if (salaryNode) {
      salaryInsight = salaryFromText(salaryNode);
      salarySource = salaryInsight.display ? 'labeled page text' : '';
    }
  }
  if (!salaryInsight.display && heuristicEligible && pillSalary) {
    salaryInsight = salaryFromText(pillSalary);
    salarySource = salaryInsight.display ? 'LinkedIn job insight' : '';
  }
  if (!salaryInsight.display && heuristicEligible && linkedinPost) {
    const postSalary = linkedinPost.text.match(
      /(?:[$€£¥₹]|\b(?:USD|CAD|EUR|GBP|AUD)\s?)\d[\d,.]*\s*[kKmM]?(?:\s*\/\s*(?:yr|year|hr|hour|mo|month))?(?:\s*(?:-|–|—|to)\s*(?:[$€£¥₹]|\b(?:USD|CAD|EUR|GBP|AUD)\s?)?\d[\d,.]*\s*[kKmM]?(?:\s*\/\s*(?:yr|year|hr|hour|mo|month))?)?(?:\s*(?:per|\/|a)\s*(?:year|yr|annum|hour|hr|month))?/,
    )?.[0];
    if (postSalary) {
      salaryInsight = salaryFromText(postSalary);
      salarySource = salaryInsight.display ? 'LinkedIn post text' : '';
    }
  }
  const validThroughInsight = normalizedDate(
    posting?.validThrough ||
      (heuristicEligible
        ? queryValue(
            ['[itemprop="validThrough"]', 'time[data-testid="valid-through"]'],
            ['datetime', 'content'],
          )
        : ''),
  );
  const seniorityNode = queryValue([
    '[data-testid="job-seniority"]',
    '[data-automation-id="seniority"]',
    '.seniority-level',
  ]);
  const seniority =
    seniorityFrom(posting?.seniority || posting?.jobLevel || posting?.occupationalCategory) ||
    (heuristicEligible ? seniorityFrom(seniorityNode) || seniorityFrom(title, true) : '');
  const skills = [];
  const addSkill = (skill) => {
    const normalized = text(skill, 50);
    if (!normalized || skills.some((item) => item.toLowerCase() === normalized.toLowerCase()))
      return;
    skills.push(normalized);
  };
  for (const skill of skillCandidates(posting?.skills)) addSkill(skill);
  if (heuristicEligible && skills.length < 8) {
    const skillNode = queryValue([
      '[itemprop="skills"]',
      '[data-testid="job-skills"]',
      '[data-automation-id="skills"]',
      '.job-skills',
      '.skills',
    ]);
    for (const skill of skillCandidates(skillNode)) addSkill(skill);
  }
  if (heuristicEligible && skills.length < 8 && description) {
    const skillPatterns = [
      ['TypeScript', /\btypescript\b/gi],
      ['JavaScript', /\bjavascript\b/gi],
      ['React', /\bReact(?:\.js)?\b/g],
      ['Node.js', /\bnode(?:\.js|js)?\b/gi],
      ['Python', /\bpython\b/gi],
      ['Java', /\bjava\b/gi],
      ['Go', /\bGo\b/g],
      ['Rust', /\bRust\b/g],
      ['C++', /\bc\+\+/gi],
      ['C#', /\bc#/gi],
      ['SQL', /\bsql\b/gi],
      ['PostgreSQL', /\bpostgres(?:ql)?\b/gi],
      ['AWS', /\baws\b/gi],
      ['Azure', /\bazure\b/gi],
      ['Google Cloud', /\b(?:gcp|google cloud)\b/gi],
      ['Kubernetes', /\bkubernetes\b/gi],
      ['Docker', /\bdocker\b/gi],
      ['Terraform', /\bterraform\b/gi],
      ['GraphQL', /\bgraphql\b/gi],
      ['REST', /\brest(?:ful)?\s+apis?\b/gi],
      ['Git', /\bgit\b/gi],
      ['Linux', /\blinux\b/gi],
      ['Kafka', /\bkafka\b/gi],
      ['Spark', /\bapache spark\b/gi],
      ['Machine learning', /\bmachine learning\b/gi],
      ['Figma', /\bfigma\b/gi],
      ['Excel', /\bExcel\b/g],
      ['Tableau', /\btableau\b/gi],
      ['Power BI', /\bpower bi\b/gi],
    ];
    const scored = skillPatterns
      .map(([label, pattern], order) => ({
        label,
        order,
        count: description.match(pattern)?.length || 0,
      }))
      .filter((item) => item.count > 0)
      .sort((left, right) => right.count - left.count || left.order - right.order);
    for (const item of scored) addSkill(item.label);
  }
  const topSkills = skills.slice(0, 8);
  let completeness = 0;
  if (title) completeness += genericTitle ? 8 : 20;
  if (company) completeness += 15;
  if (locationValue || workplaceType) completeness += 10;
  if (description) completeness += description.length >= 80 ? 20 : 10;
  if (employmentTypes.length > 0) completeness += 8;
  if (salaryInsight.display) completeness += 8;
  if (validThroughInsight) completeness += 4;
  if (seniority) completeness += 5;
  if (topSkills.length > 0) completeness += topSkills.length >= 3 ? 10 : 5;
  completeness = Math.min(100, completeness);
  const signals = [];
  signals.push(
    linkedinPostMode
      ? linkedinPost?.hiring
        ? 'LinkedIn hiring post detected'
        : linkedinPost
          ? 'LinkedIn post without hiring signals'
          : 'No LinkedIn hiring post in view'
      : posting
        ? 'Structured JobPosting data found'
        : heuristicEligible
          ? 'Semantic job-page fields found'
          : 'Limited job-specific page data',
  );
  if (ats !== 'generic' && externalId) signals.push(`${ats} posting identity found`);
  if (aggregatorPreferred) signals.push(`Employer ${ats} apply link detected`);
  if (workplaceType) signals.push(`${workplaceType} arrangement identified`);
  if (salarySource) signals.push(`Compensation from ${salarySource}`);
  if (topSkills.length > 0)
    signals.push(`${topSkills.length} skill${topSkills.length === 1 ? '' : 's'} identified`);
  const missingCore = [
    !title || genericTitle ? 'specific title' : '',
    !company ? 'company' : '',
    !description ? 'description' : '',
  ].filter(Boolean);
  if (missingCore.length > 0) signals.push(`Missing ${missingCore.join(', ')}`);
  // Post captures without an employer identity hash the permalink alone, so the same
  // post saved from /feed/ or from its permalink (or re-inferred) stays one record.
  const fingerprint =
    ats !== 'generic' && externalId
      ? [ats, identityTenant(tenantUrl, ats), externalId.toLowerCase()].filter(Boolean).join(':')
      : linkedinPost
        ? `url:${hash((postPermalink && linkedinPost.urn ? postPermalink : `${canonicalUrl}|${linkedinPost.text.slice(0, 500)}`).toLowerCase())}`
        : `url:${hash([canonicalUrl, company, title].join('|').toLowerCase())}`;
  const method = linkedinPostMode
    ? 'linkedin-post'
    : posting
      ? 'json-ld'
      : ats !== 'generic'
        ? `ats-${ats}`
        : 'dom';
  const embeddedAtsOrigins = [];
  // HR suites that host the apply flow in an iframe without a public board of their own.
  const embeddedApplyHost =
    /(^|\.)((workforcenow|myjobs|recruiting)\.adp\.com|recruiting\.paylocity\.com|ultipro\.com|rec\.pro\.ukg\.net|dayforcehcm\.com|avature\.net|teamtailor\.com)$/i;
  for (const frame of doc.querySelectorAll?.('iframe[src]') || []) {
    try {
      const frameUrl = new URL(frame.src || frame.getAttribute?.('src'), pageUrl);
      const frameAts = atsFor(frameUrl.href);
      const knownFrame =
        (frameAts !== 'generic' && frameAts !== 'linkedin' && frameAts !== 'indeed') ||
        (frameUrl.protocol === 'https:' && embeddedApplyHost.test(frameUrl.hostname));
      if (knownFrame && !embeddedAtsOrigins.includes(frameUrl.origin)) {
        embeddedAtsOrigins.push(frameUrl.origin);
      }
    } catch {
      // Ignore malformed and opaque frame URLs.
    }
  }
  const words = text(description).split(/\s+/).filter(Boolean).length;
  const readingTimeMinutes = Math.max(1, Math.round(words / 200));
  const readingTime = {
    minutes: readingTimeMinutes,
    display: `${readingTimeMinutes} min read`,
    words,
  };

  const reqBullets = (description.match(/(?:^|\n)\s*[•\-\*]\s+/g) || []).length;
  const complexityScore = Math.min(
    100,
    Math.round(
      topSkills.length * 7 + (reqBullets > 0 ? reqBullets * 4 : 20) + (seniority ? 15 : 5),
    ),
  );
  const complexityLevel =
    complexityScore > 65 ? 'High' : complexityScore > 35 ? 'Moderate' : 'Standard';
  const complexity = {
    level: complexityLevel,
    score: complexityScore,
    requirementsCount: reqBullets,
  };

  let companyDomain = '';
  try {
    if (posting?.hiringOrganization?.sameAs) {
      companyDomain = new URL(posting.hiringOrganization.sameAs).hostname.replace(/^www\./, '');
    } else if (ats === 'generic' || ats === 'glassdoor' || ats === 'indeed') {
      const parsedHost = new URL(canonicalUrl).hostname.replace(/^www\./, '');
      if (
        !/(indeed|glassdoor|linkedin|ziprecruiter|dice|wellfound|joinhandshake)\./.test(parsedHost)
      ) {
        companyDomain = parsedHost;
      }
    }
  } catch {
    // Ignore URL parse error
  }

  const normalizedSalary = { ...salaryInsight };
  if (
    normalizedSalary &&
    (normalizedSalary.min != null || normalizedSalary.max != null || normalizedSalary.value != null)
  ) {
    const minVal = normalizedSalary.min ?? normalizedSalary.value;
    const maxVal = normalizedSalary.max ?? normalizedSalary.value;
    const u = (normalizedSalary.unit || '').toLowerCase();
    if (u === 'hour') {
      normalizedSalary.annualMin = minVal != null ? Math.round(minVal * 2080) : null;
      normalizedSalary.annualMax = maxVal != null ? Math.round(maxVal * 2080) : null;
      normalizedSalary.hourlyMin = minVal;
      normalizedSalary.hourlyMax = maxVal;
    } else if (u === 'year') {
      normalizedSalary.annualMin = minVal;
      normalizedSalary.annualMax = maxVal;
      normalizedSalary.hourlyMin = minVal != null ? Math.round((minVal / 2080) * 100) / 100 : null;
      normalizedSalary.hourlyMax = maxVal != null ? Math.round((maxVal / 2080) * 100) / 100 : null;
    } else if (u === 'month') {
      normalizedSalary.annualMin = minVal != null ? Math.round(minVal * 12) : null;
      normalizedSalary.annualMax = maxVal != null ? Math.round(maxVal * 12) : null;
      normalizedSalary.hourlyMin =
        minVal != null ? Math.round((minVal / 173.33) * 100) / 100 : null;
      normalizedSalary.hourlyMax =
        maxVal != null ? Math.round((maxVal / 173.33) * 100) / 100 : null;
    }
    normalizedSalary.isDisclosed = true;
  } else if (normalizedSalary) {
    normalizedSalary.isDisclosed = Boolean(normalizedSalary.display);
  }

  // F6 — Ghost-Job & Posting Red-Flag Risk Detector
  const datePostedValue = normalizedDate(
    posting?.datePosted ||
      queryValue(
        ['[itemprop="datePosted"]', 'time[data-testid="date-posted"]', '.posted-time-ago__text'],
        ['datetime', 'content'],
      ),
  );
  const metaAgeBanner = [
    linkedinMeta.ageText,
    ...[
      '.posted-time-ago__text',
      '.job-details-jobs-unified-top-card__primary-description-container',
      '.job-details-jobs-unified-top-card__tertiary-description-container',
      '[data-testid="myJobsStateDate"]',
      '[data-testid="job-age"]',
    ].map((selector) => (linkedinPostMode ? '' : queryText([selector]))),
  ]
    .filter(Boolean)
    .join(' · ');
  let ageDays = null;
  if (datePostedValue) {
    const postedMs = Date.parse(datePostedValue);
    if (Number.isFinite(postedMs)) {
      ageDays = Math.max(0, Math.floor((Date.now() - postedMs) / 86_400_000));
    }
  }
  if (ageDays === null && linkedinPost && linkedinPost.ageDays !== null) {
    ageDays = linkedinPost.ageDays;
  }
  if (ageDays === null && metaAgeBanner) {
    const rel = metaAgeBanner.match(/(\d+)\+?\s*(hour|day|week|month)s?\s+ago/i);
    if (rel) {
      const n = Number(rel[1]);
      const u = rel[2].toLowerCase();
      ageDays = u === 'hour' ? 0 : u === 'day' ? n : u === 'week' ? n * 7 : n * 30;
    }
  }
  // <inline policy-rules.js policy-engine.js> Generated by scripts/build.mjs. Do not edit.
  function policyRulesDocument() {
    return {
      "version": 2,
      "generatedBy": "go generate ./jobs/policyrules (linear-job-oss/backend); do not edit",
      "flags": "i",
      "policy": {
        "precedence": [
          "sponsorshipNo",
          "clearance",
          "citizenship",
          "sponsorshipYes"
        ],
        "sponsorshipNo": [
          {
            "id": "no_sponsorship",
            "region": "any",
            "pattern": "\\bno\\s+(?:visa\\s+|h-?1b\\s+|work\\s+permit\\s+|employer\\s+)?sponsorship\\b"
          },
          {
            "id": "cannot_sponsor",
            "region": "any",
            "pattern": "\\b(?:cannot|can\\s*not|can['’]t|unable\\s+to|will\\s+not|won['’]t|do\\s+not|does\\s+not|(?:are|is)\\s+not\\s+able\\s+to)\\s+(?:currently\\s+)?(?:provide\\s+|offer\\s+|support\\s+)?(?:visa\\s+|h-?1b\\s+|opt\\s+|work\\s+permit\\s+|skilled\\s+worker\\s+|tier\\s*2\\s+|employer\\s+)?sponsor(?:ship|ing)?\\b"
          },
          {
            "id": "without_sponsorship",
            "region": "any",
            "pattern": "\\bwithout\\s+(?:the\\s+need\\s+for\\s+|requiring\\s+|current\\s+or\\s+future\\s+|any\\s+)?(?:visa\\s+|employer\\s+|company\\s+)?sponsorship\\b"
          },
          {
            "id": "not_require_sponsorship",
            "region": "any",
            "pattern": "\\bnot\\s+(?:[a-z,]+\\s+){0,6}?(?:require|need)\\s+(?:visa\\s+|employer\\s+|immigration\\s+|work\\s+)?sponsorship\\b"
          },
          {
            "id": "not_eligible_for_sponsorship",
            "region": "any",
            "pattern": "\\bnot\\s+eligible\\s+for\\s+(?:visa\\s+)?sponsorship\\b"
          },
          {
            "id": "sponsorship_unavailable",
            "region": "any",
            "pattern": "\\b(?:visa\\s+)?sponsorship\\s+(?:is\\s+)?(?:not\\s+(?:available|offered|provided|possible)|unavailable)\\b"
          },
          {
            "id": "existing_right_to_work_uk",
            "region": "uk",
            "pattern": "\\b(?:already\\s+(?:have|hold)|existing|current|full)\\s+(?:the\\s+|an?\\s+)?(?:full\\s+|unrestricted\\s+)?right\\s+to\\s+work\\s+in\\s+the\\s+(?:uk|united\\s+kingdom)\\b"
          },
          {
            "id": "full_working_rights_au",
            "region": "au",
            "pattern": "\\b(?:full|unrestricted|permanent)\\s+(?:australian\\s+|nz\\s+|new\\s+zealand\\s+)?(?:working|work)\\s+rights\\b"
          },
          {
            "id": "not_able_to_sponsor",
            "region": "any",
            "pattern": "(?:\\bnot|n['’]t|\\bnever)\\s+(?:\\w+\\s+){0,3}?(?:able|willing|happy|in\\s+a\\s+position)\\s+to\\s+(?:\\w+\\s+){0,2}?sponsor"
          },
          {
            "id": "no_lmia_ca",
            "region": "ca",
            "pattern": "\\b(?:no|cannot\\s+(?:provide|support)|unable\\s+to\\s+(?:provide|support)|not\\s+able\\s+to\\s+(?:provide|support))\\s+(?:an?\\s+)?lmia\\b"
          }
        ],
        "sponsorshipYes": [
          {
            "id": "visa_sponsorship_available",
            "region": "any",
            "pattern": "\\bvisa\\s+sponsorship\\s+(?:is\\s+)?(?:available|offered|provided|possible)\\b"
          },
          {
            "id": "sponsorship_available",
            "region": "any",
            "pattern": "\\bsponsorship\\s+(?:is\\s+)?(?:available|offered|provided)\\b"
          },
          {
            "id": "will_sponsor",
            "region": "any",
            "pattern": "\\b(?:will|can|able\\s+to|happy\\s+to|willing\\s+to)\\s+sponsor\\b"
          },
          {
            "id": "offer_sponsorship",
            "region": "any",
            "pattern": "\\b(?:offer|offers|provide|provides)\\s+(?:visa\\s+|h-?1b\\s+|o-?1\\s+)?sponsorship\\b"
          },
          {
            "id": "h1b_sponsorship",
            "region": "us",
            "pattern": "\\b(?:h-?1b|o-?1)\\s+(?:visa\\s+)?(?:sponsorship|transfers?)\\s+(?:is\\s+|are\\s+)?(?:available|offered|provided|welcome|supported)\\b"
          },
          {
            "id": "skilled_worker_visa_uk",
            "region": "uk",
            "pattern": "\\b(?:offer|provide|sponsor)\\s+(?:a\\s+)?(?:skilled\\s+worker|tier\\s*2)\\s+(?:visas?|sponsorship)\\b"
          },
          {
            "id": "subclass_482_au",
            "region": "au",
            "pattern": "\\b(?:482|tss|subclass\\s+482|186|employer\\s+nomination)\\s+(?:visa\\s+)?sponsorship\\s+(?:is\\s+)?(?:available|offered|provided)\\b"
          },
          {
            "id": "lmia_support_ca",
            "region": "ca",
            "pattern": "\\blmia\\s+(?:support\\s+)?(?:is\\s+)?(?:available|provided|offered|supported)\\b|\\b(?:will|can)\\s+(?:provide|support)\\s+(?:an?\\s+)?lmia\\b"
          }
        ],
        "clearance": [
          {
            "id": "ts_sci",
            "region": "us",
            "pattern": "\\bts\\s*/\\s*sci\\b"
          },
          {
            "id": "top_secret",
            "region": "any",
            "pattern": "\\btop\\s+secret(?:\\s*/\\s*sci)?(?:\\s+(?:security\\s+)?clearance)?\\b"
          },
          {
            "id": "security_clearance",
            "region": "any",
            "pattern": "\\b(?:security|secret|active)\\s+clearance\\b"
          },
          {
            "id": "dod_clearance",
            "region": "us",
            "pattern": "\\bdod\\s+(?:secret\\s+)?clearance\\b"
          },
          {
            "id": "polygraph",
            "region": "us",
            "pattern": "\\b(?:full[\\s-]+scope|ci|counterintelligence)\\s+poly(?:graph)?\\b|\\bpolygraph\\s+(?:is\\s+)?required\\b"
          },
          {
            "id": "public_trust",
            "region": "us",
            "pattern": "\\bpublic\\s+trust\\s+(?:clearance|position|eligib\\w*)\\b"
          },
          {
            "id": "sc_dv_clearance_uk",
            "region": "uk",
            "pattern": "\\b(?:sc|dv|ctc|npp?v\\s*[1-3]?)\\s+(?:level\\s+)?(?:security\\s+)?(?:cleared|clearance|vetting|vetted)\\b"
          },
          {
            "id": "developed_vetting_uk",
            "region": "uk",
            "pattern": "\\b(?:developed\\s+vetting|counter[\\s-]+terrorist\\s+check|security\\s+check(?:ed)?\\s+(?:\\(sc\\)\\s+)?(?:clearance|cleared|level))\\b"
          },
          {
            "id": "nv_vetting_au",
            "region": "au",
            "pattern": "\\b(?:nv[12]|negative\\s+vetting|positive\\s+vetting|agsva)\\b"
          },
          {
            "id": "baseline_clearance_au",
            "region": "au",
            "pattern": "\\bbaseline\\s+(?:security\\s+)?clearance\\b"
          },
          {
            "id": "reliability_status_ca",
            "region": "ca",
            "pattern": "\\b(?:enhanced\\s+)?reliability\\s+(?:status|clearance|security\\s+clearance)\\b"
          },
          {
            "id": "controlled_goods_ca",
            "region": "ca",
            "pattern": "\\bcontrolled\\s+goods\\s+(?:program|programme|registration)\\b"
          },
          {
            "id": "level_clearance_ca",
            "region": "ca",
            "pattern": "\\blevel\\s+(?:ii|iii|2|3)\\s+(?:security\\s+)?clearance\\b"
          }
        ],
        "citizenship": [
          {
            "id": "us_citizen",
            "region": "us",
            "pattern": "\\bu\\.?s\\.?\\s+citizen(?:ship|s)?\\b"
          },
          {
            "id": "us_person_itar",
            "region": "us",
            "pattern": "\\bitar\\b|\\bu\\.?s\\.?\\s+persons?\\b"
          },
          {
            "id": "citizenship_required",
            "region": "any",
            "pattern": "\\bcitizenship\\s+(?:is\\s+)?required\\b|\\bmust\\s+be\\s+a\\s+citizen\\b"
          },
          {
            "id": "british_citizen_uk",
            "region": "uk",
            "pattern": "\\b(?:british|uk)\\s+(?:citizen(?:ship|s)?|nationals?)\\b|\\bsole\\s+(?:uk|british)\\s+nationals?\\b"
          },
          {
            "id": "australian_citizen_au",
            "region": "au",
            "pattern": "\\baustralian\\s+citizen(?:ship|s)?\\b"
          },
          {
            "id": "canadian_citizen_ca",
            "region": "ca",
            "pattern": "\\bcanadian\\s+citizen(?:ship|s)?\\b"
          }
        ],
        "relocationOffered": [
          {
            "id": "relocation_offered",
            "region": "any",
            "pattern": "\\brelocation\\s+(?:assistance|package|support|provided|available|included)\\b"
          }
        ],
        "negation": {
          "before": "\\b(?:no|optional|without|(?:do|does|did|will)\\s+not\\s+(?:require|need|offer|provide))\\s+(?:(?:a|an|any|current|active)\\s+)*$",
          "after": "^\\s*(?:[:\\-–—(]\\s*)?(?:(?:is|are|will\\s+be)\\s+)?(?:not\\s+(?:required|needed|necessary|mandatory|available|offered)|unnecessary|optional|preferred)\\b",
          "window": 80,
          "stopChars": "\n.;!?",
          "appliesTo": [
            "clearance",
            "citizenship",
            "relocationOffered"
          ]
        },
        "sponsorshipYesNegation": {
          "before": "(?:\\b(?:not|never|cannot|unable)|n['’]t)(?:\\s+\\S+){0,4}\\s*$",
          "after": ""
        }
      },
      "health": {
        "headChars": 600,
        "rules": [
          {
            "code": "reposted",
            "severity": "medium",
            "weight": 20,
            "label": "Reposted listing — often indicates recycled pipeline",
            "scope": "head",
            "pattern": "\\breposted\\b"
          },
          {
            "code": "evergreen_pool",
            "severity": "high",
            "weight": 34,
            "label": "Evergreen / talent-pool wording — may not have active headcount",
            "scope": "description",
            "pattern": "\\b(?:talent\\s+pool|evergreen\\s+(?:role|requisition|opening)|future\\s+(?:openings|opportunities)|pipeline\\s+requisition|general\\s+interest\\s+application)\\b"
          },
          {
            "code": "third_party_recruiter",
            "severity": "medium",
            "weight": 20,
            "label": "Third-party staffing or confidential-client listing",
            "scope": "company",
            "pattern": "\\b(?:on\\s+behalf\\s+of\\s+our\\s+client|confidential\\s+client|premier\\s+client|staffing\\s+(?:agency|firm|partners?)|c2c\\s+only|w2\\s+only\\s+no\\s+c2c)\\b"
          },
          {
            "code": "pay_undisclosed",
            "severity": "low",
            "weight": 12,
            "label": "Compensation range not disclosed on posting",
            "scope": "pay",
            "fullTextOnly": true
          },
          {
            "code": "vague_scope",
            "severity": "low",
            "weight": 16,
            "label": "Thin or boilerplate role scope — clarify expectations early",
            "scope": "description",
            "pattern": "\\b(?:rockstar|code\\s+ninja|10x\\s+engineer|wear\\s+many\\s+hats\\s+in\\s+a\\s+fast[\\s-]+paced)\\b",
            "thinBelowWords": 55
          }
        ]
      },
      "scam": {
        "sentenceSplit": "(?:[.!?](?:\\s|$)|\\n)+",
        "skipSentencesMatching": "\\b(?:never|do not|does not|will not|won['’]t|don['’]t|no fees|not required|beware|scam|fraud|avoid)\\b",
        "rules": [
          {
            "code": "scam_payment",
            "weight": 40,
            "label": "Possible request for payment",
            "advice": "Verify independently; do not pay to obtain a job.",
            "pattern": "(?:\\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\\s+|^)(?:pay\\b.{0,70}\\b(?:upfront|up\\s+front|fees?|deposits?|training|equipment|starter\\s+kit|gift\\s*cards?|crypto(?:currency)?|bitcoin)\\b|(?:send|transfer|deposit|wire|purchase|buy)\\b.{0,70}\\b(?:fees?|deposits?|gift\\s*cards?|crypto(?:currency)?|bitcoin|usdt|money\\s+orders?|upfront\\s+payment)\\b|(?:pay|send|transfer|deposit|wire)\\s+(?:us\\s+|a\\s+|an\\s+|the\\s+)?[$£€]\\s*\\d)|\\b(?:application|processing|training|equipment|registration|onboarding) fees? (?:is |are )?required\\b"
          },
          {
            "code": "scam_check",
            "weight": 40,
            "label": "Possible check-payment scheme",
            "advice": "Do not deposit an employer check and send money back or buy equipment.",
            "pattern": "\\b(?:deposit|cash|mobile[\\s-]+deposit)\\s+(?:the\\s+|a\\s+|this\\s+|that\\s+|our\\s+|your\\s+)?(?:\\w+\\s+)?(?:check|cheque)s?\\b|\\b(?:check|cheque)s?\\s+(?:for|of|worth|in\\s+the\\s+amount\\s+of)\\s+[$£€]?\\s*\\d|\\b(?:check|cheque)s?\\b.{0,100}\\b(?:send|wire|transfer|return)\\s+(?:back\\s+)?(?:the\\s+)?(?:balance|difference|remaining|rest|excess|overpayment|money|funds)\\b",
            "unless": "\\b(?:background|reference|credit|criminal|security|health|drug|eligibility|right[\\s-]to[\\s-]work)\\s+(?:screening\\s+)?checks?\\b|\\bcheck(?:s|ed|ing)?[\\s-]+(?:out|in|ins|code|the\\s+code)\\b"
          },
          {
            "code": "scam_identity",
            "weight": 25,
            "label": "Sensitive information requested in the posting",
            "advice": "Verify the employer and hiring stage before sharing identity or banking information.",
            "pattern": "(?:\\b(?:you (?:must|need to|will|have to)|please|applicants? must|candidates? must)\\s+|^)(?:send|provide|submit|share|upload)\\b.{0,60}\\b(?:social security|ssn|bank account|banking details|passport|driver['’]?s license)\\b"
          },
          {
            "code": "scam_chat",
            "weight": 15,
            "label": "Messaging-only hiring signal",
            "advice": "Confirm a company-domain contact and a real interview process.",
            "pattern": "\\b(?:interview|hiring|recruitment)\\b.{0,50}\\b(?:telegram|whatsapp|signal app|text.only|chat.only)\\b|\\b(?:telegram|whatsapp)\\b.{0,50}\\binterview\\b"
          }
        ]
      },
      "reports": {
        "reasonWeights": {
          "closed": 15,
          "duplicate": 5,
          "ghost": 15,
          "misleading": 10,
          "other": 5,
          "scam": 25
        },
        "cap": 60,
        "flagThreshold": 2,
        "flag": "user_reported"
      }
    };
  }
  function createPolicyEngine(doc) {
    const flags = typeof doc?.flags === 'string' ? doc.flags : 'i';
    const compile = (pattern, extra = '') => new RegExp(pattern, flags + extra);
    const policy = doc?.policy || {};
    const requirement = policy.negation || {};
    const negationOf = (spec) => {
      if (!spec) return null;
      return {
        before: spec.before ? compile(spec.before) : null,
        after: spec.after ? compile(spec.after) : null,
        window: Number(spec.window ?? requirement.window) || 0,
        stops: String(spec.stopChars ?? requirement.stopChars ?? ''),
      };
    };
    const requirementNegation = negationOf(requirement);
    const negatedBy = {
      sponsorshipYes: negationOf(policy.sponsorshipYesNegation),
    };
    for (const name of Array.isArray(requirement.appliesTo) ? requirement.appliesTo : []) {
      negatedBy[name] = requirementNegation;
    }
    const CATEGORIES = ['sponsorshipNo', 'sponsorshipYes', 'clearance', 'citizenship', 'relocationOffered'];
    const categories = Object.fromEntries(
      CATEGORIES.map((name) => {
        const rules = Array.isArray(policy[name]) ? policy[name] : [];
        return [
          name,
          {
            any: rules.length ? compile(rules.map((rule) => `(?:${rule.pattern})`).join('|'), 'g') : null,
            negation: negatedBy[name] || null,
          },
        ];
      }),
    );
    const precedence = Array.isArray(policy.precedence)
      ? policy.precedence
      : ['sponsorshipNo', 'clearance', 'citizenship', 'sponsorshipYes'];

    // Windows count UTF-8 bytes and keep whole characters, like the Go reader.
    const utf8Size = (code) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
    const windowBefore = (text, start, limit) => {
      let from = start;
      let bytes = 0;
      while (from > 0) {
        const unit = text.charCodeAt(from - 1);
        const pair =
          unit >= 0xdc00 && unit <= 0xdfff && from > 1 && (text.charCodeAt(from - 2) & 0xfc00) === 0xd800;
        const size = pair ? 4 : utf8Size(unit);
        if (bytes + size > limit) break;
        bytes += size;
        from -= pair ? 2 : 1;
      }
      return text.slice(from, start);
    };
    const windowAfter = (text, end, limit) => {
      let to = end;
      let bytes = 0;
      while (to < text.length) {
        const code = text.codePointAt(to);
        const size = utf8Size(code);
        if (bytes + size > limit) break;
        bytes += size;
        to += code > 0xffff ? 2 : 1;
      }
      return text.slice(end, to);
    };
    const negates = (negation, text, start, end) => {
      let before = windowBefore(text, start, negation.window);
      let after = windowAfter(text, end, negation.window);
      for (let index = before.length - 1; index >= 0; index -= 1) {
        if (negation.stops.includes(before[index])) {
          before = before.slice(index + 1);
          break;
        }
      }
      for (let index = 0; index < after.length; index += 1) {
        if (negation.stops.includes(after[index])) {
          after = after.slice(0, index);
          break;
        }
      }
      return Boolean(negation.before?.test(before) || negation.after?.test(after));
    };
    const firstMatch = (name, text) => {
      const category = categories[name];
      if (!category?.any) return '';
      for (const match of text.matchAll(category.any)) {
        const end = match.index + match[0].length;
        if (!category.negation || !negates(category.negation, text, match.index, end)) return match[0];
      }
      return '';
    };

    // What posting text says about work authorization: each category's first
    // standing match, and sponsorship decided by the rules' precedence.
    function classifyPolicy(value) {
      const text = String(value || '');
      const matches = Object.fromEntries(CATEGORIES.map((name) => [name, firstMatch(name, text)]));
      const decided = precedence.find((name) => matches[name]);
      return {
        matches,
        sponsorshipNo: Boolean(matches.sponsorshipNo),
        sponsorshipYes: Boolean(matches.sponsorshipYes),
        clearance: Boolean(matches.clearance),
        citizenship: Boolean(matches.citizenship),
        relocationOffered: Boolean(matches.relocationOffered),
        sponsorship: !decided ? '' : decided === 'sponsorshipYes' ? 'yes' : 'no',
      };
    }

    const healthDoc = doc?.health || {};
    const headChars = Number(healthDoc.headChars) || 600;
    const healthRules = (Array.isArray(healthDoc.rules) ? healthDoc.rules : []).map((rule) => ({
      ...rule,
      re: rule.pattern ? compile(rule.pattern) : null,
    }));
    const head = (value) => Array.from(String(value || '')).slice(0, headChars).join('');

    // The posting-health table, in table order. `head` replaces the default
    // head-of-description text for head-scoped rules.
    function healthFlags(input = {}) {
      const description = String(input.description || '').trim();
      const fullText = input.fullText === true;
      const flagged = [];
      for (const rule of healthRules) {
        if (rule.fullTextOnly && !fullText) continue;
        let hit = false;
        if (rule.scope === 'pay') hit = input.payDisclosed !== true && description !== '';
        else if (rule.scope === 'head') hit = rule.re.test(typeof input.head === 'string' ? input.head : head(description));
        else if (rule.scope === 'company') hit = rule.re.test(`${input.company || ''} ${description}`);
        else hit = Boolean(rule.re?.test(description));
        if (!hit && rule.thinBelowWords > 0 && fullText && description) {
          hit = description.split(/\s+/).filter(Boolean).length < rule.thinBelowWords;
        }
        if (hit) {
          flagged.push({ code: rule.code, severity: rule.severity, weight: rule.weight, label: rule.label });
        }
      }
      return flagged;
    }

    const scamDoc = doc?.scam || {};
    const sentenceSplit = new RegExp(scamDoc.sentenceSplit || '(?:[.!?](?:\\s|$)|\\n)+');
    const scamWarning = scamDoc.skipSentencesMatching ? compile(scamDoc.skipSentencesMatching) : null;
    const scamRules = (Array.isArray(scamDoc.rules) ? scamDoc.rules : []).map((rule) => ({
      ...rule,
      re: compile(rule.pattern),
      unlessRe: rule.unless ? compile(rule.unless) : null,
    }));

    // The scam table, sentence by sentence, skipping sentences that warn about
    // scams; each flag carries the sentence that raised it.
    function scamFlags(value) {
      const sentences = String(value || '')
        .split(sentenceSplit)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence && !scamWarning?.test(sentence));
      const flagged = [];
      for (const rule of scamRules) {
        const evidence = sentences.find(
          (sentence) => rule.re.test(sentence) && !rule.unlessRe?.test(sentence),
        );
        if (evidence) {
          flagged.push({ code: rule.code, weight: rule.weight, label: rule.label, advice: rule.advice, evidence });
        }
      }
      return flagged;
    }

    return { classifyPolicy, healthFlags, scamFlags, head };
  }
  // </inline>
  const policyRules = createPolicyEngine(policyRulesDocument());
  const healthFlags = [];
  let riskScore = 0;
  const addHealthFlag = (code, severity, points, label) => {
    riskScore += points;
    healthFlags.push({ code, severity, label, message: label });
  };
  if (ageDays !== null && ageDays >= 60) {
    addHealthFlag(
      'stale_posting',
      'high',
      36,
      `Open ${ageDays} days — elevated ghost-posting risk`,
    );
  } else if (ageDays !== null && ageDays >= 30) {
    addHealthFlag('stale_30d', 'medium', 20, `Posted ${ageDays} days ago — verify active hiring`);
  }
  const tableFlags = policyRules.healthFlags({
    company,
    description,
    fullText: heuristicEligible,
    payDisclosed: Boolean(salaryInsight.display),
    head: `${metaAgeBanner} ${policyRules.head(description)}`,
  });
  for (const flag of tableFlags) addHealthFlag(flag.code, flag.severity, flag.weight, flag.label);
  const reposted = tableFlags.some((flag) => flag.code === 'reposted');
  riskScore = Math.min(100, riskScore);
  const healthScore = Math.max(0, 100 - riskScore);
  const riskLevel = riskScore >= 50 ? 'high' : riskScore >= 25 ? 'medium' : 'low';
  const postingHealth = {
    score: healthScore,
    healthScore,
    riskScore,
    riskLevel,
    level: riskLevel === 'high' ? 'high-risk' : riskLevel === 'medium' ? 'caution' : 'healthy',
    ageDays,
    reposted,
    flags: healthFlags.slice(0, 5),
  };

  // F10 — Visa Sponsorship, Security Clearance & Dealbreaker Policy Radar.
  // Line breaks stay: a negation never reaches across them.
  const policyCorpus = [title, locationValue, descriptionLines || description]
    .filter(Boolean)
    .join('\n')
    .slice(0, 16000);
  const policyEvidence = [];
  const pushEvidence = (snippet) => {
    const clean = text(snippet, 110);
    if (clean && !policyEvidence.includes(clean) && policyEvidence.length < 4) {
      policyEvidence.push(clean);
    }
  };
  const policy = policyRules.classifyPolicy(policyCorpus);
  pushEvidence(policy.matches.sponsorshipNo);
  if (policy.sponsorship === 'yes') pushEvidence(policy.matches.sponsorshipYes);
  pushEvidence(policy.matches.clearance);
  pushEvidence(policy.matches.citizenship);
  const onsiteMatch = policyCorpus.match(
    /\b([1-5])\s*(?:\+\s*)?days?\s+(?:per\s+week\s+|a\s+week\s+)?(?:in[\s-]+office|on[\s-]*site|in\s+person)\b/i,
  );
  if (onsiteMatch) pushEvidence(onsiteMatch[0]);
  const noRelocation = /\bno\s+relocation(?:\s+assistance)?\b/i.test(policyCorpus);
  const policySignals = {
    sponsorship: policy.sponsorship || 'unspecified',
    visaSponsorship:
      policy.sponsorship === 'no' ? 'none' : policy.sponsorship === 'yes' ? 'available' : 'unspecified',
    clearance: policy.clearance ? text(policy.matches.clearance, 48) : 'none',
    securityClearance: policy.clearance ? 'required' : 'none',
    citizenshipRequired: policy.citizenship,
    onsiteDays: onsiteMatch ? Number(onsiteMatch[1]) : null,
    remoteRestriction: onsiteMatch ? `${onsiteMatch[1]} days/week on-site` : '',
    relocation: policy.relocationOffered ? 'offered' : noRelocation ? 'none' : 'unspecified',
    evidence: policyEvidence,
  };

  // F9 — Recruiter & Hiring Contact Clipper
  const contacts = [];
  const profileKey = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/^https?:\/\/(?:www\.)?/, '')
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '');
  const addContact = (rawContact) => {
    if (!rawContact) return;
    const name = personName(rawContact.name);
    const role = text(rawContact.role, 120);
    const email = text(rawContact.email, 140).toLowerCase();
    const linkedinUrl = text(rawContact.linkedinUrl, 240);
    if (!name && !email && !linkedinUrl) return;
    if (
      email &&
      /^(?:privacy|support|help|accessibility|accommodations|press|security|legal|noreply|no-reply|info)@/i.test(
        email,
      )
    ) {
      return;
    }
    // Same email, same profile, or same name where one side lacks the identifier:
    // merge the missing identifier instead of listing the person twice.
    const urlKey = profileKey(linkedinUrl);
    const existing = contacts.find(
      (c) =>
        (email && c.email === email) ||
        (urlKey && profileKey(c.linkedinUrl) === urlKey) ||
        (name &&
          c.name.toLowerCase() === name.toLowerCase() &&
          (!email || !c.email) &&
          (!urlKey || !c.linkedinUrl)),
    );
    if (existing) {
      if (!existing.email && email) existing.email = email;
      if (!existing.linkedinUrl && linkedinUrl) existing.linkedinUrl = linkedinUrl;
      return;
    }
    if (contacts.length >= 5) return;
    contacts.push({
      name: name || (email ? email.split('@')[0].replace(/[._-]+/g, ' ') : 'Hiring Team'),
      role: role || 'Recruiting / Hiring Team',
      email,
      linkedinUrl,
      source: rawContact.source || 'job-page',
    });
  };
  if (linkedinPost) {
    if (linkedinPost.author && !linkedinPost.authorIsCompany) {
      addContact({
        name: linkedinPost.author,
        role: linkedinPost.authorHeadline || 'Post author',
        linkedinUrl: linkedinPost.authorUrl,
        source: 'linkedin-post-author',
      });
    }
    const authorParts = linkedinPost.author
      .toLowerCase()
      .split(/\s+/)
      .filter((part) => part.length >= 3);
    for (const email of linkedinPost.emails) {
      const local = email.split('@')[0];
      addContact({
        name:
          !linkedinPost.authorIsCompany && authorParts.some((part) => local.includes(part))
            ? linkedinPost.author
            : '',
        role: 'Recruiting Contact',
        email,
        source: 'linkedin-post-email',
      });
    }
    for (const mention of linkedinPost.mentions) {
      addContact({
        name: mention.name,
        role: 'Mentioned in post',
        linkedinUrl: mention.url,
        source: 'linkedin-post-mention',
      });
    }
  }
  if (linkedinJobPage) {
    // "Meet the hiring team" cards; anchors are usually relative (/in/<slug>).
    const seenAnchors = [];
    for (const root of [
      ...queryAll(doc, '.job-details-people-who-can-help__section'),
      ...queryAll(doc, '.hirer-card__hirer-information'),
      ...queryAll(doc, '.jobs-poster__wrapper'),
    ].slice(0, 8)) {
      for (const anchor of queryAll(root, 'a[href*="/in/"]').slice(0, 8)) {
        if (seenAnchors.includes(anchor)) continue;
        seenAnchors.push(anchor);
        const url = profileUrl(anchor.getAttribute?.('href') || anchor.href || '');
        if (!url) continue;
        const card =
          anchor.closest?.(
            '.hirer-card__hirer-information, .jobs-poster__wrapper, .artdeco-entity-lockup, li',
          ) || root;
        const name =
          personName(
            richText(
              queryOne(
                card,
                '.jobs-poster__name, .hirer-card__hirer-name, .artdeco-entity-lockup__title, strong',
              ),
              200,
            ),
          ) ||
          personName(richText(anchor, 200).split('\n')[0]) ||
          personName(anchor.getAttribute?.('aria-label'));
        const headline = text(
          richText(
            queryOne(
              card,
              '.hirer-card__hirer-job-title, .artdeco-entity-lockup__subtitle, .jobs-poster__headline, .linked-area .t-black--light',
            ),
            200,
          ).replace(/\n+/g, ' '),
          100,
        );
        addContact({
          name,
          role: headline ? `Hiring team · ${headline}` : 'Hiring team',
          linkedinUrl: url,
          source: 'linkedin-hiring-team',
        });
      }
    }
  }
  // Feed pages hold other people's posts and comments: never scan them page-wide.
  if (
    !linkedinPostMode &&
    posting?.applicationContact &&
    typeof posting.applicationContact === 'object'
  ) {
    addContact({
      name: posting.applicationContact.name,
      role: posting.applicationContact.contactType || 'Application Contact',
      email: posting.applicationContact.email,
      linkedinUrl: posting.applicationContact.url,
      source: 'json-ld',
    });
  }
  for (const selector of linkedinPostMode
    ? []
    : [
        '.hirer-card__hirer-information',
        '.jobs-poster__wrapper',
        '[data-testid="hiring-team-card"]',
        '.recruiter-card',
      ]) {
    let card = null;
    try {
      card = doc.querySelector(selector);
    } catch {
      continue;
    }
    if (!card) continue;
    const link = card.querySelector?.('a[href*="linkedin.com/in/"]');
    const titleEl = card.querySelector?.(
      '.hirer-card__hirer-job-title, .linked-area .t-black--light, p, span',
    );
    addContact({
      name: link?.textContent || card.querySelector?.('strong, h3, h4')?.textContent,
      role: titleEl?.textContent || 'Hiring Team',
      linkedinUrl: link?.href || link?.getAttribute?.('href') || '',
      source: 'hiring-card',
    });
  }
  let anchorScan = 0;
  for (const anchor of linkedinPostMode ? [] : doc.querySelectorAll?.('a[href]') || []) {
    if (anchorScan > 80 || contacts.length >= 5) break;
    anchorScan += 1;
    const rawHref = String(anchor.getAttribute?.('href') || anchor.href || '').trim();
    if (/^mailto:/i.test(rawHref)) {
      const addr = rawHref
        .replace(/^mailto:/i, '')
        .split('?')[0]
        .trim();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
        addContact({
          name: anchor.textContent && !anchor.textContent.includes('@') ? anchor.textContent : '',
          role: 'Recruiting Contact',
          email: addr,
          source: 'mailto',
        });
      }
    } else if (/linkedin\.com\/in\/[a-z0-9_-]+/i.test(rawHref)) {
      let resolvedProfile = rawHref;
      try {
        const parsed = new URL(rawHref, pageUrl);
        parsed.search = '';
        parsed.hash = '';
        resolvedProfile = parsed.toString();
      } catch {
        // Keep rawHref
      }
      addContact({
        name: anchor.textContent,
        role: 'Hiring Contact',
        linkedinUrl: resolvedProfile,
        source: 'linkedin-link',
      });
    }
  }

  // F16 — Clean Markdown Snapshot for Offline Reader Vault
  const postFallbackTitle = linkedinPost
    ? `${linkedinPost.hiring ? 'Hiring post' : 'LinkedIn post'}${linkedinPost.author ? ` by ${linkedinPost.author}` : ''}`
    : '';
  const resolvedTitle =
    title ||
    postFallbackTitle ||
    text(onLinkedIn ? String(doc.title || '').replace(/^\s*\(\d+\+?\)\s*/, '') : doc.title, 300) ||
    'Untitled Role';
  const snapshotLines = [
    `# ${resolvedTitle}${company ? ` — ${company}` : ''}`,
    '',
    locationValue ? `- **Location:** ${locationValue}` : '',
    workplaceType ? `- **Workplace:** ${workplaceType}` : '',
    employmentTypes.length ? `- **Employment:** ${employmentTypes.join(', ')}` : '',
    salaryInsight.display ? `- **Compensation:** ${salaryInsight.display}` : '',
    ats !== 'generic' ? `- **ATS:** ${ats}${externalId ? ` (${externalId})` : ''}` : '',
    linkedinPost
      ? `- **LinkedIn post:** ${linkedinPost.author || 'Unknown author'}${linkedinPost.postedAgo ? ` (${linkedinPost.postedAgo})` : ''}`
      : '',
    canonicalUrl ? `- **Canonical URL:** ${canonicalUrl}` : '',
    topSkills.length ? `- **Key Skills:** ${topSkills.join(', ')}` : '',
    '',
    '## Job Description',
    '',
    description ? description.slice(0, 15000) : '_No description text extracted._',
  ].filter((line, idx, arr) => line !== '' || arr[idx - 1] !== '');
  const snapshotMarkdown = snapshotLines.join('\n').slice(0, 16500);

  // Contract subtype & normalized employment type detection (inline for executeScript)
  const typeSample = `${text(posting?.employmentType, 120)} ${employmentTypes.join(' ')} ${resolvedTitle} ${description.slice(0, 3500)}`.toLowerCase();
  let contractType = '';
  if (/\b(?:c2c|corp[\s-]*to[\s-]*corp|corp\s*2\s*corp)\b/.test(typeSample)) contractType = 'c2c';
  else if (/\b(?:contract[\s-]*to[\s-]*hire|temp[\s-]*to[\s-]*hire|c2h|right[\s-]*to[\s-]*hire)\b/.test(typeSample))
    contractType = 'contract_to_hire';
  else if (/\b(?:1099|independent\s+contractor)\b/.test(typeSample)) contractType = '1099';
  else if (/\b(?:w[\s-]?2\s*(?:contract|only|contractor|hourly|role|position)|contract\s*\(\s*w[\s-]?2\s*\))\b/.test(typeSample))
    contractType = 'w2';
  else if (/\b(?:fractional)\b/.test(typeSample)) contractType = 'fractional';
  else if (/\b(?:freelance|freelancer)\b/.test(typeSample)) contractType = 'freelance';

  let normalizedEmploymentType = '';
  if (/\b(?:intern|internship|co[\s-]?op)\b/.test(typeSample)) normalizedEmploymentType = 'internship';
  else if (/\b(?:part[\s-]*time|20\s*(?:hrs?|hours?)\s*(?:\/|\s*per\s*)?(?:wk|week)|25\s*(?:hrs?|hours?))\b/.test(typeSample))
    normalizedEmploymentType = 'part_time';
  else if (contractType || /\b(?:contract|contractor)\b/.test(typeSample))
    normalizedEmploymentType = 'contract';
  else if (/\b(?:temporary|seasonal|fixed[\s-]*term)\b/.test(typeSample))
    normalizedEmploymentType = 'temporary';
  else if (/\b(?:full[\s-]*time|permanent|fte)\b/.test(typeSample))
    normalizedEmploymentType = 'full_time';

  return {
    url: pageUrl,
    canonicalUrl,
    fingerprint,
    ats,
    externalId,
    title: resolvedTitle,
    company,
    location: locationValue,
    description,
    employmentType: text(posting?.employmentType, 200) || normalizedEmploymentType,
    contractType,
    salary: text(legacySalary(posting?.baseSalary, salaryInsight), 300),
    datePosted: text(posting?.datePosted, 100) || datePostedValue,
    validThrough: text(posting?.validThrough, 100),
    contacts,
    snapshotMarkdown,
    insights: {
      employmentTypes,
      normalizedEmploymentType,
      contractType,
      workplaceType,
      salary: salaryInsight,
      validThrough: validThroughInsight,
      seniority,
      skills: topSkills,
      completeness,
      readingTime,
      complexity,
      companyDomain,
      postingHealth,
      policySignals,
      applicants: linkedinMeta.applicants,
      signals: signals.slice(0, 8),
    },
    post: linkedinPost
      ? {
          kind: 'linkedin-post',
          url: linkedinPost.urn
            ? `https://www.linkedin.com/feed/update/${linkedinPost.urn}`
            : postPermalink || canonicalUrl,
          urn: linkedinPost.urn,
          author: linkedinPost.author,
          authorHeadline: linkedinPost.authorHeadline,
          authorUrl: linkedinPost.authorUrl,
          postedAgo: linkedinPost.postedAgo,
          text: linkedinPost.text.slice(0, 4000),
          roles: linkedinPost.roles,
          links: linkedinPost.links,
          hashtags: linkedinPost.hashtags,
          hiringSignals: linkedinPost.hiringSignals,
          hiring: linkedinPost.hiring,
        }
      : null,
    applyUrl,
    source: (() => {
      if (linkedinPost) return 'LinkedIn post';
      try {
        return new URL(canonicalUrl).hostname;
      } catch {
        return '';
      }
    })(),
    embeddedAtsOrigins: embeddedAtsOrigins.slice(0, 5),
    detectedAt: new Date().toISOString(),
    detection: {
      method,
      confidence: linkedinPostMode
        ? !linkedinPost
          ? 0.2
          : !linkedinPost.hiring
            ? linkedinPost.hiringSignals.length
              ? 0.35
              : 0.3
            : aggregatorPreferred || postJobCardPreferred || advertisedIdentities.length > 0
              ? title && company
                ? 0.88
                : 0.82
              : title && company
                ? 0.72
                : title
                  ? 0.6
                  : 0.5
        : posting
          ? 0.98
          : title && company
            ? 0.86
            : title
              ? 0.68
              : 0.4,
    },
  };
}

/**
 * F12 — Self-contained job-board / feed card scanner for LinkedIn, Indeed,
 * Greenhouse, Lever, Ashby, Workable, Rippling, Gem, and career portals.
 * Injected via scripting.executeScript or run from job-overlay.js.
 */
// A careers page wrapped around an embedded ATS often carries only its own
// heading; the posting lives in the frame. Returns the frame's job when the
// wrapper is that thin, or null to keep the wrapper's.
export function preferEmbeddedJob(top, frameJobs) {
  const origins = new Set(Array.isArray(top?.embeddedAtsOrigins) ? top.embeddedAtsOrigins : []);
  if (!origins.size) return null;
  const length = (job) => String(job?.description || '').trim().length;
  const frame = (Array.isArray(frameJobs) ? frameJobs : [])
    .filter((job) => {
      try {
        return Boolean(job?.canonicalUrl && job.title && origins.has(new URL(job.url).origin));
      } catch {
        return false;
      }
    })
    .sort((a, b) => length(b) - length(a))[0];
  if (!frame || length(frame) < 200) return null;
  const thin = !top?.canonicalUrl || !top.title || length(top) < Math.min(600, length(frame) / 2);
  if (!thin) return null;
  return { ...frame, embeddedAtsOrigins: [...origins].slice(0, 5) };
}

export function extractFeedJobCards(href, suppliedDocument) {
  const doc = suppliedDocument || document;
  const baseHref = href || (typeof location !== 'undefined' ? location.href : '');
  const clean = (v, max = 180) =>
    String(v || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  const normalizeUrl = (raw) => {
    try {
      const u = new URL(raw, baseHref);
      if (!['http:', 'https:'].includes(u.protocol)) return '';
      u.hash = '';
      u.username = '';
      u.password = '';
      u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
      const linkedIn = /(^|\.)linkedin\.com$/.test(u.hostname);
      for (const k of [...u.searchParams.keys()]) {
        const lk = k.toLowerCase();
        if (
          lk === 'currentjobid' ||
          lk === 'jk' ||
          lk === 'gh_jid' ||
          lk === 'jl' ||
          lk === 'job_id'
        ) {
          continue;
        }
        if (
          lk.startsWith('utm_') ||
          lk.includes('token') ||
          [
            'refid',
            'trackingid',
            'trk',
            'from',
            'tk',
            'gh_src',
            'lever-source',
            'fbclid',
            'gclid',
          ].includes(lk) ||
          (linkedIn &&
            [
              'ebp',
              'origin',
              'originaltrackingid',
              'position',
              'pagenum',
              'savedsearchid',
              'eblasttrackingid',
            ].includes(lk))
        ) {
          u.searchParams.delete(k);
        }
      }
      u.searchParams.sort();
      u.pathname = u.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return u.toString();
    } catch {
      return '';
    }
  };

  const looksLikeJobLink = (rawUrl) => {
    try {
      const u = new URL(rawUrl);
      const host = u.hostname.toLowerCase();
      const path = u.pathname.toLowerCase();
      if (/(^|\.)linkedin\.com$/.test(host)) {
        return (
          /\/jobs\/view\/(?:[^/]*-)?\d+(?:\/|$)/.test(path) || u.searchParams.has('currentJobId')
        );
      }
      if (/(^|\.)indeed\.com$/.test(host)) {
        return /\/(?:viewjob|rc\/clk)/.test(path) || u.searchParams.has('jk');
      }
      if (
        /(greenhouse\.io|grnh\.se|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|breezy\.hr|bamboohr\.com)/.test(
          host,
        )
      ) {
        return path.split('/').filter(Boolean).length >= 2;
      }
      return /\/(?:jobs?|careers?|openings?|positions?|roles?)\/[a-z0-9_-]{3,}/i.test(path);
    } catch {
      return false;
    }
  };

  const atsFromUrl = (rawUrl) => {
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (/(^|\.)(greenhouse\.io|grnh\.se)$/.test(host)) return 'greenhouse';
      if (/(^|\.)lever\.co$/.test(host)) return 'lever';
      if (/(^|\.)(myworkdayjobs|myworkdaysite)\.com$/.test(host)) return 'workday';
      if (/(^|\.)ashbyhq\.com$/.test(host)) return 'ashby';
      if (/(^|\.)smartrecruiters\.com$/.test(host)) return 'smartrecruiters';
      if (/(^|\.)workable\.com$/.test(host)) return 'workable';
      if (/(^|\.)rippling\.com$/.test(host)) return 'rippling';
      if (/(^|\.)gem\.com$/.test(host)) return 'gem';
      if (/(^|\.)linkedin\.com$/.test(host)) return 'linkedin';
      if (/(^|\.)indeed\.com$/.test(host)) return 'indeed';
      return 'generic';
    } catch {
      return 'generic';
    }
  };

  const seen = new Set();
  const cards = [];
  const anchors = doc.querySelectorAll?.('a[href]') || [];
  let index = 0;
  for (const anchor of anchors) {
    if (cards.length >= 50) break;
    const rawHref = anchor.getAttribute?.('href') || anchor.href || '';
    const canonicalUrl = normalizeUrl(rawHref);
    if (!canonicalUrl || !looksLikeJobLink(canonicalUrl) || seen.has(canonicalUrl)) continue;
    const container =
      anchor.closest?.(
        '[data-job-id], [data-jk], .job-card-container, .jobs-search-results__list-item, .job_seen_beacon, .opening, .posting, [data-testid*="job-card" i], li, article, tr',
      ) || anchor.parentElement;
    const rawTitle = clean(
      anchor.getAttribute?.('aria-label') ||
        container?.querySelector?.('h2, h3, h4, .job-card-list__title, .jobTitle, .posting-title')
          ?.textContent ||
        anchor.textContent,
      160,
    );
    if (!rawTitle || /^(?:apply|view|learn more|read more|details|save)$/i.test(rawTitle)) continue;
    const rawCompany = clean(
      container?.querySelector?.(
        '.job-card-container__primary-description, .companyName, [data-testid="company-name"], .company',
      )?.textContent || '',
      140,
    );
    const rawLocation = clean(
      container?.querySelector?.(
        '.job-card-container__metadata-item, .companyLocation, [data-testid="text-location"], .location',
      )?.textContent || '',
      140,
    );
    seen.add(canonicalUrl);
    index += 1;
    const cardId = `lj-card-${index}`;
    try {
      (container || anchor).setAttribute?.('data-lj-card-id', cardId);
    } catch {
      // Non-DOM stub in unit tests.
    }
    const ats = atsFromUrl(canonicalUrl);
    let externalId = '';
    try {
      const parsed = new URL(canonicalUrl);
      const parts = parsed.pathname.split('/').filter(Boolean);
      while (
        parts.length > 1 &&
        /^(?:apply|application|applymanually|autofillwithresume|usemylastapplication)$/i.test(
          parts.at(-1),
        )
      )
        parts.pop();
      externalId =
        parsed.searchParams.get('currentJobId') ||
        parsed.searchParams.get('jk') ||
        parsed.searchParams.get('gh_jid') ||
        parts.at(-1) ||
        '';
      if (ats === 'linkedin') externalId = [...externalId.matchAll(/\d{4,}/g)].at(-1)?.[0] || '';
    } catch {
      externalId = '';
    }
    cards.push({
      cardId,
      url: canonicalUrl,
      canonicalUrl,
      ats,
      externalId,
      title: rawTitle,
      company: rawCompany,
      location: rawLocation,
    });
  }
  return cards;
}

/**
 * Self-contained active-tab person/recruiter lead extractor for LinkedIn profiles
 * (`linkedin.com/in/...`) and hiring posts. Injected on explicit user gesture via
 * `scripting.executeScript`; never scrapes background pages.
 */
export function extractPersonLead(href, suppliedDocument) {
  const doc = suppliedDocument || document;
  const pageUrl = href || (typeof location !== 'undefined' ? location.href : '');
  const clean = (value, max = 200) =>
    String(value || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  let parsed = null;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname || '';
  const onLinkedIn = /(^|\.)linkedin\.com$/.test(host);
  const isProfilePage = onLinkedIn && /^\/in\/[a-z0-9%._-]+\/?/i.test(path);
  const isPostPage =
    onLinkedIn && (/^\/feed\/update\//i.test(path) || /^\/posts\//i.test(path));
  if (!isProfilePage && !isPostPage) return null;

  const queryText = (selectors, max = 180) => {
    for (const sel of selectors) {
      let el = null;
      try {
        el = doc.querySelector?.(sel);
      } catch {
        continue;
      }
      const val = clean(el?.textContent, max);
      if (val) return val;
    }
    return '';
  };
  const metaContent = (selectors, max = 240) => {
    for (const sel of selectors) {
      let el = null;
      try {
        el = doc.querySelector?.(sel);
      } catch {
        continue;
      }
      const val = clean(el?.getAttribute?.('content') || el?.content, max);
      if (val) return val;
    }
    return '';
  };

  let fullName = '';
  let headline = '';
  let companyName = '';
  let linkedinUrl = '';
  let email = '';

  if (isProfilePage) {
    const cleanProfile = new URL(parsed.toString());
    cleanProfile.search = '';
    cleanProfile.hash = '';
    cleanProfile.hostname = 'www.linkedin.com';
    linkedinUrl = cleanProfile.toString().replace(/\/$/, '');

    fullName = queryText(
      [
        'main h1',
        'h1.text-heading-xlarge',
        '.pv-text-details__left-panel h1',
        'h1',
      ],
      120,
    );
    if (!fullName) {
      const ogTitle = metaContent(['meta[property="og:title"]', 'meta[name="twitter:title"]'], 160);
      if (ogTitle) {
        fullName = clean(ogTitle.split(/\s*[-|–—]\s*/)[0], 120);
      }
    }
    if (!fullName && doc.title) {
      fullName = clean(
        String(doc.title)
          .replace(/^\s*\(\d+\+?\)\s*/, '')
          .split(/\s*[-|–—]\s*/)[0],
        120,
      );
    }

    headline = queryText(
      [
        'main .text-body-medium.break-words',
        '.pv-text-details__left-panel .text-body-medium',
        '[data-generated-suggestion-target] .text-body-medium',
      ],
      200,
    );
    if (!headline) {
      const ogTitle = metaContent(['meta[property="og:title"]'], 200);
      const parts = ogTitle.split(/\s*[-–—]\s*/);
      if (parts.length >= 2 && !/linkedin/i.test(parts[1])) {
        headline = clean(parts[1], 180);
      }
    }

    companyName = queryText(
      [
        'button[aria-label^="Current company:"]',
        '[data-field="experience_company_logo"] span[aria-hidden="true"]',
        '.pv-text-details__right-panel-item-text',
      ],
      120,
    );
    if (/^current company:/i.test(companyName)) {
      companyName = clean(companyName.replace(/^current company:\s*/i, ''), 120);
    }
  } else if (isPostPage) {
    fullName = queryText(
      [
        '.update-components-actor__title span[aria-hidden="true"]',
        '.feed-shared-actor__name span[aria-hidden="true"]',
        '.update-components-actor__name',
        'article a[href*="/in/"] span[aria-hidden="true"]',
        'article a[href*="/in/"]',
      ],
      120,
    );
    headline = queryText(
      [
        '.update-components-actor__description span[aria-hidden="true"]',
        '.feed-shared-actor__description span[aria-hidden="true"]',
        '.update-components-actor__description',
      ],
      200,
    );
    const authorAnchor = doc.querySelector?.(
      '.update-components-actor__meta-link[href*="/in/"], .update-components-actor__container-link[href*="/in/"], article a[href*="/in/"]',
    );
    const rawHref = authorAnchor?.getAttribute?.('href') || authorAnchor?.href || '';
    if (rawHref) {
      try {
        const u = new URL(rawHref, pageUrl);
        u.search = '';
        u.hash = '';
        u.hostname = 'www.linkedin.com';
        linkedinUrl = u.toString().replace(/\/$/, '');
      } catch {
        // Ignore invalid author URL.
      }
    }
  }

  // Parse company from headline ("Senior Technical Recruiter at Stripe" or "EM @ Linear")
  if (!companyName && headline) {
    const atMatch = headline.match(/\b(?:at|@)\s+([A-Z0-9][^|,•·/\n]{1,60})/i);
    if (atMatch?.[1]) {
      companyName = clean(atMatch[1].replace(/\s*\(.*?\)\s*$/, ''), 100);
    }
  }

  // Visible mailto link if present
  const mailAnchor = doc.querySelector?.('a[href^="mailto:"]');
  if (mailAnchor) {
    const addr = String(mailAnchor.getAttribute?.('href') || mailAnchor.href || '')
      .replace(/^mailto:/i, '')
      .split('?')[0]
      .trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) email = addr;
  }

  if (!fullName || /^linkedin$/i.test(fullName)) return null;

  const roleHaystack = `${headline} ${companyName}`.toLowerCase();
  let relationship = 'other';
  if (
    /\b(?:staffing|agency|search\s+firm|headhunter|recruiting\s+firm|executive\s+search|teksystems|randstad|robert\s+half|insight\s+global|kforce|apex\s+systems|motion\s+recruitment|cybercoders|hays|adecco|kelly\s+services)\b/.test(
      roleHaystack,
    )
  ) {
    relationship = 'staffing_agency';
  } else if (
    /\b(?:recruiter|recruiting|talent\s+acquisition|sourcer|talent\s+partner|people\s+partner|hiring\s+coordinator)\b/.test(
      roleHaystack,
    )
  ) {
    relationship = 'recruiter';
  } else if (/\b(?:co[\s-]?founder|founder|ceo|cto|chief\s+technology|chief\s+executive)\b/.test(roleHaystack)) {
    relationship = 'founder';
  } else if (
    /\b(?:engineering\s+manager|hiring\s+manager|director\s+of|vp\s+of|vice\s+president|head\s+of|staff\s+engineer|principal\s+engineer|tech\s+lead|team\s+lead)\b/.test(
      roleHaystack,
    )
  ) {
    relationship = 'hiring_manager';
  }

  return {
    isProfilePage,
    isPostPage,
    fullName,
    role: headline,
    companyName,
    linkedinUrl,
    email,
    relationship,
    source: 'linkedin',
    confidence: isProfilePage ? 0.92 : 0.78,
  };
}
