// Job insights, skills, compensation, ghost-job health, policy radar,
// markdown snapshot, and contract classification for extract.js (pageDep registrar).
export function registerExtractInsights() {
  const ns = (globalThis.__ljExtract = globalThis.__ljExtract || {});
  if (ns.extractJobInsights) return ns;

  ns.extractJobInsights = function extractJobInsights(core) {
    const { text, hash, identityTenant } = ns;
    const {
      normalizedEmploymentTypes,
      workplaceFrom,
      salaryFromText,
      structuredSalary,
      legacySalary,
      normalizedDate,
      seniorityFrom,
      skillCandidates,
    } = ns.parsers;
    const {
      doc,
      pageUrl,
      onLinkedIn,
      linkedinPostMode,
      posting,
      linkedinPost,
      postPermalink,
      canonicalUrl,
      ats,
      externalId,
      tenantUrl,
      aggregatorPreferred,
      title,
      company,
      linkedinMeta,
      locationValue,
      description,
      descriptionLines,
      genericTitle,
      heuristicEligible,
      linkedinPills,
      queryText,
      queryValue,
    } = core;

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
        ? workplaceFrom(workplaceNode) ||
          workplaceFrom(pillWorkplace) ||
          workplaceFrom(locationValue)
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

    if (!salaryInsight.display && heuristicEligible) {
      const described = ns.details.payFromDescription(descriptionLines, locationValue);
      if (described) {
        salaryInsight = described;
        salarySource = 'job description';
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
    if (heuristicEligible && skills.length < 14) {
      const skillNode = queryValue([
        '[itemprop="skills"]',
        '[data-testid="job-skills"]',
        '[data-automation-id="skills"]',
        '.job-skills',
        '.skills',
      ]);
      for (const skill of skillCandidates(skillNode)) addSkill(skill);
    }
    if (heuristicEligible && skills.length < 14 && description) {
      for (const label of ns.details.skillsFromText(description)) addSkill(label);
    }
    const topSkills = skills.slice(0, 14);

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

    const companyUrl = ns.details.companyWebsite({
      doc,
      pageUrl,
      posting,
      company,
      linkedinPostMode,
    });
    const companyDomain = ns.details.hostOf(companyUrl);

    let datePostedValue = normalizedDate(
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

    if (!datePostedValue && ageDays !== null && ageDays <= 60) {
      datePostedValue = new Date(Date.now() - ageDays * 86_400_000).toISOString().slice(0, 10);
    }

    const policyRules = ns.policyEngine;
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
        policy.sponsorship === 'no'
          ? 'none'
          : policy.sponsorship === 'yes'
            ? 'available'
            : 'unspecified',
      clearance: policy.clearance ? text(policy.matches.clearance, 48) : 'none',
      securityClearance: policy.clearance ? 'required' : 'none',
      citizenshipRequired: policy.citizenship,
      onsiteDays: onsiteMatch ? Number(onsiteMatch[1]) : null,
      remoteRestriction: onsiteMatch ? `${onsiteMatch[1]} days/week on-site` : '',
      relocation: policy.relocationOffered ? 'offered' : noRelocation ? 'none' : 'unspecified',
      evidence: policyEvidence,
    };

    const postFallbackTitle = linkedinPost
      ? `${linkedinPost.hiring ? 'Hiring post' : 'LinkedIn post'}${linkedinPost.author ? ` by ${linkedinPost.author}` : ''}`
      : '';
    const resolvedTitle =
      title ||
      postFallbackTitle ||
      text(
        onLinkedIn ? String(doc.title || '').replace(/^\s*\(\d+\+?\)\s*/, '') : doc.title,
        300,
      ) ||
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

    const typeSample =
      `${text(posting?.employmentType, 120)} ${employmentTypes.join(' ')} ${resolvedTitle} ${description.slice(0, 3500)}`.toLowerCase();
    let contractType = '';
    if (/\b(?:c2c|corp[\s-]*to[\s-]*corp|corp\s*2\s*corp)\b/.test(typeSample)) contractType = 'c2c';
    else if (
      /\b(?:contract[\s-]*to[\s-]*hire|temp[\s-]*to[\s-]*hire|c2h|right[\s-]*to[\s-]*hire)\b/.test(
        typeSample,
      )
    )
      contractType = 'contract_to_hire';
    else if (/\b(?:1099|independent\s+contractor)\b/.test(typeSample)) contractType = '1099';
    else if (
      /\b(?:w[\s-]?2\s*(?:contract|only|contractor|hourly|role|position)|contract\s*\(\s*w[\s-]?2\s*\))\b/.test(
        typeSample,
      )
    )
      contractType = 'w2';
    else if (/\b(?:fractional)\b/.test(typeSample)) contractType = 'fractional';
    else if (/\b(?:freelance|freelancer)\b/.test(typeSample)) contractType = 'freelance';

    let normalizedEmploymentType = '';
    if (/\b(?:intern|internship|co[\s-]?op)\b/.test(typeSample))
      normalizedEmploymentType = 'internship';
    else if (
      /\b(?:part[\s-]*time|20\s*(?:hrs?|hours?)\s*(?:\/|\s*per\s*)?(?:wk|week)|25\s*(?:hrs?|hours?))\b/.test(
        typeSample,
      )
    )
      normalizedEmploymentType = 'part_time';
    else if (contractType || /\b(?:contract|contractor)\b/.test(typeSample))
      normalizedEmploymentType = 'contract';
    else if (/\b(?:temporary|seasonal|fixed[\s-]*term)\b/.test(typeSample))
      normalizedEmploymentType = 'temporary';
    else if (/\b(?:full[\s-]*time|permanent|fte)\b/.test(typeSample))
      normalizedEmploymentType = 'full_time';

    return {
      employmentTypes,
      normalizedEmploymentType,
      contractType,
      workplaceType,
      salaryInsight,
      salaryText: text(legacySalary(posting?.baseSalary, salaryInsight), 300),
      validThroughInsight,
      seniority,
      topSkills,
      completeness,
      signals,
      fingerprint,
      method,
      readingTime,
      complexity,
      companyDomain,
      companyUrl,
      datePostedValue,
      postingHealth,
      policySignals,
      resolvedTitle,
      snapshotMarkdown,
    };
  };
  return ns;
}
registerExtractInsights.isPageDep = true;
registerExtractInsights.provides = '__ljExtract.extractJobInsights';
