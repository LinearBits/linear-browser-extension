import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  recordingShortcutCommand,
  shortcutKeyFromEvent,
  useRecordingToolsRemote,
} from '@linearbits/recording-tools';
import {
  PIP_PRESET_SIZES,
  POP_OUT_SIZE,
  RECORDING_TOOLS,
  confirmInWindow,
  isEditableTarget,
} from './teleprompterModalHelpers';
import type { ParsedTranscriptLine, TeleprompterSettings } from './types';
import { useGamepadClicker } from './useGamepadClicker';
import { popOutFailureMessage, popOutSupport, usePromptPopOut, type PopOutHost } from './usePromptPopOut';
import type { useStudioScreenRecorder } from './useStudioScreenRecorder';

interface UseTeleprompterKeyboardAndRecordingArgs {
  scriptTitle: string;
  settings: TeleprompterSettings;
  initialPopOut?: boolean | undefined;
  popOutRequest?: number | undefined;
  pipHost?: PopOutHost | null | undefined;
  externalTools: boolean;
  recordingToolsEnabled: boolean;
  compactPopOut: boolean;
  capture: ReturnType<typeof useStudioScreenRecorder>;
  isPlaying: boolean;
  countdown: number | null;
  currentLine: ParsedTranscriptLine | undefined;
  editingLineIdx: number | null;
  showSearchBar: boolean;
  showRemoteToolsDeck: boolean;
  showShortcuts: boolean;
  showSettingsDrawer: boolean;
  showBookmarksDrawer: boolean;
  showRetakesDrawer: boolean;
  showAuditDrawer: boolean;
  setEditingLineIdx: (v: number | null) => void;
  setShowSearchBar: (v: boolean | ((prev: boolean) => boolean)) => void;
  setShowRemoteToolsDeck: (v: boolean) => void;
  setShowShortcuts: (v: boolean | ((prev: boolean) => boolean)) => void;
  setShowSettingsDrawer: (v: boolean) => void;
  setShowBookmarksDrawer: (v: boolean) => void;
  setShowRetakesDrawer: (v: boolean) => void;
  setShowAuditDrawer: (v: boolean) => void;
  setIsPlaying: (v: boolean) => void;
  setCountdown: (v: number | null) => void;
  setCleanView: (v: boolean | ((prev: boolean) => boolean)) => void;
  setVoiceActive: (v: boolean | ((prev: boolean) => boolean)) => void;
  updateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
  togglePlayback: () => void;
  stepLine: (dir: 1 | -1) => void;
  jumpChapter: (dir: 1 | -1) => void;
  nudgeWpm: (delta: number) => void;
  nudgeFont: (delta: number) => void;
  toggleTransparent: () => void;
  handleBookmarkCurrentLine: () => void;
  handleMarkRetake: () => void;
  handleMarkGoldenTake: () => void;
  beginInlineEdit: (lineIndex: number, currentRaw: string) => void;
  cycleRedlineMode: () => void;
  onCaptureSourceReady?:
    | ((surface: 'browser' | 'window' | 'monitor' | null) => Promise<void> | void)
    | undefined;
  showNotice: (message: string) => void;
  onClose: () => void;
}

