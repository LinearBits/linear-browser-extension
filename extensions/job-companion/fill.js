// Pure DOM autofill routine, injected into the page via chrome.scripting. Kept
// in its own module so it can be unit-tested in isolation. Must be self-contained
// (no closure references) because chrome.scripting.executeScript serializes it.

// Declared support level per provider, so the popup can say what will happen
// before the user clicks Autofill. Kept as a standalone export (the injected
// function carries its own copy on each atsMaps entry to stay self-contained).
//   full        — core fields + screening answers + document attachment hints
//   core        — identity, contact, location, work authorization, links, resume
//   best-effort — legacy/opaque markup; identity + contact only, may miss fields
export const PROVIDER_SUPPORT = {
  greenhouse: 'full',
  lever: 'full',
  ashby: 'full',
  smartrecruiters: 'full',
  workable: 'full',
  workday: 'core',
  icims: 'core',
  taleo: 'best-effort',
  ziprecruiter: 'core',
  glassdoor: 'core',
  indeed: 'core',
  breezy: 'full',
  bamboohr: 'full',
  rippling: 'full',
  gem: 'full',
  jobvite: 'core',
  jazzhr: 'full',
  recruitee: 'full',
  personio: 'full',
  pinpoint: 'full',
  dover: 'full',
  successfactors: 'core',
};

// Where a coverage-telemetry counter object lives in extension-local storage.
// Only per-provider selector hit-rate integers are stored — never page content.
export const COVERAGE_STORAGE_KEY = 'jobs:autofill:coverage';

/**
 * Fills empty, matching form fields from the vault.
 * Runs four passes: high-confidence per-ATS selectors first, then a generic
 * label/name/placeholder signature match for anything still empty, then selects
 * and radio groups. Never fills a field it can't identify with confidence.
 *
 * The per-ATS registry is declarative: each mapped field is a descriptor
 * `{ selector, role, strategy, required? }`, where `role` is a semantic key
 * (`email`, `phone`, `firstName`, `linkedin`, `workAuth`, `resumeFile`, …) and
 * `strategy` is one of `text|select|radio|file|contenteditable`. The generic
 * filler stays provider-agnostic — the map drives it.
 *
 * @param {object} vault vault fields, plus `answers` [{question, answer}]
 * @param {string} [href] page URL (injectable for tests)
 * @param {object} [report] optional out-param; when a plain object is passed it
 *   receives `{ provider, support, coverage, fields }` describing every mapped
 *   field's outcome (filled / skipped / not-found / consent / attach). The
 *   numeric return is unchanged so existing callers keep working.
 * @returns {number} how many fields were filled
 */
