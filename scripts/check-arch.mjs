#!/usr/bin/env node
/**
 * Architecture and hygiene gate for linear-browser-extension:
 *  1. Workspace isolation: extensions/* packages never import across sibling
 *     extensions; services/ai-apply-worker only reaches extensions/job-companion/.
 *  2. Zero circular static ES imports inside extensions/*, services/, and scripts/.
 *  3. Zero broken local Markdown links in README.md, AGENTS.md, CONTRIBUTING.md, docs/.
 *  4. Shrink-only production file-size ratchet (MAX_PRODUCTION_FILE_LINES = 600).
 *
 * Pass `--print-ratchet` to emit a tightened FILE_SIZE_RATCHET table.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILE_SIZE_RATCHET, MAX_PRODUCTION_FILE_LINES } from './fileSizeRatchet.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPTS_DIR, '..');
const PRINT_RATCHET = process.argv.includes('--print-ratchet');

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'artifacts',
  '.git',
  '.sources',
  'coverage',
  'vendor',
  '__pycache__',
]);
const CODE_EXT = /\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/;
const IMPORT_RE =
  /(?:^|[^\w$])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm;
const MD_LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, out);
    else out.push(abs);
  }
  return out;
}

function isTestFile(rel) {
  return /(^|\/)(__tests__|tests|test)\/|(\.|_)(test|spec)\.[a-z]+$/i.test(rel);
}

function resolveImport(fromAbs, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromAbs), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.cjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.js'),
    path.join(base, 'index.mjs'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function extractImports(source) {
  const specs = [];
  IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_RE.exec(source))) {
    const spec = m[1] || m[2];
    if (spec) specs.push(spec);
  }
  return specs;
}

const files = ['extensions', 'services', 'scripts']
  .flatMap((dir) => walk(path.join(ROOT_DIR, dir)))
  .filter((abs) => CODE_EXT.test(abs) && !abs.endsWith('.d.ts') && !abs.endsWith('.d.mts'))
  .map((abs) => ({ abs, rel: path.relative(ROOT_DIR, abs).replace(/\\/g, '/') }))
  .filter(({ rel }) => !isTestFile(rel))
  .sort((a, b) => a.rel.localeCompare(b.rel));

const violations = [];
const graph = new Map();
const oversized = new Map();

for (const { abs, rel } of files) {
  const src = fs.readFileSync(abs, 'utf8');
  const lines = src.split('\n').length;
  if (lines > MAX_PRODUCTION_FILE_LINES) oversized.set(rel, lines);

  const deps = [];
  const extMatch = rel.match(/^extensions\/([^/]+)\//);
  const inWorker = rel.startsWith('services/ai-apply-worker/');

  for (const spec of extractImports(src)) {
    const resolved = resolveImport(abs, spec);
    if (!resolved) continue;
    const targetRel = path.relative(ROOT_DIR, resolved).replace(/\\/g, '/');
    if (targetRel.startsWith('..')) continue;
    deps.push(targetRel);

    if (extMatch) {
      const targetExt = targetRel.match(/^extensions\/([^/]+)\//);
      if (targetExt && targetExt[1] !== extMatch[1]) {
        violations.push(`boundary: ${rel} imports across extension boundary (${targetRel})`);
      }
      if (targetRel.startsWith('services/')) {
        violations.push(`boundary: ${rel} imports service file (${targetRel})`);
      }
    } else if (inWorker) {
      const targetExt = targetRel.match(/^extensions\/([^/]+)\//);
      if (targetExt && targetExt[1] !== 'job-companion') {
        violations.push(
          `boundary: ${rel} imports disallowed extension "${targetExt[1]}" (${targetRel})`,
        );
      }
    }
  }
  graph.set(rel, deps);
}

if (PRINT_RATCHET) {
  console.log('export const FILE_SIZE_RATCHET = {');
  for (const [rel, lines] of [...oversized.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  '${rel}': ${lines},`);
  }
  console.log('};');
  process.exit(0);
}

// 1. Cycle detection (DFS)
const state = new Map();
const stack = [];
function dfs(node) {
  state.set(node, 1);
  stack.push(node);
  for (const next of graph.get(node) ?? []) {
    if (!graph.has(next)) continue;
    const st = state.get(next) ?? 0;
    if (st === 1) {
      const cycleStart = stack.indexOf(next);
      violations.push(`cycle: ${[...stack.slice(cycleStart), next].join(' -> ')}`);
    } else if (st === 0) {
      dfs(next);
    }
  }
  stack.pop();
  state.set(node, 2);
}
for (const node of graph.keys()) {
  if ((state.get(node) ?? 0) === 0) dfs(node);
}

// 2. File-size ratchet check
for (const [rel, lines] of oversized.entries()) {
  const ceiling = FILE_SIZE_RATCHET[rel];
  if (ceiling === undefined) {
    violations.push(`file-size: ${rel} is ${lines} LOC (> ${MAX_PRODUCTION_FILE_LINES})`);
  } else if (lines > ceiling) {
    violations.push(`file-size: ${rel} grew to ${lines} LOC (ceiling ${ceiling})`);
  }
}
for (const rel of Object.keys(FILE_SIZE_RATCHET)) {
  if (!oversized.has(rel)) {
    violations.push(
      `ratchet-stale: remove ${rel} from scripts/fileSizeRatchet.mjs (now <= ${MAX_PRODUCTION_FILE_LINES} LOC or removed)`,
    );
  }
}

// 3. Markdown link check
const mdFiles = [
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  ...walk(path.join(ROOT_DIR, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.relative(ROOT_DIR, f).replace(/\\/g, '/')),
].filter((rel) => fs.existsSync(path.join(ROOT_DIR, rel)));

for (const rel of mdFiles) {
  const abs = path.join(ROOT_DIR, rel);
  const text = fs.readFileSync(abs, 'utf8').replace(/```[\s\S]*?```/g, '');
  MD_LINK_RE.lastIndex = 0;
  let m;
  while ((m = MD_LINK_RE.exec(text))) {
    const raw = m[1].trim().split(/\s+/)[0];
    if (!raw || /^(https?:|mailto:|#)/.test(raw)) continue;
    const clean = raw.split('#')[0].split('?')[0];
    if (!clean) continue;
    const target = path.resolve(path.dirname(abs), clean);
    if (!fs.existsSync(target)) {
      violations.push(`doc-link: ${rel} references missing path "${raw}"`);
    }
  }
}

if (violations.length > 0) {
  console.error(`linear-browser-extension arch check failed (${violations.length}):`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log(
  `linear-browser-extension arch check passed (${files.length} production files, 0 boundary violations, 0 cycles, ${oversized.size} grandfathered >${MAX_PRODUCTION_FILE_LINES} LOC files, ${mdFiles.length} docs checked).`,
);
