// Role analysis, skills & gap chips, policy radar, salary period converter,
// hero chips, fit ring, and next-action orchestration for the popup Role tab.
// Composes popup-insights-catalog.js and popup-insights-leads.js.
globalThis.LinearJobPopupInsights = function createPopupInsights(ctx) {
  const {
    extensionApi, kit, elements, state, INTEL_SECTION_IDS, send, withBusy,
    setStatus, openApp, openSection, appendFact, getCandidateSkills,
    normalizeInsights, statusLabel, isTrackedStatus, currentJobKey,
    learnOrigin, learnUrlAvailable, learnSkillUrl, render: renderPopup,
    clickIfEnabled, writeClipboard, setIntelLoadedFor,
  } = ctx;

  // null = show the pay exactly as posted until the user picks a period.
  let salaryPeriod = null;

  const catalog = globalThis.LinearJobPopupInsightsCatalog({
    extensionApi,
    kit,
    elements,
    state,
    send,
    setStatus,
    openApp,
    normalizeInsights,
    statusLabel,
    isTrackedStatus,
    renderPopup,
  });

  function renderSkillsAndGaps(skills) {
    elements.skills.replaceChildren();
    if (elements.matchedSkills) elements.matchedSkills.replaceChildren();
    if (elements.missingSkills) elements.missingSkills.replaceChildren();
    if (!skills.length) {
      state.skillMatch = null;
      elements.skillsGroup.hidden = true;
      return;
    }
    elements.skillsGroup.hidden = false;

    const candidateSkills = getCandidateSkills();
    const hasProfile = candidateSkills.length > 0;
    const candidateSet = new Set(
      candidateSkills.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')),
    );

    const matched = [];
    const missing = [];
    for (const skill of skills) {
      const norm = skill.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (candidateSet.has(norm)) matched.push(skill);
      else missing.push(skill);
    }

    state.skillMatch = hasProfile ? { matched: matched.length, total: skills.length } : null;
    if (elements.skillsProfileHint) elements.skillsProfileHint.hidden = hasProfile;
    if (!hasProfile) {
      matched.length = 0;
      missing.length = 0;
    }
    if (elements.matchedSkillsGroup) {
      elements.matchedSkillsGroup.hidden = matched.length === 0;
      for (const skill of matched) {
        const item = document.createElement('span');
        item.className = 'skill matched';
        item.textContent = skill;
        elements.matchedSkills.append(item);
      }
    }

    if (elements.missingSkillsGroup) {
      elements.missingSkillsGroup.hidden = missing.length === 0;
      const practice = learnUrlAvailable(learnSkillUrl('x'));
      for (const skill of missing) {
        const item = document.createElement(practice ? 'button' : 'span');
        item.className = 'skill missing';
        item.textContent = skill;
        if (practice) {
          item.type = 'button';
          item.title = `Look up ${skill} in the LinearBits Tech Encyclopedia`;
          item.addEventListener('click', () =>
            extensionApi.tabs.create({ url: learnSkillUrl(skill) }).catch?.(() => {}),
          );
        }
        elements.missingSkills.append(item);
      }
    }

    const total = skills.length;
    const pct = total ? Math.round((matched.length / total) * 100) : 0;
    if (elements.skillsMatchBadge) {
      elements.skillsMatchBadge.textContent = hasProfile
        ? `${matched.length}/${total} on profile`
        : `${total} skill${total === 1 ? '' : 's'}`;
      elements.skillsMatchBadge.className = `pill${hasProfile ? (pct >= 70 ? ' good' : pct >= 40 ? ' warn' : ' danger') : ''}`;
    }
    if (elements.skillMeter) {
      elements.skillMeter.hidden = !hasProfile;
      if (elements.skillMeterFill?.style) elements.skillMeterFill.style.width = `${pct}%`;
    }
    // Matched and missing chips already list every skill once a profile is known.
    if (hasProfile) return;

    for (const skill of skills.slice(0, 8)) {
      const item = document.createElement('span');
      item.className = 'skill';
      item.textContent = skill;
      elements.skills.append(item);
    }
    if (skills.length > 8) {
      const more = document.createElement('span');
      more.className = 'skill';
      more.textContent = `+${skills.length - 8}`;
      elements.skills.append(more);
    }
  }

  function renderPolicyRadar(job) {
    const policy = job?.insights?.policySignals;
    if (!elements.policyRadarCard) return;
    if (!job || !policy || typeof policy !== 'object') {
      elements.policyRadarCard.hidden = true;
      return;
    }
    elements.policyRadarCard.hidden = false;
    elements.policyRadarFacts.replaceChildren();
    const spLabel =
      policy.sponsorship === 'yes'
        ? 'Available'
        : policy.sponsorship === 'no'
          ? 'Not offered'
          : 'Unspecified';
    appendFact('Sponsorship', spLabel, elements.policyRadarFacts);
    if (policy.clearance && policy.clearance !== 'none') {
      appendFact('Clearance', policy.clearance.toUpperCase(), elements.policyRadarFacts);
    }
    if (policy.remoteRestriction) {
      appendFact('Location rule', policy.remoteRestriction, elements.policyRadarFacts);
    }
    const needsVisa = state.bootstrap?.profileSummary?.requiresSponsorship === true;
    const dealbreaker =
      (needsVisa && policy.sponsorship === 'no') ||
      (policy.clearance && policy.clearance !== 'none' && policy.citizenshipRequired);
    // Eligibility is a detail unless it conflicts with the candidate's profile.
    const before = dealbreaker ? elements.roleMore : elements.payPanel;
    const panel = elements.policyRadarCard;
    if (before.parentElement && panel.parentElement !== before.parentElement) {
      panel.name = before.name;
      before.parentElement.insertBefore(panel, before);
    }
    elements.policyRadarBadge.textContent = dealbreaker ? 'Mismatch Alert' : 'Clear';
    elements.policyRadarBadge.className = `pill ${dealbreaker ? 'danger' : 'good'}`;
    if (elements.policyRadarAlert) {
      elements.policyRadarAlert.hidden = !dealbreaker;
      elements.policyRadarAlert.textContent = dealbreaker
        ? 'This posting conflicts with your sponsorship or citizenship eligibility settings in Linear Job.'
        : '';
    }
  }

  function renderSalaryPeriod(job) {
    const salary = job?.insights?.salary || job?.salary;
    const postedUnit = ['year', 'month', 'hour'].includes(String(salary?.unit || '').toLowerCase())
      ? String(salary.unit).toLowerCase()
      : 'year';
    const shownPeriod = salaryPeriod || postedUnit;
    const group = elements.salaryCard?.querySelector?.('.seg-mini');
    if (group) group.hidden = !kit.salaryInPeriod(salary, 'year');
    for (const button of group?.children || []) {
      const active = button.dataset?.period === shownPeriod;
      button.classList?.toggle('active', active);
      button.setAttribute?.('aria-pressed', String(active));
    }
    if (!salaryPeriod) return;
    const converted = kit.salaryInPeriod(salary, salaryPeriod);
    if (!converted) return;
    const currency = converted.currency || 'USD';
    const min = converted.min === null ? '' : compactMoney(converted.min, currency);
    const max = converted.max === null ? '' : compactMoney(converted.max, currency);
    const range = min && max && min !== max ? `${min}–${max}` : min || max;
    if (range) elements.salaryDisplay.textContent = `${range}${converted.suffix}`;
  }

  function renderSalaryCard(job) {
    const breakdown = normalizeSalaryBreakdown(job?.insights?.salary || job?.salary);
    if (!breakdown || (!breakdown.raw && !breakdown.annual && !breakdown.hourly)) {
      elements.salaryCard.hidden = true;
      return;
    }
    elements.salaryCard.hidden = false;
    elements.salaryDisplay.textContent = breakdown.raw || breakdown.annual || breakdown.hourly;
    elements.salaryNormalized.textContent = breakdown.normalizedDetail || '';
    elements.salaryTransparency.textContent = breakdown.isDisclosed ? 'Disclosed' : 'Estimated';
    renderSalaryPeriod(job);
  }

  function updateCompanyFavicon(job) {
    const domain =
      job?.companyDomain ||
      (job?.url
        ? (() => {
            try {
              return new URL(job.url).hostname.replace(/^www\./, '');
            } catch {
              return '';
            }
          })()
        : '');
    const words = cleanText(job?.company, 60)
      .split(/[\s&,.-]+/)
      .filter(Boolean);
    const initials = (
      words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] || 'L').slice(0, 2)
    ).toUpperCase();
    elements.companyAvatar.textContent = initials;
    const badge = elements.companyAvatar.parentElement;
    if (badge?.dataset) badge.dataset.hue = companyHue(job?.company);

    if (!domain || domain.includes('localhost') || domain.includes('127.0.0.1')) {
      elements.companyFavicon.hidden = true;
      elements.companyAvatar.hidden = false;
      return;
    }
    // Chrome's own favicon cache: the company domain never leaves the browser.
    // On a job board (LinkedIn, Greenhouse) the page icon is the board's, so the
    // colored initials stand in for the company instead.
    let pageHost = '';
    try {
      pageHost = new URL(job?.url || '').hostname.replace(/^www\./, '');
    } catch {
      // No page URL.
    }
    const boardPage = job?.companyDomain && pageHost && !pageHost.endsWith(job.companyDomain);
    if (boardPage) {
      elements.companyFavicon.hidden = true;
      elements.companyAvatar.hidden = false;
      return;
    }
    const pageUrl = job?.url || `https://${domain}/`;
    const faviconUrl = extensionApi?.runtime?.getURL?.(
      `/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=64`,
    );
    if (!faviconUrl) {
      elements.companyFavicon.hidden = true;
      elements.companyAvatar.hidden = false;
      return;
    }
    elements.companyFavicon.src = faviconUrl;
    elements.companyFavicon.hidden = false;
    elements.companyAvatar.hidden = true;
    elements.companyFavicon.onerror = () => {
      elements.companyFavicon.hidden = true;
      elements.companyAvatar.hidden = false;
    };
  }

  function renderDetectedContacts(job) {
    if (!elements.detectedContactsList) return;
    elements.detectedContactsList.replaceChildren();
    const contacts = Array.isArray(job?.contacts) ? job.contacts : [];
    for (const c of contacts) {
      const row = document.createElement('div');
      row.className = 'list-row';
      const copy = document.createElement('span');
      copy.textContent = [c.name, c.role, c.email].filter(Boolean).join(' · ');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-soft btn-sm';
      btn.textContent = 'Clip';
      btn.addEventListener('click', () => {
        elements.contactNameInput.value = c.name || '';
        elements.contactRoleInput.value = c.role || '';
        elements.contactEmailInput.value = c.email || '';
        elements.contactLinkedinInput.value = c.linkedinUrl || '';
        elements.clipContactBtn.click();
      });
      row.append(copy, btn);
      elements.detectedContactsList.append(row);
    }
  }

  function renderHeroChips(job, insights, deadline) {
    if (!elements.heroChips) return;
    elements.heroChips.replaceChildren();
    if (!job) return;
    const chips = [];
    if (
      insights.workplaceType &&
      !cleanText(job.location, 160).toLowerCase().includes(insights.workplaceType.toLowerCase())
    ) {
      chips.push({ text: cleanText(insights.workplaceType, 24) });
    }
    const pay = compactSalary(job);
    if (pay) chips.push({ text: pay, tone: 'pay' });
    if (
      insights.seniority &&
      !cleanText(job.title, 160).toLowerCase().includes(insights.seniority.toLowerCase())
    ) {
      chips.push({ text: cleanText(insights.seniority, 24) });
    }
    if (deadline && !(deadline.warning && deadline.days <= 3)) {
      chips.push(
        deadline.days <= 14
          ? {
              text: `${deadline.days}d left`,
              tone: 'warn',
              title: `Apply by ${deadline.dateLabel}`,
            }
          : {
              text: `Due ${deadline.dateLabel.replace(/,\s*\d{4}$/, '')}`,
              title: deadline.dateLabel,
            },
      );
    }
    if (chips.length < 4 && insights.employmentTypes[0]) {
      chips.push({ text: cleanText(insights.employmentTypes[0], 20) });
    }
    for (const chip of chips.slice(0, 4)) {
      const el = document.createElement('span');
      el.className = `hchip${chip.tone ? ` ${chip.tone}` : ''}`;
      el.textContent = chip.text;
      if (chip.title) el.title = chip.title;
      elements.heroChips.append(el);
    }
    if (elements.paySummary) elements.paySummary.textContent = pay;
  }

  function fitScore() {
    if (Number.isFinite(state.matchScore)) {
      const resumeName = catalog.activeResumeDisplayName();
      return {
        value: state.matchScore,
        label: state.atsScored ? 'ATS' : 'Fit',
        caption: resumeName ? `vs. ${resumeName}` : 'vs. active résumé',
        title:
          state.matchScoreTitle ||
          kit.fitScoreSource(state.jobFit?.matched ? state.jobFit : {}).title,
      };
    }
    if (Number.isFinite(state.matchEstimate)) {
      const source = kit.fitScoreSource({ estimate: true });
      return { value: state.matchEstimate, label: 'Est.', caption: 'Est. · profile', title: source.title, name: source.label };
    }
    if (state.skillMatch?.total) {
      return {
        value: Math.round((state.skillMatch.matched / state.skillMatch.total) * 100),
        label: 'Skills',
        caption: 'Profile skills',
      };
    }
    return null;
  }

  function renderRoleEmptyState() {
    const hasJob = Boolean(state.job);
    const hasPerson = Boolean(state.personLead?.fullName);
    elements.scanProgress.hidden = true;
    elements['panel-job'].dataset.view = hasJob ? 'job' : hasPerson ? 'person' : 'empty';
    elements.roleOverview.hidden = !hasJob && hasPerson;
    elements.roleIdentity.hidden = !hasJob;
    elements.roleMore.hidden = !hasJob;
    elements.roleEmpty.hidden = hasJob || hasPerson;
    elements.rescan.hidden = !hasJob && !hasPerson;
    elements.notesPanel.hidden = !hasJob;
    for (const id of INTEL_SECTION_IDS) {
      if (elements[id]) elements[id].hidden = !hasJob;
    }
    if (elements.leadOrganizerCard) elements.leadOrganizerCard.hidden = !hasJob;
    if (elements.fastTrackCard) elements.fastTrackCard.hidden = !hasJob;
    if (!hasJob && elements.insightsPanel) elements.insightsPanel.hidden = true;
  }

  const leads = globalThis.LinearJobPopupInsightsLeads({
    extensionApi,
    kit,
    elements,
    state,
    send,
    withBusy,
    setStatus,
    openApp,
    appendFact,
    statusLabel,
    isTrackedStatus,
    currentJobKey,
    learnUrlAvailable,
    renderPopup,
    writeClipboard,
    renderRoleEmptyState,
    setIntelLoadedFor,
  });

  function renderFitRing() {
    if (!elements.fitRing) return;
    const fit = state.job ? fitScore() : null;
    elements.fitRing.hidden = !fit;
    if (elements.fitSourceCaption) {
      elements.fitSourceCaption.hidden = !fit || !fit.caption;
      elements.fitSourceCaption.textContent = fit?.caption || '';
      elements.fitSourceCaption.title = fit?.title || fit?.caption || '';
    }
    catalog.renderHandoffNote();
    if (!fit) return;
    const value = Math.max(0, Math.min(100, Math.round(fit.value)));
    elements.fitRingValue.textContent = String(value);
    elements.fitRingLabel.textContent = fit.label;
    elements.fitRingArc.setAttribute('stroke-dasharray', `${value} 100`);
    elements.fitRing.dataset.tone =
      value >= 75 ? 'good' : value >= 50 ? '' : value >= 35 ? 'warn' : 'bad';
    elements.fitRing.title = fit.title || '';
    elements.fitRing.setAttribute(
      'aria-label',
      `${fit.name || fit.label} score ${value} of 100${fit.caption ? ` (${fit.caption})` : ''}. Open ATS scoring.`,
    );
  }

  function renderCompanyResearch(job) {
    if (!elements.companyResearchLinks) return;
    const links = kit.researchLinks(job?.company);
    elements.companyResearch.hidden = links.length === 0;
    elements.companyResearchLinks.replaceChildren();
    for (const link of links) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-xs';
      button.textContent = link.label;
      button.title = `Search ${link.label} for ${cleanText(job?.company, 60)}`;
      button.addEventListener('click', () => extensionApi.tabs.create({ url: link.url }));
      elements.companyResearchLinks.append(button);
    }
  }

  function renderInsights(job) {
    const insights = normalizeInsights(job);
    const deadline = deadlineInfo(insights.validThrough);
    elements.insightFacts.replaceChildren();
    elements.signals.replaceChildren();

    appendFact('Type', insights.employmentTypes.join(' · '));
    if (job?.contractType || job?.insights?.contractType) {
      const ct =
        kit.CONTRACT_LABELS?.[job?.contractType || job?.insights?.contractType] ||
        job?.contractType ||
        job?.insights?.contractType;
      appendFact('Contract', ct);
    }
    appendFact('Workplace', insights.workplaceType);
    appendFact('Level', insights.seniority);
    appendFact('Salary', insights.salary);
    appendFact('Deadline', deadline?.dateLabel || '');
    appendFact(
      'Match',
      Number.isFinite(state.matchScore)
        ? `${state.matchScore}%${state.matchVerdict ? ` (${state.matchVerdict})` : ''}`
        : Number.isFinite(state.matchEstimate)
          ? `${state.matchEstimate}% · ${kit.ESTIMATE_LABEL}`
          : '',
    );

    elements.completenessGroup.hidden = insights.completeness === null;
    if (insights.completeness !== null) {
      elements.completeness.value = insights.completeness;
      elements.completenessText.textContent = `${insights.completeness}% complete`;
    }

    renderSkillsAndGaps(insights.skills);
    catalog.renderPostingHealth(job);
    renderPolicyRadar(job);
    renderDetectedContacts(job);

    elements.signalsGroup.hidden = insights.signals.length === 0;
    for (const signal of insights.signals) {
      const item = document.createElement('li');
      item.textContent = signal;
      elements.signals.append(item);
    }

    const factCount = elements.insightFacts.childElementCount;
    const hasInsights =
      factCount > 0 ||
      insights.completeness !== null ||
      insights.skills.length > 0 ||
      insights.signals.length > 0;
    elements.insightsPanel.hidden = !hasInsights;
    elements.insightsSummary.textContent = state.skillMatch
      ? `${state.skillMatch.matched}/${state.skillMatch.total} skills`
      : insights.skills.length
        ? `${insights.skills.length} skills`
        : insights.completeness !== null
          ? `${insights.completeness}% complete`
          : '';
    renderHeroChips(job, insights, deadline);
    renderFitRing();
    renderRoleEmptyState();
    if (elements.contactsSummary) {
      const count = Array.isArray(job?.contacts) ? job.contacts.length : 0;
      elements.contactsSummary.textContent = count ? `${count} found` : '';
    }

    // Upcoming deadlines live in the hero chips; the banner is kept for the last three days.
    elements.deadlineAlert.hidden = !(deadline?.warning && deadline.days <= 3);
    elements.deadlineAlert.textContent = deadline?.warning || '';
    elements.deadlineAlert.className = `deadline${deadline?.tone === 'danger' ? ' danger' : ''}`;

    if (insights.readingTime && elements.readTimeBadge) {
      elements.readTimeBadge.hidden = false;
      elements.readTimeBadge.textContent =
        insights.readingTime.display || `${insights.readingTime.minutes}m read`;
    } else if (elements.readTimeBadge) {
      elements.readTimeBadge.hidden = true;
    }

    if (insights.complexity && elements.complexityBadge) {
      elements.complexityBadge.hidden = false;
      const lvl = insights.complexity.level || 'Moderate';
      const cnt = insights.complexity.requirementsCount || 0;
      elements.complexityBadge.textContent = `${lvl} reqs${cnt ? ` (${cnt})` : ''}`;
    } else if (elements.complexityBadge) {
      elements.complexityBadge.hidden = true;
    }

    renderSalaryCard(job);
    renderCompanyResearch(job);
    updateCompanyFavicon(job);

    return deadline;
  }

  function nextActionDetails(deadline) {
    if (!state.settings.connected || state.settings.needsReconnect) {
      const expired = state.settings.needsReconnect;
      return {
        action: 'settings',
        label: expired ? 'Reconnect to Linear Jobs' : 'Connect to Linear Jobs',
        hint: expired
          ? 'Reconnect this browser to resume syncing your applications.'
          : 'Connect Linear Jobs to save roles and use your résumés on application forms.',
        button: expired ? 'Reconnect' : 'Connect Linear Jobs',
      };
    }
    if (!state.job) {
      return {
        action: 'rescan',
        label: 'Rescan this page',
        hint: 'Open a listing to see how it fits your résumé and save it to your pipeline.',
        button: 'Rescan',
      };
    }
    const deadlineHint =
      deadline?.days >= 0 && deadline.days <= 14
        ? ` ${deadline.days === 0 ? 'Due today.' : `${deadline.days} days left.`}`
        : '';
    if (deadline?.days < 0 && state.currentStatus === 'untracked') {
      return {
        action: 'rescan',
        label: 'Verify this posting',
        hint: 'Its listed closing date has passed. Rescan before saving it.',
        button: 'Rescan',
      };
    }
    if (state.currentStatus === 'untracked') {
      return {
        action: 'save',
        label: 'Save this role',
        hint: `Keep the source and status together.${deadlineHint}`,
        button: 'Save',
      };
    }
    if (state.currentStatus === 'saved') {
      return {
        action: 'applied',
        label: 'Mark it applied when finished',
        hint: `Update your pipeline after you submit.${deadlineHint}`,
        button: 'Mark applied',
      };
    }
    return {
      action: 'openApp',
      label: 'Review your application pipeline',
      hint: `This role is already recorded as ${statusLabel(state.currentStatus, false).toLowerCase()}.`,
      button: state.application?.id ? 'View application' : 'Open pipeline',
    };
  }

  function updateNextAction(deadline = deadlineInfo(normalizeInsights(state.job).validThrough)) {
    const details = nextActionDetails(deadline);
    state.nextAction = details.action;
    elements.nextLabel.textContent = details.label;
    const hasJob = Boolean(state.job);
    const paired = details.action !== 'settings';
    elements.welcomeTitle.textContent = state.scanError
      ? 'Can’t read this page'
      : paired
        ? 'Open a job posting'
        : 'Your jobs in Chrome';
    elements.nextHint.textContent = state.scanError || details.hint;
    elements.nextHint.hidden = hasJob && paired && !state.scanError;
    elements.findJobs.hidden = hasJob || !paired;
    elements.nextAction.classList.toggle('btn-primary', hasJob || !paired);
    elements.nextAction.textContent = details.button;
    elements.nextAction.setAttribute('aria-label', details.button);
    elements.nextAction.disabled = state.busy || (!details.action && !state.job);
    const inline = details.action === 'save' || details.action === 'applied';
    elements.nextAction.hidden = inline;
    // Move the existing controls so their shortcuts and handlers always share state.
    elements.primaryAction.hidden = !inline;
    elements.toggleJobTools.hidden = !hasJob;
    elements.stageControl.hidden = !isTrackedStatus(state.currentStatus) || !hasJob;
    elements.applied.hidden =
      isTrackedStatus(state.currentStatus) && state.currentStatus !== 'saved';
    for (const action of ['save', 'applied']) {
      const button = elements[action];
      const primary = details.action === action;
      const slot = primary ? elements.primaryAction : elements.secondaryActions;
      if (button.parentElement !== slot) slot.append(button);
      button.classList.toggle('btn-primary', primary);
    }
    elements.primaryAction.dataset.action = details.action;
  }

  function bindInsightsEvents() {
    for (const button of elements.salaryCard?.querySelector?.('.seg-mini')?.children || []) {
      button.addEventListener('click', () => {
        salaryPeriod = button.dataset?.period || 'year';
        renderSalaryPeriod(state.job);
      });
    }

    elements.refreshPostingRating?.addEventListener('click', () => {
      if (state.job) catalog.loadCatalogMatch(state.job, { force: true }).catch(() => {});
    });

    elements.clipContactBtn?.addEventListener('click', () =>
      withBusy('Saving contact to Linear Job CRM…', async () => {
        const name = elements.contactNameInput?.value?.trim();
        if (!name) throw new Error('Enter a contact name first.');
        const followUpDays = Number(elements.contactFollowUpInput?.value || 0);
        await send('clipContact', {
          name,
          role: elements.contactRoleInput?.value?.trim(),
          company: state.job?.company || '',
          email: elements.contactEmailInput?.value?.trim(),
          linkedinUrl: elements.contactLinkedinInput?.value?.trim(),
          relationship: elements.contactRelationshipInput?.value || 'recruiter',
          source: 'extension',
          followUpDays: followUpDays > 0 ? followUpDays : undefined,
          applicationId: state.application?.id || undefined,
          touchChannel: 'extension',
          touchSummary: state.job?.title
            ? `Clipped from ${state.job.title} posting`
            : 'Clipped via Chrome Companion',
        });
        elements.contactNameInput.value = '';
        elements.contactRoleInput.value = '';
        elements.contactEmailInput.value = '';
        elements.contactLinkedinInput.value = '';
        await leads.loadIntelAndPrep();
        return { message: 'Contact saved & touch logged in CRM.', kind: 'ok' };
      }),
    );

    leads.bindLeadAndPlaybookEvents();

    elements.refreshIntelBtn?.addEventListener('click', () => leads.loadIntelAndPrep());

    elements.openLearnMockBtn?.addEventListener('click', () => {
      const url = state.learnPlan?.links?.mockInterview || `${learnOrigin()}/interview`;
      extensionApi.tabs.create({ url });
    });
    elements.openLearnDojoBtn?.addEventListener('click', () => {
      const url = state.learnPlan?.links?.dojo || `${learnOrigin()}/learn/dojo`;
      extensionApi.tabs.create({ url });
    });
    elements.openLearnCompanyBtn?.addEventListener('click', () => {
      const url = state.learnPlan?.links?.companyPrep || `${learnOrigin()}/company-prep`;
      extensionApi.tabs.create({ url });
    });

    elements.fitRing?.addEventListener('click', () => {
      openSection('apply', 'atsPanel');
      if (state.settings.connected) clickIfEnabled(elements.runAtsScoreBtn);
    });
  }

  return {
    plausibleJob: catalog.plausibleJob,
    catalogIdentity: catalog.catalogIdentity,
    renderInsights,
    nextActionDetails,
    updateNextAction,
    checkDuplicate: catalog.checkDuplicate,
    renderPostStrip: catalog.renderPostStrip,
    hideCatalog: catalog.hideCatalog,
    renderCatalogAndFit: catalog.renderCatalogAndFit,
    loadCatalogMatch: catalog.loadCatalogMatch,
    renderCatalog: catalog.renderCatalog,
    loadIntelAndPrep: leads.loadIntelAndPrep,
    renderSavedContacts: leads.renderSavedContacts,
    renderLearnPrep: leads.renderLearnPrep,
    renderHeroChips,
    fitScore,
    renderRoleEmptyState,
    renderPersonLead: leads.renderPersonLead,
    renderLeadOrganizer: leads.renderLeadOrganizer,
    collectLeadOrganizerFields: leads.collectLeadOrganizerFields,
    changedLeadOrganizerFields: leads.changedLeadOrganizerFields,
    loadFastTrackPlaybook: leads.loadFastTrackPlaybook,
    renderFitRing,
    renderCompanyResearch,
    bindInsightsEvents,
  };
};
