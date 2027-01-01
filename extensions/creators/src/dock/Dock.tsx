import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { HIGHLIGHT_COLORS, type RecordingTool } from '@linearbits/recording-tools';
import {
  DEFAULT_DOCK_EDGE,
  RECORDING_SIZES,
  groupOf,
  isVerticalEdge,
  type DockEdge,
  type RecordingSize,
  type MenuId,
} from './catalog';
import { DockBars } from './DockBars';
import { DockTrayContent, getMenuTitle } from './DockTrays';
import {
  GROUP_TOOLS_KEY,
  SLIM_KEY,
  readGroupTools,
  readSavedRetakes,
  readSlim,
  type LayoutInfo,
  type RetakeMarker,
} from './dockPrimitives';
import { usePrompterView } from '../prompterView';
import { useCaptureLink } from './useCaptureLink';
import { useDesk } from './useDesk';
import { useDockCamera } from './useDockCamera';
import { useDockCaptions } from './useDockCaptions';
import { useDockActionsAndShortcuts } from './useDockActionsAndShortcuts';
import { useDockMicrophone } from './useDockMicrophone';
import { useDockWindow } from './useDockWindow';
import { useSetups } from './useSetups';

export type { RetakeMarker } from './dockPrimitives';

// The teleprompter is heavy; it loads on first use (and is warmed right after the dock opens).
const loadPinnedPrompter = () => import('./PinnedPrompter');
const PinnedPrompter = lazy(loadPinnedPrompter);

