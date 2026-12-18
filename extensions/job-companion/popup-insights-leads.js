// LinkedIn person lead clipper, Lead Organizer fields, and Fast-Track outreach
// playbook controller for the Job Companion Role tab.
globalThis.LinearJobPopupInsightsLeads = function createPopupInsightsLeads(ctx) {
  const {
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
  } = ctx;

  let fastTrackRequestId = 0;
  let fastTrackLoadedFor = '';
  let activeFastTrackScriptId = '';
  let leadOrgJobKey = '';
  let leadOrgHydrated = {};
  const SPEED_VERDICT_LABELS = {
    fast_lane: 'Fast lane',
    active: 'Active hiring',
    crowded: 'Crowded',
  };

  function renderPersonLead(person) {
    state.personLead = person && person.fullName ? person : null;
    if (!elements.personLeadCard) return;
    if (!state.personLead) {
      elements.personLeadCard.hidden = true;
      renderRoleEmptyState();
      return;
    }
    elements.personLeadCard.hidden = false;
    if (elements.personLeadTitle)
      elements.personLeadTitle.textContent = cleanText(person.fullName, 100);
    if (elements.personLeadMeta) {
      elements.personLeadMeta.textContent = [
        cleanText(person.role, 80),
        cleanText(person.companyName, 60),
      ]
        .filter(Boolean)
        .join(' · ');
    }
    if (elements.personLeadName) elements.personLeadName.value = cleanText(person.fullName, 120);
    if (elements.personLeadCompany)
      elements.personLeadCompany.value = cleanText(person.companyName, 120);
    if (elements.personLeadRole) elements.personLeadRole.value = cleanText(person.role, 160);
    if (elements.personLeadRelationship) {
      elements.personLeadRelationship.value = person.relationship || 'recruiter';
    }
    if (elements.personLeadNotes) elements.personLeadNotes.value = '';
    renderRoleEmptyState();
  }

  function localDateInputValue(raw) {
    const at = raw ? new Date(raw) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  }

  function readLeadOrganizerFields() {
    const fields = {};
    const p = kit.normalizeLeadPriority(elements.leadPrioritySelect?.value);
    if (p) fields.priority = p;
    const ls = elements.leadSourceSelect?.value?.trim();
    if (ls) fields.leadSource = ls;
    const emp = elements.leadEmpTypeSelect?.value?.trim();
    if (emp) fields.employmentType = emp;
    const ct = elements.leadContractTypeSelect?.value?.trim();
    if (ct) fields.contractType = ct;
    const fu = elements.leadFollowUpDate?.value?.trim();
    // A picked day means 9am local time on that day.
    const fuAt = fu ? new Date(`${fu}T09:00:00`) : null;
    if (fuAt && !Number.isNaN(fuAt.getTime())) fields.nextFollowUpAt = fuAt.toISOString();
    const nextAction = elements.leadNextActionInput?.value?.trim();
    if (nextAction) fields.nextAction = nextAction;
    return fields;
  }

  function collectLeadOrganizerFields() {
    if (!state.job || !elements.leadOrganizerCard) return {};
    return readLeadOrganizerFields();
  }

  /** Only what the user changed since the card was filled in, so a stage change never writes UI defaults. */
  function changedLeadOrganizerFields() {
    return Object.fromEntries(
      Object.entries(collectLeadOrganizerFields()).filter(
        ([field, value]) => leadOrgHydrated[field] !== value,
      ),
    );
  }

  function renderLeadOrganizer(job, app = state.application) {
    if (!elements.leadOrganizerCard) return;
    if (!job) {
      elements.leadOrganizerCard.hidden = true;
      leadOrgJobKey = '';
      return;
    }
    elements.leadOrganizerCard.hidden = false;
    const key = currentJobKey();
    const shouldHydrate = key !== leadOrgJobKey || Boolean(app?.id);
    if (shouldHydrate) {
      leadOrgJobKey = key;
      const emp =
        app?.employmentType ||
        job?.insights?.normalizedEmploymentType ||
        kit.normalizeEmploymentType(
          job?.employmentType,
          `${job?.title || ''} ${job?.description || ''}`,
        );
      const ct =
        app?.contractType ||
        job?.contractType ||
        job?.insights?.contractType ||
        kit.deriveContractType(`${job?.title || ''} ${job?.description || ''}`);
      if (elements.leadPrioritySelect) {
        elements.leadPrioritySelect.value = kit.normalizeLeadPriority(app?.priority) || 'medium';
      }
      if (elements.leadSourceSelect) {
        elements.leadSourceSelect.value =
          kit.normalizeLeadSource(app?.leadSource) || (job?.post ? 'hiring_post' : 'extension');
      }
      if (elements.leadEmpTypeSelect) elements.leadEmpTypeSelect.value = emp || '';
      if (elements.leadContractTypeSelect) elements.leadContractTypeSelect.value = ct || '';
      if (elements.leadFollowUpDate) {
        elements.leadFollowUpDate.value = localDateInputValue(app?.nextFollowUpAt);
      }
      if (elements.leadNextActionInput)
        elements.leadNextActionInput.value = cleanText(app?.nextAction || '', 240);
      leadOrgHydrated = readLeadOrganizerFields();
    }
    if (elements.leadOrgSummary) {
      const p = kit.PRIORITY_TAGS?.[elements.leadPrioritySelect?.value] || 'P2';
      const emp = kit.EMPLOYMENT_LABELS?.[elements.leadEmpTypeSelect?.value] || '';
      const ct = kit.CONTRACT_LABELS?.[elements.leadContractTypeSelect?.value] || '';
      elements.leadOrgSummary.textContent = [p, emp, ct].filter(Boolean).join(' · ');
    }
  }

  function renderFastTrackPlaybook(playbook) {
    state.fastTrackPlaybook = playbook || null;
    if (!elements.fastTrackCard || !playbook) return;
    const score = Number(playbook.speedScore);
    if (elements.fastTrackSpeedBadge) {
      elements.fastTrackSpeedBadge.textContent = Number.isFinite(score)
        ? `${Math.round(score)} · ${cleanText(playbook.speedLabel || SPEED_VERDICT_LABELS[playbook.speedVerdict] || 'Fast-track', 28)}`
        : 'Playbook';
      elements.fastTrackSpeedBadge.className = `pill ${score >= 75 ? 'good' : score >= 55 ? 'warn' : ''}`;
    }
    if (elements.fastTrackSummary) {
      // The server sends signals/peopleLinks; the offline fallback speedReasons/peopleSearchLinks.
      const reasons = playbook.speedReasons || playbook.signals;
      const firstReason = Array.isArray(reasons) ? reasons[0] : '';
      elements.fastTrackSummary.textContent =
        cleanText(firstReason, 200) ||
        'Reach the decision-maker directly right after applying to double reply rates.';
    }
    const linkList = playbook.peopleSearchLinks || playbook.peopleLinks;
    const links = Array.isArray(linkList) ? linkList : [];
    if (elements.fastTrackLinksGroup && elements.fastTrackLinks) {
      elements.fastTrackLinksGroup.hidden = links.length === 0;
      elements.fastTrackLinks.replaceChildren();
      for (const link of links.slice(0, 5)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-xs';
        btn.textContent = cleanText(link.label, 36);
        btn.title = cleanText(link.description || link.label, 120);
        btn.addEventListener('click', () => {
          const safe = sanitizeJobUrl(link.url);
          if (safe) extensionApi.tabs.create({ url: safe });
        });
        elements.fastTrackLinks.append(btn);
      }
    }
    const warm = Array.isArray(playbook.warmContacts) ? playbook.warmContacts : [];
    if (elements.fastTrackWarmGroup && elements.fastTrackWarmList) {
      elements.fastTrackWarmGroup.hidden = warm.length === 0;
      elements.fastTrackWarmList.replaceChildren();
      for (const c of warm.slice(0, 4)) {
        const li = document.createElement('li');
        li.className = 'list-row';
        const label = document.createElement('span');
        label.textContent = [c.fullName, c.role || c.relationship].filter(Boolean).join(' · ');
        li.append(label);
        if (c.linkedinUrl) {
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'btn btn-xs';
          openBtn.textContent = 'LinkedIn';
          openBtn.addEventListener('click', () => {
            const safe = sanitizeJobUrl(c.linkedinUrl);
            if (safe) extensionApi.tabs.create({ url: safe });
          });
          li.append(openBtn);
        }
        elements.fastTrackWarmList.append(li);
      }
    }
    const scripts = Array.isArray(playbook.scripts) ? playbook.scripts : [];
    if (
      elements.fastTrackScriptsGroup &&
      elements.fastTrackScriptTabs &&
      elements.fastTrackScriptBody
    ) {
      elements.fastTrackScriptsGroup.hidden = scripts.length === 0;
      if (scripts.length) {
        const current = scripts.find((s) => s.id === activeFastTrackScriptId) || scripts[0];
        activeFastTrackScriptId = current.id;
        elements.fastTrackScriptTabs.replaceChildren();
        for (const script of scripts) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `seg-btn${script.id === activeFastTrackScriptId ? ' active' : ''}`;
          btn.setAttribute('aria-pressed', String(script.id === activeFastTrackScriptId));
          btn.textContent = cleanText(script.label, 24);
          btn.addEventListener('click', () => {
            activeFastTrackScriptId = script.id;
            renderFastTrackPlaybook(playbook);
          });
          elements.fastTrackScriptTabs.append(btn);
        }
        elements.fastTrackScriptBody.value = current.body || '';
      }
    }
    if (elements.fastTrackPolishBtn) {
      elements.fastTrackPolishBtn.hidden = !state.settings?.connected;
    }
  }

  async function loadFastTrackPlaybook(
    job = state.job,
    { force = false, polishWithAi = false, scriptId = '' } = {},
  ) {
    if (!job || !elements.fastTrackCard) return;
    const key = currentJobKey();
    if (!force && !polishWithAi && fastTrackLoadedFor === key && state.fastTrackPlaybook) {
      renderFastTrackPlaybook(state.fastTrackPlaybook);
      return;
    }
    const reqId = ++fastTrackRequestId;
    fastTrackLoadedFor = key;
    try {
      const lead = collectLeadOrganizerFields();
      const res = await send('getFastTrackPlaybook', {
        job,
        applicationId: state.application?.id || '',
        jobId: job.catalogJobId || '',
        employmentType: lead.employmentType || '',
        contractType: lead.contractType || '',
        status: state.currentStatus,
        polishWithAi,
        scriptId: scriptId || activeFastTrackScriptId,
      });
      if (reqId !== fastTrackRequestId || key !== currentJobKey()) return;
      if (res?.playbook) renderFastTrackPlaybook(res.playbook);
    } catch {
      if (reqId === fastTrackRequestId) fastTrackLoadedFor = '';
    }
  }

  function bindLeadAndPlaybookEvents() {
    elements.clipPersonLeadBtn?.addEventListener('click', () =>
      withBusy('Saving LinkedIn lead to Network CRM…', async () => {
        if (!state.settings?.connected) {
          throw new Error('Pair Job Companion with Linear Job first to save leads.');
        }
        const fullName = elements.personLeadName?.value?.trim();
        if (!fullName) throw new Error('Enter a name before saving.');
        const followUpDays = Number(elements.personLeadFollowUpDays?.value || 0);
        const res = await send('clipContact', {
          fullName,
          companyName: elements.personLeadCompany?.value?.trim() || '',
          role: elements.personLeadRole?.value?.trim() || '',
          linkedinUrl: state.personLead?.linkedinUrl || '',
          email: state.personLead?.email || '',
          relationship: elements.personLeadRelationship?.value || 'recruiter',
          source: state.personLead?.source || 'linkedin',
          followUpDays: followUpDays > 0 ? followUpDays : undefined,
          notes: elements.personLeadNotes?.value?.trim() || '',
          leadStatus: 'new',
        });
        return {
          message: res?.deduped
            ? `${fullName} was already in Network CRM — updated!`
            : `${fullName} saved to Network CRM!`,
          kind: 'ok',
        };
      }),
    );

    elements.openNetworkCrmBtn?.addEventListener('click', () =>
      openApp('/pipeline/network').catch(() => {}),
    );

    const setLeadQuickFollowUp = (days) => {
      const target = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
      if (elements.leadFollowUpDate) elements.leadFollowUpDate.value = target;
    };
    elements.leadQuick3dBtn?.addEventListener('click', () => setLeadQuickFollowUp(3));
    elements.leadQuick7dBtn?.addEventListener('click', () => setLeadQuickFollowUp(7));

    elements.saveLeadOrgBtn?.addEventListener('click', () =>
      withBusy('Syncing lead details…', async () => {
        if (!state.job) throw new Error('Open a job posting first.');
        const lead = collectLeadOrganizerFields();
        if (state.application?.id && state.settings?.connected) {
          const res = await send('patchApplication', { id: state.application.id, ...lead });
          if (res?.application) state.application = res.application;
          renderLeadOrganizer(state.job, state.application);
          if (lead.nextFollowUpAt) {
            await send('setFollowUpReminder', {
              job: state.job,
              targetDate: lead.nextFollowUpAt,
              applicationId: state.application.id,
              nextAction: lead.nextAction,
            }).catch(() => {});
          }
          return { message: 'Lead details synced to Linear Job.', kind: 'ok' };
        }
        const statusToSave = isTrackedStatus(state.currentStatus) ? state.currentStatus : 'saved';
        const res = await send('save', {
          job: state.job,
          status: statusToSave,
          ...lead,
        });
        renderPopup({ ...res, job: state.job, settings: state.settings });
        return { message: 'Job saved with lead organizer details.', kind: 'ok' };
      }),
    );

    elements.fastTrackCard?.addEventListener('toggle', () => {
      if (elements.fastTrackCard.open && state.job) {
        loadFastTrackPlaybook(state.job).catch(() => {});
      }
    });

    elements.refreshFastTrackBtn?.addEventListener('click', () => {
      if (state.job) loadFastTrackPlaybook(state.job, { force: true }).catch(() => {});
    });

    elements.fastTrackCopyBtn?.addEventListener('click', async () => {
      const text = elements.fastTrackScriptBody?.value?.trim();
      if (!text) return;
      await writeClipboard(text);
      setStatus('Outreach script copied.', 'ok');
    });

    elements.fastTrackCopyLinkedInBtn?.addEventListener('click', async () => {
      const text = elements.fastTrackScriptBody?.value?.trim();
      if (text) await writeClipboard(text);
      const links =
        state.fastTrackPlaybook?.peopleLinks || state.fastTrackPlaybook?.peopleSearchLinks || [];
      const target =
        links[0]?.url || kit.buildPeopleSearchLinks(state.job?.company, state.job?.title)[0]?.url;
      if (target) extensionApi.tabs.create({ url: target });
      setStatus('Copied script & opened LinkedIn search.', 'ok');
    });

    elements.fastTrackPolishBtn?.addEventListener('click', () =>
      withBusy('Polishing outreach with AI…', async () => {
        if (!state.job) throw new Error('Open a job posting first.');
        await loadFastTrackPlaybook(state.job, {
          force: true,
          polishWithAi: true,
          scriptId: activeFastTrackScriptId,
        });
        return { message: 'Outreach polished with AI.', kind: 'ok' };
      }),
    );
  }

  function renderSavedContacts(items) {
    if (!elements.savedContactsList) return;
    elements.savedContactsList.replaceChildren();
    for (const c of items.slice(0, 5)) {
      const li = document.createElement('li');
      li.className = 'list-row';
      li.textContent = [c.fullName || c.name, c.role, c.companyName || c.company, c.email]
        .filter(Boolean)
        .join(' · ');
      elements.savedContactsList.append(li);
    }
  }

  function renderLearnPrep(plan) {
    if (!elements.learnPrepCard || !plan) return;
    elements.learnRoleTrack.textContent = plan.roleTrack || 'Software Engineering';
    elements.learnSeniorityFocus.textContent = `${plan.seniorityLevel}: ${plan.seniorityFocus}`;

    const fillLinks = (listEl, entries) => {
      if (!listEl) return;
      listEl.replaceChildren();
      // Only Learn pages this user can open: flag-gated and admin-only surfaces drop out.
      const open = (entries || []).filter((entry) => learnUrlAvailable(entry?.url));
      listEl.hidden = open.length === 0;
      const eyebrow = listEl.previousElementSibling;
      if (eyebrow?.classList?.contains?.('eyebrow')) eyebrow.hidden = open.length === 0;
      for (const entry of open) {
        const li = document.createElement('li');
        li.className = 'list-row';
        const copy = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = entry.title;
        const sub = document.createElement('div');
        sub.className = 'subtext';
        sub.textContent = entry.why || entry.tag || '';
        copy.append(strong, sub);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm';
        btn.textContent = 'Practice';
        btn.addEventListener('click', () => extensionApi.tabs.create({ url: entry.url }));
        li.append(copy, btn);
        listEl.append(li);
      }
    };

    fillLinks(elements.learnPatternsList, plan.dsaPatterns);
    fillLinks(elements.learnTechList, plan.techModules);
    fillLinks(elements.learnRoomsList, plan.memoryRooms);
  }

  async function loadIntelAndPrep() {
    const job = state.job || {};
    const loadingKey = currentJobKey();
    setIntelLoadedFor(loadingKey);
    const [intelRes, prepRes] = await Promise.all([
      send('getIntel', { job }).catch(() => null),
      send('getLearnPrep', { job }).catch(() => null),
    ]);
    // The side panel moved to another tab's job while this was loading.
    if (currentJobKey() !== loadingKey) return;

    if (intelRes) {
      const bench = intelRes.salaryBenchmark;
      if (bench && (bench.median || bench.p25 || bench.p75)) {
        elements.marketBenchmarkStats.hidden = false;
        const cur = bench.currency || 'USD';
        elements.benchP25.textContent = formatMoney(bench.p25, cur) || '--';
        elements.benchMedian.textContent = formatMoney(bench.median, cur) || '--';
        elements.benchP75.textContent = formatMoney(bench.p75, cur) || '--';
        elements.marketBenchmarkHint.textContent = `Based on ${bench.sampleSize || 1}+ matching roles (${bench.source || 'Linear Job market index'}).`;
        if (elements.paySummary && !compactSalary(job)) {
          elements.paySummary.textContent = `Median ${formatMoney(bench.median, cur) || '--'}`;
        }
      } else {
        elements.marketBenchmarkStats.hidden = true;
        elements.marketBenchmarkHint.textContent = job.title
          ? 'No matching salary cohort samples yet for this exact title.'
          : 'Open a job page to compute P25 / Median / P75 market compensation.';
      }

      const dossier = intelRes.companyIntel || intelRes.company;
      elements.companyDossierFacts.replaceChildren();
      elements.companyPriorList.replaceChildren();
      if (dossier) {
        const openRoles =
          dossier.openRolesCount ??
          dossier.openRoles ??
          dossier.openCount ??
          dossier.openJobs ??
          dossier.activeJobCount ??
          0;
        elements.companyOpenRolesBadge.textContent = `${openRoles} open roles`;
        elements.companyDossierSummary.textContent =
          dossier.description ||
          dossier.summary ||
          `${dossier.name || job.company || 'Employer'} hiring footprint in Linear Job.`;
        if (dossier.name) appendFact('Employer', dossier.name, elements.companyDossierFacts);
        if (dossier.industry)
          appendFact('Industry', dossier.industry, elements.companyDossierFacts);
        if (typeof dossier.remoteShare === 'number') {
          const pct =
            dossier.remoteShare > 0 && dossier.remoteShare <= 1
              ? Math.round(dossier.remoteShare * 100)
              : Math.round(dossier.remoteShare);
          appendFact('Remote share', `${pct}%`, elements.companyDossierFacts);
        } else if (dossier.remotePolicy) {
          appendFact('Remote policy', dossier.remotePolicy, elements.companyDossierFacts);
        }
        if (Array.isArray(dossier.topRoles) && dossier.topRoles.length) {
          appendFact(
            'Top roles',
            dossier.topRoles.slice(0, 3).join(', '),
            elements.companyDossierFacts,
          );
        }
        if (dossier.domain) appendFact('Domain', dossier.domain, elements.companyDossierFacts);
      }
      const rawPriors = [
        ...(Array.isArray(intelRes.priorApplications) ? intelRes.priorApplications : []),
        ...(Array.isArray(intelRes.localMatches) ? intelRes.localMatches : []),
      ];
      const seenPriorKeys = new Set();
      const priors = [];
      for (const p of rawPriors) {
        const labelTitle = cleanText(p.title || p.jobTitle, 70);
        if (!labelTitle) continue;
        const dedupeKey = `${labelTitle.toLowerCase()}::${String(p.status || '').toLowerCase()}`;
        if (seenPriorKeys.has(dedupeKey)) continue;
        seenPriorKeys.add(dedupeKey);
        priors.push({ labelTitle, status: p.status });
      }
      for (const p of priors.slice(0, 4)) {
        const li = document.createElement('li');
        li.className = 'list-row';
        li.textContent = `${p.labelTitle} · ${statusLabel(p.status, false)}`;
        elements.companyPriorList.append(li);
      }
    }

    if (job.company && state.settings.connected) {
      send('listContacts', { company: job.company })
        .then((res) => {
          if (loadingKey === currentJobKey()) renderSavedContacts(res.items || []);
        })
        .catch(() => {});
    }

    if (prepRes?.plan) {
      state.learnPlan = prepRes.plan;
      renderLearnPrep(prepRes.plan);
    }
  }

  return {
    renderPersonLead,
    renderLeadOrganizer,
    collectLeadOrganizerFields,
    changedLeadOrganizerFields,
    renderFastTrackPlaybook,
    loadFastTrackPlaybook,
    renderSavedContacts,
    renderLearnPrep,
    loadIntelAndPrep,
    bindLeadAndPlaybookEvents,
  };
};
