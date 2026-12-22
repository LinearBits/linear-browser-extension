import {
  Circle,
  Clapperboard,
  CornerDownRight,
  Hash,
  Lightbulb,
  PenLine,
  type LucideIcon,
} from 'lucide-react';
import { FIGURE_RE, type PointKind } from './outline';

export const KIND_ICON: Record<PointKind, LucideIcon> = {
  idea: Lightbulb,
  point: Circle,
  sub: CornerDownRight,
  fact: Hash,
  own: PenLine,
  cue: Clapperboard,
};

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const raise = (figure: string) =>
  figure.replace(/\^(\d+)/g, (_, digits: string) =>
    Array.from(digits, (digit) => SUPERSCRIPT[Number(digit)]).join(''),
  );

/** The text with its figures picked out, since those are what a speaker gets wrong. */
export function Figures({ text }: { text: string }) {
  const parts: Array<string | { figure: string; at: number }> = [];
  let from = 0;
  for (const match of text.matchAll(FIGURE_RE)) {
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push({ figure: match[0], at: match.index });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts.map((part) =>
    typeof part === 'string' ? (
      part
    ) : (
      <b key={part.at} className="pt-figure">
        {raise(part.figure)}
      </b>
    ),
  );
}
