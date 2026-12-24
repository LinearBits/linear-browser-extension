import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeJobUrl,
  deriveAtsIdentity,
  detectAts,
  extractJobPage,
  extractPersonLead,
  fingerprintJob,
} from '../extract.js';

test('canonical URL removes fragments and tracking without dropping job identity', () => {
  assert.equal(
    canonicalizeJobUrl('https://www.boards.greenhouse.io/acme/jobs/123/?utm_source=email&foo=1#apply'),
    'https://boards.greenhouse.io/acme/jobs/123?foo=1',
  );
});

test('canonical URL removes secrets but preserves ambiguous job identity parameters', () => {
  assert.equal(
    canonicalizeJobUrl('https://user:password@jobs.example.com/opening?ref=role-42&invite_token=secret&email=person%40example.com'),
    'https://jobs.example.com/opening?ref=role-42',
  );
});

test('canonical URL strips candidate/cv/resume query params (aligned with popup sanitizer)', () => {
  assert.equal(
    canonicalizeJobUrl(
      'https://jobs.example.com/opening?candidate=42&cv=https%3A%2F%2Fcdn.example%2Fcv.pdf&resume=abc&ref=role-42',
    ),
    'https://jobs.example.com/opening?ref=role-42',
  );
});

test('canonical URL preserves Greenhouse public job tokens', () => {
  const url = 'https://boards.greenhouse.io/embed/job_app?for=acme&token=12345&utm_source=mail';
  assert.equal(canonicalizeJobUrl(url), 'https://boards.greenhouse.io/embed/job_app?for=acme&token=12345');
  assert.deepEqual(deriveAtsIdentity(url), { ats: 'greenhouse', externalId: '12345' });
  assert.equal(fingerprintJob({ url }), 'greenhouse:boards.greenhouse.io/acme:12345');
});

test('unsupported URL schemes never become job identities', () => {
  assert.equal(canonicalizeJobUrl('javascript:alert(1)'), '');
});

test('invalid JSON-LD job URLs fall back to the active HTTP page', () => {
  const documentStub = {
    title: 'Safe job page',
    querySelectorAll(selector) {
      return selector.includes('ld+json')
        ? [{ textContent: JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', url: 'javascript:alert(1)' }) }]
        : [];
    },
    querySelector() {
      return null;
    },
  };
  const job = extractJobPage('https://jobs.example.com/engineer', documentStub);
  assert.equal(job.canonicalUrl, 'https://jobs.example.com/engineer');
});

test('ATS identities produce stable fingerprints', () => {
  assert.deepEqual(deriveAtsIdentity('https://jobs.lever.co/acme/ABC-123?lever-source=feed'), {
    ats: 'lever',
    externalId: 'ABC-123',
  });
  assert.equal(
    fingerprintJob({ url: 'https://jobs.lever.co/acme/ABC-123?utm_campaign=x' }),
    'lever:jobs.lever.co/acme:abc-123',
  );
});

test('ATS detection is host-bound and ignores vendor words in job paths', () => {
  assert.equal(detectAts('https://careers.example.com/jobs/workday-platform-engineer'), 'generic');
  assert.equal(detectAts('https://acme.wd5.myworkdaysite.com/job/R-101'), 'workday');
});

test('Workday identity stays stable across localized title slugs', () => {
  const first = 'https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Chicago/Platform-Engineer_R-10421';
  const second = 'https://acme.wd5.myworkdayjobs.com/fr-FR/Careers/job/Chicago/Ingenieur-Plateforme?jobId=R-10421';
  assert.deepEqual(deriveAtsIdentity(first), { ats: 'workday', externalId: 'R-10421' });
  assert.deepEqual(deriveAtsIdentity(second), { ats: 'workday', externalId: 'R-10421' });
  assert.equal(fingerprintJob({ url: first }), fingerprintJob({ url: second }));
});

test('JSON-LD JobPosting wins over generic DOM fallbacks', () => {
  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Platform Engineer',
    hiringOrganization: { name: 'Acme Labs' },
    jobLocation: { address: { addressLocality: 'Chicago', addressRegion: 'IL', addressCountry: 'US' } },
    description: '<p>Build reliable systems.</p>',
    identifier: { value: 'job-42' },
    url: 'https://boards.greenhouse.io/acme/jobs/42?gh_src=feed',
  };
  const documentStub = {
    title: 'Fallback title',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [];
    },
    querySelector() {
      return null;
    },
  };
  const job = extractJobPage('https://example.com/careers/42', documentStub);
  assert.equal(job.title, 'Senior Platform Engineer');
  assert.equal(job.company, 'Acme Labs');
  assert.equal(job.location, 'Chicago, IL, US');
  assert.equal(job.canonicalUrl, 'https://boards.greenhouse.io/acme/jobs/42');
  assert.equal(job.fingerprint, 'greenhouse:boards.greenhouse.io/acme:job-42');
  assert.equal(job.detection.method, 'json-ld');
});

