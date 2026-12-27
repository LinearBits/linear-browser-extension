import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addRedlineToTranscriptLine,
  extractScriptRedlineAuditItems,
  formatRedlineToken,
  formatSecondsToTimestamp,
  formatTranscriptAsSrt,
  formatTranscriptAsVtt,
  formatTranscriptForCopy,
  formatYouTubeChapters,
  parseTranscriptLines,
  updateRedlineInTranscript,
  updateTranscriptLineText,
} from './promptTranscript';
import type {
  TeleprompterSettings,
  YouTubeScriptItem,
  YouTubeScriptRetake,
  YouTubeScriptVersion,
} from './types';

function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): boolean {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    try {
      a.click();
      return true;
    } finally {
      a.remove();
      // Revoking in the same task can cancel the download in Firefox and Safari.
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    return false;
  }
}

interface UseTeleprompterRedlinesAndExportsArgs {
  script: YouTubeScriptItem;
  activeVersion: YouTubeScriptVersion;
  settings: TeleprompterSettings;
  activeLineIdx: number;
  searchQuery: string;
  takeNumber: number;
  elapsedSeconds: number;
  captureStatus: string;
  captureElapsed: number;
  hostWindowProvider: () => Window;
  updateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
  setIsPlaying: (value: boolean) => void;
  onAddBookmark: (payload: {
    lineIndex: number;
    chapterTitle: string;
    timestampLabel: string;
    excerpt: string;
    note: string;
  }) => void;
  onUpdateRetakes?: ((retakes: YouTubeScriptRetake[]) => void) | undefined;
  onUpdateTranscript?: ((nextTranscript: string) => void) | undefined;
  showNotice: (message: string) => void;
}

