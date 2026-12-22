import type { ParsedTranscriptLine } from './types';

/** How far through the script the reader is, with a tick for each chapter and cue. */
export function TeleprompterRail({
  hidden,
  progress,
  totalSeconds,
  chapters,
  allLines,
  currentChapter,
  showCues,
  onJumpTo,
}: {
  hidden: boolean;
  progress: number;
  totalSeconds: number;
  chapters: ParsedTranscriptLine[];
  allLines: ParsedTranscriptLine[];
  currentChapter: ParsedTranscriptLine | null;
  showCues: boolean;
  onJumpTo: (index: number) => void;
}) {
  return (
    <div className="yt-tp-rail" hidden={hidden} data-testid="tp-progress-rail">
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
      {showCues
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
  );
}
