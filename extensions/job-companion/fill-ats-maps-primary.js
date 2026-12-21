// Primary ATS selector field maps for fill.js (pageDep registrar).
// Consent-bearing roles (gender/veteran/disability) are mapped for honest
// coverage reporting but are never written — see CONSENT_ROLES in fill-matching.js.
export function registerFillAtsMapsPrimary() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.fillAtsMapsPrimary) return ns;
  ns.fillAtsMapsPrimary = [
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
  ];
  return ns;
}
registerFillAtsMapsPrimary.isPageDep = true;
registerFillAtsMapsPrimary.provides = '__ljPage.fillAtsMapsPrimary';
