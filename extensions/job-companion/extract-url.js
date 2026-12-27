// Canonical job URL normalization, ATS provider/identity derivation,
// fingerprinting, and embedded-frame preference for extract.js (pageDep registrar).
export function registerExtractUrl() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.canonical) return ns;

  const TRACKING_PARAMS = new Set([
    'fbclid',
    'gclid',
    'gh_src',
    'lever-source',
    'mc_cid',
    'mc_eid',
  ]);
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
  const GLASSDOOR_TRACKING = new Set([
    'vt',
    'pos',
    'guid',
    'cs',
    'cb',
    'joblistingid',
    'src',
    'ao',
  ]);
  const ZIPRECRUITER_TRACKING = new Set(['lvk', 'tsid', 'mid', 'campaign', 'ref', 'source']);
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

  const HTML_ENTITIES = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    mdash: '—',
    nbsp: ' ',
    ndash: '–',
    quot: '"',
    rsquo: '’',
  };

  const decodeEntities = (raw) =>
    raw.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, ref) => {
      if (ref[0] === '#') {
        const code =
          ref[1] === 'x' || ref[1] === 'X'
            ? Number.parseInt(ref.slice(2), 16)
            : Number.parseInt(ref.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return HTML_ENTITIES[ref.toLowerCase()] ?? match;
    });

  const text = (value, limit = 20000) =>
    decodeEntities(String(value || '').replace(/<[^>]+>/g, ' '))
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

  const removableQueryParam = (key, url) => {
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
  };

  const withoutApplySteps = (parts) => {
    const kept = [...parts];
    while (kept.length > 1 && APPLY_STEP_SEGMENT.test(kept.at(-1))) kept.pop();
    return kept;
  };

  const trailingLinkedInId = (value) =>
    [...String(value || '').matchAll(/\d{4,}/g)].at(-1)?.[0] || '';

  const identityTenant = (rawUrl, ats) => {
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
  };

  const canonical = (rawUrl) => {
    try {
      const url = new URL(rawUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
      url.hash = '';
      url.username = '';
      url.password = '';
      url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
      for (const key of [...url.searchParams.keys()]) {
        if (removableQueryParam(key, url)) url.searchParams.delete(key);
      }
      url.searchParams.sort();
      url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return url.toString();
    } catch {
      return '';
    }
  };

  const atsFor = (rawUrl) => {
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
    if (/(^|\.)amazon\.jobs$/.test(hostname)) return 'amazon';
    if (/(^|\.)linkedin\.com$/.test(hostname)) return 'linkedin';
    if (/(^|\.)indeed\.com$/.test(hostname)) return 'indeed';
    if (/(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/.test(hostname)) return 'glassdoor';
    if (/(^|\.)ziprecruiter\.(com|co\.uk)$/.test(hostname)) return 'ziprecruiter';
    if (/(^|\.)dice\.com$/.test(hostname)) return 'dice';
    if (/(^|\.)(wellfound|angel)\.co(m)?$/.test(hostname)) return 'wellfound';
    if (/(^|\.)joinhandshake\.com$/.test(hostname)) return 'handshake';
    return 'generic';
  };

  const atsIdentity = (rawUrl, { keepLinkedInSlug = false } = {}) => {
    const canonicalUrl = canonical(rawUrl);
    let url;
    try {
      url = new URL(canonicalUrl);
    } catch {
      return { ats: 'generic', externalId: '' };
    }
    const ats = atsFor(canonicalUrl);
    if (ats === 'generic') return { ats: 'generic', externalId: '' };
    const parts = url.pathname.split('/').filter(Boolean);
    const slug = parts.at(-1) || '';
    let externalId = '';
    if (ats === 'greenhouse') {
      externalId =
        url.searchParams.get('gh_jid') ||
        url.searchParams.get('token') ||
        slug.match(/[a-z0-9-]+/i)?.[0] ||
        '';
    } else if (ats === 'lever' || ats === 'ashby') {
      externalId = withoutApplySteps(parts).at(-1) || '';
    } else if (ats === 'smartrecruiters') {
      externalId = parts.findLast?.((part) => /\d/.test(part)) || slug;
    } else if (ats === 'workday') {
      const jobSlug = withoutApplySteps(parts).at(-1) || '';
      externalId =
        url.searchParams.get('jobId') ||
        url.searchParams.get('requisitionId') ||
        jobSlug.match(/(?:^|[_-])([a-z]{1,6}-?\d{3,})$/i)?.[1] ||
        jobSlug;
    } else if (ats === 'icims') {
      const jobsIdx = parts.indexOf('jobs');
      externalId =
        (jobsIdx >= 0 ? parts[jobsIdx + 1] : '') ||
        url.searchParams.get('jobId') ||
        parts.findLast?.((part) => /^\d+$/.test(part)) ||
        slug;
    } else if (ats === 'taleo') {
      externalId =
        url.searchParams.get('job') ||
        url.searchParams.get('rid') ||
        parts.findLast?.((part) => /\d{3,}/.test(part)) ||
        slug;
    } else if (ats === 'bamboohr') {
      const jobsIdx = parts.indexOf('careers');
      externalId = (jobsIdx >= 0 ? parts[jobsIdx + 1] : slug) || '';
    } else if (ats === 'jazzhr') {
      const applyIdx = parts.findIndex((part) => /^apply$/i.test(part));
      externalId = (applyIdx >= 0 ? parts[applyIdx + 1] : slug) || '';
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
        'eightfold',
        'oraclecloud',
      ].includes(ats)
    ) {
      const cleanParts = parts.filter(
        (part) => !/^(apply|new|c|o|j|jobs|job|positions|openings|postings|careers)$/i.test(part),
      );
      externalId =
        url.searchParams.get('jobReqId') ||
        url.searchParams.get('jobId') ||
        (ats === 'eightfold' && url.searchParams.get('pid')) ||
        cleanParts.at(-1) ||
        '';
    } else if (ats === 'successfactors') {
      // Employers share these hosts and number their jobs alike.
      const requisition = url.searchParams.get('career_job_req_id');
      const employer = url.searchParams.get('company');
      externalId = requisition
        ? [employer, requisition].filter(Boolean).join(':')
        : url.searchParams.get('jobReqId') ||
          url.searchParams.get('jobId') ||
          parts.findLast?.((part) => /^\d+$/.test(part)) ||
          '';
    } else if (ats === 'linkedin') {
      externalId = url.searchParams.get('currentJobId') || '';
      if (!externalId) {
        const viewIndex = parts.indexOf('view');
        externalId = (viewIndex >= 0 ? parts[viewIndex + 1] : slug) || '';
      }
      externalId = keepLinkedInSlug
        ? trailingLinkedInId(externalId) || externalId
        : trailingLinkedInId(externalId);
    } else if (ats === 'indeed') {
      externalId = url.searchParams.get('jk') || url.searchParams.get('vjk') || '';
    } else if (ats === 'glassdoor') {
      externalId =
        url.searchParams.get('jl') ||
        url.searchParams.get('jobListingId') ||
        slug.match(/(\d{6,})/)?.[1] ||
        '';
    } else if (ats === 'ziprecruiter') {
      externalId =
        url.searchParams.get('job_id') ||
        url.searchParams.get('jid') ||
        (/\d/.test(slug) && slug.match(/([a-zA-Z0-9_-]{8,})/)?.[1]) ||
        '';
    } else if (ats === 'dice') {
      externalId = slug.match(/([a-zA-Z0-9-]{8,})/)?.[1] || slug || '';
    } else if (ats === 'wellfound') {
      externalId = slug.match(/(\d{5,})/)?.[1] || slug || '';
    } else if (ats === 'handshake') {
      const jobsIdx = parts.indexOf('jobs');
      externalId = (jobsIdx >= 0 ? parts[jobsIdx + 1] : slug) || '';
    }
    return { ats, externalId };
  };

  const fingerprintJob = (job) => {
    const canonicalUrl = canonical(job?.canonicalUrl || job?.url || '');
    const { ats, externalId } = atsIdentity(canonicalUrl);
    if (ats !== 'generic' && externalId) {
      return [ats, identityTenant(canonicalUrl, ats), externalId.toLowerCase()]
        .filter(Boolean)
        .join(':');
    }
    const identity = [canonicalUrl, text(job?.company, 200), text(job?.title, 200)]
      .join('|')
      .toLowerCase();
    return `url:${hash(identity)}`;
  };

  const preferEmbeddedJob = (top, frameJobs) => {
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
  };

  const linkedinUrnPattern = /urn:li:(activity|share|ugcPost):(\d{6,})/i;
  const linkedinUrnFromPath = (rawPath) => {
    const match =
      String(rawPath || '').match(linkedinUrnPattern) ||
      String(rawPath || '').match(/-(activity|ugcPost|share)-(\d{6,})/i);
    return match ? `urn:li:${match[1]}:${match[2]}` : '';
  };
  const linkedinUrnOf = (element) => {
    const read = (node) => {
      for (const attribute of ['data-urn', 'data-id', 'data-activity-urn', 'data-entity-urn']) {
        const match = String(node?.getAttribute?.(attribute) || '').match(linkedinUrnPattern);
        if (match) return `urn:li:${match[1]}:${match[2]}`;
      }
      return '';
    };
    let nested = null;
    try {
      nested =
        element?.querySelector?.(
          '[data-urn*="urn:li:activity"], [data-urn*="urn:li:share"], [data-urn*="urn:li:ugcPost"], [data-activity-urn]',
        ) || null;
    } catch {
      nested = null;
    }
    const own = read(element) || read(nested);
    if (own) return own;
    let anchors = [];
    try {
      anchors = Array.from(
        element?.querySelectorAll?.('a[href*="/feed/update/"], a[href*="/posts/"]') || [],
      ).slice(0, 8);
    } catch {
      anchors = [];
    }
    for (const anchor of anchors) {
      let href = String(anchor.getAttribute?.('href') || anchor.href || '');
      try {
        href = decodeURIComponent(href);
      } catch {
        // Keep the raw href.
      }
      const match = linkedinUrnFromPath(href);
      if (match) return match;
    }
    return '';
  };

  ns.decodeEntities = decodeEntities;
  ns.text = text;
  ns.hash = hash;
  ns.canonical = canonical;
  ns.atsFor = atsFor;
  ns.atsIdentity = atsIdentity;
  ns.identityTenant = identityTenant;
  ns.fingerprintJob = fingerprintJob;
  ns.preferEmbeddedJob = preferEmbeddedJob;
  ns.linkedinUrnFromPath = linkedinUrnFromPath;
  ns.linkedinUrnOf = linkedinUrnOf;
  return ns;
}
registerExtractUrl.isPageDep = true;
registerExtractUrl.provides = '__ljExtract.canonical';

export const canonicalizeJobUrl = (rawUrl) => registerExtractUrl().canonical(rawUrl);
export const detectAts = (rawUrl) => registerExtractUrl().atsFor(rawUrl);
export const deriveAtsIdentity = (rawUrl) => registerExtractUrl().atsIdentity(rawUrl);
export const fingerprintJob = (job) => registerExtractUrl().fingerprintJob(job);
export const preferEmbeddedJob = (top, frameJobs) =>
  registerExtractUrl().preferEmbeddedJob(top, frameJobs);
