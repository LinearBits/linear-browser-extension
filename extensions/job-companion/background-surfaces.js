import {
  boundedText,
  escapeOmniboxXml,
  samePageSiteUrls,
} from './background-helpers.js';
import { AI_APPLY_RUN_ID, aiApplyIsJobBoardUrl } from './ai-apply-helpers.js';
import { messageOverlay } from './background-overlay-state.js';
import { SAVE_TEMPLATE_MENU } from './background-templates.js';
import { createBridgeHandler } from './background-bridge.js';
import { plainError } from './background-auth.js';

export function createSurfaceHandlers(deps) {
  const {
    extensionApi,
    getCachedAppBase,
    getAiApplyRunner,
    getSettings,
    extractFromTab,
    readOverlayState,
    capture,
    upsertFromPopup,
    importAndAiApply,
    runAutofill,
    undoAutofill,
    batchStatusLookup,
    readFeedCards,
    suggestFieldAnswer,
    readOverlayPrefs,
    writeOverlayPrefs,
    clipContact,
    toggleHighlightInActiveTab,
    listApplicationsForSearch,
    exportApplicationData,
    getActiveTab,
    savePendingHandoff,
    toolkit,
  } = deps;

  const handleBridgeMessage = createBridgeHandler(deps);

  async function handleOverlayMessage(message, sender) {
    const tabId = sender?.tab?.id;
    if (!tabId) return { ok: false, error: 'Missing sender tab.' };
    switch (message.action) {
      case 'overlay:getState': case 'overlay:checkForm':
        return readOverlayState(tabId, sender.tab.url, message.auto === true ? sender.tab : null, message);
      case 'overlay:addJob':
      case 'overlay:undoCapture':
      case 'overlay:joinJob':
      case 'overlay:saveSeparate':
        return capture.handleOverlayAction(message.action, tabId, sender.tab.url, message.notice);
      case 'overlay:save': {
        const job = await extractFromTab(tabId, sender.tab.url);
        return { ok: true, ...(await upsertFromPopup(job, 'saved', 'overlay-pill', tabId)) };
      }
      case 'overlay:autofill': {
        const res = await runAutofill({ tabId });
        const left = (res.report?.remaining || []).filter((item) => item.required).length;
        return { ok: true, filled: res.count, remaining: left };
      }
      case 'overlay:undoAutofill':
        return { ok: true, ...(await undoAutofill({ tabId })) };
      case 'overlay:batchStatus': {
        if (message.auto === true && !(await capture.covers(sender.tab))) return { ok: true, statuses: {} };
        const urls = samePageSiteUrls(message.urls, sender.url || sender.tab.url);
        const cards = await readFeedCards(tabId, sender.tab.url);
        const statuses = await batchStatusLookup(urls, cards);
        const marks = await toolkit.boardVerdicts(urls, cards, statuses).catch(() => ({}));
        return { ok: true, statuses, marks };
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
          // Opened first: Chrome accepts it only straight after the click.
          const opened = extensionApi.sidePanel.open({ windowId });
          await Promise.all([opened, savePendingHandoff?.({ tab: 'job' }, windowId)]);
          return { ok: true };
        }
        return { ok: false, error: 'Side panel unavailable.' };
      }
      case 'overlay:snoozeDomain': {
        const domain = boundedText(message.domain, 120).toLowerCase();
        if (!domain) return { ok: false };
        const { snoozedDomains } = await writeOverlayPrefs({ snoozeDomain: domain });
        return { ok: true, snoozedDomains };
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
        extensionApi.contextMenus.create({
          id: SAVE_TEMPLATE_MENU,
          title: 'Save Selection as a Template',
          contexts: ['selection'],
        });
        toolkit.setupMenus();
      });
    } catch {
      // Ignore context menu initialization error
    }
  }

  async function sendOverlayToast(tabId, text, { done = true } = {}) {
    if (!tabId || !text) return;
    if (done && extensionApi.action?.setBadgeText) {
      try {
        // A tab that already shows its stage keeps it.
        if (await extensionApi.action.getBadgeText?.({ tabId })) throw new Error('in use');
        await Promise.resolve(extensionApi.action.setBadgeText({ tabId, text: '✓' }));
        setTimeout(() => {
          Promise.resolve(extensionApi.action?.setBadgeText?.({ tabId, text: '' })).catch(() => {});
        }, 2200);
      } catch {
        // The toast below says it all.
      }
    }
    await messageOverlay(extensionApi, tabId, { action: 'overlay:showToast', text });
  }

  function registerSurfaceListeners() {
    if (extensionApi.contextMenus?.onClicked?.addListener) {
      extensionApi.contextMenus.onClicked.addListener(async (info, tab) => {
        if (!tab?.id) return;
        try {
          if (info.menuItemId === 'linear-job-sidepanel') {
            // Opened first: Chrome accepts it only straight after the click.
            if (extensionApi.sidePanel?.open && tab.windowId) {
              await extensionApi.sidePanel.open({ windowId: tab.windowId });
            }
            return;
          }
          const handled = await toolkit.handleMenuClicked(info, tab);
          if (typeof handled === 'string') await sendOverlayToast(tab.id, handled, { done: false });
          if (handled) return;
          if (info.menuItemId === 'linear-job-save') {
            const job = await extractFromTab(tab.id, tab.url);
            if (job) {
              const saved = await upsertFromPopup(job, 'saved', 'context-menu', tab.id);
              const title = boundedText(job.title || 'Job', 60);
              await sendOverlayToast(
                tab.id,
                saved?.queued
                  ? `Saved "${title}" in this browser. It syncs automatically.`
                  : `Saved "${title}" to Linear Jobs.`,
              );
            } else {
              await sendOverlayToast(tab.id, 'No job posting was found on this page.', { done: false });
            }
          } else if (info.menuItemId === 'linear-job-fill') {
            const res = await runAutofill({ tabId: tab.id });
            await sendOverlayToast(
              tab.id,
              res?.count
                ? `Autofilled ${res.count} field${res.count === 1 ? '' : 's'} from your vault.`
                : 'No empty matching fields found.',
              { done: Boolean(res?.count) },
            );
          } else if (info.menuItemId === 'linear-job-highlight-jd') {
            const res = await toggleHighlightInActiveTab({ tabId: tab.id, tabUrl: tab.url });
            await sendOverlayToast(
              tab.id,
              res?.highlighted
                ? res.count
                  ? `Highlighted ${res.count} term${res.count === 1 ? '' : 's'} in the posting.`
                  : 'Highlighting skills in the posting.'
                : res?.cleared
                  ? 'Cleared skill highlights.'
                  : 'No skills to highlight on this page.',
              { done: res?.highlighted === true },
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
          await sendOverlayToast(tab.id, plainError(error), { done: false });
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
