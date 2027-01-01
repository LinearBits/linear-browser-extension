import { useMemo, type CSSProperties, type MutableRefObject, type RefObject } from 'react';
import { AlignCenter, History, Keyboard, Wand2, X } from 'lucide-react';
import type {
  ParsedTranscriptLine,
  TeleprompterSettings,
  YouTubeScriptItem,
  YouTubeScriptVersion,
} from './types';
import { TeleprompterLineRow } from './TeleprompterLineRow';
import { TeleprompterRecorder, type RecorderCapture } from './TeleprompterRecorder';
import type { PopOutHost } from './usePromptPopOut';
import { COLUMN_WIDTH, SHORTCUTS } from './teleprompterModalHelpers';

export interface TeleprompterStageAndFooterProps {
  script: YouTubeScriptItem;
  activeVersion: YouTubeScriptVersion;
  takeNumber: number;
  settings: TeleprompterSettings;
  cleanView: boolean;
  showSlate: boolean;
  countdown: number | null;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  lineRefs: MutableRefObject<Map<number, HTMLElement>>;
  transformStyle: CSSProperties;
  visibleLines: ParsedTranscriptLine[];
  allLines: ParsedTranscriptLine[];
  activeLineIdx: number;
  activeWordIdx: number;
  activePosition: number;
  focusRadius: number;
  redlineMode: NonNullable<TeleprompterSettings['redlineMode']>;
  effectiveTranscript: string;
  editingLineIdx: number | null;
  editingLineText: string;
  inlineStrikeText: string;
  inlineReplaceText: string;
  inlineCommentText: string;
  showShortcuts: boolean;
  notice: string | null;
  capture: RecorderCapture;
  host: PopOutHost | null | undefined;
  upcomingCue: ParsedTranscriptLine | undefined;
  currentChapter: ParsedTranscriptLine | null;
  showResume: boolean;
  resumeLine: number | null;
  onJumpTo: (index: number) => void;
  onBeginInlineEdit: (lineIndex: number, currentRaw: string) => void;
  onChangeEditingLineText: (value: string) => void;
  onChangeInlineStrikeText: (value: string) => void;
  onChangeInlineReplaceText: (value: string) => void;
  onChangeInlineCommentText: (value: string) => void;
  onCommitInlineEdit: () => void;
  onCancelInlineEdit: () => void;
  onInsertInlineRedline: () => void;
  onApplyTranscriptMutation: (nextTranscript: string, noticeMsg: string) => void;
  onCloseShortcuts: () => void;
  onToggleShortcuts: () => void;
  onStartRecording: () => Promise<void>;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onStopRecording: () => void;
  onUpdateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
}

