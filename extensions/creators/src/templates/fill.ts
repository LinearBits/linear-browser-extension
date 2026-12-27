// Fills a script template from what the creator typed. The language is a subset of the one
// LinearBits templates share: {{topic}}, {{topic | default: "x"}}, {{topic | capitalize}} and
// {{#if topic}}…{{else}}…{{/if}}. A value nobody gave is never dropped: it prints as [[Topic]].

export type Values = Readonly<Record<string, string>>;

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'field'; key: string; label: string; filters: Filter[] }
  | { kind: 'if'; key: string; equals?: string; negate: boolean; then: Node[]; otherwise: Node[] };

interface Filter {
  name: string;
  value: string;
}

export interface Filled {
  text: string;
  /** Labels of what is still open, once each, in the order they come up. */
  missing: string[];
}

const TAG = /\{\{\s*([^{}]+?)\s*\}\}/g;
const PLAIN_KEY = /^[a-z][A-Za-z0-9]*$/;
const CHANGES: Readonly<Record<string, (text: string) => string>> = {
  capitalize: (text) => text.charAt(0).toUpperCase() + text.slice(1),
  lower: (text) => text.toLowerCase(),
  upper: (text) => text.toUpperCase(),
  first: (text) => text.split(/\s+/)[0] ?? text,
};

/** A field may be called `constructor`, a word every object already answers to. */
export const ownValue = <T>(record: Readonly<Record<string, T>> | undefined, key: string) =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;

export function fieldKey(name: string): string {
  const trimmed = name.trim();
  if (PLAIN_KEY.test(trimmed)) return trimmed;
  return trimmed
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
}

/** `guestName` and `guest_name` both read as "Guest name". */
export function fieldLabel(name: string): string {
  const words = name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .trim();
  return CHANGES['capitalize']!(PLAIN_KEY.test(name.trim()) ? words.toLowerCase() : words);
}

const unquote = (text: string) => text.trim().replace(/^["“'](.*)["”']$/s, '$1');

function parse(source: string): Node[] {
  const root: Node[] = [];
  const open: Array<{ node: Extract<Node, { kind: 'if' }>; list: Node[]; parent: Node[] }> = [];
  let list = root;
  let from = 0;
  const text = (end: number) => {
    if (end > from) list.push({ kind: 'text', text: source.slice(from, end) });
  };
  for (const match of source.matchAll(TAG)) {
    const body = match[1]!;
    const block = /^#(if|unless)\s+(.+?)(?:\s+(?:is|==?)\s+(.+))?$/i.exec(body);
    const closing = /^\/(?:if|unless)$/i.test(body);
    if ((closing || /^else$/i.test(body)) && !open.length) continue;
    text(match.index);
    from = match.index + match[0].length;
    if (block) {
      const node: Extract<Node, { kind: 'if' }> = {
        kind: 'if',
        key: fieldKey(block[2]!),
        negate: block[1]!.toLowerCase() === 'unless',
        ...(block[3] ? { equals: unquote(block[3]) } : {}),
        then: [],
        otherwise: [],
      };
      list.push(node);
      open.push({ node, list: node.then, parent: list });
      list = node.then;
    } else if (closing) {
      list = open.pop()!.parent;
    } else if (/^else$/i.test(body)) {
      list = open.at(-1)!.node.otherwise;
    } else {
      const [name = '', ...parts] = body.split(/\s*\|\s*/);
      const filters = parts.map((part) => {
        const [filter = '', ...value] = part.split(':');
        return { name: filter.trim().toLowerCase(), value: unquote(value.join(':')) };
      });
      list.push({ kind: 'field', key: fieldKey(name), label: fieldLabel(name), filters });
    }
  }
  text(source.length);
  return root;
}

const holds = (node: Extract<Node, { kind: 'if' }>, values: Values) => {
  const value = (ownValue(values, node.key) ?? '').trim();
  const yes =
    node.equals === undefined
      ? Boolean(value) && value !== 'false'
      : value.toLowerCase() === node.equals.toLowerCase();
  return yes !== node.negate;
};

export function fill(
  source: string,
  values: Values,
  labels: Readonly<Record<string, string>> = {},
): Filled {
  const missing = new Set<string>();
  const print = (nodes: readonly Node[]): string =>
    nodes
      .map((node) => {
        if (node.kind === 'text') return node.text;
        if (node.kind === 'if') return print(holds(node, values) ? node.then : node.otherwise);
        const fallback = node.filters.find(({ name }) => name === 'default')?.value ?? '';
        const value = (ownValue(values, node.key) ?? '').trim() || fallback;
        if (!value) {
          const label = ownValue(labels, node.key) ?? node.label;
          missing.add(label);
          return `[[${label}]]`;
        }
        return node.filters.reduce(
          (text, { name }) => ownValue(CHANGES, name)?.(text) ?? text,
          value,
        );
      })
      .join('');
  const text = print(parse(source));
  return { text, missing: [...missing] };
}

export interface FieldUse {
  key: string;
  label: string;
  /** It has a default, or it only decides whether a part shows. */
  optional: boolean;
}

/** Every field a template asks for, once each, in reading order. */
export function fieldsIn(source: string): FieldUse[] {
  const found = new Map<string, FieldUse>();
  const add = (key: string, label: string, optional: boolean) => {
    const known = found.get(key);
    if (!known) found.set(key, { key, label, optional });
    else if (!optional) known.optional = false;
  };
  const walk = (nodes: readonly Node[], given: ReadonlySet<string>) => {
    for (const node of nodes) {
      if (node.kind === 'if') {
        add(node.key, fieldLabel(node.key), true);
        walk(node.then, new Set([...given, node.key]));
        walk(node.otherwise, given);
      } else if (node.kind === 'field') {
        const covered = given.has(node.key) || node.filters.some(({ name }) => name === 'default');
        add(node.key, node.label, covered);
      }
    }
  };
  walk(parse(source), new Set());
  return [...found.values()];
}

/** Details still marked [[like this]] in a finished text. */
export const gapsIn = (text: string): string[] => [
  ...new Set(Array.from(text.matchAll(/\[\[([^[\]\n]+)\]\]/g), ([, label]) => label!)),
];
