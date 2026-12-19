import assert from 'node:assert/strict';
import test from 'node:test';
import '../companion-kit-match.js';
import '../companion-kit.js';
import { KNOWN_STATUSES, STATUS_RANK, validLifecycleStatus } from '../background-helpers.js';

const kit = globalThis.LinearJobKit;

test('KNOWN_STATUSES and STATUS_RANK place in_progress between saved and applied', () => {
  assert.ok(KNOWN_STATUSES.includes('in_progress'));
  assert.equal(validLifecycleStatus('in_progress'), 'in_progress');
  assert.ok(STATUS_RANK.saved < STATUS_RANK.in_progress);
  assert.ok(STATUS_RANK.in_progress < STATUS_RANK.applied);
});

test('matchJobToMainResume computes instant alias-aware match and gaps', () => {
  const mainResume = {
    id: 'res-1',
    title: 'Main Backend SWE',
    skills: ['golang', 'postgres', 'k8s', 'aws'],
    targetRoles: ['Senior Backend Engineer'],
    keywords: ['backend', 'distributed', 'microservices'],
  };
  const job = {
    title: 'Staff Backend Engineer',
    company: 'Northwind',
    description: 'Build distributed services in Go with PostgreSQL, Kubernetes, and Kafka.',
    insights: { skills: ['Go', 'PostgreSQL', 'Kubernetes', 'Kafka'] },
  };
  const res = kit.matchJobToMainResume(job, mainResume);
  assert.ok(res);
  assert.equal(res.matched, true);
  assert.equal(res.source, 'main-resume-local');
  assert.equal(res.resumeId, 'res-1');
  assert.equal(res.resumeTitle, 'Main Backend SWE');
  assert.equal(res.titleMatched, true);
  assert.ok(res.score >= 70);
  assert.deepEqual(res.matchedSkills, ['Go', 'PostgreSQL', 'Kubernetes']);
  assert.deepEqual(res.missingSkills, ['Kafka']);
});

test('matchJobToMainResume returns null when no resume or no overlap', () => {
  assert.equal(kit.matchJobToMainResume({ title: 'Designer' }, null), null);
  assert.equal(
    kit.matchJobToMainResume(
      { title: 'Pastry Chef', description: 'Bake croissants and sourdough.' },
      { id: 'r1', skills: ['go', 'kubernetes'], targetRoles: ['Backend Engineer'] },
    ),
    null,
  );
});
