// Script templates in real Chrome: the built extension in a temporary profile, with no page
// but its own. Run after `npm run build -w @linearbits/extension-creators`, with the other
// browser test (npm run test:browser) or alone:
//   node --test tests/browser/templates.e2e.mjs
// Set CREATORS_SCREENSHOT_DIR to keep pictures of the prompter.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Cdp, sleep, waitFor } from './cdp.mjs';

const DIST =
  process.env.CREATORS_EXTENSION_DIR || fileURLToPath(new URL('../../dist', import.meta.url));
const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !existsSync(CHROME)
  ? 'Chrome is not installed (set CHROME_PATH)'
  : !existsSync(join(DIST, 'prompter.html'))
    ? 'build the extension first'
    : false;

let chrome;
let profile;
let cdp;
let worker;
let extensionId;
let prompter;

before(async () => {
  if (skip) return;
  profile = mkdtempSync(join(tmpdir(), 'lb-templates-e2e-'));
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--enable-unsafe-extension-debugging',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  await waitFor(() => existsSync(portFile), Boolean, 15_000);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  cdp = new Cdp(`ws://127.0.0.1:${port}${path}`);
  await cdp.open();
  ({ id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: DIST }));
  const found = await cdp.target(
    ({ type, url }) => type === 'service_worker' && url.includes(extensionId),
  );
  worker = await cdp.attach(found.targetId);
  await waitFor(() => cdp.evaluate(worker, `Boolean(globalThis.chrome?.windows)`));
  await openPrompter();
});

after(async () => {
  try {
    cdp?.socket.close();
  } catch {
    // Already closed.
  }
  chrome?.kill('SIGTERM');
  await sleep(300);
  if (profile) rmSync(profile, { recursive: true, force: true });
});

/** Finds things by the words on them, as a person does. React listens for the native setter. */
const HELPERS = `globalThis.ui = {
  read: (node) => (node?.textContent ?? '').replace(/\\s+/g, ' ').trim(),
  button(words) {
    const node = [...document.querySelectorAll('button')].find(
      (item) => item.checkVisibility() && (this.read(item) === words || item.getAttribute('aria-label') === words),
    );
    if (!node) throw new Error('No button says ' + words + '. There is: ' + this.read(document.body).slice(0, 300));
    return node;
  },
  field(words) {
    const label = [...document.querySelectorAll('label')].find((item) => this.read(item) === words);
    return label?.control ?? document.querySelector('[aria-label="' + words + '"]');
  },
  set(node, value) {
    const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value');
    node.focus();
    own.set.call(node, value);
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  },
  choose(words) {
    const list = this.field('Prompter script');
    const option = [...list.options].find((item) => this.read(item) === words);
    if (!option) throw new Error('No choice says ' + words + '. There is: ' + this.read(list));
    this.set(list, option.value);
  },
  titles: () => [...document.querySelectorAll('.tpl-list strong')].map((item) => item.textContent),
};`;

const run = (expression) => cdp.evaluate(prompter.session, expression);
const click = (words) => run(`ui.button(${JSON.stringify(words)}).click()`);
const type = (words, value) =>
  run(`ui.set(ui.field(${JSON.stringify(words)}), ${JSON.stringify(value)})`);
const choose = (words) => run(`ui.choose(${JSON.stringify(words)})`);
const valueOf = (words) => run(`ui.field(${JSON.stringify(words)})?.value ?? null`);
const heading = () => run(`ui.read(document.querySelector('h1'))`);
const seen = () => run(`ui.read(document.body)`);
const savedOnes = () =>
  cdp.evaluate(
    worker,
    `chrome.storage.local.get('captureScriptTemplatesV1').then(({ captureScriptTemplatesV1: kept }) =>
      (kept?.own ?? []).map(({ name }) => name))`,
  );

/** Waits for the page to show something, and says what it showed when it never does. */
async function until(check, accept, what) {
  const last = await waitFor(check, accept, 10_000);
  assert.ok(accept(last), `${what}, not: ${JSON.stringify(last)?.slice(0, 400)}`);
  return last;
}

async function openPrompter() {
  await cdp.evaluate(
    worker,
    `chrome.windows.create({ url: chrome.runtime.getURL('prompter.html'), type: 'popup', width: 760, height: 780 })`,
  );
  const { targetId } = await cdp.target(({ url }) =>
    url.startsWith(`chrome-extension://${extensionId}/prompter.html`),
  );
  prompter = { targetId, session: await cdp.attach(targetId) };
  await until(
    () => run(`Boolean(document.querySelector('textarea, select'))`),
    Boolean,
    'the prompter shows',
  );
  await run(HELPERS);
}

async function closePrompter() {
  await cdp.send('Target.closeTarget', { targetId: prompter.targetId });
  await waitFor(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    return !targetInfos.some(({ targetId }) => targetId === prompter.targetId);
  });
}

