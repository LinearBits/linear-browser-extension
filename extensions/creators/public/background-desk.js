import { createKitHandlers } from './background-kit.js';
import { createSessionHandlers } from './background-session.js';

/**
 * The session (take clock, pages shown, chapters, run sheet) and the page kit (camera bubble,
 * captions, cards) behind one small surface, so the service worker entry only routes to it.
 */
export function createDesk({ targetTab, dockOpen, snapshots, docks, broadcast }) {
  let kit = null;
  const session = createSessionHandlers({
    targetTab,
    dockOpen,
    broadcast: () => {
      broadcast();
      void kit?.onSessionChange().catch(() => {});
    },
  });
  const tellDock = (message) => {
    for (const port of docks) {
      try {
        port.postMessage(message);
      } catch {
        // That dock is closing.
      }
    }
  };
  kit = createKitHandlers({
    targetTab,
    dockOpen,
    session,
    colorOf: (tabId) => snapshots.get(tabId)?.color,
    tellDock,
    broadcast,
  });

  return {
    handles: (action) => typeof action === 'string' && /^(session|run|history|kit):/.test(action),
    action: (message) =>
      message.action.startsWith('kit:') ? kit.kitAction(message) : session.sessionAction(message),
    onEvent: kit.onEvent,
    async state() {
      const [sessionView, kitView] = await Promise.all([session.view(), kit.view()]);
      return { session: sessionView, kit: kitView };
    },
    /** The page in front changed, moved to a new address, or finished loading. */
    onTarget(tab) {
      void session.noteTarget(tab).catch(() => {});
      void kit.onTargetReady().catch(() => {});
    },
    onLoading: kit.reloaded,
    onRemoved: kit.forget,
    onDockClosed: () => Promise.all([kit.release(), session.onDockClosed()]),
  };
}
