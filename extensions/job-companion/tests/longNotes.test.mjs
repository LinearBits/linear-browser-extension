import test from 'node:test';
import assert from 'node:assert/strict';
import { shortHash } from '../background-helpers.js';
import {
  JOB_URL,
  application,
  server,
  settings,
  startBackground,
} from './backgroundExtensionHarness.mjs';

const LONG = `${'Recruiter call. '.repeat(700)}Offer deadline is Friday.`;
const CUT = Array.from(LONG).slice(0, 5000).join('').trim().padEnd(5000, '.');
const VERSION = '2026-12-15T00:00:00.000Z';
const JOB = {
  url: JOB_URL,
  canonicalUrl: JOB_URL,
  title: 'Engineer',
  company: 'Acme',
  ats: 'greenhouse',
  externalId: '1',
  detection: { method: 'json-ld', confidence: 1 },
};

// What an earlier version left behind: the first 5,000 characters of the server's notes.
function withCutCopy(notes = CUT) {
  return {
    linearJobSettings: settings(),
    linearJobNotesTags: { [JOB_URL]: { notes, tags: ['remote'] } },
    linearJobStatusCache: {
      [JOB_URL]: {
        status: 'saved',
        canonicalUrl: JOB_URL,
        applicationId: 'app-1',
        server: { id: 'app-1', updatedAt: VERSION, notesHash: shortHash(LONG), tags: ['remote'] },
        updatedAt: new Date().toISOString(),
      },
    },
  };
}

// Answers a PATCH the way Linear Jobs does: an edit of another version gets its own copy back.
function linearJobs() {
  let row = application('app-1', { notes: LONG, tags: ['remote'] });
  const routes = {
    'POST /applications/status': () => [200, { status: 'saved', application: row }],
    'PATCH /applications/app-1': (body) => {
      const { expectedUpdatedAt, ...changes } = body;
      if (expectedUpdatedAt && expectedUpdatedAt !== row.updatedAt) {
        return [409, { error: 'Changed elsewhere.', code: 'conflict', application: row }];
      }
      row = { ...row, ...changes, updatedAt: '2026-12-16T00:00:00.000Z' };
      return [200, { application: row }];
    },
    'PUT /applications/by-url': (body) => {
      row = { ...row, ...(body.notes ? { notes: body.notes } : {}) };
      return [200, { status: 'saved', application: row }];
    },
    'POST /ai-apply/import-and-queue': (body) => {
      row = { ...row, ...(body.notes ? { notes: body.notes } : {}) };
      return [200, { status: 'saved', application: row }];
    },
  };
  return { ...server(routes), row: () => row };
}

test('notes longer than 5,000 characters load, save and reach the server whole', async (t) => {
  const jobs = linearJobs();
  const storage = { linearJobSettings: settings() };
  const { send } = await startBackground(t, {
    storage,
    fetch: jobs.fetch,
    tabs: [{ id: 9, url: JOB_URL, active: true }],
    executeScript: async () => [{ result: JOB }],
  });
  await send({ action: 'inspect' });
  assert.equal((await send({ action: 'getNotesTags', key: JOB_URL })).notes, LONG);
  const edited = `${LONG}\nAccepted.`;
  assert.equal((await send({ action: 'saveNotesTags', key: JOB_URL, notes: edited })).synced, true);
  assert.equal(jobs.row().notes, edited);
});

test('changing tags sends the tags alone and keeps the stored notes', async (t) => {
  const jobs = linearJobs();
  const storage = withCutCopy('Short note');
  const { send } = await startBackground(t, { storage, fetch: jobs.fetch });
  const saved = await send({ action: 'saveNotesTags', key: JOB_URL, tags: ['remote', 'urgent'] });
  assert.equal(saved.notes, 'Short note');
  assert.deepEqual(jobs.calls.find((call) => call.method === 'PATCH').body, {
    tags: ['remote', 'urgent'],
    expectedUpdatedAt: VERSION,
  });
});

test('a copy cut by an earlier version never replaces the full notes', async (t) => {
  const jobs = linearJobs();
  const storage = withCutCopy();
  const { send } = await startBackground(t, { storage, fetch: jobs.fetch });

  // The popup of an earlier version sends both fields for a tag.
  await send({ action: 'saveNotesTags', key: JOB_URL, notes: CUT, tags: ['remote', 'urgent'] });
  await send({ action: 'markApplied', job: JOB, notes: CUT });
  assert.equal(jobs.row().notes, LONG);
  assert.deepEqual(jobs.row().tags, ['remote', 'urgent']);
});

test('AI Apply sends the version it builds on and never a cut copy', async (t) => {
  const jobs = linearJobs();
  const { send } = await startBackground(t, { storage: withCutCopy(), fetch: jobs.fetch });
  const result = await send({ action: 'importAndAiApply', job: JOB, notes: CUT });
  assert.equal(result.ok, true, result.error);
  assert.equal(jobs.row().notes, LONG);
  const { body } = jobs.calls.find((call) => call.path === '/ai-apply/import-and-queue');
  assert.equal(body.observedUpdatedAt, VERSION);
});

test('an edit made on a cut copy asks which text to keep', async (t) => {
  const jobs = linearJobs();
  const storage = withCutCopy();
  const { send } = await startBackground(t, { storage, fetch: jobs.fetch });
  const edited = `${CUT}\nCall back Monday`;
  const saved = await send({
    action: 'saveNotesTags',
    key: JOB_URL,
    notes: edited,
    tags: ['remote'],
  });
  assert.equal(saved.conflict, true);
  assert.equal(jobs.row().notes, LONG);
  const { conflict } = await send({ action: 'getNotesTags', key: JOB_URL });
  assert.deepEqual(conflict.fields, ['notes']);
  assert.equal(conflict.theirs.notes, LONG);
  const settled = await send({ action: 'resolveConflict', id: conflict.id, choice: 'theirs' });
  assert.equal(settled.notes, LONG);
});
