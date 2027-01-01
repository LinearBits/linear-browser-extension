import { memo, useMemo, type MutableRefObject } from 'react';
import { Bookmark, Check, Repeat } from 'lucide-react';
import {
  acceptRedlineInTranscript,
  parseLineRedlineSpans,
  revertRedlineInTranscript,
} from './promptTranscript';
import type {
  ParsedTranscriptLine,
  TeleprompterSettings,
  YouTubeScriptBookmark,
} from './types';
import { isNumberOrComplexityToken, splitBionicWord } from './teleprompterModalHelpers';

export interface TeleprompterLineRowProps {
  line: ParsedTranscriptLine;
  lineRefs: MutableRefObject<Map<number, HTMLElement>>;
  settings: TeleprompterSettings;
  isActive: boolean;
  isPast: boolean;
  isFar: boolean;
  isLoopBound: boolean;
  lineBookmark: YouTubeScriptBookmark | undefined;
  activeWordIdx: number;
  redlineMode: NonNullable<TeleprompterSettings['redlineMode']>;
  effectiveTranscript: string;
  isEditing: boolean;
  editingLineText: string;
  inlineStrikeText: string;
  inlineReplaceText: string;
  inlineCommentText: string;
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
}

export const TeleprompterLineRow = memo(function TeleprompterLineRow({
  line,
  lineRefs,
  settings,
  isActive,
  isPast,
  isFar,
  isLoopBound,
  lineBookmark,
  activeWordIdx,
  redlineMode,
  effectiveTranscript,
  isEditing,
  editingLineText,
  inlineStrikeText,
  inlineReplaceText,
  inlineCommentText,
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
}: TeleprompterLineRowProps) {
  const lineSpans = useMemo(() => parseLineRedlineSpans(line.text), [line.text]);
  const cueSpans = useMemo(
    () => (line.cueBody && line.cueBody !== line.cueTag ? parseLineRedlineSpans(line.cueBody) : null),
    [line.cueBody, line.cueTag],
  );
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
        const spanWords = (span.replacementText ?? span.text).split(/\s+/).filter(Boolean);
        return spanWords.map((w, idx) => renderSpokenWord(w, `txt-${span.index}-${idx}`));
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
        return repWords.map((w, idx) => renderSpokenWord(w, `rep-${span.index}-${idx}`));
      }
      if (redlineMode === 'original') {
        const origWords = (span.originalText ?? '').split(/\s+/).filter(Boolean);
        return origWords.map((w, idx) => renderSpokenWord(w, `orig-${span.index}-${idx}`));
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
              {repWords.map((w, idx) => renderSpokenWord(w, `spec-rep-${span.index}-${idx}`))}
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
          <span className="yt-tp-redline-inline-actions" onClick={(e) => e.stopPropagation()}>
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

      {isEditing ? (
        <div className="yt-tp-inline-editor-stack" onClick={(e) => e.stopPropagation()}>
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
          {lineSpans.some((s) => s.kind !== 'text') ? renderLineSpans(lineSpans) : line.text}
        </div>
      ) : line.kind.startsWith('cue-') ? (
        <div className="yt-tp-cue-pill">
          <strong>[{line.cueTag ?? 'CUE'}]</strong>
          {cueSpans ? (
            <>
              {' '}
              {cueSpans.some((s) => s.kind !== 'text') ? renderLineSpans(cueSpans) : line.cueBody}
            </>
          ) : null}
        </div>
      ) : (
        <p className="yt-tp-spoken-text">{renderLineSpans(lineSpans)}</p>
      )}
    </div>
  );
});
