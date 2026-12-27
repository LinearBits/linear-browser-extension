import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { HIGHLIGHT_COLORS } from '@linearbits/recording-tools';
import { loadTeleprompterSettings, persistTeleprompterSettings } from './teleprompterSettings';
import { useSharedCountIn } from './useSharedCountIn';
import type {
  TeleprompterSettings,
  YouTubeScriptItem,
  YouTubeScriptRetake,
  YouTubeScriptVersion,
} from './types';
import type { PopOutHost } from './usePromptPopOut';
import type { useStudioScreenRecorder } from './useStudioScreenRecorder';
import {
  buildPrompterTransformStyle,
  playSyncBeep,
  progressKey,
  readProgress,
  writeProgress,
  type SettingsDeckTab,
} from './teleprompterModalHelpers';
import { TeleprompterDrawerTabs, TeleprompterReviewDrawers } from './TeleprompterReviewDrawers';
import { TeleprompterStudioDeck } from './TeleprompterStudioDeck';
import { TeleprompterHeaderBar } from './TeleprompterHeaderBar';
import { TeleprompterViewport } from './TeleprompterViewport';
import { useTeleprompterKeyboardAndRecording } from './useTeleprompterKeyboardAndRecording';
import { useTeleprompterPlayback } from './useTeleprompterPlayback';
import { useTeleprompterRedlinesAndExports } from './useTeleprompterRedlinesAndExports';
import './teleprompter.css';

export interface TeleprompterModalProps {
  script: YouTubeScriptItem;
  activeVersion: YouTubeScriptVersion;
  initialLineIndex?: number;
  initialWindowMode?: TeleprompterSettings['windowMode'];
  /** Overrides the saved "pop out by default" preference for this launch. */
  initialPopOut?: boolean | undefined;
  /** Bumped to pop an already-open prompter out (the header's Float prompter). */
  popOutRequest?: number | undefined;
  /**
   * An always-on-top window the caller already opened and owns. The prompter renders into it
   * for its whole life: it never docks back, and the caller handles the window closing.
   */
  pipHost?: PopOutHost | null | undefined;
  onSwitchVersion: (versionId: string) => void;
  onAddBookmark: (payload: {
    lineIndex: number;
    chapterTitle: string;
    timestampLabel: string;
    excerpt: string;
    note: string;
  }) => void;
  onRemoveBookmark?: (bookmarkId: string) => void;
  onUpdateRetakes?: (retakes: YouTubeScriptRetake[]) => void;
  onUpdateTranscript?: (nextTranscript: string) => void;
  saveSettings?: (settings: TeleprompterSettings) => TeleprompterSettings;
  externalTools?: boolean;
  recordingToolsEnabled?: boolean;
  compactPopOut?: boolean;
  compactControls?: boolean;
  embedded?: boolean;
  /** View and script picker, shown in the bar. */
  lead?: ReactNode;
  /** The screen recorder, owned by the caller so a take survives a change of view. */
  capture: ReturnType<typeof useStudioScreenRecorder>;
  onCaptureSourceReady?: (surface: 'browser' | 'window' | 'monitor' | null) => Promise<void> | void;
  onClose: () => void;
}

