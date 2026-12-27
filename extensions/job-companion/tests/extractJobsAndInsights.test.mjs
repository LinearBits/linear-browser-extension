import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeJobUrl,
  deriveAtsIdentity,
  detectAts,
  extractFeedJobCards,
  extractJobPage,
  fingerprintJob,
} from '../extract.js';

test('LinkedIn JSON-LD job view resolves to expected fields and identity', () => {
  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Backend Engineer',
    hiringOrganization: { name: 'Globex' },
    jobLocation: { address: { addressLocality: 'Berlin', addressCountry: 'DE' } },
    description: '<p>Own our distributed Go services and mentor the platform team as it scales.</p>',
    url: 'https://www.linkedin.com/jobs/view/3812345678/',
  };
  const documentStub = {
    title: 'Senior Backend Engineer | LinkedIn',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [];
    },
    querySelector() {
      return null;
    },
  };
  const job = extractJobPage('https://www.linkedin.com/jobs/view/3812345678/?refId=x&trackingId=y', documentStub);
  assert.equal(job.title, 'Senior Backend Engineer');
  assert.equal(job.company, 'Globex');
  assert.equal(job.location, 'Berlin, DE');
  assert.ok(job.description.includes('distributed Go services'));
  assert.equal(job.canonicalUrl, 'https://linkedin.com/jobs/view/3812345678');
  assert.equal(job.ats, 'linkedin');
  assert.equal(job.fingerprint, 'linkedin:3812345678');
  assert.equal(job.detection.method, 'json-ld');
  assert.ok(job.insights.completeness > 0);
});

test('LinkedIn semantic DOM job view falls back to top-card selectors', () => {
  const nodes = new Map([
    ['.top-card-layout__title', { textContent: 'Staff Frontend Engineer' }],
    ['.topcard__org-name-link', { textContent: 'Initech' }],
    ['.topcard__flavor--bullet', { textContent: 'Remote, United States' }],
    [
      '.description__text',
      { textContent: 'Build delightful product surfaces with React, TypeScript, and Node.js for a global user base.' },
    ],
  ]);
  const documentStub = {
    title: 'Staff Frontend Engineer',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };
  const job = extractJobPage('https://www.linkedin.com/jobs/view/9988776655?trk=public-jobs', documentStub);
  assert.equal(job.title, 'Staff Frontend Engineer');
  assert.equal(job.company, 'Initech');
  assert.equal(job.location, 'Remote, United States');
  assert.ok(job.description.includes('React'));
  assert.equal(job.ats, 'linkedin');
  assert.equal(job.fingerprint, 'linkedin:9988776655');
  assert.equal(job.canonicalUrl, 'https://linkedin.com/jobs/view/9988776655');
  assert.equal(job.detection.method, 'ats-linkedin');
  assert.equal(job.insights.workplaceType, 'Remote');
});

test('Indeed semantic DOM job view falls back to jobsearch selectors', () => {
  const nodes = new Map([
    ['.jobsearch-JobInfoHeader-title', { textContent: 'Data Engineer' }],
    ['[data-company-name]', { textContent: 'Umbrella Corp' }],
    ['[data-testid="inlineHeader-companyLocation"]', { textContent: 'Austin, TX' }],
    [
      '#jobDescriptionText',
      { textContent: 'Design and operate reliable batch and streaming data pipelines with Python and Apache Spark.' },
    ],
  ]);
  const documentStub = {
    title: 'Data Engineer - Umbrella Corp',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return nodes.get(selector) || null;
    },
  };
  const job = extractJobPage('https://www.indeed.com/viewjob?jk=abc123def456&from=serp&tk=trackingtoken', documentStub);
  assert.equal(job.title, 'Data Engineer');
  assert.equal(job.company, 'Umbrella Corp');
  assert.equal(job.location, 'Austin, TX');
  assert.ok(job.description.includes('Apache Spark'));
  assert.equal(job.ats, 'indeed');
  assert.equal(job.fingerprint, 'indeed:abc123def456');
  assert.equal(job.canonicalUrl, 'https://indeed.com/viewjob?jk=abc123def456');
  assert.equal(job.detection.method, 'ats-indeed');
});

