// Pure comparison for the nightly live-ATS canary: canary results against the
// committed baseline, the GitHub issue body, and a refreshed baseline.

export const CANARY_ISSUE_LABEL = 'live-ats-canary';
export const CANARY_ISSUE_TITLE = 'Live ATS canary: capture or autofill dropped';
export const DEFAULT_MIN_CONFIDENCE = 0.6;
export const BASELINE_HINT =
  'If a change is intended, refresh the baseline: `node extensions/job-companion/tests/canary/report.mjs <results.json> --update-baseline`.';

const slug = (value, max = 48) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const count = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);

export function publicPostingUrl(raw) {
  try {
    const url = new URL(String(raw));
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return `${url.origin}${url.pathname}`;
  } catch {
    return '';
  }
}

export function summarizeExtraction(job, error = null) {
  if (!isRecord(job)) {
    return {
      ok: false,
      title: false,
      company: false,
      method: '',
      confidence: 0,
      ats: '',
      error: slug(error?.message || error || 'no-job'),
    };
  }
  const title = Boolean(String(job.title || '').trim());
  const company = Boolean(String(job.company || '').trim());
  const confidence = Number(job.detection?.confidence);
  return {
    ok: title && company,
    title,
    company,
    method: slug(job.detection?.method, 32),
    confidence: Number.isFinite(confidence) ? Math.round(confidence * 100) / 100 : 0,
    ats: slug(job.ats, 32),
    error: '',
  };
}

export function summarizeFill(frameResults) {
  const summary = { scopes: 0, fillable: 0, remaining: 0 };
  for (const result of Array.isArray(frameResults) ? frameResults : []) {
    if (!isRecord(result)) continue;
    summary.scopes += 1;
    summary.fillable += Array.isArray(result.preview) ? result.preview.length : 0;
    summary.remaining += Array.isArray(result.remaining) ? result.remaining.length : 0;
  }
  return summary;
}

function extractionVerdict(extraction, expected) {
  const ex = isRecord(extraction) ? extraction : {};
  const minConfidence = Number.isFinite(Number(expected?.minConfidence))
    ? Number(expected.minConfidence)
    : DEFAULT_MIN_CONFIDENCE;
  const confidence = Number(ex.confidence) || 0;
  const requireCompany = expected?.requireCompany !== false;
  if (!(ex.ok || (!requireCompany && ex.title))) {
    const missing = [!ex.title && 'title', requireCompany && !ex.company && 'company'].filter(Boolean).join(' and ');
    return { ok: false, text: ex.error ? `failed (${slug(ex.error)})` : `no ${missing || 'job'}` };
  }
  if (confidence < minConfidence) {
    return { ok: false, text: `confidence ${confidence} below ${minConfidence}` };
  }
  const partial = ex.company ? '' : ', no company';
  return { ok: true, text: `${slug(ex.method, 32) || 'unknown'}, confidence ${confidence}${partial}` };
}

function fillVerdict(fill, expected) {
  const minFillable = Math.max(1, count(expected?.minFillable));
  if (!isRecord(fill) || count(fill.scopes) < 1) return { ok: false, text: 'no application form found' };
  const fillable = count(fill.fillable);
  if (fillable < minFillable) return { ok: false, text: `${fillable} fillable fields, expected at least ${minFillable}` };
  return { ok: true, text: `${fillable} fillable, ${count(fill.remaining)} left for the person` };
}

function observed(target) {
  const extraction = isRecord(target.extraction)
    ? extractionVerdict(target.extraction, { minConfidence: 0, requireCompany: false }).text
    : 'not run';
  const fill = target.fillUnavailable
    ? `unavailable (${slug(target.fillUnavailable)})`
    : isRecord(target.fill)
    ? count(target.fill.scopes)
      ? `${count(target.fill.fillable)} fillable, ${count(target.fill.remaining)} left for the person`
      : 'no application form found'
    : 'not checked';
  return { extraction, fill };
}

