import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clockLabel,
  type KitPart,
  type KitPrefs,
  type KitView,
  type PageCheck,
  type SessionDetail,
  type SessionView,
} from './deskTypes';
import type { DockActionResult } from './useCaptureLink';

type Action = (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;

interface PrefsPatch {
  card?: Partial<KitPrefs['card']>;
  pop?: string;
  typewriter?: Partial<KitPrefs['typewriter']>;
}

/**
 * The session and the page kit as the dock uses them: the running clock, the lists a menu shows
 * (read again whenever the service worker says they changed), and the few actions with a reply
 * worth telling the creator about.
 */
export function useDesk({
  session,
  kit,
  action,
  flash,
  watching,
}: {
  session: SessionView | null;
  kit: KitView | null;
  action: Action;
  flash: (message: string, hint?: boolean) => void;
  /** A menu that shows the lists is open. */
  watching: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const running = session?.running === true;
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running, session?.asOf]);
  const elapsed = session ? session.elapsed + (running ? Math.max(0, now - session.asOf) : 0) : 0;

  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [prefs, setPrefs] = useState<KitPrefs | null>(null);
  const rev = session?.rev;
  const refresh = useCallback(async () => {
    const result = await action('session:read');
    if (result.ok) setDetail(result as unknown as SessionDetail);
  }, [action]);
  useEffect(() => {
    if (watching) void refresh();
  }, [refresh, rev, watching]);
  useEffect(() => {
    if (!watching || prefs) return;
    void action('kit:read').then((result) => {
      if (result.ok && result.prefs) setPrefs(result.prefs as KitPrefs);
    });
  }, [action, prefs, watching]);

  const copy = useCallback(
    async (text: string, what: string) => {
      if (!text) {
        flash(`Nothing to copy yet: ${what} is empty.`);
        return false;
      }
      try {
        await navigator.clipboard.writeText(text);
        flash(`Copied ${what}.`, true);
        return true;
      } catch {
        flash('Clipboard unavailable. Focus the dock and try again.');
        return false;
      }
    },
    [flash],
  );

  const toggleClock = useCallback(async () => {
    const result = await action('session:toggle');
    if (result.ok) flash(result.running ? 'Take clock running.' : 'Take clock paused.', true);
  }, [action, flash]);

  const markChapter = useCallback(
    async (label = '') => {
      const result = await action('session:mark', { kind: 'chapter', label });
      if (!result.ok) return;
      // A mark made with the clock stopped lands on the time the clock stopped at.
      if (result.running) flash(`Chapter “${String(result.label)}” marked.`, true);
      else
        flash(
          `Chapter marked at ${clockLabel(Number(result.at) || 0)}, but the take clock is stopped. Press . to start it.`,
        );
    },
    [action, flash],
  );

  const finish = useCallback(async () => {
    const result = await action('session:finish');
    if (result.ok)
      flash(
        result.saved
          ? 'Session saved to History. A new one is ready.'
          : 'Nothing to save yet. A new session is ready.',
        true,
      );
  }, [action, flash]);

  const runGo = useCallback(
    async (to: 'next' | 'prev' | number) => {
      const result = await action('run:go', { to });
      if (result.ok)
        flash(
          result.cue ? `${String(result.title)} · ${String(result.cue)}` : String(result.title),
          true,
        );
    },
    [action, flash],
  );

  const setKit = useCallback(
    (part: KitPart, value: unknown) => action('kit:set', { part, value }),
    [action],
  );

  // Text typed in the dock is saved a moment after the last key, not on every one.
  const saveTimer = useRef(0);
  const pending = useRef<PrefsPatch>({});
  const actionRef = useRef(action);
  actionRef.current = action;
  const flushPrefs = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length) await actionRef.current('kit:prefs', { ...patch });
  }, []);
  useEffect(() => {
    // Closing the window never unmounts, so the last words typed are sent from here.
    const onHide = () => void flushPrefs();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      void flushPrefs();
    };
  }, [flushPrefs]);
  const savePrefs = useCallback(
    (patch: PrefsPatch) => {
      setPrefs((current) =>
        current
          ? {
              card: { ...current.card, ...patch.card },
              pop: patch.pop ?? current.pop,
              typewriter: { ...current.typewriter, ...patch.typewriter },
            }
          : current,
      );
      const queued = pending.current;
      const pop = patch.pop ?? queued.pop;
      pending.current = {
        ...(patch.card || queued.card ? { card: { ...queued.card, ...patch.card } } : {}),
        ...(pop !== undefined ? { pop } : {}),
        ...(patch.typewriter || queued.typewriter
          ? { typewriter: { ...queued.typewriter, ...patch.typewriter } }
          : {}),
      };
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flushPrefs(), 350);
    },
    [flushPrefs],
  );

  const check = useCallback(async (): Promise<PageCheck | null> => {
    const result = await action('kit:check');
    return result.ok ? (result as unknown as PageCheck) : null;
  }, [action]);

  return {
    session,
    kit,
    elapsed,
    detail,
    prefs,
    refresh,
    copy,
    toggleClock,
    markChapter,
    finish,
    runGo,
    setKit,
    savePrefs,
    flushPrefs,
    check,
  };
}

export type Desk = ReturnType<typeof useDesk>;