test('plain career page yields semantic fields and gates generic landing insights', () => {
  const realNodes = new Map([
    ['h1', { textContent: 'Backend Platform Engineer' }],
    ['.company-name', { textContent: 'Contoso' }],
    ['.location', { textContent: 'Toronto, Canada' }],
    ['meta[property="og:description"]', { content: 'Own reliability for our Go and PostgreSQL services.' }],
  ]);
  const realJob = extractJobPage('https://careers.contoso.com/openings/backend-platform?utm_medium=social', {
    title: 'Backend Platform Engineer',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return realNodes.get(selector) || null;
    },
  });
  assert.equal(realJob.title, 'Backend Platform Engineer');
  assert.equal(realJob.company, 'Contoso');
  assert.equal(realJob.location, 'Toronto, Canada');
  assert.equal(realJob.canonicalUrl, 'https://careers.contoso.com/openings/backend-platform');
  assert.equal(realJob.detection.method, 'dom');
  assert.ok(realJob.insights.completeness > 0);

  const landingJob = extractJobPage('https://contoso.com/careers', {
    title: 'Careers at Contoso',
    querySelectorAll() {
      return [];
    },
    querySelector(selector) {
      return selector === 'h1' ? { textContent: 'Jobs at Contoso' } : null;
    },
  });
  assert.deepEqual(landingJob.insights.employmentTypes, []);
  assert.equal(landingJob.insights.workplaceType, '');
  assert.equal(landingJob.insights.seniority, '');
  assert.deepEqual(landingJob.insights.skills, []);
  assert.ok(landingJob.insights.signals.includes('Limited job-specific page data'));
});

test('aggregator page advertising an ATS apply link fingerprints to the ATS identity', () => {
  const posting = {
    '@type': 'JobPosting',
    title: 'Senior Go Engineer',
    hiringOrganization: { name: 'Globex' },
    description: 'Build reliable Go services for a global platform team.',
    url: 'https://www.linkedin.com/jobs/view/3812345678/',
  };
  const applyAnchor = {
    href: 'https://boards.greenhouse.io/globex/jobs/7654321?gh_src=linkedin',
    textContent: 'Apply on company website',
    closest() {
      return null;
    },
    getAttribute(name) {
      if (name === 'href') return this.href;
      return null;
    },
  };
  const documentStub = {
    title: 'Senior Go Engineer | LinkedIn',
    querySelectorAll(selector) {
      if (selector.includes('ld+json')) return [{ textContent: JSON.stringify(posting) }];
      if (selector === 'a[href]') return [applyAnchor];
      return [];
    },
    querySelector() {
      return null;
    },
  };
  const job = extractJobPage('https://www.linkedin.com/jobs/view/3812345678/?refId=x', documentStub);
  assert.equal(job.ats, 'greenhouse');
  assert.equal(job.fingerprint, 'greenhouse:boards.greenhouse.io/globex:7654321');
  assert.equal(job.fingerprint, fingerprintJob({ url: 'https://boards.greenhouse.io/globex/jobs/7654321' }));
  assert.equal(job.applyUrl, 'https://boards.greenhouse.io/globex/jobs/7654321');
  assert.ok(job.insights.signals.includes('Employer greenhouse apply link detected'));
});

test('aggregator canonicalization ignores an ambiguous set of apply links', () => {
  const posting = {
    '@type': 'JobPosting',
    title: 'Product Engineer',
    hiringOrganization: { name: 'Globex' },
    description: 'Ship product features end to end.',
    url: 'https://www.linkedin.com/jobs/view/5555555555/',
  };
  const anchors = [
    { href: 'https://boards.greenhouse.io/globex/jobs/111', textContent: 'Apply here', closest: () => null, getAttribute() { return null; } },
    { href: 'https://jobs.lever.co/globex/222', textContent: 'Apply now', closest: () => null, getAttribute() { return null; } },
  ];
  const documentStub = {
    title: 'Product Engineer | LinkedIn',
    querySelectorAll(selector) {
      if (selector.includes('ld+json')) return [{ textContent: JSON.stringify(posting) }];
      if (selector === 'a[href]') return anchors;
      return [];
    },
    querySelector() {
      return null;
    },
  };
  const job = extractJobPage('https://www.linkedin.com/jobs/view/5555555555/', documentStub);
  assert.equal(job.ats, 'linkedin');
  assert.equal(job.fingerprint, 'linkedin:5555555555');
});

