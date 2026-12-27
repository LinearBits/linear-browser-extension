(() => {
  if (globalThis.__linearJobWatcherInstalled) return;
  globalThis.__linearJobWatcherInstalled = true;

  const extensionApi = globalThis.browser || globalThis.chrome;
  const successText = [
    /application (has been )?(received|submitted)/i,
    /thank you for (applying|your application)/i,
    /we('ve| have) received your application/i,
    /application complete/i,
    /successfully (applied|submitted)/i,
  ];
  // LinkedIn Easy Apply: "Application sent" / "Your application was sent to Acme".
  // Job boards are never automated by the AI Apply runner, so its list omits these.
  const easyApplySuccessText = [/\bapplication (was )?sent\b/i, /\bapplication was submitted\b/i];
  const successPatterns = [...successText, ...easyApplySuccessText];
  const SCAN_MAX_WAIT_MS = 750;
  const semanticSuccessSelector = [
    'h1',
    'h2',
    '[role="status"]',
    '[role="alert"]',
    '[aria-live]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[data-testid*="confirm" i]',
    '[data-automation-id*="confirm" i]',
  ].join(',');
  // Application flows that render their controls without a <form>.
  const applicationScopeSelector = [
    '[role="form"]',
    '[data-automation-id="applyFlowPage"]',
    '[data-automation-id="applyFlowContainer"]',
    '[class*="ashby-application-form-container"]',
    '.jobs-easy-apply-modal',
    '[data-test-modal-id="easy-apply-modal"]',
  ].join(',');
  let submittedAt = 0;
  let submissionTextBaseline = new Set();
  let lastReportedUrl = '';
  let lastReportedCandidate = false;
  let lastSuccessSignature = '';
  let lastSubmissionSignature = '';
  let lastSubmissionAt = 0;
  let lastInProgressUrl = '';
  let inProgressTimer = 0;
  let scanTimer = 0;
  let scanQueuedAt = 0;
  let active = true;
  let observer = null;

  const send = (message) => {
    if (!active) return;
    try {
      const pending = extensionApi.runtime.sendMessage(message);
      if (pending?.catch) pending.catch(() => {});
    } catch {
      // The extension can be reloaded while this isolated-world script remains.
    }
  };

  const safePageUrl = (raw = location.href) => {
    try {
      const url = new URL(raw, location.href);
      if (!/^https?:$/.test(url.protocol)) return '';
      url.username = '';
      url.password = '';
      url.hash = '';
      const greenhouseJobToken = /(^|\.)greenhouse\.io$/i.test(url.hostname) && /job_app|jobs?/i.test(url.pathname);
      for (const [key, value] of [...url.searchParams]) {
        const normalized = key.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const tracking =
          normalized.startsWith('utm_') ||
          /^(gclid|dclid|fbclid|msclkid|mc_cid|mc_eid|_ga|ga_client_id|source|referrer)$/.test(normalized);
        const sensitive =
          /^(candidate|candidate_id|session|session_id|sessionid|auth|authorization|jwt|access_token|refresh_token|id_token|signature|secret|password|resume|cv)$/.test(normalized) ||
          /(^|_)(applicant|email|phone|telephone|mobile|first_name|last_name|full_name|name|address|street|city|location|linkedin|github|portfolio)(_|$)/.test(
            normalized,
          ) ||
          (/(^|_)token$/.test(normalized) && !(normalized === 'token' && greenhouseJobToken)) ||
          /(^|_)(session|auth|secret|password|jwt)(_|$)/.test(normalized) ||
          (/(^|_)token(_|$)/.test(normalized) && !(normalized === 'token' && greenhouseJobToken));
        if (tracking || sensitive || /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(value)) {
          url.searchParams.delete(key);
        }
      }
      url.searchParams.sort();
      return url.toString();
    } catch {
      return '';
    }
  };

  const visible = (element) => {
    if (!element || element.isConnected === false) return false;
    for (let node = element; node && node !== document; node = node.parentElement) {
      if (node.hidden || node.getAttribute?.('aria-hidden') === 'true' || node.hasAttribute?.('inert')) return false;
      if (typeof getComputedStyle !== 'function') continue;
      const style = getComputedStyle(node);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        (style.opacity !== '' && Number(style.opacity) === 0) ||
        style.contentVisibility === 'hidden'
      ) {
        return false;
      }
    }
    return true;
  };

  const bodyText = () => String(document.body?.textContent ?? document.body?.innerText ?? '').slice(0, 30000);

  const matchedSuccessText = (text) => {
    const matches = new Set();
    for (const pattern of successPatterns) {
      const match = pattern.exec(text);
      if (match) matches.add(match[0].toLowerCase().replace(/\s+/g, ' ').trim());
    }
    return matches;
  };

  const successUrlCandidate = () => {
    try {
      const url = new URL(location.href);
      const path = decodeURIComponent(url.pathname);
      if (
        /(^|\/)(thank-?you|thanks|confirmation|application-(complete|submitted)|submitted)(\/|$)/i.test(path) ||
        /(^|\/)application\/(complete|submitted)(\/|$)/i.test(path)
      ) {
        return true;
      }
      for (const key of ['status', 'result', 'application_status']) {
        if (/^(success|submitted|complete|completed|received)$/i.test(url.searchParams.get(key) || '')) return true;
      }
      return /^(true|1|yes)$/i.test(url.searchParams.get('success') || '') ||
        /^(true|1|yes)$/i.test(url.searchParams.get('submitted') || '');
    } catch {
      return false;
    }
  };

  const successTextCandidate = () => {
    let regions = [];
    try {
      regions = [...document.querySelectorAll(semanticSuccessSelector)];
    } catch {
      regions = [];
    }
    for (const region of regions) {
      const text = String(region.textContent ?? region.innerText ?? '').slice(0, 2000);
      if (!successPatterns.some((pattern) => pattern.test(text))) continue;
      if (!visible(region)) continue;
      return true;
    }

    if (!submittedAt || Date.now() - submittedAt > 30 * 60 * 1000) return false;
    const currentMatches = matchedSuccessText(bodyText());
    for (const match of currentMatches) {
      if (!submissionTextBaseline.has(match)) return true;
    }
    return false;
  };

  const successCandidate = () => successUrlCandidate() || successTextCandidate();

  const knownAtsPage = () =>
    /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com)$/i.test(
      location.hostname,
    );

  const applicationScope = (element) => {
    try {
      return element instanceof HTMLFormElement || Boolean(element?.matches?.(applicationScopeSelector));
    } catch {
      return false;
    }
  };

  const likelyApplicationForm = (form) => {
    if (!applicationScope(form)) return false;
    const controls = [...form.querySelectorAll('input, textarea, select, button')].slice(0, 120);
    const fields = controls
      .map((field) =>
        [field.type, field.name, field.id, field.autocomplete, field.textContent, field.value, field.getAttribute('aria-label')]
          .filter(Boolean)
          .join(' '),
      )
      .join(' ');
    const signature = `${form.action || ''} ${form.getAttribute('aria-label') || ''} ${String(form.textContent || '').slice(0, 5000)} ${fields}`;
    const applicationSignal =
      /\b(apply(?:ing)? (for|to)|job application|employment application|application for|candidate|resume|curriculum\s+vitae|cover\s+letter|submit(?: my| the)? application)\b/i.test(
        signature,
      ) || /\/(apply|application)(\/|$)/i.test(safeFormAction(form));
    const jobSignal =
      /\b(job|employment|career|candidate|resume|curriculum\s+vitae|cover\s+letter|work authorization|salary expectation|years of experience)\b/i.test(
        signature,
      );
    const identitySignal =
      /\b(e-?mail|phone|linkedin|first[ _-]?name|last[ _-]?name|full[ _-]?name)\b/i.test(signature);
    const documentSignal =
      /\b(resume|curriculum\s+vitae|cover\s+letter|cv)\b/i.test(signature) ||
      Boolean(form.querySelector('input[type="file"]'));
    const loginSignal =
      controls.some((field) => field.type === 'password') && /\b(log ?in|sign ?in|create account)\b/i.test(signature);
    const searchSignal =
      controls.some(
        (field) =>
          field.type === 'search' || /\bsearch\b/i.test(`${field.name || ''} ${field.id || ''} ${field.getAttribute('aria-label') || ''}`),
      ) && !identitySignal && !documentSignal && !applicationSignal;
    if (loginSignal && !documentSignal && !applicationSignal) return false;
    if (searchSignal) return false;
    let jobRoute = false;
    try {
      jobRoute = /\/(job|jobs|apply|application|candidate)(\/|$)/i.test(new URL(location.href).pathname);
    } catch {
      jobRoute = false;
    }
    const submitSignal =
      controls.some((field) => field.type === 'submit') || /\b(apply|submit|complete)\b/i.test(signature);
    const matched =
      (jobSignal && identitySignal && (applicationSignal || documentSignal)) ||
      (knownAtsPage() && (applicationSignal || documentSignal || (jobRoute && submitSignal)));
    return matched && visible(form);
  };

  const validatedApplicationContext = () => {
    if (!active) return false;
    if (submittedAt && Date.now() - submittedAt <= 30 * 60 * 1000) return true;
    let path = '';
    try {
      path = decodeURIComponent(new URL(location.href).pathname);
    } catch {
      path = '';
    }
    if (
      /(^|\/)(job|jobs|apply|application|candidate)(\/|$)/i.test(path) &&
      /\b(job application|employment application|career opportunity|resume|curriculum\s+vitae|cover\s+letter|candidate for|position applied)\b/i.test(
        bodyText(),
      )
    ) {
      return true;
    }
    if (
      knownAtsPage() &&
      /(^|\/)(job|jobs|apply|application|candidate|thank-?you|thanks|confirmation|submitted|complete)(\/|$)/i.test(path)
    ) {
      return true;
    }
    try {
      const forms = [...document.querySelectorAll('form')].slice(0, 20);
      if (forms.some((form) => likelyApplicationForm(form))) return true;
      const scopes = [...document.querySelectorAll(applicationScopeSelector)].slice(0, 20);
      if (scopes.some((scope) => likelyApplicationForm(scope))) return true;
      const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20);
      if (scripts.some((script) => /["']@type["']\s*:\s*["']JobPosting["']/i.test(String(script.textContent || '')))) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const safeFormAction = (form) => {
    try {
      const url = new URL(form.action || location.href, location.href);
      if (!/^https?:$/.test(url.protocol)) return '';
      url.search = '';
      url.hash = '';
      url.username = '';
      url.password = '';
      return url.toString();
    } catch {
      return '';
    }
  };

  const validForm = (form) => {
    try {
      if (form instanceof HTMLFormElement) {
        return typeof form.checkValidity !== 'function' || form.checkValidity();
      }
      return [...form.querySelectorAll('input, select, textarea')].every(
        (field) => typeof field.checkValidity !== 'function' || field.checkValidity(),
      );
    } catch {
      return false;
    }
  };

  const reportSubmission = (form, evidence) => {
    if (!active || !likelyApplicationForm(form) || !validForm(form)) return false;
    const now = Date.now();
    const pageUrl = safePageUrl();
    const formAction = safeFormAction(form);
    const signature = `${pageUrl}|${formAction}`;
    if (signature === lastSubmissionSignature && now - lastSubmissionAt < 1500) return true;
    submittedAt = now;
    submissionTextBaseline = matchedSuccessText(bodyText());
    lastSubmissionAt = now;
    lastSubmissionSignature = signature;
    send({
      action: 'watcher:submission',
      url: pageUrl,
      formAction,
      evidence,
      likelyApplication: true,
      submittedAt,
    });
    scan();
    return true;
  };

  const scan = () => {
    if (!active) return;
    // A page that never stops mutating must not postpone the scan forever.
    if (scanTimer && Date.now() - scanQueuedAt >= SCAN_MAX_WAIT_MS) return;
    clearTimeout(scanTimer);
    if (!scanTimer) scanQueuedAt = Date.now();
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      if (!active) return;
      const pageUrl = safePageUrl();
      // A confirmation outside an application context (a full-page redirect to a
      // generic thank-you page) is still reported: the background accepts it only
      // while this tab has a pending submission from the same site.
      const candidate = successCandidate();
      // Nothing was found and nothing changed: there is nothing to report either way, so
      // a page that keeps mutating is not read again to check its application context.
      if (!candidate && pageUrl === lastReportedUrl && !lastReportedCandidate) {
        lastSuccessSignature = '';
        return;
      }
      if (!candidate && !validatedApplicationContext()) {
        lastReportedUrl = pageUrl;
        lastReportedCandidate = false;
        lastSuccessSignature = '';
        return;
      }
      const signature = `${pageUrl}|${candidate}`;
      const changed = pageUrl !== lastReportedUrl || candidate !== lastReportedCandidate;
      if (!candidate) lastSuccessSignature = '';
      if (changed) {
        if (!candidate && lastReportedCandidate) {
          submittedAt = 0;
          submissionTextBaseline = new Set();
        }
        lastReportedUrl = pageUrl;
        lastReportedCandidate = candidate;
        if (candidate) lastSuccessSignature = signature;
        send({ action: 'watcher:page', url: pageUrl, successCandidate: candidate, submittedAt });
      } else if (candidate && signature !== lastSuccessSignature) {
        lastSuccessSignature = signature;
        send({ action: 'watcher:page', url: pageUrl, successCandidate: true, submittedAt });
      }
    }, 250);
  };

  // Privacy-safe in-progress detection: inspects ONLY element metadata and
  // form structure — never reads field values — and reports once per page URL.
  const reportInProgress = (scope, evidence) => {
    if (!active || !scope || !likelyApplicationForm(scope)) return false;
    const pageUrl = safePageUrl();
    if (!pageUrl || pageUrl === lastInProgressUrl) return false;
    if (submittedAt && Date.now() - submittedAt < 30 * 60 * 1000) return false;
    lastInProgressUrl = pageUrl;
    send({
      action: 'watcher:inProgress',
      url: pageUrl,
      evidence,
      likelyApplication: true,
    });
    return true;
  };

  const isEligibleFormControl = (target) => {
    if (!target || typeof target.matches !== 'function') return false;
    if (!target.matches('input, textarea, select')) return false;
    const type = String(target.type || '').toLowerCase();
    if (
      type === 'password' ||
      type === 'search' ||
      type === 'hidden' ||
      type === 'submit' ||
      type === 'button' ||
      type === 'reset'
    ) {
      return false;
    }
    if (target.readOnly || target.disabled) return false;
    return true;
  };

  const findApplicationScope = (node) => {
    for (let at = node; at; at = at.getRootNode?.()?.host) {
      try {
        const scope = at.form || at.closest?.('form') || at.closest?.(applicationScopeSelector);
        if (scope) return scope;
      } catch {
        return null;
      }
    }
    return null;
  };

  const onFormInteraction = (event) => {
    if (!active) return;
    // Fields inside web components (SmartRecruiters) report their host as the target.
    const target = event.composedPath?.()[0] || event.target;
    if (!isEligibleFormControl(target)) return;
    const scope = findApplicationScope(target);
    if (!scope || !likelyApplicationForm(scope)) return;
    clearTimeout(inProgressTimer);
    inProgressTimer = setTimeout(() => {
      inProgressTimer = 0;
      reportInProgress(scope, event.type === 'change' ? 'form-change' : 'form-input');
    }, 600);
  };

  const onSubmit = (event) => {
    reportSubmission(event.target, 'native-submit');
  };

  const onClick = (event) => {
    const pressed = event.composedPath?.()[0] || event.target;
    const control = pressed?.closest?.('button, input[type="button"], input[type="submit"], [role="button"]');
    if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true') return;
    const label = [...new Set([control.textContent, control.value, control.getAttribute('aria-label')].map((part) => String(part || '').trim()))]
      .filter((part) => part)
      .join(' ')
      .trim();
    const stepAdvance =
      /^(next|continue|save\s*(?:&|and)\s*continue|review(?:\s+application)?|next\s+step)$/i.test(
        label,
      );
    const explicitApplication =
      /\b(apply|submit|send|complete)\s+(my\s+|the\s+|this\s+)?(application|candidacy)\b/i.test(label) ||
      /\b(application|candidacy)\s+(submit|send|complete)\b/i.test(label);
    if (!stepAdvance && !explicitApplication && !/^(apply( now)?|submit|send|complete)$/i.test(label)) {
      return;
    }
    if (!visible(control)) return;
    const scope = findApplicationScope(control);
    if (!scope) return;
    if (stepAdvance) {
      reportInProgress(scope, 'step-advance');
      return;
    }
    reportSubmission(scope, 'application-control-click');
  };

  const onNavigation = () => scan();

  const teardown = () => {
    if (!active) return false;
    active = false;
    clearTimeout(scanTimer);
    clearTimeout(inProgressTimer);
    document.removeEventListener?.('submit', onSubmit, true);
    document.removeEventListener?.('click', onClick, true);
    document.removeEventListener?.('input', onFormInteraction, true);
    document.removeEventListener?.('change', onFormInteraction, true);
    globalThis.navigation?.removeEventListener?.('currententrychange', onNavigation);
    removeEventListener?.('popstate', onNavigation);
    removeEventListener?.('hashchange', onNavigation);
    observer?.disconnect?.();
    extensionApi.runtime.onMessage?.removeListener?.(onRuntimeMessage);
    if (globalThis.__linearJobWatcherController?.teardown === teardown) {
      delete globalThis.__linearJobWatcherController;
      delete globalThis.__linearJobWatcherInstalled;
    }
    return true;
  };

  const onRuntimeMessage = (message, _sender, sendResponse) => {
    if (message?.action !== 'watcher:disable') return false;
    const stopped = teardown();
    sendResponse?.({ ok: true, stopped });
    return false;
  };

  globalThis.__linearJobWatcherController = { teardown };
  extensionApi.runtime.onMessage?.addListener?.(onRuntimeMessage);
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('input', onFormInteraction, true);
  document.addEventListener('change', onFormInteraction, true);

  globalThis.navigation?.addEventListener?.('currententrychange', onNavigation);
  addEventListener('popstate', onNavigation);
  addEventListener('hashchange', onNavigation);
  const observeTarget = document.body || document.documentElement;
  if (observeTarget) {
    observer = new MutationObserver(scan);
    observer.observe(observeTarget, { childList: true, subtree: true });
  }
  lastReportedUrl = safePageUrl();
  lastReportedCandidate = successCandidate();
  if (lastReportedCandidate) lastSuccessSignature = `${lastReportedUrl}|true`;
  if (lastReportedCandidate || validatedApplicationContext()) {
    send({ action: 'watcher:ready', url: lastReportedUrl, successCandidate: lastReportedCandidate });
  }
  scan();
})();
