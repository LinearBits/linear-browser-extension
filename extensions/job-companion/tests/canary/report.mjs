// Compares canary results with the committed baseline. Writes the issue body
// (--body), appends it to the step summary (--summary or GITHUB_STEP_SUMMARY),
// and sets the `alert` output. Exits 2 when no target could be checked at all.
// With --update-baseline it rewrites the baseline from these results instead.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { baselineFrom, compareCanary, renderIssueBody } from './compare.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    baseline: { type: 'string' },
    body: { type: 'string' },
    summary: { type: 'string' },
    'run-id': { type: 'string' },
    'update-baseline': { type: 'boolean' },
  },
});
if (positionals.length !== 1) {
  console.error('Usage: report.mjs <results.json> [--baseline file] [--body file] [--summary file] [--run-id id] [--update-baseline]');
  process.exit(64);
}
const results = JSON.parse(await readFile(path.resolve(positionals[0]), 'utf8'));
const baselinePath = path.resolve(values.baseline || path.join(here, 'baseline.json'));
const baseline = JSON.parse(await readFile(baselinePath, 'utf8').catch(() => '{"version":1,"targets":{}}'));
const date = String(results.generatedAt || '').slice(0, 10);

if (values['update-baseline']) {
  await writeFile(baselinePath, `${JSON.stringify(baselineFrom(results, baseline, { date }), null, 2)}\n`);
  console.log(`Updated ${baselinePath}.`);
  process.exit(0);
}

const report = compareCanary(results, baseline);
const body = renderIssueBody(report, { runId: values['run-id'] || '', date });
if (values.body) await writeFile(path.resolve(values.body), body);
const summaryFile = values.summary || process.env.GITHUB_STEP_SUMMARY;
if (summaryFile) await appendFile(summaryFile, body);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `alert=${report.alert}\n`);
console.log(
  `Canary: ${report.checked} checked, ${report.drops.length} drops, ${report.unavailable.length} unavailable, ${report.newTargets.length} without a baseline.`,
);
if (!report.checked) {
  console.error('No canary target could be checked; the run itself needs attention.');
  process.exit(2);
}