export function TeleprompterViewport({
  script,
  activeVersion,
  takeNumber,
  settings,
  cleanView,
  showSlate,
  countdown,
  scrollContainerRef,
  lineRefs,
  transformStyle,
  visibleLines,
  allLines,
  activeLineIdx,
  activeWordIdx,
  activePosition,
  focusRadius,
  redlineMode,
  effectiveTranscript,
  editingLineIdx,
  editingLineText,
  inlineStrikeText,
  inlineReplaceText,
  inlineCommentText,
  showShortcuts,
  notice,
  capture,
  host,
  upcomingCue,
  currentChapter,
  showResume,
  resumeLine,
  onJumpTo,
  onBeginInlineEdit,
  onChangeEditingLineText,
  onChangeInlineStrikeText,
  onChangeInlineReplaceText,
  onChangeInlineCommentText,
  onCommitInlineEdit,
  onCancelInlineEdit,
  onInsertInlineRedline,
  onApplyTranscriptMutation,
  onCloseShortcuts,
  onToggleShortcuts,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  onUpdateSetting,
}: TeleprompterStageAndFooterProps) {
  const bookmarksByLine = useMemo(() => {
    const map = new Map<number, NonNullable<YouTubeScriptItem['bookmarks']>[number]>();
    for (const b of script.bookmarks ?? []) {
      if (!b.versionId || b.versionId === activeVersion.id) {
        if (!map.has(b.lineIndex)) map.set(b.lineIndex, b);
      }
    }
    return map;
  }, [script.bookmarks, activeVersion.id]);

  return (
    <>
      <div className="yt-tp-stage-wrapper">
        {/* Visual Clapperboard Slate Flash */}
        {showSlate ? (
          <div className="yt-tp-slate-overlay" data-testid="tp-slate-overlay">
            <div className="yt-tp-slate-card">
              <div className="yt-tp-slate-stripes" />
              <div className="yt-tp-slate-meta">
                <span>LINEARBITS BROADCAST SLATE</span>
                <strong>{script.title}</strong>
                <div className="yt-tp-slate-grid">
                  <div>
                    <small>VERSION</small>
                    <b>{activeVersion.versionLabel}</b>
                  </div>
                  <div>
                    <small>TAKE</small>
                    <b>#{takeNumber}</b>
                  </div>
                  <div>
                    <small>PACE</small>
                    <b>{settings.wpm} WPM</b>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {countdown !== null ? (
          <div
            className="yt-tp-countdown"
            role="status"
            aria-live="assertive"
            data-testid="tp-countdown"
          >
            <span>Recording starts in</span>
            <strong>{countdown}</strong>
          </div>
        ) : null}
        {settings.showEyeLine ? (
          <div
            className={`yt-tp-eyeline-band ${settings.readingRuler ? 'is-ruler' : ''}`}
            style={{ top: `${settings.eyeLinePercent}%` }}
            aria-hidden="true"
          >
            <span className="yt-tp-eyeline-marker">EYE-LINE</span>
          </div>
        ) : null}

        <div
          ref={scrollContainerRef}
          className={`yt-tp-scroll ${settings.focusLines ? 'is-focus-lines' : ''}`}
          style={transformStyle}
          data-testid="yt-teleprompter-scroll"
        >
          <div
            className="yt-tp-lines-inner"
            style={{ maxWidth: COLUMN_WIDTH[settings.columnWidth] }}
          >
            {visibleLines.map((line, position) => {
              const isActive = line.index === activeLineIdx;
              const lineBookmark = bookmarksByLine.get(line.index);
              return (
                <TeleprompterLineRow
                  key={line.index}
                  line={line}
                  lineRefs={lineRefs}
                  settings={settings}
                  isActive={isActive}
                  isPast={line.index < activeLineIdx}
                  isFar={activePosition >= 0 && Math.abs(position - activePosition) > focusRadius}
                  isLoopBound={
                    line.index === settings.loopStartLine || line.index === settings.loopEndLine
                  }
                  lineBookmark={lineBookmark}
                  activeWordIdx={isActive ? activeWordIdx : -1}
                  redlineMode={redlineMode}
                  effectiveTranscript={effectiveTranscript}
                  isEditing={editingLineIdx === line.index}
                  editingLineText={editingLineText}
                  inlineStrikeText={inlineStrikeText}
                  inlineReplaceText={inlineReplaceText}
                  inlineCommentText={inlineCommentText}
                  onJumpTo={onJumpTo}
                  onBeginInlineEdit={onBeginInlineEdit}
                  onChangeEditingLineText={onChangeEditingLineText}
                  onChangeInlineStrikeText={onChangeInlineStrikeText}
                  onChangeInlineReplaceText={onChangeInlineReplaceText}
                  onChangeInlineCommentText={onChangeInlineCommentText}
                  onCommitInlineEdit={onCommitInlineEdit}
                  onCancelInlineEdit={onCancelInlineEdit}
                  onInsertInlineRedline={onInsertInlineRedline}
                  onApplyTranscriptMutation={onApplyTranscriptMutation}
                />
              );
            })}
          </div>
        </div>

        {showShortcuts && !cleanView ? (
          <div
            className="yt-tp-shortcuts"
            role="dialog"
            aria-label="Teleprompter shortcuts"
            data-testid="tp-shortcuts"
          >
            <div className="yt-tp-shortcuts-head">
              <strong>Shortcuts</strong>
              <button
                type="button"
                className="yt-tp-icon-btn"
                onClick={onCloseShortcuts}
                aria-label="Close shortcuts"
              >
                <X size={13} />
              </button>
            </div>
            <dl>
              {SHORTCUTS.map(([keys, label]) => (
                <div key={keys}>
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{label}</dd>
                </div>
              ))}
            </dl>
            <p>
              Popped out, the prompter floats above every app and stays out of tab and window shares;
              a whole-screen share still sees it. Tools draw on the studio tab, so share that tab.
            </p>
          </div>
        ) : null}

        {notice || capture.error ? (
          <div className="yt-tp-notice" role="status">
            {notice || capture.error}
          </div>
        ) : null}
      </div>

      <footer className="yt-tp-footer" hidden={cleanView}>
        <span className="yt-tp-footer-next">
          <span className="yt-tp-footer-label">Next</span>
          <strong>
            {upcomingCue
              ? `${upcomingCue.cumulativeTimestamp} ${upcomingCue.text}`
              : 'End of script'}
          </strong>
        </span>
        <TeleprompterRecorder
          capture={capture}
          popped={Boolean(host)}
          recordMic={settings.recordMic}
          onStart={onStartRecording}
          onPause={onPauseRecording}
          onResume={onResumeRecording}
          onStop={onStopRecording}
          onToggleMic={() => onUpdateSetting('recordMic', !settings.recordMic)}
        />
        {currentChapter ? (
          <span className="yt-tp-footer-chapter" title={currentChapter.text}>
            {currentChapter.text}
          </span>
        ) : null}
        <span className="yt-tp-footer-meta">
          Line {activeLineIdx + 1}/{allLines.length}
        </span>
        {showResume && resumeLine !== null ? (
          <button
            type="button"
            className="yt-tp-resume"
            onClick={() => onJumpTo(resumeLine)}
            data-testid="tp-resume-btn"
            title="Pick up where the last take stopped"
          >
            <History size={11} />
            Resume line {resumeLine + 1}
          </button>
        ) : null}
        <button
          type="button"
          className={`yt-tp-footer-keys ${settings.bionicReading ? 'is-active' : ''}`}
          onClick={() => onUpdateSetting('bionicReading', !settings.bionicReading)}
          aria-label="Toggle bionic reading"
          aria-pressed={Boolean(settings.bionicReading)}
          title="Toggle Bionic Reading word stems"
        >
          <Wand2 size={11} />
        </button>
        <button
          type="button"
          className={`yt-tp-footer-keys ${settings.focusLines ? 'is-active' : ''}`}
          onClick={() => onUpdateSetting('focusLines', !settings.focusLines)}
          aria-label="Focus lines"
          aria-pressed={settings.focusLines}
          title="Dim all but the lines around the eye-line · F"
        >
          <AlignCenter size={11} />
        </button>
        <button
          type="button"
          className="yt-tp-footer-keys"
          onClick={onToggleShortcuts}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts · ?"
        >
          <Keyboard size={11} />
        </button>
      </footer>
    </>
  );
}
