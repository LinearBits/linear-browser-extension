import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  RecordingToolsCommand,
  RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import type { KitView, SessionView } from './deskTypes';

export interface DockTarget {
  tabId: number;
  windowId: number;
  title: string;
  host: string;
  path: string;
}

export interface CaptureLinkState {
  connected: boolean;
  target: DockTarget | null;
  snapshot: RecordingToolsSnapshot | null;
  prompterOpen: boolean;
  cleanWindow: boolean;
  /** A script studio is configured in Settings. */
  studio: boolean;
  /** The take clock and what was noted during this take. */
  session: SessionView | null;
  /** What the studio has switched on for the recorded page. */
  kit: KitView | null;
}

export interface DockActionResult {
  ok?: boolean;
  error?: string;
  [key: string]: unknown;
}

const INITIAL: CaptureLinkState = {
  connected: false,
  target: null,
  snapshot: null,
  prompterOpen: false,
  cleanWindow: false,
  studio: false,
  session: null,
  kit: null,
};

function isStateMessage(value: unknown): value is CaptureLinkState & { type: 'state' } {
  return Boolean(value) && (value as { type?: unknown }).type === 'state';
}

/**
 * The dock's live link to the service worker: page state is pushed over a long-lived port,
 * tool commands go back over it, and window actions use one-shot messages.
 */
export function useCaptureLink(onError: (message: string) => void) {
  const [state, setState] = useState<CaptureLinkState>(INITIAL);
  const port = useRef<ChromePort | null>(null);
  // Commands sent while the service worker restarts wait here and replay on reconnect.
  const pending = useRef<RecordingToolsCommand[]>([]);
  // Dock facts the service worker needs after a restart (the pinned prompter), re-sent on connect.
  const facts = useRef<Record<string, unknown>>({});
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Anything else the service worker says over the port, such as a camera frame asking for
  // the picture.
  const listeners = useRef(new Set<(message: unknown) => void>());

  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;
    const scheduleReconnect = () => {
      if (disposed || retry !== undefined) return;
      retry = window.setTimeout(() => {
        retry = undefined;
        connect();
      }, 250);
    };
    const markDisconnected = (connection: ChromePort) => {
      if (port.current !== connection) return;
      port.current = null;
      if (disposed) return;
      setState((current) => ({ ...current, connected: false }));
      scheduleReconnect();
    };
    const connect = () => {
      let next: ChromePort;
      try {
        next = chrome.runtime.connect({ name: 'capture-dock' });
      } catch {
        scheduleReconnect();
        return;
      }
      port.current = next;
      next.onMessage.addListener((message) => {
        if (port.current !== next) return;
        if (isStateMessage(message)) {
          setState({
            connected: true,
            target: message.target ?? null,
            snapshot: message.snapshot ?? null,
            prompterOpen: message.prompterOpen === true,
            cleanWindow: message.cleanWindow === true,
            studio: message.studio === true,
            session: message.session ?? null,
            kit: message.kit ?? null,
          });
        } else if ((message as { type?: unknown })?.type === 'error') {
          const error = (message as { error?: unknown }).error;
          if (typeof error === 'string') onErrorRef.current(error);
        } else for (const listener of listeners.current) listener(message);
      });
      next.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        markDisconnected(next);
      });
      try {
        while (pending.current.length) {
          next.postMessage({ type: 'command', command: pending.current[0] });
          pending.current.shift();
        }
        if (Object.keys(facts.current).length) next.postMessage({ type: 'facts', ...facts.current });
      } catch {
        markDisconnected(next);
        next.disconnect();
      }
    };
    connect();
    // MV3 workers idle out after ~30 s without events; a light ping keeps the link warm.
    const heartbeat = window.setInterval(() => {
      try {
        port.current?.postMessage({ type: 'ping' });
      } catch {
        // Disconnected: onDisconnect reconnects.
      }
    }, 20_000);
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      window.clearInterval(heartbeat);
      const connection = port.current;
      port.current = null;
      connection?.disconnect();
    };
  }, []);

  const send = useCallback((command: RecordingToolsCommand) => {
    const queue = () => {
      if (pending.current.length < 20) pending.current.push(command);
    };
    if (!port.current) {
      queue();
      return;
    }
    try {
      port.current.postMessage({ type: 'command', command });
    } catch {
      queue();
    }
  }, []);

  const tell = useCallback((next: Record<string, unknown>) => {
    facts.current = { ...facts.current, ...next };
    try {
      port.current?.postMessage({ type: 'facts', ...facts.current });
    } catch {
      // Re-sent when the port reconnects.
    }
  }, []);

  const action = useCallback(
    async (name: string, extra: Record<string, unknown> = {}): Promise<DockActionResult> => {
      try {
        const result = await chrome.runtime.sendMessage<DockActionResult>({
          type: 'capture-dock-action',
          action: name,
          ...extra,
        });
        if (result && result.ok === false && result.error) onErrorRef.current(result.error);
        return result ?? { ok: false };
      } catch {
        onErrorRef.current('Chrome could not finish that. Try again.');
        return { ok: false };
      }
    },
    [],
  );

  const listen = useCallback((listener: (message: unknown) => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  return { ...state, send, action, tell, listen };
}
