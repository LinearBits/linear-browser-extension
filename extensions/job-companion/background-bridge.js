// LinearBits web-app bridge message handler for background-surfaces.js.
// Concatenated into background.bundle.js before background-surfaces.js.

import {
  boundedText,
  bridgeAiApplyFields,
  sameWorkspaceOrigin,
} from './background-helpers.js';

const BRIDGE_USER_ACTIVATION_REQUIRED = 'Click the button again to confirm.';
const BRIDGE_ACCOUNT_BOUND_RUNNER_ACTIONS = new Set([
  'bridge:setAiApplyRunner',
  'bridge:runAiApplyNow',
  'bridge:focusRunTab',
  'bridge:getRunSnapshot',
]);
const BRIDGE_WORKSPACE_ACTIONS = new Set([
  'bridge:applicationsChanged',
  'bridge:listJobTabs',
  'bridge:scanTabJobs',
  'bridge:importJobs',
  'bridge:setCaptureMode',
]);

export function createBridgeHandler(deps) {
  const {
    extensionApi,
    getCachedAppBase,
    getAiApplyRunner,
    getSettings,
    publicSettings,
    readBootstrapCache,
    rememberAppTheme,
    readCompanionSummary,
    capture,
    savePendingHandoff,
    pairing,
    connection,
    liveSync,
    tabImport,
  } = deps;

  return async function handleBridgeMessage(message, sender) {
    const version = boundedText(extensionApi.runtime?.getManifest?.()?.version || '0.5.0', 32);
    // Set by linearbits-bridge.js from navigator.userActivation, never by the page.
    const userActivated = message.userActivation === true;
    const aiApplyRunner = getAiApplyRunner();
    const runnerActions = new Set([...BRIDGE_ACCOUNT_BOUND_RUNNER_ACTIONS, 'bridge:getTelemetry']);
    if (runnerActions.has(message.action) || BRIDGE_WORKSPACE_ACTIONS.has(message.action)) {
      const settings = await getSettings();
      if (!sameWorkspaceOrigin(sender?.url || sender?.tab?.url, settings.appBase)) {
        return {
          ok: false,
          error: 'Companion is paired with another workspace. Connect it here first.',
        };
      }
    }
    // Runner commands act for one account: the page proves which one it is signed in to.
    if (BRIDGE_ACCOUNT_BOUND_RUNNER_ACTIONS.has(message.action)) {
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
          const { capabilities, pairingPending } = await pairing.bridgeConnectionFields();
          return {
            ok: true,
            installed: true,
            version,
            capabilities,
            connected: false,
            needsReconnect: false,
            connectionId: null,
            accountFingerprint: null,
            pairingPending,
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
          captureMode: pub.captureMode,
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
        if (!userActivated) return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
        return { ok: true, ...(await tabImport.listJobTabs(sender?.tab?.id || 0)) };
      }
      case 'bridge:scanTabJobs': {
        if (!userActivated) return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
        return { ok: true, ...(await tabImport.scanTabJobs(message.tabId, sender?.tab?.id || 0)) };
      }
      case 'bridge:importJobs': {
        if (!userActivated) return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
        return {
          ok: true,
          ...(await tabImport.importJobs(message.jobs, { evidence: 'tab-import' })),
        };
      }
      case 'bridge:setCaptureMode': {
        if (!userActivated) return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
        const { captureMode, opened } = await capture.setMode(message.mode);
        return { ok: true, captureMode, ...(opened ? { opened } : {}) };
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
            return savePendingHandoff(payload, windowId).catch(() => {});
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
        if (message.enabled === true) await connection.requireAcceptedToken();
        if (message.enabled === true && !userActivated) {
          // Without a fresh click, turning on is only ever a no-op on a runner already on.
          const [state, cachedBoot] = await Promise.all([
            aiApplyRunner.getState(),
            readBootstrapCache(),
          ]);
          if (state?.enabled !== true) {
            return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
          }
          return { ok: true, ...bridgeAiApplyFields(state, cachedBoot) };
        }
        const [aiApply, cachedBoot] = await Promise.all([
          aiApplyRunner.setEnabled(message.enabled === true),
          readBootstrapCache(),
        ]);
        return { ok: true, ...bridgeAiApplyFields(aiApply, cachedBoot) };
      }
      case 'bridge:runAiApplyNow': {
        await connection.requireAcceptedToken();
        // runNow() may turn a disabled runner on only with the click's gesture; the
        // check happens inside runNow so a concurrent "off" cannot be undone.
        const aiApply = await aiApplyRunner.runNow({ mayEnable: userActivated });
        if (!aiApply) return { ok: false, error: BRIDGE_USER_ACTIVATION_REQUIRED };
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
  };
}
