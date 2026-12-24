// Which plan a Companion feature belongs to, and whether this account has it.
// Linear Jobs decides access and sends it with the profile; Companion only shows
// the answer. An older server that sends nothing leaves a Pro feature closed, with
// no claim about the member's plan. See PRO.md before adding one.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  // `flag` is the name Linear Jobs uses in GET /api/jobs/access.
  const COMPANION_FEATURES = Object.freeze([
    {
      id: 'aiApply',
      name: 'AI Apply',
      tier: 'pro',
      flag: 'auto_apply',
      about: 'Prepares and fills applications for your review',
    },
    {
      id: 'tailoredResume',
      name: 'Résumé tailoring',
      tier: 'pro',
      flag: 'ai_resume',
      about: 'Rewrites your résumé for one posting',
    },
    { id: 'sites', name: 'Job sites', tier: 'free' },
    { id: 'rounds', name: 'Daily rounds', tier: 'free' },
    { id: 'savedSearches', name: 'Saved searches', tier: 'free' },
    { id: 'needs', name: 'Must-haves check', tier: 'free' },
    { id: 'compare', name: 'Compare jobs', tier: 'free' },
  ]);
  const STATES = new Set(['granted', 'upgrade', 'unavailable', 'signin']);

  function normalizeAccess(raw) {
    const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const access = {};
    for (const [flag, entry] of Object.entries(value).slice(0, 40)) {
      const state = typeof entry === 'string' ? entry : entry?.state;
      if (/^[a-z][a-z0-9_]{1,40}$/.test(flag) && STATES.has(state)) access[flag] = state;
    }
    return access;
  }

  /** granted, upgrade, unavailable, signin, or unknown when the server has not said. */
  function featureState(id, access) {
    const feature = COMPANION_FEATURES.find((item) => item.id === id);
    if (!feature) return 'unavailable';
    if (feature.tier === 'free') return 'granted';
    return normalizeAccess(access)[feature.flag] || 'unknown';
  }

  const canUse = (id, access) => featureState(id, access) === 'granted';

  /** The Pro features this server really offers, for the Plan row in Settings. */
  function planFeatures(access) {
    return COMPANION_FEATURES.filter(({ tier }) => tier === 'pro')
      .map((feature) => ({ ...feature, state: featureState(feature.id, access) }))
      .filter(({ state }) => state === 'granted' || state === 'upgrade');
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    COMPANION_FEATURES,
    normalizeAccess,
    featureState,
    canUse,
    planFeatures,
  };
})();
