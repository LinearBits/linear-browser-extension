// Canonical ATS hostname registry shared by fill.js and ai-apply-page.js.
// Injected functions cannot import, so scripts/field-engine.mjs inlines this
// module between `// <inline ...>` markers. Edit here, then run `npm run build`.

export function isKnownAtsHost(hostname) {
  return /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|ziprecruiter\.com|glassdoor\.[a-z.]+|indeed\.com|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu)|eightfold\.ai)$/i.test(
    String(hostname || ''),
  );
}
