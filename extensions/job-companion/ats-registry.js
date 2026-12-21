// Canonical ATS hostname registry shared by fill.js and ai-apply-page.js.
// Exported as a self-contained pageDep registrar for chrome.scripting.executeScript.
export function registerAtsRegistry() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.isKnownAtsHost) return ns;
  ns.isKnownAtsHost = function isKnownAtsHost(hostname) {
    return /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|ziprecruiter\.com|glassdoor\.[a-z.]+|indeed\.com|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu)|eightfold\.ai)$/i.test(
      String(hostname || ''),
    );
  };
  return ns;
}
registerAtsRegistry.isPageDep = true;
registerAtsRegistry.provides = '__ljPage.isKnownAtsHost';

export function isKnownAtsHost(hostname) {
  return registerAtsRegistry().isKnownAtsHost(hostname);
}
