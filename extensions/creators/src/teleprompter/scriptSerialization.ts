import { BLOCK_TYPES, type Block, createBlock as createEmptyBlock } from '../scriptBlocks';
import {
  escapeHtml,
  parseLineRedlineSpans,
  parseTranscriptLines,
  stripHtmlTags,
} from './promptTranscript';
export { extractChaptersFromTranscript, calculateTranscriptTelemetry } from './promptTranscript';
const LEGACY_SCRIPT_BLOCK_TYPES: Readonly<Record<string, string>> = {
  heading1: BLOCK_TYPES.HEADING_1,
  heading2: BLOCK_TYPES.HEADING_2,
  heading3: BLOCK_TYPES.HEADING_3,
  bulletList: BLOCK_TYPES.BULLET_LIST,
  numberedList: BLOCK_TYPES.NUMBERED_LIST,
  checkList: BLOCK_TYPES.CHECK_LIST,
};

function inferCalloutTypeFromBlock(block: Block): string {
  const existing = typeof block.props?.type === 'string' ? block.props.type : '';
  if (existing) return existing;
  const color = (block as { calloutColor?: string }).calloutColor;
  const icon = (block as { calloutIcon?: string }).calloutIcon;
  if (color === 'green' || icon === '💡') return 'success';
  if (color === 'purple' || icon === '📸') return 'tip';
  if (color === 'yellow' || icon === '⚡' || icon === '⚠️') return 'warning';
  if (color === 'red' || icon === '🎬') return 'error';
  return 'info';
}

function normalizeScriptEditorBlocks(blocks: readonly Block[]): Block[] {
  return blocks.map((block) => {
    const normalizedType = LEGACY_SCRIPT_BLOCK_TYPES[block.type] ?? block.type;
    if (normalizedType === BLOCK_TYPES.CALLOUT) {
      const calloutType = inferCalloutTypeFromBlock(block);
      if (normalizedType === block.type && block.props?.type === calloutType) {
        return block;
      }
      return {
        ...block,
        type: normalizedType,
        props: {
          ...(block.props ?? {}),
          type: calloutType,
        },
      };
    }
    if (normalizedType === BLOCK_TYPES.CODE) {
      const existingLang = typeof block.props?.language === 'string' ? block.props.language : '';
      const legacyLang = (block as { codeLanguage?: string }).codeLanguage || '';
      if (existingLang) {
        return normalizedType === block.type ? block : { ...block, type: normalizedType };
      }
      if (legacyLang) {
        return {
          ...block,
          type: normalizedType,
          props: {
            ...(block.props ?? {}),
            language: legacyLang,
          },
        };
      }
      return normalizedType === block.type ? block : { ...block, type: normalizedType };
    }
    if (normalizedType !== block.type) {
      return {
        ...block,
        type: normalizedType,
      };
    }
    return block;
  });
}

/** For each a[i], the index of the b line it stays as (a longest common subsequence), or -1. */
function matchTranscriptLines(a: readonly string[], b: readonly string[]): Int32Array {
  const match = new Int32Array(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    match[start] = start;
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    match[endA] = endB;
  }
  const n = endA - start;
  const m = endB - start;
  // A rewrite too large to diff cheaply: its middle is treated as changed in place.
  if (n === 0 || m === 0 || n * m > 1_000_000) return match;
  const width = m + 1;
  const lcs = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * width + j] =
        a[start + i] === b[start + j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) {
      match[start + i] = start + j;
      i += 1;
      j += 1;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return match;
}

/**
 * Converts a YouTube Studio transcript into BlockNotesEditor `Block[]` for rich block editing.
 * With `existingBlocks`, a block whose transcript lines are unchanged is kept as it is (id,
 * comments, formatting); blocks that write no line (images, tables, dividers) stay in place;
 * a changed line keeps the id and comment authors of the block it replaces.
 */
