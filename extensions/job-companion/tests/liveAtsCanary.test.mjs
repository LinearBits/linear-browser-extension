import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CANARY_ISSUE_LABEL,
  CANARY_ISSUE_TITLE,
  baselineFrom,
  compareCanary,
  publicPostingUrl,
  renderIssueBody,
  summarizeExtraction,
  summarizeFill,
} from './canary/compare.mjs';
import { CANARY_TARGETS, resolveTarget } from './canary/targets.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/canary');
const load = async (name) => JSON.parse(await readFile(path.join(fixtures, name), 'utf8'));
const results = () => load('results-ok.json');
const baseline = () => load('baseline.json');
const target = (data, id) => data.targets.find((item) => item.id === id);

test('live ATS canary: every target at or above its baseline raises no alert', async () => {
  const report = compareCanary(await results(), await baseline());
  assert.equal(report.alert, false);
  assert.deepEqual(report.drops, []);
  assert.equal(report.checked, 4);
  const rows = Object.fromEntries(report.rows.map((row) => [row.id, row]));
  assert.match(rows.greenhouse.extraction, /^ok: .*no company/, 'a title-only baseline accepts a missing company');
  assert.equal(rows.greenhouse.fill, 'not checked');
  assert.match(rows.lever.fill, /^ok: 5 fillable/);
  assert.equal(rows.smartrecruiters.fill, 'unavailable (http-403)', 'a blocked apply page is not a fill drop');
});

test('live ATS canary: an extraction drop alerts with the reason', async () => {
  const data = await results();
  Object.assign(target(data, 'workday').extraction, { ok: false, company: false });
  target(data, 'lever').extraction.confidence = 0.72;
  target(data, 'greenhouse').extraction = summarizeExtraction(null, new Error('This page could not be read as a job post.'));
  const report = compareCanary(data, await baseline());
  assert.equal(report.alert, true);
  assert.deepEqual(
    report.drops.map(({ id, kind, detail }) => [id, kind, detail]),
    [
      ['greenhouse', 'extraction', 'failed (this-page-could-not-be-read-as-a-job-post)'],
      ['lever', 'extraction', 'confidence 0.72 below 0.9'],
      ['workday', 'extraction', 'no company'],
    ],
  );
});

test('live ATS canary: a fill drop alerts when the form or its fields disappear', async () => {
  const data = await results();
  target(data, 'lever').fill = { scopes: 1, fillable: 2, remaining: 20 };
  let report = compareCanary(data, await baseline());
  assert.deepEqual(report.drops, [
    { id: 'lever', label: 'Lever', kind: 'fill', detail: '2 fillable fields, expected at least 3' },
  ]);
  target(data, 'lever').fill = summarizeFill([]);
  report = compareCanary(data, await baseline());
  assert.equal(report.drops[0].detail, 'no application form found');
  assert.equal(report.alert, true);
});

test('live ATS canary: unavailable targets are listed but never count as drops', async () => {
  const data = await results();
  data.targets = data.targets.filter((item) => item.id !== 'smartrecruiters');
  Object.assign(target(data, 'lever'), { status: 'unavailable', reason: 'http-404', extraction: undefined, fill: undefined });
  const report = compareCanary(data, await baseline());
  assert.equal(report.alert, false);
  assert.deepEqual(
    report.unavailable.map(({ id, reason }) => [id, reason]),
    [
      ['lever', 'http-404'],
      ['smartrecruiters', 'not-run'],
    ],
  );
  assert.equal(report.checked, 2);
  const none = compareCanary({ targets: [{ id: 'lever', status: 'unavailable', reason: 'blocked' }] }, await baseline());
  assert.equal(none.checked, 0, 'report.mjs exits non-zero when nothing could be checked');
  assert.equal(none.alert, false);
});

test('live ATS canary: a target missing from the baseline is reported, not alerted', async () => {
  const data = await results();
  data.targets.push({
    id: 'ashby',
    label: 'Ashby',
    ats: 'ashby',
    status: 'ok',
    url: 'https://jobs.ashbyhq.com/acme/d3bc1ced',
    extraction: { ok: false, title: false, company: false, method: '', confidence: 0, ats: 'ashby', error: '' },
    fill: { scopes: 0, fillable: 0, remaining: 0 },
  });
  const report = compareCanary(data, await baseline());
  assert.equal(report.alert, false);
  assert.deepEqual(report.newTargets, [{ id: 'ashby', label: 'Ashby' }]);
  const row = report.rows.find((item) => item.id === 'ashby');
  assert.equal(row.status, 'new');
  assert.equal(row.fill, 'no application form found');
  assert.match(renderIssueBody(report), /No baseline yet for: Ashby\./);
});