/** Manages parsed transcript lines, redline inline/drawer editing, retakes, bookmarks, and caption exports. */
export function useTeleprompterRedlinesAndExports({
  script,
  activeVersion,
  settings,
  activeLineIdx,
  searchQuery,
  takeNumber,
  elapsedSeconds,
  captureStatus,
  captureElapsed,
  hostWindowProvider,
  updateSetting,
  setIsPlaying,
  onAddBookmark,
  onUpdateRetakes,
  onUpdateTranscript,
  showNotice,
}: UseTeleprompterRedlinesAndExportsArgs) {
  const [bookmarkNoteInput, setBookmarkNoteInput] = useState('');
  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null);
  const [editingLineText, setEditingLineText] = useState('');
  const [inlineStrikeText, setInlineStrikeText] = useState('');
  const [inlineReplaceText, setInlineReplaceText] = useState('');
  const [inlineCommentText, setInlineCommentText] = useState('');
  const [speculateStrikeInput, setSpeculateStrikeInput] = useState('');
  const [speculateReplaceInput, setSpeculateReplaceInput] = useState('');
  const [speculateCommentInput, setSpeculateCommentInput] = useState('');
  const [editingAuditItem, setEditingAuditItem] = useState<{
    lineIndex: number;
    spanIndex: number;
  } | null>(null);
  const [transcriptOverride, setTranscriptOverride] = useState<string | null>(null);
  const [lineOverrides, setLineOverrides] = useState<Record<number, string>>({});

  // Every version's retakes: saving is a full replace, so the list keeps the ones not on screen.
  const [allRetakes, setAllRetakes] = useState<YouTubeScriptRetake[]>(() => script.retakes ?? []);
  const allRetakesRef = useRef(allRetakes);
  const syncedRetakesRef = useRef(script.retakes);
  const unsavedRetakeIdsRef = useRef(new Set<string>());
  useEffect(() => {
    if (syncedRetakesRef.current === script.retakes) return;
    syncedRetakesRef.current = script.retakes;
    const saved = script.retakes ?? [];
    for (const entry of saved) if (entry.id) unsavedRetakeIdsRef.current.delete(entry.id);
    const unsaved = allRetakesRef.current.filter(
      (entry) => entry.id && unsavedRetakeIdsRef.current.has(entry.id),
    );
    const next = [...saved, ...unsaved];
    allRetakesRef.current = next;
    setAllRetakes(next);
  }, [script.retakes]);
  const retakes = useMemo(
    () => allRetakes.filter((entry) => !entry.versionId || entry.versionId === activeVersion.id),
    [activeVersion.id, allRetakes],
  );

  // Reset local overrides when switching version or when external transcript changes
  useEffect(() => {
    setTranscriptOverride(null);
    setLineOverrides({});
    setEditingLineIdx(null);
  }, [activeVersion.id, activeVersion.transcript]);

  const effectiveTranscript = useMemo(() => {
    const base = transcriptOverride ?? activeVersion.transcript;
    if (Object.keys(lineOverrides).length === 0) return base;
    const rawNonEmpty = String(base || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return rawNonEmpty.map((line, idx) => lineOverrides[idx] ?? line).join('\n\n');
  }, [activeVersion.transcript, lineOverrides, transcriptOverride]);

  const redlineMode = settings.redlineMode ?? 'speculate';

  const redlineAuditItems = useMemo(
    () => extractScriptRedlineAuditItems(effectiveTranscript, settings.wpm),
    [effectiveTranscript, settings.wpm],
  );

  const allLines = useMemo(
    () => parseTranscriptLines(effectiveTranscript, settings.wpm),
    [effectiveTranscript, settings.wpm],
  );

  const visibleLines = useMemo(
    () => (settings.showCues ? allLines : allLines.filter((l) => !l.kind.startsWith('cue-'))),
    [allLines, settings.showCues],
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return visibleLines.filter((l) => l.text.toLowerCase().includes(q));
  }, [searchQuery, visibleLines]);

  const chapters = useMemo(() => allLines.filter((l) => l.kind === 'chapter'), [allLines]);

  const currentLine =
    visibleLines.find((l) => l.index === activeLineIdx) ??
    visibleLines.find((l) => l.index > activeLineIdx) ??
    visibleLines[0] ??
    allLines[0];

  const activePosition = visibleLines.findIndex((l) => l.index === activeLineIdx);

  const upcomingCue = useMemo(() => {
    return allLines.find(
      (l) => l.index >= activeLineIdx && (l.kind.startsWith('cue-') || l.kind === 'chapter'),
    );
  }, [allLines, activeLineIdx]);

  const currentChapter = useMemo(
    () => [...chapters].reverse().find((c) => c.index <= activeLineIdx) ?? null,
    [chapters, activeLineIdx],
  );

  const handleBookmarkCurrentLine = useCallback(() => {
    if (!currentLine) return;
    onAddBookmark({
      lineIndex: currentLine.index,
      chapterTitle: currentChapter?.text ?? 'Chapter 1',
      timestampLabel: currentLine.cumulativeTimestamp,
      excerpt: currentLine.text.slice(0, 110),
      note: bookmarkNoteInput.trim() || `Teleprompter marker at ${currentLine.cumulativeTimestamp}`,
    });
    setBookmarkNoteInput('');
    showNotice(`Bookmarked line ${currentLine.index + 1}`);
  }, [bookmarkNoteInput, currentChapter, currentLine, onAddBookmark, showNotice]);

  const recordTakeMarker = useCallback(
    (kind: 'retake' | 'golden') => {
      if (!currentLine) return;
      const takeSeconds =
        captureStatus === 'recording' || captureStatus === 'paused'
          ? captureElapsed
          : elapsedSeconds;
      const id = `${script.id}:${kind}:${Date.now().toString(36)}`;
      const entry: YouTubeScriptRetake = {
        id,
        time: formatSecondsToTimestamp(takeSeconds),
        lineIndex: currentLine.index,
        text: `${kind === 'golden' ? '★ GOLDEN ' : ''}[Take #${takeNumber}] ${currentLine.text.slice(0, 64)}`,
        versionId: activeVersion.id,
        kind,
        takeNumber,
      };
      const next = [...allRetakesRef.current, entry];
      unsavedRetakeIdsRef.current.add(id);
      allRetakesRef.current = next;
      setAllRetakes(next);
      onUpdateRetakes?.(next);
      showNotice(
        kind === 'golden'
          ? `★ Golden take marked at ${formatSecondsToTimestamp(takeSeconds)}`
          : `Retake marked at ${formatSecondsToTimestamp(takeSeconds)}`,
      );
    },
    [
      activeVersion.id,
      captureElapsed,
      captureStatus,
      currentLine,
      elapsedSeconds,
      onUpdateRetakes,
      script.id,
      showNotice,
      takeNumber,
    ],
  );

  const handleMarkRetake = useCallback(() => recordTakeMarker('retake'), [recordTakeMarker]);
  const handleMarkGoldenTake = useCallback(() => recordTakeMarker('golden'), [recordTakeMarker]);

  const applyTranscriptMutation = useCallback(
    (nextTranscript: string, noticeMsg: string) => {
      setLineOverrides({});
      setTranscriptOverride(nextTranscript);
      onUpdateTranscript?.(nextTranscript);
      showNotice(noticeMsg);
    },
    [onUpdateTranscript, showNotice],
  );

  const cycleRedlineMode = useCallback(() => {
    const order: Array<NonNullable<TeleprompterSettings['redlineMode']>> = [
      'speculate',
      'replacement',
      'original',
    ];
    const next = order[(order.indexOf(redlineMode) + 1) % order.length] ?? 'speculate';
    updateSetting('redlineMode', next);
    const label =
      next === 'speculate'
        ? 'Speculate / Audit (show struck + replacement + comments)'
        : next === 'replacement'
          ? 'Clean Replacement (hide struck words & comments)'
          : 'Original Script (ignore replacements)';
    showNotice(`Redline view: ${label}`);
  }, [redlineMode, showNotice, updateSetting]);

  const handleSaveDrawerSpeculation = useCallback(() => {
    const targetLineIdx = editingAuditItem ? editingAuditItem.lineIndex : (currentLine?.index ?? 0);
    const strike = speculateStrikeInput.trim();
    const replace = speculateReplaceInput.trim();
    const comment = speculateCommentInput.trim();
    if (!strike && !replace && !comment) {
      showNotice('Enter words to strike, replacement words, or an audit comment');
      return;
    }
    if (editingAuditItem) {
      const updated = updateRedlineInTranscript(
        effectiveTranscript,
        editingAuditItem.lineIndex,
        editingAuditItem.spanIndex,
        {
          originalText: strike,
          replacementText: replace,
          ...(comment ? { comment } : {}),
        },
      );
      setEditingAuditItem(null);
      setSpeculateStrikeInput('');
      setSpeculateReplaceInput('');
      setSpeculateCommentInput('');
      applyTranscriptMutation(updated, `Updated speculation on line ${targetLineIdx + 1}`);
      return;
    }
    const updated = addRedlineToTranscriptLine(effectiveTranscript, targetLineIdx, {
      originalText: strike,
      replacementText: replace,
      ...(comment ? { comment } : {}),
    });
    setSpeculateStrikeInput('');
    setSpeculateReplaceInput('');
    setSpeculateCommentInput('');
    applyTranscriptMutation(updated, `Added speculation on line ${targetLineIdx + 1}`);
  }, [
    applyTranscriptMutation,
    currentLine?.index,
    editingAuditItem,
    effectiveTranscript,
    showNotice,
    speculateCommentInput,
    speculateReplaceInput,
    speculateStrikeInput,
  ]);

  const beginInlineEdit = useCallback(
    (lineIndex: number, currentRaw: string) => {
      setIsPlaying(false);
      setEditingLineIdx(lineIndex);
      setEditingLineText(currentRaw);
      setInlineStrikeText('');
      setInlineReplaceText('');
      setInlineCommentText('');
    },
    [setIsPlaying],
  );

  const commitInlineEdit = useCallback(() => {
    if (editingLineIdx === null) return;
    const trimmed = editingLineText.trim();
    if (trimmed) {
      const updatedTranscript = updateTranscriptLineText(
        effectiveTranscript,
        editingLineIdx,
        trimmed,
      );
      applyTranscriptMutation(updatedTranscript, `Updated line ${editingLineIdx + 1}`);
    }
    setEditingLineIdx(null);
  }, [applyTranscriptMutation, editingLineIdx, editingLineText, effectiveTranscript]);

  const handleInsertInlineRedline = useCallback(() => {
    const strike = inlineStrikeText.trim();
    const replace = inlineReplaceText.trim();
    const comment = inlineCommentText.trim();
    if (!strike && !replace && !comment) return;
    const token = formatRedlineToken({
      originalText: strike,
      replacementText: replace,
      ...(comment ? { comment } : {}),
    });
    if (!token) return;
    setEditingLineText((prev) => {
      if (strike && prev.includes(strike)) {
        // A function: `$&` or `$$` in the typed words is text, not a replacement pattern.
        return prev.replace(strike, () => token);
      }
      return `${prev.trim()} ${token}`.trim();
    });
    setInlineStrikeText('');
    setInlineReplaceText('');
    setInlineCommentText('');
  }, [inlineCommentText, inlineReplaceText, inlineStrikeText]);

  const writeClipboard = async (text: string) => {
    const clipboard = hostWindowProvider().navigator.clipboard;
    if (!clipboard?.writeText) throw new Error('Clipboard unavailable');
    await clipboard.writeText(text);
  };

  const handleCopySpoken = async () => {
    try {
      await writeClipboard(
        formatTranscriptForCopy(
          script,
          { ...activeVersion, transcript: effectiveTranscript },
          'spoken',
        ),
      );
      showNotice('Copied clean spoken script');
    } catch {
      showNotice('Copy unavailable');
    }
  };

  const handleExportSrt = async () => {
    const srt = formatTranscriptAsSrt(effectiveTranscript, settings.wpm);
    const downloaded = downloadTextFile(`${script.id || 'script'}.srt`, srt);
    try {
      await writeClipboard(srt);
      showNotice(downloaded ? 'Exported & copied .SRT subtitles' : 'Copied .SRT subtitles');
    } catch {
      showNotice(downloaded ? 'Downloaded .SRT subtitles' : 'Could not export .SRT subtitles');
    }
  };

  const handleExportVtt = async () => {
    const vtt = formatTranscriptAsVtt(effectiveTranscript, settings.wpm);
    const downloaded = downloadTextFile(
      `${script.id || 'script'}.vtt`,
      vtt,
      'text/vtt;charset=utf-8',
    );
    try {
      await writeClipboard(vtt);
      showNotice(downloaded ? 'Exported & copied .VTT captions' : 'Copied .VTT captions');
    } catch {
      showNotice(downloaded ? 'Downloaded .VTT captions' : 'Could not export .VTT captions');
    }
  };

  const handleCopyChapters = async () => {
    const text = formatYouTubeChapters(effectiveTranscript, settings.wpm);
    try {
      await writeClipboard(text);
      showNotice('YouTube chapters copied');
    } catch {
      showNotice('Copy unavailable');
    }
  };

  const handleCopyRetakes = async () => {
    const log = [
      `${script.title} · ${activeVersion.versionLabel} · Retake log`,
      ...retakes.map(
        (entry, index) =>
          `${index + 1}. ${entry.time} · Line ${entry.lineIndex + 1} · ${entry.text}`,
      ),
    ].join('\n');
    try {
      await writeClipboard(log);
      showNotice('Retake log copied');
    } catch {
      showNotice('Copy unavailable');
    }
  };

  return {
    bookmarkNoteInput,
    setBookmarkNoteInput,
    editingLineIdx,
    setEditingLineIdx,
    editingLineText,
    setEditingLineText,
    inlineStrikeText,
    setInlineStrikeText,
    inlineReplaceText,
    setInlineReplaceText,
    inlineCommentText,
    setInlineCommentText,
    speculateStrikeInput,
    setSpeculateStrikeInput,
    speculateReplaceInput,
    setSpeculateReplaceInput,
    speculateCommentInput,
    setSpeculateCommentInput,
    editingAuditItem,
    setEditingAuditItem,
    retakes,
    effectiveTranscript,
    redlineMode,
    redlineAuditItems,
    allLines,
    visibleLines,
    searchMatches,
    chapters,
    currentLine,
    activePosition,
    upcomingCue,
    currentChapter,
    handleBookmarkCurrentLine,
    handleMarkRetake,
    handleMarkGoldenTake,
    applyTranscriptMutation,
    cycleRedlineMode,
    handleSaveDrawerSpeculation,
    beginInlineEdit,
    commitInlineEdit,
    handleInsertInlineRedline,
    handleCopySpoken,
    handleExportSrt,
    handleExportVtt,
    handleCopyChapters,
    handleCopyRetakes,
  };
}