export function compareCanary(results, baseline) {
  const expected = isRecord(baseline?.targets) ? baseline.targets : {};
  const report = { rows: [], drops: [], unavailable: [], newTargets: [], checked: 0, alert: false };
  const seen = new Set();
  for (const target of Array.isArray(results?.targets) ? results.targets : []) {
    if (!isRecord(target)) continue;
    const id = slug(target.id, 32);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const row = {
      id,
      label: String(target.label || id).replace(/\s+/g, ' ').trim().slice(0, 60),
      ats: slug(target.ats, 32),
      url: publicPostingUrl(target.url),
      status: 'ok',
      extraction: '',
      fill: '',
    };
    report.rows.push(row);
    if (target.status === 'unavailable') {
      row.status = 'unavailable';
      row.reason = slug(target.reason) || 'unavailable';
      row.extraction = row.fill = 'not run';
      report.unavailable.push({ id, label: row.label, reason: row.reason });
      continue;
    }
    report.checked += 1;
    const want = expected[id];
    if (!isRecord(want)) {
      row.status = 'new';
      Object.assign(row, observed(target));
      report.newTargets.push({ id, label: row.label });
      continue;
    }
    const verdicts = [];
    if (want.extraction === null) row.extraction = 'not checked';
    else verdicts.push(['extraction', extractionVerdict(target.extraction, want.extraction)]);
    if (!isRecord(want.fill)) row.fill = 'not checked';
    else if (target.fillUnavailable) row.fill = `unavailable (${slug(target.fillUnavailable) || 'unavailable'})`;
    else verdicts.push(['fill', fillVerdict(target.fill, want.fill)]);
    for (const [kind, verdict] of verdicts) {
      row[kind] = `${verdict.ok ? 'ok' : 'DROP'}: ${verdict.text}`;
      if (!verdict.ok) {
        row.status = 'drop';
        report.drops.push({ id, label: row.label, kind, detail: verdict.text });
      }
    }
  }
  for (const id of Object.keys(expected)) {
    if (seen.has(id)) continue;
    const label = String(expected[id]?.label || id).slice(0, 60);
    report.rows.push({ id, label, ats: '', url: '', status: 'unavailable', reason: 'not-run', extraction: 'not run', fill: 'not run' });
    report.unavailable.push({ id, label, reason: 'not-run' });
  }
  report.alert = report.drops.length > 0;
  return report;
}

const cell = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').trim() || '-';

export function renderIssueBody(report, { runId = '', date = '' } = {}) {
  const drops = report?.drops?.length || 0;
  const when = [date && `on ${cell(date)}`, runId && `in workflow run ${cell(runId)}`].filter(Boolean).join(' ');
  const lines = [
    '### Live ATS canary',
    '',
    drops
      ? `${drops} drop${drops === 1 ? '' : 's'} in capture or the autofill probe${when ? ` ${when}` : ''}. The probe never submits an application.`
      : `No drops${when ? ` ${when}` : ''}. The probe never submits an application.`,
    '',
    '| Target | Status | Extraction | Autofill probe | Posting |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const row of report?.rows || []) {
    const status = row.status === 'unavailable' ? `unavailable (${row.reason})` : row.status;
    lines.push(`| ${cell(row.label)} | ${cell(status)} | ${cell(row.extraction)} | ${cell(row.fill)} | ${cell(row.url)} |`);
  }
  if (report?.unavailable?.length) {
    lines.push('', 'Unavailable targets are not counted as drops: the posting, its board or the site did not answer.');
  }
  if (report?.newTargets?.length) {
    lines.push('', `No baseline yet for: ${report.newTargets.map((item) => cell(item.label)).join(', ')}.`);
  }
  if (drops) lines.push('', BASELINE_HINT);
  return `${lines.join('\n')}\n`;
}

export function baselineFrom(results, previous = null, { date = '' } = {}) {
  const before = isRecord(previous?.targets) ? previous.targets : {};
  const targets = {};
  for (const target of Array.isArray(results?.targets) ? results.targets : []) {
    if (!isRecord(target)) continue;
    const id = slug(target.id, 32);
    if (!id) continue;
    if (target.status === 'unavailable') {
      if (isRecord(before[id])) targets[id] = before[id];
      continue;
    }
    const ex = isRecord(target.extraction) ? target.extraction : {};
    const extraction = ex.title
      ? {
          minConfidence: Math.max(0.3, Math.floor((Number(ex.confidence) || 0) * 10) / 10),
          ...(ex.company ? {} : { requireCompany: false }),
        }
      : null;
    const fill = target.fillUnavailable
      ? isRecord(before[id]?.fill) ? before[id].fill : null
      : isRecord(target.fill) && count(target.fill.scopes) && count(target.fill.fillable)
        ? { minFillable: Math.max(1, Math.floor(count(target.fill.fillable) * 0.75)) }
        : null;
    targets[id] = { label: String(target.label || id).slice(0, 60), extraction, fill };
  }
  for (const [id, value] of Object.entries(before)) if (!(id in targets)) targets[id] = value;
  return { version: 1, ...(date ? { updatedAt: date } : {}), targets };
}
