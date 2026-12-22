import { parseTranscriptLines, resolveRedlineText } from '../teleprompter/promptTranscript';
import type { ParsedTranscriptLine } from '../teleprompter/types';
import { FIGURE_RE, pointNode, type PointNode } from './outline';

// Turns a word-for-word script into points without a model or a network: it drops spoken
// filler, breaks long sentences where they already pause, and lifts numbers out as facts.
// Every clause survives, so a "but not when…" is never lost.

const LEAD_FILLER =
  /^(?:(?:so|now|okay|ok|well|alright|all right|right|and|basically|essentially|actually|obviously|look|listen|you know|i mean|of course|as you can see|as we can see|as i said|here's the thing|the thing is|in this video|in today's video)\b[,:]?\s+|(?:today\s*,?\s*)?(?:we're|we are|i'm|i am) (?:going to|gonna)\s+|(?:let's|let us)\s+(?:go ahead and\s+)?|(?:what (?:we|i|you) (?:want to )?do (?:here |now )?is)\s+|(?:notice|remember|keep in mind|the idea is|the point is)\s*,?\s*(?:that|how)?\s+|i(?:'d| would) like to\s+|i want to\s+)/i;
const INNER_FILLER =
  /,\s*(?:you know|i mean|right|okay|basically|of course)\s*,|\b(?:basically|literally|essentially|kind of|sort of|go ahead and)\s+/gi;
const BREAK =
  /;\s+|:\s+(?=\S+\s)|\s+[—–]\s*|\s+-\s+|,\s+(?=(?:because|so|but|which|and|while|since|unless|until|except|even|then|not)\b)|\s+(?=(?:because|unless|except|so that)\b)/i;
const DEPENDENT =
  /^(?:if|when|whenever|since|because|while|although|though|once|after|before|as|unless|until)\b/i;
const NEW_POINT =
  /^(?:now|next|then|first|second|third|finally|but|however|instead|meanwhile|so|the (?:trick|catch|problem|key)|here's)\b/i;
/** Leans on the sentence before it, so it stays under the same point. */
const CONTINUES = /^(?:that(?:'s| is)|it(?:'s| is)?|they(?:'re| are)?)\b/i;

const MAX_LEAD_WORDS = 10;
const MAX_FACT_WORDS = 14;
const MAX_DETAIL = 3;

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;
const hasFigure = (text: string) => text.search(FIGURE_RE) >= 0;

function tidy(text: string): string {
  let next = text.trim();
  for (let pass = 0; pass < 4; pass += 1) {
    const cut = next.replace(LEAD_FILLER, '');
    if (cut === next || wordCount(cut) < 2) break;
    next = cut;
  }
  next = next
    .replace(INNER_FILLER, (match) => (match.startsWith(',') ? ',' : ''))
    .replace(/\s+/g, ' ')
    .replace(/[\s.,;:]+$/, '')
    .trim();
  return next.charAt(0).toUpperCase() + next.slice(1);
}

function sentences(text: string): string[] {
  const parts = Array.from(
    new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text),
    ({ segment }) => segment.trim(),
  );
  return parts.filter(Boolean);
}

/** A long sentence as its main clause and the clauses that hang off it. */
function clauses(sentence: string): string[] {
  const text = tidy(sentence);
  if (wordCount(text) <= MAX_LEAD_WORDS) return text ? [text] : [];
  const parts: string[] = [];
  let rest = text;
  while (rest) {
    const found = BREAK.exec(rest);
    if (!found) {
      parts.push(rest);
      break;
    }
    parts.push(rest.slice(0, found.index));
    rest = rest.slice(found.index + found[0].length);
  }
  const joined: string[] = [];
  for (const part of parts) {
    const last = joined[joined.length - 1];
    // "If the map has it" says nothing alone, and neither does a two-word scrap.
    const scrap = (text: string) => wordCount(text) < 3 && !hasFigure(text);
    if (last === undefined) joined.push(part);
    else if (scrap(part) || (joined.length === 1 && (DEPENDENT.test(last) || scrap(last))))
      joined[joined.length - 1] = `${last}, ${part}`;
    else joined.push(part);
  }
  return joined.map(tidy).filter(Boolean);
}

const detailNode = (text: string) =>
  hasFigure(text) && wordCount(text) <= MAX_FACT_WORDS
    ? pointNode('fact', tidy(text.replace(/^(?:that's|that is|it's|it is|this is)\s+/i, '')))
    : pointNode('sub', text);

function speechPoints(paragraphs: string[]): PointNode[] {
  const split = paragraphs.map(sentences);
  const total = split.reduce((sum, list) => sum + list.length, 0);
  // One sentence per line is a stream, not a paragraph per line, so lines may share a point.
  const stream = total < paragraphs.length * 1.5;
  const nodes: PointNode[] = [];
  let detail = MAX_DETAIL;
  split.forEach((list) => {
    list.forEach((sentence, index) => {
      const [lead, ...rest] = clauses(sentence);
      if (!lead) return;
      const starts =
        nodes.length === 0 ||
        detail >= MAX_DETAIL ||
        (!stream && index === 0) ||
        (detail > 0 &&
          !CONTINUES.test(tidy(sentence)) &&
          (rest.length > 0 || NEW_POINT.test(sentence)));
      if (starts) {
        nodes.push(pointNode('point', lead));
        detail = 0;
      } else {
        nodes.push(detailNode(lead));
        detail += 1;
      }
      for (const clause of rest) {
        nodes.push(detailNode(clause));
        detail += 1;
      }
    });
  });
  return nodes;
}

const spoken = (line: ParsedTranscriptLine) => resolveRedlineText(line.text, 'replacement').trim();

export function pointsFromScript(transcript: string): PointNode[] {
  const nodes: PointNode[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) nodes.push(...speechPoints(run));
    run = [];
  };
  for (const line of parseTranscriptLines(transcript)) {
    if (line.kind === 'speech') {
      const text = spoken(line);
      if (text) run.push(text);
      continue;
    }
    flush();
    const text = spoken(line);
    if (!text) continue;
    if (line.kind === 'chapter') nodes.push(pointNode('idea', text));
    else if (line.kind === 'bullet') nodes.push(pointNode('point', tidy(text)));
    else if (line.kind === 'callout-key') nodes.push(pointNode('point', tidy(text)));
    else if (line.kind === 'callout-trap') nodes.push(pointNode('point', `Watch out: ${text}`));
    else if (line.kind === 'callout-complexity') nodes.push(pointNode('fact', text));
    else if (line.kind === 'cue-shot' || line.kind === 'cue-code')
      nodes.push(pointNode('cue', `${line.cueTag}: ${text}`));
    else nodes.push(pointNode('cue', text));
  }
  flush();
  return nodes;
}
