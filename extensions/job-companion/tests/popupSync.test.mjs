import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { popupRuntime, popupScriptUrl } from './popupHarness.mjs';

const JOB_URL = 'https://jobs.test/a';
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
};

async function startPopup(handler) {
  const runtime = popupRuntime(await readFile(popupScriptUrl, 'utf8'));
  await settle();
  const sent = [];
  const original = runtime.chrome.runtime.sendMessage;
  runtime.chrome.runtime.sendMessage = async (message) => {
    sent.push(message);
    const answer = await handler(message);
    return answer === undefined ? original(message) : answer;
  };
  runtime.context.setTimeout = () => 0;
  runtime.context.clearTimeout = () => {};
  return { ...runtime, sent };
}

test('the notes indicator says when an edit is only saved locally', async () => {
  let reply = { ok: true, queued: true };
  const { context, nodes, sent } = await startPopup((message) =>
    message.action === 'saveNotesTags' ? reply : undefined,
  );
  vm.runInContext(`state.job = { url: '${JOB_URL}' }`, context);
  const indicator = nodes.get('notesSavedIndicator');

  nodes.get('candidateNotes').value = 'Offline draft';
  vm.runInContext('queueSaveNotesTags()', context);
  await vm.runInContext('flushPendingNotesSaves()', context);
  await settle();
  assert.equal(sent.find((m) => m.action === 'saveNotesTags').notes, 'Offline draft');
  assert.equal(indicator.textContent, 'Saved locally · will sync');

  reply = { ok: true, synced: true };
  vm.runInContext('queueSaveNotesTags()', context);
  await vm.runInContext('flushPendingNotesSaves()', context);
  await settle();
  assert.equal(indicator.textContent, 'Saved');

  reply = { ok: true, rejected: true, queued: false };
  vm.runInContext('queueSaveNotesTags()', context);
  await vm.runInContext('flushPendingNotesSaves()', context);
  await settle();
  assert.equal(indicator.textContent, 'Saved locally · not synced');
});

test('an edit sends only the field that changed, plus one an earlier save could not deliver', async () => {
  let reply = { ok: true, synced: true };
  const { context, nodes, sent } = await startPopup((message) =>
    message.action === 'saveNotesTags' ? reply : undefined,
  );
  vm.runInContext(`state.job = { url: '${JOB_URL}' }`, context);
  const save = async (field) => {
    vm.runInContext(`queueSaveNotesTags('${field}')`, context);
    await vm.runInContext('flushPendingNotesSaves()', context);
    await settle();
    const { notes, tags } = sent.filter((m) => m.action === 'saveNotesTags').at(-1);
    return { notes: notes !== undefined, tags: tags !== undefined };
  };
  nodes.get('candidateNotes').value = 'Called the recruiter';
  assert.deepEqual(await save('tags'), { notes: false, tags: true });
  reply = { ok: false };
  assert.deepEqual(await save('notes'), { notes: true, tags: false });
  reply = { ok: true, synced: true };
  assert.deepEqual(await save('tags'), { notes: true, tags: true });
  assert.deepEqual(await save('tags'), { notes: false, tags: true });
});