export function transcriptToEditorBlocks(
  transcript: string,
  existingBlocks?: readonly Block[],
): Block[] {
  const lines = parseTranscriptLines(transcript);
  // Clearing a script's transcript starts it over: the sample template is only
  // for a script loaded with nothing written yet, or it saved as real content.
  if (lines.length === 0 && existingBlocks) {
    return [
      {
        ...createEmptyBlock(BLOCK_TYPES.PARAGRAPH),
        ...(existingBlocks[0]?.id ? { id: existingBlocks[0].id } : {}),
      },
    ];
  }
  if (lines.length === 0) {
    return [
      {
        ...createEmptyBlock(BLOCK_TYPES.HEADING_2),
        ...(existingBlocks?.[0]?.id ? { id: existingBlocks[0].id } : {}),
        content: escapeHtml('[00:00] Chapter 1: Hook & Setup'),
      },
      {
        ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'error' }),
        ...(existingBlocks?.[1]?.id ? { id: existingBlocks[1].id } : {}),
        calloutIcon: '🎬',
        calloutColor: 'red',
        content: escapeHtml('[ON CAMERA: Deliver the opening question directly to the lens.]'),
      },
      {
        ...createEmptyBlock(BLOCK_TYPES.PARAGRAPH),
        ...(existingBlocks?.[2]?.id ? { id: existingBlocks[2].id } : {}),
        content: escapeHtml('Start writing your spoken script here...'),
      },
    ];
  }

  const toBlock = (line: (typeof lines)[number], idx: number, previous?: Block): Block => {
    const existingId = previous?.id;
    const existingComments = Array.isArray(previous?.props?.comments)
      ? (previous?.props?.comments as Array<{
          id?: string;
          text?: string;
          user?: string;
          timestamp?: number;
        }>)
      : [];
    const inlineComments = parseLineRedlineSpans(line.raw)
      .filter((s) => (s.kind === 'comment' || s.kind === 'redline') && s.comment)
      .map((s, cIdx) => ({
        id: existingComments[cIdx]?.id || `comment-${idx}-${cIdx}`,
        text: s.comment!,
        user: existingComments[cIdx]?.user || 'Studio Audit',
        timestamp: existingComments[cIdx]?.timestamp || Date.now(),
      }));
    const withId = (block: Block): Block => {
      const nextBlock = existingId ? { ...block, id: existingId } : block;
      if (inlineComments.length > 0) {
        return {
          ...nextBlock,
          props: {
            ...(nextBlock.props ?? {}),
            comments: inlineComments,
          },
        };
      }
      return nextBlock;
    };
    switch (line.kind) {
      case 'chapter': {
        const prefix = line.timestamp ? `[${line.timestamp}] ` : '';
        const chPrefix =
          line.chapterNumber && !line.text.toLowerCase().startsWith('chapter ')
            ? `Chapter ${line.chapterNumber}: `
            : '';
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.HEADING_2),
          content: escapeHtml(`${prefix}${chPrefix}${line.text}`),
        });
      }
      case 'cue-camera':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'error' }),
          calloutIcon: '🎬',
          calloutColor: 'red',
          content: escapeHtml(line.raw),
        });
      case 'cue-demo':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'info' }),
          calloutIcon: '🖥️',
          calloutColor: 'blue',
          content: escapeHtml(line.raw),
        });
      case 'cue-shot':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'tip' }),
          calloutIcon: '📸',
          calloutColor: 'purple',
          content: escapeHtml(line.raw),
        });
      case 'cue-action':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'warning' }),
          calloutIcon: '⚡',
          calloutColor: 'yellow',
          content: escapeHtml(line.raw),
        });
      case 'cue-code':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CODE, '', { language: 'java' }),
          codeLanguage: 'java',
          content: escapeHtml(line.cueBody || line.text),
        });
      case 'callout-key':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'success' }),
          calloutIcon: '💡',
          calloutColor: 'green',
          content: escapeHtml(`KEY IDEA: ${line.text}`),
        });
      case 'callout-trap':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'warning' }),
          calloutIcon: '⚠️',
          calloutColor: 'red',
          content: escapeHtml(`WATCH OUT: ${line.text}`),
        });
      case 'callout-complexity':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.CALLOUT, '', { type: 'note' }),
          calloutIcon: '⏱️',
          calloutColor: 'blue',
          content: escapeHtml(`COMPLEXITY: ${line.text}`),
        });
      case 'bullet':
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.BULLET_LIST),
          content: escapeHtml(line.text),
        });
      case 'speech':
      default:
        return withId({
          ...createEmptyBlock(BLOCK_TYPES.PARAGRAPH),
          content: escapeHtml(line.raw),
        });
    }
  };

  if (!existingBlocks?.length) return lines.map((line, idx) => toBlock(line, idx));

  const blockLines = editorBlockTranscriptLines(existingBlocks).map((text) =>
    text === null
      ? []
      : text
          .split(/\r\n?|\n/)
          .map((part) => part.trim())
          .filter(Boolean),
  );
  const match = matchTranscriptLines(
    blockLines.flat(),
    lines.map((line) => line.raw),
  );
  // A block stays only when every line it writes is still there, together.
  const keptAt = new Int32Array(existingBlocks.length).fill(-1);
  let flat = 0;
  blockLines.forEach((own, blockIdx) => {
    if (own.length === 0) return;
    const first = match[flat]!;
    let kept = first >= 0;
    for (let k = 1; kept && k < own.length; k += 1) kept = match[flat + k] === first + k;
    if (kept) keptAt[blockIdx] = first;
    flat += own.length;
  });
  const nextKeptAt = new Int32Array(existingBlocks.length);
  let upcoming = lines.length;
  for (let blockIdx = existingBlocks.length - 1; blockIdx >= 0; blockIdx -= 1) {
    nextKeptAt[blockIdx] = upcoming;
    if (keptAt[blockIdx]! >= 0) upcoming = keptAt[blockIdx]!;
  }

  const out: Block[] = [];
  let next = 0;
  existingBlocks.forEach((block, blockIdx) => {
    if (blockLines[blockIdx]!.length === 0) {
      out.push(block);
      return;
    }
    const at = keptAt[blockIdx]!;
    if (at >= 0) {
      for (; next < at; next += 1) out.push(toBlock(lines[next]!, next));
      out.push(block);
      next = at + blockLines[blockIdx]!.length;
      return;
    }
    // Changed: the next new line before the following kept block takes its place.
    if (next < nextKeptAt[blockIdx]!) {
      out.push(toBlock(lines[next]!, next, block));
      next += 1;
    }
  });
  for (; next < lines.length; next += 1) out.push(toBlock(lines[next]!, next));
  return out;
}