test('semantic DOM fallback extracts a usable generic job card', () => {
  const nodes = new Map([
    ['h1', { textContent: 'Frontend Engineer' }],
    ['.company-name', { textContent: 'Northstar' }],
    ['.location', { textContent: 'Remote — US' }],
    ['meta[property="og:description"]', { content: 'Build thoughtful product interfaces.' }],
  ]);
  const documentStub = {
    title: 'Fallback',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };
  const job = extractJobPage('https://careers.example.com/openings/frontend?utm_medium=social', documentStub);
  assert.equal(job.title, 'Frontend Engineer');
  assert.equal(job.company, 'Northstar');
  assert.equal(job.location, 'Remote — US');
  assert.equal(job.canonicalUrl, 'https://careers.example.com/openings/frontend');
  assert.equal(job.detection.method, 'dom');
  assert.equal(job.detection.confidence, 0.86);
});

test('rich JSON-LD produces deterministic structured job insights', () => {
  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Platform Engineer',
    hiringOrganization: { name: 'Acme Labs' },
    jobLocationType: 'TELECOMMUTE',
    jobLocation: { address: { addressCountry: 'US' } },
    employmentType: ['FULL_TIME', 'CONTRACTOR'],
    baseSalary: {
      currency: 'USD',
      value: { minValue: 120000, maxValue: 160000, unitText: 'YEAR' },
    },
    validThrough: '2026-12-31',
    skills: ['TypeScript', 'React', 'PostgreSQL', 'AWS', 'Kubernetes', 'Docker'],
    description:
      'Build and operate a reliable platform using TypeScript, JavaScript, React, Node.js, PostgreSQL, AWS, Kubernetes, and Docker for teams around the world.',
    url: 'https://jobs.lever.co/acme/platform-123',
  };
  const documentStub = {
    title: 'Fallback',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [];
    },
    querySelector() {
      return null;
    },
  };

  const job = extractJobPage('https://careers.example.com/platform', documentStub);

  for (const field of ['url', 'canonicalUrl', 'fingerprint', 'ats', 'externalId', 'title', 'company', 'location', 'description', 'employmentType', 'salary', 'datePosted', 'validThrough', 'source', 'embeddedAtsOrigins', 'detectedAt', 'detection']) {
    assert.ok(Object.hasOwn(job, field), `legacy field ${field} remains present`);
  }
  assert.equal(job.employmentType, 'FULL_TIME,CONTRACTOR');
  assert.equal(job.salary, 'USD 120000–160000 per year');
  assert.deepEqual(job.insights.employmentTypes, ['Full-time', 'Contract']);
  assert.equal(job.insights.workplaceType, 'Remote');
  assert.deepEqual(job.insights.salary, {
    display: 'USD 120000–160000 per year',
    value: null,
    min: 120000,
    max: 160000,
    currency: 'USD',
    unit: 'year',
  });
  assert.equal(job.insights.validThrough, '2026-12-31');
  assert.equal(job.insights.seniority, 'Senior');
  assert.equal(job.insights.skills.length, 8);
  assert.deepEqual(job.insights.skills.slice(0, 6), posting.skills);
  assert.equal(job.insights.completeness, 100);
  assert.ok(job.insights.signals.includes('Structured JobPosting data found'));
  assert.ok(job.insights.signals.includes('Compensation from structured'));
});

