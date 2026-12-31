/*
 * MIT License
 *
 * Copyright (c) 2026 Ahmed Abdelmaaboud and LinearBits Contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * Strips `//` and block comments while preserving line breaks and string/template
 * literals so URLs or regexes inside quotes are not truncated.
 */
export function stripCommentsPreserveLines(source) {
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'lineComment';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'blockComment';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '`') state = 'template';
      out += ch;
      i += 1;
    } else if (state === 'lineComment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
    } else if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
    } else {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
      } else {
        if (
          (state === 'single' && ch === "'") ||
          (state === 'double' && ch === '"') ||
          (state === 'template' && ch === '`')
        ) {
          state = 'code';
        }
        i += 1;
      }
    }
  }
  return out;
}

/**
 * Strips comments and masks string/template literals that are not module
 * specifiers (preserving newlines) so specifier matching runs in O(N) without
 * matching code snippets inside template/string literals.
 */
function maskCommentsAndNonSpecifierLiterals(source) {
  let out = '';
  let i = 0;
  let state = 'code';
  let preserveString = false;
  let acceptsSpecifier = false;
  let acceptsCall = false;
  const identifier = /[a-zA-Z_$][\w$]*/y;
  const templateBraceDepth = [];

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'lineComment';
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'blockComment';
        out += '  ';
        i += 2;
        continue;
      }
      identifier.lastIndex = i;
      const word = identifier.exec(source);
      if (word) {
        const token = word[0];
        acceptsSpecifier = token === 'from' || token === 'import';
        acceptsCall = token === 'import' || token === 'require';
        out += token;
        i = identifier.lastIndex;
        continue;
      }
      if (!/\s/.test(ch)) {
        preserveString = (ch === "'" || ch === '"') && acceptsSpecifier;
        acceptsSpecifier = ch === '(' && acceptsCall;
        acceptsCall = false;
      }
      if (ch === '{' && templateBraceDepth.length > 0) {
        templateBraceDepth[templateBraceDepth.length - 1] += 1;
        out += ch;
        i += 1;
        continue;
      }
      if (ch === '}' && templateBraceDepth.length > 0) {
        const top = templateBraceDepth[templateBraceDepth.length - 1];
        if (top === 1) {
          templateBraceDepth.pop();
          state = 'template';
          out += ' ';
        } else {
          templateBraceDepth[templateBraceDepth.length - 1] = top - 1;
          out += ch;
        }
        i += 1;
        continue;
      }
      if (ch === "'" || ch === '"') {
        state = ch === "'" ? 'single' : 'double';
        out += preserveString ? ch : ' ';
        i += 1;
        continue;
      }
      if (ch === '`') {
        state = 'template';
        out += ' ';
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
    } else if (state === 'lineComment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i += 1;
    } else if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        out += '  ';
        i += 2;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
    } else if (state === 'template') {
      if (ch === '\\' && next) {
        out += next === '\n' ? ' \n' : '  ';
        i += 2;
      } else if (ch === '$' && next === '{') {
        templateBraceDepth.push(1);
        state = 'code';
        out += '  ';
        i += 2;
      } else if (ch === '`') {
        state = 'code';
        out += ' ';
        i += 1;
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
    } else {
      if (ch === '\\' && next) {
        out += preserveString ? ch + next : next === '\n' ? ' \n' : '  ';
        i += 2;
      } else if ((state === 'single' && ch === "'") || (state === 'double' && ch === '"')) {
        out += preserveString ? ch : ' ';
        state = 'code';
        preserveString = false;
        i += 1;
      } else {
        out += preserveString ? ch : ch === '\n' ? '\n' : ' ';
        i += 1;
      }
    }
  }
  return out;
}

/**
 * Extracts unique ES module import/export/dynamic-import specifiers from source text.
 */
export function extractSpecifiers(source, { ignoreTypeOnly = false, includeRequire = false } = {}) {
  const clean = maskCommentsAndNonSpecifierLiterals(source);
  const specs = new Set();
  const staticRe =
    /(?:^|[\n;}])\s*(?:import\b\s*(?:(type)\s+(?!from\b))?(?:(?:\*\s+as\s+[\w$]+|\{[^}]*\}|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s*\bfrom\b\s*)?|export\b\s*(?:(type)\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*\bfrom\b\s*)['"]([^'"]+)['"]/g;
  const dynamicRe = /(?<![.\w$])import\s*\(\s*['"]([^'"]+)['"](?=\s*[,)])/g;
  for (const match of clean.matchAll(staticRe)) {
    if (ignoreTypeOnly && (match[1] || match[2])) continue;
    specs.add(match[3]);
  }
  for (const match of clean.matchAll(dynamicRe)) {
    specs.add(match[1]);
  }
  if (includeRequire) {
    const requireRe = /(?<![.\w$])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (const match of clean.matchAll(requireRe)) {
      specs.add(match[1]);
    }
  }
  return [...specs];
}
