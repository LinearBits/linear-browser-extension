// The template language: the part of the shared LinearBits engine that Companion
// needs, giving the same results for the same text. The extension cannot import
// that package, so tests/templateEngine.test.mjs pins both to one set of cases.
//
//   {{company}}   {{name | first}}   {{contact | default: "there"}}
//   {{#if date}} … {{else}} … {{/if}}   {{#if tone is "warm"}} … {{/if}}
//   [[your own detail]]   \{{not a variable}}
//
// Snippets written before it used {company}; those eight words still fill in.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const TAG = /\\?\{\{([^{}\n]*)\}\}|\[\[([^[\]\n]+)\]\]/g;
  const PLAIN_KEY = /^[A-Za-z_][\w.-]*$/;
  const CONDITION = /^(.+?)\s+(is\s+not|is|!=|==?)\s+(.+)$/i;
  const OLD_WORD = /(?<!\{)\{(company|role|recruiter|name|firstName|skills|site|today)\}(?!\})/g;
  const OFF_VALUES = new Set(['', 'false', 'no', 'off', '0']);
  const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const PARSE_CACHE_LIMIT = 200;

  const own = (values, key) => (values && Object.hasOwn(values, key) ? values[key] : undefined);
  const upperFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);

  // ---------------------------------------------------------------- Names

  /** `Start date` and `[[start date]]` both name the variable `start_date`. */
  function templateKey(name) {
    const trimmed = String(name || '').trim();
    if (PLAIN_KEY.test(trimmed)) return trimmed;
    return trimmed
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '_')
      .replace(/^_+|_+$/g, '');
  }

  /** `startDate`, `start_date` and `start-date` all read as "Start date". */
  function templateLabel(key) {
    const words = String(key || '')
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .replace(/[_.-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!words) return key;
    return upperFirst(
      words
        .split(' ')
        .map((word) => (/^\p{Lu}{2,}$/u.test(word) ? word : word.toLowerCase()))
        .join(' '),
    );
  }

  // ---------------------------------------------------------------- Reading

  function unquote(value) {
    const text = value.trim();
    const first = text[0];
    return text.length >= 2 && (first === '"' || first === "'") && text.endsWith(first)
      ? text.slice(1, -1)
      : text;
  }

  function splitOutsideQuotes(source, separator) {
    const parts = [];
    let quote = '';
    let current = '';
    for (const char of source) {
      if (quote) {
        if (char === quote) quote = '';
        current += char;
      } else if (char === '"' || (char === "'" && !/[\p{L}\p{N}]$/u.test(current))) {
        quote = char;
        current += char;
      } else if (char === separator) {
        parts.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    parts.push(current);
    return parts;
  }

  function parseFilter(source) {
    const [name = '', ...rest] = splitOutsideQuotes(source, ':');
    const id = name.trim().toLowerCase();
    if (!/^[a-z][\w]*$/.test(id)) return null;
    return {
      name: id,
      args: rest.length ? splitOutsideQuotes(rest.join(':'), ',').map(unquote) : [],
    };
  }

  function parseVariable(inner, raw) {
    const [name = '', ...parts] = splitOutsideQuotes(inner, '|');
    const key = templateKey(name);
    if (!key) return null;
    const filters = parts.map(parseFilter);
    if (filters.includes(null)) return null;
    const written = name.trim();
    const label = PLAIN_KEY.test(written) ? templateLabel(written) : upperFirst(written);
    return { kind: 'variable', key, label, filters, raw };
  }

  function parseCondition(source, negate) {
    const match = CONDITION.exec(source.trim());
    if (!match) {
      const key = templateKey(source);
      return key ? { key, negate } : null;
    }
    const operator = match[2].toLowerCase();
    const key = templateKey(match[1]);
    const reversed = operator === '!=' || operator.includes('not');
    return key ? { key, negate: negate !== reversed, equals: unquote(match[3]) } : null;
  }

  function readTag(raw, inner, problems) {
    const body = inner.trim();
    const open = /^#\s*(if|unless)\s+(.+)$/i.exec(body);
    if (open) {
      const condition = parseCondition(open[2], open[1].toLowerCase() === 'unless');
      if (condition) return { kind: 'open', condition, raw };
    } else if (/^else$/i.test(body)) {
      return { kind: 'else', raw };
    } else if (/^\/\s*(if|unless)$/i.test(body)) {
      return { kind: 'close', raw };
    } else if (!/^[#/]/.test(body)) {
      const node = parseVariable(inner, raw);
      if (node) return node;
    }
    problems.push({ code: 'bad-tag', message: `${raw} is not a tag this can read.`, tag: raw });
    return { kind: 'text', text: raw };
  }

  function tokenize(source, problems) {
    const tokens = [];
    const pushText = (text) => {
      let cursor = 0;
      for (const match of text.matchAll(OLD_WORD)) {
        if (match.index > cursor)
          tokens.push({ kind: 'text', text: text.slice(cursor, match.index) });
        tokens.push(parseVariable(match[1], match[0]));
        cursor = match.index + match[0].length;
      }
      if (cursor < text.length) tokens.push({ kind: 'text', text: text.slice(cursor) });
    };
    let cursor = 0;
    for (const match of source.matchAll(TAG)) {
      let start = match.index;
      let end = start + match[0].length;
      if (match[0].startsWith('\\')) {
        pushText(source.slice(cursor, start) + match[0].slice(1));
        cursor = end;
        continue;
      }
      if (match[2] !== undefined) {
        pushText(source.slice(cursor, start));
        tokens.push(parseVariable(match[2], match[0]) || { kind: 'text', text: match[0] });
        cursor = end;
        continue;
      }
      const token = readTag(match[0], match[1], problems);
      if (['open', 'else', 'close'].includes(token.kind)) {
        // A tag alone on its line takes the line with it, so no gap is left behind.
        const lineStart = source.lastIndexOf('\n', start - 1) + 1;
        const nextBreak = source.indexOf('\n', end);
        const lineEnd = nextBreak === -1 ? source.length : nextBreak;
        if (
          lineStart >= cursor &&
          !source.slice(lineStart, start).trim() &&
          !source.slice(end, lineEnd).trim()
        ) {
          start = lineStart;
          end = nextBreak === -1 ? source.length : nextBreak + 1;
        }
      }
      pushText(source.slice(cursor, start));
      tokens.push(token);
      cursor = end;
    }
    pushText(source.slice(cursor));
    return tokens;
  }

  /** The text as a tree. It never throws: a tag it cannot read stays as text and is named. */
  function readTemplate(source) {
    const problems = [];
    const root = { condition: null, raw: '', then: [], otherwise: [], inElse: false };
    const stack = [root];
    const top = () => stack[stack.length - 1];
    const add = (node) => (top().inElse ? top().otherwise : top().then).push(node);
    const close = () => {
      const { condition, then, otherwise } = stack.pop();
      add({ kind: 'if', condition, then, otherwise });
    };
    const stray = (raw) =>
      problems.push({ code: 'stray-tag', message: `${raw} has no matching {{#if}}.`, tag: raw });
    for (const token of tokenize(source, problems)) {
      if (token.kind === 'open') {
        stack.push({
          condition: token.condition,
          raw: token.raw,
          then: [],
          otherwise: [],
          inElse: false,
        });
      } else if (token.kind === 'else') {
        if (!top().condition || top().inElse) stray(token.raw);
        else top().inElse = true;
      } else if (token.kind === 'close') {
        if (top().condition) close();
        else stray(token.raw);
      } else add(token);
    }
    while (stack.length > 1) {
      const { raw } = top();
      problems.push({ code: 'unclosed-if', message: `${raw} needs a closing {{/if}}.`, tag: raw });
      close();
    }
    return { nodes: root.then, problems };
  }

  const parsed = new Map();
  function parseTemplate(source) {
    const text = String(source ?? '');
    if (!parsed.has(text)) {
      if (parsed.size >= PARSE_CACHE_LIMIT) parsed.clear();
      parsed.set(text, readTemplate(text));
    }
    return parsed.get(text);
  }

  // ---------------------------------------------------------------- Dates

  const pad = (value) => String(value).padStart(2, '0');
  const isoDay = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  function parseIsoDay(value) {
    const match = ISO_DATE.exec(String(value).trim());
    if (!match) return null;
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(year, month - 1, day);
    return date.getMonth() === month - 1 && date.getDate() === day ? date : null;
  }

  function shiftDate(from, amount, unit) {
    const date = new Date(from);
    if (unit === 'b') {
      for (let left = Math.abs(amount); left > 0;) {
        date.setDate(date.getDate() + (amount < 0 ? -1 : 1));
        if (date.getDay() !== 0 && date.getDay() !== 6) left -= 1;
      }
      return date;
    }
    if (unit === 'm' || unit === 'y') {
      const months = unit === 'y' ? amount * 12 : amount;
      const moved = new Date(from.getFullYear(), from.getMonth() + months, 1);
      const last = new Date(moved.getFullYear(), moved.getMonth() + 1, 0).getDate();
      moved.setDate(Math.min(from.getDate(), last));
      return moved;
    }
    date.setDate(date.getDate() + amount * (unit === 'w' ? 7 : 1));
    return date;
  }

  /** `@today`, `@tomorrow`, `@today+3b` (working days), `@today+2w`, `@next:monday`, `@monthEnd`. */
  function resolveDynamicValue(value, { now = new Date() } = {}) {
    const text = String(value ?? '');
    if (text === '@tomorrow') return isoDay(shiftDate(now, 1, 'd'));
    if (text === '@monthEnd') return isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    const next = /^@next:([a-z]+)$/i.exec(text);
    if (next) {
      const target = WEEKDAYS.indexOf(next[1].toLowerCase());
      return target === -1
        ? text
        : isoDay(shiftDate(now, (target - now.getDay() + 7) % 7 || 7, 'd'));
    }
    const moving = /^@today(?:([+-]\d{1,4})([dbwmy]))?$/.exec(text);
    if (!moving) return text;
    return isoDay(moving[1] ? shiftDate(now, Number(moving[1]), moving[2]) : now);
  }

  const UNITS = { d: 'day', b: 'working day', w: 'week', m: 'month', y: 'year' };

  /** A moving value in words, for a button: `@today+3b` is "In 3 working days". */
  function dynamicValueLabel(value) {
    const text = String(value ?? '');
    if (resolveDynamicValue(text) === text) return text;
    if (text === '@tomorrow') return 'Tomorrow';
    if (text === '@monthEnd') return 'End of month';
    const next = /^@next:([a-z])([a-z]+)$/i.exec(text);
    if (next) return `Next ${next[1].toUpperCase()}${next[2].toLowerCase()}`;
    const [, shift = 0, unit = 'd'] = /^@today(?:([+-]\d+)([dbwmy]))?$/.exec(text);
    const amount = Number(shift);
    if (!amount) return 'Today';
    if (unit === 'd' && Math.abs(amount) === 1) return amount > 0 ? 'Tomorrow' : 'Yesterday';
    const weeks = unit === 'd' && amount % 7 === 0;
    const count = Math.abs(weeks ? amount / 7 : amount);
    const name = weeks ? 'week' : UNITS[unit];
    const span = count === 1 ? `a ${name}` : `${count} ${name}s`;
    return amount > 0 ? `In ${span}` : `${span.charAt(0).toUpperCase()}${span.slice(1)} ago`;
  }

  const DAY_STYLES = {
    short: { day: 'numeric', month: 'short' },
    long: { day: 'numeric', month: 'long', year: 'numeric' },
    full: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
    weekday: { weekday: 'long' },
    month: { month: 'long', year: 'numeric' },
    year: { year: 'numeric' },
  };

  function formatDay(value, style = 'long') {
    const date = parseIsoDay(value);
    if (!date) return value;
    if (style === 'iso') return value.trim();
    return new Intl.DateTimeFormat('en', DAY_STYLES[style] || DAY_STYLES.long).format(date);
  }

  // ---------------------------------------------------------------- Filters

  const words = (value) => value.trim().split(/\s+/).filter(Boolean);
  const FILTERS = {
    default: (value) => value,
    upper: (value) => value.toLocaleUpperCase(),
    lower: (value) => value.toLocaleLowerCase(),
    capitalize: (value) => value.charAt(0).toLocaleUpperCase() + value.slice(1),
    trim: (value) => value.trim(),
    first: (value) => words(value)[0] ?? '',
    last: (value) => words(value).at(-1) ?? '',
    date: (value, args) => formatDay(value, args[0]),
    list: (value) =>
      value
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*[-•*]\s*/, '').trim())
        .filter(Boolean)
        .map((line) => `• ${line}`)
        .join('\n'),
    label: (value, _args, variable) =>
      variable?.options?.find((option) => option.value === value)?.label ?? value,
  };

  function printed(value, filters, variable) {
    const shaping = filters.filter(({ name }) => name !== 'default');
    if (!shaping.length) return variable?.type === 'date' ? formatDay(value) : value;
    return shaping.reduce(
      (text, { name, args }) => own(FILTERS, name)?.(text, args, variable) ?? text,
      value,
    );
  }

  // ---------------------------------------------------------------- Filling

  const lookup = (values, key) => {
    const value = own(values, key);
    return String(value ?? '').trim() ? String(value) : '';
  };

  function holds(condition, values, variables) {
    const value = lookup(values, condition.key).trim().toLowerCase();
    let result = value !== '';
    if (condition.equals !== undefined) result = value === condition.equals.trim().toLowerCase();
    else if (variables.get(condition.key)?.type === 'toggle') result = !OFF_VALUES.has(value);
    return result !== condition.negate;
  }

  /** The text cut into plain words, filled values and gaps. A gap reads `[[Start date]]`. */
  function templateSegments(source, values = {}, { variables = [], now } = {}) {
    const known = new Map(variables.map((item) => [item.key, item]));
    const segments = [];
    const push = (segment) => {
      const last = segments[segments.length - 1];
      if (!segment.text) return;
      if (segment.kind === 'text' && last?.kind === 'text') {
        segments[segments.length - 1] = { kind: 'text', text: last.text + segment.text };
      } else segments.push(segment);
    };
    const walk = (nodes) => {
      for (const node of nodes) {
        if (node.kind === 'text') push({ kind: 'text', text: node.text });
        else if (node.kind === 'if')
          walk(holds(node.condition, values, known) ? node.then : node.otherwise);
        else {
          const { key, filters } = node;
          const variable = known.get(key);
          const given = lookup(values, key);
          const fallback = filters.find(({ name }) => name === 'default')?.args[0];
          if (given) push({ kind: 'value', key, text: printed(given, filters, variable) });
          else if (fallback !== undefined) {
            const start = resolveDynamicValue(fallback, { now });
            const text =
              start === fallback ? start : printed(start, filters, { ...variable, type: 'date' });
            push({ kind: 'value', key, text });
          } else push({ kind: 'missing', key, text: `[[${variable?.label ?? node.label}]]` });
        }
      }
    };
    walk(parseTemplate(source).nodes);
    return segments;
  }

  /** The finished text, and the names of what is still missing from it. */
  function fillTemplate(source, values, options) {
    const segments = templateSegments(source, values, options);
    const gaps = segments.filter(({ kind }) => kind === 'missing');
    return {
      text: segments.map(({ text }) => text).join(''),
      missing: [...new Set(gaps.map(({ text }) => text.slice(2, -2)))],
    };
  }

  /** The variables a text uses, in reading order. */
  function templateReferences(source) {
    const found = new Map();
    const note = (key, label, isPrinted, fallback) => {
      const entry = found.get(key) || { key, label, printed: 0, fallbacks: 0 };
      if (isPrinted) {
        if (!entry.printed) entry.label = label;
        entry.printed += 1;
        if (fallback) entry.fallbacks += 1;
      }
      found.set(key, entry);
    };
    const walk = (nodes) => {
      for (const node of nodes) {
        if (node.kind === 'variable') {
          note(
            node.key,
            node.label,
            true,
            node.filters.some(({ name }) => name === 'default'),
          );
        } else if (node.kind === 'if') {
          note(node.condition.key, node.condition.key, false, false);
          walk(node.then);
          walk(node.otherwise);
        }
      }
    };
    walk(parseTemplate(source).nodes);
    return [...found.values()].map(({ key, label, printed: count, fallbacks }) => ({
      key,
      label,
      conditionOnly: count === 0,
      hasFallback: count > 0 && fallbacks === count,
    }));
  }

  /** What to fix: broken tags, open blocks and filters that do not exist. */
  function templateProblems(source) {
    const { nodes, problems } = parseTemplate(source);
    const unknown = [];
    const walk = (list) => {
      for (const node of list) {
        if (node.kind === 'if') {
          walk(node.then);
          walk(node.otherwise);
        }
        for (const { name } of node.filters || []) {
          if (!Object.hasOwn(FILTERS, name)) {
            unknown.push({
              code: 'unknown-filter',
              message: `“${name}” is not a filter. It is ignored.`,
              tag: node.raw,
            });
          }
        }
      }
    };
    walk(nodes);
    return [...problems, ...unknown];
  }

  // ---------------------------------------------------------------- Unfinished text

  const HTML_NOISE =
    /<!--[\s\S]*?-->|<(?:style|script)\b[\s\S]*?<\/(?:style|script)\s*>|<\/?[A-Za-z][^<>]*>/gi;
  const MARKDOWN_LINK = /!?\[[^[\]\n]+\]\([^()\n]*\)/g;
  const BRACKET = /(?<![\p{L}\p{N}_[])\[([^[\]\n]{1,120})\](?![([\]])/gu;
  const FINISHED_BRACKETS = new Set(['sic', 'sic!', 'emphasis added', 'emphasis mine']);

  /**
   * The first part of a text nobody filled in: `[[detail]]`, `{{token}}` or
   * `[Company Name]`. Linear Jobs refuses the same text. Citations such as [1], [x],
   * items[i], [sic] and Markdown links are finished writing.
   */
  function unfinishedField(value) {
    const text = String(value ?? '');
    const field = /\[\[[^\]\n]*\]\]|\{\{[^}\n]*\}\}/.exec(text) || /\[\[|\]\]|\{\{|\}\}/.exec(text);
    if (field) return field[0];
    for (const match of text
      .replace(HTML_NOISE, ' ')
      .replace(MARKDOWN_LINK, ' ')
      .matchAll(BRACKET)) {
      const inner = match[1].trim();
      if (
        [...inner].length > 1 &&
        /\p{L}/u.test(inner) &&
        !FINISHED_BRACKETS.has(inner.toLowerCase())
      ) {
        return match[0];
      }
    }
    return '';
  }

  /** Characters as Linear Jobs and most sites count them: an emoji is one. */
  const charCount = (text) => [...String(text ?? '')].length;

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    charCount,
    dynamicValueLabel,
    fillTemplate,
    resolveDynamicValue,
    templateKey,
    templateLabel,
    templateProblems,
    templateReferences,
    templateSegments,
    unfinishedField,
  };
})();
