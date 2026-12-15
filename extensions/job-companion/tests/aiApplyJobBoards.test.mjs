import assert from 'node:assert/strict';
import test from 'node:test';
import { aiApplyIsJobBoardHost } from '../ai-apply-helpers.js';
import { PRODUCTION_BRIDGE_MATCHES } from '../workspace-origins.js';

test('job boards match on any country domain, never a lookalike', () => {
  for (const host of ['www.ziprecruiter.com', 'www.ziprecruiter.co.uk', 'ziprecruiter.ca', 'ziprecruiter.ie', 'uk.indeed.com', 'www.linkedin.com']) {
    assert.equal(aiApplyIsJobBoardHost(host), true, host);
  }
  for (const host of ['ziprecruiter.acme.test', 'careers.acme.com', 'linkedin.example.com']) {
    assert.equal(aiApplyIsJobBoardHost(host), false, host);
  }
});

test('the store build and the marketplace package agree on the bridge matches', () => {
  assert.deepEqual(PRODUCTION_BRIDGE_MATCHES, ['https://linearbits.com/jobs*', 'https://www.linearbits.com/jobs*']);
});
