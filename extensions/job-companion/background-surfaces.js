import {
  boundedText,
  bridgeAiApplyFields,
  deriveSkillBuckets,
  escapeOmniboxXml,
  localAtsFallback,
  samePageSiteUrls,
  sameWorkspaceOrigin,
} from './background-helpers.js';
import { AI_APPLY_RUN_ID, aiApplyIsJobBoardUrl } from './ai-apply-helpers.js';

const USER_ACTIVATION_REQUIRED = 'Click the button again to confirm.';
const ACCOUNT_BOUND_RUNNER_ACTIONS = new Set([
  'bridge:setAiApplyRunner',
  'bridge:runAiApplyNow',
  'bridge:focusRunTab',
  'bridge:getRunSnapshot',
]);
const WORKSPACE_ACTIONS = new Set([
  'bridge:applicationsChanged',
  'bridge:listJobTabs',
  'bridge:scanTabJobs',
  'bridge:importJobs',
]);

export function createSurfaceHandlers(deps) {
  const {
    extensionApi,
    companionKit,
    getCachedAppBase,
    getAiApplyRunner,
    getSettings,
    publicSettings,
    readBootstrapCache,
    rememberAppTheme,
    readCompanionSummary,
    extractFromTab,
    probeApplicationFrames,
    supportsTrackedRefresh,
    lookupStatus,
    cachedStatus,
    maybeRefreshTrackedJob,
    catalogMatch,
    fetchExtensionJobFit,
    upsertFromPopup,
    importAndAiApply,
    runAutofill,
    batchStatusLookup,
    suggestFieldAnswer,
    readOverlayPrefs,
    writeOverlayPrefs,
    clipContact,
    toggleHighlightInActiveTab,
    listApplicationsForSearch,
    exportApplicationData,
    getActiveTab,
    savePendingHandoff,
    pairing,
    connection,
    liveSync,
    tabImport,
  } = deps;

  async function handleBridgeMessage(message, sender) {
    const version = boundedText(extensionApi.runtime?.getManifest?.()?.version || '0.5.0', 32);
    // Set by linearbits-bridge.js from navigator.userActivation, never by the page.
    const userActivated = message.userActivation === true;
    const aiApplyRunner = getAiApplyRunner();
    const runnerActions = new Set([...ACCOUNT_BOUND_RUNNER_ACTIONS, 'bridge:getTelemetry']);
    if (runnerActions.has(message.action) || WORKSPACE_ACTIONS.has(message.action)) {
      const settings = await getSettings();
      if (!sameWorkspaceOrigin(sender?.url || sender?.tab?.url, settings.appBase)) {
        return {
          ok: false,
          error: 'Companion is paired with another workspace. Connect it here first.',
        };
      }
    }
    // Runner commands act for one account: the page proves which one it is signed in to.
    if (ACCOUNT_BOUND_RUNNER_ACTIONS.has(message.action)) {
      await connection.verifyAccountFingerprint(message.accountFingerprint);
    }
    switch (message.action) {
      case 'bridge:ping': {
        const [pub, aiApply, cachedBoot] = await Promise.all([
          publicSettings(),
          aiApplyRunner.getState(),
          readBootstrapCache(),
        ]);
        if (!sameWorkspaceOrigin(sender?.url || sender?.tab?.url, pub.appBase)) {
          const { capabilities } = await pairing.bridgeConnectionFields();
          return {
            ok: true,
            installed: true,
            version,
            capabilities,
            connected: false,
            needsReconnect: false,
            connectionId: null,
            accountFingerprint: null,
            apiBase: pub.apiBase,
            appBase: pub.appBase,
            aiApplyEnabled: false,
            aiApplyBusy: false,
            activeRunTitle: null,
            applyInboxAddress: null,
            companion: null,
          };
        }
        // Auto follows LinearBits once paired; before that it follows the system.
        if (pub.connected) await rememberAppTheme(message.theme).catch(() => {});
        return {
          ok: true,
          installed: true,
          ...(await pairing.bridgeConnectionFields()),
          connected: pub.connected,
          apiBase: pub.apiBase,
          appBase: pub.appBase,
          ...(pub.connected ? { companion: await readCompanionSummary() } : {}),
          ...bridgeAiApplyFields(aiApply, cachedBoot),
        };
      }
      case 'bridge:openJob': {
        const senderUrl = sender?.url || sender?.tab?.url || '';
        const cachedApp = typeof getCachedAppBase === 'function' ? getCachedAppBase() : '';
        if (cachedApp && !sameWorkspaceOrigin(senderUrl, cachedApp)) {
          return {
            ok: false,
            error: 'Companion is paired with another workspace. Connect it here first.',
          };
        }
        const url = typeof message.url === 'string' ? message.url.trim() : '';
        let parsed = null;
        try {
          parsed = new URL(url);
        } catch {
          // Rejected below.
        }
        if (!parsed || !['https:', 'http:'].includes(parsed.protocol) || url.length > 2048) {
          return { ok: false, error: 'That job link cannot be opened.' };
        }
        if (!cachedApp) {
          const settings = await getSettings();
          if (!sameWorkspaceOrigin(senderUrl, settings.appBase)) {
            return {
              ok: false,
              error: 'Companion is paired with another workspace. Connect it here first.',
            };
          }
        }
        // sidePanel.open() needs the click's user activation, so it must run
        // before anything else is awaited.
        const windowId = sender?.tab?.windowId;
        const panelOpened =
          extensionApi.sidePanel?.open && windowId
            ? extensionApi.sidePanel.open({ windowId }).then(
                () => true,
                () => false,
              )
            : Promise.resolve(false);
        const handoff =
          message.handoff && typeof message.handoff === 'object' ? message.handoff : {};
        const [sidePanel] = await Promise.all([
          panelOpened,
          Promise.resolve(
            extensionApi.tabs.create({
              url: parsed.toString(),
              active: true,
              ...(windowId ? { windowId } : {}),
              ...(sender?.tab?.id ? { openerTabId: sender.tab.id } : {}),
            }),
          ).then((tab) =>
            liveSync
              .rememberOpenedTab(tab?.id, {
                applicationId: message.applicationId ?? handoff.applicationId,
                catalogJobId: message.catalogJobId ?? handoff.catalogJobId ?? handoff.jobId,
                url: parsed.toString(),
                title: handoff.title ?? message.title,
                company: handoff.company ?? message.company,
              })
              .catch(() => false),
          ),
          message.handoff && typeof message.handoff === 'object' && savePendingHandoff
            ? savePendingHandoff({ ...message.handoff, url: parsed.toString() }).catch(() => {})
            : Promise.resolve(),
        ]);
        return { ok: true, opened: true, sidePanel };
      }
      case 'bridge:pair':
        return pairing.handleBridgePair(message, sender);
      case 'bridge:applicationsChanged':
        return { ok: true, ...(await liveSync.forgetApplications(message.ids)) };
      case 'bridge:listJobTabs': {
        // Other tabs' titles leave the extension only on the user's click.
        if (!userActivated) return { ok: false, error: USER_ACTIVATION_REQUIRED };
        return { ok: true, ...(await tabImport.listJobTabs(sender?.tab?.id || 0)) };
      }
      case 'bridge:scanTabJobs': {
        if (!userActivated) return { ok: false, error: USER_ACTIVATION_REQUIRED };
        return { ok: true, ...(await tabImport.scanTabJobs(message.tabId, sender?.tab?.id || 0)) };
      }
      case 'bridge:importJobs': {
        if (!userActivated) return { ok: false, error: USER_ACTIVATION_REQUIRED };
        return {
          ok: true,
          ...(await tabImport.importJobs(message.jobs, { evidence: 'tab-import' })),
        };
      }
      case 'bridge:openSidePanel': {
        const senderUrl = sender?.url || sender?.tab?.url || '';
        const cachedApp = typeof getCachedAppBase === 'function' ? getCachedAppBase() : '';
        if (cachedApp && !sameWorkspaceOrigin(senderUrl, cachedApp)) {
          return {
            ok: false,
            error: 'Companion is paired with another workspace. Connect it here first.',
          };
        }
        if (!cachedApp) {
          const settings = await getSettings();
          if (!sameWorkspaceOrigin(senderUrl, settings.appBase)) {
            return {
              ok: false,
              error: 'Companion is paired with another workspace. Connect it here first.',
            };
          }
        }
        const windowId = sender?.tab?.windowId;
        const tabId = sender?.tab?.id;
        const persistHandoff = () => {
          if (savePendingHandoff && (message.handoff || message.tab)) {
            const payload =
              message.handoff && typeof message.handoff === 'object'
                ? message.handoff
                : { tab: message.tab };
            return savePendingHandoff(payload).catch(() => {});
          }
          return Promise.resolve();
        };
        if (extensionApi.sidePanel?.open && (windowId || tabId)) {
          // Call sidePanel.open() synchronously before awaiting handoff persistence so
          // Chrome MV3 preserves the user activation gesture.
          const openPromise = extensionApi.sidePanel.open(windowId ? { windowId } : { tabId });
          const handoffPromise = persistHandoff();
          try {
            await Promise.all([openPromise, handoffPromise]);
            return { ok: true };
          } catch {
            if (tabId && windowId) {
              try {
                await Promise.all([extensionApi.sidePanel.open({ tabId }), handoffPromise]);
                return { ok: true };
              } catch {
                // Fall through to helpful manual instruction below.
              }
            }
            return {
              ok: false,
              error:
                'Press Alt+Shift+K or click the Linear Jobs icon in Chrome to open the Side Panel.',
            };
          }
        }
        return { ok: false, error: 'Chrome Side Panel API is unavailable in this window.' };
      }
      case 'bridge:setAiApplyRunner': {
        if (message.enabled === true && !userActivated) {
          // Without a fresh click, turning on is only ever a no-op on a runner already on.
          const [state, cachedBoot] = await Promise.all([
            aiApplyRunner.getState(),
            readBootstrapCache(),
          ]);
          if (state?.enabled !== true) return { ok: false, error: USER_ACTIVATION_REQUIRED };
          return { ok: true, ...bridgeAiApplyFields(state, cachedBoot) };
        }
        const [aiApply, cachedBoot] = await Promise.all([
          aiApplyRunner.setEnabled(message.enabled === true),
          readBootstrapCache(),
        ]);
        return { ok: true, ...bridgeAiApplyFields(aiApply, cachedBoot) };
      }
      case 'bridge:runAiApplyNow': {
        // runNow() may turn a disabled runner on only with the click's gesture; the
        // check happens inside runNow so a concurrent "off" cannot be undone.
        const aiApply = await aiApplyRunner.runNow({ mayEnable: userActivated });
        if (!aiApply) return { ok: false, error: USER_ACTIVATION_REQUIRED };
        return { ok: true, ...bridgeAiApplyFields(aiApply, await readBootstrapCache()) };
      }
      case 'bridge:focusRunTab': {
        const focused = await aiApplyRunner.focusRunTab(message.runId);
        return { ok: true, focused: Boolean(focused) };
      }
      case 'bridge:getTelemetry': {
        const [aiApply, cachedBoot] = await Promise.all([
          aiApplyRunner.getState({ refresh: message.refresh === true }),
          readBootstrapCache(),
        ]);
        return {
          ok: true,
          telemetry: {
            active: aiApply?.active || null,
            last: aiApply?.last || null,
            recentEvents: aiApply?.recentEvents || [],
            status: aiApply?.status || null,
            enabled: aiApply?.enabled === true,
            permission: aiApply?.permission,
            error: aiApply?.error || null,
          },
          ...bridgeAiApplyFields(aiApply, cachedBoot),
        };
      }
      case 'bridge:getRunSnapshot': {
        const snapshot = await aiApplyRunner.snapshotRun(message.runId);
        return { ok: true, snapshot: snapshot || null };
      }
      default:
        return { ok: false, error: 'Unsupported bridge command.' };
    }
  }

  async function handleOverlayMessage(message, sender) {
    const tabId = sender?.tab?.id;
    if (!tabId) return { ok: false, error: 'Missing sender tab.' };
    switch (message.action) {
      case 'overlay:getState': {
        const prefs = await readOverlayPrefs();
        let domain = '';
        try {
          domain = new URL(sender.tab.url || '').hostname.toLowerCase();
        } catch {
          domain = '';
        }
        const snoozed = domain
          ? prefs.snoozedDomains.some((d) => domain === d || domain.endsWith(`.${d}`))
          : false;
        const aiApplyRunner = getAiApplyRunner?.();
        const [job, frameIds, cachedBoot, aiApplyHud] = await Promise.all([
          extractFromTab(tabId, sender.tab.url).catch(() => null),
          probeApplicationFrames(tabId).catch(() => []),
          readBootstrapCache(),
          aiApplyRunner?.hudForTab?.(tabId).catch(() => null) || null,
        ]);
        if (!job && !frameIds.length) {
          return {
            ok: true,
            pillEnabled: prefs.pillEnabled,
            snoozed,
            hasJob: false,
            hasApplyForm: false,
            aiApplyHud,
            canQueueAiApply: false,
          };
        }
        const refreshSettings = await getSettings();
        const statusInfo = job
          ? refreshSettings.refreshTrackedJobs && supportsTrackedRefresh(job)
            ? await lookupStatus(job)
            : await cachedStatus(job)
          : { status: 'untracked' };
        if (job) await maybeRefreshTrackedJob(job, statusInfo, refreshSettings).catch(() => {});
        const buckets = deriveSkillBuckets(job || {}, cachedBoot);
        const [catalog, fit] = job
          ? await Promise.all([
              catalogMatch(job).catch(() => ({ offline: true })),
              fetchExtensionJobFit(job).catch(() => null),
            ])
          : [null, null];
        const rating = job ? companionKit.ratePosting(job, catalog) : null;
        const policy = job?.insights?.policySignals || null;
        const riskLevel =
          rating?.level === 'high' ? 'high' : rating?.level === 'caution' ? 'warn' : 'unknown';
        let riskSummary = rating
          ? `${rating.label}. ${rating.summary} Evidence rating, not proof of safety.`
          : 'Posting not assessed';
        if (
          (policy?.sponsorship === 'no' || fit?.sponsorship === 'no') &&
          cachedBoot?.profileSummary?.requiresSponsorship === true
        ) {
          riskSummary += ' Eligibility: posting states visa sponsorship is not offered.';
        }
        const statusLabels = {
          untracked: 'Untracked', tentative: 'Tentative', saved: 'Saved', in_progress: 'In progress',
          applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer',
          accepted: 'Offer accepted', rejected: 'Rejected', withdrawn: 'Withdrawn', no_response: 'No response',
        };
        // A Linear Jobs score and this browser's estimate are never shown as one.
        const serverMatch =
          fit?.matched && typeof fit.score === 'number'
            ? fit.score
            : typeof statusInfo.matchScore === 'number'
              ? statusInfo.matchScore
              : null;
        const localMainMatch =
          serverMatch === null && job && cachedBoot?.mainResume
            ? companionKit.matchJobToMainResume?.(job, cachedBoot.mainResume) : null;
        const estimate =
          serverMatch === null && job ? (localMainMatch?.score ?? localAtsFallback(job, cachedBoot).overallScore) : null;
        const matchSource = companionKit.fitScoreSource(
          serverMatch === null ? { source: localMainMatch ? 'main-resume-local' : 'local-fallback' } : fit?.matched ? fit : {},
        );
        const aiApplySummary = aiApplyRunner?.getState
          ? await aiApplyRunner.getState({ refresh: false }).catch(() => null)
          : null;
        const jobStatus = statusInfo.status || 'untracked';
        const canQueueAiApply = Boolean(
          job &&
          refreshSettings?.connectionToken &&
          aiApplySummary?.status?.entitled !== false &&
          (jobStatus === 'untracked' || jobStatus === 'saved') &&
          !aiApplyIsJobBoardUrl(job.applyUrl || job.url || sender.tab.url || ''),
        );
        return {
          ok: true,
          pillEnabled: prefs.pillEnabled,
          snoozed,
          hasJob: Boolean(job),
          hasApplyForm: frameIds.length > 0,
          aiApplyHud,
          canQueueAiApply,
          status: jobStatus,
          statusLabel: statusLabels[statusInfo.status] || 'Untracked',
          matchScore: serverMatch,
          matchEstimate: estimate,
          matchTitle: serverMatch === null && estimate === null ? '' : matchSource.title,
          riskLevel,
          riskSummary,
          postingRating: rating
            ? { score: rating.score, label: rating.label, level: rating.level }
            : null,
          matchedSkills:
            Array.isArray(fit?.matchedSkills) && fit.matchedSkills.length
              ? fit.matchedSkills
              : Array.isArray(localMainMatch?.matchedSkills) && localMainMatch.matchedSkills.length
                ? localMainMatch.matchedSkills
              : buckets.matched,
          missingSkills:
            Array.isArray(fit?.missingSkills) && fit.missingSkills.length
              ? fit.missingSkills
              : buckets.missing,
          riskTerms: buckets.risks,
          warmContactsCount: typeof fit?.warmContactsCount === 'number' ? fit.warmContactsCount : 0,
          warmContacts: Array.isArray(fit?.warmContacts) ? fit.warmContacts : [],
          reapplyConflict: fit?.reapplyConflict || null,
          ghostScore: typeof fit?.ghostScore === 'number' ? fit.ghostScore : null,
          sponsorship: fit?.sponsorship || '',
          recommendedResumeTitle: fit?.recommendedResumeTitle || '',
        };
      }
      case 'overlay:save': {
        const job = await extractFromTab(tabId, sender.tab.url);
        const res = await upsertFromPopup(job, 'saved', 'overlay-pill', tabId);
        return { ok: true, ...res };
      }
      case 'overlay:autofill': {
        const res = await runAutofill({ tabId });
        return { ok: true, filled: res.count };
      }
      case 'overlay:batchStatus': {
        const statuses = await batchStatusLookup(
          samePageSiteUrls(message.urls, sender.url || sender.tab.url),
        );
        return { ok: true, statuses };
      }
      case 'overlay:suggestAnswer': {
        const job = await extractFromTab(tabId, sender.tab.url).catch(() => ({}));
        const res = await suggestFieldAnswer({
          question: message.question,
          job,
        });
        return { ok: true, ...res };
      }
      case 'overlay:openSidePanel': {
        const windowId = sender.tab.windowId;
        if (windowId && extensionApi.sidePanel?.open) {
          await extensionApi.sidePanel.open({ windowId });
          return { ok: true };
        }
        return { ok: false, error: 'Side panel unavailable.' };
      }
      case 'overlay:snoozeDomain': {
        const domain = boundedText(message.domain, 120).toLowerCase();
        if (!domain) return { ok: false };
        const prefs = await readOverlayPrefs();
        const next = [...new Set([...prefs.snoozedDomains, domain])];
        await writeOverlayPrefs({ snoozedDomains: next });
        return { ok: true, snoozedDomains: next };
      }
      case 'overlay:queueAiApply': {
        if (typeof importAndAiApply !== 'function') {
          return { ok: false, error: 'AI Apply is unavailable.' };
        }
        const job = await extractFromTab(tabId, sender.tab.url);
        if (!job) return { ok: false, error: 'No job posting detected on this page.' };
        if (aiApplyIsJobBoardUrl(job.applyUrl || job.url || sender.tab.url || '')) {
          return {
            ok: false,
            error: 'Open the employer’s own careers page to queue with AI Apply.',
          };
        }
        const res = await importAndAiApply(job, {});
        const isQueued = res?.queued === true;
        const queued =
          typeof res?.newlyQueued === 'number'
            ? res.newlyQueued
            : Array.isArray(res?.queued)
              ? res.queued.length
              : isQueued && res?.runCreated !== false
                ? 1
                : 0;
        const alreadyOpen =
          typeof res?.alreadyOpen === 'number'
            ? res.alreadyOpen
            : isQueued && res?.runCreated === false
              ? 1
              : 0;
        const skippedList = Array.isArray(res?.skipped) ? res.skipped : [];
        const skippedObj =
          res?.skipped && !Array.isArray(res.skipped) && typeof res.skipped === 'object'
            ? res.skipped
            : null;
        const skipped = skippedObj ? 1 : skippedList.length;
        const skippedReason = boundedText(skippedObj?.reason || skippedList[0]?.reason || '', 120);
        return {
          ok: true,
          queued,
          alreadyOpen,
          skipped,
          ...(skippedReason ? { skippedReason } : {}),
          ...(res?.runnerEnabled !== undefined
            ? { runnerEnabled: Boolean(res.runnerEnabled) }
            : {}),
          ...(res?.runnerStarted !== undefined
            ? { runnerStarted: Boolean(res.runnerStarted) }
            : {}),
        };
      }
      case 'overlay:aiApplyTakeOver': {
        const runner = getAiApplyRunner?.();
        if (!runner?.takeOverTab) return { ok: false, error: 'AI Apply runner unavailable.' };
        const res = await runner.takeOverTab(tabId);
        return { ok: true, ...res };
      }
      case 'overlay:openAiApply': {
        const settings = await getSettings();
        const base = String(
          settings?.appBase || getCachedAppBase?.() || 'https://linearbits.com/jobs',
        ).replace(/\/+$/, '');
        const runId =
          typeof message.runId === 'string' && AI_APPLY_RUN_ID.test(message.runId.trim())
            ? message.runId.trim()
            : '';
        const url = `${base}/apply/ai${runId ? `?run=${encodeURIComponent(runId)}` : ''}`;
        if (extensionApi.tabs?.create) await extensionApi.tabs.create({ url });
        return { ok: true, url };
      }
      default:
        return { ok: false, error: 'Unsupported overlay action.' };
    }
  }

  function setupContextMenus() {
    if (!extensionApi.contextMenus?.create) return;
    try {
      extensionApi.contextMenus.removeAll(() => {
        extensionApi.contextMenus.create({
          id: 'linear-job-save',
          title: 'Save Job to Linear Jobs',
          contexts: ['page', 'selection', 'link'],
        });
        extensionApi.contextMenus.create({
          id: 'linear-job-fill',
          title: 'Autofill Application Form',
          contexts: ['page', 'editable'],
        });
        extensionApi.contextMenus.create({
          id: 'linear-job-highlight-jd',
          title: 'Highlight Matched & Missing JD Skills',
          contexts: ['page', 'selection'],
        });
        extensionApi.contextMenus.create({
          id: 'linear-job-clip-contact',
          title: 'Clip Selected Contact to Linear Jobs CRM',
          contexts: ['selection'],
        });
        extensionApi.contextMenus.create({
          id: 'linear-job-sidepanel',
          title: 'Open Linear Jobs Side Panel',
          contexts: ['action', 'page'],
        });
      });
    } catch {
      // Ignore context menu initialization error
    }
  }

  async function sendOverlayToast(tabId, text) {
    if (!tabId || !text) return;
    if (extensionApi.action?.setBadgeText) {
      try {
        await Promise.resolve(extensionApi.action.setBadgeText({ tabId, text: '✓' }));
        setTimeout(() => {
          Promise.resolve(extensionApi.action?.setBadgeText?.({ tabId, text: '' })).catch(() => {});
        }, 2200);
      } catch {
        // Ignore badge update errors
      }
    }
    if (extensionApi.tabs?.sendMessage) {
      const first = await Promise.resolve(
        extensionApi.tabs.sendMessage(tabId, { action: 'overlay:showToast', text }),
      ).catch(() => null);
      if (first?.ok) return;
    }
    try {
      await extensionApi.scripting.executeScript({
        target: { tabId },
        files: ['job-overlay-ui.js', 'job-overlay-tools.js', 'job-overlay.js'],
      });
      if (extensionApi.tabs?.sendMessage) {
        await Promise.resolve(
          extensionApi.tabs.sendMessage(tabId, { action: 'overlay:showToast', text }),
        ).catch(() => null);
      }
    } catch {
      // Ignore toast injection errors on restricted pages
    }
  }

  function registerSurfaceListeners() {
    if (extensionApi.contextMenus?.onClicked?.addListener) {
      extensionApi.contextMenus.onClicked.addListener(async (info, tab) => {
        if (!tab?.id) return;
        try {
          if (info.menuItemId === 'linear-job-sidepanel') {
            if (extensionApi.sidePanel?.open && tab.windowId) {
              await extensionApi.sidePanel.open({ windowId: tab.windowId });
            }
          } else if (info.menuItemId === 'linear-job-save') {
            const job = await extractFromTab(tab.id, tab.url);
            if (job) {
              await upsertFromPopup(job, 'saved', 'context-menu', tab.id);
              await sendOverlayToast(
                tab.id,
                `Saved "${boundedText(job.title || 'Job', 60)}" to Linear Jobs.`,
              );
            }
          } else if (info.menuItemId === 'linear-job-fill') {
            const res = await runAutofill({ tabId: tab.id });
            await sendOverlayToast(
              tab.id,
              res?.count
                ? `Autofilled ${res.count} field(s) from your vault.`
                : 'No empty matching fields found.',
            );
          } else if (info.menuItemId === 'linear-job-highlight-jd') {
            const res = await toggleHighlightInActiveTab({ tabId: tab.id, tabUrl: tab.url });
            await sendOverlayToast(
              tab.id,
              res?.highlighted
                ? `Highlighted ${res.count || 0} JD skill & policy signal(s).`
                : 'Cleared JD skill highlights.',
            );
          } else if (info.menuItemId === 'linear-job-clip-contact' && info.selectionText) {
            const job = await extractFromTab(tab.id, tab.url).catch(() => ({}));
            const rawSel = String(info.selectionText || '').trim();
            const emailMatch = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(rawSel);
            const namePart = rawSel.split(/[|\n,—–-]/)[0]?.trim() || 'Hiring Contact';
            await clipContact({
              name: namePart.slice(0, 100),
              company: job?.company || '',
              email: emailMatch ? emailMatch[0] : '',
              notes: `Clipped from ${tab.url || 'job page'}: ${rawSel.slice(0, 280)}`,
            });
            await sendOverlayToast(
              tab.id,
              `Clipped "${namePart.slice(0, 48)}" to Linear Jobs Contacts.`,
            );
          }
        } catch (error) {
          await sendOverlayToast(
            tab.id,
            error?.message || 'Could not complete Linear Jobs action on this page.',
          );
        }
      });
    }

    if (extensionApi.commands?.onCommand?.addListener) {
      extensionApi.commands.onCommand.addListener((command, tab) => {
        if (command !== '_execute_side_panel' || !extensionApi.sidePanel?.open) return;
        // Use Chrome's synchronous tab argument so sidePanel.open() keeps user activation.
        if (tab?.windowId) {
          Promise.resolve(extensionApi.sidePanel.open({ windowId: tab.windowId })).catch(() => {});
          return;
        }
        void getActiveTab()
          .then((active) => {
            if (active?.windowId) {
              return extensionApi.sidePanel.open({ windowId: active.windowId });
            }
          })
          .catch(() => {});
      });
    }

    if (extensionApi.omnibox?.onInputChanged?.addListener) {
      extensionApi.omnibox.setDefaultSuggestion?.({
        description:
          'Linear Jobs — search tracked roles or type "ai", "resumes", "inbox", or "learn"',
      });
      extensionApi.omnibox.onInputChanged.addListener(async (text, suggest) => {
        try {
          const settings = await getSettings();
          const q = String(text || '')
            .trim()
            .toLowerCase();
          const suggestions = [
            {
              content: `${settings.appBase}/pipeline${q ? `?q=${encodeURIComponent(q)}` : ''}`,
              description: `Open Linear Jobs Pipeline${q ? ` matching <match>${escapeOmniboxXml(q)}</match>` : ''}`,
            },
            {
              content: `${settings.appBase}/apply/ai`,
              description: 'Open <match>AI Apply</match> Queue & Runner Controls',
            },
          ];
          const search = listApplicationsForSearch
            ? await listApplicationsForSearch(q)
            : { items: (await exportApplicationData()).applications, server: false };
          const searchItems = Array.isArray(search) ? search : search.items;
          for (const item of searchItems) {
            if (suggestions.length >= 6) break;
            const hay = `${item.title} ${item.company} ${item.status}`.toLowerCase();
            if (!q || search.server || hay.includes(q)) {
              suggestions.push({
                content: item.url,
                description: `<match>${escapeOmniboxXml(item.title || 'Job')}</match>${item.company ? ` at ${escapeOmniboxXml(item.company)}` : ''} <dim>(${escapeOmniboxXml(item.status)})</dim>`,
              });
            }
          }
          suggest(suggestions.slice(0, 6));
        } catch {
          // Ignore omnibox suggestion errors.
        }
      });
      extensionApi.omnibox.onInputEntered?.addListener?.(async (text, disposition) => {
        try {
          const settings = await getSettings();
          const trimmed = String(text || '').trim();
          let targetUrl = `${settings.appBase}/pipeline`;
          if (/^https?:\/\//i.test(trimmed)) {
            targetUrl = trimmed;
          } else if (/^ai(-apply)?$/i.test(trimmed)) {
            targetUrl = `${settings.appBase}/apply/ai`;
          } else if (/^resumes?$/i.test(trimmed)) {
            targetUrl = `${settings.appBase}/resumes`;
          } else if (/^inbox$/i.test(trimmed)) {
            targetUrl = `${settings.appBase}/pipeline/inbox`;
          } else if (/^learn$/i.test(trimmed)) {
            const origin = new URL(settings.appBase).origin;
            targetUrl = `${origin}/learn`;
          } else if (trimmed) {
            targetUrl = `${settings.appBase}/pipeline?q=${encodeURIComponent(trimmed)}`;
          }
          if (disposition === 'newForegroundTab' || disposition === 'newBackgroundTab') {
            await extensionApi.tabs.create({
              url: targetUrl,
              active: disposition === 'newForegroundTab',
            });
          } else {
            const tab = await getActiveTab().catch(() => null);
            if (tab?.id) await extensionApi.tabs.update(tab.id, { url: targetUrl });
            else await extensionApi.tabs.create({ url: targetUrl });
          }
        } catch {
          // Ignore omnibox navigation errors.
        }
      });
    }
  }

  return {
    handleBridgeMessage,
    handleOverlayMessage,
    setupContextMenus,
    registerSurfaceListeners,
  };
}
