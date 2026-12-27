// Decides whether a point has been said, from the words speech recognition returns. Creators
// phrase a point their own way, so most of its content words are enough, in any order.

const STOP_WORDS = new Set(
  `a an and are as at be because been but by can do does for from had has have he her his how i if
  in into is it its just let me my no not of on one or our out over she so some than that the their
  them then there these they this to up us was we were what when where which who will with you
  your`.split(/\s+/),
);

const stem = (word: string) =>
  word.length > 4 ? word.replace(/(?:ies|es|s|ed|ing|ly)$/, '').slice(0, 7) : word;

export function contentWords(text: string): string[] {
  return text
    .normalize('NFD')
    .toLowerCase()
    .replace(/['’\p{M}]/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => (word.length > 2 || /\d/.test(word)) && !STOP_WORDS.has(word))
    .map(stem);
}

/** True when enough of `text` is in `heard`: every word of a short point, 60% of a longer one. */
export function isHeard(text: string, heard: ReadonlySet<string>): boolean {
  const words = [...new Set(contentWords(text))];
  if (words.length === 0) return false;
  const hits = words.filter((word) => heard.has(word)).length;
  return words.length <= 2 ? hits === words.length : hits >= 2 && hits / words.length >= 0.6;
}
