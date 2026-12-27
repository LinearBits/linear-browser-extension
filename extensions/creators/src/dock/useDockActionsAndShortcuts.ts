import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import { HIGHLIGHT_COLORS, type RecordingTool } from '@linearbits/recording-tools';
import { DOCK_EDGES, toolForKey, type DockEdge, type RecordingSize, type MenuId } from './catalog';
import { dispatchPrompterKey, pictureInPictureWindow } from '../prompterKeys';
import {
  pinningSupported,
  saveRetakes,
  type LayoutInfo,
  type RetakeMarker,
  type Send,
} from './dockPrimitives';
import { DOCK_KEYS, MENU_KEYS, PAGE_MENUS, eventKey } from './shortcuts';
import type { MicController } from './dockTrayTypes';
import type { DockActionResult } from './useCaptureLink';
import type { Desk } from './useDesk';
import type { Rect } from './useDockWindow';
import type { ArrangeAs } from './useSetups';

interface UseDockActionsAndShortcutsArgs {
  menu: MenuId | null;
  trayRef: RefObject<HTMLElement | null>;
  toggleMenu: (id: MenuId) => void;
  linked: boolean;
  mic: MicController;
  dockEdge: DockEdge;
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
  setDockEdge: Dispatch<SetStateAction<DockEdge>>;
  keyboardDriven: MutableRefObject<boolean>;
  send: Send;
  action: (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
  tell: (data: Record<string, unknown>) => void;
  select: (tool: RecordingTool) => void;
  toggleSlim: () => void;
  collapsedSize: () => { width: number; height: number };
  placeAt: (dock: Rect, workArea?: Rect) => void;
  flash: (message: string, hint?: boolean) => void;
  desk: Desk;
  resetAll: () => Promise<void>;
}

const RANGE_KEYS = /^(Arrow|Home$|End$|Page)/;

/** Typing belongs to a text field; a slider or color input keeps only the keys that drive it. */
function ownsKey(target: HTMLElement, event: KeyboardEvent): boolean {
  const field = target.closest('input, textarea, select, [contenteditable="true"]');
  if (!(field instanceof HTMLInputElement)) return Boolean(field);
  if (field.type === 'range') return RANGE_KEYS.test(event.key) && !event.shiftKey;
  if (field.type === 'color') return event.key === ' ' || event.key === 'Enter';
  return true;
}

/** Manages prompter bridge sync, window arrange, retake markers, and dock keyboard shortcuts. */
export function useDockActionsAndShortcuts({
  menu,
  trayRef,
  toggleMenu,
  linked,
  mic,
  dockEdge,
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
  desk,
  resetAll,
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

  const arrangeAs = useCallback(
    async (as: ArrangeAs) => {
      setArranging(true);
      try {
        const result = await action('arrange', { ...as, dock: collapsedSize() });
        if (result.ok) {
          placeAt(result.dock as Rect, result.workArea as Rect | undefined);
          setLayoutInfo({
            viewport: result.viewport as LayoutInfo['viewport'],
            scale: Number(result.scale) || 1,
            cropTop: Number(result.cropTop) || 0,
            fitted: result.fitted !== false,
            clean: result.clean === true,
            reservedBelow: Number(result.reservedBelow) || 0,
          });
        }
        return result.ok === true;
      } finally {
        setArranging(false);
      }
    },
    [action, collapsedSize, placeAt, setArranging, setLayoutInfo],
  );

  const arrange = useCallback(
    async () => void (await arrangeAs({ size, clean: cleanDefault, position: dockEdge })),
    [arrangeAs, cleanDefault, dockEdge, size],
  );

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
      // The same moment on the take clock, so it lines up with the chapters and pages.
      void action('session:mark', { kind: type, label: item.label });
      flash(
        type === 'retake' ? `🚩 Marked retake at ${time}` : `⭐ Marked good take at ${time}`,
        true,
      );
    },
    [action, flash, setRetakes],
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
    (edge: DockEdge) => {
      // The bar turns with its edge, so it is measured after it re-renders.
      flushSync(() => setDockEdge(edge));
      return action('snap-edge', { position: edge, dock: collapsedSize() }).then((result) => {
        if (result.ok) placeAt(result.dock as Rect, result.workArea as Rect);
      });
    },
    [action, collapsedSize, placeAt, setDockEdge],
  );

