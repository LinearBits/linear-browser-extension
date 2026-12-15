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
