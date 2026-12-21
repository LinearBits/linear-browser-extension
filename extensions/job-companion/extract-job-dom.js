// Core job-page DOM, JSON-LD, apply-link, and LinkedIn job-card extraction
// for extract.js (pageDep registrar).
export function registerExtractJobDom() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.extractJobCore) return ns;

  ns.extractJobCore = function extractJobCore({ doc, pageUrl }) {
    const { text, canonical, atsFor, atsIdentity } = ns;
    const { collectJobPostings, queryAll, richText, htmlLines, applicantsFrom } = ns.parsers;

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
      (/^\/jobs(?:\/|$)/i.test(pagePath) ||
        Boolean(pageLocation?.searchParams?.get('currentJobId')));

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

    const jobPostings = [];
    for (const script of doc.querySelectorAll?.('script[type="application/ld+json"]') || []) {
      try {
        collectJobPostings(JSON.parse(script.textContent || 'null'), jobPostings);
      } catch {
        // Invalid third-party JSON-LD must not block DOM extraction.
      }
    }
    const pageCanonical = canonical(pageUrl);
    const pageIdentity = atsIdentity(pageCanonical, { keepLinkedInSlug: true });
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
      const identity = atsIdentity(candidateUrl, { keepLinkedInSlug: true });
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
    if (linkedinPostMode) posting = null;

    const linkedinPost = ns.findLinkedInPost({
      doc,
      pageUrl,
      pagePath,
      linkedinPermalink,
      linkedinPostMode,
      queryText,
    });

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
    const postPermalink = linkedinPost ? canonical(linkedinPost.permalink) : '';
    const canonicalUrl = postPermalink || canonical(posting?.url) || canonical(pageUrl);
    let { ats, externalId } = atsIdentity(canonicalUrl, { keepLinkedInSlug: true });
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
      const identity = atsIdentity(candidate, { keepLinkedInSlug: true });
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
          '[data-testid="jobsearch-JobInfoHeader-title"]',
          '[data-testid="job-title"]',
          '[data-test="job-title"]',
          'h1.job_title',
          '[data-name="job_title"]',
          'h1[data-cy="jobTitle"]',
          'h1[class*="styles_title__"]',
          'h1[class*="heading_Heading__"]',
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
    const isAtsHostOrLabel = (value) => {
      const trimmed = text(value, 300);
      if (!trimmed) return true;
      if (!/\s/.test(trimmed) && trimmed.includes('.')) {
        try {
          const probe = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
          if (atsFor(probe) !== 'generic') return true;
        } catch {
          // Not a URL/hostname; keep the raw value.
        }
      }
      return (
        ats !== 'generic' &&
        /^(?:greenhouse(?: job boards)?|job boards|lever|ashby|workday|smartrecruiters|workable|icims|taleo|bamboohr|breezy|rippling|recruitee|personio|pinpoint|teamtailor|dover|jazzhr|jobvite|gem|comeet|eightfold|successfactors)$/i.test(
          trimmed,
        )
      );
    };
    const rawCompany = linkedinPostMode
      ? linkedinPost?.company || ''
      : text(typeof organization === 'string' ? organization : organization?.name, 300) ||
        linkedinCompany ||
        queryText([
          '[data-automation-id="jobPostingCompany"]',
          '.topcard__org-name-link',
          '.job-details-jobs-unified-top-card__company-name',
          '[data-company-name]',
          '[data-testid="inlineHeader-companyName"]',
          '.jobsearch-CompanyInfoContainer a',
          '[data-testid="company-name"]',
          '[data-test="employer-name"]',
          '[data-name="hiring_company_text"]',
          '[data-cy="companyName"]',
          '[class*="EmployerProfile_employerName"]',
          'a[class*="startupName"]',
          'a[class*="employer"]',
          '.posting-headline .company',
          '.company-name',
          '[itemprop="hiringOrganization"]',
        ]);
    const siteNameCompany = linkedinPostMode ? '' : queryText(['meta[property="og:site_name"]']);
    const company = linkedinPostMode
      ? rawCompany
      : (rawCompany && !isAtsHostOrLabel(rawCompany) ? rawCompany : '') ||
        (siteNameCompany &&
        !isAtsHostOrLabel(siteNameCompany) &&
        !ns.details.jobBoardName(siteNameCompany)
          ? siteNameCompany
          : '') ||
        ns.parsers.atsTenant?.(tenantUrl) ||
        '';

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
    const queryLines = (selectors) => {
      for (const selector of selectors) {
        let element = null;
        try {
          element = doc.querySelector(selector);
        } catch {
          continue;
        }
        const flat = text(
          element?.content || element?.textContent || element?.getAttribute?.('content'),
        );
        if (!flat) continue;
        return (
          element.content || element.getAttribute?.('content') || richText(element, 16000) || flat
        );
      }
      return '';
    };
    const descriptionLines = linkedinPostMode
      ? linkedinPost?.text || ''
      : text(posting?.description)
        ? htmlLines(posting.description)
        : queryLines([...linkedinDescriptionSelectors, ...pageDescriptionSelectors]);
    // Line breaks keep list items apart; flattened markup glues their words together.
    const description = String(descriptionLines || '').trim().slice(0, 20000);
    const genericTitle =
      /^(?:careers?|jobs?|job openings?|opportunities|join (?:us|our team)|work with us|home)(?:\s+(?:at|with)\s+[^|—-]+)?(?:\s*(?:\||—|-)\s*.+)?$/i.test(
        title,
      );
    const heuristicEligible = linkedinPostMode
      ? Boolean(linkedinPost?.hiring && (title || company))
      : Boolean(posting || (title && !genericTitle && (company || description)));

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

    const embeddedAtsOrigins = [];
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

    return {
      doc,
      pageUrl,
      onLinkedIn,
      linkedinPostMode,
      linkedinJobPage,
      posting,
      linkedinPost,
      postPermalink,
      canonicalUrl,
      ats,
      externalId,
      tenantUrl,
      applyUrl,
      advertisedIdentities,
      aggregatorPreferred,
      postJobCardPreferred,
      title,
      company,
      linkedinMeta,
      locationValue,
      description,
      descriptionLines,
      genericTitle,
      heuristicEligible,
      linkedinPills,
      embeddedAtsOrigins,
      queryText,
      queryValue,
    };
  };
  return ns;
}
registerExtractJobDom.isPageDep = true;
registerExtractJobDom.provides = '__ljExtract.extractJobCore';