test('insight extraction stays self-contained for scripting injection', () => {
  const injectedExtract = Function(`"use strict"; return (${extractJobPage.toString()});`)();
  const posting = {
    '@type': 'JobPosting',
    title: 'Remote Engineer',
    hiringOrganization: { name: 'Acme' },
    jobLocationType: 'TELECOMMUTE',
  };
  const documentStub = {
    title: 'Remote Engineer',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{ textContent: JSON.stringify(posting) }] : [];
    },
    querySelector() {
      return null;
    },
  };

  const job = injectedExtract('https://jobs.example.com/remote-engineer', documentStub);

  assert.equal(job.insights.workplaceType, 'Remote');
  assert.ok(job.insights.signals.includes('Structured JobPosting data found'));
});

test('extended job boards (Glassdoor, ZipRecruiter, Dice, Wellfound, Handshake) resolve ATS and identity', () => {
  const gdUrl = canonicalizeJobUrl('https://www.glassdoor.com/job-listing/senior-engineer-acme-JV_IC1147401_KO0,15_KE16,20.htm?jl=1008899776&vt=test');
  assert.equal(detectAts(gdUrl), 'glassdoor');
  assert.equal(deriveAtsIdentity(gdUrl).externalId, '1008899776');

  const zrUrl = canonicalizeJobUrl('https://www.ziprecruiter.com/jobs/lead-architect-d83f2a1b?job_id=d83f2a1b&lvk=123');
  assert.equal(detectAts(zrUrl), 'ziprecruiter');
  assert.equal(deriveAtsIdentity(zrUrl).externalId, 'd83f2a1b');

  const diceUrl = canonicalizeJobUrl('https://www.dice.com/job-detail/fe8b9c0d-1234-5678-90ab-cdef12345678?utm_source=test');
  assert.equal(detectAts(diceUrl), 'dice');
  assert.equal(deriveAtsIdentity(diceUrl).externalId, 'fe8b9c0d-1234-5678-90ab-cdef12345678');

  const wfUrl = canonicalizeJobUrl('https://wellfound.com/jobs/1234567-frontend-developer?utm_campaign=share');
  assert.equal(detectAts(wfUrl), 'wellfound');
  assert.equal(deriveAtsIdentity(wfUrl).externalId, '1234567');

  const hsUrl = canonicalizeJobUrl('https://joinhandshake.com/stu/jobs/987654?ref=search');
  assert.equal(detectAts(hsUrl), 'handshake');
  assert.equal(deriveAtsIdentity(hsUrl).externalId, '987654');
});

test('reading time and requirement complexity are computed on extracted jobs', () => {
  const documentStub = {
    title: 'Staff Platform Engineer',
    querySelectorAll(selector) {
      return selector.includes('ld+json') ? [{
        textContent: JSON.stringify({
          '@type': 'JobPosting',
          title: 'Staff Platform Engineer',
          description: 'We are seeking an engineer. '.repeat(100) + '\n- Experience with Kubernetes\n- Experience with Go\n- Experience with Terraform\n- 5+ years experience\n',
          skills: ['Kubernetes', 'Go', 'Terraform', 'PostgreSQL', 'Docker'],
        }),
      }] : [];
    },
    querySelector() {
      return null;
    },
  };

  const job = extractJobPage('https://jobs.example.com/staff-platform', documentStub);
  assert.ok(job.insights.readingTime);
  assert.equal(job.insights.readingTime.minutes >= 1, true);
  assert.match(job.insights.readingTime.display, /\d+\s+min\s+read/);
  assert.ok(job.insights.complexity);
  assert.ok(['Standard', 'Moderate', 'High'].includes(job.insights.complexity.level));
});

