// Pipeline helpers, follow-up queue, handoff, inbox summary, theme sync, and companion summary.
import { canonicalizeJobUrl } from './extract.js';
import {
  boundedText,
  isRecord,
  sanitizeLeadFields,
  shortHash,
  validLifecycleStatus,
} from './background-helpers.js';
import { NOTES_MAX } from './background-sync-model.js';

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
    getSettings,
    apiRequest,
    applicationSync = null,
    dailyPlan,
    exportApplicationData,
    setFollowUpReminder,
    clearFollowUpReminder,
    alignReminder,
    trackedAppIdIn,
    readStatusCache,
    connectionIsCurrent,
    withOutboxLock,
    notifyWorkspaceTabs = async () => {},
  } = deps;

  const PENDING_HANDOFF_KEY = 'linearJobPendingHandoffV1';
  const PENDING_HANDOFF_TTL_MS = 2 * 60_000;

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
      body.notes = boundedText(payload.notes, NOTES_MAX);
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
        'Linear Jobs has newer changes to this application. Review them in the Track tab.',
        'conflict',
        409,
      );
    }
    if (outcome.rejected) {
      throw new ExtensionStateError(
        outcome.error || 'Linear Jobs rejected this update.',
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

  // The server's queue decides for tracked applications. A reminder stays listed when it
  // is this browser's own, or when its new date has not reached the server yet.
  async function missingFromServer(items, serverItems) {
    const listedIds = new Set(serverItems.map((it) => it?.applicationId).filter(Boolean));
    const listedUrls = new Set(
      serverItems
        .map((it) => canonicalizeJobUrl(it?.applyUrl || it?.canonicalUrl || ''))
        .filter(Boolean),
    );
    const cache = await readStatusCache();
    const kept = [];
    for (const item of items) {
      const url = canonicalizeJobUrl(item.canonicalUrl);
      const listed = listedIds.has(trackedAppIdIn(cache, item)) || listedUrls.has(url);
      const owned =
        item.applicationId && !(await applicationSync?.isUnsynced(item, 'nextFollowUpAt'));
      if (!listed && !owned) kept.push(item);
    }
    return kept;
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
      ...(item.applicationId ? { applicationId: item.applicationId } : {}),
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
      const merged = [...serverItems, ...(await missingFromServer(localDue, serverItems))];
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

  async function actFollowUp(payload = {}) {
    const action = boundedText(payload.followUpAction, 32).toLowerCase();
    if (!['done', 'snooze', 'log_outreach', 'send_email', 'polish_ai'].includes(action)) {
      throw new Error('Unsupported follow-up action.');
    }
    if (payload.targetType === 'local_reminder') {
      if (action === 'done') {
        await clearFollowUpReminder(
          { fingerprint: payload.fingerprint, canonicalUrl: payload.canonicalUrl },
          { applicationId: payload.applicationId },
        );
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
          { applicationId: payload.applicationId },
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
    const { applicationId = '' } = body;
    const settings = applicationId ? await getSettings() : null;
    const res = await apiRequest('/follow-ups/act', { method: 'POST', body }, settings);
    if (!res?.ok) throw new Error(res?.error || 'Follow-up could not be updated.');
    if (applicationId && action !== 'polish_ai') {
      const next =
        action === 'snooze'
          ? res.snoozedUntil ||
            new Date(Date.now() + (body.snoozeDays || 3) * 86_400_000).toISOString()
          : res.nextFollowUpAt;
      if (body.targetType !== 'contact') {
        await withOutboxLock(async () => {
          if (!(await connectionIsCurrent(settings))) return;
          await alignReminder(
            { applicationId, canonicalUrl: payload.applyUrl || payload.canonicalUrl || '' },
            next,
          );
        }).catch(() => {});
      }
      void Promise.resolve(
        notifyWorkspaceTabs('applicationsChanged', { ids: [applicationId] }),
      ).catch(() => {});
    }
    return { ...res, ok: true };
  }

  function handoffStorage() {
    return extensionApi.storage?.session || extensionApi.storage?.local;
  }

  async function savePendingHandoff(raw = {}, windowId = null) {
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
      tab: ['home', 'job', 'apply', 'track', 'settings'].includes(raw.tab) ? raw.tab : '',
      ...(isRecord(raw.search) ? { search: companionKit.normalizeSearch(raw.search) } : {}),
      url: boundedText(raw.url, 1200),
      // The window it was opened from; a panel in another one leaves it alone.
      ...(Number.isInteger(windowId) ? { windowId } : {}),
      createdAt: Date.now(),
    };
    await storage.set({ [PENDING_HANDOFF_KEY]: sanitized });
  }

  async function consumePendingHandoff(windowId = null) {
    const storage = handoffStorage();
    if (!storage?.get) return { handoff: null };
    const stored = await storage.get(PENDING_HANDOFF_KEY);
    const entry = isRecord(stored?.[PENDING_HANDOFF_KEY]) ? stored[PENDING_HANDOFF_KEY] : null;
    if (
      Number.isInteger(entry?.windowId) &&
      Number.isInteger(windowId) &&
      entry.windowId !== windowId
    ) {
      return { handoff: null };
    }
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
    actFollowUp,
    savePendingHandoff,
    consumePendingHandoff,
    getInboxSummary,
    rememberAppTheme,
    readCompanionSummary,
  };
}
