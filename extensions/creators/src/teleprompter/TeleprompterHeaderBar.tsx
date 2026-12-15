import { useId, useRef, type CSSProperties } from 'react';
import {
  Bookmark,
  Contrast,
  Edit3,
  EyeOff,
  Flag,
  Layers,
  ListTree,
  Mic,
  Minus,
  MoreHorizontal,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Search,
  Sliders,
  Sparkles,
  Star,
  Undo2,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_COLOR_NAMES,
  type RecordingToolsCommand,
  type RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import type { ParsedTranscriptLine, TeleprompterSettings } from './types';
import { popOutFailureMessage, type PopOutHost } from './usePromptPopOut';
import { RECORDING_TOOLS, TOOL_ICONS, clock } from './teleprompterModalHelpers';

export interface TeleprompterHeaderBarProps {
  cleanView: boolean;
  isPlaying: boolean;
  countdown: number | null;
  elapsedSeconds: number;
  remainingSeconds: number;
  totalSeconds: number;
  isOvertime: boolean;
  pace: { tone: string; label: string } | null;
  liveRollingWpm: number | null;
  settings: TeleprompterSettings;
  compactControls: boolean;
  tools: RecordingToolsSnapshot | null;
  toolTarget: string | null;
  colorIndex: number;
  showRemoteToolsDeck: boolean;
  showCompactActions: boolean;
  voiceActive: boolean;
  voiceStatus: string;
  fillerCount: number;
  showSearchBar: boolean;
  searchQuery: string;
  searchMatches: ParsedTranscriptLine[];
  showAuditDrawer: boolean;
  redlineAuditCount: number;
  showBookmarksDrawer: boolean;
  bookmarksCount: number;
  retakesCount: number;
  showRetakesDrawer: boolean;
  showSettingsDrawer: boolean;
  pipHost?: PopOutHost | null | undefined;
  host: PopOutHost | null | undefined;
  support: 'ready' | 'embedded' | 'unsupported';
  progress: number;
  chapters: ParsedTranscriptLine[];
  allLines: ParsedTranscriptLine[];
  currentChapter: ParsedTranscriptLine | null;
  currentLine: ParsedTranscriptLine | undefined;
  showObsTestBanner: boolean;
  onTogglePlayback: () => void;
  onResetPrompter: () => void;
  onSendTool: (command: RecordingToolsCommand) => void;
  onToggleRemoteToolsDeck: () => void;
  onNudgeWpm: (delta: number) => void;
  onToggleCompactActions: () => void;
  onToggleVoiceActive: () => void;
  onToggleSearchBar: () => void;
  onChangeSearchQuery: (query: string) => void;
  onCloseSearchBar: () => void;
  onBeginInlineEdit: (lineIndex: number, currentRaw: string) => void;
  onToggleDrawer: (drawer: 'settings' | 'bookmarks' | 'retakes' | 'audit') => void;
  onMarkRetake: () => void;
  onMarkGoldenTake: () => void;
  onToggleTransparent: () => void;
  onTogglePopOut: () => void;
  onEnterCleanView: () => void;
  onRequestClose: () => void;
  onJumpTo: (index: number) => void;
}

export function TeleprompterHeaderBar({
  cleanView,
  isPlaying,
  countdown,
  elapsedSeconds,
  remainingSeconds,
  totalSeconds,
  isOvertime,
  pace,
  liveRollingWpm,
  settings,
  compactControls,
  tools,
  toolTarget,
  colorIndex,
  showRemoteToolsDeck,
  showCompactActions,
  voiceActive,
  voiceStatus,
  fillerCount,
  showSearchBar,
  searchQuery,
  searchMatches,
  showAuditDrawer,
  redlineAuditCount,
  showBookmarksDrawer,
  bookmarksCount,
  retakesCount,
  showRetakesDrawer,
  showSettingsDrawer,
  pipHost,
  host,
  support,
  progress,
  chapters,
  allLines,
  currentChapter,
  currentLine,
  showObsTestBanner,
  onTogglePlayback,
  onResetPrompter,
  onSendTool,
  onToggleRemoteToolsDeck,
  onNudgeWpm,
  onToggleCompactActions,
  onToggleVoiceActive,
  onToggleSearchBar,
  onChangeSearchQuery,
  onCloseSearchBar,
  onBeginInlineEdit,
  onToggleDrawer,
  onMarkRetake,
  onMarkGoldenTake,
  onToggleTransparent,
  onTogglePopOut,
  onEnterCleanView,
  onRequestClose,
  onJumpTo,
}: TeleprompterHeaderBarProps) {
  const compactId = useId();
  const toolsId = useId();
  const compactButton = useRef<HTMLButtonElement>(null);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const compactHidden = compactControls && !showCompactActions;

  return (
    <>
      <header className="yt-tp-bar" hidden={cleanView}>
        <div className="yt-tp-bar-group is-transport">
          <button
            type="button"
            className={`yt-tp-play-btn ${isPlaying ? 'is-playing' : ''}`}
            onClick={onTogglePlayback}
            aria-label={
              isPlaying
                ? 'Pause Teleprompter'
                : countdown !== null
                  ? 'Cancel count-in'
                  : 'Play Teleprompter'
            }
            title="Play / pause · Space"
          >
            {isPlaying || countdown !== null ? <Pause size={14} /> : <Play size={14} />}
            <span className="yt-tp-label">
              {isPlaying ? 'Pause' : countdown !== null ? 'Cancel' : 'Start'}
            </span>
          </button>
          <button
            type="button"
            className="yt-tp-icon-btn"
            onClick={onResetPrompter}
            title="Back to the top"
            aria-label="Reset teleprompter"
          >
            <RotateCcw size={13} />
          </button>
          <span
            className={`yt-tp-clock ${isOvertime ? 'is-overtime' : ''}`}
            aria-label="Elapsed recording time"
            title={`Script runs ${clock(totalSeconds)} at ${settings.wpm} WPM`}
          >
            {clock(elapsedSeconds)}
            <small>−{clock(remainingSeconds)}</small>
          </span>
          {pace ? (
            <span
              className={`yt-tp-pace is-${pace.tone}`}
              title={
                pace.tone === 'on'
                  ? 'Reading at the script pace'
                  : pace.tone === 'behind'
                    ? 'Behind the script pace'
                    : 'Ahead of the script pace'
              }
              data-testid="tp-pace"
            >
              {pace.label}
            </span>
          ) : null}
          {liveRollingWpm ? (
            <span
              className="yt-tp-speedometer"
              title="Live rolling speaking speed"
              data-testid="tp-live-wpm"
            >
              {liveRollingWpm} <small>live</small>
            </span>
          ) : null}
        </div>

        {tools && !compactControls ? (
          <div
            className="yt-tp-bar-group is-tools"
            role="toolbar"
            aria-label={toolTarget ? `Recording tools on ${toolTarget}` : 'Recording tools'}
            data-testid="tp-recording-tools"
          >
            {toolTarget ? (
              <span className="yt-tp-tool-target" title={`Recording tools on ${toolTarget}`}>
                {toolTarget}
              </span>
            ) : null}
            {RECORDING_TOOLS.map((entry, index) => {
              const Icon = TOOL_ICONS[entry.id];
              const active = tools.tool === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`yt-tp-icon-btn yt-tp-tool ${active ? 'is-active' : ''}`}
                  onClick={() => onSendTool({ type: 'select', tool: entry.id })}
                  aria-label={`${entry.label} tool`}
                  aria-pressed={active}
                  title={`${entry.label} · ${index + 1}${entry.key ? ` · Alt+Shift+${entry.key}` : ''}`}
                >
                  <Icon size={14} />
                </button>
              );
            })}
            <button
              type="button"
              className="yt-tp-icon-btn yt-tp-swatch"
              style={{ '--mark-color': HIGHLIGHT_COLORS[colorIndex] } as CSSProperties}
              onClick={() =>
                onSendTool({
                  type: 'color',
                  color: HIGHLIGHT_COLORS[(colorIndex + 1) % HIGHLIGHT_COLORS.length]!,
                })
              }
              aria-label={`Highlight color: ${HIGHLIGHT_COLOR_NAMES[colorIndex]}`}
              title="Next highlight color"
            />
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={() => onSendTool({ type: 'undo' })}
              disabled={!tools.canUndo}
              aria-label="Undo last action"
              title="Undo last action · U or Ctrl/⌘+Z"
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={() => onSendTool({ type: 'redo' })}
              disabled={!tools.canRedo}
              aria-label="Redo last action"
              title="Redo last action · Y or Ctrl/⌘+Shift+Z"
            >
              <Redo2 size={13} />
            </button>
            {tools.zoomScale ? (
              <button
                type="button"
                className="yt-tp-zoom-chip"
                onClick={() => onSendTool({ type: 'reset-zoom' })}
                aria-label="Reset zoom"
                title="Reset zoom · 0"
              >
                {Math.round(tools.zoomScale * 100)}%
              </button>
            ) : (
              <button
                type="button"
                className="yt-tp-icon-btn"
                onClick={() => onSendTool({ type: 'clear' })}
                disabled={tools.marks === 0 && !tools.spotlight}
                aria-label="Clear screen marks"
                title="Clear marks and spotlight · X"
              >
                <Scan size={13} />
              </button>
            )}
            <button
              ref={toolsButton}
              type="button"
              className={`yt-tp-icon-btn ${showRemoteToolsDeck ? 'is-active' : ''}`}
              onClick={onToggleRemoteToolsDeck}
              aria-label="Toggle remote studio tools"
              aria-expanded={showRemoteToolsDeck}
              aria-controls={showRemoteToolsDeck ? toolsId : undefined}
              title="50+ Studio Tools remote deck (Boards, Shapes, Redact, Timers)"
            >
              <Layers size={13} />
            </button>
          </div>
        ) : null}

        <div
          className="yt-tp-bar-group is-actions"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !compactControls || !showCompactActions) return;
            event.preventDefault();
            event.stopPropagation();
            onToggleCompactActions();
            compactButton.current?.focus();
          }}
        >
          <div className="yt-tp-stepper" role="group" aria-label="Reading speed">
            <button
              type="button"
              onClick={() => onNudgeWpm(-5)}
              aria-label="Slower"
              title="Slower · -"
            >
              <Minus size={11} />
            </button>
            <span aria-live="polite">
              {settings.wpm}
              <small>wpm</small>
            </span>
            <button
              type="button"
              onClick={() => onNudgeWpm(5)}
              aria-label="Faster"
              title="Faster · ="
            >
              <Plus size={11} />
            </button>
          </div>
          {compactControls ? (
            <button
              ref={compactButton}
              type="button"
              className={`yt-tp-icon-btn ${showCompactActions ? 'is-active' : ''}`}
              onClick={onToggleCompactActions}
              aria-label="More teleprompter controls"
              aria-expanded={showCompactActions}
              aria-controls={compactId}
              data-testid="tp-more-controls-btn"
            >
              <MoreHorizontal size={14} />
            </button>
          ) : null}
          <div
            id={compactId}
            className={`yt-tp-overflow-actions ${showCompactActions ? 'is-open' : ''}`}
            inert={compactHidden}
            aria-hidden={compactHidden || undefined}
          >
            <button
              type="button"
              className={`yt-tp-icon-btn ${voiceActive ? 'is-active' : ''}`}
              onClick={onToggleVoiceActive}
              title={`${voiceStatus} · V`}
              aria-label={voiceActive ? 'Stop following voice' : 'Follow voice'}
              aria-pressed={voiceActive}
              data-testid="tp-voice-follow-btn"
            >
              <Mic size={13} />
              {fillerCount > 0 ? (
                <span
                  className="yt-tp-badge is-amber"
                  title={`${fillerCount} filler words detected`}
                >
                  {fillerCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className={`yt-tp-icon-btn ${showSearchBar ? 'is-active' : ''}`}
              onClick={onToggleSearchBar}
              title="Search lines · /"
              aria-label="Toggle line search"
            >
              <Search size={13} />
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={() => {
                if (currentLine) onBeginInlineEdit(currentLine.index, currentLine.raw);
              }}
              title="Inline edit current line · E"
              aria-label="Edit current line"
            >
              <Edit3 size={13} />
            </button>
            <button
              type="button"
              className={`yt-tp-icon-btn ${showAuditDrawer ? 'is-active' : ''}`}
              onClick={() => onToggleDrawer('audit')}
              title="Audit & Speculations (strike words, replace, add comments) · S cycles view mode"
              aria-label="Toggle Audit & Speculations Drawer"
              data-testid="tp-audit-drawer-btn"
            >
              <Sparkles size={13} />
              {redlineAuditCount > 0 ? (
                <span className="yt-tp-badge is-amber" data-testid="tp-audit-badge">
                  {redlineAuditCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className={`yt-tp-icon-btn ${showBookmarksDrawer ? 'is-active' : ''}`}
              onClick={() => onToggleDrawer('bookmarks')}
              title="Line bookmarks · B bookmarks the current line"
              aria-label="Toggle Bookmarks Drawer"
            >
              <Bookmark size={13} />
              {bookmarksCount ? <span className="yt-tp-badge">{bookmarksCount}</span> : null}
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={onMarkRetake}
              title="Mark a retake at this line · R"
              aria-label="Mark retake"
            >
              <Flag size={13} />
              {retakesCount ? <span className="yt-tp-badge is-amber">{retakesCount}</span> : null}
            </button>
            <button
              type="button"
              className="yt-tp-icon-btn"
              onClick={onMarkGoldenTake}
              title="Star as Golden Take · G"
              aria-label="Mark golden take"
            >
              <Star size={13} />
            </button>
            {retakesCount > 0 || showRetakesDrawer ? (
              <button
                type="button"
                className={`yt-tp-icon-btn ${showRetakesDrawer ? 'is-active' : ''}`}
                onClick={() => onToggleDrawer('retakes')}
                title="Retake log"
                aria-label="Toggle retake log"
              >
                <ListTree size={13} />
              </button>
            ) : null}
            <button
              type="button"
              className={`yt-tp-icon-btn ${settings.theme === 'transparent' ? 'is-active' : ''}`}
              onClick={onToggleTransparent}
              aria-label="Toggle transparent mode"
              aria-pressed={settings.theme === 'transparent'}
              title="Transparent mode · T"
            >
              <Contrast size={13} />
            </button>
            <button
              type="button"
              className={`yt-tp-icon-btn ${showSettingsDrawer ? 'is-active' : ''}`}
              onClick={() => onToggleDrawer('settings')}
              title="Display & studio settings (50+ features)"
              aria-label="Teleprompter settings"
            >
              <Sliders size={13} />
            </button>
          </div>
          <span className="yt-tp-sep" aria-hidden="true" />
          {pipHost ? null : (
            <button
              type="button"
              className={`yt-tp-icon-btn ${host ? 'is-active' : ''}`}
              onClick={onTogglePopOut}
              disabled={!host && support !== 'ready'}
              title={
                host
                  ? 'Dock back into the page · P'
                  : support === 'ready'
                    ? 'Pop out: always on top, left out of tab and window shares · P'
                    : (popOutFailureMessage(support === 'embedded' ? 'embedded' : 'unsupported') ??
                      '')
              }
              aria-label={host ? 'Dock teleprompter into the page' : 'Pop out always on top'}
              aria-pressed={Boolean(host)}
              data-testid="tp-pop-out-btn"
            >
              <PictureInPicture2 size={13} />
            </button>
          )}
          <button
            type="button"
            className="yt-tp-icon-btn"
            onClick={onEnterCleanView}
            title="Clean view — hide every control (Alt+Shift+P restores)"
            aria-label="Clean teleprompter view"
            data-testid="tp-clean-view-btn"
          >
            <EyeOff size={13} />
          </button>
          <button
            type="button"
            className="yt-tp-icon-btn"
            onClick={onRequestClose}
            title="Close · Esc"
            aria-label="Close Teleprompter"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {/* Remote Studio Tools Popover Deck inside Teleprompter */}
      {tools && showRemoteToolsDeck && !cleanView ? (
        <div
          id={toolsId}
          className="yt-tp-remote-deck"
          role="region"
          aria-label="Remote studio tools deck"
          data-testid="tp-remote-tools-deck"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onToggleRemoteToolsDeck();
            toolsButton.current?.focus();
          }}
        >
          <div className="yt-tp-drawer-row">
            <div className="yt-tp-seg">
              <span>Draw</span>
              {(
                [
                  ['pen', 'Pen'],
                  ['vanish', 'Vanish'],
                  ['arrow', 'Arrow'],
                  ['rect', 'Box'],
                  ['step', 'Step ①'],
                  ['stamp', 'Stamp'],
                  ['blur', 'Blur'],
                  ['zap', 'Zap'],
                ] as const
              ).map(([toolId, label]) => (
                <button
                  key={toolId}
                  type="button"
                  className={`yt-tp-chip ${tools.tool === toolId ? 'is-active' : ''}`}
                  onClick={() => onSendTool({ type: 'select', tool: toolId })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="yt-tp-seg">
              <span>Board</span>
              {(
                [
                  ['off', 'Off'],
                  ['blackboard', 'Chalk'],
                  ['whiteboard', 'White'],
                  ['blueprint', 'Blueprint'],
                  ['split-board', 'Split 45%'],
                ] as const
              ).map(([bm, label]) => (
                <button
                  key={bm}
                  type="button"
                  className={`yt-tp-chip ${(tools.boardMode ?? 'off') === bm ? 'is-active' : ''}`}
                  onClick={() => onSendTool({ type: 'board-mode', board: bm })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="yt-tp-seg">
              <span>Stage</span>
              <button
                type="button"
                className={`yt-tp-chip ${tools.lowerThird ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'toggle-lower-third' })}
              >
                Lower-Third
              </button>
              <button
                type="button"
                className={`yt-tp-chip ${tools.complexityBadge ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'toggle-complexity-badge' })}
              >
                Big-O Pill
              </button>
              <button
                type="button"
                className={`yt-tp-chip ${tools.readingGuide ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'toggle-reading-guide' })}
              >
                Guide Bar
              </button>
              <button
                type="button"
                className={`yt-tp-chip ${tools.keystrokeHud ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'toggle-keystroke-hud' })}
              >
                Keys HUD
              </button>
              <button
                type="button"
                className={`yt-tp-chip ${(tools.autoRedactedCount ?? 0) > 0 ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'auto-redact-secrets' })}
              >
                Auto-Redact
              </button>
              <button
                type="button"
                className={`yt-tp-chip ${tools.timerRunning ? 'is-active' : ''}`}
                onClick={() => onSendTool({ type: 'timer-action', action: 'preset', seconds: 300 })}
              >
                5m Timer
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Quick Search Bar */}
      {showSearchBar && !cleanView ? (
        <div className="yt-tp-search-bar" data-testid="tp-search-bar">
          <Search size={13} />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="Jump to line containing text..."
            aria-label="Search teleprompter lines"
          />
          {searchMatches.slice(0, 5).map((match) => (
            <button
              key={match.index}
              type="button"
              className="yt-tp-chip"
              onClick={() => {
                onJumpTo(match.index);
                onCloseSearchBar();
              }}
            >
              L{match.index + 1}: {match.text.slice(0, 28)}
            </button>
          ))}
          <button
            type="button"
            className="yt-tp-icon-btn"
            onClick={onCloseSearchBar}
            aria-label="Close line search"
          >
            <X size={12} />
          </button>
        </div>
      ) : null}

      <div className="yt-tp-rail" hidden={cleanView} data-testid="tp-progress-rail">
        <div className="yt-tp-rail-fill" style={{ width: `${progress * 100}%` }} />
        {chapters.map((chapter) => (
          <button
            key={chapter.index}
            type="button"
            className={`yt-tp-rail-tick ${currentChapter?.index === chapter.index ? 'is-current' : ''}`}
            style={{
              left: `${totalSeconds > 0 ? (chapter.cumulativeSeconds / totalSeconds) * 100 : 0}%`,
            }}
            onClick={() => onJumpTo(chapter.index)}
            aria-label={`Jump to ${chapter.text}`}
            title={`${chapter.cumulativeTimestamp} · ${chapter.text}`}
          />
        ))}
        {settings.showSubChapterMinimap
          ? allLines
              .filter((l) => l.kind !== 'speech' && l.kind !== 'chapter')
              .map((cueLine) => (
                <span
                  key={`cue-tick-${cueLine.index}`}
                  className={`yt-tp-rail-cue-dot is-${cueLine.kind}`}
                  style={{
                    left: `${
                      totalSeconds > 0 ? (cueLine.cumulativeSeconds / totalSeconds) * 100 : 0
                    }%`,
                  }}
                  title={`${cueLine.cumulativeTimestamp} · ${cueLine.text}`}
                />
              ))
          : null}
      </div>

      {showObsTestBanner && !cleanView ? (
        <div className="yt-tp-obs-test-banner" data-testid="tp-obs-test-banner">
          CAPTURE TEST — this banner must NOT appear in your OBS or screen-share preview.
        </div>
      ) : null}
    </>
  );
}
