import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackgroundResumeFeatures } from '../background-features-resume.js';

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

test('a résumé download identifies the build and reports a revoked token', async (t) => {
  const settings = { apiBase: 'https://api.example.com', connectionToken: 'token' };
  const failures = [];
  let request;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    request = init;
    return Response.json({ code: 'token_revoked' }, { status: 401 });
  });
  const { downloadResumeFile } = createBackgroundResumeFeatures({
    ApiError,
    API_PREFIX: '/api/extension/v1',
    API_FETCH_TIMEOUT_MS: 1000,
    getSettings: async () => settings,
    clientHeaders: { 'X-Companion-Version': '1.2.3' },
    onAuthFailure: async (...args) => failures.push(args),
  });
  await assert.rejects(downloadResumeFile('res-1'), (error) => error.status === 401);
  assert.deepEqual(request.headers, { 'X-Companion-Version': '1.2.3', Authorization: 'Bearer token' });
  assert.deepEqual(failures, [[settings, 'token_revoked']]);
});
