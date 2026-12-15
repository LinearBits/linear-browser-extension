import { FIRST_PARTY_HOSTS, isConfiguredWorkspaceOrigin, isLoopbackHost } from './workspace-origins.js';
import {
  boundedText,
  bridgeAiApplyFields,
  deriveSkillBuckets,
  escapeOmniboxXml,
  localAtsFallback,
  samePageSiteUrls,
  sameWorkspaceOrigin,
} from './background-helpers.js';

const USER_ACTIVATION_REQUIRED = 'Click the button again to confirm.';

const BRIDGE_CAPABILITIES = Object.freeze([
  'openJob',
  'companionStats',
  'themeSync',
  'followUpSync',
  'fastTrack',
  'personClipper',
]);

export function createSurfaceHandlers(deps) {
  const {
    extensionApi,
    companionKit,
    configuredWorkspaceOrigin,
    defaultWorkspaceOrigin,
    ACCOUNT_ID_KEY = 'linearJobAccountIdV1',
    getCachedAppBase,
    getAiApplyRunner,
    getSettings,
    publicSettings,
    saveSettings,
    cleanBase,
    testConnectionSettings,
    verifyConnectionSettings = testConnectionSettings,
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
  } = deps;

  // A page can only pair the extension with LinearBits itself or with its own
  // origin (local development), never with a third-party API.
  function isTrustedPairingApi(apiBase, senderOrigin) {
    try {
      const api = new URL(apiBase);
      if (api.username || api.password) return false;
      if (configuredWorkspaceOrigin) return isConfiguredWorkspaceOrigin(api.origin, configuredWorkspaceOrigin);
      if (api.protocol === 'https:' && FIRST_PARTY_HOSTS.has(api.hostname)) return true;
      const sender = new URL(senderOrigin);
      if (api.origin === sender.origin) return true;
      // Local development: a loopback page may pair with a loopback API on another port.
      return isLoopbackHost(api.hostname) && isLoopbackHost(sender.hostname);
    } catch {
      return false;
    }
  }

  async function handleBridgeMessage(message, sender) {
    const version = boundedText(extensionApi.runtime?.getManifest?.()?.version || '0.5.0', 32);
    // Set by linearbits-bridge.js from navigator.userActivation, never by the page.
    const userActivated = message.userActivation === true;
    const aiApplyRunner = getAiApplyRunner();
    const runnerActions = new Set([
      'bridge:setAiApplyRunner',
      'bridge:runAiApplyNow',
      'bridge:focusRunTab',
      'bridge:getTelemetry',
      'bridge:getRunSnapshot',
    ]);
    if (runnerActions.has(message.action)) {
      const settings = await getSettings();
      if (!sameWorkspaceOrigin(sender?.url || sender?.tab?.url, settings.appBase)) {
        return {
          ok: false,
          error: 'Companion is paired with another workspace. Connect it here first.',
        };
      }
    }
    switch (message.action) {
      case 'bridge:ping': {
        const [pub, aiApply, cachedBoot] = await Promise.all([
          publicSettings(),
          aiApplyRunner.getState(),
          readBootstrapCache(),
        ]);
        if (!sameWorkspaceOrigin(sender?.url || sender?.tab?.url, pub.appBase)) {
          return {
            ok: true,
            installed: true,
            version,
            capabilities: BRIDGE_CAPABILITIES,
            connected: false,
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
          version,
          capabilities: BRIDGE_CAPABILITIES,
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
        const [sidePanel] = await Promise.all([
          panelOpened,
          extensionApi.tabs.create({
            url: parsed.toString(),
            active: true,
            ...(windowId ? { windowId } : {}),
            ...(sender?.tab?.id ? { openerTabId: sender.tab.id } : {}),
          }),
          message.handoff && typeof message.handoff === 'object' && savePendingHandoff
            ? savePendingHandoff({ ...message.handoff, url: parsed.toString() }).catch(() => {})
            : Promise.resolve(),
        ]);
        return { ok: true, opened: true, sidePanel };
      }
      case 'bridge:pair': {
        if (!userActivated) return { ok: false, error: USER_ACTIVATION_REQUIRED };
        const originUrl = sender?.url || sender?.tab?.url || '';
        let defaultOrigin = defaultWorkspaceOrigin;
        try {
          defaultOrigin = new URL(originUrl).origin;
        } catch {
          // Keep default.
        }
        const apiBase = cleanBase(message.apiBase || defaultOrigin, defaultOrigin);
        if (!isTrustedPairingApi(apiBase, defaultOrigin)) {
          throw new Error(
            configuredWorkspaceOrigin
              ? 'Pairing is only allowed with the configured workspace server.'
              : 'Pairing is only allowed with LinearBits or this page’s own server.',
          );
        }
        const appBase = cleanBase(
          message.appBase || `${defaultOrigin}/jobs`,
          `${defaultOrigin}/jobs`,
        );
        const appOrigin = new URL(appBase).origin;
        if (!isTrustedPairingApi(appOrigin, defaultOrigin)) {
          throw new Error(
            configuredWorkspaceOrigin
              ? 'The Jobs app must use the configured workspace origin.'
              : 'The Jobs app must use LinearBits or this page’s own server.',
          );
        }
        const token =
          typeof message.connectionToken === 'string'
            ? message.connectionToken.trim()
            : typeof message.token === 'string'
              ? message.token.trim()
              : '';
        if (!token) throw new Error('Connection token is missing from pairing request.');
        // A page can never switch the account or server: that takes Disconnect
        // in the extension first.
        const current = await getSettings();
        if (current.connectionToken && current.apiBase !== apiBase) {
          throw new Error(
            'Companion is already connected to another workspace. Disconnect in the extension first before pairing with a different server.',
          );
        }
        const verified = await verifyConnectionSettings({ apiBase, appBase, connectionToken: token });
        if (current.connectionToken) {
          const nextAccountId = `${apiBase}|${verified.profileId}`;
          const storedAccount = (await extensionApi.storage.local.get(ACCOUNT_ID_KEY))?.[
            ACCOUNT_ID_KEY
          ];
          let existingAccountId = typeof storedAccount === 'string' ? storedAccount : '';
          if (!existingAccountId && current.connectionToken !== token) {
            try {
              const prev = await testConnectionSettings(current);
              if (prev?.profileId) existingAccountId = `${current.apiBase}|${prev.profileId}`;
            } catch (error) {
              // Only a revoked token (401) proves nothing is left to protect; a
              // network error or outage says nothing about which account owns it.
              if (Number(error?.status || 0) !== 401) {
                throw new Error(
                  'Could not confirm which account this browser is connected to. Try again, or Disconnect in the extension first.',
                );
              }
            }
          }
          if (existingAccountId && existingAccountId !== nextAccountId) {
            throw new Error(
              'Companion is already connected to a different account. Disconnect in the extension first before switching accounts.',
            );
          }
        }
        // saveSettings reuses this verification and caches its /bootstrap, so the
        // reply goes out now; the AI Apply status refresh follows in the background.
        const saved = await saveSettings({ apiBase, appBase, connectionToken: token }, { verified });
        const [aiApply, boot] = await Promise.all([
          aiApplyRunner.getState(),
          readBootstrapCache().catch(() => null),
        ]);
        void (async () => {
          const refreshed = await aiApplyRunner.getState({ refresh: true });
          // Reached only by a user-activated pair: the web's "Pair Chrome, then run now".
          if (!refreshed?.enabled && refreshed?.permission && refreshed?.status?.enabled) {
            await aiApplyRunner.setEnabled(true);
          }
        })().catch(() => {});
        return {
          ok: true,
          paired: true,
          connected: Boolean(saved?.connected),
          version,
          apiVersion: verified.apiVersion,
          settings: saved,
          ...bridgeAiApplyFields(aiApply, boot),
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
                'Press Alt+Shift+K or click the Linear Job icon in Chrome to open the Side Panel.',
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
        const [job, frameIds, cachedBoot] = await Promise.all([
          extractFromTab(tabId, sender.tab.url).catch(() => null),
          probeApplicationFrames(tabId).catch(() => []),
          readBootstrapCache(),
        ]);
        if (!job && !frameIds.length) {
          return {
            ok: true,
            pillEnabled: prefs.pillEnabled,
            snoozed,
            hasJob: false,
            hasApplyForm: false,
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
          untracked: 'Untracked',
          tentative: 'Tentative',
          saved: 'Saved',
          applied: 'Applied',
          interviewing: 'Interviewing',
          offer: 'Offer',
          accepted: 'Offer accepted',
          rejected: 'Rejected',
          withdrawn: 'Withdrawn',
          no_response: 'No response',
        };
        const computedMatch =
          fit?.matched && typeof fit.score === 'number'
            ? fit.score
            : typeof statusInfo.matchScore === 'number'
              ? statusInfo.matchScore
              : job
                ? localAtsFallback(job, cachedBoot).overallScore
                : null;
        return {
          ok: true,
          pillEnabled: prefs.pillEnabled,
          snoozed,
          hasJob: Boolean(job),
          hasApplyForm: frameIds.length > 0,
          status: statusInfo.status || 'untracked',
          statusLabel: statusLabels[statusInfo.status] || 'Untracked',
          matchScore: computedMatch,
          riskLevel,
          riskSummary,
          postingRating: rating
            ? { score: rating.score, label: rating.label, level: rating.level }
            : null,
          matchedSkills:
            Array.isArray(fit?.matchedSkills) && fit.matchedSkills.length
              ? fit.matchedSkills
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
          title: 'Save Job to Linear Job',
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
          title: 'Clip Selected Contact to Linear Job CRM',
          contexts: ['selection'],
        });
        extensionApi.contextMenus.create({
          id: 'linear-job-sidepanel',
          title: 'Open Linear Job Side Panel',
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
        files: ['job-overlay.js'],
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
                `Saved "${boundedText(job.title || 'Job', 60)}" to Linear Job.`,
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
              `Clipped "${namePart.slice(0, 48)}" to Linear Job Contacts.`,
            );
          }
        } catch (error) {
          await sendOverlayToast(
            tab.id,
            error?.message || 'Could not complete Linear Job action on this page.',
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
        description: 'Linear Job — search tracked roles or type "ai", "resumes", "inbox", or "learn"',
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
              description: `Open Linear Job Pipeline${q ? ` matching <match>${escapeOmniboxXml(q)}</match>` : ''}`,
            },
            {
              content: `${settings.appBase}/apply/ai`,
              description: 'Open <match>AI Apply</match> Queue & Runner Controls',
            },
          ];
          const searchItems = listApplicationsForSearch
            ? await listApplicationsForSearch()
            : (await exportApplicationData()).applications;
          for (const item of searchItems) {
            if (suggestions.length >= 6) break;
            const hay = `${item.title} ${item.company} ${item.status}`.toLowerCase();
            if (!q || hay.includes(q)) {
              suggestions.push({
                content: item.url,
                description: `<match>${escapeOmniboxXml(item.title || 'Job')}</match> at ${escapeOmniboxXml(item.company || 'Employer')} <dim>(${escapeOmniboxXml(item.status)})</dim>`,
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
