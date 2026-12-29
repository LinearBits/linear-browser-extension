// Résumé match card: score, matched and missing skills, employer links, and the
// apply actions on the Role tab. Composed by popup-insights.js.
globalThis.LinearJobPopupMatch = function createPopupMatch(ctx) {
  const {
    extensionApi, kit, elements, state, catalog, openApp, openSection, setStatus,
    getCandidateSkills, normalizeInsights, isTrackedStatus, learnUrlAvailable, learnSkillUrl,
    clickIfEnabled,
  } = ctx;
  const $ = (id) => document.getElementById(id);
  const VISIBLE_MATCHED = 10;
  const VISIBLE_MISSING = 8;
  const norm = (skill) => String(skill).toLowerCase().replace(/[^a-z0-9+#]/g, '');

  function currentFit() {
    if (state.jobFit?.matched && Number.isFinite(Number(state.jobFit.score))) return state.jobFit;
    return state.job ? kit.matchJobToMainResume?.(state.job, state.bootstrap?.mainResume) || null : null;
  }

  // The server scores the whole description, so its skill lists win over the
  // browser's comparison of the profile with the skills read from the page.
  function skillComparison(skills) {
    const fit = currentFit();
    const list = (value) => (Array.isArray(value) ? value.map((item) => kit.displaySkill?.(cleanText(item, 60)) || cleanText(item, 60)).filter(Boolean) : []);
    const matched = list(fit?.matchedSkills);
    const missing = list(fit?.missingSkills);
    if (matched.length || missing.length) return { matched, missing, source: 'résumé' };
    const profile = getCandidateSkills();
    if (!profile.length || !skills.length) return null;
    const owned = new Set(profile.map(norm));
    return {
      matched: skills.filter((skill) => owned.has(norm(skill))),
      missing: skills.filter((skill) => !owned.has(norm(skill))),
      source: 'profile',
    };
  }

  function fillChips(container, skills, kind, limit) {
    container.replaceChildren();
    const practice = kind === 'missing' && learnUrlAvailable(learnSkillUrl('x'));
    const chip = (skill) => {
      const item = document.createElement(practice ? 'button' : 'span');
      item.className = `skill${kind ? ` ${kind}` : ''}`;
      item.textContent = skill;
      if (practice) {
        item.type = 'button';
        item.title = `Look up ${skill} in the LinearBits Tech Encyclopedia`;
        item.addEventListener('click', () =>
          extensionApi.tabs.create({ url: learnSkillUrl(skill) }).catch?.(() => {}),
        );
      }
      return item;
    };
    for (const skill of skills.slice(0, limit)) container.append(chip(skill));
    if (skills.length <= limit) return;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'skill skill-more';
    more.textContent = `+${skills.length - limit} more`;
    more.addEventListener('click', () => container.replaceChildren(...skills.map(chip)));
    container.append(more);
  }

  function renderSkills(skills) {
    const comparison = skillComparison(skills);
    const { matched = [], missing = [] } = comparison || {};
    const total = matched.length + missing.length;
    state.missingSkills = missing;
    state.skillMatch = comparison && total ? { matched: matched.length, total } : null;
    elements.skillsGroup.hidden = !skills.length && !total;
    fillChips(elements.matchedSkills, matched, 'matched', VISIBLE_MATCHED);
    fillChips(elements.missingSkills, missing, 'missing', VISIBLE_MISSING);
    fillChips(elements.skills, comparison ? [] : skills, '', VISIBLE_MATCHED);
    elements.matchedSkillsGroup.hidden = !matched.length;
    elements.missingSkillsGroup.hidden = !missing.length;
    elements.skillsProfileHint.hidden = Boolean(comparison) || Boolean(state.settings.connected && state.bootstrap);
    elements.skillsMatchBadge.hidden = !total && !skills.length;
    elements.skillsMatchBadge.textContent = comparison
      ? `${matched.length}/${total} on ${comparison.source}`
      : `${skills.length} skill${skills.length === 1 ? '' : 's'}`;
  }

  function fitScore() {
    if (state.atsScored && Number.isFinite(state.matchScore)) {
      const resume = catalog.activeResumeDisplayName();
      return {
        value: state.matchScore,
        label: 'ATS',
        caption: resume ? `vs. ${resume}` : 'vs. active résumé',
        title: state.matchScoreTitle || kit.fitScoreSource({}).title,
      };
    }
    const live = state.jobFit?.matched && Number.isFinite(Number(state.jobFit.score)) ? state.jobFit : null;
    const stored = Number.isFinite(state.matchScore);
    if ((live && live.source !== 'main-resume-local') || stored) {
      const fit = live && live.source !== 'main-resume-local' ? live : null;
      const resume = cleanText(fit?.resumeTitle, 48) || catalog.activeResumeDisplayName();
      return {
        value: fit ? Number(fit.score) : state.matchScore,
        label: 'Fit',
        caption: resume ? `vs. ${resume}` : 'vs. active résumé',
        title: state.matchScoreTitle || kit.fitScoreSource(fit || {}).title,
      };
    }
    if (Number.isFinite(state.matchEstimate)) {
      const source = kit.fitScoreSource({ estimate: true });
      return { value: state.matchEstimate, label: 'Est.', caption: 'Est. · profile', title: source.title, name: source.label };
    }
    const local = currentFit();
    if (local) {
      const source = kit.fitScoreSource(local);
      return {
        value: Number(local.score),
        label: 'Est.',
        caption: `vs. ${cleanText(local.resumeTitle, 48) || 'main résumé'}`,
        title: source.title,
        name: 'Estimated match',
      };
    }
    if (state.skillMatch?.total) {
      return {
        value: Math.round((state.skillMatch.matched / state.skillMatch.total) * 100),
        label: 'Skills',
        caption: 'vs. profile skills',
      };
    }
    return null;
  }

  const verdictFor = (value) =>
    value >= 75 ? 'Strong match' : value >= 55 ? 'Good match' : value >= 35 ? 'Partial match' : 'Low match';

  function renderFitRing() {
    const fit = state.job ? fitScore() : null;
    elements.fitRing.hidden = !fit;
    elements.fitSourceCaption.hidden = !fit?.caption;
    elements.fitSourceCaption.textContent = fit?.caption || '';
    elements.fitSourceCaption.title = fit?.title || fit?.caption || '';
    catalog.renderHandoffNote();
    renderCardState(fit);
    if (!fit) return;
    const value = Math.max(0, Math.min(100, Math.round(fit.value)));
    elements.fitRingValue.textContent = String(value);
    elements.fitRingLabel.textContent = fit.label;
    elements.fitRingArc.setAttribute('stroke-dasharray', `${value} 100`);
    elements.fitRing.dataset.tone =
      value >= 75 ? 'good' : value >= 55 ? '' : value >= 35 ? 'warn' : 'bad';
    elements.fitRing.title = fit.title || '';
    elements.fitRing.setAttribute(
      'aria-label',
      `${fit.name || fit.label} score ${value} of 100${fit.caption ? ` (${fit.caption})` : ''}. Open ATS scoring.`,
    );
  }

  function renderCardState(fit) {
    const card = $('matchCard');
    const connected = state.settings.connected && !state.settings.needsReconnect;
    const loading = !fit && connected && state.jobFitStatus === 'loading';
    const noResume = !fit && connected && state.jobFitStatus === 'ready' && state.jobFit?.matched === false;
    const hasSkills = !elements.skillsGroup.hidden;
    card.hidden = !state.job || (!fit && !loading && !noResume && !hasSkills);
    card.dataset.state = fit ? 'scored' : loading ? 'loading' : noResume ? 'setup' : 'skills';
    $('matchSetup').hidden = !noResume;
    const value = fit ? Math.round(fit.value) : 0;
    $('matchVerdict').textContent = fit
      ? verdictFor(value)
      : loading
        ? 'Reading the job description…'
        : noResume
          ? 'Add a résumé to see your match'
          : 'Skills in this posting';
    const { matched = 0, total = 0 } = state.skillMatch || {};
    $('matchSummary').textContent = fit
      ? total
        ? `You have ${matched} of ${total} skills`
        : 'Scored on role and experience'
      : loading
        ? 'Comparing it with your résumé'
        : '';
    $('matchSummary').hidden = !$('matchSummary').textContent;
  }

  function externalApplyUrl(job = state.job) {
    const target = sanitizeJobUrl(job?.applyUrl || '');
    const here = sanitizeJobUrl(job?.url || job?.canonicalUrl || '');
    return target && target !== here ? target : '';
  }

  function renderLinks(job) {
    const site = sanitizeJobUrl(job?.companyUrl || '');
    const link = $('companyWebsite');
    link.hidden = !site;
    if (site) {
      link.href = site;
      link.textContent = new URL(site).hostname.replace(/^www\./, '');
    }
    const health = job?.insights?.postingHealth;
    const age = Number.isFinite(health?.ageDays) ? health.ageDays : null;
    const posted = $('postedAgo');
    posted.hidden = age === null;
    posted.textContent =
      age === null ? '' : age === 0 ? 'Posted today' : `Posted ${age} day${age === 1 ? '' : 's'} ago`;
    $('jobLinks').hidden = !site && age === null;
  }

  function renderActions() {
    const connected = state.settings.connected && !state.settings.needsReconnect;
    const status = state.currentStatus;
    const tracked = isTrackedStatus(status);
    const open = !tracked || status === 'saved' || status === 'tentative' || status === 'in_progress';
    const row = $('applyActions');
    row.hidden = !state.job || !connected || !open;
    if (row.hidden) return;
    const ai = $('quickAiApply');
    ai.hidden = tracked && status !== 'saved';
    ai.disabled = state.busy || state.checkingStatus;
    $('viewInPipeline').hidden = !tracked;
    $('manualApply').title = externalApplyUrl()
      ? 'Open the employer’s application page'
      : 'Fill the application on this page';
  }

  function renderMatch(job = state.job) {
    renderSkills(normalizeInsights(job).skills);
    renderFitRing();
    renderLinks(job);
    renderActions();
  }

  function bindMatchEvents() {
    elements.fitRing?.addEventListener('click', () => {
      openSection('apply', 'atsPanel');
      if (state.settings.connected) clickIfEnabled(elements.runAtsScoreBtn);
    });
    $('matchSetup').addEventListener('click', () => openApp('/resumes').catch(() => {}));
    $('quickAiApply').addEventListener('click', () => clickIfEnabled(elements.importAiApply));
    $('viewInPipeline').addEventListener('click', () =>
      openApp(
        state.application?.id ? `/pipeline?app=${encodeURIComponent(state.application.id)}` : '/pipeline',
      ).catch(() => {}),
    );
    $('manualApply').addEventListener('click', () => {
      const target = externalApplyUrl();
      if (target) extensionApi.tabs.create({ url: target, active: true });
      openSection('apply');
      setStatus(
        target
          ? 'Opened the application page. Use Fill there, then mark it applied.'
          : 'Fill the form, review it, then mark it applied.',
        'ok',
      );
    });
  }

  return { renderMatch, renderSkills, renderFitRing, renderActions, fitScore, bindMatchEvents };
};
