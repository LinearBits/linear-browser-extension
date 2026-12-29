// Page detectors & classifiers for ai-apply-page.js (pageDep registrar).
export function registerAiApplyPageDetect() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createAiApplyDetectors) return ns;
  ns.createAiApplyDetectors = function createAiApplyDetectors({
    engine,
    options,
    SCOPE_ATTR,
    getBodyText,
  }) {
    const {
      clip,
      norm,
      hash,
      visible,
      present,
      enabled,
      queryAll,
      textOf,
      ownText,
      controlText,
      FIELD_BOX,
      cleanLabel,
      rawLabel,
      groupContainer,
      markedRequired,
      requiredBox,
      kindOf,
      yesNoButtons,
      signatureOf,
      keyFor,
      findScope,
      SUCCESS_TEXT,
      SUCCESS_REGIONS,
    } = engine;

    // Multilingual consent/privacy/legal guards across EN, ES, FR, DE, PT, IT, NL.
    // Input `signature` is NFKD-folded lowercase ASCII from `norm()`.
    const CONSENT_RE =
      /\bagree|consent|\bcertify|acknowledg|attest|authori[sz]e (the|you|linear|us|company)|understand|terms|privacy|policy|confirm|accept|declar|gdpr|rgpd|dsgvo|lgpd|\bavg\b|ccpa|cpra|data protection|personal (data|information)|i hereby|signature|truthful|accurate and complete|privacidad|confidentialite|datenschutz|privacidade|riservatezza|privacyverklaring|gegevensbescherming|acept[oa]|accepter|zustimmen|einverstanden|einwillig|aceito|concordo|accetto|akkoord|toestemm|datos personales|donnees personnelles|personenbezogene daten|dados pessoais|dati personali|persoonsgegevens|politica de privacidad|politique de confidentialite|datenschutzerklarung|politica de privacidade|informativa sulla privacy|politique de protection/;
    const NOT_CONSENT =
      /legally authori|authori[sz]ed to work|work authori|eligible to work|right to work|sponsor|visa|relocat|salary|years of|autorizad[oa] para trabajar|autorise a travailler|arbeitserlaubnis|werkvergunning/;
    const LEGAL_ATTEST_RE =
      /certif|attest|affirm|declar|truthful|accurate|information.{0,35}\btrue\b|criminal|convict|felony|background check|drug (test|screen)|non.?compete|citizen|export control|security clearance|18 years|age of 18|over 18|arbitration|waiver|release of claims|non.?disclosure|confidentiality|antecedentes|casier judiciaire|vorstrafen|fuhrungszeugnis|strafblad|\bvog\b|precedenti penali|delito|condena|condamnation|straftat|no competencia|non concurrence|wettbewerbsverbot|nao concorrencia|non concorrenza|concurrentiebeding|arbitraje|arbitrage|schiedsgericht|arbitragem|arbitrato|(?:acuerdo|clausula) de confidencialidad|(?:accord|clause|engagement) de confidentialite|vertraulichkeits|(?:acordo|clausula) de confidencialidade|geheimhoudingsverklaring|ciudadania|citoyennete|staatsangehorigkeit|staatsburgerschap|cidadania|cittadinanza|verdadera|veridique|wahrheitsgemass|verdadeir|veritier|waarheidsgetrouw|exencion|renonciation|verzicht|renuncia|rinuncia|afstand van|dichiaro|j atteste|je certifie|ich versichere/;
    // Of those, the ones a person signs. The rest ask for facts, which a saved answer may give.
    const DECLARATION_RE =
      /\bcertify|applicant s? ?certification|\battest|\baffirm\b|\bdeclar(?:e|ation)|truthful|(?:true|complete|correct) and accurate|accurate and (?:true|truthful|complete|correct)|information.{0,50}\b(?:true|accurate|correct)\b|(?:answers|statements|responses) (?:above|below|provided|given|made|contained|in|on|i) .{0,50}\b(?:true|accurate)\b|arbitration|waiver|release of claims|non.?disclosure|confidentiality agreement|arbitraje|arbitrage|schiedsgericht|arbitragem|arbitrato|no competencia|non concurrence|wettbewerbsverbot|concurrentiebeding|declaro|certifico|dichiaro|verklaar|ich versichere|ich bestatige|j atteste|je certifie/;
    const PRIVACY_CONSENT_RE =
      /privacy|data protection|personal (data|information)|gdpr|rgpd|dsgvo|lgpd|\bavg\b|ccpa|cpra|consent to (the )?(processing|use)|privacidad|datos personales|proteccion de datos|politique de confidentialite|protection des donnees|donnees personnelles|datenschutz|personenbezogene daten|privacidade|protecao de dados|dados pessoais|informativa sulla privacy|riservatezza|protezione dei dati|dati personali|privacyverklaring|gegevensbescherming|persoonsgegevens/;
    // Consents that mention privacy but ask for something else.
    const OTHER_ACT_RE =
      /\bcredit\b|consumer report|investigat|\breferences?\b|contact.{0,40}(employer|supervisor|manager)|\bsms\b|\btexts\b|\btext messag|whatsapp|phone calls?|marketing|newsletter|promotion|receiv(e|ing).{0,40}(e ?mails?|communications?|updates|offers|alerts)|\brecording|be(ing)? recorded|record (the|my|your|this)|automated|artificial intelligence|\b(?:using|by|via|with|for) ai\b|\bai (?:review|screen|tool|system|model|scoring|interview|assessment|processing|decision)|biometric|facial|fingerprint|medical|\bhealth\b|genetic|photograph|likeness|assessment|credito|crediticio|boletin|llamadas|grabacion|inteligencia artificial|biometr|medico|salud|sante|enregistrement|intelligence artificielle|biometriq|werbung|anrufe|aufzeichnung|kunstliche intelligenz|gesundheit|marketingzwecke|publicidade|ligacoes|gravacao|inteligencia artificial|saude|pubblicita|telefonate|registrazione|intelligenza artificiale|salute|nieuwsbrief|telefoongesprek|opname|kunstmatige intelligentie|gezondheid|krediet/;
    const CITES_PRIVACY_RE =
      /\b(as (described|set out|outlined|stated|explained|detailed|specified|provided)|in accordance|in line|according|consistent|subject|pursuant|under|per|segun|de acuerdo con|conforme|conformement|selon|gemass|laut|entsprechend|de acordo|segundo|ai sensi|secondo|conform|overeenkomstig|volgens)\b.{0,70}(privacy|data protection|gdpr|rgpd|dsgvo|lgpd|\bavg\b|ccpa|cpra|privacidad|confidentialite|datenschutz|privacidade|riservatezza|privacyverklaring|gegevensbescherming)/;
    const DATA_USE_RE =
      /(process|collect|\bus(e|ing)\b|stor(e|ing|age)|retain|retention|handl|transfer|shar(e|ing)|proces|recopil|tratam|almacen|conserv|trait|collect|conserv|verarbeit|speicher|nutz|ubertrag|tratament|armazen|recolh|trattament|raccolt|conservaz|verwerk|opsla|bewar|gebruik|del(e|en)).{0,70}(data|information|details|application|resume|\bcv\b|datos|informacion|candidatura|donnees|candidature|daten|bewerbung|lebenslauf|dados|informacoes|dati|informazioni|gegevens|sollicitatie)/;
    const privacyOnly = (signature) =>
      PRIVACY_CONSENT_RE.test(signature) &&
      !LEGAL_ATTEST_RE.test(signature) &&
      !OTHER_ACT_RE.test(signature) &&
      (!CITES_PRIVACY_RE.test(signature) || DATA_USE_RE.test(signature));
    const CONTRACT_TERMS_RE =
      /\bterms\b|\bconditions\b|\bagreement\b|\bcontract\b|\bterminos\b|\bcondiciones\b|\bacuerdo\b|\bcontrato\b|\bconditions generales\b|\bcontrat\b|\bagb\b|\bnutzungsbedingungen\b|\bvertrag\b|\btermos\b|\bcondicoes\b|\btermini\b|\bcondizioni\b|\bcontratto\b|\bvoorwaarden\b|\bovereenkomst\b/;
    const SIGNATURE_RE =
      /signature|sign your (full )?name|type your (full |legal )?name|i hereby|i certify|i attest|i acknowledge|digital sign|e sign|firma|firmar|assinatura|assinar|unterschrift|unterschreiben|handtekening|ondertekenen/;
    // A native "I am human" control is a CAPTCHA too: report it, never answer it.
    const CAPTCHA_FIELD =
      /captcha|not a robot|i am human|i m human|are you (a )?human|human verification|bot check|completed by a person|completing this application myself/;
    const AGREE_OPTION =
      /^(yes|i agree|agree|i accept|accept|i consent|consent|i acknowledge|acknowledge|i understand|understood|i confirm|confirm|si|acepto|aceptar|de acuerdo|oui|j accepte|accepter|d accord|j ai compris|ja|ich stimme zu|einverstanden|akzeptieren|sim|aceito|concordo|accetto|ho capito|akkoord|ik ga akkoord|ik begrijp)\b/;
    const DECLINES =
      /decline|prefer not|do ?n ?t wish|not to (say|answer|identify|disclose)|choose not|no response/;

    const eeoKind = (signature) => {
      if (/transgender|transgenre|transgenero/.test(signature)) return 'transgender';
      if (/gender|\bsex\b|\bgenero\b|\bgenre\b|\bgeschlecht\b|\bgenere\b|\bgeslacht\b|\bsexo\b|\bsexe\b|\bsesso\b/.test(signature)) return 'gender';
      if (/veteran|military|armed forces|protected veteran|veterano|ancien combattant|veteraan/.test(signature)) return 'veteranStatus';
      if (/disabilit|\bdisabled\b|discapacidad|handicap|behinderung|schwerbehindert|deficiencia|disabilita|beperking/.test(signature)) return 'disabilityStatus';
      if (/sexual orientation|orientacion sexual|orientation sexuelle|sexuelle orientierung|orientacao sexual|orientamento sessuale|seksuele geaardheid/.test(signature)) return 'sexualOrientation';
      if (/\brace\b|ethnic|hispanic|\blatin[oax]?\b|\braza\b|\betnia\b|ethnique|ethnisch|\brasse\b|\braca\b|\brazza\b|\bras\b|etniciteit/.test(signature)) return 'raceEthnicity';
      if (/\beeo\b|equal employment|self identif|demographic|pronoun|sexual orientation|transgender|lgbt|\brace\b|ethnic|hispanic|\blatin[oax]?\b|religion|religiao|religione|religie|pregnancy|embaraz|grossesse|schwanger|gravidez|gravidanza|zwanger|syndicat|sindicat|gewerkschaft|vakbond|sindacato/.test(signature)) return 'eeo';
      return '';
    };

    // Strict vault -> option match for EEO answers; never a fuzzy guess.
    const eeoPick = (texts, value) => {
      const target = norm(value);
      if (!target) return -1;
      const items = texts.map(norm);
      let index = items.findIndex((option) => option === target);
      if (index < 0 && DECLINES.test(target))
        index = items.findIndex((option) => DECLINES.test(option));
      if (index < 0) {
        const starts = items
          .map((option, i) => (option.startsWith(`${target} `) ? i : -1))
          .filter((i) => i >= 0);
        if (starts.length === 1) index = starts[0];
      }
      return index;
    };

    const successPhrases = (text) =>
      SUCCESS_TEXT.flatMap((pattern) =>
        [...text.matchAll(new RegExp(pattern.source, 'gi'))].map((match) => ({
          index: match.index,
          phrase: match[0].toLowerCase().replace(/\s+/g, ' ').trim(),
        })),
      );

    const successUrl = () => {
      try {
        const url = new URL(location.href);
        const path = decodeURIComponent(url.pathname);
        if (
          /(^|\/)(thank-?you|thanks|confirmation|application-(complete|submitted)|submitted)(\/|$)/i.test(
            path,
          ) ||
          /(^|\/)application\/(complete|submitted)(\/|$)/i.test(path)
        ) {
          return true;
        }
        for (const key of ['status', 'result', 'application_status']) {
          if (
            /^(success|submitted|complete|completed|received)$/i.test(
              url.searchParams.get(key) || '',
            )
          )
            return true;
        }
        return (
          /^(true|1|yes)$/i.test(url.searchParams.get('success') || '') ||
          /^(true|1|yes)$/i.test(url.searchParams.get('submitted') || '')
        );
      } catch {
        return false;
      }
    };

    // Only after the runner clicked a submit control: a "thank you" heading on a
    // page we never submitted from is not our confirmation.
    const detectConfirmation = () => {
      if (!options.afterSubmit) return '';
      const baseline = new Set(
        Array.isArray(options.successBaseline) ? options.successBaseline : [],
      );
      // Words the page already showed before Submit confirm nothing while its form is still there.
      const formShown = baseline.size > 0 && Boolean(findScope());
      const fresh = ({ phrase }) => !formShown || !baseline.has(phrase);
      for (const selector of SUCCESS_REGIONS) {
        for (const region of queryAll(selector)) {
          if (!visible(region)) continue;
          const text = textOf(region, 2000);
          if (successPhrases(text).some(fresh)) return clip(text, 500);
        }
      }
      const text = getBodyText();
      const match = successPhrases(text).find((found) =>
        options.submitNavigated === true ? fresh(found) : !baseline.has(found.phrase),
      );
      if (match) return clip(text.slice(Math.max(0, match.index - 120), match.index + 380), 500);
      if (successUrl()) {
        const heading = queryAll('h1, h2, h3').find(visible);
        return clip(heading ? textOf(heading, 500) : 'Application submitted', 500);
      }
      return '';
    };

    const CAPTCHA_FRAME =
      /(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/(anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com|px-cloud\.net|perimeterx/i;
    const CAPTCHA_WIDGETS =
      '.g-recaptcha, .h-captcha, .cf-turnstile, [data-hcaptcha-widget-id], #px-captcha, .px-captcha, #arkose-container, [id^="arkose" i], .frc-captcha, #challenge-stage, #challenge-form, #cf-challenge-running';
    const detectCaptcha = () => {
      // Lever's hCaptcha takes no room until it asks something of a person.
      const collapsed = (node) => {
        const rect = node.getBoundingClientRect?.();
        return Boolean(rect) && rect.width > 0 !== rect.height > 0;
      };
      const frames = queryAll('iframe').filter((frame) => {
        const src = String(frame.getAttribute('src') || frame.src || '');
        const titled = /captcha|challenge|human verification/i.test(
          String(frame.getAttribute('title') || ''),
        );
        if (!CAPTCHA_FRAME.test(src) && !titled) return false;
        if (/[?&]size=invisible/i.test(src)) return false;
        if (frame.closest('.grecaptcha-badge')) return false;
        return visible(frame) && !collapsed(frame);
      });
      const widgets = queryAll(CAPTCHA_WIDGETS).filter(
        (widget) =>
          widget.getAttribute('data-size') !== 'invisible' &&
          !widget.closest('.grecaptcha-badge') &&
          visible(widget) &&
          !collapsed(widget),
      );
      const title = String(document.title || '');
      const shortBody = getBodyText().slice(0, 1500);
      const interstitial =
        /^(just a moment|attention required|verify you are human|are you a robot|security check)/i.test(
          title,
        ) ||
        (shortBody.length < 1500 &&
          /verify you are (a )?human|press (and|&) hold|complete the security check/i.test(
            shortBody,
          ));
      const source = `${frames.map((frame) => frame.getAttribute('src') || '').join(' ')} ${widgets
        .map((widget) => widget.className || widget.id)
        .join(' ')}`;
      const kind = /hcaptcha/i.test(source)
        ? 'hcaptcha'
        : /turnstile|cloudflare/i.test(source)
          ? 'turnstile'
          : /arkose|funcaptcha/i.test(source)
            ? 'arkose'
            : /recaptcha/i.test(source)
              ? 'recaptcha'
              : interstitial
                ? 'challenge'
                : '';
      return { blocking: Boolean(frames.length || widgets.length || interstitial), kind };
    };

    // An employer site (or its CDN) refusing us outright: a rate-limit or block
    // page with no form on it. The server rests the site for every candidate.
    const RATE_LIMIT_RE =
      /too many requests|rate limited|rate limit exceeded|request limit (reached|exceeded)|error 429/;
    const BLOCKED_RE =
      /you have been blocked|you ve been blocked|access denied|access to this page has been denied|request (was )?blocked|unusual traffic|automated (queries|requests|traffic)|error 1020|error 1015|403 forbidden/;
    const detectBlocked = () => {
      const title = norm(document.title || '');
      const body = norm(getBodyText().slice(0, 2500));
      if (getBodyText().length > 2500 || queryAll('form').some(visible)) return '';
      const text = `${title} ${body}`;
      if (RATE_LIMIT_RE.test(text)) return 'rate-limited';
      if (BLOCKED_RE.test(text)) return 'blocked';
      return '';
    };

    const CLICKABLE =
      'a[href], button, [role="button"], input[type="submit"], input[type="button"]';
    const clickables = (root = document) =>
      queryAll(CLICKABLE, root).filter((el) => visible(el) && enabled(el));

    const APPLY_PRIMARY =
      /^(apply|apply now|apply online|apply here|apply today|apply for (this )?(job|position|role)|apply to (this )?(job|position|role)|apply for job|start (my |your |an )?application|begin (my |your )?application|i m interested|i am interested)$/;
    const APPLY_AVOID =
      /linkedin|indeed|seek|glassdoor|ziprecruiter|google|facebook|apple|microsoft|xing|with (my )?resume|autofill|use my last application|apply with|profile/;
    const BOARD_APPLY = /linkedin|indeed|seek|glassdoor|ziprecruiter|xing/;
    const QUICK_APPLY = /quick apply|easy apply|(1|one) click apply/;
    const ON_BOARD_HOST = /(^|\.)(linkedin|indeed|glassdoor|ziprecruiter|seek|xing)\.[a-z.]+$/.test(
      String(location.hostname || '').toLowerCase(),
    );
    const WORKDAY_APPLY_FALLBACK = /autofillWithResume|useMyLastApplication/i;
    const NOT_APPLY =
      /save|share|refer|alert|similar|sign ?in|log ?in|withdraw|applied|email (this|me)|back to/;

    const scanApply = () => {
      let best = null;
      let avoided = null;
      for (const el of clickables()) {
        const label = norm(controlText(el));
        const automation = el.getAttribute('data-automation-id') || '';
        let score = 0;
        if (automation === 'applyManually' || /^apply manually$/.test(label)) score = 100;
        else if (automation === 'adventureButton') score = 90;
        else if (APPLY_PRIMARY.test(label)) score = 80;
        else if (/\bapply\b/.test(label) && label.length <= 40 && !NOT_APPLY.test(label))
          score = 50;
        if (!score) continue;
        const quick = QUICK_APPLY.test(label);
        if (
          APPLY_AVOID.test(label) ||
          quick ||
          /applyWith/i.test(automation) ||
          WORKDAY_APPLY_FALLBACK.test(automation)
        ) {
          const board =
            BOARD_APPLY.test(label) || /applyWith/i.test(automation) || (quick && ON_BOARD_HOST);
          if (
            (WORKDAY_APPLY_FALLBACK.test(automation) || (quick && !APPLY_AVOID.test(label))) &&
            !board
          )
            score = 5;
          else {
            if (!avoided || (board && !avoided.board)) {
              avoided = { label: clip(controlText(el), 60), board };
            }
            continue;
          }
        }
        if (!best || score > best.score) best = { el, label: clip(controlText(el), 60), score };
      }
      return { best, avoided };
    };
    const findApply = () => scanApply().best;

    const SSO =
      /google|linkedin|apple|facebook|microsoft|github|sso|single sign|with (your )?\w+ account/;
    const findAuthSwitch = (to, exclude) => {
      for (const el of clickables()) {
        if (exclude && el === exclude) continue;
        const automation = el.getAttribute('data-automation-id') || '';
        const label = norm(controlText(el));
        if (label.length > 60 || SSO.test(label)) continue;
        if (
          to === 'signup' &&
          (automation === 'createAccountLink' ||
            /create (an |your |new )?account|sign ?up|register/.test(label))
        ) {
          return { el, label: clip(controlText(el), 60) };
        }
        if (
          to === 'signin' &&
          (automation === 'signInLink' ||
            (/sign ?in|log ?in/.test(label) && !/sign ?up|create|register|forgot/.test(label)))
        ) {
          return { el, label: clip(controlText(el), 60) };
        }
      }
      return null;
    };

    const USERNAME_SIG = /e ?mail|user ?name|user ?id|login|account/;
    const USER_FIELD_SIG = /user ?name|user ?id|login ?(name|id)?\b/;
    const CONFIRM_EMAIL_SIG = /(confirm|verify|re ?enter|re ?type|repeat|again)/;
    const authButton = (container) => {
      const buttons = queryAll('button, input[type="submit"], [role="button"]', container).filter(
        (el) =>
          visible(el) &&
          !SSO.test(norm(controlText(el))) &&
          !/forgot|reset|show|hide|cancel|back/.test(norm(controlText(el))),
      );
      const automation = buttons.find((el) =>
        /createAccountSubmitButton|signInSubmitButton/i.test(
          el.getAttribute('data-automation-id') || '',
        ),
      );
      if (automation) return automation;
      const matches = (el) =>
        /create|sign ?up|register|sign ?in|log ?in|continue|next|submit/.test(
          norm(controlText(el)),
        );
      const submits = buttons.filter((el) => el.type === 'submit');
      return submits.find(matches) || submits[0] || buttons.find(matches) || null;
    };

    const detectAuth = () => {
      const passwords = queryAll('input[type="password"]').filter(
        (el) => visible(el) && !el.disabled,
      );
      if (!passwords.length) return null;
      const container =
        passwords[0].closest('form') ||
        passwords[0].closest(
          '[role="dialog"], [data-automation-id*="ccount" i], [data-automation-id*="signIn" i], section, main',
        ) ||
        document.body;
      const inContainer = passwords.filter((el) => container.contains(el));
      const identities = queryAll('input', container).filter((el) => {
        if (!visible(el) || el.disabled) return false;
        const type = String(el.type || 'text').toLowerCase();
        if (type === 'email') return true;
        return (type === 'text' || type === '') && USERNAME_SIG.test(signatureOf(el));
      });
      const username = identities[0];
      const isEmailField = (el) =>
        String(el.type || '').toLowerCase() === 'email' || /e ?mail/.test(signatureOf(el));
      const isConfirm = (el) => CONFIRM_EMAIL_SIG.test(signatureOf(el));
      const emailField = identities.find((el) => isEmailField(el) && !isConfirm(el)) || null;
      const confirmEmailFields = identities.filter((el) => isEmailField(el) && isConfirm(el));
      const userField =
        identities.find((el) => !isEmailField(el) && USER_FIELD_SIG.test(signatureOf(el))) || null;
      const button = authButton(container);
      const buttonLabel = button ? norm(controlText(button)) : '';
      const automation = button?.getAttribute('data-automation-id') || '';
      const headings = norm(
        queryAll('h1, h2, h3, legend', container)
          .map((heading) => textOf(heading, 120))
          .join(' '),
      );
      let mode = 'signin';
      if (/createAccountSubmitButton/i.test(automation)) mode = 'signup';
      else if (/signInSubmitButton/i.test(automation)) mode = 'signin';
      else if (/create|sign ?up|register|join/.test(buttonLabel)) mode = 'signup';
      else if (/sign ?in|log ?in/.test(buttonLabel)) mode = 'signin';
      else if (inContainer.length >= 2) mode = 'signup';
      else if (/create (an |your )?account|sign ?up|register/.test(headings)) mode = 'signup';
      return {
        container,
        mode,
        username,
        emailField,
        confirmEmailFields,
        userField,
        passwords: inContainer.slice(0, 2),
        button,
      };
    };

    const STRONG_CODE =
      /verification|verify|one ?time|\botp\b|passcode|security code|confirmation code|access code|email code/;
    const WEAK_CODE = /\bcode\b|\bpin\b|\btoken\b/;
    const CODE_CONTEXT =
      /verif|we sent|emailed|sent (you )?(a|an|the) (code|email)|check your (e ?mail|inbox)/;
    const NOT_CODE =
      /zip|postal|post code|country|area code|promo|discount|coupon|referral|invite|invitation|source code|code of conduct|dial|phone|tax|requisition|job code|(verify|confirm|re ?enter|repeat) (your )?(e ?mail|password)|email address/;
    const detectCode = () => {
      const inputs = queryAll('input').filter((el) => {
        if (!visible(el) || el.disabled || el.readOnly) return false;
        return ['', 'text', 'tel', 'number'].includes(String(el.type || 'text').toLowerCase());
      });
      const page = norm(getBodyText().slice(0, 4000));
      const otp = inputs.filter((el) => {
        if (el.getAttribute('autocomplete') === 'one-time-code') return true;
        const signature = signatureOf(el);
        if (NOT_CODE.test(signature)) return false;
        return (
          STRONG_CODE.test(signature) || (WEAK_CODE.test(signature) && CODE_CONTEXT.test(page))
        );
      });
      const split = inputs.filter((el) => Number(el.getAttribute('maxlength')) === 1);
      if (
        split.length >= 4 &&
        split.length <= 8 &&
        /verif|code|one time|passcode|otp|security/.test(page)
      ) {
        return { inputs: split, container: groupContainer(split) || document.body };
      }
      if (!otp.length) return null;
      return {
        inputs: [otp[0]],
        container: otp[0].closest('form') || groupContainer([otp[0]]) || document.body,
      };
    };

    const VERIFY_EMAIL =
      /check your (e ?mail|inbox)|verify your (e ?mail|account|email address)|(sent|emailed) (you )?(an? )?(e ?mail|link|verification|code)|confirm your e ?mail|activation (e ?mail|link)|activate your account|verification (e ?mail|link)/;

    const isEmbeddedAtsUrl = (raw) => {
      let parsed;
      try {
        parsed = new URL(raw);
      } catch {
        return false;
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname;
      if (/^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$/.test(host)) {
        return /^\/(?:embed\/)?job_app(?:\/|$)/i.test(path);
      }
      if (
        host === 'jobs.lever.co' ||
        host === 'jobs.ashbyhq.com' ||
        host === 'apply.workable.com' ||
        host === 'jobs.smartrecruiters.com'
      ) {
        return path.startsWith('/');
      }
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.myworkdayjobs\.com$/.test(host)) {
        return path.startsWith('/');
      }
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.bamboohr\.com$/.test(host)) {
        return /^\/(?:careers|jobs)(?:\/|$)/i.test(path);
      }
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.breezy\.hr$/.test(host)) {
        return path.startsWith('/');
      }
      return false;
    };

    const detectEmbedded = () => {
      for (const frame of queryAll('iframe')) {
        const src = String(frame.src || frame.getAttribute('src') || '');
        if (isEmbeddedAtsUrl(src) && visible(frame)) return src;
      }
      return '';
    };

    const markedScope = () =>
      queryAll(`[${SCOPE_ATTR}]`).find((node) => node.isConnected && visible(node)) || null;

    const NEXT_RE =
      /^(next|continue|save and continue|save & continue|save continue|next step|next page|proceed|review|review (my |your )?application|continue to (next step|review)|go to next step|continue application)$/;
    const SUBMIT_RE =
      /^(submit|submit (my |your |this )?application|send (my |your )?application|apply|apply now|submit and finish|finish|complete (my |your )?application|complete|done|send|submit application)$/;
    const NEVER_ADVANCE =
      /back|previous|cancel|draft|later|withdraw|sign out|log ?out|delete|remove|upload|^add |attach|browse|enter manually|dropbox|google drive|clear|edit/;
    const findAdvance = (scope) => {
      const pool = new Set([
        ...queryAll('button, input[type="submit"], input[type="button"], [role="button"]', scope),
        ...queryAll(
          '[data-automation-id="bottom-navigation-next-button"], [data-automation-id="pageFooterNextButton"], [data-automation-id="pageFooterSubmitButton"], [data-automation-id="reviewSubmitButton"], button[data-test="job-apply-submit"], input#submit_app, button.template-btn-submit, button[data-testid="submit-button"]',
        ),
      ]);
      const out = [];
      for (const el of pool) {
        if (!visible(el)) continue;
        const label = norm(controlText(el));
        if (!label || NEVER_ADVANCE.test(label)) continue;
        let kind = '';
        if (NEXT_RE.test(label)) kind = 'next';
        else if (SUBMIT_RE.test(label)) kind = 'submit';
        else if (
          scope !== document.body &&
          el.type === 'submit' &&
          scope.contains(el) &&
          label.length <= 30
        )
          kind = 'submit';
        if (!kind) continue;
        out.push({ el, kind, label: clip(controlText(el), 60), disabled: !enabled(el) });
      }
      return out;
    };

    const fingerprint = (existingScope) => {
      const scope = existingScope === undefined ? findScope() : existingScope;
      const keys = scope
        ? scope.fields
            .slice(0, 60)
            .map((el) => keyFor(el, kindOf(el) === 'radio' ? 'radio' : kindOf(el)))
            .join(',')
        : '';
      const step = queryAll('[aria-current="step"], [data-automation-id="progressBarActiveStep"]')
        .map((el) => textOf(el, 60))
        .join('|');
      return hash(`${location.pathname}|${step}|${keys}`);
    };

    const consentBoxes = (root) => {
      const out = [];
      for (const el of queryAll('input[type="checkbox"]', root).filter(present)) {
        if (yesNoButtons(el).length) continue;
        const label = rawLabel(el);
        const box = el.closest(FIELD_BOX);
        const visibleText = norm(`${label} ${box ? ownText(box, 300) : ''}`);
        const signature = norm(`${visibleText} ${el.name} ${el.id}`);
        const automation = el.getAttribute('data-automation-id') || '';
        const attestation = LEGAL_ATTEST_RE.test(signature);
        const consent =
          attestation ||
          /createAccountCheckbox|agreement|consent|terms/i.test(automation) ||
          (CONSENT_RE.test(signature) && !NOT_CONSENT.test(signature));
        if (!consent) continue;
        const required =
          Boolean(el.required) ||
          el.getAttribute('aria-required') === 'true' ||
          markedRequired(label) ||
          requiredBox(el) ||
          /createAccountCheckbox/i.test(automation);
        out.push({
          el,
          label: cleanLabel(label) || 'Terms and conditions',
          required,
          attestation,
          autoAllowed: privacyOnly(signature) && !CONTRACT_TERMS_RE.test(visibleText),
        });
      }
      return out;
    };

    return {
      CONSENT_RE,
      NOT_CONSENT,
      LEGAL_ATTEST_RE,
      DECLARATION_RE,
      privacyOnly,
      CONTRACT_TERMS_RE,
      SIGNATURE_RE,
      CAPTCHA_FIELD,
      AGREE_OPTION,
      VERIFY_EMAIL,
      eeoKind,
      eeoPick,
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
    };
  };
  return ns;
}
registerAiApplyPageDetect.isPageDep = true;
registerAiApplyPageDetect.provides = '__ljPage.createAiApplyDetectors';
