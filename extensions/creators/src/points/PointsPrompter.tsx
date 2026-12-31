import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronRight,
  Ear,
  MoreHorizontal,
  Pause,
  PencilLine,
  Play,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  buildPrompterTransformStyle,
  clock,
  confirmClosePrompter,
} from '../teleprompter/teleprompterModalHelpers';
import {
  loadTeleprompterSettings,
  persistTeleprompterSettings,
} from '../teleprompter/teleprompterSettings';
import { TeleprompterRecorder } from '../teleprompter/TeleprompterRecorder';
import type { TeleprompterSettings } from '../teleprompter/types';
import type { PopOutHost } from '../teleprompter/usePromptPopOut';
import { useScreenAwake } from '../teleprompter/useScreenAwake';
import type { useStudioScreenRecorder } from '../teleprompter/useStudioScreenRecorder';
import { serializePoints } from './outline';
import { PointsEditor } from './PointsEditor';
import { PointsMenu, type PointsMenuItem } from './PointsMenu';
import { PointsStage } from './PointsStage';
import { usePoints } from './usePoints';
import { POINTS_SHORTCUTS, usePointsKeys } from './usePointsKeys';
import { usePointsVoice } from './usePointsVoice';
import '../teleprompter/teleprompter.css';
import './points.css';

type Panel = 'menu' | 'keys' | null;

const VOICE_TITLE = {
  off: 'Tick points off as you say them. Chrome may send the audio to a speech service · V',
  listening: 'Listening. Points tick off as you say them · V',
  paused: 'Listening stopped. Turn it off and on to try again · V',
  blocked:
    'Chrome blocked the microphone. Allow it for LinearBits Creators, then turn this off and on · V',
  unavailable: 'This browser has no speech recognition',
} as const;

/**
 * The prompter for speaking freely: the current point with its sub-points and facts, instead of
 * every word. It shares the word-for-word prompter's window, themes, recorder and settings.
 */