/** Each block's transcript text, in order; null for a block that writes none. */
function editorBlockTranscriptLines(blocks: readonly Block[]): Array<string | null> {
  const outLines: Array<string | null> = [];
  let chapterIdx = 0;

  for (const rawBlock of blocks) {
    const block = normalizeScriptEditorBlocks([rawBlock])[0] ?? rawBlock;
    let text = stripHtmlTags(block.content);
    const blockComments = Array.isArray(block.props?.comments)
      ? (block.props.comments as Array<{ text?: string }>)
          .map((c) => (typeof c?.text === 'string' ? c.text.trim() : ''))
          .filter(Boolean)
      : [];
    if (text && blockComments.length > 0) {
      const existingInlineComments = new Set(
        parseLineRedlineSpans(text)
          .map((s) => s.comment?.trim())
          .filter(Boolean),
      );
      for (const commentText of blockComments) {
        if (!existingInlineComments.has(commentText)) {
          text = `${text} {>>${commentText.replace(/<<\}/g, '')}<<}`;
          existingInlineComments.add(commentText);
        }
      }
    }
    if (!text) {
      outLines.push(null);
      continue;
    }

    if (
      block.type === BLOCK_TYPES.HEADING_1 ||
      block.type === BLOCK_TYPES.HEADING_2 ||
      block.type === BLOCK_TYPES.HEADING_3 ||
      block.type === 'heading1' ||
      block.type === 'heading2' ||
      block.type === 'heading3'
    ) {
      chapterIdx += 1;
      if (/^\[(?:\d+:[0-5]\d|\d+):[0-5]\d\]/.test(text) || /^Chapter\s+\d+/i.test(text)) {
        outLines.push(text);
      } else {
        outLines.push(`[00:00] Chapter ${chapterIdx}: ${text}`);
      }
      continue;
    }

    if (block.type === BLOCK_TYPES.CODE) {
      outLines.push(`[CODE: ${text.replace(/\r\n?|\n/g, ' ')}]`);
      continue;
    }

    if (
      block.type === BLOCK_TYPES.BULLET_LIST ||
      block.type === BLOCK_TYPES.NUMBERED_LIST ||
      block.type === BLOCK_TYPES.CHECK_LIST ||
      block.type === 'bulletList' ||
      block.type === 'numberedList' ||
      block.type === 'checkList'
    ) {
      outLines.push(`- ${text.replace(/^[-•*]\s+/, '')}`);
      continue;
    }

    if (block.type === BLOCK_TYPES.CALLOUT) {
      const propType = typeof block.props?.type === 'string' ? block.props.type : '';
      const leadingTagWithTrailingText = /^\[([A-Z][A-Z0-9\s_-]{1,28})\]\s+([\s\S]+)$/i.exec(text);
      const unclosedBracketedCue =
        !text.endsWith(']') && /^\[([A-Z][A-Z0-9\s_-]{1,28}):\s*([\s\S]+)$/i.exec(text);

      if (leadingTagWithTrailingText) {
        outLines.push(
          `[${leadingTagWithTrailingText[1]!.trim().toUpperCase()}: ${leadingTagWithTrailingText[2]!.trim()}]`,
        );
      } else if (unclosedBracketedCue) {
        outLines.push(
          `[${unclosedBracketedCue[1]!.trim().toUpperCase()}: ${unclosedBracketedCue[2]!.trim()}]`,
        );
      } else if (text.startsWith('[') && text.endsWith(']')) {
        outLines.push(text);
      } else if (/^(KEY IDEA|WATCH OUT|TRAP|COMPLEXITY|INVARIANT)\s*:/i.test(text)) {
        outLines.push(text);
      } else if (block.calloutIcon === '🎬' || propType === 'error') {
        outLines.push(`[ON CAMERA: ${text}]`);
      } else if (block.calloutIcon === '🖥️' || propType === 'info') {
        outLines.push(`[SCREEN DEMO: ${text}]`);
      } else if (block.calloutIcon === '📸' || propType === 'tip') {
        outLines.push(`[SCREENSHOT: ${text}]`);
      } else if (block.calloutIcon === '⚠️' || propType === 'warning') {
        outLines.push(`WATCH OUT: ${text}`);
      } else if (block.calloutIcon === '💡' || propType === 'success') {
        outLines.push(`KEY IDEA: ${text}`);
      } else if (block.calloutIcon === '⏱️' || propType === 'note') {
        outLines.push(`COMPLEXITY: ${text}`);
      } else {
        outLines.push(`[ACTION: ${text}]`);
      }
      continue;
    }

    if (block.type === BLOCK_TYPES.QUOTE) {
      outLines.push(`KEY IDEA: ${text}`);
      continue;
    }

    outLines.push(text);
  }

  return outLines;
}
