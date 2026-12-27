// Role analysis, skills & gap chips, policy radar, hero chips, fit ring,
// and next-action orchestration for the popup Role tab.
// Composes popup-insights-catalog.js and popup-match.js.
globalThis.LinearJobPopupInsights = function createPopupInsights(ctx) {
  const {
    extensionApi, kit, elements, state, send,
    appendFact,
    normalizeInsights, statusLabel, isTrackedStatus,
    render: renderPopup, openApp, setStatus,
  } = ctx;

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
    renderMatch: () => match.renderMatch(),
  });
  const match = globalThis.LinearJobPopupMatch({ ...ctx, catalog });

  function safeHost(raw) {
    const url = sanitizeJobUrl(raw || '');
    return url ? new URL(url).hostname.replace(/^www\./, '') : '';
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
    const dealbreaker = needsVisa && policy.sponsorship === 'no';
    const restricted =
      policy.clearance && policy.clearance !== 'none' && policy.citizenshipRequired;
    // Eligibility conflicts promote above fit details so dealbreakers are hard to miss.
    const panel = elements.policyRadarCard;
    const anchor = dealbreaker ? elements.insightsPanel : elements.postingHealthCard?.nextElementSibling;
    const container = elements.insightsPanel?.parentElement;
    if (container && panel.parentElement === container) {
      if (dealbreaker && elements.insightsPanel && panel.nextElementSibling !== elements.insightsPanel) {
        container.insertBefore(panel, elements.insightsPanel);
      } else if (!dealbreaker && elements.postingHealthCard && elements.postingHealthCard.nextElementSibling !== panel && anchor !== panel) {
        container.insertBefore(panel, anchor || null);
      }
    }
    const [badge, tone, alert] = dealbreaker
      ? [
          'Mismatch Alert',
          'danger',
          'This posting does not offer sponsorship, and your Linear Jobs profile says you need it.',
        ]
      : restricted
        ? ['Check', '', 'This posting asks for citizenship and a security clearance.']
        : ['Clear', 'good', ''];
    elements.policyRadarBadge.textContent = badge;
    elements.policyRadarBadge.className = `pill ${tone}`.trim();
    if (elements.policyRadarAlert) {
      elements.policyRadarAlert.hidden = !alert;
      elements.policyRadarAlert.className = `banner ${dealbreaker ? 'banner-danger' : 'banner-info'}`;
      elements.policyRadarAlert.textContent = alert;
    }
  }

  function updateCompanyFavicon(job) {
    const domain =
      job?.insights?.companyDomain ||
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
    const site = job?.insights?.companyDomain;
    const boardPage = site ? pageHost && !pageHost.endsWith(site) : job?.ats && job.ats !== 'generic';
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
  }

  function renderRoleEmptyState() {
    const hasJob = Boolean(state.job);
    elements.scanProgress.hidden = true;
    elements['panel-job'].dataset.view = hasJob ? 'job' : 'empty';
    elements.roleOverview.hidden = false;
    elements.roleIdentity.hidden = !hasJob;
    elements.roleEmpty.hidden = hasJob;
    elements.rescan.hidden = !hasJob;
    elements.notesPanel.hidden = !hasJob;
    if (!hasJob && elements.insightsPanel) elements.insightsPanel.hidden = true;
    if (!hasJob && elements.postingHealthCard) elements.postingHealthCard.hidden = true;
    if (!hasJob && elements.policyRadarCard) elements.policyRadarCard.hidden = true;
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
    appendFact('Website', safeHost(job?.companyUrl));
    appendFact('Posted', cleanText(job?.datePosted, 10));
    appendFact('Deadline', deadline?.dateLabel || '');

    elements.completenessGroup.hidden = insights.completeness === null;
    if (insights.completeness !== null) {
      elements.completeness.value = insights.completeness;
      elements.completenessText.textContent = `${insights.completeness}% complete`;
    }

    match.renderMatch(job);
    catalog.renderPostingHealth(job);
    renderPolicyRadar(job);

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
    renderRoleEmptyState();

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
    if (state.checkingStatus) {
      return {
        action: 'save',
        label: 'Checking your pipeline',
        hint: 'Looking up whether this role is already saved.',
        button: 'Checking…',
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
    if (state.currentStatus === 'in_progress') {
      return {
        action: 'applied',
        label: 'Finish this application',
        hint: `Detected in progress — mark applied when submitted.${deadlineHint}`,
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
    elements.applied.hidden = !canMarkApplied(state.currentStatus);
    for (const action of ['save', 'applied']) {
      const button = elements[action];
      const primary = details.action === action;
      const slot = primary ? elements.primaryAction : elements.secondaryActions;
      if (button.parentElement !== slot) slot.append(button);
      button.classList.toggle('btn-primary', primary);
    }
    elements.primaryAction.dataset.action = details.action;
    match.renderActions();
  }

  function bindInsightsEvents() {
    elements.refreshPostingRating?.addEventListener('click', () => {
      if (state.job) catalog.loadCatalogMatch(state.job, { force: true }).catch(() => {});
    });
    match.bindMatchEvents();
  }

  return {
    plausibleJob: catalog.plausibleJob,
    catalogIdentity: catalog.catalogIdentity,
    renderInsights,
    nextActionDetails,
    updateNextAction,
    renderPostStrip: catalog.renderPostStrip,
    hideCatalog: catalog.hideCatalog,
    renderCatalogAndFit: catalog.renderCatalogAndFit,
    loadCatalogMatch: catalog.loadCatalogMatch,
    renderCatalog: catalog.renderCatalog,
    renderHeroChips,
    fitScore: match.fitScore,
    renderRoleEmptyState,
    renderFitRing: match.renderFitRing,
    bindInsightsEvents,
  };
};