async function pressEscape() {
  for (const kind of ['keyDown', 'keyUp'])
    await cdp.send(
      'Input.dispatchKeyEvent',
      { type: kind, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
      prompter.session,
    );
}

async function picture(name) {
  const directory = process.env.CREATORS_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await sleep(250);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, prompter.session);
  writeFileSync(join(directory, `${name}.png`), Buffer.from(data, 'base64'));
}

test('a script template is found, filled in and read from the prompter', { skip }, async () => {
  await click('All templates');
  assert.ok(
    (
      await until(
        () => run('ui.titles()'),
        (all) => all.length > 10,
        'the list',
      )
    ).length,
  );
  await picture('templates-list');
  await type('Search script templates', 'step tutorial');
  await until(
    () => run('ui.titles()'),
    (all) => all.includes('Step-by-step tutorial') && all.length < 5,
    'fewer templates',
  );
  await run(`document.querySelector('.tpl-open').click()`);
  await until(heading, (text) => text === 'Step-by-step tutorial', 'the template');
  assert.match(await seen(), /Still to fill in: Opening line, What they will have/);
  await picture('template-with-gaps');

  await type('What they will learn', 'sorting a list');
  await until(seen, (text) => /If sorting a list never made sense to you/.test(text), 'openings');
  await click('If sorting a list never made sense to you, give me 8 minutes.');
  // Every other answer, so the script has no gap.
  for (let turn = 0; turn < 12; turn += 1) {
    const label = await run(`ui.read(document.querySelector('.tpl-preview .tpl-gap'))`);
    if (!label) break;
    await click(label);
    await run(
      `ui.set(document.activeElement, 'an answer for ' + ${JSON.stringify(label.toLowerCase())})`,
    );
    await sleep(60);
  }
  assert.doesNotMatch(await seen(), /Still to fill in|\{\{|@/);
  await picture('template-filled-in');
  await click('Read every word');
  await until(
    () =>
      run(
        `document.querySelector('select[aria-label="Prompter script"]')?.selectedOptions[0]?.text ?? ''`,
      ),
    (text) => text === 'Sorting a list',
    'the new script in the prompter',
  );
  assert.match(await seen(), /If sorting a list never made sense to you/);
  await picture('template-in-the-prompter');
});

test(
  'an unsaved template outlives Escape, and a saved one outlives the window',
  { skip },
  async () => {
    await choose('Save as a template…');
    await until(heading, (text) => text === 'Save as a template', 'the editor');
    await type('Name', 'My sorting lesson');
    await type('Words in the script', 'sorting a list');
    await type('Call it', 'Topic');
    await click('Make a field');
    const edited = await until(
      () => valueOf('Script'),
      (text) => text?.includes('{{topic}}'),
      'the new field',
    );
    await picture('template-editor');
    await pressEscape();
    await until(() => valueOf('Prompter script'), Boolean, 'the prompter again');
    assert.equal((await savedOnes()).length, 0);

    await choose('Finish your unsaved template…');
    await until(heading, (text) => text === 'Save as a template', 'the editor again');
    assert.equal(await valueOf('Name'), 'My sorting lesson');
    assert.equal(await valueOf('Script'), edited);
    assert.match(await seen(), /These are the changes you did not save/);
    await picture('template-brought-back');
    await click('Save template');
    await until(() => valueOf('Prompter script'), Boolean, 'the prompter after saving');
    assert.deepEqual(await savedOnes(), ['My sorting lesson']);

    await closePrompter();
    await openPrompter();
    await until(() => valueOf('Prompter script'), Boolean, 'the prompter in a new window');
    await choose('New from a template…');
    await until(
      () => run('ui.titles()'),
      (all) => all.includes('My sorting lesson'),
      'your template',
    );
    await click('Edit My sorting lesson');
    await until(
      () => valueOf('Script'),
      (text) => text === edited,
      'the words you saved',
    );

    // The same holds for a change to a saved one.
    await type('Script', `${edited}\nOne more line.`);
    await pressEscape();
    await until(seen, (text) => /My sorting lesson” were not saved/.test(text), 'the note');
    await picture('template-not-saved');
    await click('Bring them back');
    await until(
      () => valueOf('Script'),
      (text) => text?.endsWith('One more line.'),
      'the change',
    );
    await click('Save template');
    await until(
      () => run('ui.titles()'),
      (all) => all.includes('My sorting lesson'),
      'the list',
    );

    await run(
      `[...document.querySelectorAll('.tpl-open')].find((item) => /My sorting lesson/.test(item.textContent)).click()`,
    );
    await until(
      () => valueOf('Topic'),
      (text) => text !== null,
      'its field',
    );
    await type('Topic', 'merging two lists');
    await until(
      seen,
      (text) => /If merging two lists never made sense/.test(text),
      'the new topic',
    );
    assert.doesNotMatch(await seen(), /sorting a list|\{\{/);
  },
);
