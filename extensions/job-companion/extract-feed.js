// Job-board feed card scanner and LinkedIn person/recruiter lead extractor
// for extract.js (pageDep registrar).
export function registerExtractFeed() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.extractFeedJobCards && ns.extractPersonLead) return ns;

  ns.extractFeedJobCards = function extractFeedJobCards(href, suppliedDocument) {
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
      if (!rawTitle || /^(?:apply|view|learn more|read more|details|save)$/i.test(rawTitle))
        continue;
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
  };

  ns.extractPersonLead = function extractPersonLead(href, suppliedDocument) {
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
    const isPostPage = onLinkedIn && (/^\/feed\/update\//i.test(path) || /^\/posts\//i.test(path));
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
        ['main h1', 'h1.text-heading-xlarge', '.pv-text-details__left-panel h1', 'h1'],
        120,
      );
      if (!fullName) {
        const ogTitle = metaContent(
          ['meta[property="og:title"]', 'meta[name="twitter:title"]'],
          160,
        );
        if (ogTitle) fullName = clean(ogTitle.split(/\s*[-|–—]\s*/)[0], 120);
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

    if (!companyName && headline) {
      const atMatch = headline.match(/\b(?:at|@)\s+([A-Z0-9][^|,•·/\n]{1,60})/i);
      if (atMatch?.[1]) {
        companyName = clean(atMatch[1].replace(/\s*\(.*?\)\s*$/, ''), 100);
      }
    }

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
    } else if (
      /\b(?:co[\s-]?founder|founder|ceo|cto|chief\s+technology|chief\s+executive)\b/.test(
        roleHaystack,
      )
    ) {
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
  };
  return ns;
}
registerExtractFeed.isPageDep = true;
registerExtractFeed.provides = '__ljExtract.extractPersonLead';
