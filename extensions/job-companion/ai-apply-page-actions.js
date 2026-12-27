// Navigation, auth, verification code, scope, attachment, and advance commands
// for ai-apply-page.js (pageDep registrar).
export function registerAiApplyPageActions() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createAiApplyActions) return ns;
  ns.createAiApplyActions = function createAiApplyActions({
    engine,
    detectors,
    fields,
    options,
    SCOPE_ATTR,
    safeUrl,
    getBodyText,
    isKnownAtsHost,
  }) {
    const {
      clip,
      norm,
      settle,
      visible,
      enabled,
      queryAll,
      controlText,
      signatureOf,
      keyFor,
      typeInto,
      setChecked,
      findScope,
      fileInputs,
      attachFiles,
    } = engine;

    const {
      SIGNATURE_RE,
      VERIFY_EMAIL,
      successPhrases,
      detectConfirmation,
      detectCaptcha,
      detectBlocked,
      scanApply,
      findApply,
      findAuthSwitch,
      authButton,
      detectAuth,
      detectCode,
      detectEmbedded,
      markedScope,
      findAdvance,
      fingerprint,
      consentBoxes,
    } = detectors;

    const allowedPasswordSite = (rawUrl) => {
      let url;
      try {
        url = new URL(rawUrl);
      } catch {
        return false;
      }
      const origins = Array.isArray(options.allowedOrigins) ? options.allowedOrigins : [];
      if (url.protocol !== 'https:' || !origins.includes(url.origin)) return false;
      const siteKey = String(options.siteKey || '').toLowerCase();
      const separator = siteKey.indexOf(':');
      if (separator < 1) return false;
      const provider = siteKey.slice(0, separator);
      const [host, tenant] = siteKey.slice(separator + 1).split('/');
      if (!host || url.hostname.replace(/^www\./, '') !== host) return false;
      if (
        !tenant ||
        ![
          'greenhouse',
          'lever',
          'ashby',
          'smartrecruiters',
          'workable',
          'breezy',
          'jobvite',
        ].includes(provider)
      ) {
        return true;
      }
      let firstPath;
      try {
        firstPath = decodeURIComponent(url.pathname.split('/')[1] || '').toLowerCase();
      } catch {
        return false;
      }
      return (
        firstPath === tenant ||
        (provider === 'greenhouse' &&
          firstPath === 'embed' &&
          url.searchParams.get('for')?.toLowerCase() === tenant)
      );
    };

    const allowedPasswordOrigin = () =>
      options.expectedUrl === location.href && allowedPasswordSite(location.href);

    const { collectErrors } = fields;

    const CLOSED_JOB =
      /\b(?:job|position|posting|role|vacancy|opening)\b[^.!?]{0,60}\b(?:no longer (?:available|open|active|accepting)|been filled|(?:is|has|might have|may have) (?:been |now )?(?:closed|expired|removed|taken down))\b|\bno longer accepting applications\b|\bjob not found\b/i;
    const runInspectCommand = async () => {
      await settle();
      const confirmation = detectConfirmation();
      const captcha = detectCaptcha();
      const blocked = confirmation ? '' : detectBlocked();
      const auth = detectAuth();
      const code = detectCode();
      const scope = auth ? null : findScope();
      const verifyEmail = VERIFY_EMAIL.test(norm(getBodyText().slice(0, 5000)));
      const embeddedUrl = scope ? '' : detectEmbedded();
      const { best: apply, avoided: avoidedApply } = scanApply();
      const advanceScope = scope?.el || markedScope() || document.body;
      const advance = findAdvance(advanceScope)[0] || null;
      const authSwitch = {
        signup: Boolean(findAuthSwitch('signup', auth?.button)),
        signin: Boolean(findAuthSwitch('signin', auth?.button)),
      };
      const applicationRoute =
        isKnownAtsHost(location.hostname) ||
        /\/(apply|application|candidate)(\/|$)/i.test(location.pathname);
      let kind = 'unknown';
      if (confirmation) kind = 'confirmation';
      else if (captcha.blocking && !scope) kind = 'captcha';
      else if (blocked && !scope) kind = blocked;
      else if (code) kind = 'verify-code';
      else if (auth) kind = auth.mode;
      else if (scope) kind = 'form';
      else if (verifyEmail && !apply) kind = 'verify-email';
      else if (embeddedUrl) kind = 'embedded';
      else if (options.inApplication && advance) kind = 'form';
      else if (apply) kind = 'job';
      else if (avoidedApply) kind = 'third-party-apply';
      else if (authSwitch.signup || authSwitch.signin) kind = 'auth-choice';
      else if (advance && applicationRoute) kind = 'form';
      else if (verifyEmail) kind = 'verify-email';
      const authErrors = auth ? (await collectErrors(auth.container)).messages : [];
      return {
        kind,
        url: safeUrl(),
        pageHref: location.href,
        timeOrigin: performance.timeOrigin,
        title: clip(document.title, 120),
        confirmation,
        captcha,
        auth: auth
          ? {
              mode: auth.mode,
              username: Boolean(auth.username),
              userField: Boolean(auth.userField),
              passwords: auth.passwords.length,
            }
          : null,
        errors: authErrors,
        authSwitch,
        verifyEmail,
        code: Boolean(code),
        embeddedUrl,
        apply: apply ? { label: apply.label, score: apply.score } : null,
        avoidedApply,
        jobClosed: kind === 'unknown' && CLOSED_JOB.test(getBodyText().slice(0, 3000)),
        advance: advance
          ? { kind: advance.kind, label: advance.label, disabled: advance.disabled }
          : null,
        form: scope ? { fields: scope.fields.length } : null,
        reviewOnly: kind === 'form' && !scope,
        fingerprint: fingerprint(scope),
      };
    };

    const runClickApplyCommand = async () => {
      const target = findApply();
      if (!target) return { clicked: false };
      const href = target.el.tagName === 'A' ? String(target.el.href || '') : '';
      if (/^https?:/i.test(href)) {
        try {
          const next = new URL(href);
          const here = new URL(location.href);
          const sameDocument =
            next.origin === here.origin &&
            next.pathname === here.pathname &&
            next.search === here.search;
          if (!sameDocument)
            return { clicked: false, navigateTo: next.toString(), label: target.label };
        } catch {
          // Fall through to a click.
        }
      }
      target.el.click();
      await settle();
      return { clicked: true, label: target.label };
    };

    const runSwitchAuthCommand = async () => {
      const auth = detectAuth();
      const target = findAuthSwitch(options.to === 'signin' ? 'signin' : 'signup', auth?.button);
      if (!target) return { clicked: false };
      const href = target.el.tagName === 'A' ? String(target.el.href || '') : '';
      if (/^https:/i.test(href) && !href.includes('#'))
        return { clicked: false, navigateTo: href, label: target.label };
      target.el.click();
      await settle();
      return { clicked: true, label: target.label };
    };

    const runAccountCommand = async () => {
      if (!allowedPasswordOrigin()) return { ok: false, reason: 'origin' };
      const auth = detectAuth();
      if (!auth) return { ok: false, reason: 'no-auth-form' };
      if (options.mode && auth.mode !== options.mode)
        return { ok: false, reason: 'mode-mismatch', mode: auth.mode };
      if (!auth.username) return { ok: false, reason: 'no-username' };
      const username = String(options.username || '');
      const password = String(options.password || '');
      if (!username || !password) return { ok: false, reason: 'no-credentials' };
      const container = auth.container;
      const consents = consentBoxes(container).filter((item) => item.required && !item.el.checked);
      const attestation = consents.find((item) => item.attestation);
      if (attestation) return { ok: false, reason: 'attestation', consent: attestation.label };
      const manualConsent = consents.find((item) => !item.autoAllowed);
      if (manualConsent) return { ok: false, reason: 'consent', consent: manualConsent.label };
      if (consents.length && options.acceptConsents !== true) {
        return { ok: false, reason: 'consent', consent: consents[0].label };
      }
      const button = authButton(container);
      const form = auth.username.closest('form');
      const action = button?.getAttribute('formaction') || form?.getAttribute('action');
      if (action) {
        try {
          const target = new URL(action, location.href);
          if (!allowedPasswordSite(target.href)) return { ok: false, reason: 'origin' };
        } catch {
          return { ok: false, reason: 'origin' };
        }
      }
      const fill = (el, value) => {
        if (el && value && String(el.value || '') !== value) typeInto(el, value);
      };
      if (auth.mode === 'signup') {
        const email = String(options.email || username);
        fill(auth.emailField, email);
        for (const el of auth.confirmEmailFields) fill(el, email);
        if (auth.userField) fill(auth.userField, String(options.siteUsername || email));
      } else {
        fill(auth.username, username);
      }
      for (const field of auth.passwords) {
        if (!container.contains(field) || !container.contains(auth.username)) continue;
        typeInto(field, password);
      }
      if (auth.mode === 'signup') {
        const profile = options.profile || {};
        const parts = String(profile.fullName || '')
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        for (const el of queryAll('input', container)) {
          const inputType = String(el.type || 'text').toLowerCase();
          if (
            ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'hidden', 'image'].includes(
              inputType,
            )
          )
            continue;
          if (!visible(el) || el.disabled || String(el.value || '').trim()) continue;
          const signature = signatureOf(el);
          if (
            SIGNATURE_RE.test(signature) ||
            /\b(reference|referrer|recruiter|manager|supervisor|spouse|dependent|emergency contact)\b/.test(
              signature,
            )
          )
            continue;
          if (/first ?name|given/.test(signature) && parts[0]) typeInto(el, parts[0]);
          else if (/last ?name|surname|family/.test(signature) && parts.length > 1)
            typeInto(el, parts.slice(1).join(' '));
        }
      }
      for (const item of consents) setChecked(item.el, true);
      if (!button) return { ok: false, reason: 'no-button' };
      if (!enabled(button)) return { ok: false, reason: 'disabled' };
      button.click();
      await settle();
      return { ok: true, clicked: clip(controlText(button), 60), consented: consents.length };
    };

    const runCodeCommand = async () => {
      const found = detectCode();
      const code = String(options.code || '').trim();
      if (!found || !code) return { ok: false };
      if (found.inputs.length > 1) {
        const chars = [...code];
        found.inputs.forEach((el, index) => typeInto(el, chars[index] || ''));
      } else {
        typeInto(found.inputs[0], code);
      }
      const button = queryAll('button, input[type="submit"], [role="button"]', found.container)
        .concat(queryAll('button, input[type="submit"], [role="button"]'))
        .find((el) => {
          const label = norm(controlText(el));
          return (
            visible(el) &&
            enabled(el) &&
            /verify|confirm|continue|submit|next|done|sign ?in|activate/.test(label) &&
            !/resend|send (a )?new|back|cancel/.test(label)
          );
        });
      if (button) button.click();
      else found.inputs[0].form?.requestSubmit?.();
      await settle();
      return { ok: true, clicked: Boolean(button) };
    };

    const uploads = (root) => fileInputs(root, { resumeKey: String(options.resumeKey || '') });
    const runScopeCommand = () => {
      for (const old of queryAll(`[${SCOPE_ATTR}]`)) old.removeAttribute(SCOPE_ATTR);
      const scope = findScope();
      if (!scope) return { ok: false, files: [], fields: 0, captcha: detectCaptcha().blocking };
      scope.el.setAttribute(SCOPE_ATTR, '1');
      return {
        ok: true,
        scopeSelector: `[${SCOPE_ATTR}]`,
        fields: scope.fields.length,
        files: uploads(scope.el).map(({ el, role, label, required }) => ({
          role,
          label,
          required,
          empty: !(el.files && el.files.length),
        })),
        captcha: detectCaptcha().blocking,
      };
    };

    const runAttachCommand = async () => {
      const root = markedScope() || document.body;
      const attached = attachFiles(uploads(root), options.files);
      const resume = attached.find((item) => item.role === 'resume');
      const resumeKey = resume ? keyFor(resume.el, 'file') : '';
      if (attached.length) await settle();
      return { attached: attached.map((item) => item.role), resumeKey };
    };

    const runAdvanceCommand = async () => {
      const scope = markedScope() || findScope()?.el || document.body;
      const controls = findAdvance(scope);
      const pick =
        controls.find((item) => item.kind === 'next') ||
        controls.find((item) => item.kind === 'submit');
      if (!pick) return { kind: '', clicked: '' };
      const baseline = successPhrases(getBodyText()).map(({ phrase }) => phrase);
      if (options.dryRun)
        return { kind: pick.kind, label: pick.label, disabled: pick.disabled, baseline };
      if (pick.disabled) return { kind: pick.kind, label: pick.label, disabled: true, clicked: '' };
      const fingerprintBefore = fingerprint();
      pick.el.click();
      await settle();
      const fingerprintAfter = fingerprint();
      const errors = await collectErrors(scope);
      return {
        kind: pick.kind,
        label: pick.label,
        clicked: pick.kind,
        changed: fingerprintBefore !== fingerprintAfter,
        fingerprint: fingerprintAfter,
        baseline,
        errors: errors.questions,
        messages: errors.messages,
        captcha: detectCaptcha().blocking,
      };
    };

    return {
      runInspectCommand,
      runClickApplyCommand,
      runSwitchAuthCommand,
      runAccountCommand,
      runCodeCommand,
      runScopeCommand,
      runAttachCommand,
      runAdvanceCommand,
    };
  };
  return ns;
}
registerAiApplyPageActions.isPageDep = true;
registerAiApplyPageActions.provides = '__ljPage.createAiApplyActions';
