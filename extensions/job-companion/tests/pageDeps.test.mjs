import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFeedJobCards, extractJobPage, extractPersonLead } from '../extract.js';
import { fillFormFromVault } from '../fill.js';
import { aiApplyPageAction } from '../ai-apply-page.js';
import { executeScriptWithDeps } from '../page-deps.js';

/** Chrome's side of executeScript: functions arrive as source text, once per frame. */
function browserTab(frameIds, { answer } = {}) {
  const frames = new Map(frameIds.map((id) => [id, vm.createContext({ URL, console })]));
  const calls = [];
  const scripting = {
    async executeScript({ target, func, args = [] }) {
      const source = func.toString();
      const ids = target.frameIds || (target.allFrames ? [...frames.keys()] : [0]);
      calls.push({ name: func.name, frameIds: ids, bytes: source.length + JSON.stringify(args).length });
      const gone = ids.find((id) => !frames.has(id));
      if (gone !== undefined) throw new Error(`No frame with id ${gone} in tab.`);
      const probe = func.name === 'listMissingPageDeps';
      return ids
        .map((frameId) => ({
          frameId,
          result: JSON.parse(
            JSON.stringify(
              vm.runInContext(`(${source})(...${JSON.stringify(args)})`, frames.get(frameId)) ?? null,
            ),
          ),
        }))
        .map((entry) => (probe && answer ? answer(entry) : entry));
    },
  };
  return { scripting, frames, calls, take: () => calls.splice(0) };
}

function pageFunction() {
  return typeof globalThis.__ljPage?.createFillMatcher;
}
pageFunction.pageDeps = fillFormFromVault.pageDeps;
const HELPERS = fillFormFromVault.pageDeps.length;

test('every injected helper registers under the name it gives', () => {
  for (const main of [
    extractJobPage,
    extractFeedJobCards,
    extractPersonLead,
    fillFormFromVault,
    aiApplyPageAction,
  ]) {
    for (const dep of main.pageDeps) {
      const func = typeof dep === 'function' ? dep : dep.func;
      const [space, key] = String(func.provides).split('.');
      const frame = vm.createContext({ URL, console });
      const args = typeof dep === 'function' ? [] : dep.args;
      vm.runInContext(`(${func})(...${JSON.stringify(args)})`, frame);
      assert.ok(frame[space]?.[key], `${func.name} provides ${func.provides}`);
    }
  }
});

test('helpers are sent once per page, and again after it navigates', async () => {
  const tab = browserTab([0]);
  const details = { target: { tabId: 1 }, func: pageFunction };
  const [first] = await executeScriptWithDeps(tab.scripting, details);
  assert.equal(first.result, 'function');
  assert.equal(tab.take().length, HELPERS + 2);

  const [second] = await executeScriptWithDeps(tab.scripting, details);
  assert.equal(second.result, 'function');
  assert.deepEqual(tab.take().map((call) => call.name), ['listMissingPageDeps', 'pageFunction']);

  tab.frames.set(0, vm.createContext({ URL, console }));
  const [third] = await executeScriptWithDeps(tab.scripting, details);
  assert.equal(third.result, 'function');
  assert.equal(tab.take().length, HELPERS + 2);
});

test('only the frames without a helper get it, and every frame can run the function', async () => {
  const tab = browserTab([0, 4]);
  const details = { target: { tabId: 1, allFrames: true }, func: pageFunction };
  await executeScriptWithDeps(tab.scripting, details);
  tab.frames.set(7, vm.createContext({ URL, console }));
  tab.take();
  const results = await executeScriptWithDeps(tab.scripting, details);
  assert.deepEqual(results.map((entry) => entry.result), ['function', 'function', 'function']);
  const helpers = tab.take().slice(1, -1);
  assert.equal(helpers.length, HELPERS);
  assert.ok(helpers.every((call) => call.frameIds.length === 1 && call.frameIds[0] === 7));
});

test('a frame that closed after the question does not cost the others their helpers', async () => {
  const tab = browserTab([0, 4, 7], {
    answer: (entry) => {
      if (entry.frameId === 7) tab.frames.delete(7);
      return entry;
    },
  });
  await tab.scripting.executeScript({ target: { tabId: 1 }, func: fillFormFromVault.pageDeps[0] });
  tab.take();
  const results = await executeScriptWithDeps(tab.scripting, {
    target: { tabId: 1, allFrames: true },
    func: pageFunction,
  });
  assert.deepEqual(results.map((entry) => [entry.frameId, entry.result]), [
    [0, 'function'],
    [4, 'function'],
  ]);
  assert.ok(tab.frames.get(4).__ljPage.isKnownAtsHost);
});

test('without a clear answer every helper is sent', async () => {
  for (const answer of [() => ({ frameId: 0, result: null }), () => ({ result: [] }), () => null]) {
    const tab = browserTab([0], { answer });
    const [entry] = await executeScriptWithDeps(tab.scripting, {
      target: { tabId: 1 },
      func: pageFunction,
    });
    assert.equal(entry.result, 'function');
    assert.equal(tab.take().length, HELPERS + 2);
  }
});

test('a page read again sends a fraction of the first read', async (t) => {
  const tab = browserTab([0]);
  const read = async (main, args) => {
    const run = Object.assign(function readPage() {}, { pageDeps: main.pageDeps });
    await executeScriptWithDeps(tab.scripting, { target: { tabId: 1 }, func: run, args });
    const calls = tab.take();
    const bytes = calls.reduce((sum, call) => sum + call.bytes, 0);
    return { calls: calls.length, bytes: bytes - run.toString().length + main.toString().length };
  };
  for (const [name, main, args] of [
    ['extraction', extractJobPage, ['']],
    ['form probe', fillFormFromVault, [null]],
  ]) {
    const first = await read(main, args);
    const again = await read(main, args);
    t.diagnostic(`${name}: first ${first.calls} calls ${first.bytes} chars, again ${again.calls} calls ${again.bytes} chars`);
    assert.equal(again.calls, 2);
    assert.ok(again.bytes < first.bytes / 10);
  }
});