test('26-platform enterprise ATS hosts detect and fingerprint deterministically (F20)', () => {
  const cases = [
    ['https://ats.rippling.com/acme-careers/jobs/88442211-abcd', 'rippling', '88442211-abcd'],
    ['https://jobs.gem.com/linearbits/am9iLXBvc3Rpbmc6MTIzNA', 'gem', 'am9iLXBvc3Rpbmc6MTIzNA'],
    ['https://jobs.jobvite.com/acme/job/oX99fw1', 'jobvite', 'oX99fw1'],
    ['https://acme.applytojob.com/apply/AbCdEf123/Senior-Engineer', 'jazzhr', 'AbCdEf123'],
    ['https://acme.recruitee.com/o/staff-distributed-systems-engineer', 'recruitee', 'staff-distributed-systems-engineer'],
    ['https://acme.jobs.personio.de/job/1492831', 'personio', '1492831'],
    ['https://acme.pinpointhq.com/postings/9f8e7d6c-1234', 'pinpoint', '9f8e7d6c-1234'],
    ['https://app.dover.com/apply/acme/7a6b5c4d-9999', 'dover', '7a6b5c4d-9999'],
    ['https://acme.breezy.hr/p/44556677-backend-lead', 'breezy', '44556677-backend-lead'],
    ['https://career4.successfactors.com/career?jobId=54321&company=acme', 'successfactors', '54321'],
    ['https://acme.eightfold.ai/careers/job/89101112', 'eightfold', '89101112'],
    ['https://fa-abcd-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/2048', 'oraclecloud', '2048'],
  ];
  for (const [rawUrl, expectedAts, expectedId] of cases) {
    assert.equal(detectAts(rawUrl), expectedAts, `detectAts for ${rawUrl}`);
    const identity = deriveAtsIdentity(canonicalizeJobUrl(rawUrl));
    assert.equal(identity.ats, expectedAts, `identity.ats for ${rawUrl}`);
    assert.equal(identity.externalId, expectedId, `identity.externalId for ${rawUrl}`);
  }
});

test('a word in the address is never a job id, so two jobs stay two jobs', () => {
  const identity = (rawUrl) => deriveAtsIdentity(canonicalizeJobUrl(rawUrl)).externalId;
  const successFactors = 'https://career4.successfactors.com/career?career_ns=job_listing';
  assert.equal(identity(`${successFactors}&company=acme&career_job_req_id=111`), 'acme:111');
  assert.equal(identity(`${successFactors}&company=beta&career_job_req_id=111`), 'beta:111');
  assert.equal(identity(`${successFactors}&company=acme`), '');

  const zipRecruiter = 'https://www.ziprecruiter.com';
  assert.equal(identity(`${zipRecruiter}/jobs-search?search=nurse&location=Austin`), '');
  const posting = canonicalizeJobUrl(`${zipRecruiter}/c/Acme/Job/Nurse/-in-Austin,TX?jid=7d1f0a2b&lvk=1`);
  assert.equal(new URL(posting).search, '?jid=7d1f0a2b');
  assert.equal(identity(posting), '7d1f0a2b');
  assert.equal(identity(`${zipRecruiter}/c/Acme/Job/Nurse/-in-Austin,TX`), '');

  assert.equal(identity('https://acme.recruitee.com/o/staff-engineer/c/new'), 'staff-engineer');
  assert.equal(identity('https://acme.eightfold.ai/careers?pid=89101112&domain=acme.com'), '89101112');
  assert.equal(identity('https://acme.eightfold.ai/careers'), '');
});

