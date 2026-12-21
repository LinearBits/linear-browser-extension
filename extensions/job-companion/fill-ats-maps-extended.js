// Extended ATS selector field maps for fill.js (pageDep registrar).
export function registerFillAtsMapsExtended() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.fillAtsMapsExtended) return ns;
  ns.fillAtsMapsExtended = [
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
  return ns;
}
registerFillAtsMapsExtended.isPageDep = true;
registerFillAtsMapsExtended.provides = '__ljPage.fillAtsMapsExtended';
