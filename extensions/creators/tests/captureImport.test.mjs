import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureSourceKey,
  mergeCaptureImport,
  normalizeCaptureTransfer,
} from '../public/captureImport.js';

const transfer = {
  schema: 1,
  title: '  My script  ',
  transcript: 'Chapter 1: Start\nHello.',
  metadata: {
    categoryId: 'patterns', series: 'Algorithms', pattern: 'Two Sum',
    productionStatus: 'review', keyConcept: 'Find the complement.',
    thumbnailIdea: 'Two cards', youtubeDesc: 'An interview walkthrough.',
    tags: ['hash map'], visualCues: ['Show the map'],
  },
  source: {
    origin: 'https://linearbits.com',
    accountId: 'account-1',
    scriptId: 'script-1',
    versionId: 'script-1:v2',
    versionLabel: 'Version 2',
    updatedAt: '2026-11-01T12:00:00.000Z',
  },
};

test('accepts a selected Studio version only from its own origin', () => {
  const normalized = normalizeCaptureTransfer(transfer, 'https://linearbits.com');
  assert.equal(normalized.title, 'My script');
  assert.equal(normalized.transcript, transfer.transcript);
  assert.deepEqual(normalized.metadata.tags, ['hash map']);
  assert.equal(normalizeCaptureTransfer(transfer, 'https://example.com'), null);
  assert.equal(
    normalizeCaptureTransfer({ ...transfer, transcript: '' }, transfer.source.origin),
    null,
  );
  assert.equal(
    normalizeCaptureTransfer(
      { ...transfer, transcript: 'x'.repeat(2_000_001) },
      transfer.source.origin,
    ),
    null,
  );
  assert.equal(normalizeCaptureTransfer({ ...transfer, metadata: { ...transfer.metadata, tags: ['x'.repeat(65)] } }, transfer.source.origin), null);
});

test('reimport refreshes the source while keeping local recording notes', () => {
  const normalized = normalizeCaptureTransfer(transfer, transfer.source.origin);
  const initial = mergeCaptureImport(null, normalized, 'local-1', '2026-11-01T12:01:00.000Z');
  const edited = {
    ...initial,
    bookmarks: [{ id: 'bookmark-1' }],
    retakes: [{ time: '00:12', text: 'Try again' }],
    points: '# My order\n- Start with the map',
  };
  const refreshed = mergeCaptureImport(
    edited,
    { ...normalized, transcript: 'New Studio version text' },
    initial.id,
    '2026-11-01T12:02:00.000Z',
  );
  assert.equal(refreshed.id, initial.id);
  assert.equal(refreshed.transcript, 'New Studio version text');
  assert.deepEqual(refreshed.metadata, normalized.metadata);
  assert.deepEqual(refreshed.bookmarks, edited.bookmarks);
  assert.deepEqual(refreshed.retakes, edited.retakes);
  assert.equal(refreshed.points, edited.points);
  assert.equal('points' in initial, false);
  assert.equal(refreshed.createdAt, initial.createdAt);
  assert.notEqual(
    captureSourceKey({ ...normalized.source, accountId: 'another-account' }),
    initial.source.key,
  );
});