test('posting health (F6), policy radar (F10), contacts (F9), and Markdown snapshot (F16) extract cleanly', () => {
  const staleDate = new Date(Date.now() - 95 * 86_400_000).toISOString().slice(0, 10);
  const posting = {
    '@type': 'JobPosting',
    title: 'Principal Distributed Systems Engineer',
    datePosted: staleDate,
    hiringOrganization: { name: 'Apex Staffing Partners' },
    description: [
      'We are building a talent pool for future openings on behalf of our Fortune 500 client.',
      'Candidates must be a U.S. Citizen with an active Top Secret / SCI clearance.',
      'We are unable to sponsor H-1B or OPT visas at this time. Relocation assistance provided.',
      'Reach out to Hiring Manager: Jordan Rivera or email talent@apexstaffing.example.com.',
      'Experience with Go, Kubernetes, and PostgreSQL required.',
    ].join('\n\n'),
  };
  const linkedinRecruiterLink = {
    href: 'https://www.linkedin.com/in/jordan-rivera-recruiting/',
    textContent: 'Jordan Rivera — Technical Recruiter',
    closest: () => null,
    getAttribute(name) {
      return name === 'href' ? this.href : null;
    },
  };
  const docStub = {
    title: 'Principal Distributed Systems Engineer',
    querySelectorAll(selector) {
      if (selector.includes('ld+json')) return [{ textContent: JSON.stringify(posting) }];
      if (selector === 'a[href]') return [linkedinRecruiterLink];
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const job = extractJobPage('https://ats.rippling.com/apex/jobs/998877', docStub);
  assert.equal(job.ats, 'rippling');
  const health = job.insights.postingHealth;
  assert.ok(health, 'postingHealth present');
  assert.ok(health.score < 70, `expected penalized score, got ${health.score}`);
  assert.ok(health.ageDays >= 90);
  const flagCodes = health.flags.map((flag) => flag.code);
  assert.ok(flagCodes.includes('stale_posting'), `flags: ${JSON.stringify(flagCodes)}`);
  assert.ok(flagCodes.includes('evergreen_pool'), `flags: ${JSON.stringify(flagCodes)}`);
  assert.ok(flagCodes.includes('third_party_recruiter'), `flags: ${JSON.stringify(flagCodes)}`);

  const policies = job.insights.policySignals;
  assert.ok(policies, 'policySignals present');
  assert.equal(policies.sponsorship, 'no');
  assert.equal(policies.visaSponsorship, 'none');
  assert.equal(policies.citizenshipRequired, true);
  assert.ok(policies.clearance && /TS\/SCI|Top Secret|Clearance/i.test(policies.clearance));
  assert.equal(policies.relocation, 'offered');

  assert.ok(Array.isArray(job.contacts) && job.contacts.length >= 1);
  assert.ok(
    job.contacts.some(
      (c) =>
        c.email === 'talent@apexstaffing.example.com' ||
        String(c.linkedinUrl || '').includes('linkedin.com/in/jordan-rivera-recruiting'),
    ),
  );

  assert.match(job.snapshotMarkdown, /# Principal Distributed Systems Engineer/);
  assert.match(job.snapshotMarkdown, /Apex Staffing Partners/);
  assert.match(job.snapshotMarkdown, /Top Secret/);
});

test('extractFeedJobCards discovers multi-card job board listings and stays self-contained (F12)', () => {
  const injectedFeed = Function(`"use strict"; return (${extractFeedJobCards.toString()});`)();
  const makeCard = (href, title, company, location) => {
    const attrs = {};
    const container = {
      setAttribute(k, v) {
        attrs[k] = v;
      },
      querySelector(sel) {
        if (sel.includes('h2')) return { textContent: title };
        if (sel.includes('company')) return { textContent: company };
        if (sel.includes('location')) return { textContent: location };
        return null;
      },
    };
    return {
      href,
      textContent: title,
      getAttribute(name) {
        return name === 'href' ? href : null;
      },
      closest() {
        return container;
      },
      parentElement: container,
      attrs,
    };
  };
  const cardsDom = [
    makeCard('https://boards.greenhouse.io/stripe/jobs/6100100?utm_source=feed', 'Staff Payments Engineer', 'Stripe', 'Remote'),
    makeCard('https://ats.rippling.com/linear/jobs/abc-999', 'Senior Frontend Engineer', 'Linear', 'San Francisco, CA'),
    makeCard('https://boards.greenhouse.io/stripe/jobs/6100100?gh_src=dup', 'Apply', 'Stripe', 'Remote'),
  ];
  const cards = injectedFeed('https://www.linkedin.com/jobs/search/', {
    querySelectorAll(selector) {
      return selector === 'a[href]' ? cardsDom : [];
    },
  });
  assert.equal(cards.length, 2, 'deduplicates canonical job URLs and ignores generic Apply anchors');
  assert.equal(cards[0].ats, 'greenhouse');
  assert.equal(cards[0].externalId, '6100100');
  assert.equal(cards[0].title, 'Staff Payments Engineer');
  assert.equal(cards[0].company, 'Stripe');
  assert.equal(cards[1].ats, 'rippling');
  assert.equal(cards[1].title, 'Senior Frontend Engineer');
});

test('extractJobPage unwraps object posting.identifier and anchors atsFromUrl to hostnames', () => {
  const doc = {
    location: { href: 'https://evil.example/proxy/boards.greenhouse.io/acme/jobs/999' },
    querySelector() {
      return null;
    },
    querySelectorAll(selector) {
      if (selector === 'script[type="application/ld+json"]') {
        return [
          {
            textContent: JSON.stringify({
              '@type': 'JobPosting',
              title: 'Staff Systems Engineer',
              hiringOrganization: { name: 'Example Co' },
              identifier: { '@type': 'PropertyValue', value: 'REQ-4242' },
              description: 'Build distributed systems.',
            }),
          },
        ];
      }
      return [];
    },
  };
  const injectedExtract = Function(`"use strict"; return (${extractJobPage.toString()});`)();
  const job = injectedExtract(doc.location.href, doc);
  assert.equal(job.externalId, 'REQ-4242');
  assert.notEqual(job.externalId, '[object Object]');
  assert.equal(job.ats, 'generic', 'path containing boards.greenhouse.io must not misclassify host');
});
