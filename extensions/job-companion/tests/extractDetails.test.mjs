import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJobPage } from '../extract.js';

const details = globalThis.__ljExtract.details;

function page({ title = 'Job page', ld = null, nodes = {}, links = [] }) {
  return {
    title,
    querySelector: (selector) => nodes[selector] || null,
    querySelectorAll(selector) {
      if (selector.includes('ld+json')) return ld ? [{ textContent: JSON.stringify(ld) }] : [];
      return selector === 'a[href]' ? links : [];
    },
  };
}
const element = (textContent) => ({ textContent, getAttribute: () => null, closest: () => null });

test('reads pay from a plain description and ignores other money', () => {
  const pay = (text, place) => {
    const found = details.payFromDescription(text, place);
    return found && [found.min ?? found.value, found.max ?? found.value, found.currency, found.unit];
  };
  assert.deepEqual(pay('Pay: $165,000 - $195,000 a year. Hybrid.'), [165000, 195000, 'USD', 'year']);
  assert.deepEqual(pay('The base salary range is $140k to $180k'), [140000, 180000, 'USD', 'year']);
  assert.deepEqual(pay('Compensation: $45 - $60 per hour'), [45, 60, 'USD', 'hour']);
  assert.deepEqual(pay('Salary: £70,000 per annum'), [70000, 70000, 'GBP', 'year']);
  assert.deepEqual(pay('Salary $110,000 - $130,000 a year', 'Toronto, Canada'), [110000, 130000, 'CAD', 'year']);
  assert.equal(pay('We raised $50M from investors and serve 300 teams.'), null);
  assert.equal(pay('We process $2,000,000 in payments each day and offer a 401k.'), null);
  assert.equal(pay('Compensation includes a sign-on bonus of $10,000.'), null);
});

test('only an employer’s own site is reported as the company website', () => {
  const at = (pageUrl, hiringOrganization, company, links = []) =>
    details.companyWebsite({ doc: page({ links }), pageUrl, posting: { hiringOrganization }, company });
  const board = 'https://www.indeed.com/viewjob?jk=1';
  assert.equal(at(board, { sameAs: 'https://www.acme.com/about' }, 'Acme'), 'https://www.acme.com/');
  assert.equal(at(board, { sameAs: 'https://www.linkedin.com/company/acme' }, 'Acme'), '');
  assert.equal(at(board, { sameAs: 'Acme' }, 'Acme'), '');
  assert.equal(at('https://careers.acme.com/jobs/1', null, 'Acme Robotics'), 'https://careers.acme.com/');
  assert.equal(at('https://unknown-jobs.com/acme', null, 'Globex'), '');
  const link = { href: 'https://globex.com/home', textContent: 'Website', getAttribute: () => null };
  assert.equal(at(board, null, 'Globex', [link]), 'https://globex.com/');
});

test('descriptions keep line breaks and decode escaped markup', () => {
  const job = extractJobPage(
    'https://boards.greenhouse.io/acme/jobs/123',
    page({
      ld: {
        '@type': 'JobPosting',
        title: 'Engineer',
        datePosted: '2026-12-12T10:00:00Z',
        hiringOrganization: { name: 'Acme', sameAs: 'https://acme.com' },
        description: '&lt;ul&gt;&lt;li&gt;Build React apps&lt;/li&gt;&lt;li&gt;Run Kubernetes &amp;amp; Terraform&lt;/li&gt;&lt;/ul&gt;',
      },
    }),
  );
  assert.equal(job.description, 'Build React apps\nRun Kubernetes & Terraform');
  assert.deepEqual(job.insights.skills, ['React', 'Kubernetes', 'Terraform']);
  assert.equal(job.companyUrl, 'https://acme.com/');
  assert.equal(job.datePosted.slice(0, 10), '2026-12-12');
});

test('Indeed pages give the employer and never the board name', () => {
  const nodes = {
    '[data-testid="jobsearch-JobInfoHeader-title"]': element('Engineer'),
    '#jobDescriptionText': element('Build Go services for our customers.'),
    'meta[property="og:site_name"]': { content: 'Indeed.com' },
  };
  const url = 'https://www.indeed.com/viewjob?jk=abc123def456abcd';
  assert.equal(extractJobPage(url, page({ nodes })).company, '');
  nodes['[data-testid="inlineHeader-companyName"]'] = element('Acme Robotics');
  assert.equal(extractJobPage(url, page({ nodes })).company, 'Acme Robotics');
});