test('a conflict shows both versions and settles only on the user’s choice', async () => {
  const conflict = {
    id: 'conflict-1',
    fields: ['notes', 'tags'],
    mine: { notes: 'Mine' },
    theirs: { notes: 'Recruiter called', tags: ['remote', 'onsite'] },
  };
  const { context, nodes, sent } = await startPopup((message) => {
    if (message.action === 'getNotesTags') return { ok: true, notes: 'Mine', tags: ['remote'], conflict };
    if (message.action === 'resolveConflict') {
      return { ok: true, notes: 'Recruiter called\n\nMine', tags: ['remote', 'onsite'], synced: true };
    }
    return undefined;
  });
  vm.runInContext(`state.job = { url: '${JOB_URL}' }`, context);
  await vm.runInContext('loadJobNotesTags(state.job)', context);

  assert.equal(nodes.get('notesConflict').hidden, false);
  assert.match(nodes.get('notesConflictText').textContent, /newer notes, tags/);
  assert.match(nodes.get('notesConflictTheirs').textContent, /Recruiter called/);
  assert.match(nodes.get('notesConflictTheirs').textContent, /#onsite/);
  assert.equal(nodes.get('candidateNotes').value, 'Mine', 'the local text stays until a choice');
  assert.equal(sent.some((m) => m.action === 'resolveConflict'), false);

  nodes.get('conflictCombine').click();
  await settle();
  assert.deepEqual(
    sent.filter((m) => m.action === 'resolveConflict').map(({ id, choice }) => ({ id, choice })),
    [{ id: 'conflict-1', choice: 'merge' }],
  );
  assert.equal(nodes.get('notesConflict').hidden, true);
  assert.equal(nodes.get('candidateNotes').value, 'Recruiter called\n\nMine');
  assert.equal(nodes.get('notesSavedIndicator').textContent, 'Saved');
});

test('failed updates list with delete, export, and a two-click clear', async () => {
  let items = [
    { id: 'one', title: 'Platform Engineer', status: 'saved', reason: 'permanent-response', lastError: 'Request rejected; review required.' },
    { id: 'two', title: 'Data Engineer', fields: ['notes'], reason: 'retry-exhausted' },
  ];
  const { context, nodes, sent } = await startPopup((message) => {
    if (message.action === 'getDeadLetters') return { ok: true, items };
    if (message.action === 'deleteDeadLetter') {
      items = items.filter((item) => item.id !== message.id);
      return { ok: true, remaining: items.length };
    }
    if (message.action === 'exportDeadLetters') return { ok: true, count: items.length, json: JSON.stringify(items) };
    if (message.action === 'clearDeadLetters') {
      const removed = items.length;
      items = [];
      return { ok: true, removed };
    }
    return undefined;
  });
  const downloads = [];
  context.downloadFile = (name, content, type) => downloads.push({ name, content, type });

  await vm.runInContext('loadOutboxDetails()', context);
  const list = nodes.get('deadLettersList');
  assert.equal(nodes.get('deadLettersSummary').textContent, '(2)');
  assert.match(list.children[0].children[0].textContent, /Platform Engineer · Saved · Rejected by Linear Jobs/);
  assert.match(list.children[1].children[0].textContent, /Data Engineer · notes · Gave up after a week offline/);

  list.children[0].children[1].click();
  await settle();
  assert.equal(list.children[0].children[1].textContent, 'Confirm?');
  assert.equal(sent.some((m) => m.action === 'deleteDeadLetter'), false);
  list.children[0].children[1].click();
  await settle();
  assert.deepEqual(sent.filter((m) => m.action === 'deleteDeadLetter').map((m) => m.id), ['one']);
  assert.equal(list.children.length, 1);

  nodes.get('exportDeadLetters').click();
  await settle();
  assert.match(downloads[0].name, /^linear-job-failed-updates-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(JSON.parse(downloads[0].content)[0].id, 'two');

  nodes.get('clearDeadLetters').click();
  await settle();
  assert.equal(sent.some((m) => m.action === 'clearDeadLetters'), false);
  assert.equal(nodes.get('clearDeadLetters').textContent, 'Click again to clear');
  nodes.get('clearDeadLetters').click();
  await settle();
  assert.equal(sent.filter((m) => m.action === 'clearDeadLetters').length, 1);
  assert.equal(list.children[0].textContent, 'No failed updates.');
});

test('reminders set only in this browser join the synced follow-up list', async () => {
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const { context, nodes, storageValues } = await startPopup((message) =>
    message.action === 'getFollowUpQueue'
      ? {
          ok: true,
          items: [
            { targetType: 'application', applicationId: 'app-a', jobTitle: 'Server A', applyUrl: `${JOB_URL}/#apply`, dueAt: past },
            { targetType: 'local_reminder', jobTitle: 'Echoed local', dueAt: past },
          ],
        }
      : undefined,
  );
  storageValues.linearJobReminders = {
    a: { fingerprint: 'a', canonicalUrl: JOB_URL, title: 'Local A', company: 'Acme', targetDate: past },
    b: { fingerprint: 'b', canonicalUrl: 'https://jobs.test/b', title: 'Local B', company: 'Beta', targetDate: past },
  };
  vm.runInContext('state.settings.connected = true', context);
  await vm.runInContext('renderToday()', context);
  const openButton = (node) =>
    node.className === 'recent-open' ? node : node.children?.map(openButton).find(Boolean);
  const titles = nodes.get('dueFollowUpsList').children.map((li) => openButton(li).children[0].textContent);
  assert.deepEqual(titles, ['Server A', 'Local B']);
});

test('a tracked application shows once: its own date wins over the reminder kept in this browser', async () => {
  const past = new Date(Date.now() - 86_400_000).toISOString();
  let items = [];
  let offline = false;
  const { context, nodes, storageValues } = await startPopup((message) =>
    message.action === 'getFollowUpQueue' ? { ok: true, offline, items } : undefined,
  );
  storageValues.linearJobReminders = {
    a: { fingerprint: 'a', applicationId: 'app-a', canonicalUrl: 'https://board.test/a', title: 'Local A', company: 'Acme', targetDate: past },
  };
  vm.runInContext('state.settings.connected = true', context);
  const openButton = (node) =>
    node.className === 'recent-open' ? node : node.children?.map(openButton).find(Boolean);
  const titles = async () => {
    await vm.runInContext('renderToday()', context);
    return nodes
      .get('dueFollowUpsList')
      .children.map((li) => openButton(li)?.children[0].textContent)
      .filter(Boolean);
  };
  items = [{ targetType: 'application', applicationId: 'app-a', jobTitle: 'Server A', applyUrl: JOB_URL, dueAt: past }];
  assert.deepEqual(await titles(), ['Server A']);
  items = [];
  assert.deepEqual(await titles(), []);
  items = [{ targetType: 'local_reminder', applicationId: 'app-a', jobTitle: 'Local A', dueAt: past }];
  assert.deepEqual(await titles(), ['Local A']);
  offline = true;
  items = [];
  assert.deepEqual(await titles(), ['Local A']);
});

test('Save sends the notes with the capture, re-checks the tab, and says when it only queued', async () => {
  let reply = { ok: true, queued: true, status: { status: 'saved' } };
  const { context, nodes, sent } = await startPopup((message) => (message.action === 'save' ? reply : undefined));
  vm.runInContext(
    `state.settings = { ...state.settings, connected: true, apiBase: 'https://linearbits.com' };
     state.job = { url: '${JOB_URL}', canonicalUrl: '${JOB_URL}', title: 'Platform Engineer', company: 'Acme' };
     state.currentStatus = 'untracked';`,
    context,
  );
  nodes.get('candidateNotes').value = 'Referred by Sam';
  nodes.get('save').click();
  await settle();
  const save = sent.find((m) => m.action === 'save');
  assert.equal(save.verifyActiveTab, true);
  assert.equal(save.notes, 'Referred by Sam');
  assert.equal(sent.some((m) => m.action === 'saveNotesTags'), false, 'no second write that could race the capture');
  assert.match(nodes.get('status').textContent, /Saved locally · will sync\./);

  // The tab moved on: nothing is written, the panel re-scans, and says why.
  reply = { ok: false, code: 'stale_job', error: 'The active tab shows a different job now. Review it, then try again.' };
  vm.runInContext(`state.currentStatus = 'untracked'`, context);
  const inspectsBefore = sent.filter((m) => m.action === 'inspect').length;
  nodes.get('save').click();
  await settle();
  assert.equal(sent.filter((m) => m.action === 'inspect').length, inspectsBefore + 1);
  assert.match(nodes.get('status').textContent, /different job now/);
});
