import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrackingAndAutofill } from '../background-tracking.js';

test('preview is read-only and only a surviving selected document can be filled', async () => {
  const tab = { id: 2, url: 'https://example.org/apply' };
  const saved = [];
  const writes = [];
  const engine = createTrackingAndAutofill({
    getActiveTab: async () => tab,
    fetchBootstrap: async () => ({ profile: { firstName: 'Ada' } }),
    probeApplicationFrames: async () => [1, 2],
    onFilled: (filledTab, results) => { assert.equal(filledTab.id, 2); saved.push(results); },
    extensionApi: {
      storage: { local: { get: async () => ({}) } },
      scripting: { async executeScript({ target, args: [vault] }) {
        assert.equal(target.tabId, tab.id);
        if (vault.dryRun) {
          return ['a', 'b'].map(documentId => ({
            documentId, result: { pageUrl: tab.url + documentId, preview: [{ key: documentId }] },
          }));
        }
        if (target.documentIds[0] === 'b') throw new Error('frame navigated');
        writes.push([target.documentIds, vault.expectedPageUrl, vault.selectedFieldKeys]);
        return [{ documentId: 'a', result: { count: 1, pageUrl: tab.url + 'a' } }];
      } },
    },
  });
  const preview = await engine.previewAutofill();
  assert.deepEqual(saved, []);
  assert.deepEqual(writes, []);
  const result = await engine.runSelectedAutofill({ ...preview, fields: preview.preview });
  assert.equal(result.count, 1);
  assert.equal(result.skipped, true);
  assert.deepEqual(writes, [[['a'], tab.url + 'a', ['a']]]);
  assert.equal(saved[0].length, 1);
  tab.url += '/next';
  await assert.rejects(engine.runSelectedAutofill({ ...preview, fields: preview.preview }), /changed/);
  assert.equal(writes.length, 1);
});
