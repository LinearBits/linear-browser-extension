import type {
  ParsedTranscriptLine,
  ScriptRedlineAuditItem,
  YouTubeChapter,
  YouTubeScriptItem,
  YouTubeScriptVersion,
} from './types';
import {
  acceptAllRedlinesInTranscript,
  acceptRedlineInTranscript,
  addRedlineToTranscriptLine,
  formatRedlineToken,
  parseLineRedlineSpans,
  resolveRedlineText,
  revertAllRedlinesInTranscript,
  revertRedlineInTranscript,
  stripHtmlTags,
  updateRedlineInTranscript,
  updateTranscriptLineText,
} from './transcriptRedlines';

export {
  acceptAllRedlinesInTranscript,
  acceptRedlineInTranscript,
  addRedlineToTranscriptLine,
  formatRedlineToken,
  parseLineRedlineSpans,
  resolveRedlineText,
  revertAllRedlinesInTranscript,
  revertRedlineInTranscript,
  stripHtmlTags,
  updateRedlineInTranscript,
  updateTranscriptLineText,
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatSecondsToTimestamp(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function countWordsInLine(text: string): number {
  const cleaned = resolveRedlineText(text, 'replacement').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function wordsPerSecond(wpm: number): number {
  return Math.max(1.2, (Number.isFinite(wpm) && wpm > 0 ? wpm : 145) / 60);
}

const CHAPTER_LINE_RE =
  /^(?:\[((?:\d+:[0-5]\d|\d+):[0-5]\d)\]\s*)?(?:Chapter\s+(\d+)\s*[:—-]\s*(.+)|\[((?:\d+:[0-5]\d|\d+):[0-5]\d)\]\s+(.+))$/i;
const SCREENSHOT_LINE_RE = /^\[SCREENSHOT:\s*([^|\]]+?)(?:\s*\|\s*([^\]]+))?\](?:\s+([\s\S]+))?$/i;
const CODE_CUE_RE = /^\[CODE:\s*([^\]]+?)\](?:\s+([\s\S]+))?$/i;
const GENERIC_CUE_RE = /^\[([A-Z][A-Z0-9\s_-]{1,28})(?::\s*([^\]]+))?\](?:\s+([\s\S]+))?$/;

