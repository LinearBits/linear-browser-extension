import type { RedlineSpan, TeleprompterRedlineMode } from './types';

export function stripHtmlTags(html: string): string {
  // Convert inline HTML strikethrough/del/ins tags into redline markup before stripping tags
  const withRedlines = html
    .replace(
      /<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>\s*<ins\b[^>]*>([\s\S]*?)<\/ins>/gi,
      (_m, orig: string, repl: string) => {
        const cleanOrig = orig.replace(/<[^>]+>/g, '').trim();
        const cleanRepl = repl.replace(/<[^>]+>/g, '').trim();
        return cleanOrig || cleanRepl ? `{~~${cleanOrig}~>${cleanRepl}~~}` : '';
      },
    )
    .replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, (_m, orig: string) => {
      const cleanOrig = orig.replace(/<[^>]+>/g, '').trim();
      return cleanOrig ? `{~~${cleanOrig}~>~~}` : '';
    });
  return withRedlines
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

const REDLINE_TOKEN_RE =
  /\{~~([\s\S]*?)~~\}(?:\{>>([\s\S]*?)<<\})?|\{>>([\s\S]*?)<<\}|(?<!\{)~~([^~\r\n]+?)~~(?!\})/g;

export function formatRedlineToken(input: {
  originalText?: string;
  replacementText?: string;
  comment?: string;
}): string {
  const orig = (input.originalText ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/~>|~~\}|\|/g, '')
    .trim();
  const repl = (input.replacementText ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/~>|~~\}|\|/g, '')
    .trim();
  const comm = (input.comment ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/<<\}|~~\}/g, '')
    .trim();

  if (orig || repl) {
    return `{~~${orig}~>${repl}${comm ? `|${comm}` : ''}~~}`;
  }
  if (comm) {
    return `{>>${comm}<<}`;
  }
  return '';
}

export function parseLineRedlineSpans(text: string): RedlineSpan[] {
  const source = String(text ?? '');
  if (!source) {
    return [
      {
        index: 0,
        kind: 'text',
        raw: '',
        start: 0,
        end: 0,
        text: '',
        originalText: '',
        replacementText: '',
      },
    ];
  }
  const spans: RedlineSpan[] = [];
  let cursor = 0;
  let annotationCounter = 0;
  REDLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null = null;

  while ((match = REDLINE_TOKEN_RE.exec(source)) !== null) {
    const matchStart = match.index;
    const rawToken = match[0] ?? '';
    const matchEnd = matchStart + rawToken.length;

    if (matchStart > cursor) {
      const plain = source.slice(cursor, matchStart);
      spans.push({
        index: spans.length,
        kind: 'text',
        raw: plain,
        start: cursor,
        end: matchStart,
        text: plain,
        originalText: plain,
        replacementText: plain,
      });
    }

    if (match[1] !== undefined) {
      const body = match[1];
      const trailingComment = (match[2] ?? '').trim();
      const arrowIdx = body.indexOf('~>');
      let orig = '';
      let repl = '';
      let inlineComment = '';

      if (arrowIdx >= 0) {
        orig = body.slice(0, arrowIdx).trim();
        const right = body.slice(arrowIdx + 2);
        const pipeIdx = right.indexOf('|');
        if (pipeIdx >= 0) {
          repl = right.slice(0, pipeIdx).trim();
          inlineComment = right
            .slice(pipeIdx + 1)
            .replace(/^\|+/, '')
            .trim();
        } else {
          repl = right.trim();
        }
      } else {
        const pipeIdx = body.indexOf('|');
        orig = (pipeIdx >= 0 ? body.slice(0, pipeIdx) : body).trim();
        inlineComment =
          pipeIdx >= 0
            ? body
                .slice(pipeIdx + 1)
                .replace(/^\|+/, '')
                .trim()
            : '';
      }

      const combinedComment = [inlineComment, trailingComment].filter(Boolean).join(' · ');
      spans.push({
        index: spans.length,
        annotationIndex: annotationCounter++,
        kind: 'redline',
        raw: rawToken,
        start: matchStart,
        end: matchEnd,
        text: repl || orig,
        originalText: orig,
        replacementText: repl,
        ...(combinedComment ? { comment: combinedComment } : {}),
      });
    } else if (match[3] !== undefined) {
      const commentBody = match[3].trim();
      spans.push({
        index: spans.length,
        annotationIndex: annotationCounter++,
        kind: 'comment',
        raw: rawToken,
        start: matchStart,
        end: matchEnd,
        text: '',
        originalText: '',
        replacementText: '',
        comment: commentBody,
      });
    } else if (match[4] !== undefined) {
      const struck = match[4].trim();
      spans.push({
        index: spans.length,
        annotationIndex: annotationCounter++,
        kind: 'redline',
        raw: rawToken,
        start: matchStart,
        end: matchEnd,
        text: '',
        originalText: struck,
        replacementText: '',
      });
    }

    cursor = matchEnd;
  }

  if (cursor < source.length) {
    const rest = source.slice(cursor);
    spans.push({
      index: spans.length,
      kind: 'text',
      raw: rest,
      start: cursor,
      end: source.length,
      text: rest,
      originalText: rest,
      replacementText: rest,
    });
  }

  if (spans.length === 0) {
    return [
      {
        index: 0,
        kind: 'text',
        raw: source,
        start: 0,
        end: source.length,
        text: source,
        originalText: source,
        replacementText: source,
      },
    ];
  }
  return spans;
}

