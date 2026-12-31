import {
  SCRIPT_PREFIX,
  SELECTED_KEY,
  captureSourceKey,
  mergeCaptureImport,
  normalizeCaptureTransfer,
} from './captureImport.js';
import { isStudioPage, recordingUrl, studioUrl } from './capture-hosts.js';
import { DOCK_PAGE, PROMPTER_PAGE, fromPage, validId } from './background-snapshot.js';

const PROMPTER_PATCH_KEYS = new Set([
  'title',
  'transcript',
  'blocks',
  'bookmarks',
  'retakes',
  'points',
]);

export function createStudioHandlers({ showPrompter, lastNormalWindowId }) {
  let importQueue = Promise.resolve();
  function serialImport(task) {
    const run = importQueue.then(task, task);
    importQueue = run.catch(() => {});
    return run;
  }

  async function showWorkspace() {
    const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
    const destination = studioUrl(savedUrl);
    if (!destination) {
      await chrome.runtime.openOptionsPage();
      return;
    }
    const { captureWorkspaceTabId } = await chrome.storage.session.get('captureWorkspaceTabId');
    if (Number.isInteger(captureWorkspaceTabId)) {
      try {
        const tab = await chrome.tabs.get(captureWorkspaceTabId);
        if (studioUrl(tab.url) === destination && isStudioPage(new URL(tab.url))) {
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
          return;
        }
      } catch {
        // The previous Studio tab was closed.
      }
    }
    const windowId = await lastNormalWindowId();
    const tab = await chrome.tabs.create({ url: destination, ...(windowId ? { windowId } : {}) });
    await chrome.storage.session.set({ captureWorkspaceTabId: tab.id });
    if (windowId) await chrome.windows.update(windowId, { focused: true });
  }

  async function configuredStudioSender(sender) {
    if (typeof sender?.url !== 'string') return null;
    const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
    const configured = studioUrl(savedUrl);
    const source = recordingUrl(sender.url);
    if (!configured || !source) return null;
    return source.origin === new URL(configured).origin && isStudioPage(source) ? source : null;
  }

  async function savePrompterScript(message, sender) {
    if (!fromPage(sender, PROMPTER_PAGE) && !fromPage(sender, DOCK_PAGE)) return { ok: false };
    const script = message?.script;
    if (!script || typeof script !== 'object' || !validId(script.id)) return { ok: false };
    const patch =
      message.patch && typeof message.patch === 'object'
        ? Object.fromEntries(
            Object.entries(message.patch).filter(([key]) => PROMPTER_PATCH_KEYS.has(key)),
          )
        : null;
    try {
      const merged = await serialImport(async () => {
        const key = `${SCRIPT_PREFIX}${script.id}`;
        const { [key]: existing } = await chrome.storage.local.get(key);
        let next;
        if (existing && typeof existing === 'object' && patch && Object.keys(patch).length > 0) {
          const previousTime = Date.parse(existing.updatedAt);
          const incomingTime = Date.parse(script.updatedAt);
          const updatedAt = new Date(
            Math.max(
              Date.now(),
              Number.isFinite(previousTime) ? previousTime + 1 : 0,
              Number.isFinite(incomingTime) ? incomingTime : 0,
            ),
          ).toISOString();
          next = { ...existing, ...patch, id: script.id, updatedAt };
        } else if (
          existing &&
          typeof existing === 'object' &&
          existing.source?.key &&
          script.source?.key === existing.source.key &&
          typeof existing.source.importedAt === 'string' &&
          typeof script.source.importedAt === 'string' &&
          existing.source.importedAt > script.source.importedAt
        ) {
          // Keep newer Studio import transcript/title/metadata while preserving prompter notes.
          const previousTime = Date.parse(existing.updatedAt);
          const updatedAt = new Date(
            Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0),
          ).toISOString();
          next = {
            ...existing,
            bookmarks: Array.isArray(script.bookmarks) ? script.bookmarks : existing.bookmarks,
            retakes: Array.isArray(script.retakes) ? script.retakes : existing.retakes,
            updatedAt,
          };
        } else {
          next = script;
        }
        await chrome.storage.local.set({ [key]: next });
        return next;
      });
      return { ok: true, script: merged };
    } catch {
      return { ok: false, error: 'Chrome could not save your notes.' };
    }
  }

  async function importStudioScript(message, sender) {
    try {
      if (typeof sender.tab?.id !== 'number')
        return { ok: false, error: 'Open this script from LinearBits Studio.' };
      const senderUrl = await configuredStudioSender(sender);
      if (!senderUrl)
        return { ok: false, error: 'This page is not the configured LinearBits Studio.' };
      const transfer = normalizeCaptureTransfer(message.payload, senderUrl.origin);
      if (!transfer) return { ok: false, error: 'This script is empty or too large to import.' };
      // The Video Studio's root page sends too; '' would fail the prompter's source check.
      transfer.source.studioPath = senderUrl.pathname.replace(/\/+$/, '') || '/';
      const action = await serialImport(async () => {
        const saved = await chrome.storage.local.get(null);
        const sourceKey = captureSourceKey(transfer.source);
        const existing = Object.entries(saved)
          .filter(([key]) => key.startsWith(SCRIPT_PREFIX))
          .map(([, value]) => value)
          .find((script) => script?.source?.key === sourceKey);
        const id = existing?.id || crypto.randomUUID();
        const script = mergeCaptureImport(existing, transfer, id, new Date().toISOString());
        await chrome.storage.local.set({ [`${SCRIPT_PREFIX}${id}`]: script, [SELECTED_KEY]: id });
        return existing ? 'updated' : 'imported';
      });
      // The script is saved by now; a prompter window that fails to open does not undo that.
      if (message.openPrompter === true) await showPrompter().catch(() => {});
      return { ok: true, action };
    } catch {
      return { ok: false, error: 'Chrome could not import this script. Check extension storage.' };
    }
  }

  async function readPrompterNotes(message, sender) {
    try {
      const source = await configuredStudioSender(sender);
      if (!source || ![message.accountId, message.scriptId, message.versionId].every(validId))
        return { ok: false };
      const saved = await chrome.storage.local.get(null);
      const script = Object.entries(saved)
        .filter(([key]) => key.startsWith(SCRIPT_PREFIX))
        .map(([, value]) => value)
        .find(
          (item) =>
            item?.source?.origin === source.origin &&
            item.source.accountId === message.accountId &&
            item.source.scriptId === message.scriptId &&
            item.source.versionId === message.versionId,
        );
      if (!script) return { ok: false };
      return {
        ok: true,
        bookmarks: Array.isArray(script.bookmarks) ? script.bookmarks.slice(0, 500) : [],
        retakes: Array.isArray(script.retakes) ? script.retakes.slice(0, 500) : [],
      };
    } catch {
      return { ok: false };
    }
  }

  async function notifyStudioNotes(source, sender) {
    // The pinned prompter runs in the dock's Picture-in-Picture window, so it sends as the dock.
    if (!fromPage(sender, PROMPTER_PAGE) && !fromPage(sender, DOCK_PAGE)) return { ok: false };
    const { studioUrl: savedUrl } = await chrome.storage.local.get('studioUrl');
    const configured = studioUrl(savedUrl);
    if (
      !configured ||
      source?.origin !== new URL(configured).origin ||
      ![source.accountId, source.scriptId, source.versionId].every(validId)
    )
      return { ok: false };
    const sourceUrl = new URL(source.origin);
    // Chrome match patterns forbid explicit ports and bracketed IPv6 literals.
    const hostPattern = sourceUrl.hostname.includes(':') ? '*' : sourceUrl.hostname;
    const tabs = await chrome.tabs.query({ url: `${sourceUrl.protocol}//${hostPattern}/*` });
    await Promise.all(
      tabs
        .filter((tab) => {
          const url = recordingUrl(tab.url);
          return url?.origin === source.origin && isStudioPage(url);
        })
        .map((tab) =>
          chrome.tabs
            .sendMessage(tab.id, {
              type: 'capture-notes-updated',
              accountId: source.accountId,
              scriptId: source.scriptId,
              versionId: source.versionId,
            })
            .catch(() => {}),
        ),
    );
    return { ok: true };
  }

  async function readLocalDrafts(sender) {
    try {
      if (!(await configuredStudioSender(sender))) return { ok: false };
      const saved = await chrome.storage.local.get(null);
      const drafts = [];
      let total = 0;
      for (const [key, value] of Object.entries(saved)) {
        if (
          !key.startsWith(SCRIPT_PREFIX) ||
          value?.source ||
          typeof value?.id !== 'string' ||
          typeof value?.title !== 'string' ||
          typeof value?.transcript !== 'string'
        )
          continue;
        const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
        if (bytes > 1_000_000 || total + bytes > 4_000_000) continue;
        total += bytes;
        drafts.push(value);
        if (drafts.length === 100) break;
      }
      return { ok: true, drafts };
    } catch {
      return { ok: false };
    }
  }

  return {
    showWorkspace,
    configuredStudioSender,
    savePrompterScript,
    importStudioScript,
    readPrompterNotes,
    notifyStudioNotes,
    readLocalDrafts,
  };
}
