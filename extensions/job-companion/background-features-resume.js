// Bootstrap summary & session vault caching, résumé management, ATS fit scoring,
// and import-and-queue AI Apply orchestration for the Job Companion service worker.
import {
  boundedStringList,
  boundedText,
  bytesToBase64,
  isRecord,
  localAtsFallback,
  parseContentDispositionFilename,
  uniqueId,
  validLifecycleStatus,
} from './background-helpers.js';

export function createBackgroundResumeFeatures(deps) {
  const {
    extensionApi,
    companionKit,
    API_PREFIX,
    API_FETCH_TIMEOUT_MS,
    BOOTSTRAP_CACHE_KEY,
    WEEKLY_GOAL_KEY,
    ExtensionStateError,
    ApiError,
    getSettings,
    clientHeaders = {},
    onAuthFailure = async () => {},
    connectionIsCurrent,
    apiRequest,
    fetchBootstrap,
    cacheStatus,
    isValidatedJob,
    applicationPayload,
    withOutboxLock,
    getAiApplyRunner,
    invalidateJobFitCache,
    recordActivity,
    applicationSync = null,
    rememberSavedJob = async () => {},
  } = deps;

  // Saved answers from /bootstrap never touch disk: session storage (cleared
  // when the browser closes) or, without it, this worker's memory.
  const SAVED_ANSWERS_SESSION_KEY = 'linearJobSavedAnswersV1';
  let savedAnswersMemory = null;

  function sessionStorageArea() {
    return extensionApi.storage?.session?.get ? extensionApi.storage.session : null;
  }

  async function writeSavedAnswers(answers) {
    const session = sessionStorageArea();
    if (session) await session.set({ [SAVED_ANSWERS_SESSION_KEY]: answers });
    else savedAnswersMemory = answers;
  }

  async function readSavedAnswers() {
    const session = sessionStorageArea();
    if (!session) return savedAnswersMemory;
    const stored = await session.get(SAVED_ANSWERS_SESSION_KEY).catch(() => null);
    return Array.isArray(stored?.[SAVED_ANSWERS_SESSION_KEY])
      ? stored[SAVED_ANSWERS_SESSION_KEY]
      : null;
  }

  async function clearVaultSessionCache() {
    savedAnswersMemory = null;
    const session = sessionStorageArea();
    if (session?.remove) await session.remove(SAVED_ANSWERS_SESSION_KEY).catch(() => {});
  }

  async function readBootstrapCache() {
    if (!(await getSettings()).connectionToken) return null;
    const stored = await extensionApi.storage.local.get(BOOTSTRAP_CACHE_KEY);
    if (!isRecord(stored?.[BOOTSTRAP_CACHE_KEY])) return null;
    const { answers: _legacyDiskCopy, ...summary } = stored[BOOTSTRAP_CACHE_KEY];
    return { ...summary, answers: (await readSavedAnswers()) || [] };
  }

  // Answers are refetched when this session has none (a new browser session,
  // or a worker without session storage that restarted).
  async function savedAnswersForLookup() {
    const answers = await readSavedAnswers();
    if (answers) return answers;
    try {
      await getCompanionBootstrap({ refresh: true });
    } catch {
      return [];
    }
    return (await readSavedAnswers()) || [];
  }

  async function cacheBootstrapSummary(body) {
    if (!isRecord(body)) return null;
    const profile = isRecord(body.profile) ? body.profile : {};
    const rawSummary = isRecord(body.profileSummary) ? body.profileSummary : {};
    const prefs = isRecord(body.preferences) ? body.preferences : {};
    const mainResume = isRecord(body.mainResume)
      ? globalThis.LinearJobKit?.normalizeMainResume?.(body.mainResume) || null
      : null;
    const rawSkillsSource =
      Array.isArray(profile.skills) && profile.skills.length
        ? profile.skills
        : Array.isArray(rawSummary.skills) && rawSummary.skills.length
          ? rawSummary.skills
          : typeof profile.skills === 'string'
            ? profile.skills.split(/[,;\n]+/)
            : mainResume?.skills?.length
              ? mainResume.skills
              : [];
    const skills = boundedStringList(rawSkillsSource, 60, 60);
    const resolvedRequiresSponsorship =
      typeof profile.requiresSponsorship === 'boolean'
        ? profile.requiresSponsorship
        : typeof profile.needsSponsorship === 'boolean'
          ? profile.needsSponsorship
          : typeof rawSummary.requiresSponsorship === 'boolean'
            ? rawSummary.requiresSponsorship
            : typeof prefs.requiresSponsorship === 'boolean'
              ? prefs.requiresSponsorship
              : null;
    const inboxSummary = isRecord(body.inboxSummary) ? body.inboxSummary : {};
    const summary = {
      updatedAt: new Date().toISOString(),
      activeResumeId: boundedText(body.activeResumeId, 80),
      activeResumeVariantId: boundedText(body.activeResumeVariantId, 80),
      ...(mainResume ? { mainResume } : {}),
      applyInboxAddress: boundedText(
        body.applyInboxAddress || inboxSummary.address || profile.applyInboxAddress,
        180,
      ),
      unreadMailCount: Math.max(0, Number(body.unreadMailCount ?? inboxSummary.unreadCount ?? 0)),
      applicationCounts: isRecord(body.applicationCounts)
        ? body.applicationCounts
        : isRecord(body.pipelineCounts)
          ? body.pipelineCounts
          : {},
      preferences: prefs,
      weeklyGoal:
        Number.isFinite(Number(body.weeklyGoal)) &&
        Number(body.weeklyGoal) >= 1 &&
        Number(body.weeklyGoal) <= 200
          ? Math.round(Number(body.weeklyGoal))
          : Number.isFinite(Number(prefs.weeklyGoal)) &&
              Number(prefs.weeklyGoal) >= 1 &&
              Number(prefs.weeklyGoal) <= 200
            ? Math.round(Number(prefs.weeklyGoal))
            : null,
      followUpsDueCount:
        typeof body.followUpsDueCount === 'number' && Number.isFinite(body.followUpsDueCount)
          ? Math.max(0, Math.round(body.followUpsDueCount))
          : null,
      dailyPlanSummary: isRecord(body.dailyPlanSummary) ? body.dailyPlanSummary : null,
      searchRoles: Array.isArray(body.searchRoles)
        ? body.searchRoles.slice(0, 12).map((role) => ({
            id: boundedText(role?.id, 80),
            name: boundedText(role?.name, 80),
            isDefault: role?.isDefault === true,
            paused: role?.paused === true,
            titles: boundedStringList(role?.targeting?.titles, 10, 120),
            locations: boundedStringList(role?.targeting?.locations, 10, 120),
            remotePref: boundedText(role?.targeting?.remotePref, 20),
            jobTypes: boundedStringList(role?.targeting?.jobTypes, 8, 40),
          }))
        : [],
      profileSummary: {
        fullName: boundedText(profile.fullName || rawSummary.fullName, 140),
        email: boundedText(profile.email || rawSummary.email, 160),
        location: boundedText(profile.location || profile.city || rawSummary.location, 140),
        currentTitle: boundedText(
          profile.currentTitle || profile.headline || rawSummary.headline,
          160,
        ),
        workAuthorization: boundedText(profile.workAuthorization, 120),
        requiresSponsorship: resolvedRequiresSponsorship,
        skills,
      },
      ...(Array.isArray(body.scopes) ? { scopes: boundedStringList(body.scopes, 20, 60) } : {}),
      ...(isRecord(body.features) ? { features: companionKit.normalizeAccess(body.features) } : {}),
      ...(Array.isArray(body.capabilities)
        ? { serverCapabilities: boundedStringList(body.capabilities, 40, 60) }
        : {}),
      ...(isRecord(body.connection)
        ? {
            connection: {
              id: boundedText(body.connection.id, 80),
              name: boundedText(body.connection.name, 80),
              createdAt: boundedText(body.connection.createdAt, 40),
              expiresAt: boundedText(body.connection.expiresAt, 40),
              rotateAfter: boundedText(body.connection.rotateAfter, 40),
            },
          }
        : {}),
      ...(boundedText(body.accountEmail, 160)
        ? { accountEmail: boundedText(body.accountEmail, 160) }
        : {}),
      ...(/^[0-9a-f]{32}$/.test(String(body.accountFingerprint || ''))
        ? { accountFingerprint: String(body.accountFingerprint) }
        : {}),
      ...(boundedText(body.minExtensionVersion, 32)
        ? { minExtensionVersion: boundedText(body.minExtensionVersion, 32) }
        : {}),
    };
    const answers = Array.isArray(body.answers)
      ? body.answers.slice(0, 80).map((item) => ({
          id: boundedText(item?.id, 80),
          question: boundedText(item?.question, 2000),
          answer: boundedText(item?.answer, 2500),
          category: boundedText(item?.category, 60),
        }))
      : [];
    await extensionApi.storage.local.set({
      [BOOTSTRAP_CACHE_KEY]: summary,
      ...(summary.weeklyGoal ? { [WEEKLY_GOAL_KEY]: summary.weeklyGoal } : {}),
    });
    await writeSavedAnswers(answers);
    return { ...summary, answers };
  }

  async function getCompanionBootstrap({ refresh = false } = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false };
    if (!refresh) {
      const cached = await readBootstrapCache();
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while loading the profile. Refresh and try again.');
      }
      if (cached && Date.now() - Date.parse(cached.updatedAt || '') < 60_000) {
        return { connected: true, ...cached };
      }
    }
    try {
      const live = await fetchBootstrap(settings);
      const summary = await withOutboxLock(async () => {
        if (!(await connectionIsCurrent(settings))) {
          throw new Error(
            'The connection changed while loading the profile. Refresh and try again.',
          );
        }
        return cacheBootstrapSummary(live);
      });
      return { connected: true, ...(summary || {}) };
    } catch (error) {
      if (!(await connectionIsCurrent(settings))) throw error;
      const cached = await readBootstrapCache();
      if (cached) return { connected: true, offline: true, ...cached, error: error?.message || '' };
      throw error;
    }
  }

  async function listResumes() {
    const data = await apiRequest('/resumes');
    const items = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.resumes)
        ? data.resumes
        : [];
    const activeResumeId = boundedText(data?.activeResumeId, 80);
    const activeResumeVariantId = boundedText(data?.activeResumeVariantId, 80);
    return { items, activeResumeId, activeResumeVariantId };
  }

  async function recommendResumesForJob(job = {}) {
    if (!isRecord(job))
      return { recommendedResumeId: '', recommendedRoleName: '', recommendations: [] };
    const skills = Array.isArray(job?.insights?.skills)
      ? job.insights.skills
          .slice(0, 25)
          .map((s) => boundedText(s, 60))
          .filter(Boolean)
      : [];
    const data = await apiRequest('/resumes/recommend', {
      method: 'POST',
      body: {
        title: boundedText(job.title, 300),
        company: boundedText(job.company, 300),
        description: boundedText(job.description, 15000),
        ...(skills.length ? { skills } : {}),
      },
    });
    return {
      recommendedResumeId: boundedText(data?.recommendedResumeId, 80),
      recommendedRoleName: boundedText(data?.recommendedRoleName, 80),
      recommendations: Array.isArray(data?.recommendations) ? data.recommendations : [],
    };
  }

  async function importAndAiApply(job, options = {}) {
    if (!isValidatedJob(job)) {
      throw new ExtensionStateError(
        'This page does not appear to contain a specific job post.',
        'not_a_job',
        400,
      );
    }
    const settings = await getSettings();
    const clientEventId = uniqueId();
    const [known, cutNotes] = await Promise.all([
      applicationSync?.knownRecord(job),
      options.notes ? applicationSync?.buildsOnCutNotes(job, options.notes) : false,
    ]);
    const payload = applicationPayload(job, 'saved', 'popup-ai-apply', clientEventId, {
      ...options,
      ...(cutNotes ? { notes: '' } : {}),
      observedUpdatedAt: known?.server?.updatedAt || '',
    });
    const data = await apiRequest(
      '/ai-apply/import-and-queue',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': clientEventId },
        body:
          options.confirmNotSubmitted === true
            ? { ...payload, confirmNotSubmitted: true }
            : payload,
      },
      settings,
    );
    const savedStatus = validLifecycleStatus(data?.status || data?.application?.status) || 'saved';
    await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) return;
      await cacheStatus(
        {
          canonicalUrl: payload.canonicalUrl,
          fingerprint: payload.detection?.fingerprint,
          title: payload.title,
          company: payload.company,
          location: payload.location,
        },
        savedStatus,
        {
          queued: false,
          applicationId: boundedText(data?.application?.id, 80),
          ...(typeof data?.matchScore === 'number' ? { matchScore: data.matchScore } : {}),
          ...(data?.matchVerdict ? { matchVerdict: boundedText(data.matchVerdict, 60) } : {}),
        },
      ).catch(() => {});
      await recordActivity(
        {
          fingerprint: payload.detection?.fingerprint,
          canonicalUrl: payload.canonicalUrl,
          title: payload.title,
          company: payload.company,
        },
        'saved',
        Date.now(),
        { alreadyLocked: true },
      ).catch(() => {});
      await rememberSavedJob(payload).catch(() => {});
    }).catch(() => {});
    const runner = getAiApplyRunner();
    const runnerState = await runner.getState({ refresh: true }).catch(() => null);
    let runnerStarted = false;
    if (data?.queued && runnerState?.enabled) {
      runnerStarted = Boolean(await runner.runNow({ mayEnable: false }).catch(() => null));
    }
    return {
      ...data,
      status: {
        status: savedStatus,
        queued: false,
        applicationId: boundedText(data?.application?.id, 80),
        ...(typeof data?.matchScore === 'number' ? { matchScore: data.matchScore } : {}),
        ...(data?.matchVerdict ? { matchVerdict: boundedText(data.matchVerdict, 60) } : {}),
      },
      runnerEnabled: Boolean(runnerState?.enabled),
      runnerStarted,
    };
  }

  async function setActiveResume(resumeId, variantId = '') {
    const raw = boundedText(resumeId, 170);
    if (!raw) throw new Error('Select a résumé variant first.');
    const [parsedResumeId, parsedVariantId] = raw.includes('::')
      ? raw.split('::', 2)
      : [raw, variantId];
    const id = boundedText(parsedResumeId, 80);
    const vId = boundedText(parsedVariantId || variantId, 80);
    const settings = await getSettings();
    const data = await apiRequest(
      '/resumes/active',
      {
        method: 'PUT',
        body: { resumeId: id, ...(vId ? { variantId: vId } : {}) },
      },
      settings,
    );
    await withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error(
          'The connection changed while selecting the résumé. Refresh and try again.',
        );
      }
      invalidateJobFitCache();
      const mainResume = isRecord(data?.mainResume)
        ? globalThis.LinearJobKit?.normalizeMainResume?.(data.mainResume) || null
        : null;
      const cached = await readBootstrapCache();
      if (cached) {
        const { answers: _sessionOnly, ...summary } = cached;
        await extensionApi.storage.local.set({
          [BOOTSTRAP_CACHE_KEY]: {
            ...summary,
            activeResumeId: id,
            activeResumeVariantId: vId,
            ...(mainResume ? { mainResume } : {}),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    });
    const mainResume = isRecord(data?.mainResume)
      ? globalThis.LinearJobKit?.normalizeMainResume?.(data.mainResume) || null
      : null;
    return {
      activeResumeId: boundedText(data?.activeResumeId || id, 80),
      activeResumeVariantId: boundedText(data?.activeResumeVariantId || vId, 80),
      ...(mainResume ? { mainResume } : {}),
      resume: data?.resume || null,
    };
  }

  async function downloadResumeFile(resumeId, format = '') {
    const raw = boundedText(resumeId, 170);
    if (!raw) throw new Error('Select a résumé variant to download.');
    const [parsedResumeId, parsedVariantId] = raw.includes('::') ? raw.split('::', 2) : [raw, ''];
    const id = boundedText(parsedResumeId, 80);
    const variantId = boundedText(parsedVariantId, 80);
    const settings = await getSettings();
    if (!settings.connectionToken)
      throw new Error('Connect Linear Jobs first to download your résumé.');
    const params = new URLSearchParams();
    if (format) params.set('format', String(format));
    if (variantId) params.set('variantId', variantId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const response = await fetch(
      `${settings.apiBase}${API_PREFIX}/resumes/${encodeURIComponent(id)}/file${qs}`,
      {
        method: 'GET',
        credentials: 'omit',
        headers: { ...clientHeaders, Authorization: `Bearer ${settings.connectionToken}` },
        signal: AbortSignal.timeout(API_FETCH_TIMEOUT_MS),
      },
    ).catch((error) => {
      throw error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? new ApiError('Downloading your résumé took too long. Try again.', 408)
        : error;
    });
    if (!response.ok) {
      if (response.status === 401) {
        const body = await response.json().catch(() => null);
        await Promise.resolve(onAuthFailure(settings, boundedText(body?.code, 40))).catch(() => {});
      }
      throw new ApiError(
        response.status === 404
          ? 'That résumé is no longer in Linear Jobs. Refresh your résumés and pick another.'
          : `Could not download résumé (HTTP ${response.status}).`,
        response.status,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!(await connectionIsCurrent(settings))) {
      throw new Error(
        'The connection changed while downloading the résumé. Refresh and try again.',
      );
    }
    const mimeType = boundedText(response.headers.get('content-type'), 120) || 'application/pdf';
    const filename = parseContentDispositionFilename(
      response.headers.get('content-disposition'),
      mimeType.includes('word') ? 'Resume.docx' : 'Resume.pdf',
    );
    return {
      filename,
      mimeType,
      size: bytes.byteLength,
      base64: bytesToBase64(bytes),
    };
  }

  async function scoreAtsForJob(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const description = boundedText(payload.jobDescription || job.description, 20000);
    const title = boundedText(payload.jobTitle || job.title, 240);
    const company = boundedText(payload.company || job.company, 200);
    const settings = await getSettings();
    if (settings.connectionToken && description.length >= 20) {
      try {
        const rawResume = boundedText(payload.resumeId, 170);
        const [resumeIdPart, variantIdPart] = rawResume.includes('::')
          ? rawResume.split('::', 2)
          : [rawResume, boundedText(payload.variantId, 80)];
        const res = await apiRequest(
          '/ats-score',
          {
            method: 'POST',
            body: {
              jobTitle: title,
              company,
              jobDescription: description,
              ...(resumeIdPart ? { resumeId: resumeIdPart } : {}),
              ...(variantIdPart ? { variantId: variantIdPart } : {}),
            },
          },
          settings,
        );
        const m = isRecord(res?.match) ? res.match : isRecord(res) ? res : {};
        return {
          ...m,
          overallScore: Number(m.overallScore ?? m.score ?? 0),
          verdict: m.verdict || '',
          matchedKeywords: Array.isArray(m.matchedKeywords)
            ? m.matchedKeywords
            : Array.isArray(m.matchedSkills)
              ? m.matchedSkills
              : [],
          missingKeywords: Array.isArray(m.missingKeywords)
            ? m.missingKeywords
            : Array.isArray(m.missingSkills)
              ? m.missingSkills
              : [],
          suggestions: Array.isArray(m.suggestions)
            ? m.suggestions
            : Array.isArray(m.recommendations)
              ? m.recommendations
              : [],
          source: res?.source || 'server',
        };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to deterministic skill overlap.
      }
    }
    const cached = await readBootstrapCache();
    return localAtsFallback(job, cached);
  }

  return {
    readBootstrapCache,
    savedAnswersForLookup,
    cacheBootstrapSummary,
    clearVaultSessionCache,
    getCompanionBootstrap,
    listResumes,
    recommendResumesForJob,
    importAndAiApply,
    setActiveResume,
    downloadResumeFile,
    scoreAtsForJob,
  };
}
