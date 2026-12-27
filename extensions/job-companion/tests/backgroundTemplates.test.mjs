import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { companionKit as kit } from '../background-kit.js';
import {
  SAVE_TEMPLATE_MENU,
  SNIPPETS_KEY,
  SNIPPET_MENU,
  TEMPLATES_KEY,
  createTemplates,
  insertTextAtCursor,
  readSelectedText,
  readTextField,
} from '../background-templates.js';

const TAB = { id: 5, url: 'https://acme.com/jobs/1' };
const flush = () => new Promise(setImmediate);
const job = (overrides = {}) => ({
  canonicalUrl: TAB.url,
  title: 'Staff Nurse',
  company: 'Acme Health',
  contacts: [{ name: 'Sam Smith' }],
  ...overrides,
});

function setup({
  storage = {},
  pageJob = null,
  profile = null,
  page = () => true,
  tab = TAB,
} = {}) {
  const menus = [];
  const scripts = [];
  const read = async (key) => structuredClone(storage[key]);
  const templates = createTemplates({
    companionKit: kit,
    read,
    change: async (key, task) => (storage[key] = structuredClone(await task(await read(key)))),
    readPageJob: async () => {
      if (!pageJob) throw new Error('Not a job page.');
      return pageJob;
    },
    readBootstrapCache: async () => (profile ? { profileSummary: profile } : null),
    getActiveTab: async () => tab,
    extensionApi: {
      contextMenus: {
        remove: (id, done) => {
          menus.splice(
            0,
            menus.length,
            ...menus.filter((menu) => menu.id !== id && menu.parentId !== id),
          );
          done();
        },
        create: (menu, done) => {
          menus.push(menu);
          done();
        },
      },
      scripting: {
        executeScript: async (injection) => {
          scripts.push(injection);
          const result = await page(injection);
          return Array.isArray(result) ? result : [{ frameId: 0, result }];
        },
      },
    },
  });
  const pick = (id, info = {}) =>
    templates.handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:${id}`, ...info }, TAB);
  const typed = () =>
    scripts.filter(({ func }) => func === insertTextAtCursor).map(({ args }) => args[0]);
  return { ...templates, storage, menus, scripts, pick, typed };
}

/** Runs one of the page functions in a real document. */
function inDocument(html, prepare = () => {}) {
  const window = new Window({ url: TAB.url });
  window.document.body.innerHTML = html;
  prepare(window.document, window);
  window.document.execCommand = (_name, _ui, text) => {
    window.document.activeElement.textContent += text;
    return true;
  };
  const context = vm.createContext(window);
  return {
    document: window.document,
    call: (func, ...args) => vm.runInContext(`(${func})(...${JSON.stringify(args)})`, context),
    close: () => window.happyDOM.close(),
  };
}

test('menu entries that are not templates are left to others', async () => {
  const { handleMenuClicked, scripts } = setup({ pageJob: job() });
  for (const menuItemId of ['linear-job-sidepanel', SNIPPET_MENU, 'snippet:follow-up', '', 42]) {
    assert.equal(await handleMenuClicked({ menuItemId }, TAB), false, String(menuItemId));
  }
  assert.equal(await handleMenuClicked(null, TAB), false);
  assert.equal(await handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:follow-up` }, {}), false);
  assert.equal(await handleMenuClicked({ menuItemId: `${SNIPPET_MENU}:deleted` }, TAB), true);
  assert.deepEqual(scripts, []);
});

test('the menu offers starred templates first, then the person’s own', async () => {
  const { setupMenus, actions, menus } = setup();
  setupMenus();
  await flush();
  assert.deepEqual(
    menus.map(({ title }) => title),
    ['Insert a template', ...kit.DEFAULT_SNIPPETS.map(({ name }) => name)],
  );
  const { templates } = await actions['tools:setShelf']({ star: { id: 'connect-team', on: true } });
  assert.deepEqual(templates.starred, ['connect-team']);
  await flush();
  assert.deepEqual(
    [menus[1].id, menus[1].title],
    [`${SNIPPET_MENU}:connect-team`, 'Connect with someone on the team'],
  );
  assert.equal(menus.length, 6);
});

test('a template chosen from the menu is typed with the job filled in, and noted as used', async () => {
  const text = 'Hi {recruiter}, {name} here about {{role}} at {{company}}.';
  const stored = { [SNIPPETS_KEY]: [{ id: 'hi', name: 'Say hi', text }] };
  const page = setup({ storage: stored, pageJob: job(), profile: { fullName: 'Jane Doe' } });
  assert.equal(await page.pick('hi', { frameId: 3 }), true);
  assert.deepEqual(page.scripts, [
    {
      target: { tabId: 5, frameIds: [3] },
      func: insertTextAtCursor,
      args: ['Hi Sam, Jane Doe here about Staff Nurse at Acme Health.'],
    },
  ]);
  assert.deepEqual(page.storage[TEMPLATES_KEY].recent, ['hi']);
});

