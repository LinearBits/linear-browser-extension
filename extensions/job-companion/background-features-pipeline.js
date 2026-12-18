// Pipeline listing/patching, follow-up queue, fast-track playbook, daily plan,
// weekly goal, person lead clipping, network overview, handoff, inbox, and summary.
import { executeScriptWithDeps } from './page-deps.js';
import { canonicalizeJobUrl } from './extract.js';
import {
  boundedStringList,
  boundedText,
  isRecord,
  sanitizeLeadFields,
  shortHash,
  validLifecycleStatus,
} from './background-helpers.js';

export function createBackgroundPipelineFeatures(deps) {
  const {
    extensionApi,
    companionKit,
    REMINDERS_KEY,
    ACTIVITY_KEY,
    OUTBOX_KEY,
    BOOTSTRAP_CACHE_KEY,
    APP_THEME_KEY,
    WEEKLY_GOAL_KEY,
    ExtensionStateError,
    extractPersonLead,
    getSettings,
    apiRequest,
    getActiveTab,
    applicationSync = null,
    dailyPlan,
    exportApplicationData,
    setFollowUpReminder,
    clearFollowUpReminder,
    readBootstrapCache,
  } = deps;

  const PENDING_HANDOFF_KEY = 'linearJobPendingHandoffV1';
  const PENDING_HANDOFF_TTL_MS = 2 * 60_000;
  const NETWORK_PAGE_LIMIT = 200;
  const NETWORK_MAX_CONTACTS = 1000;

  async function listPipelineItems(payload = {}) {
    const statusFilter = boundedText(payload.status, 32).toLowerCase();
    const typeFilter = boundedText(payload.employmentType, 32).toLowerCase();
    const query = boundedText(payload.q, 160);
    const settings = await getSettings();
    if (settings.connectionToken) {
      try {
        const params = new URLSearchParams();
        if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter);
        if (query) params.set('q', query);
        params.set('limit', String(Math.min(50, Math.max(5, Number(payload.limit || 25)))));
        const res = await apiRequest(
          `/applications?${params.toString()}`,
          { method: 'GET' },
          settings,
        );
        let items = Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.applications)
            ? res.applications
            : [];
        if (typeFilter && typeFilter !== 'all') {
          items = items.filter((item) => {
            const emp = String(item?.employmentType || '').toLowerCase();
            if (typeFilter === 'contract') {
              return emp === 'contract' || emp === 'temporary' || Boolean(item?.contractType);
            }
            return emp === typeFilter;
          });
        }
        return {
          connected: true,
          items,
          total:
            typeFilter && typeFilter !== 'all' ? items.length : Number(res?.total || items.length),
          counts: isRecord(res?.counts) ? res.counts : {},
          interviewEvents: Array.isArray(res?.interviewEvents) ? res.interviewEvents : [],
        };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to cached pipeline items offline.
      }
    }
    const exported = await exportApplicationData();
    const filtered = exported.applications.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (query) {
        const hay = `${item.title} ${item.company} ${item.location}`.toLowerCase();
        if (!hay.includes(query.toLowerCase())) return false;
      }
      return true;
    });
    return {
      connected: Boolean(settings.connectionToken),
      offline: true,
      items: filtered,
      total: filtered.length,
      counts: {},
    };
  }

  async function patchPipelineApplication(payload = {}) {
    const id = boundedText(payload.id, 100);
    if (!id) throw new Error('Application ID is required.');
    const settings = await getSettings();
    const body = { ...sanitizeLeadFields(payload) };
    if (payload.status && validLifecycleStatus(payload.status)) {
      body.status = validLifecycleStatus(payload.status);
    }
    if (typeof payload.notes === 'string') {
      body.notes = boundedText(payload.notes, 5000);
    }
    const expectedUpdatedAt =
      typeof payload.expectedUpdatedAt === 'string' ? payload.expectedUpdatedAt.slice(0, 64) : '';
    const baseStatus = validLifecycleStatus(payload.baseStatus);
    const operation = await applicationSync.enqueuePatch(
      { applicationId: id, canonicalUrl: boundedText(payload.canonicalUrl, 2048) },
      body,
      settings,
      expectedUpdatedAt
        ? { expectedUpdatedAt, base: body.status && baseStatus ? { status: baseStatus } : {} }
        : {},
    );
    const outcome = await applicationSync.settleAfterEnqueue(operation);
    if (outcome.conflict) {
      throw new ExtensionStateError(
        'Linear Job has newer changes to this application. Review them in the Track tab.',
        'conflict',
        409,
      );
    }
    if (outcome.rejected) {
      throw new ExtensionStateError(
        outcome.error || 'Linear Job rejected this update.',
        'sync_terminal',
        400,
      );
    }
    const application = applicationSync.deliveredApplication(id);
    return {
      ...(outcome.synced && application ? { application } : {}),
      queued: outcome.queued,
      synced: outcome.synced,
      outboxCount: outcome.outboxCount,
    };
  }

  async function getFollowUpQueue() {
    const settings = await getSettings();
    const stored = await extensionApi.storage.local.get(REMINDERS_KEY);
    const reminders = isRecord(stored?.[REMINDERS_KEY]) ? stored[REMINDERS_KEY] : {};
    const localDue = companionKit.followUpsDue(reminders).map((item) => ({
      id: `local:${item.fingerprint || shortHash(item.canonicalUrl || '')}`,
      targetType: 'local_reminder',
      fingerprint: item.fingerprint || '',
      canonicalUrl: item.canonicalUrl || '',
      jobTitle: item.title || 'Application',
      company: item.company || '',
      dueAt: item.targetDate,
      category: 'explicit_date',
      reason: 'Browser follow-up reminder',
      priority: 2,
    }));

    if (!settings.connectionToken) {
      return { connected: false, items: localDue, count: localDue.length };
    }
    try {
      const res = await apiRequest('/follow-ups', { method: 'GET' }, settings);
      if (!Array.isArray(res?.items)) throw new Error('Follow-ups unavailable.');
      const serverItems = res.items;
      const seenUrls = new Set(
        serverItems
          .map((it) => canonicalizeJobUrl(it?.applyUrl || it?.canonicalUrl || ''))
          .filter(Boolean),
      );
      const merged = [
        ...serverItems,
        ...localDue.filter(
          (loc) => !loc.canonicalUrl || !seenUrls.has(canonicalizeJobUrl(loc.canonicalUrl)),
        ),
      ];
      return {
        connected: true,
        items: merged,
        count: merged.length,
        serverCount: serverItems.length,
      };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      return {
        connected: true,
        offline: true,
        items: localDue,
        count: localDue.length,
        error: error?.message || '',
      };
    }
  }

  async function getFollowUpHistory(payload = {}) {
    const settings = await getSettings();
    const limit = Math.max(10, Math.min(250, Number(payload.limit) || 40));
    if (!settings.connectionToken) {
      const q = await getFollowUpQueue();
      return { connected: false, due: q.items || [], upcoming: [], history: [], counts: { due: (q.items || []).length, upcoming: 0, history: 0 } };
    }
    try {
      const res = await apiRequest(`/follow-ups/history?limit=${limit}`, { method: 'GET' }, settings);
      const due = Array.isArray(res?.due) ? res.due : [];
      const upcoming = Array.isArray(res?.upcoming) ? res.upcoming : [];
      const history = Array.isArray(res?.history) ? res.history : [];
      return { connected: true, due, upcoming, history, counts: isRecord(res?.counts) ? res.counts : { due: due.length, upcoming: upcoming.length, history: history.length } };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      const q = await getFollowUpQueue().catch(() => ({ items: [] }));
      return { connected: true, offline: true, due: q.items || [], upcoming: [], history: [], counts: { due: (q.items || []).length, upcoming: 0, history: 0 }, error: error?.message || '' };
    }
  }

  async function actFollowUp(payload = {}) {
    const action = boundedText(payload.followUpAction, 32).toLowerCase();
    if (!['done', 'snooze', 'log_outreach', 'send_email', 'polish_ai'].includes(action)) {
      throw new Error('Unsupported follow-up action.');
    }
    if (payload.targetType === 'local_reminder') {
      if (action === 'done') {
        await clearFollowUpReminder({
          fingerprint: payload.fingerprint,
          canonicalUrl: payload.canonicalUrl,
        });
        return { ok: true, local: true };
      }
      if (action === 'snooze') {
        const days = Math.max(1, Math.min(30, Number(payload.snoozeDays) || 3));
        const nextDate = new Date(Date.now() + days * 86_400_000).toISOString();
        await setFollowUpReminder(
          {
            fingerprint: payload.fingerprint,
            canonicalUrl: payload.canonicalUrl,
            title: payload.jobTitle || 'Application',
            company: payload.company || '',
          },
          nextDate,
        );
        return { ok: true, local: true, nextDate };
      }
    }
    const body = {
      action,
      ...(payload.targetType ? { targetType: boundedText(payload.targetType, 32) } : {}),
      ...(payload.applicationId ? { applicationId: boundedText(payload.applicationId, 80) } : {}),
      ...(payload.contactId ? { contactId: boundedText(payload.contactId, 80) } : {}),
      ...(payload.snoozeDays
        ? { snoozeDays: Math.max(1, Math.min(30, Number(payload.snoozeDays) || 3)) }
        : {}),
      ...(payload.followUpDays
        ? { followUpDays: Math.max(1, Math.min(90, Number(payload.followUpDays) || 7)) }
        : {}),
      ...(payload.channel ? { channel: boundedText(payload.channel, 32) } : {}),
      ...(payload.recipientEmail
        ? { recipientEmail: boundedText(payload.recipientEmail, 180) }
        : {}),
      ...(payload.subject ? { subject: boundedText(payload.subject, 200) } : {}),
      ...(payload.body ? { body: boundedText(payload.body, 3000) } : {}),
      ...(payload.note ? { note: boundedText(payload.note, 500) } : {}),
      ...(payload.jobTitle ? { jobTitle: boundedText(payload.jobTitle, 180) } : {}),
      ...(payload.company ? { company: boundedText(payload.company, 140) } : {}),
    };
    const res = await apiRequest('/follow-ups/act', { method: 'POST', body });
    if (!res?.ok) throw new Error(res?.error || 'Follow-up could not be updated.');
    if (action === 'done' && (payload.fingerprint || payload.canonicalUrl)) {
      await clearFollowUpReminder(
        { fingerprint: payload.fingerprint, canonicalUrl: payload.canonicalUrl },
        { applicationId: '' },
      ).catch(() => {});
    }
    return { ...res, ok: true };
  }

  async function getFastTrackPlaybook(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.title || job.title, 200);
    const company = boundedText(payload.company || job.company, 160);
    const location = boundedText(payload.location || job.location, 120);
    const employmentType = boundedText(
      payload.employmentType ||
        job.insights?.normalizedEmploymentType ||
        companionKit.normalizeEmploymentType(
          job.employmentType,
          `${title} ${job.description || ''}`,
        ),
      40,
    );
    const contractType = boundedText(
      payload.contractType ||
        job.contractType ||
        job.insights?.contractType ||
        companionKit.deriveContractType(`${title} ${job.description || ''}`),
      40,
    );
    const skills = Array.isArray(payload.skills)
      ? payload.skills
      : Array.isArray(job.insights?.skills)
        ? job.insights.skills
        : [];
    const settings = await getSettings();
    if (settings.connectionToken && (title || company || payload.jobId || payload.applicationId)) {
      try {
        const res = await apiRequest(
          '/fast-track/playbook',
          {
            method: 'POST',
            body: {
              ...(payload.jobId ? { jobId: boundedText(payload.jobId, 80) } : {}),
              ...(payload.applicationId
                ? { applicationId: boundedText(payload.applicationId, 80) }
                : {}),
              title,
              company,
              location,
              employmentType,
              contractType,
              workMode: boundedText(
                payload.workMode || job.insights?.workplaceType,
                40,
              ).toLowerCase(),
              description: boundedText(payload.description || job.description, 8000),
              skills: boundedStringList(skills, 15, 60),
              applyUrl: boundedText(payload.applyUrl || job.applyUrl || job.canonicalUrl, 1000),
              status: boundedText(payload.status, 32),
              polishWithAi: payload.polishWithAi === true,
              ...(payload.scriptId ? { scriptId: boundedText(payload.scriptId, 40) } : {}),
            },
          },
          settings,
        );
        return { connected: true, source: 'server', playbook: res?.playbook || res };
      } catch (error) {
        if (error?.code === 'connection_changed') throw error;
        // Fall back to deterministic local playbook below.
      }
    }
    const cachedBoot = await readBootstrapCache().catch(() => null);
    const senderName = cachedBoot?.profileSummary?.fullName || '';
    const isFast =
      ['contract', 'part_time', 'temporary'].includes(employmentType) || Boolean(contractType);
    const peopleLinks = companionKit.buildPeopleSearchLinks(company, title, employmentType);
    const localPlaybook = {
      title,
      company,
      employmentType: employmentType || 'full_time',
      contractType,
      speedScore: isFast ? 78 : 62,
      speedLabel: isFast ? 'Fast-moving track' : 'Direct outreach boost',
      speedReasons: [
        isFast
          ? 'Contract & part-time hiring loops move faster when you message decision-makers directly.'
          : 'Pairing your application with a direct note to the hiring manager lifts reply rates.',
      ],
      peopleLinks,
      peopleSearchLinks: peopleLinks,
      warmContacts: [],
      scripts: companionKit.buildFastTrackScripts({
        title,
        company,
        employmentType,
        contractType,
        skills,
        senderName,
      }),
      checklist: [
        'Submit the application cleanly with your best-fit résumé.',
        'Open Hiring managers or Recruiters below and send a concise 3-line note.',
        'Set a 3-day follow-up reminder so the lead never goes cold.',
      ],
    };
    return {
      connected: Boolean(settings.connectionToken),
      source: 'local',
      playbook: localPlaybook,
    };
  }

  function getDailyPlan() {
    return dailyPlan.getDailyPlan();
  }

  async function syncWeeklyGoal(goal) {
    const next = companionKit.normalizeGoal(goal);
    await extensionApi.storage.local.set({ [WEEKLY_GOAL_KEY]: next });
    const settings = await getSettings();
    if (settings.connectionToken) {
      try {
        await apiRequest('/goal', { method: 'PUT', body: { weeklyGoal: next } }, settings);
        return { ok: true, weeklyGoal: next, synced: true };
      } catch {
        // Local storage already persisted.
      }
    }
    return { ok: true, weeklyGoal: next, synced: false };
  }

  async function extractPersonLeadFromActiveTab() {
    if (typeof extractPersonLead !== 'function') return { person: null };
    const tab = await getActiveTab().catch(() => null);
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || '')) return { person: null };
    try {
      const results = await executeScriptWithDeps(extensionApi.scripting, {
        target: { tabId: tab.id },
        func: extractPersonLead,
        args: [tab.url || ''],
      });
      const person = results?.[0]?.result || null;
      return { person, tabUrl: tab.url || '' };
    } catch {
      return { person: null, tabUrl: tab.url || '' };
    }
  }

  async function getNetworkOverview(options = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false, overview: null };
    const company = boundedText(options?.company, 160).trim();
    const page = (offset) => {
      const query = new URLSearchParams({
        limit: String(NETWORK_PAGE_LIMIT),
        offset: String(offset),
      });
      if (company) query.set('q', company);
      return apiRequest(`/network/overview?${query}`, { method: 'GET' }, settings);
    };
    const first = await page(0);
    const contacts = Array.isArray(first?.contacts) ? [...first.contacts] : [];
    const total = Math.max(0, Number(first?.total) || 0);
    while (!company && contacts.length < Math.min(total, NETWORK_MAX_CONTACTS)) {
      const next = await page(contacts.length);
      const more = Array.isArray(next?.contacts) ? next.contacts : [];
      if (!more.length) break;
      contacts.push(...more.slice(0, NETWORK_MAX_CONTACTS - contacts.length));
    }
    const count = (field) =>
      Number.isFinite(Number(first?.[field])) ? Number(first[field]) : undefined;
    return {
      connected: true,
      overview: {
        ...(isRecord(first) ? first : {}),
        contacts,
        total,
        limit: contacts.length,
        offset: 0,
        contactCount: count('contactCount') ?? total,
        warmReferralCount: count('warmReferralCount') ?? 0,
        needsOutreachCount: count('needsOutreachCount') ?? 0,
        truncated: first?.truncated === true || contacts.length < total,
      },
    };
  }

  function handoffStorage() {
    return extensionApi.storage?.session || extensionApi.storage?.local;
  }

  async function savePendingHandoff(raw = {}) {
    if (!isRecord(raw)) return;
    const storage = handoffStorage();
    if (!storage?.set) return;
    const sanitized = {
      jobId: boundedText(raw.jobId, 80),
      applicationId: boundedText(raw.applicationId, 80),
      title: boundedText(raw.title, 180),
      company: boundedText(raw.company, 140),
      employmentType: boundedText(raw.employmentType, 40),
      contractType: boundedText(raw.contractType, 40),
      resumeId: boundedText(raw.resumeId, 120),
      tab: ['job', 'apply', 'track', 'settings'].includes(raw.tab) ? raw.tab : '',
      openFastTrack: raw.openFastTrack === true,
      url: boundedText(raw.url, 1200),
      createdAt: Date.now(),
    };
    await storage.set({ [PENDING_HANDOFF_KEY]: sanitized });
  }

  async function consumePendingHandoff() {
    const storage = handoffStorage();
    if (!storage?.get) return { handoff: null };
    const stored = await storage.get(PENDING_HANDOFF_KEY);
    const entry = isRecord(stored?.[PENDING_HANDOFF_KEY]) ? stored[PENDING_HANDOFF_KEY] : null;
    if (entry && storage.remove) {
      await storage.remove(PENDING_HANDOFF_KEY).catch(() => {});
    }
    if (!entry || Date.now() - Number(entry.createdAt || 0) > PENDING_HANDOFF_TTL_MS) {
      return { handoff: null };
    }
    return { handoff: entry };
  }

  async function getInboxSummary() {
    const settings = await getSettings();
    if (!settings.connectionToken) {
      return { connected: false, address: '', unreadCount: 0, items: [] };
    }
    const res = await apiRequest('/inbox/summary', { method: 'GET' }, settings);
    // Only a sender the server verified gets a link; anything else (false, missing,
    // malformed) is unverified and shows its code alone.
    let items = (Array.isArray(res?.items) ? res.items : []).filter(isRecord).map((item) => ({
      ...item,
      senderVerified: item.senderVerified === true,
      ...(item.senderVerified === true ? {} : { verificationLink: '', link: '' }),
    }));
    if (!items.length && isRecord(res?.verification) && res.verification.found) {
      const v = res.verification;
      const senderVerified = v.senderVerified === true;
      items = [
        {
          subject: boundedText(v.subject || 'Employer verification code', 200),
          fromAddress: boundedText(v.from || '', 180),
          code: boundedText(v.code || '', 32),
          verificationLink: senderVerified ? boundedText(v.link || '', 500) : '',
          receivedAt: v.receivedAt || null,
          senderVerified,
        },
      ];
    }
    return {
      connected: true,
      address: boundedText(res?.address || res?.applyInboxAddress, 180),
      unreadCount: Math.max(0, Number(res?.unreadCount || 0)),
      items,
    };
  }

  async function rememberAppTheme(theme) {
    if (theme !== 'light' && theme !== 'dark') return;
    const stored = await extensionApi.storage.local.get(APP_THEME_KEY);
    if (stored?.[APP_THEME_KEY] !== theme) {
      await extensionApi.storage.local.set({ [APP_THEME_KEY]: theme });
    }
  }

  async function readCompanionSummary(now = new Date()) {
    const stored = await extensionApi.storage.local.get([
      ACTIVITY_KEY,
      WEEKLY_GOAL_KEY,
      REMINDERS_KEY,
      'linearJobSnippetsV1',
      OUTBOX_KEY,
      BOOTSTRAP_CACHE_KEY,
    ]);
    const summary = companionKit.companionSummary(
      {
        activity: stored?.[ACTIVITY_KEY],
        weeklyGoal: stored?.[WEEKLY_GOAL_KEY],
        reminders: stored?.[REMINDERS_KEY],
        snippets: stored?.linearJobSnippetsV1,
        outbox: stored?.[OUTBOX_KEY],
      },
      now,
    );
    const bootDue = stored?.[BOOTSTRAP_CACHE_KEY]?.followUpsDueCount;
    if (typeof bootDue === 'number' && Number.isFinite(bootDue)) {
      summary.followUpsDue = Math.max(summary.followUpsDue, Math.round(bootDue));
    }
    return dailyPlan.withServerCounts(summary);
  }

  return {
    listPipelineItems,
    patchPipelineApplication,
    getFollowUpQueue,
    getFollowUpHistory,
    actFollowUp,
    getFastTrackPlaybook,
    getDailyPlan,
    syncWeeklyGoal,
    extractPersonLeadFromActiveTab,
    getNetworkOverview,
    savePendingHandoff,
    consumePendingHandoff,
    getInboxSummary,
    rememberAppTheme,
    readCompanionSummary,
  };
}