export function resolveRedlineText(
  text: string,
  mode: TeleprompterRedlineMode = 'replacement',
): string {
  const spans = parseLineRedlineSpans(text);
  if (spans.every((s) => s.kind === 'text')) return text;

  const joined = spans
    .map((span) => {
      if (span.kind === 'text') return span.text;
      if (span.kind === 'comment') {
        return mode === 'speculate' && span.comment ? ` [💬 ${span.comment}]` : '';
      }
      if (mode === 'original') return span.originalText ?? '';
      if (mode === 'replacement') return span.replacementText ?? '';
      if (span.originalText && span.replacementText) {
        return `~~${span.originalText}~~ → ${span.replacementText}`;
      }
      if (span.originalText) return `~~${span.originalText}~~`;
      return span.replacementText ?? '';
    })
    .join('');

  return joined
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:?!])/g, '$1')
    .trim();
}

/**
 * Rewrites non-empty lines in place, indexed as parseTranscriptLines counts them.
 * `rewrite` gets each trimmed line and returns it unchanged to keep its exact bytes,
 * a new line (the original indentation is kept), or '' to drop the line. Blank
 * lines, line endings and every untouched line stay as they were.
 */
function rewriteNonEmptyLines(
  transcript: string,
  rewrite: (line: string, index: number) => string,
): string {
  const parts = String(transcript || '').split(/(\r\n?|\n)/);
  const out: string[] = [];
  let index = -1;
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i]!;
    const separator = parts[i + 1] ?? '';
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push(raw, separator);
      continue;
    }
    index += 1;
    const next = rewrite(trimmed, index);
    if (next === trimmed) {
      out.push(raw, separator);
      continue;
    }
    changed = true;
    if (next) out.push(`${/^\s*/.exec(raw)![0]}${next}`, separator);
    // A dropped last line takes the line break before it.
    else if (!separator && out.length) out.pop();
  }
  return changed ? out.join('') : transcript;
}

function rewriteNonEmptyLine(
  transcript: string,
  lineIndex: number,
  rewrite: (line: string) => string,
): string {
  return rewriteNonEmptyLines(transcript, (line, index) =>
    index === lineIndex ? rewrite(line) : line,
  );
}

function normalizeModifiedLine(line: string): string {
  return line
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:?!])/g, '$1')
    .trim();
}

export function updateTranscriptLineText(
  transcript: string,
  lineIndex: number,
  nextRawLine: string,
): string {
  const trimmed = nextRawLine.trim();
  if (!trimmed) return transcript;
  return rewriteNonEmptyLine(transcript, lineIndex, () => trimmed);
}

