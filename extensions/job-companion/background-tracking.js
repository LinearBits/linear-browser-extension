import { isRecord, originPattern, originPatterns, shortHash } from './background-helpers.js';
import { createFillReports } from './background-fill-report.js';

export function teardownInjectedWatcher() {
  try {
    globalThis.__linearJobOverlayController?.teardown?.();
  } catch {
    // Ignore overlay teardown errors.
  }
  return Boolean(globalThis.__linearJobWatcherController?.teardown?.());
}

export function createTrackingAndAutofill(deps) {
  const {
    extensionApi,
    CUSTOM_RULES_KEY,
    TRACKING_SCRIPT_PREFIX,
    fetchBootstrap,
    getActiveTab,
    extractFromTab,
    probeApplicationFrames,
    fillFormFromVault,
    undoLastAutofill,
    downloadResumeFile,
    suggestFieldAnswer,
    saveLibraryAnswer,
    onFilled = () => {},
  } = deps;
  const reportFilled = (tab, results) => Promise.resolve().then(() => onFilled(tab.url, results)).catch(() => {});
  const { readFillReport, mergeFillReport, runFormAssist } = createFillReports({
    extensionApi,
    getActiveTab,
    fillFormFromVault,
    previewAutofill: () => previewAutofill(),
    downloadResumeFile,
    suggestFieldAnswer,
    saveLibraryAnswer,
  });

  async function buildAutofillVault(extra = {}) {
    const bootstrap = await fetchBootstrap();
    const profile = bootstrap.profile || {};
    if (!profile.fullName && !profile.firstName && !profile.email) {
      throw new Error('Your applicant vault is empty. Complete it in Linear Job first.');
    }
    const storedRules = await extensionApi.storage.local.get(CUSTOM_RULES_KEY);
    const customFieldRules = Array.isArray(storedRules?.[CUSTOM_RULES_KEY])
      ? storedRules[CUSTOM_RULES_KEY]
      : [];
    return { ...profile, answers: bootstrap.answers || [], customFieldRules, ...extra };
  }

  async function tabFor(tabId) {
    if (!tabId) return getActiveTab();
    const tab = await Promise.resolve(extensionApi.tabs?.get?.(tabId)).catch(() => null);
    return isRecord(tab) && tab.id === tabId ? tab : { id: tabId };
  }

  async function runAutofill(options = {}) {
    const tab = await tabFor(options.tabId);
    const frameIds = await probeApplicationFrames(tab.id);
    if (!frameIds.length) throw new Error('No application form was found on this page.');
    const vault = await buildAutofillVault({ returnPreview: true });
    const results = await extensionApi.scripting.executeScript({
      target: { tabId: tab.id, frameIds },
      func: fillFormFromVault,
      args: [vault],
    });
    const count = (Array.isArray(results) ? results : []).reduce((total, entry) => {
      const res = entry?.result;
      return total + Math.max(0, Number(isRecord(res) ? res.count : res) || 0);
    }, 0);
    const report = await mergeFillReport(tab, results);
    void reportFilled(tab, results);
    return { count, report };
  }

  async function previewAutofill() {
    const tab = await getActiveTab();
    const frameIds = await probeApplicationFrames(tab.id);
    if (!frameIds.length) throw new Error('No application form was found on this page.');
    const vault = await buildAutofillVault({ dryRun: true, returnPreview: true });
    const results = await extensionApi.scripting.executeScript({
      target: { tabId: tab.id, frameIds },
      func: fillFormFromVault,
      args: [vault],
    });
    const preview = [];
    let provider = null;
    let support = null;
    for (const entry of Array.isArray(results) ? results : []) {
      const res = entry?.result;
      if (!isRecord(res) || !entry.documentId || !res.pageUrl) continue;
      if (!provider && res.provider) provider = res.provider;
      if (!support && res.support) support = res.support;
      if (!Array.isArray(res.preview)) continue;
      for (const field of res.preview) {
        preview.push({ ...field, documentId: entry.documentId, pageUrl: res.pageUrl });
      }
    }
    const report = await mergeFillReport(tab, results);
    return { count: preview.length, provider, support, preview, report, tabId: tab.id, tabUrl: tab.url };
  }

  async function runSelectedAutofill({ tabId, tabUrl, fields }) {
    const tab = await getActiveTab();
    const changed = 'The application page changed. Open a new autofill preview.';
    if (tab.id !== tabId || tab.url !== tabUrl || !Array.isArray(fields) || !fields.length) {
      throw new Error(changed);
    }
    const documents = new Map();
    for (const { documentId, pageUrl, key } of fields) {
      if (!documentId || !pageUrl || !key) throw new Error(changed);
      if (!documents.has(documentId)) documents.set(documentId, { pageUrl, keys: [] });
      const document = documents.get(documentId);
      if (document.pageUrl !== pageUrl) throw new Error(changed);
      document.keys.push(key);
    }
    const vault = await buildAutofillVault();
    const active = await getActiveTab();
    if (active.id !== tabId || active.url !== tabUrl) throw new Error(changed);
    const results = await Promise.allSettled(
      [...documents].map(async ([documentId, { pageUrl, keys }]) => {
        const [entry] = await extensionApi.scripting.executeScript({
          target: { tabId, documentIds: [documentId] },
          func: fillFormFromVault,
          args: [{ ...vault, expectedPageUrl: pageUrl, selectedFieldKeys: keys, returnPreview: true }],
        });
        const res = entry?.result;
        if (!isRecord(res) || typeof res.count !== 'number') throw new Error(changed);
        return { ...entry, documentId: entry.documentId || documentId };
      }),
    );
    let count = 0;
    let skipped = false;
    const filled = [];
    for (const result of results) {
      if (result.status === 'fulfilled') {
        count += result.value.result.count;
        filled.push(result.value);
      } else skipped = true;
    }
    if (!count && skipped) throw new Error(changed);
    const report = await mergeFillReport(tab, filled);
    void reportFilled(tab, filled);
    return { count, skipped, report };
  }

  async function runUndoAutofill() {
    const tab = await getActiveTab();
    let results = [];
    try {
      results = await extensionApi.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: undoLastAutofill,
      });
    } catch {
      results = await extensionApi.scripting.executeScript({
        target: { tabId: tab.id },
        func: undoLastAutofill,
      });
    }
    const restored = (Array.isArray(results) ? results : []).reduce(
      (sum, item) => sum + Number(item?.result || 0),
      0,
    );
    return { restored };
  }

  function trackingScriptId(rawUrls) {
    return `${TRACKING_SCRIPT_PREFIX}${shortHash(originPatterns(rawUrls).join('|'))}`;
  }

  async function registeredTrackingScripts() {
    if (!extensionApi.scripting?.getRegisteredContentScripts) return [];
    try {
      const scripts = await extensionApi.scripting.getRegisteredContentScripts();
      return (Array.isArray(scripts) ? scripts : []).filter((script) =>
        String(script?.id || '').startsWith(TRACKING_SCRIPT_PREFIX),
      );
    } catch {
      return [];
    }
  }

  async function registerTrackingPatterns(patterns, preferredId = '') {
    const normalized = originPatterns(patterns);
    if (!normalized.length) return null;
    const id = preferredId || trackingScriptId(normalized);
    await extensionApi.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
    const registration = {
      id,
      matches: normalized,
      js: ['watcher.js', 'job-overlay.js'],
      runAt: 'document_idle',
      allFrames: true,
    };
    try {
      await extensionApi.scripting.registerContentScripts([
        { ...registration, persistAcrossSessions: true },
      ]);
    } catch {
      await extensionApi.scripting.registerContentScripts([registration]);
    }
    return { id, patterns: normalized };
  }

  async function trackingEnabled(rawUrls) {
    const patterns = originPatterns(rawUrls);
    if (!patterns.length) return false;
    const hasPermission = await extensionApi.permissions.contains({ origins: patterns });
    if (!hasPermission) return false;
    const scripts = await registeredTrackingScripts();
    return patterns.every((pattern) =>
      scripts.some((script) => originPatterns(script.matches || []).includes(pattern)),
    );
  }

  async function enableTracking(rawUrls) {
    const patterns = originPatterns(rawUrls);
    if (!patterns.length) throw new Error('Tracking is available only on HTTP and HTTPS pages.');
    if (!(await extensionApi.permissions.contains({ origins: patterns }))) {
      throw new Error('Allow access to this site from the popup before enabling detection.');
    }
    await registerTrackingPatterns(patterns);
    const tab = await getActiveTab().catch(() => null);
    if (tab?.id && patterns.includes(originPattern(tab.url))) {
      await extensionApi.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['watcher.js', 'job-overlay.js'],
        })
        .catch(() => {});
    }
    return { tracking: true, patterns };
  }

  async function teardownTrackingInTab(tabId) {
    if (!tabId) return 0;
    let results;
    try {
      results = await extensionApi.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: teardownInjectedWatcher,
      });
    } catch {
      results = await extensionApi.scripting
        .executeScript({
          target: { tabId },
          func: teardownInjectedWatcher,
        })
        .catch(() => []);
    }
    return (Array.isArray(results) ? results : []).filter((result) => result?.result === true)
      .length;
  }

  async function disableTracking(rawUrls) {
    const explicitUrls = Array.isArray(rawUrls) ? rawUrls : [rawUrls];
    const tab = await getActiveTab().catch(() => null);
    const job = tab?.id ? await extractFromTab(tab.id, tab.url).catch(() => null) : null;
    const requestedPatterns = originPatterns([
      ...explicitUrls,
      tab?.url,
      job?.url,
      job?.canonicalUrl,
      ...(Array.isArray(job?.embeddedAtsOrigins) ? job.embeddedAtsOrigins : []),
    ]);
    if (!requestedPatterns.length)
      throw new Error('Tracking can be disabled only on HTTP and HTTPS pages.');
    const matchingTabs = await extensionApi.tabs.query({ url: requestedPatterns }).catch(() => []);
    if (
      tab?.id &&
      requestedPatterns.includes(originPattern(tab.url)) &&
      !matchingTabs.some((item) => item.id === tab.id)
    ) {
      matchingTabs.push(tab);
    }
    const stoppedFrames = (
      await Promise.all(
        [...new Set(matchingTabs.map((item) => item?.id).filter(Boolean))].map(teardownTrackingInTab),
      )
    ).reduce((total, count) => total + count, 0);
    const requested = new Set(requestedPatterns);
    const scripts = await registeredTrackingScripts();
    const affected = new Set();
    let unregistered = 0;
    for (const script of scripts) {
      const matches = originPatterns(script.matches || []);
      const removed = matches.filter((pattern) => requested.has(pattern));
      if (!removed.length) continue;
      removed.forEach((pattern) => affected.add(pattern));
      const remaining = matches.filter((pattern) => !requested.has(pattern));
      await extensionApi.scripting.unregisterContentScripts({ ids: [script.id] });
      unregistered += 1;
      if (remaining.length) await registerTrackingPatterns(remaining);
    }
    const patterns = [...affected].sort();
    const permissionsRemoved =
      patterns.length && extensionApi.permissions?.remove
        ? Boolean(await extensionApi.permissions.remove({ origins: patterns }))
        : false;
    return {
      tracking: false,
      patterns,
      requestedPatterns,
      unregistered,
      permissionsRemoved,
      stoppedFrames,
    };
  }

  return {
    buildAutofillVault,
    runAutofill,
    previewAutofill,
    runSelectedAutofill,
    runUndoAutofill,
    runFormAssist,
    readFillReport,
    registeredTrackingScripts,
    trackingEnabled,
    enableTracking,
    disableTracking,
  };
}