test('live ATS canary: the issue body is a markdown table with only public posting URLs', async () => {
  const data = await results();
  target(data, 'lever').fill.fillable = 1;
  target(data, 'workday').label = 'Workday | tenant\nsplit';
  const report = compareCanary(data, await baseline());
  const body = renderIssueBody(report, { runId: '123456', date: '2026-12-15' });
  assert.match(body, /^### Live ATS canary\n\n1 drop in capture or the autofill probe on 2026-12-15 in workflow run 123456\./);
  assert.match(body, /\| Target \| Status \| Extraction \| Autofill probe \| Posting \|/);
  assert.match(body, /\| Lever \| drop \| ok: json-ld, confidence 0\.98 \| DROP: 1 fillable fields, expected at least 3 \| https:\/\/jobs\.lever\.co\/acme\/6ed76ce8-4156-4b60-b120-403538bd66cd \|/);
  assert.match(body, /Workday \\\| tenant split/, 'cell text cannot break the table');
  assert.match(body, /--update-baseline/);
  assert.doesNotMatch(body, /secret-value|token=|lever-source/);
  const urls = body.match(/https?:\/\/[^\s|)]+/g) || [];
  const allowed = new Set(data.targets.map((item) => publicPostingUrl(item.url)));
  for (const url of urls) assert.ok(allowed.has(url), `unexpected URL in the issue body: ${url}`);
  assert.equal(CANARY_ISSUE_LABEL, 'live-ats-canary');
  assert.match(renderIssueBody(compareCanary(await results(), await baseline())), /^### Live ATS canary\n\nNo drops\./);
});

test('live ATS canary: summaries keep only counts and booleans from the page', () => {
  const extraction = summarizeExtraction({
    title: 'Staff Engineer',
    company: 'Acme',
    ats: 'greenhouse',
    description: 'private text',
    detection: { method: 'json-ld', confidence: 0.981 },
  });
  assert.deepEqual(extraction, {
    ok: true,
    title: true,
    company: true,
    method: 'json-ld',
    confidence: 0.98,
    ats: 'greenhouse',
    error: '',
  });
  assert.deepEqual(
    summarizeFill([
      { preview: [{ key: 'a', nextValue: 'Canary Probe' }, { key: 'b' }], remaining: [{ key: 'c', label: 'Why us?' }] },
      null,
      { preview: [], remaining: [] },
    ]),
    { scopes: 2, fillable: 2, remaining: 1 },
  );
  assert.equal(publicPostingUrl('http://example.com/a'), '');
  assert.equal(publicPostingUrl('https://user:pw@example.com/a'), '');
});

test('live ATS canary: a refreshed baseline sets floors below the observed values and keeps unavailable targets', async () => {
  const data = await results();
  Object.assign(target(data, 'workday'), { status: 'unavailable', reason: 'blocked' });
  const next = baselineFrom(data, await baseline(), { date: '2026-12-15' });
  assert.equal(next.updatedAt, '2026-12-15');
  assert.deepEqual(next.targets.greenhouse, {
    label: 'Greenhouse',
    extraction: { minConfidence: 0.6, requireCompany: false },
    fill: null,
  });
  assert.deepEqual(next.targets.lever, { label: 'Lever', extraction: { minConfidence: 0.9 }, fill: { minFillable: 3 } });
  assert.deepEqual(next.targets.workday, (await baseline()).targets.workday);
  assert.deepEqual(next.targets.smartrecruiters.fill, { minFillable: 2 }, 'a blocked apply page keeps the old floor');
  assert.equal(compareCanary(await results(), next).alert, false);
});

test('live ATS canary: targets cover the required ATSs and resolve from recorded board answers', async () => {
  assert.deepEqual(
    CANARY_TARGETS.map((item) => item.ats).sort(),
    ['ashby', 'greenhouse', 'icims', 'lever', 'linkedin', 'smartrecruiters', 'workday'],
  );
  const greenhouseJobs = await readFile(path.join(fixtures, 'greenhouse-jobs.json'), 'utf8');
  const icimsSearch = await readFile(path.join(fixtures, 'icims-search.html'), 'utf8');
  const requested = [];
  const fetcher = async (url) => {
    requested.push(url);
    if (url.startsWith('https://boards-api.greenhouse.io/v1/boards/gitlab/')) return { status: 404, text: '' };
    if (url.startsWith('https://boards-api.greenhouse.io/')) return { status: 200, text: greenhouseJobs };
    if (url.startsWith('https://careers-lmi.icims.com/')) return { status: 200, text: icimsSearch.replaceAll('careers-acme', 'careers-lmi') };
    throw new Error('offline');
  };
  const byId = Object.fromEntries(CANARY_TARGETS.map((item) => [item.id, item]));
  assert.deepEqual(await resolveTarget(byId.greenhouse, fetcher), {
    postingUrl: 'https://job-boards.greenhouse.io/cloudflare/jobs/4012345',
    applyUrl: 'https://job-boards.greenhouse.io/cloudflare/jobs/4012345',
  });
  assert.deepEqual(await resolveTarget(byId.icims, fetcher), {
    postingUrl: 'https://careers-lmi.icims.com/jobs/15714/platform-engineer/job',
    applyUrl: null,
  });
  assert.deepEqual(await resolveTarget(byId.lever, fetcher), { unavailable: 'no-current-posting' });
  assert.deepEqual(
    await resolveTarget({ ...byId.lever, fallbackUrls: ['https://jobs.lever.co/acme/1'] }, fetcher),
    { postingUrl: 'https://jobs.lever.co/acme/1', applyUrl: null },
  );
  assert.ok(requested.every((url) => url.startsWith('https://')));
});

test('live ATS canary: the workflow files issues under the same label and title, with issue access only where needed', async () => {
  const workflow = await readFile(path.resolve(fixtures, '../../../../..', '.github/workflows/live-ats-canary.yml'), 'utf8');
  assert.match(workflow, new RegExp(`CANARY_LABEL: ${CANARY_ISSUE_LABEL}\\n`));
  assert.ok(workflow.includes(`CANARY_TITLE: '${CANARY_ISSUE_TITLE}'`));
  assert.equal(workflow.match(/issues: write/g)?.length, 1);
  assert.doesNotMatch(workflow, /contents: write|pull-requests: write/);
  assert.match(workflow, /schedule:\n\s+- cron:/);
  assert.match(workflow, /workflow_dispatch:/);
});
