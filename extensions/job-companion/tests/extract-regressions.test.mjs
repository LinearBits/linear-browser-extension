import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJobPage } from '../extract.js';

test('salary text reads a following word as a word, not a k/m multiplier, and dot thousands as thousands', () => {
  const salaryOf = (textContent) => {
    const nodes = new Map([
      ['h1', { textContent: 'Backend Engineer' }],
      ['.company-name', { textContent: 'Acme' }],
      ['.salary', { textContent }],
    ]);
    const documentStub = {
      title: 'Backend Engineer',
      querySelectorAll: () => [],
      querySelector: (selector) => nodes.get(selector) || null,
    };
    const { min, max, value } = extractJobPage('https://jobs.example.com/b', documentStub).insights.salary;
    return { min, max, value };
  };
  assert.deepEqual(salaryOf('$5,000 - $7,000 monthly'), { min: 5000, max: 7000, value: null });
  assert.deepEqual(salaryOf('$6,500 monthly'), { min: null, max: null, value: 6500 });
  assert.deepEqual(salaryOf('20,000 - 30,000 MXN per month'), { min: 20000, max: 30000, value: null });
  assert.deepEqual(salaryOf('€50.000 - €60.000 per year'), { min: 50000, max: 60000, value: null });
  assert.deepEqual(salaryOf('50.000 € – 65.000 € per year'), { min: 50000, max: 65000, value: null });
  assert.deepEqual(salaryOf('$180-220K'), { min: 180000, max: 220000, value: null });
  assert.deepEqual(salaryOf('$1.5M'), { min: null, max: null, value: 1500000 });
});

test('ATS hostnames and generic ATS labels in og:site_name fall back to the board tenant', () => {
  const docWith = (nodesMap) => ({
    title: 'Senior Fullstack Engineer',
    querySelectorAll: () => [],
    querySelector: (selector) => nodesMap.get(selector) || null,
  });

  const greenhouse = extractJobPage(
    'https://job-boards.greenhouse.io/northbeam/jobs/4012345',
    docWith(
      new Map([
        ['h1', { textContent: 'Senior Fullstack Engineer (Python + TypeScript)' }],
        ['meta[property="og:site_name"]', { content: 'job-boards.greenhouse.io' }],
      ]),
    ),
  );
  assert.equal(greenhouse.company, 'Northbeam');

  const greenhouseBrand = extractJobPage(
    'https://job-boards.greenhouse.io/northbeam/jobs/4012345',
    docWith(
      new Map([
        ['h1', { textContent: 'Senior Fullstack Engineer (Python + TypeScript)' }],
        ['meta[property="og:site_name"]', { content: 'Greenhouse' }],
      ]),
    ),
  );
  assert.equal(greenhouseBrand.company, 'Northbeam');

  const dottedCompany = extractJobPage(
    'https://apply.j-vers.com/jobs/42',
    docWith(
      new Map([
        ['h1', { textContent: 'Java Full Stack Developer' }],
        ['.company-name', { textContent: 'Programmers.io' }],
      ]),
    ),
  );
  assert.equal(dottedCompany.company, 'Programmers.io');
});
