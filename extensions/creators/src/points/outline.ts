// Talking points: the outline a creator speaks from instead of reading a script word for word.
// It is stored as plain indented text, so it can be pasted in, copied out and edited anywhere:
//
//   # Idea
//   - Point
//     - Sub-point
//     = Fact to get exactly right
//     ~ Your take: a story, an opinion, a joke
//     > What to do on screen

export type PointKind = 'idea' | 'point' | 'sub' | 'fact' | 'own' | 'cue';

export interface PointNode {
  id: string;
  kind: PointKind;
  text: string;
}

/** What is on screen at once: a lead line with the detail under it. */
export interface PointGroup {
  lead: PointNode;
  detail: PointNode[];
}

export interface PointSection {
  idea: PointNode | null;
  groups: PointGroup[];
}

export const KIND_LABEL: Record<PointKind, string> = {
  idea: 'Idea',
  point: 'Point',
  sub: 'Sub-point',
  fact: 'Fact',
  own: 'Your take',
  cue: 'On screen',
};

/** A figure worth getting right: a number with its unit, an amount, or a complexity. */
export const FIGURE_RE =
  /(?<!\p{L})[OΘΩ]\((?:[^()]|\([^()]*\))*\)|[$€£]\s?\d(?:[\d,.]*\d)?(?:\s?(?:k|m|bn|million|billion|trillion)\b)?|(?<![\p{L}\d])\d(?:[\d,.]*\d)?(?:\s?(?:%|×|(?:x|ms|kb|mb|gb|tb|million|billion|trillion)\b)|\^\d+)?/giu;

const PREFIX: Record<PointKind, string> = {
  idea: '# ',
  point: '- ',
  sub: '  - ',
  fact: '  = ',
  own: '  ~ ',
  cue: '  > ',
};

const KINDS = Object.keys(PREFIX) as PointKind[];

const CHAPTER_RE =
  /^(?:\[(?:\d+:)?\d+:[0-5]\d\]\s*)?(?:chapter\s+\d+\s*[:—–-]\s*)(.+)$|^\[(?:\d+:)?\d+:[0-5]\d\]\s+(.+)$/i;
const CUE_RE = /^\[([A-Z][A-Z0-9\s_-]{1,28}(?::\s*[^\]]+)?)\]\s*(.*)$/;
const BULLET_RE = /^(?:[-•*–◦▪‣]|(\d{1,3}|[a-z])[.)])\s+(?:\[[ x]\]\s+)?(.+)$/i;
const TYPED: ReadonlyArray<readonly [RegExp, PointKind]> = [
  [/^#{1,6}\s+/, 'idea'],
  [/^(?:=\s+|(?:fact|stat|number)s?:\s*)/i, 'fact'],
  [/^(?:~\s+|(?:me|my take|your take|my story):\s*)/i, 'own'],
  [/^>\s+/, 'cue'],
];

let nextId = 0;
export const pointNode = (kind: PointKind, text = ''): PointNode => ({
  id: `p${(nextId += 1)}`,
  kind,
  text: text.replace(/\s+/g, ' ').trim(),
});

/** The kind a typed prefix asks for (`= `, `~ `, `# `…), with the prefix removed. */
export function typedKind(text: string): { kind: PointKind; text: string } | null {
  for (const [pattern, kind] of TYPED) {
    const match = pattern.exec(text);
    if (match) return { kind, text: text.slice(match[0].length) };
  }
  return null;
}

interface RawLine {
  text: string;
  kind?: PointKind;
  indent: number;
  bullet: 'dash' | 'number' | null;
}

function readLine(raw: string): RawLine | null {
  const line = raw.replace(/\t/g, '  ');
  const text = line.trim();
  if (!text) return null;
  const indent = line.length - line.trimStart().length;
  const chapter = CHAPTER_RE.exec(text);
  if (chapter)
    return { text: chapter[1] ?? chapter[2] ?? text, kind: 'idea', indent, bullet: null };
  const cue = CUE_RE.exec(text);
  if (cue)
    return { text: [cue[1], cue[2]].filter(Boolean).join(' '), kind: 'cue', indent, bullet: null };
  const bullet = BULLET_RE.exec(text);
  const body = bullet?.[2] ?? text;
  const typed = typedKind(body);
  if (typed) return { ...typed, indent, bullet: null };
  return { text: body, indent, bullet: bullet ? (bullet[1] ? 'number' : 'dash') : null };
}

/** Lines pasted into a line of the outline. Without any marks they take that line's kind. */
export function parsePasted(source: string, kind: PointKind): PointNode[] {
  const lines = source.split(/\r\n?|\n/).filter((line) => line.trim());
  const marked = lines.some((line) => {
    const read = readLine(line);
    return read?.kind || read?.bullet;
  });
  return marked ? parsePoints(source) : lines.map((line) => pointNode(kind, line));
}

/**
 * Reads what `serializePoints` wrote, and nothing looser: guessing at saved points would turn
 * "- Stats: …" into a fact, or a point with no idea above it into an idea.
 */
export function readPoints(saved: string): PointNode[] {
  return saved
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const kind = KINDS.find((item) => line.startsWith(PREFIX[item])) ?? 'point';
      return pointNode(
        kind,
        line.startsWith(PREFIX[kind]) ? line.slice(PREFIX[kind].length) : line,
      );
    });
}