export function Dock({ initialEdge = DEFAULT_DOCK_EDGE }: { initialEdge?: DockEdge }) {
  const [notice, setNotice] = useState('');
  const [noticeHint, setNoticeHint] = useState(false);
  const noticeTimer = useRef(0);
  /** A problem by default; `hint` for a next step to take, shown calmly. */
  const flash = useCallback((message: string, hint = false) => {
    setNotice(message);
    setNoticeHint(hint);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 6000);
  }, []);
  const link = useCaptureLink(flash);
  const { snapshot, target, connected, prompterOpen, cleanWindow, studio, send, action, tell } =
    link;
  const { session, kit } = link;
  // Chrome keeps one window above every app; by default the prompter gets it (Picture-in-Picture).
  const [pinned, setPinned] = useState(false);
  const [onTop, setOnTop] = useState(true);
  const prompterShown = prompterOpen || pinned;
  const { view: prompterView } = usePrompterView();
  // Slim: the dock folds to link status, the current tool, undo, clear and the prompter.
  const [slim, setSlim] = useState(readSlim);
  const lastTool = useRef<RecordingTool>('highlight');
  const toggleSlim = useCallback(() => {
    setMenu(null);
    setSlim((value) => {
      try {
        localStorage.setItem(SLIM_KEY, String(!value));
      } catch {
        // Remembering the fold is a convenience only.
      }
      return !value;
    });
  }, []);
  const [menu, setMenu] = useState<MenuId | null>(null);
  const [groupTools, setGroupTools] = useState(readGroupTools);
  const [darkness, setDarkness] = useState(68);
  const [callout, setCallout] = useState('Key invariant');
  const [size, setSize] = useState<RecordingSize>('fit');
  const [cleanDefault, setCleanDefault] = useState(true);
  const [layoutInfo, setLayoutInfo] = useState<LayoutInfo | null>(null);
  const [arranging, setArranging] = useState(false);
  const [dockEdge, setDockEdge] = useState(initialEdge);
  const [retakes, setRetakes] = useState<RetakeMarker[]>(readSavedRetakes);
  const [removedRetakes, setRemovedRetakes] = useState<RetakeMarker[] | null>(null);
  const [lowerThirdTitle, setLowerThirdTitle] = useState('Presenter Name');
  const [lowerThirdSubtitle, setLowerThirdSubtitle] = useState('Senior Systems Engineer');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL · DRAFT');
  const mic = useDockMicrophone(flash);
  const shellRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const menuOpener = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const linked = connected && Boolean(target);
  const tool = snapshot?.tool;
  const desk = useDesk({
    session,
    kit,
    action,
    flash,
    watching: menu === 'session' || menu === 'studio' || menu === 'palette',
  });
  const captions = useDockCaptions({ on: linked && kit?.captions.on === true, action });
  // No page, no bubble: the camera is released rather than left on with nothing to show.
  const camera = useDockCamera({
    on: linked && kit?.camera.on === true,
    action,
    listen: link.listen,
  });
  /** Clear everything: the page's own effects, and whatever the studio put on it. */
  const resetAll = useCallback(async () => {
    send({ type: 'reset-all' });
    await action('kit:reset');
  }, [action, send]);

  const { direction, placeAt, collapsedSize } = useDockWindow(
    shellRef,
    mainRef,
    menu !== null || notice !== '',
    (rect) => void action('make-room', { rect, position: dockEdge }),
    dockEdge,
  );

  useEffect(() => {
    let active = true;
    void chrome.storage.local
      .get(['captureRecordingSize', 'captureCleanDefault'])
      .then((saved) => {
        if (!active) return;
        if (RECORDING_SIZES.some(([id]) => id === saved.captureRecordingSize))
          setSize(saved.captureRecordingSize as RecordingSize);
        if (typeof saved.captureCleanDefault === 'boolean')
          setCleanDefault(saved.captureCleanDefault);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (snapshot?.lowerThirdTitle) setLowerThirdTitle(snapshot.lowerThirdTitle);
    if (snapshot?.lowerThirdSubtitle) setLowerThirdSubtitle(snapshot.lowerThirdSubtitle);
    if (snapshot?.watermarkText) setWatermarkText(snapshot.watermarkText);
  }, [snapshot?.lowerThirdTitle, snapshot?.lowerThirdSubtitle, snapshot?.watermarkText]);

  useEffect(() => {
    document.title = target ? `LinearBits dock · ${target.host}` : 'LinearBits dock';
  }, [target]);

  const select = useCallback(
    (next: RecordingTool) => {
      if (next !== 'pointer') lastTool.current = next;
      send({ type: 'select', tool: next });
      const group = groupOf(next);
      if (group) {
        setGroupTools((current) => {
          const updated = { ...current, [group]: next };
          try {
            localStorage.setItem(GROUP_TOOLS_KEY, JSON.stringify(updated));
          } catch {
            // Remembering the last tool is a convenience only.
          }
          return updated;
        });
      }
    },
    [send],
  );

  // Remember a tool picked anywhere (page keys, the site prompter) as its group's default.
  useEffect(() => {
    const group = groupOf(tool);
    if (!group || !tool) return;
    if (tool !== 'pointer') lastTool.current = tool;
    setGroupTools((current) => {
      if (current[group] === tool) return current;
      const updated = { ...current, [group]: tool };
      try {
        localStorage.setItem(GROUP_TOOLS_KEY, JSON.stringify(updated));
      } catch {
        // Remembering the last tool is a convenience only.
      }
      return updated;
    });
  }, [tool]);

  const pickAndClose = useCallback(
    (next: RecordingTool) => {
      select(next);
      setMenu(null);
    },
    [select],
  );

  // Who drove the last interaction. Dock buttons never take focus from a mouse click, so after
  // a click Space still reaches the prompter instead of re-pressing the button.
  const keyboardDriven = useRef(false);
  useEffect(() => {
    const onPointer = () => {
      keyboardDriven.current = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || (event.key.startsWith('Arrow') && !event.shiftKey))
        keyboardDriven.current = true;
    };
    const onMouseDown = (event: MouseEvent) => {
      const eventTarget = event.target instanceof Element ? event.target : null;
      if (eventTarget?.closest('button') && !eventTarget.closest('input, select, textarea'))
        event.preventDefault();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  const toggleMenu = useCallback((id: MenuId) => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // A menu that closes itself, or opens another one, keeps the button the first was opened from.
    if (!active || !trayRef.current?.contains(active))
      menuOpener.current = keyboardDriven.current ? active : null;
    setMenu((current) => (current === id ? null : id));
  }, []);

  // Keyboard users land in the menu that opened, and return to its button when it closes.
  useEffect(() => {
    if (menu) {
      if (!menuOpener.current) return;
      trayRef.current
        ?.querySelector<HTMLElement>(
          '.dock-tray-body [aria-pressed="true"], .dock-tray-body button:not(:disabled), .dock-tray-body input',
        )
        ?.focus({ preventScroll: true });
      return;
    }
    if (menuOpener.current?.isConnected) menuOpener.current.focus({ preventScroll: true });
    menuOpener.current = null;
  }, [menu]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadPinnedPrompter().catch(() => {}), 600);
    void chrome.storage.local
      .get('capturePrompterOnTop')
      .then((saved) => setOnTop(saved.capturePrompterOnTop !== false))
      .catch(() => {});
    return () => window.clearTimeout(timer);
  }, []);

  const actions = useDockActionsAndShortcuts({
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
  });

  const changeSize = useCallback((id: RecordingSize) => {
    setSize(id);
    void chrome.storage.local.set({ captureRecordingSize: id }).catch(() => {});
  }, []);
  const changeCleanDefault = useCallback((clean: boolean) => {
    setCleanDefault(clean);
    void chrome.storage.local.set({ captureCleanDefault: clean }).catch(() => {});
  }, []);
  const setups = useSetups({
    desk,
    frame: snapshot?.safeFrame ?? 'off',
    dockEdge,
    size,
    cleanDefault,
    cleanWindow,
    changeSize,
    changeCleanDefault,
    snapEdge: actions.handleSnapEdge,
    arrange: actions.arrangeAs,
    action,
    send,
    flash,
  });

  const currentColor = snapshot?.color ?? HIGHLIGHT_COLORS[0];

  const tray = menu ? (
    <div
      ref={trayRef}
      className="dock-tray"
      role="region"
      aria-label={`${getMenuTitle(menu)} options`}
    >
      <header className="dock-tray-head">
        <strong>{getMenuTitle(menu)}</strong>
        <button
          type="button"
          className="dock-mini"
          aria-label="Close menu"
          title="Close (Esc)"
          aria-keyshortcuts="Escape"
          onClick={() => setMenu(null)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      <div className="dock-tray-body">
        <DockTrayContent
          menu={menu}
          linked={linked}
          studio={studio}
          cleanWindow={cleanWindow}
          snapshot={snapshot}
          tool={tool}
          callout={callout}
          onChangeCallout={setCallout}
          darkness={darkness}
          onChangeDarkness={setDarkness}
          lowerThirdTitle={lowerThirdTitle}
          onChangeLowerThirdTitle={setLowerThirdTitle}
          lowerThirdSubtitle={lowerThirdSubtitle}
          onChangeLowerThirdSubtitle={setLowerThirdSubtitle}
          watermarkText={watermarkText}
          onChangeWatermarkText={setWatermarkText}
          prompterShown={prompterShown}
          prompterView={prompterView}
          pinned={pinned}
          onTop={onTop}
          onToggleOnTop={() => {
            setOnTop((value) => {
              void chrome.storage.local.set({ capturePrompterOnTop: !value }).catch(() => {});
              return !value;
            });
          }}
          dockEdge={dockEdge}
          size={size}
          onChangeSize={changeSize}
          cleanDefault={cleanDefault}
          onToggleCleanDefault={() => changeCleanDefault(!cleanDefault)}
          arranging={arranging}
          layoutInfo={layoutInfo}
          onClearLayoutInfo={() => setLayoutInfo(null)}
          retakes={retakes}
          setRetakes={setRetakes}
          removedRetakes={removedRetakes}
          setRemovedRetakes={setRemovedRetakes}
          mic={mic}
          desk={desk}
          setups={setups}
          captions={captions}
          camera={camera}
          flash={flash}
          resetAll={resetAll}
          send={send}
          action={action}
          pickAndClose={pickAndClose}
          toggleMenu={toggleMenu}
          openPrompter={actions.openPrompter}
          closePrompter={actions.closePrompter}
          prompterKey={actions.prompterKey}
          arrange={actions.arrange}
          handleSnapEdge={actions.handleSnapEdge}
          addRetake={actions.addRetake}
          copyChapters={actions.copyChapters}
          copyCsv={actions.copyCsv}
          clearRetakes={actions.clearRetakes}
        />
      </div>
    </div>
  ) : null;

  const vertical = isVerticalEdge(dockEdge);

  return (
    <div
      ref={shellRef}
      className={`dock-shell opens-${direction} ${vertical ? 'is-vertical' : ''}`}
    >
      <div ref={mainRef} className="dock-main">
        <DockBars
          slim={slim}
          vertical={vertical}
          linked={linked}
          connected={connected}
          target={target}
          snapshot={snapshot}
          tool={tool}
          lastTool={lastTool.current}
          groupTools={groupTools}
          currentColor={currentColor}
          menu={menu}
          retakesCount={retakes.length}
          prompterShown={prompterShown}
          mic={mic}
          desk={desk}
          action={action}
          select={select}
          send={send}
          resetAll={resetAll}
          toggleMenu={toggleMenu}
          toggleSlim={toggleSlim}
          openPrompter={actions.openPrompter}
          closePrompter={actions.closePrompter}
        />
      </div>
      {tray || notice ? (
        <div className="dock-panel">
          {notice ? (
            <div
              className={`dock-notice ${noticeHint ? 'is-hint' : ''}`}
              role={noticeHint ? 'status' : 'alert'}
            >
              <span>{notice}</span>
              <button
                type="button"
                className="dock-mini"
                aria-label="Dismiss"
                title="Dismiss (Esc)"
                aria-keyshortcuts="Escape"
                onClick={() => setNotice('')}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {tray}
        </div>
      ) : null}
      {pinned ? (
        <Suspense
          fallback={
            <div className="dock-sr" role="status" aria-live="polite">
              Loading teleprompter…
            </div>
          }
        >
          <PinnedPrompter onClosed={() => setPinned(false)} onFailed={actions.onPinFailed} />
        </Suspense>
      ) : null}
    </div>
  );
}