  /** Shortcuts that work anywhere in the dock. An open menu's own cells win over these. */
  const runShortcut = (key: string): boolean => {
    if (/^[1-8]$/.test(key)) {
      send({ type: 'color', color: HIGHLIGHT_COLORS[Number(key) - 1]! });
      return true;
    }
    const opened = (Object.keys(MENU_KEYS) as MenuId[]).find((id) => MENU_KEYS[id] === key);
    if (opened) {
      if (PAGE_MENUS.has(opened) && !linked) flash('Open a web page to draw on it.');
      else toggleMenu(opened);
      return true;
    }
    const edge = DOCK_EDGES.find(([, , shortcut]) => shortcut === key)?.[0];
    if (edge) {
      void handleSnapEdge(edge);
      return true;
    }
    const mark = (type: 'retake' | 'good') => {
      addRetake(type);
      if (prompterShown) prompterKey(type === 'good' ? 'g' : 'r');
    };
    const commands: Partial<Record<string, () => void>> = {
      u: () => send({ type: 'undo' }),
      y: () => send({ type: 'redo' }),
      0: () => send({ type: 'reset-zoom' }),
      [DOCK_KEYS.clear]: () => send({ type: 'clear' }),
      [DOCK_KEYS.reset]: () => void resetAll(),
      [DOCK_KEYS.clock]: () => void desk.toggleClock(),
      [DOCK_KEYS.chapter]: () => void desk.markChapter(),
      [DOCK_KEYS.runNext]: () => void desk.runGo('next'),
      [DOCK_KEYS.runPrev]: () => void desk.runGo('prev'),
      [DOCK_KEYS.snapshot]: () => send({ type: 'request-snapshot' }),
      [DOCK_KEYS.retake]: () => mark('retake'),
      [DOCK_KEYS.good]: () => mark('good'),
      [DOCK_KEYS.prompter]: prompterShown ? closePrompter : openPrompter,
      [DOCK_KEYS.page]: () => void action(linked ? 'focus-target' : 'open-site'),
      [DOCK_KEYS.arrange]: () => {
        if (linked) void arrange();
        else flash('Open a web page to arrange.');
      },
      [DOCK_KEYS.mic]: () => {
        if (mic.active) mic.stopMic();
        else if (!mic.starting) void mic.startMic();
      },
      [DOCK_KEYS.mute]: mic.toggleMute,
      [DOCK_KEYS.settings]: () => void action('open-options'),
      [DOCK_KEYS.slim]: toggleSlim,
    };
    const command = commands[key];
    if (command) {
      command();
      return true;
    }
    const tool = toolForKey(key);
    if (tool) select(tool);
    return Boolean(tool);
  };

  const onShortcut = (event: KeyboardEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    // Search opens and closes from anywhere, its own field included.
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      toggleMenu('palette');
      return;
    }
    if (target && ownsKey(target, event)) {
      if (event.key === 'Escape') target.blur();
      return;
    }
    const focusedControl = keyboardDriven.current && target?.closest('button, a, [role="button"]');
    if (focusedControl && (event.key === ' ' || event.key === 'Enter')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      send({ type: event.shiftKey ? 'redo' : 'undo' });
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const key = eventKey(event);
    if (key === 'Escape') {
      event.preventDefault();
      flash('');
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
    const control = menu
      ? trayRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
      : null;
    if (control) {
      event.preventDefault();
      if (control instanceof HTMLInputElement) {
        control.focus();
        if (control.type === 'color') control.click();
        else if (control.type === 'text') control.select();
      } else if (control instanceof HTMLTextAreaElement) control.focus();
      else control.click();
      return;
    }
    if (runShortcut(key)) event.preventDefault();
  };
  const onShortcutRef = useRef(onShortcut);
  onShortcutRef.current = onShortcut;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => onShortcutRef.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return {
    prompterKey,
    openPrompter,
    closePrompter,
    onPinFailed,
    arrange,
    arrangeAs,
    addRetake,
    copyChapters,
    copyCsv,
    clearRetakes,
    handleSnapEdge,
  };
}