test('a missing value is marked in the text and named, never left out in silence', async () => {
  const text = 'Hi {recruiter}, about {{role}}.';
  const page = setup({ storage: { [SNIPPETS_KEY]: [{ id: 'hi', name: 'Say hi', text }] } });
  assert.equal(
    await page.pick('hi'),
    'Fill in the parts in [[ ]] before you send it: Their first name, Role.',
  );
  assert.deepEqual(page.typed(), ['Hi [[Their first name]], about [[Role]].']);
});

test('a ready template uses what the person answered last time for facts about them', async () => {
  const page = setup({
    storage: { [TEMPLATES_KEY]: { remembered: { signOff: 'Kind regards', contact: 'Old Name' } } },
    pageJob: job({ contacts: [] }),
    profile: { fullName: 'Jane Doe' },
  });
  assert.equal(await page.pick('schedule-prepare'), true);
  assert.match(page.typed()[0], /^Hi there,/);
  assert.match(page.typed()[0], /Kind regards,\nJane Doe$/);
});

test('a box that is too small, or no box at all, is explained and nothing counts as used', async () => {
  const small = setup({ pageJob: job(), page: () => ({ max: 200, length: 1280 }) });
  assert.equal(
    await small.pick('pay'),
    'This box takes 200 characters and the text would make 1,280. Nothing was typed.',
  );
  const none = setup({ pageJob: job(), page: () => false });
  assert.match(await none.pick('pay'), /^Click into a text box/);
  assert.equal(none.storage[TEMPLATES_KEY], undefined);
});

test('selected words become a template with the names of this job turned into variables', async () => {
  const picked =
    'Hi Sam,\n\nThe Staff Nurse role at Acme Health looks great. Call me on 12 March.\n\nJane Doe';
  const page = setup({
    pageJob: job(),
    profile: { fullName: 'Jane Doe' },
    page: ({ func }) => (func === readSelectedText ? picked : true),
  });
  const note = await page.handleMenuClicked(
    { menuItemId: SAVE_TEMPLATE_MENU, selectionText: picked.replace(/\n+/g, ' '), frameId: 2 },
    TAB,
  );
  assert.equal(
    note,
    'Saved to Templates. It fills in the company, role, your name, their first name next time.',
  );
  const [saved, ...rest] = page.storage[SNIPPETS_KEY];
  assert.equal(
    saved.text,
    'Hi {{contact}},\n\nThe {{role}} role at {{company}} looks great. Call me on 12 March.\n\n{{myName}}',
  );
  assert.equal(saved.name, 'The Staff Nurse role at Acme Health looks great');
  const company = saved.variables.find(({ key }) => key === 'company');
  assert.equal(company.was, 'Acme Health');
  assert.notEqual(company.placeholder, 'Acme Health');
  assert.deepEqual(
    rest.map(({ id }) => id),
    kit.DEFAULT_SNIPPETS.map(({ id }) => id),
  );
});

test('saving a selection says why it could not, and never drops a template to make room', async () => {
  const save = (options, info = {}) =>
    setup(options).handleMenuClicked({ menuItemId: SAVE_TEMPLATE_MENU, ...info }, TAB);
  assert.equal(await save({ page: () => '' }), 'Select some text first.');
  assert.match(await save({ page: () => 'x'.repeat(4001) }), /^That is 4,001 characters/);
  const refused = () => {
    throw new Error('Cannot access this page');
  };
  assert.equal(
    await save({ page: refused }, { selectionText: 'Some words' }),
    'Saved to Templates, in the Tools tab.',
  );
  const full = Array.from({ length: kit.MAX_SNIPPETS }, (_, index) => ({
    id: `s${index}`,
    name: 'N',
    text: 'T',
  }));
  const storage = { [SNIPPETS_KEY]: full };
  assert.match(await save({ storage, page: () => 'Some words' }), /^You have 100 templates/);
  assert.equal(storage[SNIPPETS_KEY].length, 100);
});

