// Vault value normalization, semantic role resolution, and field signature
// classification for fill.js (pageDep registrar).
export function registerFillMatching() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createFillMatcher) return ns;
  ns.createFillMatcher = function createFillMatcher({ vault, aiApplyCoreOnly, fe }) {
    const nameParts = String(vault.fullName || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const vaultText = (value, max = 400) =>
      typeof value === 'string' ? value.trim().slice(0, max) : '';
    const firstName = vaultText(vault.firstName, 120) || nameParts[0] || '';
    const lastName =
      vaultText(vault.lastName, 120) || (nameParts.length > 1 ? nameParts.slice(1).join(' ') : '');
    const list = (value) =>
      Array.isArray(value)
        ? value.filter((item) => item && typeof item === 'object').slice(0, 10)
        : [];
    const languages = list(vault.languages)
      .map((item) => {
        const language = vaultText(item.language, 60);
        const level = vaultText(item.proficiency, 40);
        return language && level ? `${language} (${level})` : language;
      })
      .filter(Boolean)
      .join(', ');
    const certifications = list(vault.certifications)
      .map((item) => {
        const name = vaultText(item.name, 120);
        const meta = [vaultText(item.issuer, 80), vaultText(String(item.year ?? ''), 4)].filter(
          Boolean,
        );
        return name && meta.length ? `${name} (${meta.join(', ')})` : name;
      })
      .filter(Boolean)
      .join('; ');

    const workHistory = list(vault.workHistory);
    const education = list(vault.education);
    const currentJob = workHistory.find((entry) => entry.current === true) || null;

    const values = {
      fullName: vault.fullName || [firstName, lastName].filter(Boolean).join(' '),
      currentCompany: currentJob ? vaultText(currentJob.company, 160) : '',
      currentTitle: currentJob ? vaultText(currentJob.title, 160) : '',
      firstName,
      lastName,
      preferredName: vaultText(vault.preferredName, 120),
      noticePeriod: vaultText(vault.noticePeriod, 120),
      languages,
      certifications,
      email: vault.email,
      phone: vault.phone,
      location: vault.location,
      address: vault.address,
      addressLine2: vault.addressLine2 || '',
      city: vault.city || '',
      region: vault.region || '',
      postalCode: vault.postalCode || '',
      country: vault.country || '',
      linkedinUrl: vault.linkedinUrl,
      githubUrl: vault.githubUrl,
      portfolioUrl: vault.portfolioUrl,
      salaryExpectation: vault.salaryExpectation,
    };

    const yesNo = (b) => (b === true ? 'yes' : b === false ? 'no' : '');
    const authorized = vault.workAuthorized;
    const sponsorship = vault.needsSponsorship;
    const choices = {
      workAuthorized: yesNo(authorized),
      needsSponsorship: yesNo(sponsorship),
      // "Authorized to work WITHOUT sponsorship?" is one question, not two, and
      // answering it from either field alone inverts on half the population.
      authorizedWithoutSponsorship:
        authorized == null || sponsorship == null
          ? ''
          : yesNo(authorized === true && sponsorship === false),
      willingToRelocate: yesNo(vault.willingToRelocate),
      gender: vault.gender,
      veteranStatus: vault.veteranStatus,
      disabilityStatus: vault.disabilityStatus,
    };

    const roleToValue = {
      fullName: 'fullName',
      firstName: 'firstName',
      lastName: 'lastName',
      email: 'email',
      phone: 'phone',
      location: 'location',
      address: 'address',
      addressLine2: 'addressLine2',
      city: 'city',
      region: 'region',
      postalCode: 'postalCode',
      country: 'country',
      linkedin: 'linkedinUrl',
      github: 'githubUrl',
      portfolio: 'portfolioUrl',
      salary: 'salaryExpectation',
      preferredName: 'preferredName',
      noticePeriod: 'noticePeriod',
      languages: 'languages',
      certifications: 'certifications',
      currentCompany: 'currentCompany',
      currentTitle: 'currentTitle',
    };
    const EXTENDED_KEYS = new Set([
      'preferredName',
      'noticePeriod',
      'languages',
      'certifications',
      'currentCompany',
      'currentTitle',
    ]);
    const roleToChoice = {
      workAuth: 'workAuthorized',
      needsSponsorship: 'needsSponsorship',
      authorizedWithoutSponsorship: 'authorizedWithoutSponsorship',
      willingToRelocate: 'willingToRelocate',
      gender: 'gender',
      veteranStatus: 'veteranStatus',
      disabilityStatus: 'disabilityStatus',
    };
    const locationParts = String(vault.location || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const cityFromLocation =
      locationParts.length >= 2 && !/\bremote\b/i.test(locationParts[0]) ? locationParts[0] : '';
    const roleValue = (role) => {
      if (role in roleToValue) {
        if (
          aiApplyCoreOnly &&
          (roleToValue[role] === 'salaryExpectation' || EXTENDED_KEYS.has(roleToValue[role]))
        )
          return '';
        if (role === 'city') return values.city || cityFromLocation;
        return values[roleToValue[role]] || '';
      }
      if (role in roleToChoice) return aiApplyCoreOnly ? '' : choices[roleToChoice[role]] || '';
      return '';
    };

    const CONSENT_ROLES = new Set([
      'gender',
      'veteranStatus',
      'disabilityStatus',
      'race',
      'ethnicity',
      'eeo',
    ]);
    const consentRe =
      /gender|\bsex\b|\brace\b|ethnicit|hispanic|latino|veteran|military\s+status|disabilit|\bdisabled\b|\beeo\b|equal\s+employment|i\s+(agree|consent|certify|acknowledge|attest|authorize|understand)\b|terms\s+(of|and)|privacy\s+policy|\bsignature\b|\b(certify|attest|acknowledge)\b|\bsign\s+(your|my|full|legal)\s+name\b|i\s+hereby|completed\s+by\s+a\s+person|completing\s+this\s+application\s+myself/;

    const notOwnName =
      /school|college|univers|company|employer|organi[sz]ation|institution|reference|referee|referral|\breferr(?:er|ed)\b|supervisor|manager|recruiter|interviewer|contact[\s_-]*name|emergency|spouse|dependent|parent|guardian|relative|user ?name|nickname|preferred|middle|maiden|pronunciation|pet|file ?name|full[\s_-]*legal[\s_-]*entity/;
    const notOwnContact =
      /school|college|univers|company|employer|organi[sz]ation|institution|reference|referee|referral|\breferr(?:er|ed)\b|supervisor|manager|recruiter|interviewer|emergency|spouse|dependent|parent|guardian|relative/;

    const norm = (s) =>
      String(s == null ? '' : s)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const labelFor = (el) => fe.labelText(el);

    const coreFieldNames = {
      fullName: ['name', 'full name', 'legal name'],
      firstName: ['first name', 'given name'],
      lastName: ['last name', 'family name', 'surname'],
      email: ['email', 'email address', 'contact email', 'best email'],
      phone: [
        'phone',
        'mobile',
        'phone number',
        'telephone number',
        'contact phone',
        'contact number',
      ],
      location: ['city', 'location', 'current city', 'current location', 'city of residence'],
      addressLine2: [
        'address line 2',
        'apartment',
        'apt',
        'suite',
        'apt suite',
        'apartment suite unit',
      ],
      city: ['city', 'town', 'current city', 'city of residence'],
      region: ['state', 'province', 'state province', 'state or province', 'region'],
      postalCode: [
        'zip',
        'zip code',
        'postal code',
        'postcode',
        'zip postal code',
        'postal zip code',
      ],
      country: ['country', 'country of residence', 'current country'],
      address: [
        'address',
        'street address',
        'address line',
        'address line 1',
        'mailing address',
        'home address',
      ],
      noticePeriod: ['notice period', 'current notice period', 'notice period required'],
      currentCompany: [
        'current company',
        'current employer',
        'current company name',
        'current or most recent employer',
        'current or most recent company',
        'most recent employer',
        'present employer',
      ],
      currentTitle: [
        'current title',
        'current job title',
        'current role',
        'current position',
        'current or most recent job title',
        'most recent job title',
      ],
      languages: [
        'languages',
        'languages spoken',
        'spoken languages',
        'language skills',
        'other languages',
        'foreign languages',
        'languages you speak',
      ],
      certifications: [
        'certifications',
        'certificates',
        'professional certifications',
        'relevant certifications',
        'licenses and certifications',
        'licenses certifications',
        'certifications and licenses',
      ],
      linkedinUrl: ['linkedin', 'linkedin profile', 'linkedin profile url', 'linkedin url'],
      githubUrl: ['github', 'github profile', 'github profile url', 'github url'],
      portfolioUrl: [
        'portfolio',
        'portfolio url',
        'portfolio link',
        'website',
        'personal website',
        'website url',
        'personal site',
      ],
    };

    const humanFieldLabel = (el) =>
      String(
        el.labels?.[0]?.textContent ||
          labelFor(el).trim() ||
          el.getAttribute('aria-label') ||
          el.placeholder ||
          '',
      ).trim();

    // "Confirm your email" asks for the same address again.
    const repeated = (field) =>
      field
        .replace(/^(?:please )?(?:confirm|verify|re ?enter|re ?type|repeat) /, '')
        .replace(/ (?:confirmation|again)(?= (?:required|optional)$|$)/, '');

    const coreFieldMatches = (raw, key) => {
      const text = norm(String(raw).replace(/([a-z])([A-Z])/g, '$1 $2'));
      const field = (key === 'email' ? repeated(text) : text)
        .replace(/\blinked in\b/g, 'linkedin')
        .replace(/\bgit hub\b/g, 'github')
        .replace(
          /^(?:(?:what is|what s|what are) your |please (?:enter|provide) (?:your )?|(?:enter|provide) (?:your )?|your |applicant |candidate )/,
          '',
        )
        .replace(/ (?:required|optional)$/, '');
      return coreFieldNames[key]?.includes(field) || false;
    };

    const coreGenericField = (el, key) => {
      const human = humanFieldLabel(el);
      if (human) return coreFieldMatches(human, key);
      if (coreFieldMatches(fe.rawLabel(el), key)) return true;
      if (el.tagName !== 'INPUT') return false;
      return [el.name, el.id, el.getAttribute('autocomplete')].some((value) =>
        coreFieldMatches(value || '', key),
      );
    };

    const extensionField = (el) =>
      [humanFieldLabel(el), el.name, el.id].some((raw) =>
        /^(?:(?:phone|tel|telephone|mobile|work|office)\s+)?ext(?:ension)?(?:\s+(?:number|no))?$/.test(
          norm(String(raw || '').replace(/([a-z])([A-Z])/g, '$1 $2')),
        ),
      );

    const coreHumanField = (el, key) => {
      const human = humanFieldLabel(el);
      return human ? coreFieldMatches(human, key) : coreGenericField(el, key);
    };

    const rules = [
      {
        re: /preferred[\s_-]*(?:first[\s_-]*)?name|nick[\s_-]*name|\bgoes[\s_-]+by\b/,
        key: 'preferredName',
        unless: new RegExp(`${notOwnContact.source}|pronunciation|pronoun`),
      },
      { re: /notice[\s_-]*period/, key: 'noticePeriod', exactLabel: true },
      { re: /language/, key: 'languages', exactLabel: true },
      { re: /certific|licen[cs]e/, key: 'certifications', exactLabel: true },
      { re: /company|employer/, key: 'currentCompany', exactLabel: true },
      { re: /title|role|position/, key: 'currentTitle', exactLabel: true },
      { re: /e-?mail/, key: 'email', unless: notOwnContact },
      {
        re: /phone|mobile|\btel\b|telephone/,
        key: 'phone',
        unless: new RegExp(`${notOwnContact.source}|smartphone`),
        skip: (el) => extensionField(el),
      },
      { re: /first[\s_-]*name|given[\s_-]*name|\bfname\b/, key: 'firstName', unless: notOwnName },
      {
        re: /last[\s_-]*name|surname|family[\s_-]*name|\blname\b/,
        key: 'lastName',
        unless: notOwnName,
      },
      {
        re: /full[\s_-]*name|your[\s_-]*name|legal[\s_-]*name|(^|[^a-z])name([^a-z]|$)/,
        key: 'fullName',
        unless: notOwnName,
      },
      { re: /linked ?in/, key: 'linkedinUrl', unless: notOwnContact },
      { re: /git ?hub/, key: 'githubUrl', unless: notOwnContact },
      {
        re: /portfolio|personal[\s_-]*(web)?site|\bwebsite\b|\bblog\b/,
        key: 'portfolioUrl',
        unless: notOwnContact,
      },
      {
        re: /address[\s_-]*line[\s_-]*2|apartment|\bapt\b|\bsuite\b|(^|[\s_-])unit($|[\s_-])/,
        key: 'addressLine2',
        fieldLike: true,
        unless: new RegExp(`${notOwnContact.source}|e-?mail|business|organi[sz]ational`),
      },
      {
        re: /\bzip\b|zip[\s_-]*code|postal[\s_-]*code|post[\s_-]*code|postcode/,
        key: 'postalCode',
        inputOnly: true,
        unless: notOwnContact,
      },
      {
        re: /(^|[\s_-])state($|[\s_-])|province|(^|[\s_-])region($|[\s_-])|address[\s_-]*level1/,
        key: 'region',
        fieldLike: true,
        unless: new RegExp(`${notOwnContact.source}|statement|united[\\s_-]*states|status`),
      },
      {
        re: /(^|[\s_-])country($|[\s_-])|country[\s_-]*name|country[\s_-]*of[\s_-]*residence/,
        key: 'country',
        fieldLike: true,
        unless: new RegExp(`${notOwnContact.source}|citizen|birth|origin|nationality|code`),
      },
      {
        re: /\bcity\b|\btown\b|address[\s_-]*level2/,
        key: 'city',
        fieldLike: true,
        unless: new RegExp(
          `${notOwnContact.source}|preferred|preference|desired|job[\\s_-]*location|office[\\s_-]*location`,
        ),
      },
      {
        re: /\bcity\b|(^|[\s_-])location($|[\s_-])|current[\s_-]*(?:city|location)|home[\s_-]*location/,
        key: 'location',
        unless: new RegExp(
          `${notOwnContact.source}|preferred|preference|desired|job[\\s_-]*location|office[\\s_-]*location`,
        ),
      },
      {
        re: /(^|[\s_-])address($|[\s_-])|street[\s_-]*address|mailing[\s_-]*address|home[\s_-]*address|address[\s_-]*line|residential[\s_-]*address/,
        key: 'address',
        unless: new RegExp(
          `${notOwnContact.source}|e-?mail|ip[\\s_-]*address|web[\\s_-]*address|line[\\s_-]*2|apartment|suite`,
        ),
      },
      {
        re: /salary[\s_-]*expectation|expected[\s_-]*(?:salary|compensation|pay)|desired[\s_-]*(?:salary|compensation|pay)|pay[\s_-]*expectation/,
        key: 'salaryExpectation',
        unless: notOwnContact,
      },
    ];

    const withoutSponsor =
      /without\s+(requiring\s+|needing\s+|the\s+need\s+for\s+|obtaining\s+)?(visa\s+)?sponsor/;
    const reversedChoice = /\b(no|not|never|unwilling|unable|cannot|can't|won't|don't|doesn't)\b/;
    const sponsorRe = /sponsor|visa\s+support|h-?1b/;
    const needsSponsorRe =
      /\b(?:requir\w*|need\w*)\b[^?]*(?:sponsor|visa\s+support|h-?1b)|(?:sponsor\w*|visa\s+support|h-?1b)[^?]*\b(?:requir\w*|need\w*)\b/;
    const relocateRe =
      /\b(?:are|would|will|can|could|do)\s+you\s+(?:(?:willing|able|open|prepared)\s+to\s+|agree\s+to\s+|plan\s+to\s+|intend\s+to\s+)?relocate\b|(?:open|willing)[\s_-]*to[\s_-]*relocat(?:e|ion|ing)\b/;
    const relocationHelpRe =
      /assist|package|reimburs|expense|\bcosts?\b|support|help|accommodation|housing/;
    const workAuthRe =
      /legally\s+authoriz|authoriz(ed|ation)\s+to\s+work|eligible\s+to\s+work|right\s+to\s+work|work\s+authoriz/;
    const notSponsorOnly = new RegExp(
      `${withoutSponsor.source}|${workAuthRe.source}|${reversedChoice.source}|relocat|accommodation|housing`,
    );
    const notAuthOnly = new RegExp(
      `${withoutSponsor.source}|${sponsorRe.source}|${reversedChoice.source}`,
    );
    // The server's rules for places (profile_answers.go): a question about a country gets
    // the general answer only when the candidate can work there.
    const COUNTRIES = new Map(
      'united states|u s|usa|u s a|united states of america;united kingdom|uk|u k|great britain|britain|england|northern ireland;canada;australia;new zealand;ireland;germany;france;netherlands|the netherlands;spain;portugal;italy;poland;sweden;norway;denmark;finland;switzerland;austria;belgium;india;singapore;japan;israel;mexico;brazil;united arab emirates|uae;egypt;south africa;european union|eu'
        .split(';')
        .flatMap((entry) => {
          const names = entry.split('|');
          return names.map((name) => [name, names[0]]);
        }),
    );
    // "us" and "america" name the country only where a country is expected.
    const countryNamed = (place) => {
      const name = norm(place);
      return COUNTRIES.get(name) || (/^(?:the )?us$|^america$/.test(name) ? 'united states' : '');
    };
    const listed = Array.isArray(vault.authorizedCountries)
      ? vault.authorizedCountries.filter((item) => typeof item === 'string' && item.trim())
      : [];
    const home = vault.country || fe.countryOf(vault.location);
    const workCountries = (listed.length ? listed : authorized === true && home ? [home] : []).map(
      (item) => countryNamed(item) || norm(item),
    );
    const PLACE_ASKED =
      /\b(?:work|working|employment|employed|live|reside)\s+(?:in|within|inside)\s+(?:the\s+)?([a-z][a-z ]{1,40}?)(?:\s+(?:and|or|without|with|for|as|if|on)\b|$)/;
    const NO_PLACE =
      /^(?:this|that|stated|specified|listed|posted|our|your|the|a|an|any|which|where|country|countries|location|role|position|job|office|company|team|person|area|region)\b/;
    // undefined: no place named. false: one the candidate did not list, or one that is unclear.
    const mayWorkThere = (sig) => {
      const text = norm(sig);
      const named = new Set(
        [...COUNTRIES].filter(([alias]) => ` ${text} `.includes(` ${alias} `)).map(([, c]) => c),
      );
      const place = PLACE_ASKED.exec(text)?.[1] || '';
      if (place && !NO_PLACE.test(place)) {
        const country = countryNamed(place);
        if (country) named.add(country);
        else if (!named.size) return false;
      }
      if (!named.size) return undefined;
      return named.size === 1 && workCountries.includes([...named][0]);
    };
    const choiceRules = aiApplyCoreOnly
      ? []
      : [
          {
            re: withoutSponsor,
            key: 'authorizedWithoutSponsorship',
            unless: reversedChoice,
            answer: (value, there) => (there === (value === 'yes') ? value : ''),
          },
          {
            re: needsSponsorRe,
            key: 'needsSponsorship',
            label: /^(?:needs )?(?:visa |employment )?sponsorship$/,
            unless: notSponsorOnly,
            answer: (value, there) =>
              value === 'yes' || there || !workCountries.length ? value : '',
          },
          {
            re: workAuthRe,
            key: 'workAuthorized',
            unless: notAuthOnly,
            answer: (_value, there) => (there ? 'yes' : ''),
          },
          {
            re: relocateRe,
            key: 'willingToRelocate',
            label: /^relocation$/,
            unless: new RegExp(`${relocationHelpRe.source}|${reversedChoice.source}`),
          },
        ];
    // The profile's yes or no for a question, or null when it does not settle it.
    const choiceFor = (sig, question) => {
      if (notOwnContact.test(sig)) return null;
      const asked = norm(question).replace(/ (?:required|optional)$/, '');
      const rule = choiceRules.find(
        ({ re, label, unless }) => (re.test(sig) || label?.test(asked)) && !unless.test(sig),
      );
      if (!rule) return null;
      const there = rule.answer ? mayWorkThere(sig) : undefined;
      const value = choices[rule.key];
      const target = there === undefined ? value : rule.answer(value, there);
      return target ? { key: rule.key, target } : null;
    };

    const signature = (el) =>
      [
        el.name,
        el.id,
        el.placeholder,
        el.getAttribute('aria-label') || '',
        el.getAttribute('autocomplete') || '',
        fe.rawLabel(el),
      ]
        .join(' ')
        .toLowerCase();

    const choiceSignature = (el) => {
      if (String(el.type || '').toLowerCase() !== 'radio') return signature(el);
      const group = el.closest('fieldset, [role="radiogroup"], [role="group"]');
      return [
        el.name,
        el.getAttribute('aria-label') || '',
        group?.getAttribute('aria-label') || '',
        group?.querySelector('legend')?.textContent || '',
      ]
        .join(' ')
        .toLowerCase();
    };

    const unsafeProfileField = (el, role) => {
      const sig = role in roleToChoice ? choiceSignature(el) : signature(el);
      if (consentRe.test(sig)) return true;
      if (aiApplyCoreOnly && role in roleToValue && !coreHumanField(el, roleToValue[role]))
        return true;
      if (role === 'fullName' || role === 'firstName' || role === 'lastName') {
        return notOwnName.test(sig);
      }
      return (role in roleToValue || role in roleToChoice) && notOwnContact.test(sig);
    };

    const questionText = (el) =>
      [el.getAttribute('aria-label') || '', el.placeholder || '', fe.rawLabel(el)].join(' ');

    return {
      values,
      choices,
      workHistory,
      education,
      roleToValue,
      EXTENDED_KEYS,
      roleToChoice,
      roleValue,
      CONSENT_ROLES,
      consentRe,
      notOwnName,
      notOwnContact,
      rules,
      reversedChoice,
      choiceFor,
      norm,
      labelFor,
      coreGenericField,
      signature,
      unsafeProfileField,
      choiceSignature,
      questionText,
    };
  };
  return ns;
}
registerFillMatching.isPageDep = true;
registerFillMatching.provides = '__ljPage.createFillMatcher';
