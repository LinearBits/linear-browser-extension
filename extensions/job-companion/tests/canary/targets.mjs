// The canary's fixed public postings. Postings expire, so each target names
// public boards whose current posting is read from the board's own public API
// or listing page at run time; `fallbackUrls` are tried last.

export const CANARY_TARGETS = [
  {
    id: 'greenhouse',
    label: 'Greenhouse',
    ats: 'greenhouse',
    source: { kind: 'greenhouse', boards: ['gitlab', 'cloudflare', 'airbnb'] },
    fallbackUrls: [],
  },
  {
    id: 'lever',
    label: 'Lever',
    ats: 'lever',
    source: { kind: 'lever', companies: ['palantir', 'spotify', 'mistral'] },
    fallbackUrls: [],
  },
  {
    id: 'ashby',
    label: 'Ashby',
    ats: 'ashby',
    source: { kind: 'ashby', boards: ['linear', 'notion', 'ashby'] },
    fallbackUrls: [],
  },
  {
    id: 'workday',
    label: 'Workday',
    ats: 'workday',
    source: {
      kind: 'workday',
      sites: [
        'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
        'https://salesforce.wd12.myworkdayjobs.com/External_Career_Site',
      ],
    },
    fallbackUrls: [],
  },
  {
    id: 'icims',
    label: 'iCIMS',
    ats: 'icims',
    source: { kind: 'icims', portals: ['https://careers-lmi.icims.com', 'https://careers-peraton.icims.com'] },
    fallbackUrls: [],
  },
  {
    id: 'smartrecruiters',
    label: 'SmartRecruiters',
    ats: 'smartrecruiters',
    source: { kind: 'smartrecruiters', companies: ['BoschGroup', 'Experian', 'Equinox'] },
    fallbackUrls: [],
  },
  {
    id: 'linkedin',
    label: 'LinkedIn public job view',
    ats: 'linkedin',
    source: { kind: 'linkedin', keywords: 'software engineer', location: 'United States' },
    fallbackUrls: [],
  },
];

const USER_AGENT = 'Mozilla/5.0 (compatible; ats-canary)';

export async function fetchText(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/html;q=0.9', ...(init.headers || {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });
  return { status: response.status, text: await response.text() };
}

const httpsUrl = (raw) => {
  try {
    const url = new URL(String(raw));
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
};

async function json(fetcher, url, init) {
  const { status, text } = await fetcher(url, init);
  if (status !== 200) throw new Error(`http-${status}`);
  return JSON.parse(text);
}

const resolvers = {
  async greenhouse(source, fetcher) {
    for (const board of source.boards) {
      const data = await json(fetcher, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`).catch(() => null);
      const id = data?.jobs?.find((job) => Number.isSafeInteger(Number(job?.id)))?.id;
      if (!id) continue;
      const postingUrl = `https://job-boards.greenhouse.io/${encodeURIComponent(board)}/jobs/${id}`;
      return { postingUrl, applyUrl: postingUrl };
    }
    return null;
  },
  async lever(source, fetcher) {
    for (const company of source.companies) {
      const data = await json(fetcher, `https://api.lever.co/v0/postings/${encodeURIComponent(company)}?mode=json&limit=1`).catch(() => null);
      const posting = Array.isArray(data) ? data[0] : null;
      const postingUrl = httpsUrl(posting?.hostedUrl);
      if (!postingUrl) continue;
      return { postingUrl: postingUrl.href, applyUrl: httpsUrl(posting.applyUrl)?.href || `${postingUrl.href}/apply` };
    }
    return null;
  },
  async ashby(source, fetcher) {
    for (const board of source.boards) {
      const data = await json(fetcher, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`).catch(() => null);
      const posting = (data?.jobs || []).find((job) => job?.isListed !== false && httpsUrl(job?.jobUrl));
      if (!posting) continue;
      const postingUrl = httpsUrl(posting.jobUrl).href;
      return { postingUrl, applyUrl: httpsUrl(posting.applyUrl)?.href || `${postingUrl}/application` };
    }
    return null;
  },
  async workday(source, fetcher) {
    for (const site of source.sites) {
      const base = httpsUrl(site);
      const name = base?.pathname.split('/').filter(Boolean)[0];
      if (!name) continue;
      const tenant = base.hostname.split('.')[0];
      const data = await json(fetcher, `${base.origin}/wday/cxs/${tenant}/${name}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appliedFacets: {}, limit: 1, offset: 0, searchText: '' }),
      }).catch(() => null);
      const path = data?.jobPostings?.find((job) => /^\/job\//.test(String(job?.externalPath || '')))?.externalPath;
      if (!path) continue;
      return { postingUrl: `${base.origin}/${name}${path}`, applyUrl: null };
    }
    return null;
  },
  async icims(source, fetcher) {
    for (const portal of source.portals) {
      const base = httpsUrl(portal);
      if (!base) continue;
      const page = await fetcher(`${base.origin}/jobs/search?ss=1&in_iframe=1`).catch(() => null);
      if (page?.status !== 200) continue;
      const escaped = base.host.replace(/[.]/g, '\\.');
      const match = new RegExp(`https://${escaped}/jobs/\\d+/[^"'?#\\s]+/job`).exec(page.text);
      if (match) return { postingUrl: match[0], applyUrl: null };
    }
    return null;
  },
  async smartrecruiters(source, fetcher) {
    for (const company of source.companies) {
      const encoded = encodeURIComponent(company);
      const list = await json(fetcher, `https://api.smartrecruiters.com/v1/companies/${encoded}/postings?limit=1`).catch(() => null);
      const id = list?.content?.[0]?.id;
      if (!/^\d+$/.test(String(id || ''))) continue;
      const detail = await json(fetcher, `https://api.smartrecruiters.com/v1/companies/${encoded}/postings/${id}`).catch(() => null);
      const postingUrl = httpsUrl(detail?.postingUrl)?.href || `https://jobs.smartrecruiters.com/${encoded}/${id}`;
      return { postingUrl, applyUrl: httpsUrl(detail?.applyUrl)?.href || null };
    }
    return null;
  },
  async linkedin(source, fetcher) {
    const query = new URLSearchParams({ keywords: source.keywords, location: source.location, start: '0' });
    const page = await fetcher(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${query}`).catch(() => null);
    const id = page?.status === 200 ? /urn:li:jobPosting:(\d{6,})/.exec(page.text)?.[1] : '';
    return id ? { postingUrl: `https://www.linkedin.com/jobs/view/${id}/`, applyUrl: null } : null;
  },
};

// Resolves a target to `{ postingUrl, applyUrl }`, or `{ unavailable: reason }`.
export async function resolveTarget(target, fetcher = fetchText) {
  const resolver = resolvers[target?.source?.kind];
  if (!resolver) return { unavailable: 'unknown-source' };
  const resolved = await resolver(target.source, fetcher).catch(() => null);
  if (resolved?.postingUrl && httpsUrl(resolved.postingUrl)) return resolved;
  for (const fallback of target.fallbackUrls || []) {
    const url = httpsUrl(fallback);
    if (url) return { postingUrl: url.href, applyUrl: null };
  }
  return { unavailable: 'no-current-posting' };
}
