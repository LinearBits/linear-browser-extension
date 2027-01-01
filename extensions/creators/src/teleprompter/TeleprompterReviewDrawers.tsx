import { useRef, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  ListTree,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import {
  acceptAllRedlinesInTranscript,
  acceptRedlineInTranscript,
  resolveRedlineText,
  revertAllRedlinesInTranscript,
  revertRedlineInTranscript,
} from './promptTranscript';
import type {
  ParsedTranscriptLine,
  ScriptRedlineAuditItem,
  TeleprompterRedlineMode,
  YouTubeScriptBookmark,
  YouTubeScriptRetake,
} from './types';

export function TeleprompterDrawerTabs({
  showSettingsDrawer,
  showAuditDrawer,
  showBookmarksDrawer,
  showRetakesDrawer,
  redlineCount,
  bookmarksCount,
  retakesCount,
  onToggleDrawer,
}: {
  showSettingsDrawer: boolean;
  showAuditDrawer: boolean;
  showBookmarksDrawer: boolean;
  showRetakesDrawer: boolean;
  redlineCount: number;
  bookmarksCount: number;
  retakesCount: number;
  onToggleDrawer: (drawer: 'settings' | 'bookmarks' | 'retakes' | 'audit') => void;
}) {
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabs: Array<{
    id: 'settings' | 'audit' | 'bookmarks' | 'retakes';
    active: boolean;
    label: string;
    icon: typeof Sliders;
  }> = [
    { id: 'settings', active: showSettingsDrawer, label: 'Studio Deck', icon: Sliders },
    { id: 'audit', active: showAuditDrawer, label: `Redlines (${redlineCount})`, icon: Sparkles },
    {
      id: 'bookmarks',
      active: showBookmarksDrawer,
      label: `Bookmarks (${bookmarksCount})`,
      icon: Bookmark,
    },
    {
      id: 'retakes',
      active: showRetakesDrawer,
      label: `Retakes (${retakesCount})`,
      icon: ListTree,
    },
  ];
  const activeIndex = tabs.findIndex((t) => t.active);
  const tabIndexFor = (index: number) =>
    activeIndex === -1 ? (index === 0 ? 0 : -1) : index === activeIndex ? 0 : -1;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = tablistRef.current;
    if (!list) return;
    const isRtl =
      typeof window !== 'undefined' &&
      typeof window.getComputedStyle === 'function' &&
      window.getComputedStyle(list).direction === 'rtl';
    let targetIndex = -1;
    const current = Math.max(0, activeIndex);
    if (event.key === 'ArrowRight') {
      targetIndex = (current + (isRtl ? -1 : 1) + tabs.length) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      targetIndex = (current + (isRtl ? 1 : -1) + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = tabs.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const targetTab = tabs[targetIndex];
    if (!targetTab) return;
    if (!targetTab.active) onToggleDrawer(targetTab.id);
    const buttons = list.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons[targetIndex]?.focus();
  };

  return (
    <div
      ref={tablistRef}
      className="yt-tp-unified-drawer-tabs"
      role="tablist"
      aria-label="Teleprompter studio drawer sections"
      data-testid="tp-unified-drawer-tabs"
      onKeyDown={handleKeyDown}
    >
      {tabs.map((tab, index) => {
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            id={`tp-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={tab.active}
            aria-controls={`tp-panel-${tab.id}`}
            tabIndex={tabIndexFor(index)}
            className={`yt-tp-unified-tab ${tab.active ? 'is-active' : ''}`}
            onClick={() => onToggleDrawer(tab.id)}
          >
            <Icon size={12} aria-hidden="true" /> {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export interface TeleprompterReviewDrawersProps {
  showBookmarksDrawer: boolean;
  showRetakesDrawer: boolean;
  showAuditDrawer: boolean;
  bookmarks: YouTubeScriptBookmark[];
  retakes: YouTubeScriptRetake[];
  redlineAuditItems: ScriptRedlineAuditItem[];
  redlineMode: TeleprompterRedlineMode;
  activeLineIdx: number;
  currentLine: ParsedTranscriptLine | undefined;
  effectiveTranscript: string;
  bookmarkNoteInput: string;
  onChangeBookmarkNoteInput: (value: string) => void;
  onBookmarkCurrentLine: () => void;
  onJumpToBookmark: (direction: 'prev' | 'next') => void;
  onRemoveBookmark: ((bookmarkId: string) => void) | undefined;
  onJumpTo: (lineIndex: number) => void;
  onCopyRetakes: () => void;
  onUpdateRedlineMode: (mode: TeleprompterRedlineMode) => void;
  onApplyTranscriptMutation: (nextTranscript: string, notice: string) => void;
  speculateStrikeInput: string;
  speculateReplaceInput: string;
  speculateCommentInput: string;
  editingAuditItem: { lineIndex: number; spanIndex: number } | null;
  onChangeSpeculateStrikeInput: Dispatch<SetStateAction<string>>;
  onChangeSpeculateReplaceInput: (value: string) => void;
  onChangeSpeculateCommentInput: (value: string) => void;
  onSaveDrawerSpeculation: () => void;
  onStartEditAuditItem: (item: ScriptRedlineAuditItem) => void;
  onCancelEditAuditItem: () => void;
}

/** Bookmarks, retakes log, and redline speculation drawers inside the teleprompter. */
export function TeleprompterReviewDrawers({
  showBookmarksDrawer,
  showRetakesDrawer,
  showAuditDrawer,
  bookmarks,
  retakes,
  redlineAuditItems,
  redlineMode,
  activeLineIdx,
  currentLine,
  effectiveTranscript,
  bookmarkNoteInput,
  onChangeBookmarkNoteInput,
  onBookmarkCurrentLine,
  onJumpToBookmark,
  onRemoveBookmark,
  onJumpTo,
  onCopyRetakes,
  onUpdateRedlineMode,
  onApplyTranscriptMutation,
  speculateStrikeInput,
  speculateReplaceInput,
  speculateCommentInput,
  editingAuditItem,
  onChangeSpeculateStrikeInput,
  onChangeSpeculateReplaceInput,
  onChangeSpeculateCommentInput,
  onSaveDrawerSpeculation,
  onStartEditAuditItem,
  onCancelEditAuditItem,
}: TeleprompterReviewDrawersProps) {
  return (
    <>
      {showBookmarksDrawer ? (
        <div
          id="tp-panel-bookmarks"
          role="tabpanel"
          aria-labelledby="tp-tab-bookmarks"
          className="yt-tp-drawer"
          data-testid="tp-bookmarks-drawer"
        >
          <div className="yt-tp-drawer-row yt-tp-bm-add-row">
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={() => onJumpToBookmark('prev')}
              title="Previous line bookmark"
              aria-label="Previous Bookmark"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={() => onJumpToBookmark('next')}
              title="Next line bookmark"
              aria-label="Next Bookmark"
            >
              <ChevronRight size={14} />
            </button>
            <input
              type="text"
              value={bookmarkNoteInput}
              onChange={(e) => onChangeBookmarkNoteInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onBookmarkCurrentLine();
              }}
              placeholder="Note for this line (e.g. pause before the bug reveal)"
              aria-label="Teleprompter bookmark note"
            />
            <button type="button" className="yt-tp-btn is-accent" onClick={onBookmarkCurrentLine}>
              <BookmarkPlus size={13} />
              Bookmark line
            </button>
          </div>
          <div className="yt-tp-drawer-row" aria-label="Quick bookmark notes">
            {(['Pause here', 'Slow down', 'Retake', 'Energy up'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                className={`yt-tp-chip ${bookmarkNoteInput === preset ? 'is-active' : ''}`}
                onClick={() => onChangeBookmarkNoteInput(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="yt-tp-bm-list">
            {bookmarks.length === 0 ? (
              <span className="yt-tp-bm-empty">
                No bookmarks yet. Bookmark a line to jump back to it.
              </span>
            ) : (
              bookmarks.map((bm) => (
                <div key={bm.id} className="yt-tp-bm-entry">
                  <button
                    type="button"
                    className={`yt-tp-bm-chip ${bm.lineIndex === activeLineIdx ? 'is-active' : ''}`}
                    onClick={() => onJumpTo(bm.lineIndex)}
                  >
                    <strong>{bm.timestampLabel}</strong>
                    <span>{bm.note || bm.excerpt}</span>
                  </button>
                  {onRemoveBookmark ? (
                    <button
                      type="button"
                      className="yt-tp-bm-remove"
                      onClick={() => onRemoveBookmark(bm.id)}
                      aria-label={`Remove bookmark at ${bm.timestampLabel}`}
                      title="Remove bookmark"
                    >
                      <X size={12} />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {showRetakesDrawer ? (
        <div
          id="tp-panel-retakes"
          role="tabpanel"
          aria-labelledby="tp-tab-retakes"
          className="yt-tp-drawer"
          data-testid="tp-retake-drawer"
        >
          <div className="yt-tp-retake-heading">
            <strong>Retakes this session ({retakes.length})</strong>
            <button
              type="button"
              className="yt-tp-btn is-accent"
              onClick={onCopyRetakes}
              disabled={retakes.length === 0}
              aria-label="Copy retake log"
            >
              <Copy size={13} /> Copy log
            </button>
          </div>
          {retakes.length === 0 ? (
            <p>Mark a retake (R) or golden take (G) while reading to build a pickup list.</p>
          ) : null}
          <div className="yt-tp-retake-list">
            {retakes.map((entry, index) => (
              <button
                key={`${entry.time}-${index}`}
                type="button"
                className={`yt-tp-retake-entry ${entry.kind === 'golden' ? 'is-golden' : ''}`}
                onClick={() => onJumpTo(entry.lineIndex)}
              >
                <strong>{entry.time}</strong>
                <span>
                  Line {entry.lineIndex + 1} · {entry.text}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {showAuditDrawer ? (
        <div
          id="tp-panel-audit"
          role="tabpanel"
          aria-labelledby="tp-tab-audit"
          className="yt-tp-drawer yt-tp-audit-drawer"
          data-testid="tp-audit-drawer"
        >
          <div className="yt-tp-drawer-row yt-tp-audit-head-row">
            <div className="yt-tp-seg" role="group" aria-label="Teleprompter redline display mode">
              <span>Redline View (S)</span>
              {(
                [
                  ['speculate', 'Speculate (Show Both)'],
                  ['replacement', 'Clean Replacement'],
                  ['original', 'Original'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  className={`yt-tp-chip ${redlineMode === modeKey ? 'is-active' : ''}`}
                  onClick={() => onUpdateRedlineMode(modeKey)}
                  aria-pressed={redlineMode === modeKey}
                  data-testid={`tp-redline-mode-${modeKey}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {redlineAuditItems.length > 0 ? (
              <div className="yt-tp-audit-batch-actions">
                <button
                  type="button"
                  className="yt-tp-btn is-accent"
                  onClick={() =>
                    onApplyTranscriptMutation(
                      acceptAllRedlinesInTranscript(effectiveTranscript),
                      `Accepted all ${redlineAuditItems.length} speculations`,
                    )
                  }
                  data-testid="tp-accept-all-redlines-btn"
                >
                  <Check size={12} /> Accept all ({redlineAuditItems.length})
                </button>
                <button
                  type="button"
                  className="yt-tp-btn"
                  onClick={() =>
                    onApplyTranscriptMutation(
                      revertAllRedlinesInTranscript(effectiveTranscript),
                      'Reverted all speculations to original',
                    )
                  }
                  data-testid="tp-revert-all-redlines-btn"
                >
                  <RotateCcw size={12} /> Revert all
                </button>
              </div>
            ) : null}
          </div>

          {currentLine ? (
            <div className="yt-tp-audit-word-picker">
              <span className="yt-tp-audit-picker-label">
                Click words on Line {(editingAuditItem?.lineIndex ?? currentLine.index) + 1} to
                strike:
              </span>
              <div className="yt-tp-audit-word-chips">
                {resolveRedlineText(currentLine.text, 'replacement')
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 28)
                  .map((word, idx) => {
                    const cleanWord = word.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{M}\p{N}_]+$/gu, '') || word;
                    return (
                      <button
                        key={`${idx}-${word}`}
                        type="button"
                        className="yt-tp-chip yt-tp-word-pick-chip"
                        onClick={() =>
                          onChangeSpeculateStrikeInput((prev) =>
                            prev ? `${prev} ${cleanWord}` : cleanWord,
                          )
                        }
                        title={`Add "${cleanWord}" to strike list`}
                      >
                        {word}
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : null}

          <div className="yt-tp-drawer-row yt-tp-audit-composer-row">
            <input
              type="text"
              value={speculateStrikeInput}
              onChange={(e) => onChangeSpeculateStrikeInput(e.target.value)}
              placeholder="Strike out words (blank = comment only)..."
              aria-label="Words to strike out"
              data-testid="tp-speculate-strike-input"
            />
            <input
              type="text"
              value={speculateReplaceInput}
              onChange={(e) => onChangeSpeculateReplaceInput(e.target.value)}
              placeholder="Replace with alternative words..."
              aria-label="Replacement words"
              data-testid="tp-speculate-replace-input"
            />
            <input
              type="text"
              value={speculateCommentInput}
              onChange={(e) => onChangeSpeculateCommentInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
                  e.preventDefault();
                  onSaveDrawerSpeculation();
                }
              }}
              placeholder="Audit note / why speculate?..."
              aria-label="Speculation or audit comment"
              data-testid="tp-speculate-comment-input"
            />
            <button
              type="button"
              className="yt-tp-btn is-accent"
              onClick={onSaveDrawerSpeculation}
              data-testid="tp-add-speculation-btn"
            >
              <Plus size={12} />
              {editingAuditItem ? 'Update Speculation' : 'Add Speculation'}
            </button>
            {editingAuditItem ? (
              <button type="button" className="yt-tp-btn" onClick={onCancelEditAuditItem}>
                Cancel
              </button>
            ) : null}
          </div>

          <div className="yt-tp-audit-list" data-testid="tp-audit-list">
            {redlineAuditItems.length === 0 ? (
              <span className="yt-tp-bm-empty">
                No active strikethroughs, word replacements, or audit comments. Add one above or
                double-click any line to speculate while reading.
              </span>
            ) : (
              redlineAuditItems.map((item) => (
                <div
                  key={item.id}
                  className={`yt-tp-audit-entry ${item.lineIndex === activeLineIdx ? 'is-active' : ''}`}
                  data-testid={`tp-audit-entry-${item.id}`}
                >
                  <button
                    type="button"
                    className="yt-tp-audit-entry-main"
                    onClick={() => onJumpTo(item.lineIndex)}
                  >
                    <span className="yt-tp-audit-meta">
                      {item.timestampLabel} · L{item.lineIndex + 1}
                    </span>
                    <span className="yt-tp-audit-diff">
                      {item.originalText ? (
                        <del className="yt-tp-audit-del">{item.originalText}</del>
                      ) : null}
                      {item.replacementText ? (
                        <ins className="yt-tp-audit-ins">→ {item.replacementText}</ins>
                      ) : null}
                      {item.comment ? (
                        <span className="yt-tp-audit-comment">💬 {item.comment}</span>
                      ) : null}
                    </span>
                  </button>
                  <div className="yt-tp-audit-entry-actions">
                    <button
                      type="button"
                      className="yt-tp-audit-act is-accept"
                      onClick={() =>
                        onApplyTranscriptMutation(
                          acceptRedlineInTranscript(
                            effectiveTranscript,
                            item.lineIndex,
                            item.annotationIndex,
                          ),
                          `Accepted speculation on line ${item.lineIndex + 1}`,
                        )
                      }
                      title="Accept replacement / resolve comment"
                      aria-label={`Accept speculation on line ${item.lineIndex + 1}`}
                      data-testid={`tp-accept-redline-${item.id}`}
                    >
                      <Check size={11} />
                    </button>
                    <button
                      type="button"
                      className="yt-tp-audit-act is-revert"
                      onClick={() =>
                        onApplyTranscriptMutation(
                          revertRedlineInTranscript(
                            effectiveTranscript,
                            item.lineIndex,
                            item.annotationIndex,
                          ),
                          `Reverted speculation on line ${item.lineIndex + 1}`,
                        )
                      }
                      title="Revert to original words"
                      aria-label={`Revert speculation on line ${item.lineIndex + 1}`}
                      data-testid={`tp-revert-redline-${item.id}`}
                    >
                      <RotateCcw size={11} />
                    </button>
                    <button
                      type="button"
                      className="yt-tp-audit-act"
                      onClick={() => {
                        onJumpTo(item.lineIndex);
                        onStartEditAuditItem(item);
                      }}
                      title="Edit this speculation"
                      aria-label={`Edit speculation on line ${item.lineIndex + 1}`}
                      data-testid={`tp-edit-redline-${item.id}`}
                    >
                      <Edit3 size={11} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
