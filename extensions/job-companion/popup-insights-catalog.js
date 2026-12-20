// Catalog matching, posting credibility rating, LinkedIn post strip, duplicate
// checks, saved CRM contacts, interview prep links, and market/company intel.
globalThis.LinearJobPopupInsightsCatalog = function createPopupInsightsCatalog(ctx) {
  const {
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
    renderMatch = () => {},
  } = ctx;

  let catalogRequestId = 0;
  let jobFitRequestId = 0;
  let jobFitKey = '';

  function plausibleJob(job) {
    if (!job || !cleanText(job.title, 160)) return false;
    const confidence = Number(job.detection?.confidence);
    return !(Number.isFinite(confidence) && confidence < 0.5);
  }

  // The page identity a catalog answer (and any link made from it) belongs to.
  function catalogIdentity(job) {
    return [
      cleanText(job?.canonicalUrl || job?.url, 400),
      cleanText(job?.applyUrl, 2000),
      cleanText(job?.title, 160).toLowerCase(),
      cleanText(job?.company, 160).toLowerCase(),
      cleanText(job?.location, 160).toLowerCase(),
    ].join('|');
  }

  function renderPostingHealth(
    job,
    catalog = state.catalogKey === catalogIdentity(job) ? state.catalog : null,
  ) {
    if (!elements.postingHealthCard) return;
    elements.postingHealthCard.hidden = !plausibleJob(job);
    if (!plausibleJob(job)) return;
    const rating = kit.ratePosting(
      job,
      catalog || (state.settings?.connected ? { checking: true } : { disconnected: true }),
    );
    elements.postingHealthBadge.textContent =
      rating.score === null ? rating.label : `${rating.score}/100 · ${rating.label}`;
    elements.postingHealthBadge.className = `pill ${rating.level === 'high' ? 'danger' : rating.level === 'caution' ? 'warn' : rating.level === 'supported' ? 'good' : ''}`;
    elements.postingHealthSummary.textContent = `${rating.summary} ${rating.checked}/${rating.total} evidence areas covered.`;
    elements.postingHealthFlags.replaceChildren();
    const priority = { warning: 0, positive: 1, neutral: 2, unknown: 3 };
    for (const factor of [...rating.factors].sort((a, b) => priority[a.tone] - priority[b.tone])) {
      const row = document.createElement('li');
      row.className = 'rating-factor';
      row.dataset.tone = factor.tone;
      const title = document.createElement('strong');
      title.textContent = `${factor.tone === 'warning' ? '⚠ ' : factor.tone === 'positive' ? '✓ ' : ''}${factor.title}`;
      const detail = document.createElement('span');
      detail.textContent = factor.detail;
      const source = document.createElement('small');
      source.textContent = factor.source;
      row.append(title, detail, source);
      elements.postingHealthFlags.append(row);
    }
  }

  async function checkDuplicate(job) {
    if (!job?.title || !job?.company) {
      elements.duplicateAlert.hidden = true;
      return;
    }
    try {
      const res = await send('checkDuplicate', { job });
      if (catalogIdentity(job) !== catalogIdentity(state.job)) return;
      if (res?.duplicate && res.existingJob) {
        elements.duplicateAlert.hidden = false;
        const ex = res.existingJob;
        elements.duplicateAlert.textContent = `Previously tracked: "${ex.title}" at ${ex.company} (${statusLabel(ex.status, false)}).`;
      } else {
        elements.duplicateAlert.hidden = true;
      }
    } catch {
      if (job === state.job) elements.duplicateAlert.hidden = true;
    }
  }

  function renderPostStrip(job) {
    const strip = elements.postStrip;
    if (!strip) return;
    const post = job?.post && typeof job.post === 'object' ? job.post : null;
    const author = cleanText(post?.author, 120);
    if (!post || !author) {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    const words = author.split(/\s+/).filter(Boolean);
    elements.postAvatar.textContent = (
      words.length > 1 ? `${words[0][0]}${words.at(-1)[0]}` : author.slice(0, 2)
    ).toUpperCase();
    elements.postAuthor.textContent = author;
    elements.postHeadline.textContent = [
      cleanText(post.authorHeadline, 140),
      cleanText(post.postedAgo, 30),
    ]
      .filter(Boolean)
      .join(' · ');
    const postUrl = sanitizeJobUrl(post.url || '');
    elements.postOpen.hidden = !postUrl;
    if (postUrl) elements.postOpen.href = postUrl;
    const roles = (Array.isArray(post.roles) ? post.roles : [])
      .map((role) => cleanText(typeof role === 'string' ? role : role?.title, 90))
      .filter(Boolean)
      .slice(0, 5);
    elements.postRoles.replaceChildren();
    elements.postRoles.hidden = roles.length < 2;
    if (roles.length < 2) return;
    for (const role of roles) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'post-role';
      chip.textContent = role;
      chip.setAttribute('aria-pressed', String(role === cleanText(job.title, 90)));
      chip.addEventListener('click', () => {
        if (!state.job || role === state.job.title) return;
        state.job = { ...state.job, title: role, catalogJobId: '' };
        renderPopup({ job: state.job });
        setStatus(`Switched to ${role}.`, 'ok', { quiet: true });
      });
      elements.postRoles.append(chip);
    }
  }

  function hideCatalog() {
    catalogRequestId += 1;
    jobFitRequestId += 1;
    jobFitKey = '';
    state.jobFit = null;
    state.jobFitStatus = '';
    state.catalog = null;
    state.catalogKey = '';
    if (elements.catalogMatch) elements.catalogMatch.hidden = true;
  }

  function catalogFactChip(text, kind = '') {
    const chip = document.createElement('span');
    chip.className = `catalog-fact${kind ? ` ${kind}` : ''}`;
    chip.textContent = text;
    return chip;
  }

  function catalogSalary(job) {
    const min = safeNumber(job?.salaryMin);
    const max = safeNumber(job?.salaryMax);
    if (min === null && max === null) return '';
    const currency = cleanText(job.salaryCurrency, 3) || 'USD';
    const range = [min, max]
      .filter((value) => value !== null)
      .map((value) => formatMoney(value, currency))
      .join('–');
    const period = cleanText(job.salaryPeriod, 12).toLowerCase();
    return period && period !== 'year' && period !== 'annual' ? `${range}/${period}` : range;
  }

  function linkCatalogJob(id, label) {
    if (!state.job || !id) return;
    state.job = { ...state.job, catalogJobId: id, catalogFor: catalogIdentity(state.job) };
    setStatus(
      isTrackedStatus(state.currentStatus)
        ? `Linked to ${label}. It applies on your next save or stage change.`
        : `Linked to ${label}. Save to add it to your pipeline.`,
      'ok',
    );
  }

  function renderCatalog(result, job) {
    const card = elements.catalogMatch;
    const summary = kit.catalogSummary(result);
    state.catalog = result && typeof result === 'object' ? result : null;
    renderPostingHealth(job, result);
    if (summary.state === 'hidden') {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    card.dataset.state = summary.closed ? 'possible' : summary.state;
    elements.catalogTitle.textContent = summary.title;
    elements.catalogHint.textContent = summary.hint;
    const matchJob = result?.job && typeof result.job === 'object' ? result.job : null;
    const matchId = cleanText(matchJob?.id, 64);
    const confident = summary.state === 'matched' && matchId;
    if (confident && state.job && !state.job.catalogJobId) {
      state.job = { ...state.job, catalogJobId: matchId, catalogFor: catalogIdentity(state.job) };
    }

    elements.catalogOpen.hidden = !matchId || summary.state !== 'matched';
    elements.catalogOpen.onclick = matchId
      ? () => openApp(`/search?job=${encodeURIComponent(matchId)}`).catch(() => {})
      : null;

    const facts = elements.catalogFacts;
    facts.replaceChildren();
    if (confident) {
      const pageInsights = normalizeInsights(job);
      const salary = catalogSalary(matchJob);
      if (salary && !pageInsights.salary) facts.append(catalogFactChip(salary, 'is-new'));
      const mode = cleanText(matchJob.workMode, 24);
      if (mode && !pageInsights.workplaceType) facts.append(catalogFactChip(mode, 'is-new'));
      const seniority = cleanText(matchJob.seniority, 24);
      if (seniority && !pageInsights.seniority) facts.append(catalogFactChip(seniority, 'is-new'));
      const source = cleanText(matchJob.source, 24);
      if (source) facts.append(catalogFactChip(`via ${source}`));
      const applyUrl = summary.closed ? '' : sanitizeJobUrl(matchJob.applyUrl || '');
      const here = sanitizeJobUrl(job?.canonicalUrl || job?.url || '');
      if (applyUrl && applyUrl !== here) {
        const link = document.createElement('a');
        link.className = 'catalog-fact is-link';
        link.href = applyUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Employer apply page ↗';
        facts.append(link);
      }
    }
    const fit = state.jobFit;
    if (fit && typeof fit === 'object') {
      if (fit.recommendedResumeTitle) {
        facts.append(catalogFactChip(`Best résumé: ${cleanText(fit.recommendedResumeTitle, 40)}`));
      }
      if (Number(fit.warmContactsCount) > 0) {
        facts.append(
          catalogFactChip(
            fit.warmContactsCount === 1
              ? '1 warm referral'
              : `${fit.warmContactsCount} warm referrals`,
            'is-new',
          ),
        );
      }
      if (fit.reapplyConflict) {
        const days = Number(fit.reapplyConflict.daysRemaining || 0);
        facts.append(
          catalogFactChip(
            days > 0 ? `Re-apply cooldown: ${days}d left` : 'Recently applied to employer',
          ),
        );
      }
    }
    facts.hidden = facts.childElementCount === 0;

    const list = elements.catalogCandidates;
    list.replaceChildren();
    const candidates =
      summary.state === 'possible'
        ? (Array.isArray(result?.candidates) && result.candidates.length
            ? result.candidates
            : matchJob
              ? [matchJob]
              : []
          ).slice(0, 3)
        : [];
    const linkButtons = [];
    for (const candidate of candidates) {
      const id = cleanText(candidate?.id, 64);
      if (!id) continue;
      const item = document.createElement('li');
      const copy = document.createElement('span');
      copy.className = 'catalog-cand';
      const name = document.createElement('strong');
      name.textContent = cleanText(candidate.title, 120) || 'Untitled role';
      const meta = document.createElement('span');
      meta.textContent = [cleanText(candidate.location, 60), kit.agoLabel(candidate.postedAt)]
        .filter(Boolean)
        .join(' · ');
      copy.append(name, meta);
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'btn btn-xs';
      const linked = () => state.job?.catalogJobId === id;
      use.textContent = linked() ? 'Linked' : 'Link';
      use.setAttribute('aria-pressed', String(linked()));
      use.addEventListener('click', () => {
        linkCatalogJob(id, cleanText(candidate.title, 80) || 'that job');
        for (const button of linkButtons) {
          button.textContent = 'Link';
          button.setAttribute('aria-pressed', 'false');
        }
        use.textContent = 'Linked';
        use.setAttribute('aria-pressed', 'true');
      });
      linkButtons.push(use);
      item.append(copy, use);
      list.append(item);
    }
    list.hidden = list.childElementCount === 0;

    const roles = elements.catalogRoles;
    roles.replaceChildren();
    const companyRoles = Array.isArray(result?.companyRoles) ? result.companyRoles.slice(0, 4) : [];
    for (const role of companyRoles) {
      const id = cleanText(role?.id, 64);
      const title = cleanText(role?.title, 80);
      if (!id || !title) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'catalog-role';
      chip.textContent = title;
      chip.title = [title, cleanText(role.location, 60), kit.agoLabel(role.postedAt)]
        .filter(Boolean)
        .join(' · ');
      chip.addEventListener('click', () =>
        openApp(`/search?job=${encodeURIComponent(id)}`).catch(() => {}),
      );
      roles.append(chip);
    }
    const companyName = cleanText(result?.company?.name, 60) || cleanText(job?.company, 60);
    elements.catalogMoreSummary.textContent =
      summary.companyLine && summary.state !== 'new'
        ? summary.companyLine
        : `More open roles at ${companyName || 'this company'}`;
    elements.catalogMore.hidden = roles.childElementCount === 0;

    const fields = kit.capturedFields(job);
    const capture = elements.catalogCapture;
    capture.hidden = summary.state === 'offline' || fields.length < 3;
    if (!capture.hidden) {
      capture.textContent = `${fields.length} fields ready to save: ${fields.slice(0, 7).join(', ')}${
        fields.length > 7 ? '…' : ''
      }`;
      capture.title = fields.join(', ');
    }
  }

  function renderCatalogAndFit(result, job, { force = false } = {}) {
    const key = JSON.stringify([
      catalogIdentity(job),
      cleanText(job?.description || job?.jd, 12000),
      job?.ats,
      job?.externalId,
    ]);
    if (
      !result ||
      result.disconnected ||
      result.unavailable ||
      result.offline ||
      (!force && jobFitKey === key)
    ) {
      renderCatalog(result, job);
      return;
    }
    const requestId = ++jobFitRequestId;
    jobFitKey = key;
    // Instant local match from the synced Main Résumé snapshot before the server refines it.
    const localMainMatch = kit.matchJobToMainResume?.(job, state.bootstrap?.mainResume) || null;
    state.jobFit = localMainMatch;
    state.jobFitStatus = 'loading';
    renderCatalog(result, job);
    renderMatch();
    void send('jobFit', { job, force })
      .then((fit) => {
        if (requestId !== jobFitRequestId) return;
        if (!fit || fit.offline || fit.unavailable) {
          jobFitKey = '';
          state.jobFitStatus = 'offline';
          renderMatch();
          return;
        }
        state.jobFit = fit;
        state.jobFitStatus = 'ready';
        renderCatalog(result, job);
        renderMatch();
      })
      .catch(() => {
        if (requestId !== jobFitRequestId) return;
        jobFitKey = '';
        state.jobFitStatus = 'offline';
        renderMatch();
      });
  }

  async function loadCatalogMatch(job, { force = false } = {}) {
    if (!elements.catalogMatch) return;
    if (!plausibleJob(job)) {
      hideCatalog();
      return;
    }
    const key = catalogIdentity(job);
    // A link made for another title/company/location (before a correction or a
    // role switch) must not ride along with this save.
    if (state.job?.catalogJobId && state.job.catalogFor !== key) {
      state.job = { ...state.job, catalogJobId: '', catalogFor: '' };
    }
    // Re-renders after a save or stage change keep the answer they already have.
    if (!force && state.catalog && state.catalogKey === key && state.settings.connected) {
      renderCatalogAndFit(state.catalog, job);
      return;
    }
    const requestId = ++catalogRequestId;
    jobFitRequestId += 1;
    jobFitKey = '';
    state.jobFit = null;
    state.jobFitStatus = state.settings.connected ? 'loading' : '';
    renderMatch();
    if (!state.settings.connected) {
      state.catalogKey = '';
      renderCatalog({ disconnected: true }, job);
      return;
    }
    elements.catalogMatch.hidden = false;
    elements.catalogMatch.dataset.state = 'checking';
    elements.catalogTitle.textContent = 'Checking our jobs database…';
    renderPostingHealth(job, { checking: true });
    elements.catalogHint.textContent = cleanText(job.company, 80)
      ? `Looking for ${cleanText(job.company, 80)} · ${cleanText(job.title, 80)}`
      : '';
    for (const fieldKey of [
      'catalogOpen',
      'catalogFacts',
      'catalogCandidates',
      'catalogMore',
      'catalogCapture',
    ])
      elements[fieldKey].hidden = true;
    let result;
    try {
      result = await send('catalogMatch', { job, force });
    } catch {
      result = { offline: true };
    }
    if (requestId !== catalogRequestId) return;
    state.catalogKey = result && !result.offline ? key : '';
    if (!result || result.disconnected || result.unavailable || result.offline) {
      state.jobFitStatus = 'offline';
      renderMatch();
    }
    renderCatalogAndFit(result, job, { force });
  }

  function activeResumeDisplayName() {
    if (state.atsScored && state.matchResumeLabel) return cleanText(state.matchResumeLabel, 32);
    if (state.jobFit?.recommendedResumeTitle) return cleanText(state.jobFit.recommendedResumeTitle, 32);
    const activeId = state.activeResumeId || state.bootstrap?.activeResumeId || '';
    const match = (Array.isArray(state.resumes) ? state.resumes : []).find((r) => r?.id === activeId);
    return match ? cleanText(match.name || match.title || match.originalFilename || '', 32) : '';
  }

  function renderHandoffNote() {
    const note = elements.handoffMatchNote;
    if (!note) return;
    const handoff = state.job && state.handoff && typeof state.handoff === 'object' ? state.handoff : null;
    if (!handoff || (handoff.state !== 'matched' && handoff.state !== 'mismatch')) {
      note.hidden = true;
      note.textContent = '';
      if (note.dataset) note.dataset.state = '';
      return;
    }
    const label = [cleanText(handoff.title, 48), cleanText(handoff.company, 32)].filter(Boolean).join(' · ');
    note.hidden = false;
    if (note.dataset) note.dataset.state = handoff.state;
    note.textContent =
      handoff.state === 'matched'
        ? label ? `Matched opened role (${label})` : 'Matched opened role'
        : label ? `Different posting than opened role (${label})` : 'Different posting than opened role';
  }

  return {
    plausibleJob,
    catalogIdentity,
    activeResumeDisplayName,
    renderHandoffNote,
    renderPostingHealth,
    checkDuplicate,
    renderPostStrip,
    hideCatalog,
    renderCatalog,
    renderCatalogAndFit,
    loadCatalogMatch,
  };
};
