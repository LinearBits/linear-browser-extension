import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

const REGEX_PREFIX_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '=',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
]);

const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch);
const isIdentPart = (ch) => /[A-Za-z0-9_$]/.test(ch);

function readQuoted(source, start) {
  const quote = source[start];
  let value = '';
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      value += source[i + 1];
      i += 2;
      continue;
    }
    if (ch === quote) return { token: { type: 'string', value }, next: i + 1 };
    value += ch;
    i += 1;
  }
  return { token: { type: 'string', value }, next: i };
}

function readRegexEnd(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      i += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i += 1;
      while (i < source.length && /[a-z]/i.test(source[i])) i += 1;
      return i;
    } else if (ch === '\n' && !inClass) {
      return i;
    }
    i += 1;
  }
  return i;
}

function canStartRegex(prev) {
  if (!prev) return true;
  if (prev.type === 'ident') return REGEX_PREFIX_KEYWORDS.has(prev.value);
  if (prev.type === 'punct') return REGEX_PREFIX_PUNCT.has(prev.value);
  return false;
}

function tokenizeModuleSource(source) {
  const tokens = [];
  const templateBraceDepth = [];
  let inTemplateText = false;
  let i = 0;

  while (i < source.length) {
    if (inTemplateText) {
      const ch = source[i];
      if (ch === '\\' && i + 1 < source.length) {
        i += 2;
        continue;
      }
      if (ch === '$' && source[i + 1] === '{') {
        templateBraceDepth.push(1);
        inTemplateText = false;
        tokens.push({ type: 'template_expr', value: '${' });
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplateText = false;
        tokens.push({ type: 'template_end', value: '`' });
      }
      i += 1;
      continue;
    }

    const ch = source[i];
    const next = source[i + 1];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const res = readQuoted(source, i);
      tokens.push(res.token);
      i = res.next;
      continue;
    }
    if (ch === '`') {
      inTemplateText = true;
      tokens.push({ type: 'template_start', value: '`' });
      i += 1;
      continue;
    }
    if (ch === '/' && canStartRegex(tokens[tokens.length - 1])) {
      i = readRegexEnd(source, i);
      tokens.push({ type: 'regex', value: '/' });
      continue;
    }
    if (ch === '{' && templateBraceDepth.length > 0) {
      templateBraceDepth[templateBraceDepth.length - 1] += 1;
      tokens.push({ type: 'punct', value: '{' });
      i += 1;
      continue;
    }
    if (ch === '}' && templateBraceDepth.length > 0) {
      templateBraceDepth[templateBraceDepth.length - 1] -= 1;
      if (templateBraceDepth[templateBraceDepth.length - 1] === 0) {
        templateBraceDepth.pop();
        inTemplateText = true;
        tokens.push({ type: 'template_expr_end', value: '}' });
        i += 1;
        continue;
      }
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < source.length && isIdentPart(source[j])) j += 1;
      tokens.push({ type: 'ident', value: source.slice(i, j) });
      i = j;
      continue;
    }
    tokens.push({ type: 'punct', value: ch });
    i += 1;
  }
  return tokens;
}

export function extractLocalModuleSpecifiers(source) {
  const tokens = tokenizeModuleSource(source);
  const specs = [];
  const isLocal = (tok) => tok?.type === 'string' && tok.value.startsWith('.') && tok.value.endsWith('.js');
  const isMemberAccess = (idx) => idx > 0 && tokens[idx - 1].type === 'punct' && tokens[idx - 1].value === '.';

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.type !== 'ident' || isMemberAccess(i)) continue;
    if (tok.value !== 'import' && tok.value !== 'export') continue;

    if (tok.value === 'import' && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '.') {
      continue;
    }
    if (tok.value === 'import' && tokens[i + 1]?.type === 'punct' && tokens[i + 1].value === '(') {
      const arg = tokens[i + 2];
      const nextAfterArg = tokens[i + 3];
      if (isLocal(arg) && nextAfterArg?.type === 'punct' && (nextAfterArg.value === ')' || nextAfterArg.value === ',')) {
        specs.push(arg.value);
        i += 3;
      }
      continue;
    }
    if (tok.value === 'import' && isLocal(tokens[i + 1])) {
      specs.push(tokens[i + 1].value);
      i += 1;
      continue;
    }
    let j = i + 1;
    let braceDepth = 0;
    while (j < tokens.length) {
      const cur = tokens[j];
      if (cur.type === 'punct' && cur.value === '{') braceDepth += 1;
      else if (cur.type === 'punct' && cur.value === '}' && braceDepth > 0) braceDepth -= 1;
      else if (braceDepth === 0 && cur.type === 'punct' && cur.value === ';') break;
      else if (braceDepth === 0 && cur.type === 'ident' && cur.value === 'from' && isLocal(tokens[j + 1])) {
        specs.push(tokens[j + 1].value);
        i = j + 1;
        break;
      } else if (
        braceDepth === 0 &&
        tok.value === 'export' &&
        (cur.type === 'punct' && (cur.value === '=' || cur.value === '(') ||
          (cur.type === 'ident' && ['function', 'class', 'const', 'let', 'var', 'default', 'async'].includes(cur.value)))
      ) {
        break;
      }
      j += 1;
    }
  }
  return specs;
}

function normalizeRunnerRel(fromFile, spec) {
  const fromDir = dirname(fromFile).replace(/\\/g, '/');
  const joined = (fromDir === '.' ? spec : `${fromDir}/${spec}`).replace(/\\/g, '/');
  const parts = [];
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length ? parts.join('/') : null;
}

export async function collectRunnerFiles(sourceDir, entryFiles) {
  const normalizedEntries = entryFiles
    .map((entry) => normalizeRunnerRel('.', entry))
    .filter(Boolean);
  const queue = [...normalizedEntries];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const file = queue.shift();
    const content = await readFile(join(sourceDir, file), 'utf8');
    for (const spec of extractLocalModuleSpecifiers(content)) {
      const dep = normalizeRunnerRel(file, spec);
      if (dep && !seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  }
  return [...seen];
}