export function PointsPrompter({
  scriptId,
  source,
  edited,
  lead,
  host,
  capture,
  onSave,
  onRebuild,
  onTake,
  onSwitchView,
  onCaptureSourceReady,
  onClose,
}: {
  scriptId: string;
  /** The outline text. */
  source: string;
  /** The creator has changed the points, so they no longer follow the script. */
  edited: boolean;
  /** View and script picker, shown in the bar. */
  lead: ReactNode;
  host: PopOutHost | null;
  capture: ReturnType<typeof useStudioScreenRecorder>;
  onSave: (text: string) => void;
  /** Drops the edited points and makes them again from the script. */
  onRebuild: (() => void) | undefined;
  onTake: (kind: 'retake' | 'golden', seconds: number, text: string) => void;
  onSwitchView: () => void;
  onCaptureSourceReady: (surface: 'browser' | 'window' | 'monitor' | null) => Promise<void> | void;
  onClose: () => void;
}) {
  const points = usePoints(scriptId, source, onSave);
  const { active, groups, index, finished, running, setRunning, elapsed } = points;
  const [settings, setSettings] = useState(loadTeleprompterSettings);
  const [panel, setPanel] = useState<Panel>(null);
  const [editing, setEditing] = useState<{ focusId: string | undefined } | null>(() =>
    groups.length ? null : { focusId: undefined },
  );
  const [adding, setAdding] = useState(false);
  const [bare, setBare] = useState(false);
  const [listening, setListening] = useState(false);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef(0);
  const opaqueTheme = useRef(settings.theme === 'transparent' ? 'studio-dark' : settings.theme);
  const menuId = useId();
  const win = host?.win ?? window;
  const recording = capture.status === 'recording' || capture.status === 'paused';

  useScreenAwake(running);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2400);
  }, []);

  const voice = usePointsVoice({
    on: listening,
    group: finished ? undefined : active,
    next: groups[index + 1],
    onSaid: points.markSaid,
    onNext: points.jump,
  });

  const updateSetting = useCallback(
    <K extends keyof TeleprompterSettings>(key: K, value: TeleprompterSettings[K]) =>
      setSettings(persistTeleprompterSettings({ [key]: value })),
    [],
  );
  const nudgeText = (by: 1 | -1) =>
    updateSetting('fontSize', Math.min(64, Math.max(22, settings.fontSize + by * 2)));
  const toggleTransparent = () => {
    if (settings.theme === 'transparent') updateSetting('theme', opaqueTheme.current);
    else {
      opaqueTheme.current = settings.theme;
      updateSetting('theme', 'transparent');
    }
  };

  const openEditor = (focusId = active?.lead.id) => {
    setRunning(false);
    setPanel(null);
    setAdding(false);
    setBare(false);
    setEditing({ focusId });
  };
  const closeEditor = () => {
    const kept = points.nodes.filter((node) => node.text.trim());
    if (kept.length) {
      points.change(kept);
      points.flush();
    } else if (points.revert()) flash('Nothing was written, so your last points are back');
    else {
      flash('Write a point first');
      return;
    }
    setEditing(null);
    win.focus();
  };

  const take = (kind: 'retake' | 'golden') => {
    const seconds = recording ? capture.elapsed : elapsed;
    onTake(kind, seconds, active?.lead.text ?? '');
    flash(`${kind === 'golden' ? 'Good take' : 'Retake'} marked at ${clock(seconds)}`);
  };

  const startRecording = async () => {
    if (await capture.begin(win, settings.recordMic, onCaptureSourceReady)) setRunning(true);
  };
  const pauseRecording = () => {
    capture.pause();
    setRunning(false);
  };
  const resumeRecording = () => {
    capture.resume();
    setRunning(true);
  };
  const stopRecording = () => {
    capture.stop();
    setRunning(false);
  };

  const primary = editing ? closeEditor : finished ? points.restart : points.next;
  const primaryLabel = editing
    ? 'Done'
    : finished
      ? 'Again'
      : running
        ? 'Next'
        : elapsed
          ? 'Resume'
          : 'Start';
  const latestCapture = useRef(capture);
  latestCapture.current = capture;
  const requestClose = () => {
    void confirmClosePrompter(win, () => latestCapture.current, stopRecording).then((close) => {
      if (close) onClose();
    });
  };
  const closeTop = () => {
    if (panel) setPanel(null);
    else if (bare) setBare(false);
    else if (editing && (groups.length || points.hasSaved())) closeEditor();
    else requestClose();
  };
  const copy = () =>
    void win.navigator.clipboard
      .writeText(serializePoints(points.nodes))
      .then(() => flash('Points copied'))
      .catch(() => flash('Could not copy. Click the prompter and try again'));

  usePointsKeys(win, {
    Escape: closeTop,
    'alt+shift+p': () => setBare((value) => !value),
    'alt+shift+k': () => {
      if (recording) stopRecording();
      else if (capture.status === 'idle' || capture.status === 'ready') void startRecording();
    },
    'alt+shift+j': () => {
      if (capture.status === 'recording') pauseRecording();
      else if (capture.status === 'paused') resumeRecording();
    },
    n: onSwitchView,
    '?': () => setPanel((value) => (value === 'keys' ? null : 'keys')),
    ...(editing
      ? {}
      : {
          next: points.next,
          back: points.back,
          '[': () => points.jumpIdea(-1),
          ']': () => points.jumpIdea(1),
          a: () => {
            if (active && !finished) setAdding(true);
          },
          e: () => openEditor(),
          v: () => setListening((value) => !value),
          p: () => setRunning(!running),
          0: points.restart,
          '-': () => nudgeText(-1),
          '=': () => nudgeText(1),
          r: () => take('retake'),
          g: () => take('golden'),
          m: () => updateSetting('mirrorX', !settings.mirrorX),
          t: toggleTransparent,
        }),
  });

  const menu: PointsMenuItem[] = [
    ...(editing
      ? []
      : [
          {
            label: 'Your take',
            keycap: 'A',
            tiny: true,
            run: () => {
              setPanel(null);
              setAdding(true);
            },
          },
          {
            label: 'By voice',
            keycap: 'V',
            tiny: true,
            title: VOICE_TITLE[voice],
            active: listening,
            run: () => setListening((value) => !value),
          },
        ]),
    {
      label: 'Mirror',
      keycap: 'M',
      active: settings.mirrorX,
      run: () => updateSetting('mirrorX', !settings.mirrorX),
    },
    {
      label: 'Transparent',
      keycap: 'T',
      active: settings.theme === 'transparent',
      run: toggleTransparent,
    },
    {
      label: 'Text only',
      keycap: '⌥⇧P',
      title: 'Hide the controls. Esc brings them back',
      run: () => {
        setPanel(null);
        setBare(true);
      },
    },
    { label: 'Copy points', run: copy },
    {
      label: 'Remake from script',
      disabled: !onRebuild || !edited,
      title: edited
        ? 'Replace these points with new ones from the script'
        : 'These points already follow the script',
      run: () => {
        setPanel(null);
        setEditing(null);
        points.discardPending();
        onRebuild?.();
        flash('Points made again from the script');
      },
    },
    { label: 'Shortcuts', keycap: '?', run: () => setPanel('keys') },
  ];

  const target = (settings.pointsMinutes ?? 0) * 60;
  const { transform, fontFamily, textTransform } = buildPrompterTransformStyle(settings, true);
  const stageStyle = {
    transform,
    fontFamily,
    textTransform,
    '--pt-size': `${settings.fontSize}px`,
  } as CSSProperties;

  const view = (
    <div
      className={`yt-teleprompter-backdrop mode-${host ? 'pip' : 'embedded'} compact-controls`}
      role="dialog"
      aria-label="Talking points"
      data-testid="points-prompter"
      // A click never takes focus, so Space still moves on and an edited line keeps its caret.
      onMouseDown={(event) => {
        const element = event.target as Element;
        if (element.closest('button') && !element.closest('input, textarea, select'))
          event.preventDefault();
      }}
    >
      <div
        className={`yt-teleprompter-window pt-window mode-${host ? 'pip' : 'embedded'} theme-${settings.theme}`}
        style={
          {
            '--tp-surface-opacity': settings.surfaceOpacity / 100,
            '--tp-glass-blur': `${settings.glassBlurPx ?? 14}px`,
          } as CSSProperties
        }
      >
        <header className="pt-bar" hidden={bare}>
          <button
            type="button"
            className={`pt-primary ${running ? 'is-running' : ''}`}
            onClick={primary}
            aria-label={primaryLabel}
            title={editing ? 'Finish editing · Esc' : 'Start, then next point · Space'}
          >
            {editing ? <Check /> : finished ? <RotateCcw /> : running ? <ChevronRight /> : <Play />}
            <span>{primaryLabel}</span>
          </button>
          {lead}
          <button
            type="button"
            className={`pt-clock ${target && elapsed > target ? 'is-over' : ''}`}
            onClick={() => setRunning(!running)}
            disabled={Boolean(editing) || finished}
            aria-label={running ? 'Pause the clock' : 'Run the clock'}
            title={`${running ? 'Pause' : 'Run'} the clock · P`}
          >
            {running ? <Pause /> : <Play />}
            {clock(elapsed)}
            {target ? <small>/ {clock(target)}</small> : null}
          </button>
          <span className="pt-count" aria-label={`Point ${index + 1} of ${groups.length}`}>
            {groups.length ? index + 1 : 0}
            <small>/{groups.length}</small>
          </span>
          <div className="pt-actions">
            <TeleprompterRecorder
              capture={capture}
              popped={Boolean(host)}
              recordMic={settings.recordMic}
              onStart={startRecording}
              onPause={pauseRecording}
              onResume={resumeRecording}
              onStop={stopRecording}
              onToggleMic={() => updateSetting('recordMic', !settings.recordMic)}
            />
            {editing ? null : (
              <>
                <button
                  type="button"
                  className="yt-tp-icon-btn pt-roomy"
                  aria-label="Add your take"
                  title="Add your take under this point · A"
                  onClick={() => setAdding(true)}
                >
                  <Plus />
                </button>
                <button
                  type="button"
                  className={`yt-tp-icon-btn pt-roomy is-voice-${voice}`}
                  aria-label="Tick off points by voice"
                  aria-pressed={listening}
                  title={VOICE_TITLE[voice]}
                  onClick={() => setListening((value) => !value)}
                >
                  <Ear />
                </button>
                <button
                  type="button"
                  className="yt-tp-icon-btn"
                  aria-label="Edit points"
                  title="Edit the points · E"
                  onClick={() => openEditor()}
                >
                  <PencilLine />
                </button>
              </>
            )}
            <button
              type="button"
              className="yt-tp-icon-btn"
              aria-label="More options"
              aria-expanded={panel === 'menu'}
              aria-controls={panel === 'menu' ? menuId : undefined}
              aria-pressed={panel === 'menu'}
              onClick={() => setPanel((value) => (value === 'menu' ? null : 'menu'))}
            >
              <MoreHorizontal />
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              aria-label="Close prompter"
              title="Close · Esc"
              onClick={requestClose}
            >
              <X />
            </button>
          </div>
        </header>

        <nav className="pt-track" aria-label="Ideas" hidden={bare || Boolean(editing)}>
          {points.sections.map((section, at) => {
            const done = section.groups.filter((group) => points.said.has(group.lead.id)).length;
            const name = section.idea?.text ?? 'Opening';
            return (
              <button
                key={section.idea?.id ?? 'intro'}
                type="button"
                style={{ flexGrow: Math.max(1, section.groups.length) }}
                className={section.groups.some((group) => group === active) ? 'is-here' : ''}
                aria-label={`Idea ${at + 1}: ${name}`}
                title={`${name} · ${done}/${section.groups.length}`}
                onClick={() => {
                  if (section.groups[0]) points.jump(section.groups[0].lead.id);
                }}
              >
                <i style={{ width: `${(done / Math.max(1, section.groups.length)) * 100}%` }} />
              </button>
            );
          })}
          {target ? (
            <span
              className="pt-pace"
              style={{ left: `${Math.min(100, (elapsed / target) * 100)}%` }}
              title="Where you should be by now"
            />
          ) : null}
        </nav>

        <div className="pt-body">
          {editing ? (
            <PointsEditor
              nodes={points.nodes}
              focusId={editing.focusId}
              onChange={points.change}
              onDone={closeEditor}
            />
          ) : (
            <PointsStage
              points={points}
              style={stageStyle}
              size={settings.fontSize}
              adding={adding}
              onEditPoint={openEditor}
              onAdd={(node) => {
                setAdding(false);
                win.focus();
                if (!node || !active) return;
                const at =
                  Math.max(
                    ...[active.lead, ...active.detail].map((item) => points.nodes.indexOf(item)),
                  ) + 1;
                points.change([...points.nodes.slice(0, at), node, ...points.nodes.slice(at)]);
              }}
            />
          )}
          {panel === 'menu' && !bare ? (
            <PointsMenu
              id={menuId}
              settings={settings}
              items={menu}
              onUpdateSetting={updateSetting}
              onText={nudgeText}
            />
          ) : null}
          {panel === 'keys' ? (
            <div className="yt-tp-shortcuts" role="dialog" aria-label="Points shortcuts">
              <div className="yt-tp-shortcuts-head">
                <strong>Shortcuts</strong>
                <button
                  type="button"
                  className="yt-tp-icon-btn"
                  aria-label="Close shortcuts"
                  onClick={() => setPanel(null)}
                >
                  <X />
                </button>
              </div>
              <dl>
                {POINTS_SHORTCUTS.map(([keys, label]) => (
                  <div key={keys}>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                    <dd>{label}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          {notice || capture.error ? (
            <div className="yt-tp-notice" role="status">
              {notice || capture.error}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );

  return host
    ? createPortal(<div className="yt-studio-shell yt-tp-pip-shell">{view}</div>, host.mount)
    : view;
}
