// Catalog summary, field inventory, fit-score source attribution, and posting
// credibility rating helpers for LinearJobKit (classic script, no module syntax).
(() => {
  const DAY_MS = 86_400_000;

  function clean(value, max = 200) {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  function agoLabel(iso, now = Date.now()) {
    const at = Date.parse(String(iso || ''));
    if (!Number.isFinite(at)) return '';
    const days = Math.floor((now - at) / DAY_MS);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days}d ago`;
    if (days < 60) return `${Math.round(days / 7)}w ago`;
    return `${Math.round(days / 30)}mo ago`;
  }

  const MATCHED_BY = Object.freeze({
    applyUrl: 'same employer apply link',
    url: 'same posting link',
    atsId: 'same ATS posting id',
    fingerprint: 'same company, title and location',
    title: 'same company and a similar title',
  });

  // One verdict line for the catalog card from a /catalog/match response.
  function catalogSummary(result) {
    const match = result && typeof result === 'object' ? result : {};
    const company = match.company && typeof match.company === 'object' ? match.company : null;
    const openRoles = Number(company?.openRoles);
    const companyLine =
      company && Number.isFinite(openRoles) && openRoles > 0
        ? `${clean(company.name, 80)} has ${openRoles} open role${openRoles === 1 ? '' : 's'} with us`
        : '';
    if (match.disconnected) {
      return { state: 'offline', title: 'Pair to check our jobs database', hint: '' };
    }
    if (match.offline || match.unavailable) return { state: 'hidden', title: '', hint: '' };
    const confidence = clean(match.confidence, 16);
    if (match.matched && match.job && (confidence === 'exact' || confidence === 'strong')) {
      const posted = agoLabel(match.job.postedAt);
      const via = MATCHED_BY[match.matchedBy] || 'matching details';
      const status = clean(match.job.status, 24).toLowerCase();
      const closed = Boolean(status) && status !== 'active';
      return {
        state: 'matched',
        closed,
        title: closed
          ? 'In our database, no longer open'
          : confidence === 'exact'
            ? 'Already in our jobs database'
            : 'Found in our jobs database',
        hint: [
          `Matched by ${via}`,
          posted ? `posted ${posted}` : '',
          closed ? 'the employer closed it' : '',
        ]
          .filter(Boolean)
          .join(' · '),
        companyLine,
      };
    }
    const candidates = Array.isArray(match.candidates) ? match.candidates : [];
    if ((match.matched && match.job) || candidates.length) {
      const count = candidates.length || 1;
      return {
        state: 'possible',
        title: `${count} possible match${count === 1 ? '' : 'es'} in our database`,
        hint: 'Same company, similar title. Pick one to link it, or save as new.',
        companyLine,
      };
    }
    return {
      state: 'new',
      title: 'New to our jobs database',
      hint: companyLine || 'Saving adds it to your pipeline and our catalog.',
      companyLine,
    };
  }

  // The structured fields a save carries into the pipeline, for the
  // "N fields ready" line. Labels only; values stay on the page.
  function capturedFields(job) {
    if (!job || typeof job !== 'object') return [];
    const insights = job.insights && typeof job.insights === 'object' ? job.insights : {};
    const policy =
      insights.policySignals && typeof insights.policySignals === 'object'
        ? insights.policySignals
        : {};
    const fields = [];
    const add = (label, present) => {
      if (present) fields.push(label);
    };
    add('title', clean(job.title));
    add('company', clean(job.company));
    add('location', clean(job.location));
    add('description', clean(job.description, 400).length >= 80);
    add(
      'salary',
      insights.salary && (insights.salary.display || typeof insights.salary === 'string'),
    );
    add('work mode', clean(insights.workplaceType));
    add(
      'employment type',
      Array.isArray(insights.employmentTypes) && insights.employmentTypes.length,
    );
    add('contract type', clean(insights.contractType || job.contractType));
    add('seniority', clean(insights.seniority));
    add(
      Array.isArray(insights.skills) && insights.skills.length
        ? `${insights.skills.length} skills`
        : 'skills',
      Array.isArray(insights.skills) && insights.skills.length,
    );
    add('visa', policy.sponsorship && policy.sponsorship !== 'unspecified');
    add(
      'on-site days',
      typeof policy.onsiteDays === 'number' && Number.isFinite(policy.onsiteDays),
    );
    add('posting health', insights.postingHealth && typeof insights.postingHealth === 'object');
    add('applicants', insights.applicants != null && insights.applicants !== '');
    add('apply link', clean(job.applyUrl));
    add('post author', job.post && clean(job.post.author));
    add(
      Array.isArray(job.contacts) && job.contacts.length > 1
        ? `${job.contacts.length} contacts`
        : 'contact',
      Array.isArray(job.contacts) && job.contacts.length,
    );
    return fields;
  }

  const ESTIMATE_LABEL = 'Estimate (offline)';
  const SCORERS = Object.freeze({
    'lexicon-v1': 'keyword match',
    'hybrid-v1': 'keywords blended with semantic similarity',
    'lexicon-semantic-v1': 'keyword match with semantic skill credit',
  });

  // Names the scorer behind a fit score. A score computed in this browser is
  // an estimate and never reads as a Linear Jobs score.
  function fitScoreSource(result) {
    const value = result && typeof result === 'object' ? result : {};
    if (value.source === 'main-resume-local') {
      return {
        estimate: true,
        label: 'Main résumé',
        title: 'Instant on-the-fly match against your synced Main Résumé in this browser; refining with Linear Jobs.',
      };
    }
    if (value.source === 'local-fallback' || value.estimate === true) {
      return {
        estimate: true,
        label: ESTIMATE_LABEL,
        title: `${ESTIMATE_LABEL}: skill overlap counted in this browser because the Linear Jobs score was unavailable. Not comparable with Linear Jobs scores.`,
      };
    }
    const scorer = typeof value.scorerVersion === 'string' ? value.scorerVersion : '';
    const part = (name, score) =>
      Number.isFinite(Number(score)) && Number(score) > 0
        ? `${name} ${Math.round(Number(score))}`
        : '';
    const parts = [
      part('keywords', value.lexiconScore),
      part('semantic', value.vectorScore),
    ].filter(Boolean);
    return {
      estimate: false,
      label: 'Linear Jobs score',
      title: scorer
        ? `Linear Jobs score · ${scorer} (${SCORERS[scorer] || 'scorer'}${parts.length ? `: ${parts.join(', ')}` : ''})`
        : 'Linear Jobs score',
    };
  }

  // Evidence score, not a calibrated probability of fraud. Missing data earns no credit.
  function ratePosting(job, catalog, now = Date.now()) {
    const policyRules = globalThis.__linearJobPolicyEngine;
    const factors = [];
    const add = (code, tone, points, title, detail, source) =>
      factors.push({ code, tone, points, title, detail, source });
    const host = (value) => {
      try {
        const url = new URL(value);
        return /^https?:$/.test(url.protocol)
          ? url.hostname.toLowerCase().replace(/^www\./, '')
          : '';
      } catch {
        return '';
      }
    };
    const daysAgo = (value) => {
      const age = (now - Date.parse(value || '')) / DAY_MS;
      return Number.isFinite(age) && age >= 0 ? Math.floor(age) : null;
    };
    const available =
      catalog &&
      !catalog.offline &&
      !catalog.unavailable &&
      !catalog.disconnected &&
      !catalog.checking;
    const matched = available && catalog.matched && catalog.job;
    const confidence = matched ? catalog.confidence : 'none';
    const strong = confidence === 'exact' || confidence === 'strong';
    const source = String(matched?.source || '').toLowerCase();
    const independent = strong && matched.origin === 'public_catalog' && !!source;
    if (strong) {
      add(
        'catalog',
        independent ? 'positive' : 'neutral',
        independent ? (confidence === 'exact' ? 25 : 15) : 0,
        confidence === 'exact'
          ? 'Matching posting in LinearBits'
          : 'Matching company, title and location',
        `${independent ? `Catalog employer source: ${source}` : 'Saved or unknown source; not independent confirmation'}. ${confidence === 'strong' ? 'Details match; posting identity is not exact.' : 'Posting identity matches.'}`,
        'LinearBits catalog',
      );
    } else {
      add(
        'catalog',
        'unknown',
        0,
        catalog?.checking
          ? 'Checking LinearBits…'
          : catalog?.disconnected
            ? 'Pair to check LinearBits'
            : !available
              ? 'Database check unavailable'
              : confidence === 'possible'
                ? 'Similar role, not a confirmed match'
                : 'No matching posting found',
        'Missing or similar records do not mean this posting is fake.',
        'LinearBits catalog',
      );
    }
    const company = available && catalog.company;
    const roles = Number(company?.openRoles);
    add(
      'company',
      company ? 'neutral' : 'unknown',
      0,
      company ? `${clean(company.name, 80)} is in our catalog` : 'Employer history not confirmed',
      company
        ? `${Number.isFinite(roles) ? Math.max(0, roles) : 0} open roles in LinearBits. A known company can still be impersonated.`
        : 'Company size, popularity and missing history are not fraud signals.',
      'LinearBits company data',
    );
    const employerName = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\b(?:inc|incorporated|corp|corporation|llc|ltd|limited)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const pageEmployer = employerName(job?.company);
    const recordEmployer = employerName(matched?.company);
    if (independent && pageEmployer && recordEmployer && pageEmployer !== recordEmployer) {
      add(
        'employer_mismatch',
        'warning',
        -15,
        'Employer names differ',
        `Page: ${clean(job.company, 80)}. Catalog: ${clean(matched.company, 80)}. Confirm the relationship; agencies and subsidiaries can use different names.`,
        'Page + LinearBits catalog',
      );
    }
    const lastSeen = independent ? daysAgo(matched.lastSeenAt) : null;
    if (independent && matched.status === 'gone') {
      add(
        'freshness',
        'warning',
        -25,
        'Catalog posting is closed',
        'This may be an outdated or copied ad; confirm current headcount.',
        'LinearBits catalog',
      );
    } else if (independent && matched.status === 'active' && lastSeen !== null && lastSeen <= 7) {
      add(
        'freshness',
        'positive',
        10,
        'Recently seen in our sources',
        `Last seen ${lastSeen} days ago. This is a source observation, not a hiring guarantee.`,
        'LinearBits catalog',
      );
    } else if (lastSeen !== null && lastSeen > 30) {
      add(
        'freshness',
        'warning',
        -10,
        'Catalog evidence is old',
        `Last seen ${lastSeen} days ago; verify the listing is still open.`,
        'LinearBits catalog',
      );
    } else {
      add(
        'freshness',
        'unknown',
        0,
        'Current hiring status not confirmed',
        'A recent post date or repost alone does not confirm an open position.',
        'LinearBits catalog',
      );
    }
    const pageHost = host(job?.applyUrl);
    const catalogHost = independent ? host(matched.applyUrl) : '';
    const boardHost = (value) =>
      /(^|\.)(linkedin\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|lnkd\.in|bit\.ly|t\.co)$/.test(
        value,
      );
    if (pageHost && catalogHost && !boardHost(pageHost) && !boardHost(catalogHost)) {
      const same = pageHost === catalogHost;
      add(
        'route',
        same ? 'positive' : 'warning',
        same ? 5 : -10,
        same ? 'Application domain matches our record' : 'Different application domain',
        same
          ? `${pageHost}; matching a domain is not proof of legitimacy.`
          : `Page: ${pageHost}. Catalog: ${catalogHost}. Recruiter redirects can be legitimate; verify before sharing data.`,
        'Page + LinearBits catalog',
      );
    } else {
      add(
        'route',
        'unknown',
        0,
        'Application destination not independently checked',
        'Open the employer’s careers site yourself and compare the role and requisition ID.',
        'Page + LinearBits catalog',
      );
    }
    const description = String(job?.description || '').slice(0, 30000);
    let severe = false;
    for (const flag of policyRules.scamFlags(description)) {
      if (flag.weight >= 25) severe = true;
      add(
        flag.code.replace(/^scam_/, ''),
        'warning',
        -flag.weight,
        flag.label,
        `“${clean(flag.evidence, 180)}” — ${flag.advice}`,
        'Posting text · FTC/FBI guidance',
      );
    }
    const health = job?.insights?.postingHealth;
    const age = Number.isFinite(health?.ageDays)
      ? health.ageDays
      : daysAgo(job?.insights?.datePosted);
    if (age !== null && age >= 60)
      add(
        'age',
        'neutral',
        0,
        'Long-running posting',
        `Posted about ${age} days ago. Long searches and ongoing hiring can be legitimate.`,
        'Posting text',
      );
    if (health?.reposted)
      add(
        'repost',
        'neutral',
        0,
        'Reposted listing',
        'Ask whether this is new headcount or an ongoing search; reposting is not proof of fraud.',
        'Posting text',
      );
    if (policyRules.healthFlags({ description }).some((flag) => flag.code === 'evergreen_pool'))
      add(
        'pool',
        'neutral',
        0,
        'Talent-pool or future-opening language',
        'This may collect candidates without a current vacancy.',
        'Posting text',
      );
    const enoughText = description.trim().split(/\s+/).length >= 40;
    add(
      'content',
      enoughText ? 'neutral' : 'unknown',
      0,
      enoughText ? 'Posting text screened' : 'Limited posting text',
      enoughText
        ? 'Only explicit wording is screened; no detected warning does not prove safety.'
        : 'Expand the LinkedIn job description and rescan for a fuller check.',
      'Page text',
    );
    const warnings = factors.filter((f) => f.tone === 'warning');
    const hasEvidence = independent || warnings.length > 0 || enoughText;
    let score = hasEvidence
      ? Math.max(0, Math.min(90, 50 + factors.reduce((sum, f) => sum + f.points, 0)))
      : null;
    if (severe) score = Math.min(score, 25);
    const level =
      severe || (score !== null && score < 35)
        ? 'high'
        : warnings.length
          ? 'caution'
          : independent && score >= 75
            ? 'supported'
            : 'unverified';
    const label = {
      high: 'High concern',
      caution: 'Check carefully',
      supported: 'Supported by records',
      unverified: 'Unverified',
    }[level];
    const checked = [
      strong && independent,
      !!company,
      lastSeen !== null,
      !!pageHost && !!catalogHost && !boardHost(pageHost) && !boardHost(catalogHost),
      enoughText,
    ].filter(Boolean).length;
    return {
      score,
      level,
      label,
      factors,
      checked,
      total: 5,
      summary: warnings.length
        ? `${warnings.length} warning signal${warnings.length === 1 ? '' : 's'} to review before applying.`
        : level === 'supported'
          ? 'Our records support this posting; verify the recruiter independently.'
          : 'Not enough independent evidence to vouch for this posting.',
      checkedAt: new Date(now).toISOString(),
    };
  }

  globalThis.__linearJobKitParts = Object.assign(globalThis.__linearJobKitParts || {}, {
    ESTIMATE_LABEL,
    agoLabel,
    capturedFields,
    catalogSummary,
    fitScoreSource,
    ratePosting,
  });
})();
