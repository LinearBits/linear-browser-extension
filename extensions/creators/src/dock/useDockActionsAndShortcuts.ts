import { useCallback, useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import {
  HIGHLIGHT_COLORS,
  type RecordingTool,
  type RecordingToolsCommand,
} from '@linearbits/recording-tools';
import { toolForKey, type RecordingSize } from './catalog';
import { dispatchPrompterKey, pictureInPictureWindow } from '../prompterKeys';
import {
  PROMPTER_MENU_KEYS,
  pinningSupported,
  saveRetakes,
  type LayoutInfo,
  type MenuId,
  type RetakeMarker,
  type Send,
} from './dockPrimitives';
import type { DockActionResult } from './useCaptureLink';

interface UseDockActionsAndShortcutsArgs {
  menu: MenuId | null;
  setMenu: Dispatch<SetStateAction<MenuId | null>>;
  pinned: boolean;
  setPinned: Dispatch<SetStateAction<boolean>>;
  onTop: boolean;
  prompterOpen: boolean;
  prompterShown: boolean;
  size: RecordingSize;
  cleanDefault: boolean;
  retakes: RetakeMarker[];
  setRetakes: Dispatch<SetStateAction<RetakeMarker[]>>;
  setRemovedRetakes: Dispatch<SetStateAction<RetakeMarker[] | null>>;
  setLayoutInfo: Dispatch<SetStateAction<LayoutInfo | null>>;
  setArranging: Dispatch<SetStateAction<boolean>>;
  setDockEdge: Dispatch<SetStateAction<string>>;
  keyboardDriven: MutableRefObject<boolean>;
  send: Send;
  action: (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
  tell: (data: Record<string, unknown>) => void;
  select: (tool: RecordingTool) => void;
  toggleSlim: () => void;
  collapsedSize: () => { width: number; height: number };
  placeAt: (
    dock: { left: number; top: number; width: number; height: number },
    workArea?: { left: number; top: number; width: number; height: number },
  ) => void;
  flash: (message: string, hint?: boolean) => void;
}

/** Manages prompter bridge sync, window arrange, retake markers, and dock keyboard shortcuts. */
export function useDockActionsAndShortcuts({
  menu,
  setMenu,
  pinned,
  setPinned,
  onTop,
  prompterOpen,
  prompterShown,
  size,
  cleanDefault,
  retakes,
  setRetakes,
  setRemovedRetakes,
  setLayoutInfo,
  setArranging,
  setDockEdge,
  keyboardDriven,
  send,
  action,
  tell,
  select,
  toggleSlim,
  collapsedSize,
  placeAt,
  flash,
}: UseDockActionsAndShortcutsArgs) {
  const prompterKey = useCallback(
    (key: string) => {
      if (pinned) dispatchPrompterKey(key, [pictureInPictureWindow()]);
      else void action('prompter-key', { key });
    },
    [action, pinned],
  );

  const openPrompter = useCallback(() => {
    if (onTop && pinningSupported()) {
      if (prompterOpen) void action('close-prompter');
      setPinned(true);
    } else void action('open-prompter');
  }, [action, onTop, prompterOpen, setPinned]);

  const closePrompter = useCallback(() => {
    if (pinned) setPinned(false);
    else void action('close-prompter');
  }, [action, pinned, setPinned]);

  const onPinFailed = useCallback(
    (reason: 'unsupported' | 'blocked' | 'open-error') => {
      setPinned(false);
      void action('open-prompter');
      if (reason === 'blocked')
        flash('Chrome kept the prompter in its own window. Press Space here to pin it on top.');
    },
    [action, flash, setPinned],
  );

  // Chrome pins a window on top only from a click or key in this window.
  useEffect(() => {
    const ask = (at: unknown) => {
      if (typeof at !== 'number' || Date.now() - at > 15_000) return;
      void chrome.storage.session?.remove('capturePinAsk').catch(() => {});
      (document.activeElement as HTMLElement | null)?.blur?.();
      setMenu('prompter');
      flash('Press Space to open the prompter on top of every app.', true);
    };
    void chrome.storage.session
      ?.get('capturePinAsk')
      .then((saved) => ask(saved.capturePinAsk))
      .catch(() => {});
    const onChange = (changes: ChromeStorageChanges, area: string) => {
      if (area === 'session' && changes.capturePinAsk) ask(changes.capturePinAsk.newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [flash, setMenu]);

  // The service worker routes the global prompter shortcuts here while the prompter is pinned.
  useEffect(() => {
    tell({ prompterPinned: pinned });
    if (!pinned) return;
    const onMessage = (message: unknown) => {
      const data = message as { type?: unknown; key?: unknown };
      if (data?.type === 'capture-prompter-key' && typeof data.key === 'string')
        dispatchPrompterKey(data.key, [pictureInPictureWindow()]);
      else if (data?.type === 'capture-prompter-unpin') setPinned(false);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [pinned, setPinned, tell]);

  const arrange = useCallback(async () => {
    setArranging(true);
    try {
      const result = await action('arrange', { size, clean: cleanDefault, dock: collapsedSize() });
      if (result.ok) {
        const dockRect = result.dock as {
          left: number;
          top: number;
          width: number;
          height: number;
        };
        placeAt(dockRect, result.workArea as typeof dockRect | undefined);
        setLayoutInfo({
          viewport: result.viewport as LayoutInfo['viewport'],
          scale: Number(result.scale) || 1,
          cropTop: Number(result.cropTop) || 0,
          fitted: result.fitted !== false,
          clean: result.clean === true,
          reservedBelow: Number(result.reservedBelow) || 0,
        });
      }
    } finally {
      setArranging(false);
    }
  }, [action, cleanDefault, collapsedSize, placeAt, setArranging, setLayoutInfo, size]);

  const addRetake = useCallback(
    (type: 'retake' | 'good') => {
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      const item: RetakeMarker = {
        id: Date.now(),
        time,
        type,
        label: type === 'retake' ? `Retake at ${time}` : `Good take at ${time}`,
      };
      setRetakes((prev) => {
        const updated = [{ ...item, id: Math.max(item.id, (prev[0]?.id ?? 0) + 1) }, ...prev].slice(
          0,
          500,
        );
        saveRetakes(updated);
        return updated;
      });
      flash(
        type === 'retake' ? `🚩 Marked retake at ${time}` : `⭐ Marked good take at ${time}`,
        true,
      );
    },
    [flash, setRetakes],
  );

  const copyChapters = useCallback(async () => {
    if (retakes.length === 0) return;
    const text = retakes
      .slice()
      .reverse()
      .map((r) => `${r.time} ${r.type === 'good' ? '⭐' : '🚩'} ${r.label}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      flash('Copied marker timestamps to clipboard', true);
    } catch {
      flash('Clipboard unavailable. Focus the dock and try again.');
    }
  }, [retakes, flash]);

  const copyCsv = useCallback(async () => {
    if (retakes.length === 0) return;
    const header = 'Time,Type,Label\n';
    const cell = (text: string) => `"${text.replaceAll('"', '""')}"`;
    const rows = [...retakes]
      .reverse()
      .map((r) => [r.time, r.type, r.label].map(cell).join(','))
      .join('\n');
    try {
      await navigator.clipboard.writeText(header + rows);
      flash('Copied markers as CSV to clipboard', true);
    } catch {
      flash('Clipboard unavailable. Focus the dock and try again.');
    }
  }, [retakes, flash]);

  const clearRetakes = useCallback(() => {
    setRemovedRetakes(retakes);
    setRetakes([]);
    saveRetakes([]);
    flash('Cleared retake markers. Use Undo removal to restore them.', true);
  }, [flash, retakes, setRemovedRetakes, setRetakes]);

  const handleSnapEdge = useCallback(
    async (position: 'bottom-center' | 'top-center' | 'left' | 'right') => {
      setDockEdge(position);
      await action('snap-edge', { position, dock: collapsedSize() });
    },
    [action, collapsedSize, setDockEdge],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const eventTarget = event.target;
      if (
        eventTarget instanceof HTMLElement &&
        eventTarget.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        if (event.key === 'Escape') eventTarget.blur();
        return;
      }
      const key = event.key;
      const keyboardFocus =
        keyboardDriven.current &&
        eventTarget instanceof HTMLElement &&
        Boolean(eventTarget.closest('button, a, [role="button"]'));
      if (keyboardFocus && (key === ' ' || key === 'Enter')) return;
      if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'z') {
        event.preventDefault();
        send({ type: event.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (key === '`') {
        event.preventDefault();
        toggleSlim();
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        if (menu) setMenu(null);
        else select('pointer');
        return;
      }
      if (key === ' ') {
        event.preventDefault();
        if (prompterShown) prompterKey(' ');
        else openPrompter();
        return;
      }
      const prompterControl = menu === 'prompter' ? PROMPTER_MENU_KEYS[key] : undefined;
      if (prompterControl) {
        event.preventDefault();
        prompterKey(prompterControl);
        return;
      }
      if (/^[1-8]$/.test(key)) {
        send({ type: 'color', color: HIGHLIGHT_COLORS[Number(key) - 1]! });
        return;
      }
      const lower = key.toLowerCase();
      if (lower === 'r') {
        event.preventDefault();
        if (event.shiftKey) {
          addRetake('good');
          if (prompterShown) prompterKey('g');
        } else {
          addRetake('retake');
          if (prompterShown) prompterKey('r');
        }
        return;
      }
      const quick: Partial<Record<string, RecordingToolsCommand>> = {
        c: { type: 'clear' },
        u: { type: 'undo' },
        y: { type: 'redo' },
        '0': { type: 'reset-zoom' },
      };
      const command =
        lower === 'c' && event.shiftKey ? ({ type: 'reset-all' } as const) : quick[lower];
      if (command) {
        event.preventDefault();
        send(command);
        return;
      }
      const next = toolForKey(key);
      if (next) {
        event.preventDefault();
        select(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    addRetake,
    keyboardDriven,
    menu,
    openPrompter,
    prompterKey,
    prompterShown,
    select,
    send,
    setMenu,
    toggleSlim,
  ]);

  return {
    prompterKey,
    openPrompter,
    closePrompter,
    onPinFailed,
    arrange,
    addRetake,
    copyChapters,
    copyCsv,
    clearRetakes,
    handleSnapEdge,
  };
}