test('labeled DOM fields infer conservative employment, workplace, salary, and skills', () => {
  const nodes = new Map([
    ['h1', { textContent: 'Staff Software Engineer' }],
    ['.company-name', { textContent: 'Northstar Systems' }],
    ['.location', { textContent: 'Hybrid in Austin, TX' }],
    ['.employment-type', { textContent: 'Full-time' }],
    ['.salary-range', { textContent: 'USD 150,000 - 190,000 per year' }],
    [
      '[data-testid="job-description"]',
      {
        textContent:
          'Build reliable services with TypeScript, React, Node.js, PostgreSQL, AWS, Docker, and Terraform. Partner closely with product and design teams.',
      },
    ],
    [
      '[itemprop="validThrough"]',
      {
        textContent: 'Apply by November 30',
        getAttribute(name) {
          return name === 'datetime' ? '2026-11-30' : null;
        },
      },
    ],
  ]);
  const documentStub = {
    title: 'Fallback',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };

  const job = extractJobPage('https://careers.example.com/staff-engineer', documentStub);

  assert.deepEqual(job.insights.employmentTypes, ['Full-time']);
  assert.equal(job.insights.workplaceType, 'Hybrid');
  assert.equal(job.insights.salary.display, 'USD 150,000 - 190,000 per year');
  assert.equal(job.insights.salary.min, 150000);
  assert.equal(job.insights.salary.max, 190000);
  assert.equal(job.insights.salary.currency, 'USD');
  assert.equal(job.insights.salary.unit, 'year');
  assert.equal(job.insights.validThrough, '2026-11-30');
  assert.equal(job.insights.seniority, 'Staff');
  assert.deepEqual(job.insights.skills.slice(0, 4), ['TypeScript', 'React', 'Node.js', 'PostgreSQL']);
  assert.equal(job.insights.completeness, 100);
  assert.ok(job.insights.signals.includes('Compensation from labeled page text'));
});

test('structured pay keeps a currency that is not a common one', () => {
  const posting = {
    '@type': 'JobPosting',
    title: 'Engineer',
    hiringOrganization: { name: 'Acme' },
    description: 'Build useful things.',
    baseSalary: { currency: 'pln', value: { minValue: 18000, maxValue: 25000, unitText: 'MONTH' } },
  };
  const job = extractJobPage('https://jobs.example.com/engineer', {
    title: 'Fallback',
    querySelectorAll: (selector) =>
      selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [],
    querySelector: () => null,
  });
  assert.equal(job.insights.salary.currency, 'PLN');
  assert.equal(job.insights.salary.display, 'PLN 18000–25000 per month');
});

test('malformed optional JSON-LD never invents insight values', () => {
  const posting = {
    '@type': 'JobPosting',
    title: 'Engineer',
    hiringOrganization: { name: 'Acme' },
    description: 'Build useful things.',
    employmentType: { value: 'FULL_TIME' },
    jobLocationType: { value: 'TELECOMMUTE' },
    baseSalary: { currency: 'USD', value: { minValue: 'many', maxValue: {} } },
    validThrough: '2026-02-30',
    skills: [{ name: 'JavaScript' }, 'x', 'this candidate is much too long to be a reliable individual skill value'],
  };
  const documentStub = {
    title: 'Fallback',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [];
    },
    querySelector() {
      return null;
    },
  };

  const job = extractJobPage('https://jobs.example.com/engineer', documentStub);

  assert.deepEqual(job.insights.employmentTypes, []);
  assert.equal(job.insights.workplaceType, '');
  assert.deepEqual(job.insights.salary, {
    display: '',
    value: null,
    min: null,
    max: null,
    currency: '',
    unit: '',
  });
  assert.equal(job.insights.validThrough, '');
  assert.equal(job.insights.seniority, '');
  assert.deepEqual(job.insights.skills, []);
  assert.ok(Number.isInteger(job.insights.completeness));
});

