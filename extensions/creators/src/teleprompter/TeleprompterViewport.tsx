import { type CSSProperties, type MutableRefObject, type RefObject } from 'react';
import {
  AlignCenter,
  Bookmark,
  Check,
  Download,
  History,
  Keyboard,
  Mic,
  Pause,
  Play,
  Repeat,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  acceptRedlineInTranscript,
  parseLineRedlineSpans,
  revertRedlineInTranscript,
} from './promptTranscript';
import type {
  ParsedTranscriptLine,
  TeleprompterSettings,
  YouTubeScriptItem,
  YouTubeScriptVersion,
} from './types';
import type { PopOutHost } from './usePromptPopOut';
import {
  COLUMN_WIDTH,
  SHORTCUTS,
  clock,
  isNumberOrComplexityToken,
  splitBionicWord,
} from './teleprompterModalHelpers';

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
  capture: {
    status: string;
    supported: boolean;
    error: string | null;
    elapsed: number;
    hasClip: boolean;
    surface: 'browser' | 'window' | 'monitor' | null;
    download: () => void;
    dismissClip: () => void;
  };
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
              const isPast = line.index < activeLineIdx;
              const isFar =
                activePosition >= 0 && Math.abs(position - activePosition) > focusRadius;
              const isLoopBound =
                line.index === settings.loopStartLine || line.index === settings.loopEndLine;
              const lineBookmark = (script.bookmarks ?? []).find(
                (b) =>
                  b.lineIndex === line.index && (!b.versionId || b.versionId === activeVersion.id),
              );
              const lineSpans = parseLineRedlineSpans(line.text);
              let lineWordCursor = 0;

              const renderSpokenWord = (word: string, keyPrefix: string) => {
                const wIdx = lineWordCursor++;
                const chunkSize = settings.phraseChunkWords ?? 1;
                const isWordInActiveChunk =
                  isActive && wIdx >= activeWordIdx && wIdx < activeWordIdx + chunkSize;
                const isSpoken = isActive && wIdx < activeWordIdx;

                if (settings.showPhonetics && word === '//') {
                  return (
                    <span
                      key={`${keyPrefix}-${wIdx}`}
                      className="yt-tp-breath-mark"
                      title="Breath pause"
                    >
                      🫁{' '}
                    </span>
                  );
                }

                const isNumeric = settings.highlightNumbers && isNumberOrComplexityToken(word);
                const [bionicBold, bionicRest] = settings.bionicReading
                  ? splitBionicWord(word)
                  : ['', word];

                return (
                  <span
                    key={`${keyPrefix}-${wIdx}`}
                    className={`yt-tp-word ${
                      isWordInActiveChunk ? 'is-word-active' : isSpoken ? 'is-word-spoken' : ''
                    } ${isNumeric ? 'is-word-numeric' : ''}`}
                  >
                    {settings.bionicReading ? (
                      <>
                        <b className="yt-tp-bionic-head">{bionicBold}</b>
                        {bionicRest}{' '}
                      </>
                    ) : (
                      `${word} `
                    )}
                  </span>
                );
              };

              const renderLineSpans = (spansToRender: typeof lineSpans) =>
                spansToRender.map((span) => {
                  const spanKey = span.annotationIndex ?? span.index;
                  if (span.kind === 'text') {
                    const spanWords = (span.replacementText ?? span.text)
                      .split(/\s+/)
                      .filter(Boolean);
                    return spanWords.map((w, idx) =>
                      renderSpokenWord(w, `txt-${span.index}-${idx}`),
                    );
                  }

                  if (span.kind === 'comment') {
                    if (redlineMode !== 'speculate') return null;
                    return (
                      <span
                        key={`cmt-${span.index}`}
                        className="yt-tp-redline-comment"
                        data-testid="tp-redline-comment"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>💬 {span.comment}</span>
                        <button
                          type="button"
                          className="yt-tp-redline-act is-accept"
                          title="Resolve comment"
                          aria-label="Resolve inline comment"
                          onClick={() =>
                            onApplyTranscriptMutation(
                              acceptRedlineInTranscript(effectiveTranscript, line.index, spanKey),
                              'Resolved comment',
                            )
                          }
                        >
                          ✓
                        </button>
                      </span>
                    );
                  }

                  if (redlineMode === 'replacement') {
                    const repWords = (span.replacementText ?? '').split(/\s+/).filter(Boolean);
                    return repWords.map((w, idx) =>
                      renderSpokenWord(w, `rep-${span.index}-${idx}`),
                    );
                  }
                  if (redlineMode === 'original') {
                    const origWords = (span.originalText ?? '').split(/\s+/).filter(Boolean);
                    return origWords.map((w, idx) =>
                      renderSpokenWord(w, `orig-${span.index}-${idx}`),
                    );
                  }

                  const repWords = (span.replacementText ?? '').split(/\s+/).filter(Boolean);
                  return (
                    <span
                      key={`redline-${span.index}`}
                      className="yt-tp-redline-group"
                      data-testid="tp-redline-group"
                    >
                      {span.originalText ? (
                        <del className="yt-tp-redline-del" data-testid="tp-redline-del">
                          {span.originalText}
                        </del>
                      ) : null}{' '}
                      {repWords.length > 0 ? (
                        <ins className="yt-tp-redline-ins" data-testid="tp-redline-ins">
                          {repWords.map((w, idx) =>
                            renderSpokenWord(w, `spec-rep-${span.index}-${idx}`),
                          )}
                        </ins>
                      ) : null}
                      {span.comment ? (
                        <span
                          className="yt-tp-redline-comment"
                          data-testid="tp-redline-comment"
                          title={span.comment}
                        >
                          💬 {span.comment}
                        </span>
                      ) : null}
                      <span
                        className="yt-tp-redline-inline-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className="yt-tp-redline-act is-accept"
                          title="Accept replacement"
                          aria-label="Accept inline redline"
                          onClick={() =>
                            onApplyTranscriptMutation(
                              acceptRedlineInTranscript(effectiveTranscript, line.index, spanKey),
                              'Accepted speculation',
                            )
                          }
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          className="yt-tp-redline-act is-revert"
                          title="Revert to original"
                          aria-label="Revert inline redline"
                          onClick={() =>
                            onApplyTranscriptMutation(
                              revertRedlineInTranscript(effectiveTranscript, line.index, spanKey),
                              'Reverted to original',
                            )
                          }
                        >
                          ↺
                        </button>
                      </span>{' '}
                    </span>
                  );
                });

              return (
                <div
                  key={line.index}
                  ref={(el) => {
                    if (el) lineRefs.current.set(line.index, el);
                    else lineRefs.current.delete(line.index);
                  }}
                  className={`yt-tp-line kind-${line.kind} ${isActive ? 'is-active' : ''} ${
                    isPast ? 'is-past' : ''
                  } ${isFar ? 'is-far' : ''} ${lineBookmark ? 'is-bookmarked' : ''} ${
                    isLoopBound ? 'is-loop-bound' : ''
                  }`}
                  onClick={() => onJumpTo(line.index)}
                  onDoubleClick={() => onBeginInlineEdit(line.index, line.raw)}
                >
                  <div className="yt-tp-line-gutter">
                    <span className="yt-tp-line-time">{line.cumulativeTimestamp}</span>
                    {lineBookmark ? (
                      <span
                        className="yt-tp-line-bm-badge"
                        title={lineBookmark.note || 'Bookmarked line'}
                      >
                        <Bookmark size={10} />
                      </span>
                    ) : null}
                    {isLoopBound ? (
                      <span className="yt-tp-line-loop-badge" title="Loop boundary">
                        <Repeat size={10} />
                      </span>
                    ) : null}
                  </div>

                  {editingLineIdx === line.index ? (
                    <div
                      className="yt-tp-inline-editor-stack"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="yt-tp-inline-editor">
                        <input
                          type="text"
                          value={editingLineText}
                          onChange={(e) => onChangeEditingLineText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') onCommitInlineEdit();
                            else if (e.key === 'Escape') onCancelInlineEdit();
                          }}
                          aria-label="Edit teleprompter line text"
                        />
                        <button
                          type="button"
                          className="yt-tp-btn is-accent"
                          onClick={onCommitInlineEdit}
                          aria-label="Save edited line"
                        >
                          <Check size={12} /> Save
                        </button>
                        <button
                          type="button"
                          className="yt-tp-btn"
                          onClick={onCancelInlineEdit}
                          aria-label="Cancel line edit"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="yt-tp-inline-redline-bar">
                        <input
                          type="text"
                          value={inlineStrikeText}
                          onChange={(e) => onChangeInlineStrikeText(e.target.value)}
                          placeholder="Strike words..."
                          aria-label="Inline strike words"
                        />
                        <input
                          type="text"
                          value={inlineReplaceText}
                          onChange={(e) => onChangeInlineReplaceText(e.target.value)}
                          placeholder="Replace with..."
                          aria-label="Inline replacement words"
                        />
                        <input
                          type="text"
                          value={inlineCommentText}
                          onChange={(e) => onChangeInlineCommentText(e.target.value)}
                          placeholder="Audit comment..."
                          aria-label="Inline audit comment"
                        />
                        <button
                          type="button"
                          className="yt-tp-btn"
                          onClick={onInsertInlineRedline}
                          data-testid="tp-inline-add-redline-btn"
                        >
                          + Strike / Comment
                        </button>
                      </div>
                    </div>
                  ) : line.kind === 'chapter' ? (
                    <div className="yt-tp-chapter-banner">
                      {lineSpans.some((s) => s.kind !== 'text')
                        ? renderLineSpans(lineSpans)
                        : line.text}
                    </div>
                  ) : line.kind.startsWith('cue-') ? (
                    <div className="yt-tp-cue-pill">
                      <strong>[{line.cueTag ?? 'CUE'}]</strong>
                      {line.cueBody && line.cueBody !== line.cueTag ? (
                        <>
                          {' '}
                          {parseLineRedlineSpans(line.cueBody).some((s) => s.kind !== 'text')
                            ? renderLineSpans(parseLineRedlineSpans(line.cueBody))
                            : line.cueBody}
                        </>
                      ) : null}
                    </div>
                  ) : (
                    <p className="yt-tp-spoken-text">{renderLineSpans(lineSpans)}</p>
                  )}
                </div>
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
        <div className="yt-tp-capture" role="group" aria-label="Screen recorder">
          {capture.status === 'idle' || capture.status === 'ready' ? (
            <>
              <button
                type="button"
                className="yt-tp-capture-record"
                onClick={() => void onStartRecording()}
                disabled={!capture.supported}
                aria-label="Record Chrome screen"
                title={
                  !capture.supported
                    ? 'Screen recording is unavailable in this browser'
                    : host
                      ? 'Choose a Chrome tab or window to keep the prompter out of the recording'
                      : 'Pop out first to keep the prompter out of the recording'
                }
              >
                <span className="yt-tp-capture-dot" /> Record
              </button>
              <button
                type="button"
                className={`yt-tp-footer-keys ${settings.recordMic ? 'is-active' : ''}`}
                onClick={() => onUpdateSetting('recordMic', !settings.recordMic)}
                aria-label="Include microphone in recording"
                aria-pressed={settings.recordMic}
                title={settings.recordMic ? 'Microphone included' : 'Include microphone audio'}
              >
                <Mic size={11} />
              </button>
              {capture.hasClip ? (
                <>
                  <button
                    type="button"
                    className="yt-tp-footer-keys"
                    onClick={capture.download}
                    aria-label="Save recording again"
                    title="Save the last recording again"
                  >
                    <Download size={11} />
                  </button>
                  <button
                    type="button"
                    className="yt-tp-footer-keys"
                    onClick={capture.dismissClip}
                    aria-label="Clear saved take"
                    title="Saved it — clear the take from memory"
                  >
                    <X size={11} />
                  </button>
                </>
              ) : null}
            </>
          ) : capture.status === 'choosing' || capture.status === 'saving' ? (
            <span className="yt-tp-capture-state" role="status">
              {capture.status === 'choosing' ? 'Choosing…' : 'Saving…'}
            </span>
          ) : (
            <>
              <span
                className={`yt-tp-capture-timer ${capture.status === 'paused' ? 'is-paused' : ''}`}
                role="status"
                title={
                  capture.surface === 'monitor'
                    ? 'Whole-screen capture includes the prompter'
                    : 'Recording locally'
                }
              >
                <span className="yt-tp-capture-dot" /> {clock(capture.elapsed)}
              </span>
              <button
                type="button"
                className="yt-tp-footer-keys"
                onClick={capture.status === 'paused' ? onResumeRecording : onPauseRecording}
                aria-label={capture.status === 'paused' ? 'Resume recording' : 'Pause recording'}
                title="Pause / resume · Alt+Shift+J"
              >
                {capture.status === 'paused' ? <Play size={11} /> : <Pause size={11} />}
              </button>
              <button
                type="button"
                className="yt-tp-footer-keys"
                onClick={onStopRecording}
                aria-label="Stop and save recording"
                title="Stop and save · Alt+Shift+K"
              >
                <Square size={10} />
              </button>
              {capture.surface === 'monitor' ? (
                <span
                  className="yt-tp-capture-warning"
                  title="Whole-screen capture includes the floating prompter"
                >
                  Prompt visible
                </span>
              ) : null}
            </>
          )}
        </div>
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