export function parseTranscriptLines(transcript: string, wpm = 145): ParsedTranscriptLine[] {
  const rawLines = String(transcript || '').split(/\r\n?|\n/);
  const result: ParsedTranscriptLine[] = [];
  const wordsPerSec = wordsPerSecond(wpm);
  let cumulativeWords = 0;
  let chapterCounter = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const cumulativeSeconds = Math.round(cumulativeWords / wordsPerSec);
    const cumulativeTimestamp = formatSecondsToTimestamp(cumulativeSeconds);

    // 1. Check Screenshot Cue
    const shotMatch = SCREENSHOT_LINE_RE.exec(trimmed);
    if (shotMatch) {
      const shotFile = (shotMatch[1] ?? '').trim();
      const baseCaption = (shotMatch[2] ?? shotFile).trim();
      const trailing = (shotMatch[3] ?? '').trim();
      const shotCaption = trailing ? `${baseCaption} ${trailing}` : baseCaption;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'cue-shot',
        cueTag: 'SCREENSHOT',
        cueBody: shotCaption,
        shotFile,
        shotCaption,
        text: shotCaption,
        spokenWords: 0,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    // 2. Check Chapter Line
    const chapterMatch = CHAPTER_LINE_RE.exec(trimmed);
    if (chapterMatch) {
      const explicitTime = chapterMatch[1] || chapterMatch[4] || cumulativeTimestamp;
      const explicitNum = chapterMatch[2] ? Number(chapterMatch[2]) : chapterCounter + 1;
      chapterCounter = explicitNum;
      const chapterTitle = (chapterMatch[3] || chapterMatch[5] || trimmed).trim();
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'chapter',
        timestamp: explicitTime,
        chapterNumber: explicitNum,
        chapterTitle,
        text: chapterTitle,
        spokenWords: 0,
        cumulativeSeconds,
        cumulativeTimestamp: explicitTime,
      });
      continue;
    }

    // 3. Check Code Cue
    const codeMatch = CODE_CUE_RE.exec(trimmed);
    if (codeMatch) {
      const baseCode = (codeMatch[1] ?? '').trim();
      const trailing = (codeMatch[2] ?? '').trim();
      const codeBody = trailing ? `${baseCode} ${trailing}` : baseCode;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'cue-code',
        cueTag: 'CODE',
        cueBody: codeBody,
        text: codeBody,
        spokenWords: 0,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    // 4. Check Bracketed Stage Cues ([ON CAMERA], [SCREEN DEMO: ...], [ACTION: ...])
    const cueMatch = GENERIC_CUE_RE.exec(trimmed);
    if (cueMatch) {
      const tag = (cueMatch[1] ?? 'CUE').trim().toUpperCase();
      const bracketBody = (cueMatch[2] ?? '').trim();
      const trailingBody = (cueMatch[3] ?? '').trim();
      const body = [bracketBody, trailingBody].filter(Boolean).join(' ').trim();
      let kind: ParsedTranscriptLine['kind'] = 'cue-action';
      if (tag.includes('CAMERA') || tag.includes('HOST')) {
        kind = 'cue-camera';
      } else if (tag.includes('DEMO') || tag.includes('SCREEN') || tag.includes('STUDIO')) {
        kind = 'cue-demo';
      } else if (tag.includes('CODE')) {
        kind = 'cue-code';
      }
      result.push({
        index: result.length,
        raw: trimmed,
        kind,
        cueTag: tag,
        cueBody: body || tag,
        text: body ? `${tag}: ${body}` : tag,
        spokenWords: 0,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    // 5. Check Callout prefixes (KEY IDEA:, WATCH OUT:, TRAP:, COMPLEXITY:)
    if (/^(KEY IDEA|INVARIANT)\s*:/i.test(trimmed)) {
      const cleanText = trimmed.replace(/^(KEY IDEA|INVARIANT)\s*:\s*/i, '');
      const words = countWordsInLine(cleanText);
      cumulativeWords += words;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'callout-key',
        cueTag: 'KEY IDEA',
        text: cleanText,
        spokenWords: words,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    if (/^(WATCH OUT|TRAP|BUG WARNING)\s*:/i.test(trimmed)) {
      const cleanText = trimmed.replace(/^(WATCH OUT|TRAP|BUG WARNING)\s*:\s*/i, '');
      const words = countWordsInLine(cleanText);
      cumulativeWords += words;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'callout-trap',
        cueTag: 'WATCH OUT',
        text: cleanText,
        spokenWords: words,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    if (/^(COMPLEXITY|BOUNDS)\s*:/i.test(trimmed)) {
      const cleanText = trimmed.replace(/^(COMPLEXITY|BOUNDS)\s*:\s*/i, '');
      const words = countWordsInLine(cleanText);
      cumulativeWords += words;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'callout-complexity',
        cueTag: 'COMPLEXITY',
        text: cleanText,
        spokenWords: words,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    // 6. Bullet lines
    if (/^[-•*]\s+/.test(trimmed)) {
      const cleanText = trimmed.replace(/^[-•*]\s+/, '');
      const words = countWordsInLine(cleanText);
      cumulativeWords += words;
      result.push({
        index: result.length,
        raw: trimmed,
        kind: 'bullet',
        text: cleanText,
        spokenWords: words,
        cumulativeSeconds,
        cumulativeTimestamp,
      });
      continue;
    }

    // 7. Standard spoken narration line
    const words = countWordsInLine(trimmed);
    cumulativeWords += words;
    result.push({
      index: result.length,
      raw: trimmed,
      kind: 'speech',
      text: trimmed,
      spokenWords: words,
      cumulativeSeconds,
      cumulativeTimestamp,
    });
  }

  return result;
}

export function extractChaptersFromTranscript(
  linesOrTranscript: string | readonly ParsedTranscriptLine[],
  fallbackChapters: YouTubeChapter[] = [],
  wpm = 145,
): YouTubeChapter[] {
  const lines =
    typeof linesOrTranscript === 'string'
      ? parseTranscriptLines(linesOrTranscript, wpm)
      : linesOrTranscript;
  const chapters: YouTubeChapter[] = [];
  for (const line of lines) {
    if (line.kind === 'chapter') {
      const numPrefix = line.chapterNumber ? `Chapter ${line.chapterNumber}: ` : '';
      const rawTitle = line.chapterTitle ?? line.text;
      const fullTitle = rawTitle.toLowerCase().startsWith('chapter ')
        ? rawTitle
        : `${numPrefix}${rawTitle}`;
      chapters.push({
        time: line.timestamp ?? line.cumulativeTimestamp,
        title: fullTitle,
      });
    }
  }
  if (chapters.length > 0) return chapters;
  if (fallbackChapters.length > 0) return fallbackChapters;
  return [{ time: '00:00', title: 'Chapter 1: Script Walkthrough' }];
}

export function calculateTranscriptTelemetry(transcript: string, wpm = 145) {
  const parsed = parseTranscriptLines(transcript, wpm);
  let spokenWords = 0;
  let cueCount = 0;
  let shotCount = 0;
  let chapterCount = 0;
  for (const line of parsed) {
    spokenWords += line.spokenWords;
    if (line.kind === 'chapter') chapterCount += 1;
    else if (line.kind === 'cue-shot') shotCount += 1;
    else if (line.kind.startsWith('cue-')) cueCount += 1;
  }
  const estSeconds = Math.max(30, Math.round(spokenWords / wordsPerSecond(wpm)));
  return {
    spokenWords,
    estSeconds,
    durationLabel: formatSecondsToTimestamp(estSeconds),
    cueCount,
    shotCount,
    chapterCount: Math.max(1, chapterCount),
    lines: parsed,
  };
}

export type TranscriptCopyFormat = 'spoken' | 'full' | 'markdown' | 'publish-pack';

export function formatTranscriptForCopy(
  script: YouTubeScriptItem,
  version: YouTubeScriptVersion,
  format: TranscriptCopyFormat,
): string {
  const parsed = parseTranscriptLines(version.transcript);

  if (format === 'spoken') {
    return parsed
      .filter(
        (l) =>
          l.kind === 'speech' ||
          l.kind === 'bullet' ||
          l.kind === 'callout-key' ||
          l.kind === 'callout-trap' ||
          l.kind === 'callout-complexity',
      )
      .map((l) => resolveRedlineText(l.text, 'replacement'))
      .filter(Boolean)
      .join('\n\n');
  }

  if (format === 'full') {
    return version.transcript.trim();
  }

  if (format === 'publish-pack') {
    const chaptersText = (version.chapters || [])
      .map((c) => `${c.time} ${c.title.replace(/^Chapter\s+\d+\s*:\s*/i, '')}`)
      .join('\n');
    const tagsList = script.tags.map((t) => `#${t.tag.replace(/[^a-zA-Z0-9]/g, '')}`).join(' ');
    return [
      `TITLE: ${version.title || script.title}`,
      `VERSION: ${version.versionLabel} (${version.durationLabel} · ${version.spokenWords} words)`,
      `CATEGORY: ${script.series} · ${script.pattern} (${script.difficulty})`,
      '',
      'DESCRIPTION:',
      script.youtubeDesc || script.keyConcept,
      '',
      'TIMESTAMPS:',
      chaptersText || '00:00 Introduction',
      '',
      'THUMBNAIL BRIEF:',
      script.thumbnailIdea || 'Studio split-screen showing code invariant and memory room.',
      '',
      `TAGS: ${tagsList}`,
    ].join('\n');
  }

  // 'markdown'
  const lines: string[] = [
    `# ${version.title || script.title}`,
    '',
    `- **Script ID**: \`${script.id}\``,
    `- **Active Version**: \`${version.versionLabel}\` (\`${version.stage}\`)`,
    `- **Pattern / Difficulty**: ${script.pattern} · ${script.difficulty}`,
    `- **Estimated Runtime**: ${version.durationLabel} (${version.spokenWords} spoken words)`,
    `- **Key Invariant**: ${script.keyConcept}`,
    '',
    '---',
    '',
  ];

  for (const line of parsed) {
    if (line.kind === 'chapter') {
      lines.push(`## [${line.timestamp ?? line.cumulativeTimestamp}] ${line.text}`, '');
    } else if (line.kind.startsWith('cue-')) {
      lines.push(`> **${line.cueTag ?? 'CUE'}**: ${line.cueBody || line.text}`, '');
    } else if (line.kind === 'bullet') {
      lines.push(`- ${line.text}`);
    } else {
      lines.push(line.raw, '');
    }
  }

  return lines.join('\n').trim();
}

function formatCaptionTimecode(totalSeconds: number, separator: ',' | '.'): string {
  const safeMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    seconds,
  ).padStart(2, '0')}${separator}${String(millis).padStart(3, '0')}`;
}

function captionBody(transcript: string, wpm: number, separator: ',' | '.') {
  const pace = wordsPerSecond(wpm);
  const lines = parseTranscriptLines(transcript, wpm).filter((line) => line.spokenWords > 0);
  let words = 0;
  let endMs = 0;
  return lines
    .map((line, index) => {
      const startMs = endMs;
      words += line.spokenWords;
      endMs = Math.max(startMs + 1, Math.round((words * 1000) / pace));
      if (index === lines.length - 1) endMs = Math.max(endMs, startMs + 1500);
      const start = formatCaptionTimecode(startMs / 1000, separator);
      const end = formatCaptionTimecode(endMs / 1000, separator);
      const plain = resolveRedlineText(line.text, 'replacement');
      const caption = separator === '.' ? escapeHtml(plain) : plain;
      return `${index + 1}\n${start} --> ${end}\n${caption}`;
    })
    .join('\n\n');
}

export function formatTranscriptAsSrt(transcript: string, wpm = 145): string {
  return captionBody(transcript, wpm, ',');
}

export function formatTranscriptAsVtt(transcript: string, wpm = 145): string {
  return `WEBVTT\n\n${captionBody(transcript, wpm, '.')}`;
}

export function formatYouTubeChapters(transcript: string, wpm = 145): string {
  const chapters = extractChaptersFromTranscript(transcript, [], wpm);
  return chapters
    .map((c, idx) => {
      const time = idx === 0 ? '00:00' : c.time;
      return `${time} ${c.title.replace(/^Chapter\s+\d+\s*[:—-]\s*/i, '')}`;
    })
    .join('\n');
}

export function extractScriptRedlineAuditItems(
  transcript: string,
  wpm = 145,
): ScriptRedlineAuditItem[] {
  const lines = parseTranscriptLines(transcript, wpm);
  const items: ScriptRedlineAuditItem[] = [];
  let currentChapter = 'Chapter 1';

  for (const line of lines) {
    if (line.kind === 'chapter') {
      currentChapter = line.text;
    }
    const spans = parseLineRedlineSpans(line.raw);
    const lineExcerpt = (
      resolveRedlineText(line.text, 'replacement') ||
      resolveRedlineText(line.text, 'original') ||
      line.text
    ).slice(0, 120);

    for (const span of spans) {
      if (span.kind === 'text' || span.annotationIndex === undefined) continue;
      let kind: ScriptRedlineAuditItem['kind'] = 'replacement';
      if (span.kind === 'comment') {
        kind = 'comment';
      } else if (span.originalText && span.replacementText) {
        kind = 'replacement';
      } else if (span.originalText && !span.replacementText) {
        kind = 'strikethrough';
      } else {
        kind = 'insertion';
      }
      items.push({
        id: `redline:${line.index}:${span.annotationIndex}`,
        lineIndex: line.index,
        annotationIndex: span.annotationIndex,
        kind,
        timestampLabel: line.cumulativeTimestamp,
        chapterTitle: currentChapter,
        originalText: span.originalText ?? '',
        replacementText: span.replacementText ?? '',
        comment: span.comment ?? '',
        rawToken: span.raw,
        lineExcerpt,
      });
    }
  }

  return items;
}
