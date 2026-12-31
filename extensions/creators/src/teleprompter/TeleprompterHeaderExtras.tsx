import { useEffect, useRef, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import type {
  RecordingToolsCommand,
  RecordingToolsSnapshot,
} from '@linearbits/recording-tools';
import type { ParsedTranscriptLine } from './types';

export interface TeleprompterRemoteToolsDeckProps {
  id: string;
  tools: RecordingToolsSnapshot;
  toolsButtonRef: RefObject<HTMLButtonElement | null>;
  onSendTool: (command: RecordingToolsCommand) => void;
  onClose: () => void;
}

export function TeleprompterRemoteToolsDeck({
  id,
  tools,
  toolsButtonRef,
  onSendTool,
  onClose,
}: TeleprompterRemoteToolsDeckProps) {
  return (
    <div
      id={id}
      className="yt-tp-remote-deck"
      role="region"
      aria-label="Remote studio tools deck"
      data-testid="tp-remote-tools-deck"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        toolsButtonRef.current?.focus();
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
  );
}

export interface TeleprompterSearchBarProps {
  searchQuery: string;
  searchMatches: ParsedTranscriptLine[];
  onChangeSearchQuery: (query: string) => void;
  onJumpTo: (index: number) => void;
  onClose: () => void;
}

export function TeleprompterSearchBar({
  searchQuery,
  searchMatches,
  onChangeSearchQuery,
  onJumpTo,
  onClose,
}: TeleprompterSearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <div className="yt-tp-search-bar" data-testid="tp-search-bar">
      <Search size={13} />
      <input
        ref={inputRef}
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
            onClose();
          }}
        >
          L{match.index + 1}: {match.text.slice(0, 28)}
        </button>
      ))}
      <button
        type="button"
        className="yt-tp-icon-btn"
        onClick={onClose}
        aria-label="Close line search"
      >
        <X size={12} />
      </button>
    </div>
  );
}