/** Reads any reasonable outline: Markdown, numbered lists, or titles with bullets under them. */
export function parsePoints(source: string): PointNode[] {
  const lines = source
    .split(/\r\n?|\n/)
    .map(readLine)
    .filter((line) => line !== null);
  const bullets = lines.filter((line) => line.bullet);
  const base = Math.min(...bullets.map((line) => line.indent));
  const top = bullets.filter((line) => line.indent === base);
  const titled = lines.some((line) => line.kind === 'idea' || (!line.kind && !line.bullet));
  // "1. Idea" with "- point" beside it, or a list with nothing above it but nested bullets.
  const numbersLead =
    top.some((line) => line.bullet === 'number') && top.some((line) => line.bullet === 'dash');
  // Two levels of bullets are a point and its sub-points; numbers or a third level are ideas.
  const depth = new Set(bullets.map((line) => line.indent)).size;
  const numbered = top.every((line) => line.bullet === 'number');
  const bulletsLead = !titled && !numbersLead && depth > (numbered ? 1 : 2);

  const indents: number[] = [];
  return lines.map((line) => {
    if (line.kind) {
      if (line.kind === 'idea') indents.length = 0;
      return pointNode(line.kind, line.text);
    }
    const isTop = line.bullet !== null && line.indent === base;
    if (!line.bullet || (isTop && (bulletsLead || (numbersLead && line.bullet === 'number')))) {
      indents.length = 0;
      return pointNode('idea', line.text);
    }
    while (indents.length && indents[indents.length - 1]! > line.indent) indents.pop();
    if (indents[indents.length - 1] !== line.indent) indents.push(line.indent);
    return pointNode(indents.length > 1 ? 'sub' : 'point', line.text);
  });
}

export function serializePoints(nodes: readonly PointNode[]): string {
  return nodes
    .filter((node) => node.text.trim())
    .map((node) => `${PREFIX[node.kind]}${node.text.trim()}`)
    .join('\n');
}

/** A heading is short and does not end like a sentence. */
const isProse = (text: string) => /[.!;,]$/.test(text) || text.split(/\s+/).length > 10;

/**
 * A pasted text is an outline when most of its lines are list items or marked lines and none of
 * the others is a sentence to read out.
 */
export function looksLikeOutline(source: string): boolean {
  const lines = source
    .split(/\r\n?|\n/)
    .map(readLine)
    .filter((line) => line !== null);
  const listed = lines.filter((line) => line.bullet || (line.kind && line.kind !== 'cue')).length;
  if (lines.some((line) => !line.bullet && !line.kind && isProse(line.text))) return false;
  const marked = lines.some((line) => line.bullet || line.kind === 'fact' || line.kind === 'own');
  return lines.length > 1 && marked && listed / lines.length >= 0.5;
}

/** The same points in the script format, so the word-for-word view and the studio can read them. */
export function pointsToTranscript(nodes: readonly PointNode[]): string {
  let chapter = 0;
  return nodes
    .filter((node) => node.text.trim())
    .map((node) => {
      const text = node.text.trim();
      if (node.kind === 'idea') return `Chapter ${(chapter += 1)}: ${text}`;
      if (node.kind === 'cue')
        return /^[A-Z][A-Z0-9\s_-]{1,28}(?::|$)/.test(text) ? `[${text}]` : `[ACTION: ${text}]`;
      return `- ${text}`;
    })
    .join('\n');
}

const isStep = (node: PointNode | undefined) => node?.kind === 'point' || node?.kind === 'sub';

/**
 * Splits the outline into what the prompter shows at once. A detail line belongs to the point
 * above it, and a screen cue before the first point to that point. An idea with no points, or
 * with other detail before its first point, is a stop of its own.
 */
export function sectionPoints(source: readonly PointNode[]): PointSection[] {
  const nodes = source.filter((node) => node.text.trim());
  const sections: PointSection[] = [];
  let group: PointGroup | null = null;
  let held: PointNode[] = [];
  let next = 0;
  nodes.forEach((node, index) => {
    next = Math.max(next, index + 1);
    while (nodes[next]?.kind === 'cue') next++;
    const upNext = nodes[next];
    if (node.kind === 'idea') {
      group = isStep(upNext) ? null : { lead: node, detail: [] };
      sections.push({ idea: node, groups: group ? [group] : [] });
      return;
    }
    if (!sections.length) sections.push({ idea: null, groups: [] });
    if (!group && node.kind === 'cue' && isStep(upNext)) {
      held.push(node);
      return;
    }
    if (node.kind === 'point' || !group) {
      group = { lead: node, detail: held };
      held = [];
      sections[sections.length - 1]!.groups.push(group);
    } else group.detail.push(node);
  });
  return sections;
}
