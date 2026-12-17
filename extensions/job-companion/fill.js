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
 * Commands that act on one previewed document (each needs `expectedPageUrl`):
 * `attachFiles` [{ role, name, type, base64 }] attaches files to empty résumé
 * and cover-letter inputs (or the résumé to the `attachFieldKey` upload the
 * person picked), `focusFieldKey` scrolls to a field from the report, `fieldAnswers`
 * [{ key, answer }] fills empty report fields, and `auditOnly` returns the
 * report without filling. `probeSuccess` reports a visible confirmation.
 *
 * @returns {Promise<number>} how many fields were filled
 */
export async function fillFormFromVault(vault, href, report) {
  const probeOnly = vault === null;
  vault = vault && typeof vault === 'object' ? vault : {};
  const aiApplyCoreOnly = vault.aiApplyCoreOnly === true;
  const expectedPageUrl = aiApplyCoreOnly ? vault.aiApplyExpectedUrl : vault.expectedPageUrl;
  const documentCommand =
    Array.isArray(vault.attachFiles) ||
    Array.isArray(vault.fieldAnswers) ||
    typeof vault.focusFieldKey === 'string';
  const sameDocumentHref = (expected, actual) => {
    if (typeof expected !== 'string' || typeof actual !== 'string' || !expected || !actual) return false;
    if (expected === actual) return true;
    try {
      const a = new URL(expected);
      const b = new URL(actual);
      a.hash = '';
      b.hash = '';
      return a.toString() === b.toString();
    } catch {
      return false;
    }
  };
  if (
    (aiApplyCoreOnly || documentCommand || typeof expectedPageUrl === 'string') &&
    (typeof location === 'undefined' || !sameDocumentHref(expectedPageUrl, location.href))
  ) {
    return -1;
  }
  const url = (href || (typeof location !== 'undefined' ? location.href : '') || '').toLowerCase();

  const nameParts = String(vault.fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const vaultText = (value, max = 400) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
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
      const meta = [vaultText(item.issuer, 80), vaultText(String(item.year ?? ''), 4)].filter(Boolean);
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
    preferredName: 'preferredName',
    noticePeriod: 'noticePeriod',
    languages: 'languages',
    certifications: 'certifications',
    currentCompany: 'currentCompany',
    currentTitle: 'currentTitle',
  };
  // Vault facts past the core identity: AI Apply's core pass leaves them to the server.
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

  const norm = (s) =>
    String(s == null ? '' : s)
      .toLowerCase()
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
    if (coreFieldMatches(fe.rawLabel(el), key)) return true;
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
      fe.rawLabel(el),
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
    [el.getAttribute('aria-label') || '', el.placeholder || '', fe.rawLabel(el)].join(' ');

  let pageUrl = null;
  try {
    pageUrl = new URL(url);
  } catch {
    pageUrl = null;
  }
  const knownAts = Boolean(pageUrl && isKnownAtsHost(pageUrl.hostname));
  // Hidden fields are frequently spam honeypots (filling one can get the
  // application flagged), and collapsed multi-step panels aren't ours to touch.
  // <inline ats-registry.js dom-primitives.js field-engine.js field-widgets.js fill-sections.js fill-assist.js> Generated by scripts/build.mjs. Do not edit.
  function isKnownAtsHost(hostname) {
    return /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|ziprecruiter\.com|glassdoor\.[a-z.]+|indeed\.com|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu)|eightfold\.ai)$/i.test(
      String(hostname || ''),
    );
  }
  function setNativeElementProp(el, prop, value) {
    const proto =
      el.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, prop)?.set;
    if (setter) setter.call(el, value);
    else el[prop] = value;
  }
  function questionKinds() {
    return {
      EEO_QUESTION:
        /gender|\bsex\b|veteran|\bmilitary\b|armed forces|\bdisab|\brac(?:e|ial)\b|ethnic|hispanic|\blatin[oax]?\b|pronoun|sexual orientation|transgender|\blgbt|\breligio(?:n|us)\b|national origin|nationality|country of (?:birth|origin)|place of birth|birthplace|where (?:were|are) you born|marital status|\bmarried\b|domestic partner|\bpregnan|reasonable accommodation|accommodation (?:needs?|requests?)|workplace accommodation|genetic (?:information|history|tests?)|medical (?:condition|history)|how many children|number of children|(?:parental|family) status|\beeo\b|equal (?:employment|opportunity)|self[\s-]?identif|demographic/i,
      CONSENT_QUESTION:
        /i (agree|consent|certify|acknowledge|attest|authori[sz]e|understand|confirm)\b|terms (of|and)|privacy (policy|notice)|\bsignature\b|\b(certify|attest|acknowledge)\b|i hereby|data (processing|retention)|\bgdpr\b/i,
    };
  }

  function createFieldEngine(config = {}) {
    const idleMs = Number(config.idleMs) > 0 ? Number(config.idleMs) : 800;
    const maxMs = Number(config.maxMs) > 0 ? Number(config.maxMs) : 15000;
    const scopeAttr = typeof config.scopeAttr === 'string' ? config.scopeAttr : '';
    const knownAts = config.knownAts === true;
    const onReset = typeof config.onReset === 'function' ? config.onReset : null;

    // ---------------------------------------------------------------- text
    const clip = (value, max = 200) =>
      String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    const norm = (value) =>
      String(value == null ? '' : value)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const hash = (value) => {
      let h = 0x811c9dc5;
      for (const char of String(value)) {
        h ^= char.charCodeAt(0);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(36);
    };
    const escapeCss = (value) =>
      typeof CSS !== 'undefined' && CSS.escape
        ? CSS.escape(String(value))
        : String(value).replace(/["\\[\]]/g, '\\$&');
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // ---------------------------------------------------------------- caches
    let styleCache = new WeakMap();
    let rootsCache = null;
    const resetCaches = () => {
      rootsCache = null;
      styleCache = new WeakMap();
      onReset?.();
    };

    // Resolves after ~idle ms without DOM mutations, or after max ms regardless.
    // A real navigation tears this context down; the runner treats that as "navigated".
    const settle = (idle = idleMs, max = maxMs) =>
      new Promise((resolve) => {
        let idleTimer = 0;
        let observer = null;
        let maxTimer = 0;
        const done = () => {
          clearTimeout(idleTimer);
          clearTimeout(maxTimer);
          try {
            observer?.disconnect();
          } catch {
            // Already gone with the document.
          }
          resetCaches();
          resolve();
        };
        maxTimer = setTimeout(done, max);
        try {
          observer = new MutationObserver(() => {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(done, idle);
          });
          observer.observe(document.documentElement || document, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: [
              'hidden',
              'aria-hidden',
              'disabled',
              'aria-invalid',
              'aria-busy',
              'aria-expanded',
            ],
          });
        } catch {
          // No observer available: the fixed idle wait below still applies.
        }
        idleTimer = setTimeout(done, idle);
      });

    // ---------------------------------------------------------------- visibility
    const computedStyle = (node) => {
      if (typeof getComputedStyle !== 'function') return null;
      let style = styleCache.get(node);
      if (!style) {
        style = getComputedStyle(node);
        styleCache.set(node, style);
      }
      return style;
    };
    const styleHidden = (node) => {
      if (
        node.hidden ||
        node.getAttribute?.('aria-hidden') === 'true' ||
        node.hasAttribute?.('inert')
      ) {
        return true;
      }
      const style = computedStyle(node);
      if (!style) return false;
      return (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden'
      );
    };
    const parentOf = (node) => node.parentElement || node.getRootNode?.()?.host || null;
    const visible = (el) => {
      if (!el || el.isConnected === false) return false;
      for (let node = el; node && node.nodeType === 1; node = parentOf(node)) {
        if (styleHidden(node)) return false;
        const style = computedStyle(node);
        if (style) {
          const opacity = style.opacity;
          if (opacity !== '' && opacity != null && Number(opacity) === 0) return false;
        }
      }
      return true;
    };
    // File, checkbox and radio inputs are routinely styled away behind a custom
    // control, so only their containers have to be shown.
    const present = (el) => {
      if (!el || el.isConnected === false || el.disabled) return false;
      for (let node = parentOf(el); node && node.nodeType === 1; node = parentOf(node)) {
        if (styleHidden(node)) return false;
      }
      return true;
    };
    const enabled = (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true';

    // ---------------------------------------------------------------- queries
    const shadowRoots = () => {
      if (rootsCache) return rootsCache;
      rootsCache = [];
      const walk = (scope, depth) => {
        if (depth > 6) return;
        let all = [];
        try {
          all = scope.querySelectorAll('*');
        } catch {
          return;
        }
        for (const node of all) {
          if (node.shadowRoot) {
            rootsCache.push(node.shadowRoot);
            walk(node.shadowRoot, depth + 1);
          }
        }
      };
      walk(document, 0);
      return rootsCache;
    };
    // True when `node` sits under `root`, looking through the shadow roots between them.
    const within = (root, node) => {
      for (let current = node; current; current = current.getRootNode?.()?.host) {
        if (root.contains?.(current)) return true;
      }
      return false;
    };
    const queryAll = (selector, root = document) => {
      const found = new Set();
      const add = (scope) => {
        try {
          for (const el of scope.querySelectorAll(selector)) found.add(el);
        } catch {
          // Malformed selector or detached scope.
        }
      };
      add(root);
      for (const shadow of shadowRoots()) {
        if (shadow === root) continue;
        if (root === document || within(root, shadow.host)) add(shadow);
      }
      return [...found];
    };
    const byId = (el, id) => {
      if (!id) return null;
      const root = el?.getRootNode?.();
      const local = root && typeof root.getElementById === 'function' ? root.getElementById(id) : null;
      return local || document.getElementById(id);
    };
    const textOf = (node, max = 300) => clip(node ? (node.innerText ?? node.textContent) : '', max);
    const OWN_TEXT_SKIP_TAGS = new Set([
      'SELECT',
      'OPTION',
      'TEXTAREA',
      'INPUT',
      'BUTTON',
      'SCRIPT',
      'STYLE',
    ]);
    const isExcludedOwnTextEl = (el) =>
      OWN_TEXT_SKIP_TAGS.has(el.tagName) ||
      el.getAttribute?.('aria-hidden') === 'true' ||
      el.getAttribute?.('role') === 'listbox';
    const ownText = (node, max = 300) => {
      if (!node) return '';
      if (node.nodeType === 3) return clip(node.nodeValue, max);
      if (typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
        try {
          const parts = [];
          let total = 0;
          const walker = document.createTreeWalker(
            node,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
            {
              acceptNode(current) {
                if (current === node) return NodeFilter.FILTER_SKIP;
                if (current.nodeType === 1) {
                  return isExcludedOwnTextEl(current)
                    ? NodeFilter.FILTER_REJECT
                    : NodeFilter.FILTER_SKIP;
                }
                return NodeFilter.FILTER_ACCEPT;
              },
            },
          );
          let current;
          while ((current = walker.nextNode())) {
            const chunk = current.nodeValue;
            if (chunk) {
              parts.push(chunk);
              total += chunk.length;
              if (total >= max * 2) break;
            }
          }
          return clip(parts.join(''), max);
        } catch {
          // Fall back below.
        }
      }
      return textOf(node, max);
    };
    const controlText = (el) =>
      clip(
        [
          el.innerText ?? el.textContent,
          el.getAttribute('aria-label'),
          el.value,
          el.getAttribute('title'),
        ]
          .map((part) => clip(part, 120))
          .find(Boolean) || '',
        120,
      );
    const before = (a, b) =>
      Boolean(a.compareDocumentPosition && a.compareDocumentPosition(b) & 4 /* FOLLOWING */);

    // ---------------------------------------------------------------- labels
    const FIELD_BOX =
      '[data-automation-id^="formField"], .field, .form-group, .form-field, .application-question, .question, .input-wrapper, .application-field, li';
    const cleanLabel = (value) =>
      clip(
        String(value || '')
          .replace(/[*✱]/g, ' ')
          .replace(/\(required\)/gi, ' '),
        200,
      );
    const labelParts = (el) => {
      const parts = [];
      const add = (text) => {
        const value = clip(text, 300);
        if (value && !parts.includes(value)) parts.push(value);
      };
      if (el.id) {
        try {
          for (const label of el.getRootNode().querySelectorAll(`label[for="${escapeCss(el.id)}"]`)) {
            add(ownText(label));
          }
        } catch {
          // Unusual ids.
        }
      }
      const wrap = el.closest?.('label');
      if (wrap) add(ownText(wrap));
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        for (const id of labelledBy.split(/\s+/)) {
          const node = byId(el, id);
          if (node && !node.contains(el)) add(ownText(node));
        }
      }
      return parts;
    };
    // The label the page itself ties to the control: <label for>, a wrapping
    // <label>, or aria-labelledby (in the control's own shadow root first).
    const labelText = (el) => labelParts(el).join(' ');
    const rawLabel = (el) => {
      const parts = labelParts(el);
      const aria = clip(el.getAttribute('aria-label'), 300);
      if (aria && !parts.includes(aria)) parts.push(aria);
      if (parts.length) return parts.join(' ');
      const box = el.closest?.(FIELD_BOX);
      if (box) {
        for (const label of box.querySelectorAll(
          'label, legend, [class*="label" i], [data-automation-id*="label" i], [class*="question" i]',
        )) {
          if (label.contains(el) && label !== el.closest('label')) continue;
          const text = ownText(label);
          if (text) {
            parts.push(clip(text, 300));
            break;
          }
        }
      }
      if (!parts.length) {
        const fallback = clip(el.getAttribute('placeholder') || el.getAttribute('title'), 300);
        if (fallback) parts.push(fallback);
      }
      return parts.join(' ');
    };
    const groupContainer = (els) => {
      let node = els[0]?.parentElement;
      while (node && !els.every((el) => node.contains(el))) node = node.parentElement;
      return node;
    };
    const groupQuestion = (els) => {
      const first = els[0];
      const group = first.closest('fieldset, [role="radiogroup"], [role="group"]');
      if (group) {
        const legend = group.querySelector('legend');
        if (legend) return ownText(legend);
        const by = group.getAttribute('aria-labelledby');
        if (by) {
          const text = by
            .split(/\s+/)
            .map((id) => ownText(byId(group, id)))
            .filter(Boolean)
            .join(' ');
          if (text) return text;
        }
        if (group.getAttribute('aria-label')) return clip(group.getAttribute('aria-label'));
      }
      let box = groupContainer(els);
      for (let depth = 0; box && depth < 3; depth += 1, box = box.parentElement) {
        const candidates = [
          ...box.querySelectorAll(
            'legend, label, [class*="label" i], [class*="question" i], [data-automation-id*="label" i], h2, h3, h4, h5, p, span, div',
          ),
        ].slice(0, 60);
        for (const candidate of candidates) {
          if (candidate.querySelector('input, select, textarea')) continue;
          if (els.some((el) => candidate.contains(el) || el.closest('label') === candidate)) continue;
          if (!before(candidate, first)) continue;
          const text = ownText(candidate);
          if (text && text.length > 2) return text;
        }
      }
      return clip(first.getAttribute('aria-label') || first.name || '');
    };
    const optionLabel = (el) => {
      const label = rawLabel(el);
      const question = el.getAttribute('aria-label');
      if (/(^|\.)linkedin\.com$/i.test(location.hostname) && question && label === question) {
        // LinkedIn places the choice beside an empty label; aria-label names the question.
        let row = el.parentElement;
        for (let depth = 0; row && depth < 3; depth += 1, row = row.parentElement) {
          if (row.querySelectorAll('input, select, textarea').length !== 1) break;
          const choices = [...row.querySelectorAll('p')]
            .filter(visible)
            .map((node) => ownText(node))
            .filter((text) => text && text !== question);
          if (choices.length === 1) return clip(choices[0], 160);
          if (choices.length > 1) break;
        }
      }
      return clip(label || el.value || '', 160);
    };
    const markedRequired = (label) => /[*✱]|\(required\)/i.test(String(label || ''));
    const requiredBox = (el) => {
      const box = el.closest?.(FIELD_BOX);
      return Boolean(
        box && box.querySelector('.required, [class*="required" i], abbr[title="required" i]'),
      );
    };

    // ---------------------------------------------------------------- field model
    const TEXT_TYPES = new Set([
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
    const kindOf = (el) => {
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return 'textarea';
      if (tag === 'SELECT') return 'select';
      if (tag === 'INPUT') {
        const type = String(el.type || el.getAttribute('type') || 'text').toLowerCase();
        if (
          type === 'radio' ||
          type === 'checkbox' ||
          type === 'file' ||
          type === 'password' ||
          type === 'search'
        ) {
          return type;
        }
        if (el.getAttribute('role') === 'combobox') return 'listbox';
        return TEXT_TYPES.has(type) ? 'text' : '';
      }
      if (el.getAttribute('aria-haspopup') === 'listbox' || el.getAttribute('role') === 'combobox')
        return 'listbox';
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return 'textarea';
      return '';
    };
    const signatureOf = (el) =>
      norm(
        [
          el.name,
          el.id,
          el.getAttribute('aria-label'),
          el.getAttribute('placeholder'),
          el.getAttribute('autocomplete'),
          el.getAttribute('data-automation-id'),
          rawLabel(el),
        ].join(' '),
      );
    const searchish = (el) =>
      kindOf(el) === 'search' ||
      el.getAttribute('role') === 'searchbox' ||
      Boolean(el.closest?.('[role="search"]')) ||
      /\bsearch\b|\bkeywords?\b/.test(
        norm(
          `${el.name || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`,
        ),
      );
    const FIELD_SELECTOR =
      'input, textarea, select, [contenteditable="true"], [role="combobox"], button[aria-haspopup="listbox"]';
    const fieldControls = (root) =>
      queryAll(FIELD_SELECTOR, root).filter((el) => {
        const kind = kindOf(el);
        if (!kind || kind === 'password' || kind === 'search') return false;
        if (el.closest?.('[role="listbox"]')) return false;
        if (kind === 'checkbox' || kind === 'radio' || kind === 'file') return present(el);
        if (!visible(el) || el.disabled || el.readOnly) return false;
        return !searchish(el);
      });
    const keyFor = (el, kind) => {
      if (kind === 'radio' || kind === 'checkbox-group') {
        const prefix = kind === 'radio' ? 'radio' : 'checkbox';
        return clip(`${prefix}:${el.name || hash(groupQuestion([el]))}`, 200);
      }
      if (el.name) return clip(`name:${el.name}`, 200);
      if (el.id) return clip(`id:${el.id}`, 200);
      const automation = el.getAttribute('data-automation-id');
      if (automation) return clip(`wd:${automation}:${hash(rawLabel(el))}`, 200);
      return clip(`field:${hash(`${rawLabel(el)}|${el.tagName}`)}`, 200);
    };

    // ---------------------------------------------------------------- scope
    const FORM_SCOPE = 'form, [role="form"]';
    const SCOPE_CANDIDATES =
      'form, [role="form"], [data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"]';
    const NEWSLETTER =
      /subscribe|newsletter|job alert|talent (community|network)|get notified|stay (connected|in touch)/;
    const IDENTITY = [/e ?mail/, /phone|mobile/, /first ?name|given/, /last ?name|surname|family/];
    const APPLICATION_TEXT =
      /resume|curriculum|cover letter|application|apply|candidate|experience|work authori/;
    const identityKinds = (fields, patterns) => {
      const signatures = fields.map(signatureOf).join(' ');
      return patterns.filter((pattern) => pattern.test(signatures)).length;
    };
    // Inside a <form> (or a shadow root hosted in one) that scope detection judged.
    const insideForm = (el) => {
      for (let node = el; node; node = node.getRootNode?.()?.host) {
        if (node.closest?.(FORM_SCOPE)) return true;
      }
      return false;
    };
    const passwordShown = (root = document) =>
      queryAll('input[type="password"]', root).some(visible);
    // Bare controls in the body, outside every <form> (those were judged on their own).
    const looseControls = () =>
      document.body ? fieldControls(document.body).filter((el) => !insideForm(el)) : [];
    // Every container that holds an application, best first. `acceptForm` lets a
    // caller apply a stricter test to real <form>s. With none, bare controls in
    // the body count when there are two identity fields or a file input.
    const findScopes = ({ acceptForm } = {}) => {
      const marked = scopeAttr ? queryAll(`[${scopeAttr}]`)[0] || null : null;
      const accepted = [];
      for (const candidate of queryAll(SCOPE_CANDIDATES).filter(visible)) {
        if (passwordShown(candidate)) continue;
        const fields = fieldControls(candidate);
        if (!fields.length) continue;
        const files = fields.filter((el) => kindOf(el) === 'file').length;
        const text = norm(`${candidate.getAttribute('aria-label') || ''} ${textOf(candidate, 3000)}`);
        if (NEWSLETTER.test(text) && fields.length <= 2 && !files) continue;
        const form = Boolean(candidate.matches?.(FORM_SCOPE));
        if (form && acceptForm && !acceptForm(candidate)) continue;
        const application =
          files > 0 ||
          identityKinds(fields, [...IDENTITY, /full ?name|\bname\b/]) >= 2 ||
          APPLICATION_TEXT.test(text) ||
          knownAts;
        if (!application) continue;
        const score = fields.length + files * 3 + (candidate === marked ? 1 : 0);
        accepted.push({ el: candidate, fields, score, kind: form ? 'form' : 'flow' });
      }
      if (accepted.length) return accepted.sort((a, b) => b.score - a.score);
      const body = document.body;
      if (!body || !visible(body) || passwordShown()) return [];
      const loose = looseControls();
      if (loose.length < 2) return [];
      if (loose.some((el) => kindOf(el) === 'file') || identityKinds(loose, IDENTITY) >= 2) {
        return [{ el: body, fields: loose, score: loose.length, kind: 'body' }];
      }
      return [];
    };
    const findScope = (options) => findScopes(options)[0] || null;
    // The controls of a scope findScope returned: a body scope keeps only its bare controls.
    const scopeFields = (el) =>
      el === document.body && scopeAttr && el.hasAttribute?.(scopeAttr)
        ? looseControls()
        : fieldControls(el);

    const core = {
      clip,
      norm,
      hash,
      escapeCss,
      sleep,
      settle,
      resetCaches,
      visible,
      present,
      enabled,
      shadowRoots,
      queryAll,
      byId,
      textOf,
      ownText,
      controlText,
      before,
      FIELD_BOX,
      cleanLabel,
      labelText,
      rawLabel,
      groupContainer,
      groupQuestion,
      optionLabel,
      markedRequired,
      requiredBox,
      kindOf,
      signatureOf,
      searchish,
      FIELD_SELECTOR,
      fieldControls,
      keyFor,
      insideForm,
      findScopes,
      findScope,
      scopeFields,
      NEWSLETTER,
      ...questionKinds(),
    };
    return { ...core, ...createFieldWidgets(core, { idleMs, maxMs }) };
  }
  function createFieldWidgets(core, { idleMs, maxMs }) {
    const {
      clip,
      norm,
      settle,
      visible,
      present,
      queryAll,
      byId,
      textOf,
      ownText,
      rawLabel,
      cleanLabel,
      markedRequired,
      requiredBox,
    } = core;

    // ---------------------------------------------------------------- values
    const nativeSet = (el, prop, value) => setNativeElementProp(el, prop, value);
    const typeInto = (el, value) => {
      const text = String(value == null ? '' : value);
      try {
        el.focus?.();
      } catch {
        // Not focusable.
      }
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') el.textContent = text;
      else nativeSet(el, 'value', text);
      try {
        el.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertFromPaste',
            data: text,
          }),
        );
      } catch {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      try {
        el.blur?.();
      } catch {
        // Ignore.
      }
    };
    const setChecked = (el, checked) => {
      if (Boolean(el.checked) === checked) return;
      el.click();
      if (Boolean(el.checked) !== checked) {
        nativeSet(el, 'checked', checked);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };

    // ---------------------------------------------------------------- selects and listboxes
    const PLACEHOLDER = /^(select|choose|please|none|n a|no selection|pick)\b|^$/;
    const selectOptions = (el) =>
      [...el.options]
        .map((option, index) => ({
          option,
          index,
          text: clip(option.textContent, 160),
          value: option.value,
        }))
        .filter(
          ({ option, index, text, value }) =>
            !option.disabled &&
            String(value).trim() !== '' &&
            !(index === 0 && PLACEHOLDER.test(norm(text))) &&
            text,
        );
    const selectEmpty = (el) => {
      if (el.selectedIndex < 0) return true;
      const option = el.options[el.selectedIndex];
      if (!option || !String(option.value || '').trim()) return true;
      return el.selectedIndex === 0 && PLACEHOLDER.test(norm(option.textContent));
    };
    const selectIndex = (el, index) => {
      const option = el.options[index];
      if (!option) return false;
      nativeSet(el, 'value', option.value);
      if (el.selectedIndex !== index) el.selectedIndex = index;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    const comboContainer = (el) =>
      el.closest(
        '[class*="select__container" i], [class*="select-container" i], [class*="combobox" i], [class*="select" i]',
      ) || el.parentElement;
    const listboxEmpty = (el) => {
      if (el.tagName === 'INPUT') {
        const box = comboContainer(el);
        if (
          box &&
          box.querySelector(
            '[class*="single-value" i], [class*="multi-value" i], [class*="singleValue" i]',
          )
        ) {
          return false;
        }
        return !String(el.value || '').trim();
      }
      return PLACEHOLDER.test(norm(textOf(el, 80)));
    };
    const listboxFor = (el) => {
      const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
      const owned = id ? byId(el, id) : null;
      if (owned) return owned;
      const boxes = queryAll('[role="listbox"]').filter(visible);
      return boxes[boxes.length - 1] || null;
    };
    const listedOptions = (el) => {
      const box = listboxFor(el);
      return box ? queryAll('[role="option"]', box).filter(visible) : [];
    };
    const openListbox = async (el) => {
      try {
        el.focus?.();
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        if (el.tagName === 'INPUT') {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        } else {
          el.click();
        }
      } catch {
        // Unusual widget.
      }
      await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      return listedOptions(el);
    };
    const closeListbox = async (el) => {
      try {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (el.tagName !== 'INPUT' && el.getAttribute('aria-expanded') === 'true') el.click();
        el.blur?.();
      } catch {
        // Ignore.
      }
      await settle(Math.min(idleMs, 100), Math.min(maxMs, 800));
    };

    // Answer → option: exact (case-insensitive), then option starts with the answer,
    // answer starts with the option, option contains the answer, answer contains the
    // option. Matching is on whole words so "No" never matches "Not applicable".
    const pickOption = (texts, answer) => {
      let target = norm(answer);
      if (target === 'true') target = 'yes';
      if (target === 'false') target = 'no';
      if (!target) return -1;
      const items = texts.map((text) => norm(text));
      const tiers = [
        (option) => option === target,
        (option) => option.startsWith(`${target} `),
        (option) => target.startsWith(`${option} `),
        (option) => ` ${option} `.includes(` ${target} `),
        (option) => option.length >= 2 && ` ${target} `.includes(` ${option} `),
      ];
      for (let tier = 0; tier < tiers.length; tier += 1) {
        const matches = items
          .map((option, index) => (option && tiers[tier](option) ? index : -1))
          .filter((index) => index >= 0);
        if (matches.length === 1) return matches[0];
        if (matches.length > 1 && tier < 4) {
          return matches.sort((a, b) => items[a].length - items[b].length)[0];
        }
      }
      return -1;
    };
    // Manual autofill picks only an option it can name without guessing: the one
    // equal to the answer, else the only one that starts with it.
    const strictPick = (texts, answer) => {
      const target = norm(answer);
      if (!target) return -1;
      const items = texts.map((text) => norm(text));
      for (const test of [(option) => option === target, (option) => option.startsWith(`${target} `)]) {
        const matches = items
          .map((option, index) => (option && test(option) ? index : -1))
          .filter((index) => index >= 0);
        if (matches.length === 1) return matches[0];
        if (matches.length > 1) return -1;
      }
      return -1;
    };
    // Opens a custom dropdown (or types into a typeahead until options appear)
    // and clicks the option `pick` names. Returns whether the widget now shows a value.
    const chooseListbox = async (el, answer, { pick = pickOption, clearOnMiss = false } = {}) => {
      let options = await openListbox(el);
      let typed = false;
      if (!options.length && el.tagName === 'INPUT') {
        // Typeahead combobox: options only appear once something is typed.
        typeInto(el, answer);
        typed = true;
        el.focus?.();
        await settle(Math.min(idleMs, 300), Math.min(maxMs, 3000));
        options = listedOptions(el);
      }
      const index = pick(
        options.map((option) => textOf(option, 160)),
        answer,
      );
      if (index < 0) {
        if (typed && clearOnMiss) typeInto(el, '');
        await closeListbox(el);
        return false;
      }
      const option = options[index];
      option.scrollIntoView?.({ block: 'nearest' });
      if (typeof PointerEvent === 'function') {
        option.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      }
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      option.click();
      await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      if (listboxEmpty(el)) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle(Math.min(idleMs, 150), Math.min(maxMs, 1500));
      }
      return !listboxEmpty(el);
    };

    // ---------------------------------------------------------------- files
    // A file input for the candidate's own photo; never a résumé fallback.
    const PHOTO_FIELD = /\bphoto(graph)?\b|headshot|\bpicture\b|profile (image|pic)|avatar|portrait/;
    // `fallback` lets the runner use the only unlabeled upload for the résumé.
    const fileInputs = (root, { fallback = true } = {}) => {
      const inputs = queryAll('input[type="file"]', root).filter(present);
      const described = inputs.map((el) => {
        const box = el.closest(
          '.field, .form-group, [data-automation-id^="formField"], [class*="upload" i], [class*="attachment" i], fieldset, li',
        );
        const label = rawLabel(el) || (box ? ownText(box, 200) : '');
        const signature = norm(
          `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-automation-id') || ''} ${label} ${box ? ownText(box, 200) : ''}`,
        );
        const role = /cover/.test(signature)
          ? 'cover'
          : /resume|curriculum|\bcv\b/.test(signature)
            ? 'resume'
            : PHOTO_FIELD.test(signature)
              ? 'photo'
              : 'other';
        const required =
          Boolean(el.required) ||
          el.getAttribute('aria-required') === 'true' ||
          markedRequired(label) ||
          requiredBox(el);
        return {
          el,
          role,
          accept: clip(el.getAttribute('accept') || '', 120),
          label:
            cleanLabel(label) ||
            (role === 'cover' ? 'Cover letter' : role === 'photo' ? 'Photo' : 'Resume/CV'),
          required,
        };
      });
      if (fallback && !described.some((item) => item.role === 'resume')) {
        const fallback = described.find((item) => item.role === 'other');
        if (fallback) fallback.role = 'resume';
      }
      return described;
    };
    // Puts each { role, name, type, base64 } file on the first empty input of its
    // role through DataTransfer, the one scripted path browsers accept.
    const attachFiles = (inputs, files) => {
      const used = new Set();
      const attached = [];
      for (const file of Array.isArray(files) ? files : []) {
        const target = inputs.find(
          (item) =>
            item.role === file?.role &&
            !used.has(item.el) &&
            !(item.el.files && item.el.files.length),
        );
        if (!target || !file.base64) continue;
        try {
          const binary = atob(String(file.base64));
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1)
            bytes[index] = binary.charCodeAt(index);
          const blob = new File([bytes], String(file.name || 'Resume.pdf'), {
            type: String(file.type || 'application/octet-stream'),
          });
          const transfer = new DataTransfer();
          transfer.items.add(blob);
          target.el.files = transfer.files;
          target.el.dispatchEvent(new Event('input', { bubbles: true }));
          target.el.dispatchEvent(new Event('change', { bubbles: true }));
          used.add(target.el);
          if (target.el.files && target.el.files.length) attached.push({ role: file.role, el: target.el });
        } catch {
          // The page rejected scripted files; the caller reports it as a field the user must handle.
        }
      }
      return attached;
    };

    // ---------------------------------------------------------------- confirmation
    const SUCCESS_TEXT = [
      // Mirrors watcher.js successText (tests keep the two lists in sync).
      /application (has been )?(received|submitted)/i,
      /thank you for (applying|your application)/i,
      /we('ve| have) received your application/i,
      /application complete/i,
      /successfully (applied|submitted)/i,
      // Runner-only ATS confirmation phrasings.
      /thanks for applying/i,
      /application (was|has been) (successfully )?(sent|submitted|received)/i,
      /your application (is|was) (on its way|complete)/i,
    ];
    // Tightest first, so the reported confirmation is the message, not its container.
    const SUCCESS_REGIONS = [
      'h1, h2, h3',
      '[role="status"], [role="alert"], [aria-live]',
      '[data-testid*="confirm" i], [data-automation-id*="confirm" i], [data-automation-id*="congratulations" i], [role="dialog"], #application_confirmation, [class*="confirmation" i], [class*="thank" i]',
    ];
    // A visible confirmation message, read from headings and status regions only.
    const confirmationText = () => {
      for (const selector of SUCCESS_REGIONS) {
        for (const region of queryAll(selector)) {
          if (!visible(region)) continue;
          const text = textOf(region, 2000);
          if (SUCCESS_TEXT.some((pattern) => pattern.test(text))) return clip(text, 500);
        }
      }
      return '';
    };

    return {
      nativeSet,
      typeInto,
      setChecked,
      PLACEHOLDER,
      selectOptions,
      selectEmpty,
      selectIndex,
      listboxEmpty,
      listboxFor,
      listedOptions,
      openListbox,
      closeListbox,
      pickOption,
      strictPick,
      chooseListbox,
      PHOTO_FIELD,
      fileInputs,
      attachFiles,
      SUCCESS_TEXT,
      SUCCESS_REGIONS,
      confirmationText,
    };
  }
  function createSectionFiller(ctx) {
    const { fe, scopes, dryRun, canAdd, approved } = ctx;
    const SECTIONS = {
      work: {
        label: 'work history',
        anchors: ['company', 'title'],
        roles: new Set(['company', 'title', 'location', 'start', 'end', 'current', 'summary']),
        words: /experience|employment|work history|\bwork\b|\bjob\b|position|employer/,
      },
      education: {
        label: 'education',
        anchors: ['school', 'degree'],
        roles: new Set(['school', 'degree', 'field', 'start', 'end']),
        words: /education|school|degree|university|college/,
      },
    };
    const MONTHS = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december',
    ];

    // A month or year box often names only its part; the date it belongs to is
    // on the surrounding Workday formField or fieldset.
    const sigOf = (el) => {
      const box = el.closest?.('[data-automation-id^="formField"], fieldset');
      const boxLabel = box ? box.querySelector('label, legend') : null;
      return fe.norm(
        [
          el.name,
          el.id,
          el.getAttribute('aria-label'),
          el.getAttribute('placeholder'),
          el.getAttribute('data-automation-id'),
          fe.rawLabel(el),
          box?.getAttribute('data-automation-id'),
          boxLabel && !boxLabel.contains(el) ? fe.ownText(boxLabel, 120) : '',
        ]
          .join(' ')
          .replace(/([a-z])([A-Z])/g, '$1 $2'),
      );
    };
    const dateLike = (el, sig) =>
      /^(date|month)$/.test(String(el.type || '').toLowerCase()) ||
      /date|month|year|\bfrom\b|\bto\b|start|\bend\b|graduat|attended/.test(sig);
    const roleOf = (el) => {
      const kind = fe.kindOf(el);
      if (!kind || kind === 'file' || kind === 'radio' || kind === 'password') return '';
      const sig = sigOf(el);
      if (kind === 'checkbox') {
        return /current|present|i work here|still (work|employed)/.test(sig) ? 'current' : '';
      }
      if (/\b(school|university|college|institution)\b/.test(sig) && !/high school diploma/.test(sig))
        return 'school';
      if (/field of study|discipline|\bmajor\b|area of study|speciali[sz]ation|concentration/.test(sig))
        return 'field';
      if (/\bdegree\b|qualification/.test(sig)) return 'degree';
      if (/description|responsibilit|summary|achievement|duties/.test(sig)) return 'summary';
      if (dateLike(el, sig)) {
        if (/\b(end|to|until|finish|graduat\w*|completion|last)\b/.test(sig)) return 'end';
        if (/\b(start|from|begin\w*|first)\b/.test(sig)) return 'start';
        return '';
      }
      if (/\b(company|employer|organi[sz]ation)\b/.test(sig) && !/website|url|size/.test(sig))
        return 'company';
      if (/job title|\btitle\b|\bposition\b|\brole\b/.test(sig)) return 'title';
      if (/\blocation\b|\bcity\b/.test(sig)) return 'location';
      return '';
    };

    const chains = new Map();
    const chainOf = (el) => {
      let chain = chains.get(el);
      if (chain) return chain;
      chain = [];
      for (let node = el; node; node = node.parentElement || node.getRootNode?.()?.host || null)
        chain.push(node);
      chain.reverse();
      chains.set(el, chain);
      return chain;
    };
    const common = (a, b) => {
      const left = chainOf(a);
      const right = chainOf(b);
      let depth = 0;
      while (depth < left.length && depth < right.length && left[depth] === right[depth]) depth += 1;
      return { depth, node: left[depth - 1] || null };
    };
    const identityField = (el) => {
      const type = String(el.type || '').toLowerCase();
      if (type === 'email' || type === 'tel') return true;
      return /\be ?mail\b|\bphone\b|first name|last name|given name|family name/.test(sigOf(el));
    };

    const scan = () => {
      chains.clear();
      const controls = [];
      const seen = new Set();
      for (const scope of scopes()) {
        for (const el of fe.fieldControls(scope)) {
          if (seen.has(el)) continue;
          seen.add(el);
          controls.push(el);
        }
      }
      const identities = controls.filter(identityField);
      const typed = controls.map((el) => ({ el, role: roleOf(el) })).filter((item) => item.role);
      const result = { work: [], education: [] };
      const anchors = [];
      for (const [type, section] of Object.entries(SECTIONS)) {
        for (const role of section.anchors) {
          const found = typed.filter((item) => item.role === role);
          if (!found.length) continue;
          for (const item of found) anchors.push({ type, el: item.el, role, fields: new Map() });
          break;
        }
      }
      if (!anchors.length) return result;
      const crossesIdentity = (node) =>
        Boolean(node) && identities.some((el) => node === el || node.contains?.(el));
      for (const item of typed) {
        if (anchors.some((anchor) => anchor.el === item.el)) continue;
        let best = null;
        let bestDepth = -1;
        for (const anchor of anchors) {
          if (!SECTIONS[anchor.type].roles.has(item.role)) continue;
          const shared = common(anchor.el, item.el);
          if (crossesIdentity(shared.node)) continue;
          const precedes = fe.before(anchor.el, item.el) || anchor.el === item.el;
          if (shared.depth > bestDepth || (shared.depth === bestDepth && precedes)) {
            best = anchor;
            bestDepth = shared.depth;
          }
        }
        if (!best) continue;
        if (!best.fields.has(item.role)) best.fields.set(item.role, []);
        best.fields.get(item.role).push(item.el);
      }
      for (const anchor of anchors) {
        if (!anchor.fields.size) continue;
        anchor.fields.set(anchor.role, [anchor.el, ...(anchor.fields.get(anchor.role) || [])]);
        result[anchor.type].push(anchor);
      }
      for (const type of Object.keys(result)) {
        result[type].sort((a, b) => (fe.before(a.el, b.el) ? -1 : 1));
      }
      return result;
    };

    const addButton = (type) => {
      const words = SECTIONS[type].words;
      const other = SECTIONS[type === 'work' ? 'education' : 'work'].words;
      for (const scope of scopes()) {
        for (const el of fe.queryAll('button, a, [role="button"]', scope)) {
          if (!fe.visible(el) || !fe.enabled(el)) continue;
          const text = fe.norm(fe.controlText(el));
          if (!/^add\b/.test(text) || text.length > 60 || /apply|submit/.test(text)) continue;
          if (el.tagName === 'BUTTON' && el.form && String(el.type || 'submit') === 'submit') continue;
          const href = el.tagName === 'A' ? String(el.getAttribute('href') || '') : '';
          if (href && !/^(#|javascript:)/i.test(href)) continue;
          if (words.test(text)) return el;
          if (other.test(text)) continue;
          const automation = el.closest?.('[data-automation-id]')?.getAttribute('data-automation-id') || '';
          const automationText = fe.norm(automation.replace(/([a-z])([A-Z])/g, '$1 $2'));
          if (words.test(automationText)) return el;
          for (let node = el.parentElement, depth = 0; node && depth < 6; node = node.parentElement) {
            depth += 1;
            const heading = node.querySelector?.(
              'h1, h2, h3, h4, h5, legend, [role="heading"], [data-automation-id*="Heading" i]',
            );
            const label = fe.norm(heading ? fe.textOf(heading, 120) : '');
            if (!label) continue;
            if (words.test(label) && !other.test(label)) return el;
            if (other.test(label)) break;
          }
        }
      }
      return null;
    };

    const parts = (value) => {
      const match = /^(\d{4})(?:-(\d{1,2}))?/.exec(String(value || ''));
      if (!match) return null;
      const month = match[2] ? Math.min(12, Math.max(1, Number(match[2]))) : 1;
      return { year: match[1], month, mm: String(month).padStart(2, '0') };
    };
    const dateText = (el, date) => {
      const type = String(el.type || '').toLowerCase();
      const sig = sigOf(el);
      if (type === 'month') return `${date.year}-${date.mm}`;
      if (type === 'date') return `${date.year}-${date.mm}-01`;
      if (/\bmonth\b/.test(sig) && !/\byear\b/.test(sig)) return date.mm;
      if (/\byear\b/.test(sig) && !/\bmonth\b/.test(sig)) return date.year;
      const hint = String(el.getAttribute('placeholder') || '').toLowerCase();
      if (/yyyy\s*-\s*mm/.test(hint)) return `${date.year}-${date.mm}`;
      if (/mm\s*\/\s*dd\s*\/\s*yyyy/.test(hint)) return `${date.mm}/01/${date.year}`;
      return `${date.mm}/${date.year}`;
    };
    const optionFor = (el, wanted, date) => {
      const options = fe.selectOptions(el);
      if (date) {
        const monthName = MONTHS[date.month - 1];
        const month = options.find(({ text, value }) => {
          const label = fe.norm(text);
          return (
            label === monthName ||
            label === monthName.slice(0, 3) ||
            Number(label) === date.month ||
            Number(value) === date.month
          );
        });
        const year = options.find(({ text }) => fe.norm(text) === date.year);
        const sig = sigOf(el);
        if (/\bmonth\b/.test(sig) && month) return month.text;
        if (year) return year.text;
        return month ? month.text : '';
      }
      const index = fe.strictPick(
        options.map((option) => option.text),
        wanted,
      );
      return index < 0 ? '' : options[index].text;
    };

    const fillBlock = async (type, block, entry) => {
      const value = {
        company: entry.company,
        title: entry.title,
        location: entry.location,
        summary: entry.summary,
        school: entry.school,
        degree: entry.degree,
        field: entry.field,
      };
      let count = 0;
      for (const [role, els] of block.fields) {
        if (role === 'end' && entry.current === true) continue;
        for (const el of els) {
          const meta = { role: `${type}.${role}`, via: 'section', required: false };
          const kind = fe.kindOf(el);
          if (role === 'current') {
            if (entry.current === true && (await ctx.check(el, meta))) count += 1;
            continue;
          }
          const date = role === 'start' || role === 'end' ? parts(entry[`${role}Date`]) : null;
          if ((role === 'start' || role === 'end') && !date) continue;
          const wanted = date ? '' : String(value[role] || '').trim();
          if (!date && !wanted) continue;
          let done = false;
          if (kind === 'select') {
            const option = optionFor(el, wanted, date);
            done = Boolean(option) && (await ctx.select(el, option, meta));
          } else if (kind === 'listbox') {
            done = await ctx.listbox(el, date ? dateText(el, date) : wanted, meta);
          } else if (kind === 'text' || kind === 'textarea') {
            done = await ctx.text(el, date ? dateText(el, date) : wanted, meta);
          }
          if (done) count += 1;
        }
      }
      return count;
    };

    // Claims every section field so the generic passes leave them alone, fills
    // the blocks the page shows, and adds blocks only when `canAdd` allows it.
    const run = async () => {
      let count = 0;
      let found = scan();
      for (const block of [...found.work, ...found.education]) {
        for (const els of block.fields.values()) for (const el of els) ctx.claim(el);
      }
      for (const type of Object.keys(SECTIONS)) {
        const entries = ctx.entries[type];
        if (!entries.length) continue;
        const missing = entries.length - found[type].length;
        const button = missing > 0 ? addButton(type) : null;
        const addKey = `section:add:${type}`;
        const preserved = found[type].length;
        if (button && dryRun) {
          ctx.previewAdd({
            key: addKey,
            type,
            label: `Add ${missing} ${SECTIONS[type].label} ${missing === 1 ? 'entry' : 'entries'}`,
            nextValue: entries
              .slice(found[type].length)
              .map((entry) => entry.company || entry.school || entry.title || entry.degree || '')
              .filter(Boolean)
              .join(', '),
          });
        } else if (button && canAdd(addKey)) {
          let clicks = 0;
          let target = button;
          while (target && found[type].length < entries.length && clicks < 10) {
            const before = found[type].length;
            target.click();
            clicks += 1;
            await fe.settle(250, 2500);
            found = scan();
            if (found[type].length <= before) break;
            for (const block of found[type]) {
              for (const els of block.fields.values()) for (const el of els) ctx.claim(el);
            }
            target = found[type].length < entries.length ? addButton(type) : null;
          }
          ctx.noteAdd(type, clicks);
        }
        for (let index = 0; index < Math.min(entries.length, found[type].length); index += 1) {
          const added = index >= preserved;
          count += added
            ? await approved(() => fillBlock(type, found[type][index], entries[index]))
            : await fillBlock(type, found[type][index], entries[index]);
        }
      }
      return count;
    };

    return { run, scan, roleOf };
  }
  function createFormAssist(ctx) {
    const { fe } = ctx;

    const controls = () => {
      const seen = new Set();
      const out = [];
      for (const scope of ctx.scopes()) {
        for (const el of fe.fieldControls(scope)) {
          if (seen.has(el) || !ctx.allowed(el)) continue;
          seen.add(el);
          out.push(el);
        }
      }
      return out;
    };

    // One entry per question: radio groups and same-name checkbox groups collapse.
    const fields = () => {
      const list = controls();
      const out = [];
      const grouped = new Set();
      for (const el of list) {
        if (grouped.has(el)) continue;
        const kind = fe.kindOf(el);
        let els = [el];
        if ((kind === 'radio' || kind === 'checkbox') && el.name) {
          const root = el.form || el.getRootNode?.() || document;
          els = list.filter(
            (other) =>
              other.name === el.name &&
              fe.kindOf(other) === kind &&
              (other.form || other.getRootNode?.() || document) === root,
          );
        }
        for (const item of els) grouped.add(item);
        const group = els.length > 1 || kind === 'radio';
        const type = group ? (kind === 'radio' ? 'radio' : 'checkbox-group') : kind;
        const raw = group ? fe.groupQuestion(els) : fe.rawLabel(el);
        const label = fe.cleanLabel(raw) || fe.clip(el.name || el.id || 'Field', 120);
        out.push({ el, els, type, key: fe.keyFor(el, group ? type : kind), raw, label });
      }
      return out;
    };

    const emptyOf = (field) => {
      const { el, els, type } = field;
      if (els.some((item) => ctx.previewed(item))) return false;
      if (type === 'radio' || type === 'checkbox-group' || type === 'checkbox')
        return !els.some((item) => item.checked);
      if (type === 'file') return !(el.files && el.files.length);
      if (type === 'select') return ctx.selectEmpty(el);
      if (type === 'listbox') return fe.listboxEmpty(el);
      const value = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.textContent;
      return !String(value || '').trim();
    };
    const classify = (field) => {
      const text = fe.norm(`${field.raw} ${field.el.name || ''} ${field.el.id || ''}`);
      if (field.type === 'file') return 'file';
      if (fe.EEO_QUESTION.test(text)) return 'eeo';
      if (fe.CONSENT_QUESTION.test(text) || ctx.consent(text)) return 'consent';
      return 'question';
    };
    const requiredOf = ({ el, els, raw }) =>
      els.some((item) => item.required || item.getAttribute('aria-required') === 'true') ||
      fe.markedRequired(raw) ||
      fe.requiredBox(el);
    const optionsOf = ({ el, els, type }) => {
      if (type === 'select') return fe.selectOptions(el).map((option) => option.text).slice(0, 30);
      if (type === 'radio' || type === 'checkbox-group')
        return els.map((item) => fe.optionLabel(item)).filter(Boolean).slice(0, 30);
      return [];
    };

    // Everything a person still has to do, in page order: unanswered questions,
    // files to attach, consents and EEO questions (always theirs to answer).
    const remaining = () => {
      const files = new Map();
      for (const scope of ctx.scopes()) {
        for (const item of fe.fileInputs(scope, { fallback: false })) files.set(item.el, item);
      }
      const out = [];
      for (const field of fields()) {
        if (!emptyOf(field)) continue;
        const kind = classify(field);
        const item = {
          key: field.key,
          label: field.label,
          kind,
          type: field.type,
          required: requiredOf(field),
          options: optionsOf(field),
        };
        if (kind === 'file') {
          const fileMeta = files.get(field.el);
          item.role = fileMeta?.role || 'other';
          if (fileMeta?.accept) item.accept = fileMeta.accept;
        }
        out.push(item);
        if (out.length >= 60) break;
      }
      return out;
    };

    const find = (key) => fields().find((field) => field.key === key) || null;

    const focus = (key) => {
      const field = find(key);
      if (!field) return false;
      const target = field.els.find((item) => fe.visible(item)) || field.el;
      try {
        target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        target.focus?.({ preventScroll: true });
      } catch {
        // Not focusable.
      }
      ctx.highlight(target);
      return true;
    };

    // Answers the person approved in the popup. Each lands only in an empty
    // field of its own key; EEO, consent and file fields are always refused.
    const answer = async (list) => {
      const results = [];
      for (const item of Array.isArray(list) ? list.slice(0, 40) : []) {
        const key = String(item?.key || '');
        const value = String(item?.answer ?? '').trim();
        const field = key && value ? find(key) : null;
        if (!field) {
          results.push({ key, status: 'not-found' });
          continue;
        }
        const kind = classify(field);
        if (kind !== 'question') {
          results.push({ key, status: kind });
          continue;
        }
        if (!emptyOf(field)) {
          results.push({ key, status: 'skipped' });
          continue;
        }
        const meta = { role: 'answer', via: 'suggest', required: requiredOf(field) };
        const { el, els, type } = field;
        let done = false;
        if (type === 'select') {
          const options = fe.selectOptions(el);
          const index = fe.pickOption(
            options.map((option) => option.text),
            value,
          );
          done = index >= 0 && (await ctx.select(el, options[index].text, meta));
        } else if (type === 'radio') {
          const labels = els.map((option) => fe.optionLabel(option));
          const index = fe.pickOption(labels, value);
          done = index >= 0 && (await ctx.radio(els, els[index], labels[index], meta));
        } else if (type === 'checkbox') {
          done = /^(yes|y|true|agree|checked)\b/i.test(value) && (await ctx.check(el, meta));
        } else if (type === 'listbox') {
          done = await ctx.listbox(el, value, meta, fe.pickOption);
        } else if (type === 'text' || type === 'textarea') {
          done = await ctx.text(el, value, meta);
        }
        results.push({ key, status: done ? 'filled' : 'unmatched' });
      }
      return results;
    };

    // Manual attach fills only résumé and cover-letter uploads. Any other upload
    // (transcript, portfolio) takes the résumé only when the person picked it.
    const attach = (files, key = '') => {
      const list = Array.isArray(files) ? files : [];
      let inputs = [];
      let sent = list;
      if (key) {
        const field = find(key);
        const file = list.find((item) => item?.role === 'resume');
        if (!field || field.type !== 'file' || !file) return [];
        inputs = [{ el: field.el, role: 'resume' }];
        sent = [file];
      } else {
        for (const scope of ctx.scopes()) inputs.push(...fe.fileInputs(scope, { fallback: false }));
      }
      const attached = fe.attachFiles(inputs, sent);
      const all = fields();
      return attached.map((item) => {
        ctx.attached(item.el);
        const field = all.find((entry) => entry.el === item.el);
        return { role: item.role, key: field?.key || '', label: field?.label || '' };
      });
    };

    return { remaining, focus, answer, attach };
  }
  // </inline>
  const fe = createFieldEngine({ idleMs: 250, maxMs: 2500, knownAts });
  const visible = fe.visible;
  if (vault.probeSuccess === true) {
    return {
      success: Boolean(fe.confirmationText()),
      pageUrl: typeof location === 'undefined' ? '' : location.href,
    };
  }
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
  // The AI Apply runner has already identified the application container (a
  // Workday step with no <form>, or a form that also mentions signing in) and
  // passes it as a selector so the same field logic runs inside it.
  let forcedScopes = [];
  if (!probeOnly && typeof vault.scopeSelector === 'string' && vault.scopeSelector) {
    forcedScopes = fe.queryAll(vault.scopeSelector).filter(visible).slice(0, 4);
  }
  // Otherwise the runner's findScope picks the scopes, with likelyApplicationScope
  // as the stricter test for real <form>s: Workday renders each step in a
  // container without a <form>, and some flows put bare controls in the body.
  let bareScope = '';
  let applicationScopes = forcedScopes;
  if (!applicationScopes.length) {
    const found = fe.findScopes({ acceptForm: likelyApplicationScope });
    const forms = found.filter((scope) => scope.kind === 'form');
    const flows = found.filter((scope) => scope.kind === 'flow');
    if (forms.length) {
      applicationScopes = forms.map((scope) => scope.el);
    } else if (flows.length) {
      applicationScopes = flows.map((scope) => scope.el);
      bareScope = 'flow';
    } else if (found[0]?.kind === 'body') {
      applicationScopes = [found[0].el];
      bareScope = 'body';
    }
  }
  if (probeOnly) return applicationScopes.length > 0;
  if (!applicationScopes.length) return documentCommand ? { remaining: [] } : 0;

  // A container or body scope can hold a site search box or a form already
  // judged not to be an application; neither is ever filled.
  const allowedControl = (el) =>
    !bareScope || (!fe.searchish(el) && !(bareScope === 'body' && fe.insideForm(el)));
  const scopedQuery = (selector) => {
    const found = new Set();
    for (const scope of applicationScopes) {
      for (const el of fe.queryAll(selector, scope)) found.add(el);
    }
    return [...found].filter(allowedControl);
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
    if (el.tagName !== 'INPUT' || fe.kindOf(el) === 'listbox') return false;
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
  // Fields inside a section entry the user approved adding are filled without
  // their own preview keys, which did not exist when the preview ran.
  let approvedAdd = false;
  const skipKey = (key) => Boolean(selectedKeys) && !selectedKeys.has(key) && !approvedAdd;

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
      fe.cleanLabel(fe.rawLabel(el)) ||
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
    if (skipKey(key)) return false;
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
    // A widget that wipes scripted text (a typeahead, a masked input) did not get filled.
    if (!String(el.value || '').trim()) {
      previewItems.pop();
      return false;
    }
    highlight(el);
    return true;
  };

  // Some ATSes (rich-text screening answers) use a contenteditable div rather
  // than a textarea. Commit through textContent + the same input/change pair.
  const setContentEditable = (el, value) => {
    const key = fieldMetaKey(el, currentMeta);
    if (skipKey(key)) return false;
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
      if (skipKey(key)) return false;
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
      return commitRadio(group, el, own || target);
    }
    return false;
  };
  const commitRadio = (group, el, choice) => {
    const key = fieldMetaKey(el, currentMeta);
    if (skipKey(key)) return false;
    previewItems.push({
      key,
      label: currentMeta.labelOverride || fieldDisplayLabel(el, currentMeta),
      role: currentMeta.role,
      strategy: 'radio',
      via: currentMeta.via,
      required: Boolean(currentMeta.required),
      currentValue: '',
      nextValue: String(choice).trim(),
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
  };
  const setCheckbox = (el) => {
    if (el.checked || previewedElements.has(el)) return false;
    const key = fieldMetaKey(el, currentMeta);
    if (skipKey(key)) return false;
    previewItems.push({
      key,
      label: fieldDisplayLabel(el, currentMeta),
      role: currentMeta.role,
      strategy: 'checkbox',
      via: currentMeta.via,
      required: Boolean(currentMeta.required),
      currentValue: '',
      nextValue: 'Checked',
    });
    if (dryRun) {
      previewedElements.add(el);
      return true;
    }
    undoEntries.push({ kind: 'radio', group: [el], states: [{ el, checked: false }] });
    fe.setChecked(el, true);
    highlight(el);
    return Boolean(el.checked);
  };
  // Custom dropdowns and typeaheads: open, type when needed, and click the one
  // option `pick` names. A miss clears what was typed and fills nothing.
  const runListbox = async (el, value, meta, pick = fe.strictPick) => {
    if (previewedElements.has(el) || !fe.listboxEmpty(el)) return false;
    const key = fieldMetaKey(el, meta);
    if (skipKey(key)) return false;
    const item = {
      key,
      label: fieldDisplayLabel(el, meta),
      role: meta.role,
      strategy: 'listbox',
      via: meta.via,
      required: Boolean(meta.required),
      currentValue: '',
      nextValue: String(value),
    };
    if (dryRun) {
      previewItems.push(item);
      previewedElements.add(el);
      return true;
    }
    const prevValue = el.tagName === 'INPUT' ? String(el.value || '') : null;
    if (!(await fe.chooseListbox(el, value, { pick, clearOnMiss: true }))) return false;
    previewItems.push(item);
    if (prevValue !== null) undoEntries.push({ kind: 'value', el, prevValue });
    highlight(el);
    return true;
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

  const finishUndo = () => {
    if (dryRun || !undoEntries.length) return;
    const earlier = Array.isArray(globalThis.__linearJobAutofillUndo)
      ? globalThis.__linearJobAutofillUndo
      : [];
    globalThis.__linearJobAutofillUndo = [...earlier, ...undoEntries];
  };
  const assist = createFormAssist({
    fe,
    scopes: () => applicationScopes,
    allowed: allowedControl,
    previewed: (el) => previewedElements.has(el),
    selectEmpty,
    consent: (text) => consentRe.test(text),
    highlight,
    text: async (el, value, meta) => {
      currentMeta = meta;
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
        return !String(el.textContent || '').trim() && setContentEditable(el, value);
      }
      return fillable(el) && isEmpty(el) && setValue(el, value);
    },
    select: async (el, text, meta) => {
      currentMeta = meta;
      return selectEmpty(el) && setSelect(el, text);
    },
    radio: async (group, el, label, meta) => {
      currentMeta = { ...meta, labelOverride: fe.clip(fe.groupQuestion(group), 80) };
      return commitRadio(group, el, label);
    },
    check: async (el, meta) => {
      currentMeta = meta;
      return setCheckbox(el);
    },
    listbox: (el, value, meta, pick) => runListbox(el, value, meta, pick),
    attached: (el) => undoEntries.push({ kind: 'files', el }),
  });
  if (typeof vault.focusFieldKey === 'string') return { focused: assist.focus(vault.focusFieldKey) };
  if (Array.isArray(vault.attachFiles)) {
    const fields = assist.attach(vault.attachFiles, String(vault.attachFieldKey || ''));
    finishUndo();
    return {
      attached: fields.map((item) => item.role),
      fields,
      remaining: assist.remaining(),
      undoAvailable: undoEntries.length > 0,
    };
  }
  if (Array.isArray(vault.fieldAnswers)) {
    const results = await assist.answer(vault.fieldAnswers);
    finishUndo();
    return {
      results,
      count: results.filter((item) => item.status === 'filled').length,
      remaining: assist.remaining(),
      undoAvailable: undoEntries.length > 0,
    };
  }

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
      const combo = target ? null : candidates.find((el) => fe.kindOf(el) === 'listbox');
      if (combo) {
        if (!fe.listboxEmpty(combo) || previewedElements.has(combo)) {
          coverage.skipped += 1;
          note(base, 'skipped');
        } else if (await runListbox(combo, value, currentMeta)) {
          filled += 1;
          coverage.filled += 1;
          note(base, 'filled');
        } else {
          note(base, 'unmatched');
        }
      } else if (!target) {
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

  // Pass 1b — repeating work-history and education entries. Their fields are
  // claimed even with nothing to fill, so no generic rule guesses into them.
  const sectionClaimed = new Set();
  if (!aiApplyCoreOnly) {
    const sectionValue = async (el, meta, write) => {
      currentMeta = meta;
      if (!(await write())) return false;
      filled += 1;
      coverage.generic += 1;
      note({ role: meta.role, selector: null, strategy: 'text', required: false, via: 'section' }, 'filled');
      return true;
    };
    const dateInput = (el) =>
      el.tagName === 'INPUT' &&
      ['month', 'date', 'number'].includes(String(el.type || '').toLowerCase()) &&
      !el.disabled &&
      !el.readOnly &&
      visible(el) &&
      !offscreenTrap(el);
    const sections = createSectionFiller({
      fe,
      scopes: () => applicationScopes.filter(Boolean),
      dryRun,
      entries: { work: workHistory, education },
      canAdd: (key) => !selectedKeys || selectedKeys.has(key),
      approved: async (run) => {
        approvedAdd = true;
        try {
          return await run();
        } finally {
          approvedAdd = false;
        }
      },
      claim: (el) => {
        mapClaimed.add(el);
        sectionClaimed.add(el);
      },
      previewAdd: (item) =>
        previewItems.push({
          key: item.key,
          label: item.label,
          role: item.type === 'work' ? 'workHistory' : 'education',
          strategy: 'add-section',
          via: 'section',
          required: false,
          currentValue: '',
          nextValue: item.nextValue,
        }),
      noteAdd: (type, clicks) => {
        if (!clicks) return;
        const role = type === 'work' ? 'workHistory' : 'education';
        note({ role, selector: null, strategy: 'add-section', required: false, via: 'section', clicks }, 'added');
      },
      text: (el, value, meta) =>
        sectionValue(el, meta, async () => (fillable(el) || dateInput(el)) && isEmpty(el) && setValue(el, value)),
      select: (el, text, meta) =>
        sectionValue(el, meta, async () => selectEmpty(el) && setSelect(el, text)),
      listbox: (el, value, meta) => sectionValue(el, meta, () => runListbox(el, value, meta)),
      check: (el, meta) => sectionValue(el, meta, async () => setCheckbox(el)),
    });
    await sections.run();
  }

  // Pass 2 — generic signature match over whatever is still empty.
  for (const el of scopedQuery('input, textarea')) {
    const combo = el.tagName === 'INPUT' && fe.kindOf(el) === 'listbox';
    if (combo) {
      if (!visible(el) || el.disabled || el.readOnly || offscreenTrap(el)) continue;
      if (previewedElements.has(el) || !fe.listboxEmpty(el) || mapClaimed.has(el)) continue;
    } else if (!fillable(el) || !isEmpty(el) || mapClaimed.has(el)) continue;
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
      if (rule.exactLabel && !coreGenericField(el, rule.key)) continue;
      if (aiApplyCoreOnly && EXTENDED_KEYS.has(rule.key)) continue;
      if (rule.inputOnly && el.tagName !== 'INPUT') continue;
      if (aiApplyCoreOnly && !coreGenericField(el, rule.key)) continue;
      const value = values[rule.key];
      if (!value || !rule.re.test(sig)) continue;
      if (rule.unless && rule.unless.test(sig)) continue;
      if (rule.skip?.(el)) continue;
      currentMeta = { role: rule.key, via: 'generic', required: Boolean(el.required) };
      if (combo ? await runListbox(el, value, currentMeta) : setValue(el, value)) {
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
    if (done || combo || !(el.tagName === 'TEXTAREA' || (el.type || 'text').toLowerCase() === 'text'))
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
    if (customFilled.has(el) || sectionClaimed.has(el)) continue;
    if (el.disabled || !visible(el) || !selectEmpty(el)) continue;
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

  // Pass 3b — custom dropdowns (a button or div standing in for a select), with
  // the same vault yes/no answers and saved answers as native selects.
  for (const el of scopedQuery('[role="combobox"], button[aria-haspopup="listbox"]')) {
    if (el.tagName === 'INPUT' || sectionClaimed.has(el) || mapClaimed.has(el)) continue;
    if (!visible(el) || !fe.enabled(el) || previewedElements.has(el) || !fe.listboxEmpty(el)) continue;
    const sig = signature(el);
    if (consentRe.test(sig)) {
      coverage.consent += 1;
      note({ role: 'consent', selector: null, strategy: 'listbox', required: false, via: 'generic' }, 'consent');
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
    if (!target) continue;
    const via = key === 'answer' ? 'answer' : 'generic';
    if (await runListbox(el, target, { role: key, via, required: el.getAttribute('aria-required') === 'true' })) {
      filled += 1;
      coverage.generic += 1;
      note({ role: key, selector: null, strategy: 'listbox', required: false, via }, 'filled');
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
      const ownLabelledBy = String(group[0].getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => fe.ownText(fe.byId(group[0], id)))
        .join(' ');
      const question = [
        group[0].getAttribute('aria-label') || '',
        ownLabelledBy,
        fe.groupQuestion(group),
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
  const remaining = assist.remaining();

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
    report.remaining = remaining;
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
      providerId: ats ? ats.id : null,
      support: ats ? ats.support : knownAts ? 'core' : null,
      coverage: { ...coverage },
      fields: outcomes,
      dryRun,
      preview: previewItems,
      undoAvailable: !dryRun && undoEntries.length > 0,
      remaining,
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
      } else if (entry.kind === 'files' && entry.el?.isConnected !== false) {
        entry.el.files = new DataTransfer().files;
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
