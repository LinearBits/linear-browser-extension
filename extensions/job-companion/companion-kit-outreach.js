// Role-family outreach drafts, fast-track playbooks, employment/contract
// normalization, and lead badge formatting for LinearJobKit (classic script).
(() => {
  function clean(value, max = 200) {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  // Role family drives outreach wording so a designer is never called an engineer.
  // Order matters: the first match wins, so "Software Engineer, Growth" is an
  // engineer and "Data Engineer" a data professional.
  const ROLE_FAMILIES = [
    {
      re: /\b(data scien|machine learning|ml |ai engineer|analyst|analytics|data engineer)/i,
      noun: 'data professional',
      craft: 'turning data into decisions',
    },
    {
      re: /\b(design|ux|ui\b|product designer|researcher)/i,
      noun: 'designer',
      craft: 'clear, well-crafted product experiences',
    },
    {
      re: /\b(product manager|product owner|\bpm\b|program manager)/i,
      noun: 'product manager',
      craft: 'shipping products customers love',
    },
    {
      re: /\b(engineer|developer|sre|devops|architect|programmer|swe\b|software)/i,
      noun: 'software engineer',
      craft: 'reliable, well-tested software',
    },
    {
      re: /\b(sales|account executive|business development|\bsdr\b|\bbdr\b|account manager)/i,
      noun: 'sales professional',
      craft: 'building pipeline and closing deals',
    },
    {
      re: /\b(marketing|growth|content|brand|seo|communications)/i,
      noun: 'marketer',
      craft: 'growing audiences and demand',
    },
    {
      re: /\b(recruit|talent|people|hr\b|human resources)/i,
      noun: 'people professional',
      craft: 'hiring and growing great teams',
    },
    {
      re: /\b(support|customer success|success manager|operations|ops\b)/i,
      noun: 'operations professional',
      craft: 'keeping customers and teams running smoothly',
    },
  ];

  // "an iOS Engineer", "an operations professional", but "a UX Designer".
  function withArticle(phrase) {
    const text = String(phrase || '').trim();
    const an = /^[aeio]/i.test(text) || (/^u/i.test(text) && !/^u(ni|s|x|i\b|k\b)/i.test(text));
    return `${an ? 'an' : 'a'} ${text}`;
  }

  function roleFamily(title) {
    const text = clean(title, 160);
    const match = ROLE_FAMILIES.find((family) => family.re.test(text));
    return match
      ? { noun: match.noun, craft: match.craft }
      : { noun: 'professional', craft: 'doing high-quality work' };
  }

  // Drafts claim experience only in skills the user's profile actually lists;
  // without a profile, the posting's skills are framed as interest, not expertise.
  function generatePitches(job, { profileSkills = null } = {}) {
    const title = clean(job?.title, 100) || 'the role';
    const company = clean(job?.company, 100) || 'your team';
    const jobSkills = Array.isArray(job?.insights?.skills) ? job.insights.skills.map(String) : [];
    const family = roleFamily(job?.title);
    const known = Array.isArray(profileSkills)
      ? new Set(profileSkills.map((skill) => String(skill).toLowerCase()))
      : null;
    const matched = known ? jobSkills.filter((skill) => known.has(skill.toLowerCase())) : [];
    const list = (items) => items.slice(0, 3).join(', ');
    const strength = matched.length
      ? `hands-on experience in ${list(matched)}`
      : `a track record of ${family.craft}`;
    const focus =
      !known && jobSkills.length
        ? ` The focus on ${list(jobSkills)} is exactly where I want to contribute.`
        : '';
    const hasPay = Boolean(job?.insights?.salary || job?.salary);
    return {
      inMail: `Hi, I saw that ${company} is hiring ${clean(job?.title, 100) ? withArticle(title) : 'for an open role'}. I'm ${withArticle(family.noun)} with ${strength}, and I'd love to learn more about the team and what success looks like in the first few months. Would you be open to a short chat?`,
      elevator: `I'm ${withArticle(family.noun)} with ${strength}. The ${title} opening at ${company} lines up with the work I enjoy most, and I'd be glad to share a couple of recent results that are relevant to it.${focus}`,
      salary: hasPay
        ? `Thanks for sharing the range for ${title} at ${company}. Based on the scope of the role and my experience, it looks aligned with what I'm targeting, and I'm happy to go into the details as we move forward.`
        : `For the ${title} role at ${company}, I'm flexible on compensation and happy to discuss a range that reflects the scope of the role once we've talked more about it.`,
      referral: `Hi! I noticed ${company} has an opening for ${title}, and it's a strong match for my background as ${withArticle(family.noun)}. Would you be comfortable referring me, or pointing me to the right person on the team? I'm happy to send my résumé and a short blurb to make it easy.`,
      thanks: `Thank you for taking the time to talk with me about the ${title} role. I enjoyed learning more about ${company} and the team's priorities, and our conversation made me even more excited about the opportunity. Please let me know if there is anything else I can share.`,
    };
  }

  function deriveContractType(text) {
    const raw = String(text || '').toLowerCase();
    if (!raw.trim()) return '';
    if (/\b(?:c2c|corp[\s-]*to[\s-]*corp|corp\s*2\s*corp)\b/.test(raw)) return 'c2c';
    if (
      /\b(?:contract[\s-]*to[\s-]*hire|temp[\s-]*to[\s-]*hire|c2h|right[\s-]*to[\s-]*hire)\b/.test(
        raw,
      )
    )
      return 'contract_to_hire';
    if (/\b(?:1099|independent\s+contractor)\b/.test(raw)) return '1099';
    if (
      /\b(?:w[\s-]?2\s*(?:contract|only|contractor|hourly|role|position)|contract\s*\(\s*w[\s-]?2\s*\))\b/.test(
        raw,
      )
    )
      return 'w2';
    if (/\b(?:fractional)\b/.test(raw)) return 'fractional';
    if (/\b(?:freelance|freelancer)\b/.test(raw)) return 'freelance';
    return '';
  }

  function normalizeEmploymentType(raw, text = '') {
    const combined = `${String(raw || '')} ${String(text || '')}`.toLowerCase();
    if (/\b(?:intern|internship|co[\s-]?op)\b/.test(combined)) return 'internship';
    if (
      /\b(?:part[\s-]*time|20\s*(?:hrs?|hours?)\s*(?:\/|\s*per\s*)?(?:wk|week)|25\s*(?:hrs?|hours?))\b/.test(
        combined,
      )
    )
      return 'part_time';
    if (
      /\b(?:contract|contractor|c2c|1099|w[\s-]?2\s*contract|freelance|fractional|temp[\s-]*to[\s-]*hire|contract[\s-]*to[\s-]*hire)\b/.test(
        combined,
      )
    )
      return 'contract';
    if (/\b(?:temporary|seasonal|fixed[\s-]*term)\b/.test(combined)) return 'temporary';
    if (/\b(?:full[\s-]*time|permanent|fte)\b/.test(combined)) return 'full_time';
    return '';
  }

  function buildPeopleSearchLinks(company, title = '', employmentType = '') {
    const co = clean(company, 80);
    if (!co) return [];
    const family = roleFamily(title);
    const shortTitle = clean(title, 60)
      .replace(
        /\b(?:senior|sr\.?|junior|jr\.?|staff|principal|lead|ii|iii|iv|remote|hybrid)\b/gi,
        '',
      )
      .replace(/\s+/g, ' ')
      .trim();
    const isFastGig = ['contract', 'part_time', 'temporary'].includes(
      String(employmentType || '').toLowerCase(),
    );
    const links = [
      {
        id: 'hiring_manager',
        label: 'Hiring managers',
        description: `Engineering / team leads at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} ${shortTitle || family.noun} manager OR director OR head`)}`,
      },
      {
        id: 'recruiter',
        label: 'Recruiters',
        description: `Talent partners hiring at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} recruiter OR "talent acquisition"`)}`,
      },
      {
        id: 'hiring_posts',
        label: 'Hiring posts',
        description: `Recent LinkedIn hiring posts for ${co}`,
        url: `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(`"${co}" hiring ${shortTitle || ''}`.trim())}&sortBy=%22date_posted%22`,
      },
    ];
    if (isFastGig) {
      links.push({
        id: 'staffing',
        label: 'Staffing / vendor leads',
        description: `Agency recruiters placing ${shortTitle || 'contractors'}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"staffing" OR "technical recruiter" "${shortTitle || family.noun}" contract`)}`,
      });
    } else {
      links.push({
        id: 'peers',
        label: 'Team peers',
        description: `Potential referrals on the team at ${co}`,
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${co} ${shortTitle || family.noun}`)}`,
      });
    }
    return links;
  }

  function buildFastTrackScripts({
    title = '',
    company = '',
    employmentType = '',
    contractType = '',
    skills = [],
    senderName = '',
  } = {}) {
    const role = clean(title, 100) || 'this role';
    const co = clean(company, 80) || 'your team';
    const family = roleFamily(role);
    const topSkills = (Array.isArray(skills) ? skills : [])
      .map((s) => clean(s, 36))
      .filter(Boolean)
      .slice(0, 3);
    const skillPhrase = topSkills.length
      ? `with hands-on experience in ${topSkills.join(', ')}`
      : `focused on ${family.craft}`;
    const emp = String(employmentType || '').toLowerCase();
    const ct = String(contractType || '').toLowerCase();
    const contractTag = ct ? ct.replace(/_/g, '-').toUpperCase() : 'contract';
    const signOff = clean(senderName, 60) ? `\n\nBest,\n${clean(senderName, 60)}` : '';
    const scripts = [
      {
        id: 'hiring_manager',
        label: 'Hiring manager',
        channel: 'linkedin',
        audience: 'hiring_manager',
        subject: `Quick note on ${role} at ${co}`,
        body: `Hi [Name] — I just applied for the ${role} opening at ${co}. I'm ${withArticle(family.noun)} ${skillPhrase}, and I can hit the ground running on what the team is shipping right now. Would you be open to a quick 10-minute chat this week?${signOff}`,
      },
      {
        id: 'recruiter',
        label: 'Recruiter',
        channel: 'linkedin',
        audience: 'recruiter',
        subject: `${role} at ${co}`,
        body: `Hi [Name], I saw ${co} is hiring for ${role} and submitted my application. My background is ${skillPhrase} — happy to share a concise summary or jump on a quick intro call if this aligns with what you're prioritizing.${signOff}`,
      },
    ];
    if (emp === 'contract' || emp === 'temporary' || ct) {
      scripts.push({
        id: 'staffing',
        label: `Contract (${contractTag})`,
        channel: 'email',
        audience: 'staffing',
        subject: `Available immediately: ${role} (${contractTag})`,
        body: `Hi [Name],\n\nI noticed the ${role} ${contractTag} opening${company ? ` for ${co}` : ''}. I'm ${withArticle(family.noun)} ${skillPhrase} and available to start quickly on a ${contractTag} engagement.\n\nIf you're submitting candidates this week, I'd love to send my updated résumé and rate expectations today.${signOff}`,
      });
    } else if (emp === 'part_time') {
      scripts.push({
        id: 'part_time',
        label: 'Part-time pitch',
        channel: 'linkedin',
        audience: 'hiring_manager',
        subject: `Part-time ${role} availability`,
        body: `Hi [Name], I saw the part-time ${role} opening at ${co}. I'm ${withArticle(family.noun)} ${skillPhrase} with flexible weekly hours and quick onboarding. Happy to share relevant work samples if helpful.${signOff}`,
      });
    } else {
      scripts.push({
        id: 'referral',
        label: 'Warm referral',
        channel: 'linkedin',
        audience: 'referral',
        subject: `Quick question about ${role} at ${co}`,
        body: `Hi [Name] — hope you're doing well! I noticed ${co} has an opening for ${role} that fits my background ${skillPhrase}. Would you be open to a 5-minute chat about the team, or comfortable submitting a referral if it looks like a match?${signOff}`,
      });
    }
    return scripts;
  }

  const EMPLOYMENT_LABELS = Object.freeze({
    full_time: 'Full-time',
    part_time: 'Part-time',
    contract: 'Contract',
    temporary: 'Temp',
    internship: 'Intern',
  });
  const CONTRACT_LABELS = Object.freeze({
    w2: 'W2',
    c2c: 'C2C',
    1099: '1099',
    contract_to_hire: 'C2H',
    freelance: 'Freelance',
    fractional: 'Fractional',
  });
  const LEAD_SOURCE_LABELS = Object.freeze({
    job_board: 'Job board',
    referral: 'Referral',
    recruiter_inbound: 'Recruiter',
    cold_outreach: 'Outreach',
    staffing_agency: 'Staffing',
    hiring_post: 'Hiring post',
    company_site: 'Company site',
    extension: 'Extension',
    ai_apply: 'AI Apply',
    email_forward: 'Email',
    other: 'Other',
  });
  const PRIORITY_TAGS = Object.freeze({ high: 'P1', medium: 'P2', low: 'P3' });

  function normalizeLeadPriority(value) {
    const v = String(value ?? '')
      .trim()
      .toLowerCase();
    return Object.hasOwn(PRIORITY_TAGS, v) ? v : '';
  }

  function normalizeLeadSource(value) {
    const v = String(value ?? '')
      .trim()
      .toLowerCase();
    return Object.hasOwn(LEAD_SOURCE_LABELS, v) ? v : '';
  }

  function formatLeadBadges(app) {
    if (!app || typeof app !== 'object') return [];
    const badges = [];
    const p = normalizeLeadPriority(app.priority);
    if (p === 'high') badges.push({ label: 'P1', tone: 'bad' });
    else if (p === 'medium') badges.push({ label: 'P2', tone: 'warn' });
    const emp = EMPLOYMENT_LABELS[String(app.employmentType || '').toLowerCase()] || '';
    const ct = CONTRACT_LABELS[String(app.contractType || '').toLowerCase()] || '';
    if (emp && ct) badges.push({ label: `${emp} · ${ct}`, tone: 'info' });
    else if (emp) badges.push({ label: emp, tone: '' });
    else if (ct) badges.push({ label: ct, tone: 'info' });
    const min = Number(app.compMin);
    const max = Number(app.compMax);
    const unit = String(app.compUnit || '').toLowerCase();
    if ((Number.isFinite(min) && min > 0) || (Number.isFinite(max) && max > 0)) {
      const fmt = (n) =>
        unit === 'hour'
          ? `$${Math.round(n)}`
          : n >= 1000
            ? `$${Math.round(n / 1000)}K`
            : `$${Math.round(n)}`;
      const suffix =
        unit === 'hour' ? '/hr' : unit === 'month' ? '/mo' : unit === 'day' ? '/day' : '/yr';
      const range =
        Number.isFinite(min) && min > 0 && Number.isFinite(max) && max > 0 && min !== max
          ? `${fmt(min)}–${fmt(max)}${suffix}`
          : `${fmt(Number.isFinite(min) && min > 0 ? min : max)}${suffix}`;
      badges.push({ label: range, tone: 'good' });
    }
    const src = LEAD_SOURCE_LABELS[normalizeLeadSource(app.leadSource)] || '';
    if (src && src !== 'Extension' && src !== 'Job board') badges.push({ label: src, tone: '' });
    return badges.slice(0, 4);
  }

  globalThis.__linearJobKitParts = Object.assign(globalThis.__linearJobKitParts || {}, {
    CONTRACT_LABELS,
    EMPLOYMENT_LABELS,
    LEAD_SOURCE_LABELS,
    PRIORITY_TAGS,
    buildFastTrackScripts,
    buildPeopleSearchLinks,
    deriveContractType,
    formatLeadBadges,
    generatePitches,
    normalizeEmploymentType,
    normalizeLeadPriority,
    normalizeLeadSource,
    roleFamily,
    withArticle,
  });
})();