test('generic career copy and negated phrases resist job-insight false positives', () => {
  const nodes = new Map([
    ['h1', { textContent: 'Careers at Acme | Acme' }],
    ['.company-name', { textContent: 'Acme' }],
    ['.location', { textContent: 'Remote employee resources' }],
    [
      'meta[property="og:description"]',
      {
        content:
          'Our senior leaders support full-time employees. This is not a contract role listing. The Go team publishes salary transparency guides.',
      },
    ],
  ]);
  const documentStub = {
    title: 'Careers at Acme | Acme',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };

  const job = extractJobPage('https://example.com/careers', documentStub);

  assert.deepEqual(job.insights.employmentTypes, []);
  assert.equal(job.insights.workplaceType, '');
  assert.equal(job.insights.seniority, '');
  assert.deepEqual(job.insights.skills, []);
  assert.equal(job.insights.salary.display, '');
  assert.ok(job.insights.signals.includes('Limited job-specific page data'));
  assert.ok(job.insights.signals.includes('Missing specific title'));
});

test('job insight selectors ignore content inside application forms', () => {
  const formNode = {
    textContent: 'PRIVATE CANDIDATE VALUE USD 999,999 per year SecretSkill',
    closest(selector) {
      return selector === 'form' ? {} : null;
    },
  };
  const nodes = new Map([
    ['h1', { textContent: 'Software Engineer' }],
    ['.company-name', { textContent: 'Acme' }],
    ['meta[property="og:description"]', { content: 'Build reliable customer-facing software.' }],
    ['.salary', formNode],
    ['.skills', formNode],
  ]);
  const documentStub = {
    title: 'Software Engineer',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };

  const job = extractJobPage('https://jobs.example.com/software-engineer', documentStub);

  assert.equal(job.insights.salary.display, '');
  assert.deepEqual(job.insights.skills, []);
  assert.equal(JSON.stringify(job.insights).includes('PRIVATE CANDIDATE VALUE'), false);
  assert.equal(JSON.stringify(job.insights).includes('SecretSkill'), false);
});

test('salary inference does not mistake bonus percentages for a pay range', () => {
  const nodes = new Map([
    ['h1', { textContent: 'Backend Engineer' }],
    ['.company-name', { textContent: 'Acme' }],
    ['.salary', { textContent: 'USD 120,000 plus a 10% annual bonus' }],
    [
      'meta[property="og:description"]',
      { content: 'Candidates react quickly and excel in ambiguous backend service environments.' },
    ],
  ]);
  const documentStub = {
    title: 'Backend Engineer',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };

  const job = extractJobPage('https://jobs.example.com/backend-engineer', documentStub);

  assert.equal(job.insights.salary.value, 120000);
  assert.equal(job.insights.salary.min, null);
  assert.equal(job.insights.salary.max, null);
  assert.equal(job.insights.salary.currency, 'USD');
  assert.equal(job.insights.salary.unit, '');
  assert.deepEqual(job.insights.skills, []);
});

test('LinkedIn detection is host-bound and never matches vendor words in a path', () => {
  assert.equal(detectAts('https://careers.example.com/jobs/linkedin-integration-specialist'), 'generic');
  assert.equal(detectAts('https://jobs.example.com/indeed-partnerships-role'), 'generic');
  assert.equal(detectAts('https://www.linkedin.com/jobs/view/3812345678'), 'linkedin');
  assert.equal(detectAts('https://www.indeed.com/viewjob?jk=abc123def456'), 'indeed');
  assert.equal(detectAts('https://de.indeed.com/viewjob?jk=abc123def456'), 'indeed');
});