export function fillFormFromVault(vault, href, report) {
  const probeOnly = vault === null;
  vault = vault && typeof vault === 'object' ? vault : {};
  const aiApplyCoreOnly = vault.aiApplyCoreOnly === true;
  const expectedPageUrl = aiApplyCoreOnly ? vault.aiApplyExpectedUrl : vault.expectedPageUrl;
  if (
    (aiApplyCoreOnly || typeof expectedPageUrl === 'string') &&
    (typeof location === 'undefined' || expectedPageUrl !== location.href)
  ) {
    return -1;
  }
  const url = (href || (typeof location !== 'undefined' ? location.href : '') || '').toLowerCase();

  const nameParts = String(vault.fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const values = {
    fullName: vault.fullName,
    firstName: nameParts[0] || '',
    lastName: nameParts.length > 1 ? nameParts.slice(1).join(' ') : '',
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

  // Vault answers to yes/no and EEO questions, flattened to the option text we
  // want picked. '' means "not in the vault" and is skipped, same as `values`.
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

  // Known ATS field maps — exact selectors beat guessing from labels. Each field
  // is a declarative descriptor { selector, role, strategy, required? }; the
  // generic filler below reads roles and never hard-codes a provider. `support`
  // mirrors PROVIDER_SUPPORT but is carried here so the injected function stays
  // self-contained. Consent-bearing roles (gender/veteran/disability) are mapped
  // for honest coverage reporting but are never written — see CONSENT_ROLES.
  const atsMaps = [
    {
      name: 'Greenhouse',
      id: 'greenhouse',
      support: 'full',
      test: /(^|\.)(greenhouse\.io|grnh\.se)$/i,
      fields: [
        { selector: '#first_name', role: 'firstName', strategy: 'text', required: true },
        { selector: '#last_name', role: 'lastName', strategy: 'text', required: true },
        { selector: '#email', role: 'email', strategy: 'text', required: true },
        { selector: '#phone', role: 'phone', strategy: 'text' },
        { selector: 'input[autocomplete="address-level2"]', role: 'location', strategy: 'text' },
        {
          selector:
            'input[type="file"]#resume, input[type="file"][name*="resume" i], input[type="file"]',
          role: 'resumeFile',
          strategy: 'file',
        },
        { selector: 'select#gender', role: 'gender', strategy: 'select' },
        { selector: 'select#veteran_status', role: 'veteranStatus', strategy: 'select' },
        { selector: 'select#disability_status', role: 'disabilityStatus', strategy: 'select' },
      ],
    },
    {
      name: 'Lever',
      id: 'lever',
      support: 'full',
      test: /(^|\.)lever\.co$/i,
      fields: [
        { selector: 'input[name="name"]', role: 'fullName', strategy: 'text', required: true },
        { selector: 'input[name="email"]', role: 'email', strategy: 'text', required: true },
        { selector: 'input[name="phone"]', role: 'phone', strategy: 'text' },
        { selector: 'input[name="location"]', role: 'location', strategy: 'text' },
        { selector: 'input[name="urls[LinkedIn]"]', role: 'linkedin', strategy: 'text' },
        { selector: 'input[name="urls[GitHub]"]', role: 'github', strategy: 'text' },
        { selector: 'input[name="urls[Portfolio]"]', role: 'portfolio', strategy: 'text' },
        {
          selector:
            'input[type="file"][name="resume"], input[name="resume"][type="file"], input[type="file"]',
          role: 'resumeFile',
          strategy: 'file',
        },
      ],
    },
    {
      name: 'Workday',
      id: 'workday',
      support: 'core',
      // Hostname-only: substring `workday` elsewhere (blog posts, etc.) must not select Workday maps.
      test: /(^|\.)(myworkdayjobs\.com|myworkdaysite\.com)$/i,
      fields: [
        {
          selector: '[data-automation-id="legalNameSection_firstName"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: '[data-automation-id="legalNameSection_lastName"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: '[data-automation-id="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: '[data-automation-id="phone-number"]', role: 'phone', strategy: 'text' },
        {
          selector: '[data-automation-id="addressSection_city"]',
          role: 'city',
          strategy: 'text',
        },
        {
          selector:
            '[data-automation-id="file-upload-input-ref"], [data-automation-id="resumeSection"] input[type="file"], input[type="file"]',
          role: 'resumeFile',
          strategy: 'file',
        },
      ],
    },
    {
      name: 'Ashby',
      id: 'ashby',
      support: 'full',
      test: /(^|\.)ashbyhq\.com$/i,
      fields: [
        {
          selector: 'input[name="_systemfield_name"]',
          role: 'fullName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="_systemfield_email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="_systemfield_phone"]', role: 'phone', strategy: 'text' },
        {
          selector: 'input[name="_systemfield_linkedin"], input[name*="linkedin" i]',
          role: 'linkedin',
          strategy: 'text',
        },
        { selector: 'input[name*="github" i]', role: 'github', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'SmartRecruiters',
      id: 'smartrecruiters',
      support: 'full',
      test: /(^|\.)smartrecruiters\.com$/i,
      fields: [
        {
          selector: 'input[name="firstName"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="lastName"]', role: 'lastName', strategy: 'text', required: true },
        { selector: 'input[name="email"]', role: 'email', strategy: 'text', required: true },
        { selector: 'input[name="phoneNumber"]', role: 'phone', strategy: 'text' },
        {
          selector: 'input[name="linkedinProfileUrl"], input[name*="linkedin" i]',
          role: 'linkedin',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Workable',
      id: 'workable',
      support: 'full',
      test: /(^|\.)workable\.com$/i,
      fields: [
        {
          selector: 'input[name="firstname"], input[id="firstname"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="lastname"], input[id="lastname"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[id="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], input[id="phone"]', role: 'phone', strategy: 'text' },
        {
          selector: 'input[name="address"], input[id="address"]',
          role: 'location',
          strategy: 'text',
        },
        {
          selector: 'input[name="linkedin"], input[id="linkedin"], input[name*="linkedin" i]',
          role: 'linkedin',
          strategy: 'text',
        },
        {
          selector: 'input[name*="github" i], input[id*="github" i]',
          role: 'github',
          strategy: 'text',
        },
        {
          selector: 'input[type="file"][name*="resume" i], input[type="file"]',
          role: 'resumeFile',
          strategy: 'file',
        },
      ],
    },
    {
      name: 'iCIMS',
      id: 'icims',
      support: 'core',
      test: /(^|\.)icims\.com$/i,
      fields: [
        {
          selector:
            'input[id*="firstname" i], input[name*="firstname" i], input[name*="first_name" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector:
            'input[id*="lastname" i], input[name*="lastname" i], input[name*="last_name" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="email" i], input[name*="email" i]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="phone" i], input[name*="phone" i]',
          role: 'phone',
          strategy: 'text',
        },
        {
          selector: 'input[id*="city" i], input[name*="city" i], input[id*="addresscity" i]',
          role: 'location',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Taleo',
      id: 'taleo',
      support: 'best-effort',
      test: /(^|\.)taleo\.net$/i,
      fields: [
        {
          selector: 'input[id*="firstname" i], input[name*="firstname" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="lastname" i], input[name*="lastname" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="email" i], input[name*="email" i]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="phone" i], input[name*="phone" i]',
          role: 'phone',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'ZipRecruiter',
      id: 'ziprecruiter',
      support: 'core',
      test: /(^|\.)ziprecruiter\.(com|co\.uk)$/i,
      fields: [
        {
          selector: 'input[name="name"], input[id="name"]',
          role: 'fullName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[id="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], input[id="phone"]', role: 'phone', strategy: 'text' },
        {
          selector: 'input[name="city"], input[name="location"]',
          role: 'location',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Glassdoor',
      id: 'glassdoor',
      support: 'core',
      test: /(^|\.)glassdoor\.(com|co\.[a-z]{2}|ca|co\.uk)$/i,
      fields: [
        {
          selector: 'input[name="firstName"], input[id="firstName"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="lastName"], input[id="lastName"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[id="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="phoneNumber"], input[name="phone"]',
          role: 'phone',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Indeed',
      id: 'indeed',
      support: 'core',
      test: /(^|\.)indeed\.com$/i,
      fields: [
        {
          selector:
            'input[id*="applicant.name"], input[name="applicant.name" i], input[name="name" i]',
          role: 'fullName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="applicant.email"], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[id*="applicant.phoneNumber"], input[type="tel"]',
          role: 'phone',
          strategy: 'text',
        },
        { selector: 'input[id*="applicant.location"]', role: 'location', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Breezy HR',
      id: 'breezy',
      support: 'full',
      test: /(^|\.)breezy\.hr$/i,
      fields: [
        {
          selector: 'input[name="name"], #name',
          role: 'fullName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], #email',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], #phone', role: 'phone', strategy: 'text' },
        { selector: 'input[name="location"], #location', role: 'location', strategy: 'text' },
        {
          selector: 'input[name="linkedin"], input[placeholder*="linkedin" i]',
          role: 'linkedin',
          strategy: 'text',
        },
        {
          selector: 'input[name="github"], input[placeholder*="github" i]',
          role: 'github',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'BambooHR',
      id: 'bamboohr',
      support: 'full',
      test: /(^|\.)bamboohr\.com$/i,
      fields: [
        {
          selector: 'input[name="firstName"], #firstName',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="lastName"], #lastName',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], #email',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], #phone', role: 'phone', strategy: 'text' },
        { selector: 'input[name="streetAddress"]', role: 'address', strategy: 'text' },
        { selector: 'input[name="city"]', role: 'location', strategy: 'text' },
        { selector: 'input[name*="linkedin" i]', role: 'linkedin', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Rippling',
      id: 'rippling',
      support: 'full',
      test: /(^|\.)rippling\.com$/i,
      fields: [
        {
          selector: 'input[name="first_name"], input[name="firstName"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="last_name"], input[name="lastName"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[name*="linkedin" i]', role: 'linkedin', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Gem',
      id: 'gem',
      support: 'full',
      test: /(^|\.)gem\.com$/i,
      fields: [
        {
          selector: 'input[name="firstName"], input[name="first_name"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="lastName"], input[name="last_name"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="phone"], input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[name*="linkedin" i]', role: 'linkedin', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Jobvite',
      id: 'jobvite',
      support: 'core',
      test: /(^|\.)jobvite\.com$/i,
      fields: [
        {
          selector: 'input[name*="firstName" i], input[id*="firstname" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="lastName" i], input[id*="lastname" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="email" i], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name*="phone" i], input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'JazzHR',
      id: 'jazzhr',
      support: 'full',
      test: /(^|\.)applytojob\.com$/i,
      fields: [
        {
          selector: '#resumator-firstname-value, input[name*="first_name" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: '#resumator-lastname-value, input[name*="last_name" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: '#resumator-email-value, input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: '#resumator-phone-value, input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Recruitee',
      id: 'recruitee',
      support: 'full',
      test: /(^|\.)recruitee\.com$/i,
      fields: [
        {
          selector: 'input[name="candidate[name]"], input[name="name"]',
          role: 'fullName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="candidate[email]"], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="candidate[phone]"], input[type="tel"]',
          role: 'phone',
          strategy: 'text',
        },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Personio',
      id: 'personio',
      support: 'full',
      test: /(^|\.)personio\.(de|com)$/i,
      fields: [
        {
          selector: 'input[name="first_name"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name="last_name"]', role: 'lastName', strategy: 'text', required: true },
        { selector: 'input[name="email"]', role: 'email', strategy: 'text', required: true },
        { selector: 'input[name="phone"]', role: 'phone', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Pinpoint',
      id: 'pinpoint',
      support: 'full',
      test: /(^|\.)pinpointhq\.com$/i,
      fields: [
        {
          selector: 'input[name*="first_name" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="last_name" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="email" i], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name*="phone" i], input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'Dover',
      id: 'dover',
      support: 'full',
      test: /(^|\.)dover\.(com|io)$/i,
      fields: [
        {
          selector: 'input[name="firstName"], input[name="first_name"]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="lastName"], input[name="last_name"]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="email"], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name="phoneNumber"], input[type="tel"]',
          role: 'phone',
          strategy: 'text',
        },
        { selector: 'input[name*="linkedin" i]', role: 'linkedin', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
    {
      name: 'SuccessFactors',
      id: 'successfactors',
      support: 'core',
      test: /(^|\.)(successfactors\.(com|eu)|sapsf\.(com|eu))$/i,
      fields: [
        {
          selector: 'input[name*="firstName" i], input[id*="firstName" i]',
          role: 'firstName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="lastName" i], input[id*="lastName" i]',
          role: 'lastName',
          strategy: 'text',
          required: true,
        },
        {
          selector: 'input[name*="email" i], input[type="email"]',
          role: 'email',
          strategy: 'text',
          required: true,
        },
        { selector: 'input[name*="phone" i], input[type="tel"]', role: 'phone', strategy: 'text' },
        { selector: 'input[type="file"]', role: 'resumeFile', strategy: 'file' },
      ],
    },
  ];

  // Semantic role → vault value resolution. The map's roles are provider-agnostic;
  // this is the one place they meet the vault shape, keeping the filler generic.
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
  };
  const roleToChoice = {
    workAuth: 'workAuthorized',
    needsSponsorship: 'needsSponsorship',
    authorizedWithoutSponsorship: 'authorizedWithoutSponsorship',
    willingToRelocate: 'willingToRelocate',
    gender: 'gender',
    veteranStatus: 'veteranStatus',
    disabilityStatus: 'disabilityStatus',
  };
  // A field mapped as City takes "Austin" from "Austin, TX, USA" when the vault has
  // no separate city; the whole location string is never a city.
  const locationParts = String(vault.location || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const cityFromLocation =
    locationParts.length >= 2 && !/\bremote\b/i.test(locationParts[0]) ? locationParts[0] : '';
  const roleValue = (role) => {
    if (role in roleToValue) {
      if (aiApplyCoreOnly && roleToValue[role] === 'salaryExpectation') return '';
      if (role === 'city') return values.city || cityFromLocation;
      return values[roleToValue[role]] || '';
    }
    if (role in roleToChoice) return aiApplyCoreOnly ? '' : choices[roleToChoice[role]] || '';
    return '';
  };

  // Consent-bearing roles are policy no-write: EEO demographics, veteran and
  // disability status. Even with a vault value present, these stay user-entered.
  const CONSENT_ROLES = new Set([
    'gender',
    'veteranStatus',
    'disabilityStatus',
    'race',
    'ethnicity',
    'eeo',
  ]);
  // Signature guard for the generic passes: a field asking for EEO demographics,
  // veteran/disability status, or an agreement/attestation/certification is never
  // auto-filled. Deliberately narrow so it never catches work-authorization or
  // visa-sponsorship yes/no questions, which are core fields we do fill.
  const consentRe =
    /gender|\bsex\b|\brace\b|ethnicit|hispanic|latino|veteran|military\s+status|disabilit|\bdisabled\b|\beeo\b|equal\s+employment|i\s+(agree|consent|certify|acknowledge|attest|authorize|understand)\b|terms\s+(of|and)|privacy\s+policy|\bsignature\b|\b(certify|attest|acknowledge)\b|\bsign\s+(your|my|full|legal)\s+name\b|i\s+hereby|completed\s+by\s+a\s+person|completing\s+this\s+application\s+myself/;

  // The bare-"name" catch-all below is broad, so never apply it to a field that
  // is plainly asking for somebody/something else's name.
  const notOwnName =
    /school|college|univers|company|employer|organi[sz]ation|institution|reference|referee|referral|\breferr(?:er|ed)\b|supervisor|manager|recruiter|interviewer|contact[\s_-]*name|emergency|spouse|dependent|parent|guardian|relative|user ?name|nickname|preferred|middle|maiden|pronunciation|pet|file ?name|full[\s_-]*legal[\s_-]*entity/;
  const notOwnContact =
    /school|college|univers|company|employer|organi[sz]ation|institution|reference|referee|referral|\breferr(?:er|ed)\b|supervisor|manager|recruiter|interviewer|emergency|spouse|dependent|parent|guardian|relative/;

  // Generic fallback: match a field's combined signature text.
  const rules = [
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
    // Address parts sit ahead of the street-address and location rules; an
    // empty vault value falls through to them.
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

  // Generic fallback for selects and radio groups. Order matters: the combined
  // "without sponsorship" phrasing must win before the single-fact rules see it,
  // and those two bail out on it rather than answer half a question.
  const withoutSponsor =
    /without\s+(requiring\s+|needing\s+|the\s+need\s+for\s+|obtaining\s+)?(visa\s+)?sponsor/;
  const reversedChoice = /\b(no|not|never|unwilling|unable|cannot|can't|won't|don't|doesn't)\b/;
  const sponsorRe = /sponsor|visa\s+support|h-?1b/;
  const workAuthRe =
    /legally\s+authoriz|authoriz(ed|ation)\s+to\s+work|eligible\s+to\s+work|right\s+to\s+work|work\s+authoriz/;
  // A question naming both facts without the "without" phrasing ("are you
  // authorized to work? we cannot sponsor visas", "does sponsorship maintain
  // your authorization to work") reads either way, and either reading inverts
  // the other's answer. Blank is recoverable; a wrong yes/no is not.
  const notSponsorOnly = new RegExp(
    `${withoutSponsor.source}|${workAuthRe.source}|${reversedChoice.source}`,
  );
  const notAuthOnly = new RegExp(
    `${withoutSponsor.source}|${sponsorRe.source}|${reversedChoice.source}`,
  );
  // Note: veteran / disability / gender are intentionally absent. They are
  // consent-bearing and left for the user (enforced again by consentRe below),
  // so the generic passes must never target them even with a vault value.
  const choiceRules = aiApplyCoreOnly
    ? []
    : [
        { re: withoutSponsor, key: 'authorizedWithoutSponsorship', unless: reversedChoice },
        { re: sponsorRe, key: 'needsSponsorship', unless: notSponsorOnly },
        { re: workAuthRe, key: 'workAuthorized', unless: notAuthOnly },
        { re: /relocat/, key: 'willingToRelocate', unless: reversedChoice },
      ];

  const escapeId = (id) =>
    typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&');

  const norm = (s) =>
    String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const labelFor = (el) => {
    let text = '';
    if (el.id) {
      const l = document.querySelector(`label[for="${escapeId(el.id)}"]`);
      if (l) text += ' ' + l.textContent;
    }
    const wrap = el.closest('label');
    if (wrap) text += ' ' + wrap.textContent;
    return text;
  };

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
  const coreFieldMatches = (raw, key) => {
    const field = norm(String(raw).replace(/([a-z])([A-Z])/g, '$1 $2'))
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
    if (el.tagName !== 'INPUT') return false;
    return [el.name, el.id, el.getAttribute('autocomplete')].some((value) =>
      coreFieldMatches(value || '', key),
    );
  };
  // The field is itself the extension ("Ext.", "Phone extension", name=phone_ext), not a
  // phone field whose hint mentions one.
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

  const signature = (el) =>
    [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute('aria-label') || '',
      el.getAttribute('autocomplete') || '',
      labelFor(el),
    ]
      .join(' ')
      .toLowerCase();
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

  // Just the human-readable question. Word-overlap scoring needs this instead of
  // signature(): `name`/`id`/`autocomplete` tokens are noise that never appear in
  // a saved question, and they drag a true match below the threshold.
  const questionText = (el) =>
    [el.getAttribute('aria-label') || '', el.placeholder || '', labelFor(el)].join(' ');

  // Hidden fields are frequently spam honeypots — filling one can get the
  // application flagged — and collapsed multi-step panels aren't ours to touch.
  const visible = (el) => {
    for (let node = el; node?.nodeType === 1; node = node.parentElement) {
      if (
        node.hidden ||
        node.getAttribute?.('aria-hidden') === 'true' ||
        node.hasAttribute?.('inert')
      ) {
        return false;
      }
      if (typeof getComputedStyle !== 'function') continue;
      const cs = getComputedStyle(node);
      if (
        cs.display === 'none' ||
        cs.visibility === 'hidden' ||
        cs.visibility === 'collapse' ||
        (cs.opacity !== '' && Number(cs.opacity) === 0) ||
        cs.contentVisibility === 'hidden'
      ) {
        return false;
      }
    }
    return true;
  };

  let pageUrl = null;
  try {
    pageUrl = new URL(url);
  } catch {
    pageUrl = null;
  }
  const knownAts = Boolean(
    pageUrl &&
    /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|ziprecruiter\.com|glassdoor\.[a-z.]+|indeed\.com|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu))$/i.test(
      pageUrl.hostname,
    ),
  );
  let applicationRoute = false;
  if (pageUrl)
    applicationRoute = /\/(?:job|jobs|apply|application|candidate)(?:\/|$)/i.test(pageUrl.pathname);
  const likelyApplicationScope = (scope) => {
    if (!scope || !visible(scope)) return false;
    let controls = [];
    try {
      controls = [...scope.querySelectorAll('input, textarea, select, button')].slice(0, 160);
    } catch {
      return false;
    }
    const fields = controls
      .map((field) =>
        [
          field.type,
          field.name,
          field.id,
          field.autocomplete,
          field.placeholder,
          field.textContent,
          field.getAttribute?.('aria-label'),
        ]
          .filter(Boolean)
          .join(' '),
      )
      .join(' ');
    const action = String(scope.action || '');
    const signatureText = `${action} ${scope.getAttribute?.('aria-label') || ''} ${String(scope.textContent || '').slice(0, 5000)} ${fields}`;
    const applicationSignal =
      /\b(job application|employment application|application for|apply(?:ing)? (?:for|to)|candidate|resume|curriculum\s+vitae|cover\s+letter|submit(?: my| the)? application)\b/i.test(
        signatureText,
      ) || /\/(?:apply|application)(?:\/|$)/i.test(action);
    const jobSignal =
      /\b(job|employment|career|candidate|resume|curriculum\s+vitae|cover\s+letter|work authorization|salary expectation|years of experience)\b/i.test(
        signatureText,
      );
    const identityKinds = [
      /\be-?mail\b/i,
      /\b(?:phone|telephone|mobile)\b/i,
      /\bfirst[ _-]?name\b/i,
      /\blast[ _-]?name\b/i,
      /\bfull[ _-]?name\b/i,
    ].filter((pattern) => pattern.test(signatureText)).length;
    const documentSignal =
      /\b(resume|curriculum\s+vitae|cover\s+letter|\bcv\b)\b/i.test(signatureText) ||
      controls.some((field) => String(field.type || '').toLowerCase() === 'file');
    const loginSignal =
      controls.some((field) => String(field.type || '').toLowerCase() === 'password') ||
      /\b(?:log ?in|sign ?in|create account)\b/i.test(signatureText);
    const auxiliarySignal = /\b(?:contact|support|newsletter|subscribe|mailing list)\b/i.test(
      signatureText,
    );
    const searchSignal = controls.some(
      (field) =>
        String(field.type || '').toLowerCase() === 'search' ||
        /\bsearch\b/i.test(
          `${field.name || ''} ${field.id || ''} ${field.getAttribute?.('aria-label') || ''}`,
        ),
    );
    if (loginSignal || searchSignal) return false;
    if (auxiliarySignal && !documentSignal && identityKinds < 2) return false;
    if (applicationSignal && jobSignal && (identityKinds >= 1 || documentSignal)) return true;
    return knownAts && applicationRoute && (identityKinds >= 2 || documentSignal);
  };
  let scopeCandidates = [];
  try {
    scopeCandidates = [...document.querySelectorAll('form, [role="form"]')].slice(0, 40);
  } catch {
    scopeCandidates = [];
  }
  const collectRoots = (root, roots, depth = 0) => {
    if (!root || roots.has(root) || depth > 6) return;
    roots.add(root);
    let walk;
    try {
      walk = root.querySelectorAll('*');
    } catch {
      return;
    }
    for (const node of walk) {
      const shadow = node.shadowRoot;
      if (shadow) collectRoots(shadow, roots, depth + 1);
    }
  };
  const queryAcrossRoots = (roots, selector) => {
    const found = new Set();
    for (const root of roots) {
      try {
        for (const element of root.querySelectorAll(selector)) found.add(element);
      } catch {
        // Ignore malformed third-party DOM selectors within one scope.
      }
    }
    return [...found];
  };
  // The AI Apply runner has already identified the application container (a
  // Workday step with no <form>, or a form that also mentions signing in) and
  // passes it as a selector so the same field logic runs inside it.
  let forcedScopes = [];
  if (!probeOnly && typeof vault.scopeSelector === 'string' && vault.scopeSelector) {
    try {
      const docRoots = new Set();
      collectRoots(document, docRoots);
      forcedScopes = queryAcrossRoots(docRoots, vault.scopeSelector)
        .filter(visible)
        .slice(0, 4);
    } catch {
      forcedScopes = [];
    }
  }
  // With no application <form>, scopes are found the way the AI Apply runner's
  // findScope does (ai-apply-page.js): Workday renders each step in a container
  // without a <form>, and some flows put bare controls straight in the body.
  const FORM_SCOPE = 'form, [role="form"]';
  const TEXT_INPUT_TYPES = new Set([
    '',
    'text',
    'email',
    'tel',
    'url',
    'number',
    'date',
    'month',
    'week',
    'time',
    'datetime-local',
  ]);
  const fieldKind = (el) => {
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return 'textarea';
    if (tag === 'SELECT') return 'select';
    if (tag === 'INPUT') {
      const type = String(el.type || el.getAttribute?.('type') || 'text').toLowerCase();
      if (['radio', 'checkbox', 'file', 'password', 'search'].includes(type)) return type;
      if (el.getAttribute?.('role') === 'combobox') return 'listbox';
      return TEXT_INPUT_TYPES.has(type) ? 'text' : '';
    }
    if (el.getAttribute?.('aria-haspopup') === 'listbox' || el.getAttribute?.('role') === 'combobox')
      return 'listbox';
    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') return 'textarea';
    return '';
  };
  const searchish = (el) =>
    fieldKind(el) === 'search' ||
    el.getAttribute?.('role') === 'searchbox' ||
    Boolean(el.closest?.('[role="search"]')) ||
    /\bsearch\b|\bkeywords?\b/.test(
      norm(
        `${el.name || ''} ${el.id || ''} ${el.getAttribute?.('aria-label') || ''} ${el.getAttribute?.('placeholder') || ''}`,
      ),
    );
  const scopeFields = (roots) =>
    queryAcrossRoots(
      roots,
      'input, textarea, select, [contenteditable="true"], [role="combobox"], button[aria-haspopup="listbox"]',
    ).filter((el) => {
      const kind = fieldKind(el);
      if (!kind || kind === 'password' || kind === 'search') return false;
      if (el.closest?.('[role="listbox"]')) return false;
      if (kind === 'checkbox' || kind === 'radio' || kind === 'file')
        return !el.disabled && (!el.parentElement || visible(el.parentElement));
      if (!visible(el) || el.disabled || el.readOnly) return false;
      return !searchish(el);
    });
  const fieldSignature = (el) =>
    norm(
      [
        el.name,
        el.id,
        el.getAttribute?.('aria-label'),
        el.getAttribute?.('placeholder'),
        el.getAttribute?.('autocomplete'),
        el.getAttribute?.('data-automation-id'),
        labelFor(el),
      ].join(' '),
    );
  const identityKindsOf = (fields, patterns) => {
    const signatures = fields.map(fieldSignature).join(' ');
    return patterns.filter((pattern) => pattern.test(signatures)).length;
  };
  const IDENTITY_PATTERNS = [
    /e ?mail/,
    /phone|mobile/,
    /first ?name|given/,
    /last ?name|surname|family/,
  ];
  const NEWSLETTER =
    /subscribe|newsletter|job alert|talent (community|network)|get notified|stay (connected|in touch)/;
  const passwordShown = (roots) =>
    queryAcrossRoots(roots, 'input[type="password"]').some((el) => visible(el));
  const flowScope = (scope) => {
    if (!scope || !visible(scope)) return false;
    const roots = new Set();
    collectRoots(scope, roots);
    if (passwordShown(roots)) return false;
    const fields = scopeFields(roots);
    if (!fields.length) return false;
    const files = fields.filter((el) => fieldKind(el) === 'file').length;
    const text = norm(
      `${scope.getAttribute?.('aria-label') || ''} ${String(scope.textContent || '').slice(0, 3000)}`,
    );
    if (NEWSLETTER.test(text) && fields.length <= 2 && !files) return false;
    return (
      files > 0 ||
      identityKindsOf(fields, [...IDENTITY_PATTERNS, /full ?name|\bname\b/]) >= 2 ||
      /resume|curriculum|cover letter|application|apply|candidate|experience|work authori/.test(text) ||
      knownAts
    );
  };
  // Controls inside a <form> that failed likelyApplicationScope stay excluded here,
  // including ones in a shadow root hosted by such a form.
  const insideForm = (el) => {
    for (let node = el; node; node = node.getRootNode?.()?.host) {
      if (node.closest?.(FORM_SCOPE)) return true;
    }
    return false;
  };
  const looseBodyScope = () => {
    const body = typeof document === 'undefined' ? null : document.body;
    if (!body || !visible(body)) return null;
    const roots = new Set();
    collectRoots(body, roots);
    if (passwordShown(roots)) return null;
    const loose = scopeFields(roots).filter((el) => !insideForm(el));
    if (loose.length < 2) return null;
    const files = loose.some((el) => fieldKind(el) === 'file');
    return files || identityKindsOf(loose, IDENTITY_PATTERNS) >= 2 ? body : null;
  };
  let bareScope = '';
  let applicationScopes = forcedScopes.length
    ? forcedScopes
    : scopeCandidates.filter(likelyApplicationScope);
  if (!applicationScopes.length) {
    let containers = [];
    try {
      containers = [
        ...document.querySelectorAll(
          '[data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"]',
        ),
      ].slice(0, 10);
    } catch {
      containers = [];
    }
    applicationScopes = containers.filter(flowScope);
    if (applicationScopes.length) bareScope = 'flow';
  }
  if (!applicationScopes.length) {
    const body = looseBodyScope();
    if (body) {
      applicationScopes = [body];
      bareScope = 'body';
    }
  }
  if (probeOnly) return applicationScopes.length > 0;
  if (!applicationScopes.length) return 0;

  // Discover shadow roots once per fill invocation instead of re-walking querySelectorAll('*') on every query.
  const scopeRoots = new Set();
  for (const scope of applicationScopes) {
    collectRoots(scope, scopeRoots);
  }
  // A container or body scope can hold a site search box or a form already
  // judged not to be an application; neither is ever filled.
  const scopedQuery = (selector) => {
    const found = queryAcrossRoots(scopeRoots, selector);
    if (!bareScope) return found;
    return found.filter(
      (el) => !searchish(el) && !(bareScope === 'body' && insideForm(el)),
    );
  };

  // Honeypots without a display rule: out of the tab order and zero-size or off the page.
  const offscreenTrap = (el) => {
    if (!(el.tabIndex < 0) || typeof el.getBoundingClientRect !== 'function') return false;
    const box = el.getBoundingClientRect();
    const { scrollX = 0, scrollY = 0 } = globalThis;
    return (
      box.width <= 1 || box.height <= 1 || box.right + scrollX <= 0 || box.bottom + scrollY <= 0
    );
  };

  const fillable = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    if (!visible(el) || offscreenTrap(el)) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    // Deliberately excludes 'search': the generic pass would otherwise type the
    // vault's PII into a site's search box and fire its live-search request.
    const t = (el.type || 'text').toLowerCase();
    return ['text', 'email', 'tel', 'url'].includes(t);
  };

  const dryRun = vault.dryRun === true;
  const selectedKeys = Array.isArray(vault.selectedFieldKeys)
    ? new Set(vault.selectedFieldKeys.map(String))
    : null;
  const previewedElements = new Set();
  const previewItems = [];
  const undoEntries = [];
  let currentMeta = { role: 'field', via: 'auto', required: false };

  const fieldMetaKey = (el, meta) => {
    const ident = el?.id
      ? `#${el.id}`
      : el?.name
        ? `[name=${el.name}]`
        : norm(
            labelFor(el) ||
              el?.placeholder ||
              el?.getAttribute?.('aria-label') ||
              meta?.role ||
              'field',
          ).slice(0, 48);
    return `${meta?.via || 'auto'}:${meta?.role || 'field'}:${ident}`;
  };

  const fieldDisplayLabel = (el, meta) => {
    const raw = String(
      labelFor(el) ||
        el?.getAttribute?.('aria-label') ||
        el?.placeholder ||
        el?.name ||
        el?.id ||
        meta?.role ||
        'Field',
    )
      .replace(/\s+/g, ' ')
      .trim();
    return raw.slice(0, 80) || meta?.role || 'Field';
  };

  const isEmpty = (el) => !previewedElements.has(el) && !(el.value && el.value.trim());

  const highlight = (el) => {
    const prev = el.style.outline;
    el.style.outline = '2px solid #6366f1';
    setTimeout(() => (el.style.outline = prev), 1500);
  };

  const nativeSet = (el, prop, value) => {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  };

  const dispatchValueEvents = (el, value) => {
    // React 18+ controlled inputs often ignore plain Event('input'); InputEvent
    // with insertFromPaste matches paste/autofill semantics more reliably.
    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertFromPaste',
          data: String(value ?? ''),
        }),
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const setValue = (el, value) => {
    const key = fieldMetaKey(el, currentMeta);
    if (selectedKeys && !selectedKeys.has(key)) return false;
    previewItems.push({
      key,
      label: fieldDisplayLabel(el, currentMeta),
      role: currentMeta.role,
      strategy: 'text',
      via: currentMeta.via,
      required: Boolean(currentMeta.required),
      currentValue: String(el.value || ''),
      nextValue: String(value),
    });
    if (dryRun) {
      previewedElements.add(el);
      return true;
    }
    undoEntries.push({ kind: 'value', el, prevValue: String(el.value || '') });
    nativeSet(el, 'value', value);
    dispatchValueEvents(el, value);
    highlight(el);
    return true;
  };

  // Some ATSes (rich-text screening answers) use a contenteditable div rather
  // than a textarea. Commit through textContent + the same input/change pair.
  const setContentEditable = (el, value) => {
    const key = fieldMetaKey(el, currentMeta);
    if (selectedKeys && !selectedKeys.has(key)) return false;
    previewItems.push({
      key,
      label: fieldDisplayLabel(el, currentMeta),
      role: currentMeta.role,
      strategy: 'contenteditable',
      via: currentMeta.via,
      required: Boolean(currentMeta.required),
      currentValue: String(el.textContent || ''),
      nextValue: String(value),
    });
    if (dryRun) {
      previewedElements.add(el);
      return true;
    }
    undoEntries.push({ kind: 'contenteditable', el, prevValue: String(el.textContent || '') });
    el.textContent = value;
    dispatchValueEvents(el, value);
    highlight(el);
    return true;
  };

  // A select's placeholder row is "empty" even when it carries a value. Only the
  // first row gets that benefit of the doubt: "None of the above" sitting further
  // down the list is a real answer somebody picked, not a prompt.
  const placeholderText = /^(select|choose|please|none|n a|no selection)\b|^$/;

  const selectEmpty = (el) => {
    if (previewedElements.has(el)) return false;
    if (el.selectedIndex < 0) return true;
    const opt = el.options[el.selectedIndex];
    if (!opt) return true;
    if (!String(opt.value || '').trim()) return true;
    return el.selectedIndex === 0 && placeholderText.test(norm(opt.textContent));
  };

  const preservedSelectValues = new Map(
    scopedQuery('select')
      .filter((el) => !selectEmpty(el))
      .map((el) => [el, el.value]),
  );

  // Only ever pick an option we can positively identify. Anything we can't read
  // as the vault's answer is left for the human — a wrong screening answer is
  // worse than a blank one.
  const declines =
    /decline|prefer not|do ?n ?t wish|not to (say|answer|identify)|not disclose|choose not|no response/;

  const optionMatches = (text, target) => {
    const a = norm(text);
    const b = norm(target);
    if (!a || !b) return false;
    if (b === 'yes' || b === 'no') return a === b || a.startsWith(b + ' ');
    if (a === b) return true;
    return declines.test(b) && declines.test(a);
  };

  const setSelect = (el, target) => {
    for (const opt of el.options) {
      if (opt.disabled || !optionMatches(opt.textContent, target)) continue;
      const key = fieldMetaKey(el, currentMeta);
      if (selectedKeys && !selectedKeys.has(key)) return false;
      previewItems.push({
        key,
        label: fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'select',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: String(el.options[el.selectedIndex]?.textContent || '').trim(),
        nextValue: String(opt.textContent || opt.value || '').trim(),
      });
      if (dryRun) {
        previewedElements.add(el);
        return true;
      }
      undoEntries.push({
        kind: 'select',
        el,
        prevValue: String(el.value || ''),
        prevSelectedIndex: el.selectedIndex,
      });
      nativeSet(el, 'value', opt.value);
      if (typeof opt.index === 'number' && el.selectedIndex !== opt.index) {
        el.selectedIndex = opt.index;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      highlight(el);
      return true;
    }
    return false;
  };

  const setRadio = (group, target) => {
    for (const el of group) {
      let own = labelFor(el);
      const question = el.getAttribute('aria-label');
      if (
        /(^|\.)linkedin\.com$/i.test(location.hostname) &&
        question &&
        (!own.trim() || own.trim() === question)
      ) {
        // LinkedIn renders the option outside its empty associated label.
        let row = el.parentElement;
        for (let depth = 0; row && depth < 3; depth += 1, row = row.parentElement) {
          if (row.querySelectorAll('input, select, textarea').length !== 1) break;
          const choices = [...row.querySelectorAll('p')]
            .filter(visible)
            .map((node) => String(node.textContent || '').trim())
            .filter((text) => text && text !== question);
          if (choices.length === 1) {
            own = choices[0];
            break;
          }
          if (choices.length > 1) break;
        }
      }
      own = own || el.value;
      if (!optionMatches(own, target) && !optionMatches(el.value, target)) continue;
      const key = fieldMetaKey(el, currentMeta);
      if (selectedKeys && !selectedKeys.has(key)) return false;
      previewItems.push({
        key,
        label: currentMeta.labelOverride || fieldDisplayLabel(el, currentMeta),
        role: currentMeta.role,
        strategy: 'radio',
        via: currentMeta.via,
        required: Boolean(currentMeta.required),
        currentValue: '',
        nextValue: String(own || target).trim(),
      });
      if (dryRun) {
        for (const item of group) previewedElements.add(item);
        return true;
      }
      undoEntries.push({
        kind: 'radio',
        group,
        states: group.map((item) => ({ el: item, checked: Boolean(item.checked) })),
      });
      nativeSet(el, 'checked', true);
      // React registers radio changes off the click event, not 'change'.
      el.dispatchEvent(new Event('click', { bubbles: true }));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      highlight(el);
      return true;
    }
    return false;
  };

  // --- Answer library -------------------------------------------------------
  // Nonpersonal saved answers use word overlap. Sensitive facts require an
  // exact question; for fuzzy matches, the best score must clear MIN_SCORE and
  // beat the runner-up by MIN_MARGIN.
  const MIN_SCORE = 0.72;
  const MIN_MARGIN = 0.15;
  const STOP = new Set(
    'a an the and or of to in on at for is are do does did have has had be been you your we our us this that it as if please'.split(
      ' ',
    ),
  );

  const FILLER = new Set('with without about from into by'.split(' '));

  const bag = (s) =>
    new Set(
      norm(s)
        .split(' ')
        .filter((w) => w && !STOP.has(w)),
    );

  const dice = (a, b) => {
    if (!a.size || !b.size) return 0;
    let shared = 0;
    for (const t of a) if (b.has(t)) shared += 1;
    return (2 * shared) / (a.size + b.size);
  };

  const library = (aiApplyCoreOnly ? [] : Array.isArray(vault.answers) ? vault.answers : [])
    .filter((a) => a && a.question && a.answer)
    .map((a) => ({ answer: String(a.answer), q: norm(a.question), bag: bag(a.question) }));
  const strictAnswerRe =
    /sponsor|visa|immigration|work permit|work authori|authoriz|eligible to work|right to work|relocat|salary|compensation|\bpay\b|notice period|availability|start date|preferred (first )?name|how did you (hear|find|learn|discover)|where did you (hear|find|see)|referr|\bsource\b|18 years|criminal|convict|felony|citizen|certif|attest|signature|acknowledg/;

  const matchAnswer = (sig) => {
    const s = norm(sig);
    if (!s) return '';
    if (strictAnswerRe.test(s)) return library.find((a) => a.q === s)?.answer || '';
    // Verbatim question found in the label. Needs to be a real question first: a
    // saved one-word "Name" would otherwise land in every field mentioning a name.
    // Matched on whole words and longest-first: "…with java" is a raw substring of
    // "…with javascript", so a plain includes() would answer the JavaScript
    // question with the Java answer purely on library order.
    const exact = library
      .filter((a) => a.bag.size >= 3 && ` ${s} `.includes(` ${a.q} `))
      .sort((a, b) => b.q.length - a.q.length)[0];
    if (exact) return exact.answer;
    const target = bag(sig);
    let best = null;
    let bestScore = 0;
    let runnerUp = 0;
    for (const a of library) {
      const score = dice(a.bag, target);
      if (score > bestScore) {
        runnerUp = bestScore;
        bestScore = score;
        best = a;
      } else if (score > runnerUp) {
        runnerUp = score;
      }
    }
    if (!best || bestScore < MIN_SCORE || bestScore - runnerUp < MIN_MARGIN) return '';
    // A fuzzy match may reorder or add words, never swap a content word ("work at Acme"
    // vs "work at Globex", "experience with React" vs "with Vue").
    for (const word of best.bag) if (!FILLER.has(word) && !target.has(word)) return '';
    return best.answer;
  };

  let filled = 0;

  // Per-field outcome report. A field is never silently dropped: a mapped
  // selector that resolves to nothing is reported 'not-found', a consent field
  // is reported 'consent', a file input is reported 'attach' (browsers forbid
  // scripted file assignment, so the human still attaches). The numeric return
  // stays a plain count so existing callers are unaffected.
  const outcomes = [];
  const coverage = {
    mapped: 0,
    resolved: 0,
    filled: 0,
    skipped: 0,
    notFound: 0,
    consent: 0,
    attach: 0,
    generic: 0,
  };
  const note = (base, status) => {
    outcomes.push({ ...base, status });
  };

  // Pass 0 — User-defined custom field overrides
  let pageHost = '';
  try {
    const rawHref = href || (typeof location !== 'undefined' ? location.href : '') || '';
    pageHost = new URL(rawHref).hostname.toLowerCase();
  } catch {
    pageHost = '';
  }
  const ruleMatchesHost = (ruleHost) => {
    const cleanRuleHost = String(ruleHost || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/:\d+$/, '')
      .replace(/^\.+/, '');
    if (!cleanRuleHost) return true;
    if (!pageHost) return false;
    return pageHost === cleanRuleHost || pageHost.endsWith(`.${cleanRuleHost}`);
  };
  const customFilled = new Set();
  if (Array.isArray(vault.customFieldRules)) {
    for (const rule of vault.customFieldRules) {
      if (!rule || !rule.selector || !rule.role) continue;
      if (!ruleMatchesHost(rule.host)) continue;
      const targetRole = String(rule.role).trim();
      if (aiApplyCoreOnly && !Object.prototype.hasOwnProperty.call(roleToValue, targetRole))
        continue;
      if (aiApplyCoreOnly && roleToValue[targetRole] === 'salaryExpectation') continue;
      const strategy = String(rule.strategy || 'text').toLowerCase();
      if (strategy === 'file') continue;
      let matches = [];
      try {
        matches = scopedQuery(rule.selector);
      } catch {
        continue;
      }
      const candidates = matches.filter(
        (el) =>
          el &&
          !el.disabled &&
          visible(el) &&
          !customFilled.has(el) &&
          (CONSENT_ROLES.has(targetRole) || !unsafeProfileField(el, targetRole)),
      );
      if (!candidates.length) continue;
      if (
        targetRole in roleToChoice &&
        candidates.some((el) => reversedChoice.test(choiceSignature(el)))
      ) {
        continue;
      }
      if (CONSENT_ROLES.has(targetRole) || consentRe.test(targetRole)) {
        coverage.consent += 1;
        note({ role: targetRole, selector: rule.selector, strategy, via: 'custom' }, 'consent');
        continue;
      }
      const fallbackVaultVal =
        typeof vault[targetRole] === 'string' || typeof vault[targetRole] === 'number'
          ? String(vault[targetRole])
          : '';
      const val = roleValue(targetRole) || fallbackVaultVal;
      if (!val) continue;
      currentMeta = { role: targetRole, via: 'custom', required: false };

      if (strategy === 'select') {
        for (const el of candidates) {
          if (el.tagName !== 'SELECT') continue;
          if (consentRe.test(signature(el))) {
            coverage.consent += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'select', via: 'custom' },
              'consent',
            );
            continue;
          }
          if (selectEmpty(el) && setSelect(el, val)) {
            customFilled.add(el);
            filled += 1;
            coverage.filled += 1;
            note(
              { role: targetRole, selector: rule.selector, strategy: 'select', via: 'custom' },
              'filled',
            );
          }
        }
        continue;
      }

      if (strategy === 'radio') {
        const group = candidates.filter((el) => (el.type || '').toLowerCase() === 'radio');
        if (!group.length) continue;
        if (group.some((el) => consentRe.test(signature(el)))) {
          coverage.consent += 1;
          note(
            { role: targetRole, selector: rule.selector, strategy: 'radio', via: 'custom' },
            'consent',
          );
          continue;
        }
        if (!group.some((el) => el.checked || previewedElements.has(el)) && setRadio(group, val)) {
          for (const el of group) customFilled.add(el);
          filled += 1;
          coverage.filled += 1;
          note(
            { role: targetRole, selector: rule.selector, strategy: 'radio', via: 'custom' },
            'filled',
          );
        }
        continue;
      }

      if (strategy === 'contenteditable') {
        for (const el of candidates) {
          if (
            !el.isContentEditable &&
            el.getAttribute?.('contenteditable') !== 'true' &&
            el.contentEditable !== 'true'
          ) {
            continue;
          }
          if (consentRe.test(signature(el))) {
            coverage.consent += 1;
            note(
              {
                role: targetRole,
                selector: rule.selector,
                strategy: 'contenteditable',
                via: 'custom',
              },
              'consent',
            );
            continue;
          }
          if (
            !previewedElements.has(el) &&
            !String(el.textContent || '').trim() &&
            setContentEditable(el, val)
          ) {
            customFilled.add(el);
            filled += 1;
            coverage.filled += 1;
            note(
              {
                role: targetRole,
                selector: rule.selector,
                strategy: 'contenteditable',
                via: 'custom',
              },
              'filled',
            );
          }
        }
        continue;
      }

      for (const el of candidates) {
        if (!fillable(el)) continue;
        if (consentRe.test(signature(el))) {
          coverage.consent += 1;
          note(
            { role: targetRole, selector: rule.selector, strategy: 'text', via: 'custom' },
            'consent',
          );
          continue;
        }
        if (isEmpty(el) && setValue(el, val)) {
          customFilled.add(el);
          filled += 1;
          coverage.filled += 1;
          note(
            { role: targetRole, selector: rule.selector, strategy: 'text', via: 'custom' },
            'filled',
          );
        }
      }
    }
  }

  // Pass 1 — exact per-ATS descriptors for the detected platform.
  const atsHost = (() => {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const ats = atsHost ? atsMaps.find((m) => m.test.test(atsHost)) : undefined;
  // A text field the map identified but the vault can't answer is left empty: the
  // generic pass would otherwise guess another role for it (a City gets the location).
  const mapClaimed = new Set();
  if (ats) {
    for (const field of ats.fields) {
      const role = field.role;
      const strategy = field.strategy || 'text';
      const base = {
        role,
        selector: field.selector,
        strategy,
        required: Boolean(field.required),
        via: 'map',
      };
      coverage.mapped += 1;

      let elements = [];
      try {
        elements = scopedQuery(field.selector);
      } catch {
        // A malformed selector must never break the run — report, move on.
        coverage.notFound += 1;
        note(base, 'not-found');
        continue;
      }
      const present = elements.filter((el) => el && !el.disabled && visible(el));
      const candidates = present.filter(
        (el) => CONSENT_ROLES.has(role) || !unsafeProfileField(el, role),
      );
      if (!candidates.length) {
        if (present.length) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else {
          coverage.notFound += 1;
          note(base, 'not-found');
        }
        continue;
      }
      coverage.resolved += 1;
      if (
        role in roleToChoice &&
        candidates.some((el) => reversedChoice.test(choiceSignature(el)))
      ) {
        note(base, 'no-value');
        continue;
      }

      // Policy no-write: consent-bearing fields are left for the human even
      // when the vault carries an answer.
      if (CONSENT_ROLES.has(role)) {
        coverage.consent += 1;
        note(base, 'consent');
        continue;
      }

      // File inputs can't be set from script; report so the popup can prompt.
      if (strategy === 'file') {
        coverage.attach += 1;
        note(base, 'attach');
        continue;
      }

      const value = roleValue(role);
      if (!value) {
        if (strategy === 'text') for (const el of candidates) mapClaimed.add(el);
        note(base, 'no-value');
        continue;
      }
      currentMeta = { role, via: 'map', required: Boolean(field.required) };

      if (strategy === 'select') {
        const el = candidates.find((c) => c.tagName === 'SELECT') || candidates[0];
        if (!selectEmpty(el)) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else if (setSelect(el, value)) {
          filled += 1;
          coverage.filled += 1;
          note(base, 'filled');
        } else {
          note(base, 'unmatched');
        }
        continue;
      }

      if (strategy === 'radio') {
        const group = candidates.filter((c) => (c.type || '').toLowerCase() === 'radio');
        if (group.some((c) => c.checked || previewedElements.has(c))) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else if (group.length && setRadio(group, value)) {
          filled += 1;
          coverage.filled += 1;
          note(base, 'filled');
        } else {
          note(base, 'unmatched');
        }
        continue;
      }

      if (strategy === 'contenteditable') {
        const el = candidates[0];
        if (previewedElements.has(el) || String(el.textContent || '').trim()) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else if (setContentEditable(el, value)) {
          filled += 1;
          coverage.filled += 1;
          note(base, 'filled');
        } else {
          coverage.skipped += 1;
          note(base, 'skipped');
        }
        continue;
      }

      // strategy === 'text' (default).
      const target = candidates.find(fillable);
      if (!target) {
        coverage.notFound += 1;
        note(base, 'not-found');
      } else if (!isEmpty(target)) {
        coverage.skipped += 1;
        note(base, 'skipped');
      } else if (setValue(target, value)) {
        filled += 1;
        coverage.filled += 1;
        note(base, 'filled');
      } else {
        coverage.skipped += 1;
        note(base, 'skipped');
      }
    }
  }

  // Pass 2 — generic signature match over whatever is still empty.
  for (const el of scopedQuery('input, textarea')) {
    if (!fillable(el) || !isEmpty(el) || mapClaimed.has(el)) continue;
    const sig = signature(el);
    // Consent guard: never let the generic pass write an EEO / attestation field.
    if (consentRe.test(sig)) {
      coverage.consent += 1;
      note(
        { role: 'consent', selector: null, strategy: 'text', required: false, via: 'generic' },
        'consent',
      );
      continue;
    }
    let done = false;
    for (const rule of rules) {
      if (aiApplyCoreOnly && rule.key === 'salaryExpectation') continue;
      // Address parts fill only an input whose label is that field's name
      // ("State", "Country", "Apt / suite"), never a sentence that mentions it.
      if (rule.fieldLike && (el.tagName !== 'INPUT' || !coreGenericField(el, rule.key))) continue;
      if (rule.inputOnly && el.tagName !== 'INPUT') continue;
      if (aiApplyCoreOnly && !coreGenericField(el, rule.key)) continue;
      const value = values[rule.key];
      if (!value || !rule.re.test(sig)) continue;
      if (rule.unless && rule.unless.test(sig)) continue;
      if (rule.skip?.(el)) continue;
      currentMeta = { role: rule.key, via: 'generic', required: Boolean(el.required) };
      if (setValue(el, value)) {
        filled += 1;
        coverage.generic += 1;
        note(
          { role: rule.key, selector: null, strategy: 'text', required: false, via: 'generic' },
          'filled',
        );
      }
      done = true;
      break;
    }
    // Screening questions are free text; a saved answer only belongs in a plain
    // text box, never in a typed email/tel/url field.
    if (done || !(el.tagName === 'TEXTAREA' || (el.type || 'text').toLowerCase() === 'text'))
      continue;
    const answer = matchAnswer(questionText(el));
    if (answer) {
      currentMeta = { role: 'answer', via: 'answer', required: Boolean(el.required) };
      if (setValue(el, answer)) {
        filled += 1;
        coverage.generic += 1;
        note(
          { role: 'answer', selector: null, strategy: 'text', required: false, via: 'answer' },
          'filled',
        );
      }
    }
  }

  // Pass 3 — selects: vault yes/no first, then the answer library.
  for (const el of scopedQuery('select')) {
    if (customFilled.has(el) || el.disabled || !visible(el) || !selectEmpty(el)) continue;
    const sig = signature(el);
    if (consentRe.test(sig)) {
      coverage.consent += 1;
      note(
        { role: 'consent', selector: null, strategy: 'select', required: false, via: 'generic' },
        'consent',
      );
      continue;
    }
    let target = '';
    let key = '';
    for (const rule of choiceRules) {
      if (!choices[rule.key] || !rule.re.test(sig)) continue;
      if (notOwnContact.test(sig)) continue;
      if (rule.unless && rule.unless.test(sig)) continue;
      target = choices[rule.key];
      key = rule.key;
      break;
    }
    if (!target) {
      target = matchAnswer(questionText(el));
      if (target) key = 'answer';
    }
    if (target) {
      currentMeta = {
        role: key || 'select',
        via: key === 'answer' ? 'answer' : 'generic',
        required: Boolean(el.required),
      };
      if (setSelect(el, target)) {
        filled += 1;
        coverage.generic += 1;
        note(
          {
            role: key || 'select',
            selector: null,
            strategy: 'select',
            required: false,
            via: key === 'answer' ? 'answer' : 'generic',
          },
          'filled',
        );
      }
    }
  }

  // Pass 4 — radio groups, keyed by name. Skip any group the user already
  // touched, and honeypot/hidden groups, same as everywhere else.
  const groupsByScope = new Map();
  for (const el of scopedQuery('input[type="radio"]')) {
    if (!el.name || el.disabled || el.readOnly || !visible(el)) continue;
    const scope = el.form || el.getRootNode?.() || document;
    if (!groupsByScope.has(scope)) groupsByScope.set(scope, new Map());
    const groups = groupsByScope.get(scope);
    if (!groups.has(el.name)) groups.set(el.name, []);
    groups.get(el.name).push(el);
  }
  for (const groups of groupsByScope.values()) {
    for (const [name, group] of groups) {
      if (group.some((el) => el.checked || previewedElements.has(el))) continue;
      // The question lives on the group (fieldset/role=group/aria-labelledby), not on the options.
      const box = group[0].closest('fieldset, [role="radiogroup"], [role="group"]');
      const labelledByIds = String(
        group[0].getAttribute('aria-labelledby') ||
          (box ? box.getAttribute('aria-labelledby') : '') ||
          '',
      )
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const labelledByText = labelledByIds
        .map((id) =>
          typeof document !== 'undefined' ? document.getElementById?.(id)?.textContent || '' : '',
        )
        .join(' ');
      const legend = box
        ? box.querySelector('legend, [role="heading"], h1, h2, h3, h4, label, p')
        : null;
      const question = [
        group[0].getAttribute('aria-label') || '',
        box ? box.getAttribute('aria-label') || '' : '',
        labelledByText,
        legend ? legend.textContent : '',
      ].join(' ');
      const sig = (name + ' ' + question).toLowerCase();
      if (consentRe.test(sig)) {
        coverage.consent += 1;
        note(
          { role: 'consent', selector: null, strategy: 'radio', required: false, via: 'generic' },
          'consent',
        );
        continue;
      }
      let target = '';
      let key = '';
      for (const rule of choiceRules) {
        if (!choices[rule.key] || !rule.re.test(sig)) continue;
        if (notOwnContact.test(sig)) continue;
        if (rule.unless && rule.unless.test(sig)) continue;
        target = choices[rule.key];
        key = rule.key;
        break;
      }
      if (!target) {
        target = matchAnswer(question);
        if (target) key = 'answer';
      }
      if (target) {
        currentMeta = {
          role: key || 'radio',
          via: key === 'answer' ? 'answer' : 'generic',
          required: false,
          labelOverride: String(question || name)
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80),
        };
        if (setRadio(group, target)) {
          filled += 1;
          coverage.generic += 1;
          note(
            {
              role: key || 'radio',
              selector: null,
              strategy: 'radio',
              required: false,
              via: key === 'answer' ? 'answer' : 'generic',
            },
            'filled',
          );
        }
      }
    }
  }

  for (const [el, value] of preservedSelectValues) {
    if (el.value !== value) {
      nativeSet(el, 'value', value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  if (!dryRun && undoEntries.length > 0) {
    globalThis.__linearJobAutofillUndo = undoEntries;
  }

  // Expose the report to callers that asked for it (out-param). The numeric
  // return below is unchanged for callers that only want the count.
  if (report && typeof report === 'object') {
    report.provider = ats ? ats.name : null;
    report.support = ats ? ats.support : knownAts ? 'core' : null;
    report.coverage = { ...coverage };
    report.fields = outcomes;
    report.dryRun = dryRun;
    report.preview = previewItems;
    report.undoAvailable = !dryRun && undoEntries.length > 0;
  }

  // Coverage telemetry, local only. Fire-and-forget per-provider selector
  // hit-rate counters into extension storage; guarded so it is a no-op in tests
  // and any non-extension context. Never sends page content anywhere. The key is
  // inlined (not the module export) so this function stays self-contained when
  // serialized into the page — it must mirror COVERAGE_STORAGE_KEY.
  if (ats && !dryRun) {
    try {
      const api =
        (typeof chrome !== 'undefined' &&
          chrome &&
          chrome.storage &&
          chrome.storage.local &&
          chrome) ||
        (typeof browser !== 'undefined' &&
          browser &&
          browser.storage &&
          browser.storage.local &&
          browser) ||
        null;
      if (api) {
        const key = 'jobs:autofill:coverage';
        const providerId = ats.id || ats.name;
        Promise.resolve(api.storage.local.get(key))
          .then((stored) => {
            const all = (stored && stored[key]) || {};
            const prev = all[providerId] || { runs: 0, mapped: 0, resolved: 0, filled: 0 };
            all[providerId] = {
              runs: prev.runs + 1,
              mapped: prev.mapped + coverage.mapped,
              resolved: prev.resolved + coverage.resolved,
              filled: prev.filled + coverage.filled + coverage.generic,
            };
            return api.storage.local.set({ [key]: all });
          })
          .catch(() => {});
      }
    } catch {
      // Telemetry must never break a fill.
    }
  }

  if (vault.returnPreview === true) {
    return {
      count: filled,
      pageUrl: typeof location === 'undefined' ? '' : location.href,
      provider: ats ? ats.name : null,
      support: ats ? ats.support : knownAts ? 'core' : null,
      coverage: { ...coverage },
      fields: outcomes,
      dryRun,
      preview: previewItems,
      undoAvailable: !dryRun && undoEntries.length > 0,
    };
  }

  return filled;
}

/**
 * Reverts the most recent `fillFormFromVault` execution in the current page
 * context. Self-contained so `chrome.scripting.executeScript({ func: undoLastAutofill })`
 * works without external module bindings.
 */
export function undoLastAutofill() {
  const entries = Array.isArray(globalThis.__linearJobAutofillUndo)
    ? globalThis.__linearJobAutofillUndo.slice().reverse()
    : [];
  globalThis.__linearJobAutofillUndo = [];
  if (!entries.length) return 0;

  const setNative = (el, prop, value) => {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  };

  let restored = 0;
  for (const entry of entries) {
    try {
      if (entry.kind === 'value' && entry.el?.isConnected !== false) {
        setNative(entry.el, 'value', entry.prevValue ?? '');
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'contenteditable' && entry.el?.isConnected !== false) {
        entry.el.textContent = entry.prevValue ?? '';
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'select' && entry.el?.isConnected !== false) {
        setNative(entry.el, 'value', entry.prevValue ?? '');
        if (typeof entry.prevSelectedIndex === 'number') {
          entry.el.selectedIndex = entry.prevSelectedIndex;
        }
        entry.el.dispatchEvent(new Event('input', { bubbles: true }));
        entry.el.dispatchEvent(new Event('change', { bubbles: true }));
        restored += 1;
      } else if (entry.kind === 'radio' && Array.isArray(entry.states)) {
        for (const st of entry.states) {
          if (!st?.el || st.el.isConnected === false) continue;
          setNative(st.el, 'checked', Boolean(st.checked));
          st.el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        restored += 1;
      }
    } catch {
      // Ignore detached or protected nodes while restoring remaining fields.
    }
  }
  return restored;
}