test('tools:insertText types into the clicked box, in its frame, and refuses a text with gaps', async () => {
  const main = setup({
    page: ({ func }) => (func === readTextField ? { editable: true, max: 500, used: 0 } : true),
  });
  assert.deepEqual(await main.actions['tools:readField'](), {
    field: { editable: true, max: 500, used: 0 },
  });
  assert.deepEqual(await main.actions['tools:insertText']({ text: ' Hello ' }), { inserted: true });
  assert.deepEqual(main.typed(), ['Hello']);
  await assert.rejects(
    main.actions['tools:insertText']({ text: 'Hi [[Name]]' }),
    /Fill in the parts/,
  );
  await assert.rejects(main.actions['tools:insertText']({ text: '  ' }), /no text/);

  const framed = (frames) =>
    setup({
      page: ({ func, target }) => {
        if (func !== readTextField) return true;
        return target.allFrames ? frames : { inFrame: true };
      },
    });
  const one = framed([
    { frameId: 0, result: { inFrame: true } },
    { frameId: 7, result: { editable: true, max: 0, used: 0 } },
  ]);
  assert.deepEqual(await one.actions['tools:insertText']({ text: 'Hello' }), { inserted: true });
  assert.deepEqual(one.scripts.at(-1).target, { tabId: 5, frameIds: [7] });
  const two = framed([
    { frameId: 7, result: { editable: true, max: 0, used: 0 } },
    { frameId: 8, result: { editable: true, max: 0, used: 0 } },
  ]);
  assert.deepEqual(await two.actions['tools:insertText']({ text: 'Hello' }), { inserted: false });
  assert.deepEqual(await two.actions['tools:readField'](), { field: null });
});

test('the page functions respect limits, selections and boxes that cannot be typed in', (t) => {
  const box = inDocument('<textarea maxlength="12">Dear </textarea>', (document) => {
    const area = document.querySelector('textarea');
    area.focus();
    area.setSelectionRange(5, 5);
  });
  t.after(box.close);
  const area = box.document.querySelector('textarea');
  const events = [];
  for (const type of ['input', 'change']) area.addEventListener(type, () => events.push(type));
  assert.deepEqual({ ...box.call(readTextField) }, { editable: true, max: 12, used: 5 });
  assert.deepEqual({ ...box.call(insertTextAtCursor, 'Samantha') }, { max: 12, length: 13 });
  assert.equal(area.value, 'Dear ');
  assert.equal(box.call(insertTextAtCursor, 'Sam'), true);
  assert.deepEqual([area.value, events], ['Dear Sam', ['input', 'change']]);
  area.setSelectionRange(0, 4);
  assert.equal(box.call(readSelectedText), 'Dear');

  const locked = inDocument('<input readonly value="x"><button>Go</button>', (document) =>
    document.querySelector('input').focus(),
  );
  t.after(locked.close);
  assert.equal(locked.call(insertTextAtCursor, 'Hi'), false);
  assert.equal(locked.call(readTextField).editable, false);
});

test('a site Companion may not read is told apart from a page with no text box', async () => {
  const refuse = (message) => () => {
    throw new Error(message);
  };
  const denied =
    'Cannot access contents of url "https://mail.test/". Extension manifest must request permission to access this host.';
  const closed = setup({ page: refuse(denied) });
  assert.deepEqual(await closed.actions['tools:readField'](), { field: null, noAccess: true });
  assert.deepEqual(await closed.actions['tools:insertText']({ text: 'Hello' }), {
    inserted: false,
    noAccess: true,
  });
  // Asking for a site cannot help with either of these.
  const gone = setup({ page: refuse('Frame with ID 0 was removed.') });
  assert.deepEqual(await gone.actions['tools:readField'](), { field: null });
  const browser = setup({
    page: refuse('Cannot access a chrome:// URL'),
    tab: { id: 6, url: 'chrome://extensions/' },
  });
  assert.deepEqual(await browser.actions['tools:readField'](), { field: null });
});

test('a saved selection is never cut, also when its fields make it longer', async () => {
  const saved = async (text) => {
    const made = setup({
      storage: { [SNIPPETS_KEY]: [] },
      pageJob: job({ company: 'HP', contacts: [] }),
      page: () => text,
    });
    const said = await made.handleMenuClicked({ menuItemId: SAVE_TEMPLATE_MENU }, TAB);
    return { said, item: made.storage[SNIPPETS_KEY][0] };
  };
  const long = `HP ${'x'.repeat(3990)} the end`.slice(0, 4000);
  const plain = await saved(long);
  assert.equal(plain.item.text, long);
  assert.equal(plain.said, 'Saved to Templates, in the Tools tab.');
  const emoji = await saved('🙂'.repeat(4000));
  assert.equal(emoji.item.text, '🙂'.repeat(4000));
  assert.match((await saved('🙂'.repeat(4001))).said, /^That is 4,001 characters\./);
});