test('LinkedIn and Indeed canonical URLs keep the public job id and drop tracking', () => {
  assert.equal(
    canonicalizeJobUrl('https://www.linkedin.com/jobs/view/3812345678/?refId=abc&trackingId=xyz&trk=public&utm_source=share'),
    'https://linkedin.com/jobs/view/3812345678',
  );
  assert.equal(
    canonicalizeJobUrl('https://www.linkedin.com/jobs/search/?currentJobId=3812345678&refId=abc&position=4&pageNum=0'),
    'https://linkedin.com/jobs/search?currentJobId=3812345678',
  );
  assert.equal(
    canonicalizeJobUrl('https://www.indeed.com/viewjob?jk=abc123def456&from=serp&tk=trackingtoken&vjs=3'),
    'https://indeed.com/viewjob?jk=abc123def456',
  );
  assert.deepEqual(deriveAtsIdentity('https://www.linkedin.com/jobs/view/senior-go-engineer-at-globex-3812345678?trk=public'), {
    ats: 'linkedin',
    externalId: '3812345678',
  });
  assert.deepEqual(deriveAtsIdentity('https://www.indeed.com/viewjob?jk=abc123def456&from=serp'), {
    ats: 'indeed',
    externalId: 'abc123def456',
  });
  assert.equal(fingerprintJob({ url: 'https://www.linkedin.com/jobs/view/3812345678?refId=x' }), 'linkedin:3812345678');
  assert.equal(fingerprintJob({ url: 'https://www.indeed.com/viewjob?jk=ABC123&from=serp' }), 'indeed:abc123');
});

test('extractJobPage detects contract subtypes and normalized employment types', () => {
  const nodes = new Map([
    ['h1', { textContent: 'Senior Go Backend Engineer (W2 Contract)' }],
    ['.company-name', { textContent: 'Orbit Tech' }],
    ['meta[property="og:description"]', { content: '6-month W2 contract-to-hire role paying $95-$110/hr remote.' }],
  ]);
  const documentStub = {
    title: 'Senior Go Backend Engineer',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };
  const job = extractJobPage('https://jobs.example.com/go-contract-99', documentStub);
  assert.equal(job.contractType, 'contract_to_hire');
  assert.equal(job.insights.contractType, 'contract_to_hire');
  assert.equal(job.insights.normalizedEmploymentType, 'contract');
});

test('extractPersonLead captures LinkedIn profile recruiters and staffing agencies without scraping', () => {
  const nodes = new Map([
    ['main h1', { textContent: 'Jordan Rivera' }],
    ['main .text-body-medium.break-words', { textContent: 'Senior Technical Recruiter at TEKsystems' }],
    ['a[href^="mailto:"]', { href: 'mailto:jordan@teksystems.example', getAttribute: () => 'mailto:jordan@teksystems.example' }],
  ]);
  const doc = {
    title: 'Jordan Rivera - Senior Technical Recruiter | LinkedIn',
    querySelector(sel) {
      return nodes.get(sel) || null;
    },
  };
  const lead = extractPersonLead('https://www.linkedin.com/in/jordan-rivera-tech/?trk=public_profile', doc);
  assert.ok(lead);
  assert.equal(lead.isProfilePage, true);
  assert.equal(lead.fullName, 'Jordan Rivera');
  assert.equal(lead.companyName, 'TEKsystems');
  assert.equal(lead.relationship, 'staffing_agency');
  assert.equal(lead.email, 'jordan@teksystems.example');
  assert.equal(lead.linkedinUrl, 'https://www.linkedin.com/in/jordan-rivera-tech');
  assert.equal(lead.source, 'linkedin');

  assert.equal(extractPersonLead('https://example.com/about', doc), null);
});
