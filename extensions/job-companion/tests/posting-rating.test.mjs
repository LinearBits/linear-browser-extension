import test from 'node:test';
import assert from 'node:assert/strict';
import '../companion-kit-policy.js';
import '../companion-kit-rating.js';
import '../companion-kit-outreach.js';
import '../companion-kit.js';
import { extractJobPage } from '../extract.js';
const { ratePosting } = globalThis.LinearJobKit;
const now = Date.parse('2026-11-19T12:00:00Z');
const job = {
  title: 'Platform Engineer',
  company: 'Example',
  url: 'https://linkedin.com/jobs/view/42',
  applyUrl: 'https://boards.greenhouse.io/example/jobs/42',
  description: 'Build reliable systems. '.repeat(20),
};
const catalog = {
  matched: true,
  confidence: 'exact',
  matchedBy: 'applyUrl',
  job: {
    id: '42',
    company: 'Example',
    origin: 'public_catalog',
    source: 'greenhouse',
    status: 'active',
    lastSeenAt: '2026-11-18T12:00:00Z',
    applyUrl: job.applyUrl,
  },
  company: { name: 'Example', openRoles: 12 },
};
const rate = (j = job, c = catalog) => ratePosting(j, c, now);
const factor = (r, code) => r.factors.find((f) => f.code === code);

test('exact independent recent record supports a LinkedIn posting, never guarantees safety', () => {
  const r = rate();
  assert.equal(r.score, 90);
  assert.equal(r.level, 'supported');
  assert.equal(r.checked, 5);
  assert.match(r.summary, /verify.*independently/);
});

test('missing, offline, unpaired and similar records remain unverified, not fake', () => {
  for (const c of [
    null,
    { unavailable: true },
    { offline: true },
    { disconnected: true },
    { matched: false },
    { ...catalog, confidence: 'possible' },
  ]) {
    const r = rate(job, c);
    assert.equal(r.level, 'unverified');
    assert.equal(r.score, 50);
    assert.equal(r.factors.filter((f) => f.tone === 'warning').length, 0);
  }
  assert.equal(rate({ title: 'Engineer' }, null).score, null);
});

test('saving a posting is not independent verification and older APIs fail conservatively', () => {
  for (const origin of ['account_clip', undefined]) {
    const r = rate(job, { ...catalog, job: { ...catalog.job, origin } });
    assert.equal(r.level, 'unverified');
    assert.equal(r.score, 50);
  }
});

test('closed, stale, unknown or future catalog dates do not earn freshness credit', () => {
  assert.equal(
    factor(rate(job, { ...catalog, job: { ...catalog.job, status: 'gone' } }), 'freshness').points,
    -25,
  );
  for (const date of [null, '', 'bad', '2027-01-01']) {
    assert.equal(
      factor(rate(job, { ...catalog, job: { ...catalog.job, lastSeenAt: date } }), 'freshness')
        .tone,
      'unknown',
    );
  }
  assert.equal(
    factor(
      rate(job, { ...catalog, job: { ...catalog.job, lastSeenAt: '2026-08-01' } }),
      'freshness',
    ).points,
    -10,
  );
});

test('mismatching application domains are explained, board redirects are unknown', () => {
  const r = rate({ ...job, applyUrl: 'https://greenhouse.io.evil.example/job' });
  assert.equal(factor(r, 'route').tone, 'warning');
  assert.match(factor(r, 'route').detail, /greenhouse.io.evil.example/);
  for (const url of [
    'https://linkedin.com/jobs/view/42',
    'https://lnkd.in/abcdef',
    '',
    'javascript:alert(1)',
  ]) {
    assert.equal(factor(rate({ ...job, applyUrl: url }), 'route').tone, 'unknown');
  }
});

for (const [text, code] of [
  ['You must pay an upfront training fee before applying.', 'payment'],
  ['We will mail you a check for $2,500 to buy equipment from our vendor.', 'check'],
  ['Please submit your SSN before the interview.', 'identity'],
  ['We conduct the interview via Telegram.', 'chat'],
]) {
  test(`explicit ${code} signal includes evidence and survives a strong catalog match`, () => {
    const r = rate({ ...job, description: text });
    assert.equal(factor(r, code).tone, 'warning');
    assert.match(factor(r, code).detail, new RegExp(text.slice(0, 10)));
    if (code !== 'chat') {
      assert.ok(r.score <= 25);
      assert.equal(r.level, 'high');
    }
  });
}

test('fraud disclaimers, legitimate requirements and missing salary are not scam flags', () => {
  const description =
    'We pay for training and equipment. We provide bank account integration tools. We never ask you to pay an upfront equipment fee. Do not provide your SSN to recruiters. Beware of Telegram interview scams. You will build bank account verification services. Remote C2C contract via staffing agency, salary undisclosed. Reposted talent pool for future opportunities.';
  const r = rate({
    ...job,
    description,
    insights: {
      postingHealth: { ageDays: 88, reposted: true, flags: [{ code: 'third_party_recruiter' }] },
    },
  });
  assert.equal(r.factors.filter((f) => f.tone === 'warning').length, 0);
  assert.equal(r.score, 90);
  assert.ok(factor(r, 'pool'));
});

test('LinkedIn extraction feeds scam wording into the rating', () => {
  const data = {
    '@type': 'JobPosting',
    title: 'Engineer',
    hiringOrganization: { name: 'Example' },
    description: 'Please pay an upfront training fee to secure this job.',
  };
  const doc = {
    title: 'Engineer | Example | LinkedIn',
    querySelector: () => null,
    querySelectorAll: (selector) =>
      selector === 'script[type="application/ld+json"]'
        ? [{ textContent: JSON.stringify(data) }]
        : [],
    body: { innerText: '' },
  };
  const extracted = extractJobPage('https://www.linkedin.com/jobs/view/42', doc);
  assert.equal(extracted.ats, 'linkedin');
  assert.equal(rate(extracted, null).level, 'high');
});

test('company-name mismatch is surfaced while ordinary legal suffixes match', () => {
  const mismatch = rate({ ...job, company: 'Different business' });
  assert.equal(factor(mismatch, 'employer_mismatch').points, -15);
  assert.equal(mismatch.level, 'caution');
  assert.equal(factor(rate({ ...job, company: 'Example, Inc.' }), 'employer_mismatch'), undefined);
});

test('exact posting identity earns more corroboration than a details-only match', () => {
  assert.equal(factor(rate(), 'catalog').points, 25);
  const partial = rate(job, { ...catalog, confidence: 'strong', matchedBy: 'fingerprint' });
  assert.equal(factor(partial, 'catalog').points, 15);
  assert.match(factor(partial, 'catalog').detail, /identity is not exact/);
  const feedEmployer = rate(job, { ...catalog, job: { ...catalog.job, source: 'feed' } });
  assert.equal(factor(feedEmployer, 'catalog').points, 25);
});