export function addRedlineToTranscriptLine(
  transcript: string,
  lineIndex: number,
  input: {
    originalText?: string;
    replacementText?: string;
    comment?: string;
  },
): string {
  const token = formatRedlineToken(input);
  if (!token) return transcript;
  const orig = (input.originalText ?? '').trim();

  return rewriteNonEmptyLine(transcript, lineIndex, (rawLine) => {
    if (orig) {
      // Protect leading callout or bullet prefix so we only match inside the spoken content
      const prefixMatch =
        /^(?:(?:KEY IDEA|INVARIANT|WATCH OUT|TRAP|BUG WARNING|COMPLEXITY|BOUNDS)\s*:\s*|[-•*]\s+)/i.exec(
          rawLine,
        );
      const prefixLen = prefixMatch ? prefixMatch[0].length : 0;
      const prefix = rawLine.slice(0, prefixLen);
      const body = rawLine.slice(prefixLen);
      const targetIdx = body.indexOf(orig);
      if (targetIdx >= 0) {
        const updatedBody = `${body.slice(0, targetIdx)}${token}${body.slice(targetIdx + orig.length)}`;
        return normalizeModifiedLine(`${prefix}${updatedBody}`);
      }
    }
    return normalizeModifiedLine(`${rawLine} ${token}`);
  });
}

export function updateRedlineInTranscript(
  transcript: string,
  lineIndex: number,
  annotationIndex: number,
  input: {
    originalText?: string;
    replacementText?: string;
    comment?: string;
  },
): string {
  return rewriteNonEmptyLine(transcript, lineIndex, (rawLine) => {
    const spans = parseLineRedlineSpans(rawLine);
    if (!spans.some((s) => s.annotationIndex === annotationIndex)) return rawLine;

    const nextToken = formatRedlineToken(input);
    const rebuilt = spans
      .map((span) => (span.annotationIndex === annotationIndex ? nextToken : span.raw))
      .join('');
    return normalizeModifiedLine(rebuilt) || rawLine;
  });
}

export function acceptRedlineInTranscript(
  transcript: string,
  lineIndex: number,
  annotationIndex: number,
): string {
  return rewriteNonEmptyLine(transcript, lineIndex, (rawLine) => {
    const spans = parseLineRedlineSpans(rawLine);
    if (!spans.some((s) => s.annotationIndex === annotationIndex)) return rawLine;

    const rebuilt = spans
      .map((span) => {
        if (span.annotationIndex !== annotationIndex) return span.raw;
        if (span.kind === 'comment') return '';
        return span.replacementText ?? '';
      })
      .join('');
    // An empty result drops the line.
    return normalizeModifiedLine(rebuilt);
  });
}

export function revertRedlineInTranscript(
  transcript: string,
  lineIndex: number,
  annotationIndex: number,
): string {
  return rewriteNonEmptyLine(transcript, lineIndex, (rawLine) => {
    const spans = parseLineRedlineSpans(rawLine);
    if (!spans.some((s) => s.annotationIndex === annotationIndex)) return rawLine;

    const rebuilt = spans
      .map((span) => {
        if (span.annotationIndex !== annotationIndex) return span.raw;
        if (span.kind === 'comment') return '';
        return span.originalText ?? '';
      })
      .join('');
    // An empty result drops the line.
    return normalizeModifiedLine(rebuilt);
  });
}

export function acceptAllRedlinesInTranscript(
  transcript: string,
  options: { resolveComments?: boolean } = {},
): string {
  return rewriteNonEmptyLines(transcript, (rawLine) => {
    const spans = parseLineRedlineSpans(rawLine);
    if (spans.every((s) => s.kind === 'text')) return rawLine;
    const rebuilt = spans
      .map((span) => {
        if (span.kind === 'text') return span.raw;
        if (span.kind === 'comment') return options.resolveComments ? '' : span.raw;
        return span.replacementText ?? '';
      })
      .join('');
    return normalizeModifiedLine(rebuilt);
  });
}

export function revertAllRedlinesInTranscript(
  transcript: string,
  options: { removeComments?: boolean } = {},
): string {
  return rewriteNonEmptyLines(transcript, (rawLine) => {
    const spans = parseLineRedlineSpans(rawLine);
    if (spans.every((s) => s.kind === 'text')) return rawLine;
    const rebuilt = spans
      .map((span) => {
        if (span.kind === 'text') return span.raw;
        if (span.kind === 'comment') return options.removeComments ? '' : span.raw;
        return span.originalText ?? '';
      })
      .join('');
    return normalizeModifiedLine(rebuilt);
  });
}