/** Manages PiP pop-out hosting, remote recording tools, screen capture lifecycle, and global hotkeys. */
export function useTeleprompterKeyboardAndRecording({
  scriptTitle,
  settings,
  initialPopOut,
  popOutRequest,
  pipHost,
  externalTools,
  recordingToolsEnabled,
  compactPopOut,
  capture,
  isPlaying,
  countdown,
  currentLine,
  editingLineIdx,
  showSearchBar,
  showRemoteToolsDeck,
  showShortcuts,
  showSettingsDrawer,
  showBookmarksDrawer,
  showRetakesDrawer,
  showAuditDrawer,
  setEditingLineIdx,
  setShowSearchBar,
  setShowRemoteToolsDeck,
  setShowShortcuts,
  setShowSettingsDrawer,
  setShowBookmarksDrawer,
  setShowRetakesDrawer,
  setShowAuditDrawer,
  setIsPlaying,
  setCountdown,
  setCleanView,
  setVoiceActive,
  updateSetting,
  togglePlayback,
  stepLine,
  jumpChapter,
  nudgeWpm,
  nudgeFont,
  toggleTransparent,
  handleBookmarkCurrentLine,
  handleMarkRetake,
  handleMarkGoldenTake,
  beginInlineEdit,
  cycleRedlineMode,
  onCaptureSourceReady,
  showNotice,
  onClose,
}: UseTeleprompterKeyboardAndRecordingArgs) {
  const {
    begin: beginCapture,
    pause: pauseCapture,
    resume: resumeCapture,
    stop: stopCapture,
  } = capture;
  const recordingLive = capture.status === 'recording' || capture.status === 'paused';
  const takeUnsaved = capture.status === 'saving' || capture.hasClip;

  // The PiP window is already gone, so a running or unsaved take keeps the prompter docked here.
  const {
    host: ownHost,
    open: openPopOut,
    dock,
  } = usePromptPopOut(() => {
    if (recordingLive || takeUnsaved) {
      showNotice(
        recordingLive
          ? 'Pop-out closed — still recording'
          : 'Pop-out closed — save your take before closing',
      );
      return;
    }
    onClose();
  }, compactPopOut);
  const host = pipHost ?? ownHost;
  const support = useMemo(() => popOutSupport(), []);

  const {
    snapshot: remoteTools,
    send: sendTool,
    target: toolTarget,
  } = useRecordingToolsRemote(
    recordingToolsEnabled,
    recordingToolsEnabled && (Boolean(host) || externalTools),
  );
  const tools = recordingToolsEnabled ? remoteTools : null;

  const popOut = useCallback(async () => {
    const presetSize = settings.pipPresetSize
      ? PIP_PRESET_SIZES[settings.pipPresetSize]
      : undefined;
    const result = await openPopOut(
      presetSize ?? POP_OUT_SIZE[settings.windowMode] ?? POP_OUT_SIZE.floating,
      `${scriptTitle} · Teleprompter`,
    );
    const message = popOutFailureMessage(result);
    if (message) showNotice(message);
  }, [openPopOut, scriptTitle, settings.pipPresetSize, settings.windowMode, showNotice]);

  const togglePopOut = useCallback(() => {
    if (pipHost) return;
    if (host) dock();
    else void popOut();
  }, [dock, host, pipHost, popOut]);

  const autoPopOut = useRef(initialPopOut ?? settings.popOut);
  useEffect(() => {
    if (!autoPopOut.current) return;
    autoPopOut.current = false;
    if (support === 'ready') void popOut();
    else if (initialPopOut) {
      showNotice(popOutFailureMessage(support === 'embedded' ? 'embedded' : 'unsupported') ?? '');
    }
  }, [initialPopOut, popOut, showNotice, support]);

  const handledPopOutRequest = useRef(popOutRequest);
  useEffect(() => {
    if (popOutRequest === handledPopOutRequest.current) return;
    handledPopOutRequest.current = popOutRequest;
    void popOut();
  }, [popOut, popOutRequest]);

  const closeTopLayer = useCallback((): boolean => {
    if (editingLineIdx !== null) {
      setEditingLineIdx(null);
      return true;
    }
    if (showSearchBar) {
      setShowSearchBar(false);
      return true;
    }
    if (showRemoteToolsDeck) {
      setShowRemoteToolsDeck(false);
      return true;
    }
    if (showShortcuts) {
      setShowShortcuts(false);
      return true;
    }
    if (showSettingsDrawer || showBookmarksDrawer || showRetakesDrawer || showAuditDrawer) {
      setShowSettingsDrawer(false);
      setShowBookmarksDrawer(false);
      setShowRetakesDrawer(false);
      setShowAuditDrawer(false);
      return true;
    }
    return false;
  }, [
    editingLineIdx,
    setEditingLineIdx,
    setShowAuditDrawer,
    setShowBookmarksDrawer,
    setShowRemoteToolsDeck,
    setShowRetakesDrawer,
    setShowSearchBar,
    setShowSettingsDrawer,
    setShowShortcuts,
    showAuditDrawer,
    showBookmarksDrawer,
    showRemoteToolsDeck,
    showRetakesDrawer,
    showSearchBar,
    showSettingsDrawer,
    showShortcuts,
  ]);

  const hostWindow = host?.win ?? window;
  const wasPlayingBeforeCapturePause = useRef(false);
  const wasCountingBeforeCapturePause = useRef(false);

  const startRecording = useCallback(async () => {
    const started = await beginCapture(hostWindow, settings.recordMic, onCaptureSourceReady);
    if (!started) return;
    if (!isPlaying && countdown === null) {
      if (settings.countInSeconds > 0) setCountdown(settings.countInSeconds);
      else setIsPlaying(true);
    }
  }, [
    beginCapture,
    countdown,
    hostWindow,
    isPlaying,
    onCaptureSourceReady,
    setCountdown,
    setIsPlaying,
    settings.countInSeconds,
    settings.recordMic,
  ]);

  const pauseRecording = useCallback(() => {
    wasPlayingBeforeCapturePause.current = isPlaying;
    wasCountingBeforeCapturePause.current = countdown !== null;
    pauseCapture();
    setIsPlaying(false);
    setCountdown(null);
  }, [pauseCapture, countdown, isPlaying, setCountdown, setIsPlaying]);

  const resumeRecording = useCallback(() => {
    resumeCapture();
    if (wasCountingBeforeCapturePause.current && settings.countInSeconds > 0)
      setCountdown(settings.countInSeconds);
    else if (wasPlayingBeforeCapturePause.current) setIsPlaying(true);
  }, [resumeCapture, setCountdown, setIsPlaying, settings.countInSeconds]);

  const stopRecording = useCallback(() => {
    stopCapture();
    setIsPlaying(false);
    setCountdown(null);
  }, [setCountdown, setIsPlaying, stopCapture]);

  const requestClose = useCallback(() => {
    if (recordingLive) {
      if (
        confirmInWindow(
          hostWindow,
          'A recording is running. Stop it now? The prompter stays open so you can save the take.',
        )
      )
        stopRecording();
      return;
    }
    if (
      takeUnsaved &&
      !confirmInWindow(
        hostWindow,
        'Close the prompter? Your last take is only kept here — save it first if its download did not start.',
      )
    )
      return;
    onClose();
  }, [hostWindow, onClose, recordingLive, stopRecording, takeUnsaved]);

  const previousCaptureStatus = useRef(capture.status);
  useEffect(() => {
    if (
      (previousCaptureStatus.current === 'recording' ||
        previousCaptureStatus.current === 'paused' ||
        previousCaptureStatus.current === 'saving') &&
      (capture.status === 'ready' || capture.status === 'idle')
    ) {
      setIsPlaying(false);
      setCountdown(null);
    }
    previousCaptureStatus.current = capture.status;
  }, [capture.status, setCountdown, setIsPlaying]);

  useGamepadClicker(Boolean(settings.gamepadEnabled), {
    togglePlayback,
    stepLine,
    markRetake: handleMarkRetake,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const editable = isEditableTarget(e.target);
      if (!editable && !e.altKey && (e.metaKey || e.ctrlKey) && tools?.open) {
        const key = e.key.toLowerCase();
        const command =
          key === 'y' || (key === 'z' && e.shiftKey) ? 'redo' : key === 'z' ? 'undo' : null;
        if (command) {
          e.preventDefault();
          sendTool({ type: command });
          return;
        }
      }
      if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey) {
        const key = shortcutKeyFromEvent(e);
        if (key === 'k') {
          e.preventDefault();
          if (capture.status === 'recording' || capture.status === 'paused') stopRecording();
          else if (capture.status === 'idle' || capture.status === 'ready') {
            void startRecording();
          }
          return;
        }
        if (key === 'j') {
          e.preventDefault();
          if (capture.status === 'recording') pauseRecording();
          else if (capture.status === 'paused') resumeRecording();
          return;
        }
        if (key === 'p') {
          e.preventDefault();
          setCleanView((value) => !value);
          return;
        }
        const command =
          host && recordingToolsEnabled && !editable ? recordingShortcutCommand(key) : null;
        if (command) {
          e.preventDefault();
          sendTool(command);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (closeTopLayer()) return;
        if (editable) (e.target as HTMLElement).blur();
        else requestClose();
        return;
      }
      if (editable || e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key) {
        case ' ':
          if ((e.target as Element | null)?.closest?.('button, a[href], summary, [role="button"]')) {
            return;
          }
          togglePlayback();
          break;
        case 'ArrowDown':
        case 'ArrowRight':
        case 'PageDown':
          stepLine(1);
          break;
        case 'ArrowUp':
        case 'ArrowLeft':
        case 'PageUp':
          stepLine(-1);
          break;
        case ']':
          jumpChapter(1);
          break;
        case '[':
          jumpChapter(-1);
          break;
        case '=':
          nudgeWpm(5);
          break;
        case '-':
          nudgeWpm(-5);
          break;
        case '+':
          nudgeFont(2);
          break;
        case '_':
          nudgeFont(-2);
          break;
        case 'b':
        case 'B':
          handleBookmarkCurrentLine();
          break;
        case 'r':
        case 'R':
          handleMarkRetake();
          break;
        case 'g':
        case 'G':
          handleMarkGoldenTake();
          break;
        case 'e':
        case 'E':
          if (currentLine) beginInlineEdit(currentLine.index, currentLine.raw);
          break;
        case '/':
          setShowSearchBar((v) => !v);
          break;
        case 's':
        case 'S':
          cycleRedlineMode();
          break;
        case 'v':
        case 'V':
          setVoiceActive((value) => !value);
          break;
        case 'f':
        case 'F':
          updateSetting('focusLines', !settings.focusLines);
          break;
        case 'm':
        case 'M':
          updateSetting('mirrorX', !settings.mirrorX);
          break;
        case 't':
        case 'T':
          toggleTransparent();
          break;
        case 'p':
        case 'P':
          togglePopOut();
          break;
        case '?':
          setShowShortcuts((value) => !value);
          break;
        default: {
          const toolIndex = '123456'.indexOf(e.key);
          if (!tools || !e.key) return;
          if (toolIndex >= 0) sendTool({ type: 'select', tool: RECORDING_TOOLS[toolIndex]!.id });
          else if (e.key === '0') sendTool({ type: 'reset-zoom' });
          else if (e.key === 'u' || e.key === 'U') sendTool({ type: 'undo' });
          else if (e.key === 'y' || e.key === 'Y') sendTool({ type: 'redo' });
          else if (e.key === 'x' || e.key === 'X') sendTool({ type: 'clear' });
          else return;
        }
      }
      e.preventDefault();
    };
    hostWindow.addEventListener('keydown', onKeyDown);
    return () => hostWindow.removeEventListener('keydown', onKeyDown);
  }, [
    beginInlineEdit,
    capture.status,
    closeTopLayer,
    currentLine,
    cycleRedlineMode,
    handleBookmarkCurrentLine,
    handleMarkGoldenTake,
    handleMarkRetake,
    host,
    hostWindow,
    jumpChapter,
    nudgeFont,
    nudgeWpm,
    pauseRecording,
    recordingToolsEnabled,
    requestClose,
    resumeRecording,
    sendTool,
    setCleanView,
    setShowSearchBar,
    setShowShortcuts,
    setVoiceActive,
    settings.focusLines,
    settings.mirrorX,
    startRecording,
    stepLine,
    stopRecording,
    togglePlayback,
    togglePopOut,
    toggleTransparent,
    tools,
    updateSetting,
  ]);

  return {
    host,
    support,
    tools,
    sendTool,
    toolTarget,
    togglePopOut,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    requestClose,
  };
}