export function TeleprompterModal({
  script,
  activeVersion,
  initialLineIndex = 0,
  initialWindowMode,
  initialPopOut,
  popOutRequest,
  pipHost,
  onSwitchVersion,
  onAddBookmark,
  onRemoveBookmark,
  onUpdateRetakes,
  onUpdateTranscript,
  saveSettings = persistTeleprompterSettings,
  externalTools = false,
  recordingToolsEnabled = true,
  compactPopOut = false,
  compactControls = false,
  embedded = false,
  lead,
  capture,
  onCaptureSourceReady,
  onClose,
}: TeleprompterModalProps) {
  const [settings, setSettings] = useState<TeleprompterSettings>(() => {
    const loaded = loadTeleprompterSettings();
    return initialWindowMode ? { ...loaded, windowMode: initialWindowMode } : loaded;
  });
  useSharedCountIn(setSettings);
  const opaqueThemeRef = useRef<TeleprompterSettings['theme']>(
    settings.theme === 'transparent' ? 'studio-dark' : settings.theme,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [cleanView, setCleanView] = useState(false);
  const [activeLineIdx, setActiveLineIdx] = useState(initialLineIndex);
  const [activeWordIdx, setActiveWordIdx] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showCompactActions, setShowCompactActions] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsDeckTab>('pacing');
  const [showBookmarksDrawer, setShowBookmarksDrawer] = useState(false);
  const [showRetakesDrawer, setShowRetakesDrawer] = useState(false);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showRemoteToolsDeck, setShowRemoteToolsDeck] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [takeNumber, setTakeNumber] = useState(1);
  const [showSlate, setShowSlate] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showObsTestBanner, setShowObsTestBanner] = useState(false);

  const storageKey = progressKey(script.id, activeVersion.id);
  const [resume, setResume] = useState(() => ({
    key: storageKey,
    line: initialLineIndex === 0 ? readProgress(storageKey) : null,
  }));
  const resumeLine = resume.key === storageKey ? resume.line : null;

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<number, HTMLElement>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);
  const hostWindowRef = useRef<Window>(window);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 2400);
  }, []);

  const updateSetting = useCallback(
    <K extends keyof TeleprompterSettings>(key: K, value: TeleprompterSettings[K]) => {
      setSettings((prev) => saveSettings({ ...prev, [key]: value }));
    },
    [saveSettings],
  );

  const toggleTransparent = useCallback(() => {
    if (settings.theme === 'transparent') updateSetting('theme', opaqueThemeRef.current);
    else {
      opaqueThemeRef.current = settings.theme;
      updateSetting('theme', 'transparent');
    }
  }, [settings.theme, updateSetting]);

  const triggerSlateFlash = useCallback(() => {
    setShowSlate(true);
    if (settings.countInBeep) playSyncBeep(1046, 160);
    window.setTimeout(() => setShowSlate(false), 1800);
  }, [settings.countInBeep]);

  const redlines = useTeleprompterRedlinesAndExports({
    script,
    activeVersion,
    settings,
    activeLineIdx,
    searchQuery,
    takeNumber,
    elapsedSeconds,
    captureStatus: capture.status,
    captureElapsed: capture.elapsed,
    hostWindowProvider: () => hostWindowRef.current,
    updateSetting,
    setIsPlaying,
    onAddBookmark,
    onUpdateRetakes,
    onUpdateTranscript,
    showNotice,
  });

  useEffect(() => {
    if (redlines.visibleLines.length === 0) return;
    if (!redlines.visibleLines.some((l) => l.index === activeLineIdx) && redlines.currentLine) {
      setActiveLineIdx(redlines.currentLine.index);
      setActiveWordIdx(0);
    }
  }, [redlines.visibleLines, activeLineIdx, redlines.currentLine]);

  // On a version switch the line index still points into the old transcript:
  // it restarts at the top instead of becoming the new version's resume point.
  const progressKeyRef = useRef(storageKey);
  useEffect(() => {
    if (progressKeyRef.current !== storageKey) {
      progressKeyRef.current = storageKey;
      setResume({
        key: storageKey,
        line: initialLineIndex === 0 ? readProgress(storageKey) : null,
      });
      setActiveLineIdx(0);
      setActiveWordIdx(0);
      setElapsedSeconds(0);
      return;
    }
    if (activeLineIdx > 0) writeProgress(storageKey, activeLineIdx);
  }, [activeLineIdx, initialLineIndex, storageKey]);

  const playback = useTeleprompterPlayback({
    settings,
    storageKey,
    isPlaying,
    setIsPlaying,
    countdown,
    setCountdown,
    activeLineIdx,
    setActiveLineIdx,
    activeWordIdx,
    setActiveWordIdx,
    elapsedSeconds,
    setElapsedSeconds,
    allLines: redlines.allLines,
    visibleLines: redlines.visibleLines,
    chapters: redlines.chapters,
    currentLine: redlines.currentLine,
    redlineMode: redlines.redlineMode,
    hasHost: Boolean(pipHost),
    scrollContainerRef,
    lineRefs,
    updateSetting,
    showNotice,
    clearResume: () => setResume({ key: storageKey, line: null }),
  });

  const controller = useTeleprompterKeyboardAndRecording({
    scriptTitle: script.title,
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
    currentLine: redlines.currentLine,
    editingLineIdx: redlines.editingLineIdx,
    showSearchBar,
    showRemoteToolsDeck,
    showShortcuts,
    showSettingsDrawer,
    showBookmarksDrawer,
    showRetakesDrawer,
    showAuditDrawer,
    setEditingLineIdx: redlines.setEditingLineIdx,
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
    setVoiceActive: playback.setVoiceActive,
    updateSetting,
    togglePlayback: playback.togglePlayback,
    stepLine: playback.stepLine,
    jumpChapter: playback.jumpChapter,
    nudgeWpm: playback.nudgeWpm,
    nudgeFont: playback.nudgeFont,
    toggleTransparent,
    handleBookmarkCurrentLine: redlines.handleBookmarkCurrentLine,
    handleMarkRetake: redlines.handleMarkRetake,
    handleMarkGoldenTake: redlines.handleMarkGoldenTake,
    beginInlineEdit: redlines.beginInlineEdit,
    cycleRedlineMode: redlines.cycleRedlineMode,
    onCaptureSourceReady,
    showNotice,
    onClose,
  });

  hostWindowRef.current = controller.host?.win ?? window;

  const jumpToBookmark = (direction: 'prev' | 'next') => {
    const bms = [...(script.bookmarks ?? [])].sort((a, b) => a.lineIndex - b.lineIndex);
    if (bms.length === 0) return;
    const target =
      direction === 'next'
        ? (bms.find((b) => b.lineIndex > activeLineIdx) ?? bms[0])
        : ([...bms].reverse().find((b) => b.lineIndex < activeLineIdx) ?? bms[bms.length - 1]);
    if (target) playback.jumpTo(target.lineIndex);
  };

  const toggleDrawer = (drawer: 'settings' | 'bookmarks' | 'retakes' | 'audit') => {
    setShowSettingsDrawer((open) => drawer === 'settings' && !open);
    setShowBookmarksDrawer((open) => drawer === 'bookmarks' && !open);
    setShowRetakesDrawer((open) => drawer === 'retakes' && !open);
    setShowAuditDrawer((open) => drawer === 'audit' && !open);
  };

  const colorIndex = Math.max(
    0,
    (HIGHLIGHT_COLORS as readonly string[]).indexOf(controller.tools?.color ?? ''),
  );
  const showResume =
    resumeLine !== null &&
    resumeLine < redlines.allLines.length &&
    !isPlaying &&
    elapsedSeconds === 0 &&
    activeLineIdx === initialLineIndex;
  const layoutMode = controller.host ? 'pip' : embedded ? 'embedded' : settings.windowMode;

  const focusRadius = Math.floor(((settings.focusWindowSize ?? 3) - 1) / 2);

  const transformStyle = buildPrompterTransformStyle(settings, compactControls);

  const prompter = (
    <div
      className={`yt-teleprompter-backdrop mode-${layoutMode} ${cleanView ? 'is-clean' : ''} ${compactControls ? 'compact-controls' : ''}`}
      data-testid="yt-teleprompter-modal"
      data-script-id={script.id}
      role="dialog"
      aria-label="LinearBits Studio Teleprompter"
    >
      <div
        className={`yt-teleprompter-window mode-${layoutMode} theme-${settings.theme} ${
          cleanView ? 'is-clean' : ''
        } ${settings.autoHideControlsOnPlay && isPlaying ? 'is-auto-hide-chrome' : ''}`}
        style={
          {
            '--tp-surface-opacity': settings.surfaceOpacity / 100,
            '--tp-glass-blur': `${settings.glassBlurPx ?? 14}px`,
          } as CSSProperties
        }
        data-recording-tools-ignore=""
      >
        {settings.cameraTargetPosition && settings.cameraTargetPosition !== 'off' && !cleanView ? (
          <div
            className={`yt-tp-camera-bullseye pos-${settings.cameraTargetPosition}`}
            data-testid="tp-camera-bullseye"
            title="Look right here to maintain eye contact with your camera lens"
          >
            <span className="yt-tp-camera-ring" />
            <span className="yt-tp-camera-label">LENS</span>
          </div>
        ) : null}

        <TeleprompterHeaderBar
          lead={lead}
          cleanView={cleanView}
          isPlaying={isPlaying}
          countdown={countdown}
          elapsedSeconds={elapsedSeconds}
          remainingSeconds={playback.remainingSeconds}
          totalSeconds={playback.totalSeconds}
          isOvertime={playback.isOvertime}
          pace={playback.pace}
          liveRollingWpm={playback.liveRollingWpm}
          settings={settings}
          compactControls={compactControls}
          tools={controller.tools}
          toolTarget={controller.toolTarget}
          colorIndex={colorIndex}
          showRemoteToolsDeck={showRemoteToolsDeck}
          showCompactActions={showCompactActions}
          voiceActive={playback.voiceActive}
          voiceStatus={playback.voiceStatus}
          fillerCount={playback.fillerCount}
          showSearchBar={showSearchBar}
          searchQuery={searchQuery}
          searchMatches={redlines.searchMatches}
          showAuditDrawer={showAuditDrawer}
          redlineAuditCount={redlines.redlineAuditItems.length}
          showBookmarksDrawer={showBookmarksDrawer}
          bookmarksCount={script.bookmarks?.length ?? 0}
          retakesCount={redlines.retakes.length}
          showRetakesDrawer={showRetakesDrawer}
          showSettingsDrawer={showSettingsDrawer}
          pipHost={pipHost}
          host={controller.host}
          support={controller.support}
          progress={playback.progress}
          chapters={redlines.chapters}
          allLines={redlines.allLines}
          currentChapter={redlines.currentChapter}
          currentLine={redlines.currentLine}
          showObsTestBanner={showObsTestBanner}
          onTogglePlayback={playback.togglePlayback}
          onResetPrompter={playback.resetPrompter}
          onSendTool={controller.sendTool}
          onToggleRemoteToolsDeck={() => setShowRemoteToolsDeck((v) => !v)}
          onNudgeWpm={playback.nudgeWpm}
          onToggleCompactActions={() => setShowCompactActions((current) => !current)}
          onToggleVoiceActive={() => playback.setVoiceActive((v) => !v)}
          onToggleSearchBar={() => setShowSearchBar((v) => !v)}
          onChangeSearchQuery={setSearchQuery}
          onCloseSearchBar={() => setShowSearchBar(false)}
          onBeginInlineEdit={redlines.beginInlineEdit}
          onToggleDrawer={toggleDrawer}
          onMarkRetake={redlines.handleMarkRetake}
          onMarkGoldenTake={redlines.handleMarkGoldenTake}
          onToggleTransparent={toggleTransparent}
          onTogglePopOut={controller.togglePopOut}
          onEnterCleanView={() => setCleanView(true)}
          onRequestClose={controller.requestClose}
          onJumpTo={playback.jumpTo}
        />

        <div className="yt-tp-body">
          {(showSettingsDrawer || showBookmarksDrawer || showRetakesDrawer || showAuditDrawer) &&
          !cleanView ? (
            <TeleprompterDrawerTabs
              showSettingsDrawer={showSettingsDrawer}
              showAuditDrawer={showAuditDrawer}
              showBookmarksDrawer={showBookmarksDrawer}
              showRetakesDrawer={showRetakesDrawer}
              redlineCount={redlines.redlineAuditItems.length}
              bookmarksCount={script.bookmarks?.length ?? 0}
              retakesCount={redlines.retakes.length}
              onToggleDrawer={toggleDrawer}
            />
          ) : null}
          {showSettingsDrawer && !cleanView ? (
            <TeleprompterStudioDeck
              settings={settings}
              settingsTab={settingsTab}
              onSelectSettingsTab={setSettingsTab}
              activeVersion={activeVersion}
              versions={script.versions}
              hasHost={Boolean(controller.host)}
              activeLineIdx={activeLineIdx}
              currentLine={redlines.currentLine}
              captureRecordingLocked={capture.status !== 'idle' && capture.status !== 'ready'}
              takeNumber={takeNumber}
              fillerCount={playback.fillerCount}
              showObsTestBanner={showObsTestBanner}
              onSwitchVersion={(versionId) => {
                onSwitchVersion(versionId);
                setIsPlaying(false);
                setCountdown(null);
                playback.jumpTo(0);
                setShowRetakesDrawer(false);
              }}
              onUpdateSetting={updateSetting}
              onSetOpaqueTheme={(theme) => {
                opaqueThemeRef.current = theme;
              }}
              onTapTempo={playback.handleTapTempo}
              onAutoFitTargetDuration={playback.handleAutoFitTargetDuration}
              onTriggerSlateFlash={triggerSlateFlash}
              onNextTake={() => setTakeNumber((n) => n + 1)}
              onMarkGoldenTake={redlines.handleMarkGoldenTake}
              onBeginInlineEdit={redlines.beginInlineEdit}
              onResetFillers={() => playback.setFillerCount(0)}
              onExportSrt={() => void redlines.handleExportSrt()}
              onExportVtt={() => void redlines.handleExportVtt()}
              onCopyChapters={() => void redlines.handleCopyChapters()}
              onToggleObsTestBanner={() => setShowObsTestBanner((v) => !v)}
              onCopySpoken={() => void redlines.handleCopySpoken()}
              onOpenShortcuts={() => setShowShortcuts(true)}
            />
          ) : null}

          {!cleanView && (showBookmarksDrawer || showRetakesDrawer || showAuditDrawer) ? (
            <TeleprompterReviewDrawers
              showBookmarksDrawer={showBookmarksDrawer}
              showRetakesDrawer={showRetakesDrawer}
              showAuditDrawer={showAuditDrawer}
              bookmarks={script.bookmarks ?? []}
              retakes={redlines.retakes}
              redlineAuditItems={redlines.redlineAuditItems}
              redlineMode={redlines.redlineMode}
              activeLineIdx={activeLineIdx}
              currentLine={redlines.currentLine}
              effectiveTranscript={redlines.effectiveTranscript}
              bookmarkNoteInput={redlines.bookmarkNoteInput}
              onChangeBookmarkNoteInput={redlines.setBookmarkNoteInput}
              onBookmarkCurrentLine={redlines.handleBookmarkCurrentLine}
              onJumpToBookmark={jumpToBookmark}
              onRemoveBookmark={onRemoveBookmark}
              onJumpTo={playback.jumpTo}
              onCopyRetakes={() => void redlines.handleCopyRetakes()}
              onUpdateRedlineMode={(mode) => updateSetting('redlineMode', mode)}
              onApplyTranscriptMutation={redlines.applyTranscriptMutation}
              speculateStrikeInput={redlines.speculateStrikeInput}
              speculateReplaceInput={redlines.speculateReplaceInput}
              speculateCommentInput={redlines.speculateCommentInput}
              editingAuditItem={redlines.editingAuditItem}
              onChangeSpeculateStrikeInput={redlines.setSpeculateStrikeInput}
              onChangeSpeculateReplaceInput={redlines.setSpeculateReplaceInput}
              onChangeSpeculateCommentInput={redlines.setSpeculateCommentInput}
              onSaveDrawerSpeculation={redlines.handleSaveDrawerSpeculation}
              onStartEditAuditItem={(item) => {
                redlines.setEditingAuditItem({
                  lineIndex: item.lineIndex,
                  spanIndex: item.annotationIndex,
                });
                redlines.setSpeculateStrikeInput(item.originalText);
                redlines.setSpeculateReplaceInput(item.replacementText);
                redlines.setSpeculateCommentInput(item.comment ?? '');
              }}
              onCancelEditAuditItem={() => {
                redlines.setEditingAuditItem(null);
                redlines.setSpeculateStrikeInput('');
                redlines.setSpeculateReplaceInput('');
                redlines.setSpeculateCommentInput('');
              }}
            />
          ) : null}

          <TeleprompterViewport
            script={script}
            activeVersion={activeVersion}
            takeNumber={takeNumber}
            settings={settings}
            cleanView={cleanView}
            showSlate={showSlate}
            countdown={countdown}
            scrollContainerRef={scrollContainerRef}
            lineRefs={lineRefs}
            transformStyle={transformStyle}
            visibleLines={redlines.visibleLines}
            allLines={redlines.allLines}
            activeLineIdx={activeLineIdx}
            activeWordIdx={activeWordIdx}
            activePosition={redlines.activePosition}
            focusRadius={focusRadius}
            redlineMode={redlines.redlineMode}
            effectiveTranscript={redlines.effectiveTranscript}
            editingLineIdx={redlines.editingLineIdx}
            editingLineText={redlines.editingLineText}
            inlineStrikeText={redlines.inlineStrikeText}
            inlineReplaceText={redlines.inlineReplaceText}
            inlineCommentText={redlines.inlineCommentText}
            showShortcuts={showShortcuts}
            notice={notice}
            capture={capture}
            host={controller.host}
            upcomingCue={redlines.upcomingCue}
            currentChapter={redlines.currentChapter}
            showResume={showResume}
            resumeLine={resumeLine}
            onJumpTo={playback.jumpTo}
            onBeginInlineEdit={redlines.beginInlineEdit}
            onChangeEditingLineText={redlines.setEditingLineText}
            onChangeInlineStrikeText={redlines.setInlineStrikeText}
            onChangeInlineReplaceText={redlines.setInlineReplaceText}
            onChangeInlineCommentText={redlines.setInlineCommentText}
            onCommitInlineEdit={redlines.commitInlineEdit}
            onCancelInlineEdit={() => redlines.setEditingLineIdx(null)}
            onInsertInlineRedline={redlines.handleInsertInlineRedline}
            onApplyTranscriptMutation={redlines.applyTranscriptMutation}
            onCloseShortcuts={() => setShowShortcuts(false)}
            onToggleShortcuts={() => setShowShortcuts((value) => !value)}
            onStartRecording={controller.startRecording}
            onPauseRecording={controller.pauseRecording}
            onResumeRecording={controller.resumeRecording}
            onStopRecording={controller.stopRecording}
            onUpdateSetting={updateSetting}
          />
        </div>
        {cleanView ? (
          <span className="sr-only">Clean view active. Press Alt+Shift+P to restore controls.</span>
        ) : null}
      </div>
    </div>
  );

  if (embedded && !controller.host) {
    return prompter;
  }
  // In the page it sits on <body> so the recording zoom (which transforms #root) leaves it alone.
  if (!controller.host) return createPortal(prompter, document.body);
  // The pop-out has no studio ancestor, so it brings its own token scope.
  return createPortal(
    <div className="yt-studio-shell yt-tp-pip-shell">{prompter}</div>,
    controller.host.mount,
  );
}
