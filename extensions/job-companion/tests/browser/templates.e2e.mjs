// Templates in real Chrome: the built package in a temporary profile, with job pages on
// this machine only. Run it with the other browser test, or alone:
//   node --test tests/browser/templates.e2e.mjs
// Set LJ_SCREENSHOT_DIR to keep pictures of the panel.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CdpPipeClient, findChromeBinary, sleep, waitFor } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const screenshotDir = process.env.LJ_SCREENSHOT_DIR || '';
const TOKEN = 'ljx_live_templates_test_token';
const JOBS = {
  '/apply/acme': { title: 'Staff Platform Engineer', company: 'Acme Cloud' },
  '/apply/globex': { title: 'Head Chef', company: 'Globex Kitchens' },
};
const DETAIL = 'the storage team ships every Tuesday';
const CODE = /@(?:today|tomorrow|next:|month|week|quarter|year|now)/i;

let testDir;
let server;
let baseUrl;
let chrome;
let cdp;
let worker;
let extensionId;
let page;
let panel;
const panelErrors = [];

const jobPage = ({ title, company }) => {
  const posting = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title,
    hiringOrganization: { '@type': 'Organization', name: company },
    description: `${company} is looking for a ${title}.`,
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} at ${company}</title>
    <script type="application/ld+json">${JSON.stringify(posting)}</script></head>
    <body><main><h1>${title}</h1><p>${company}</p>
    <label for="message">Message</label><textarea id="message" rows="8" cols="60"></textarea>
    <script>
      window.inputs = 0;
      document.getElementById('message').addEventListener('input', () => { window.inputs += 1; });
    </script></main></body></html>`;
};

async function startSite() {
  const site = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    if (JOBS[pathname]) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(jobPage(JOBS[pathname]));
      return;
    }
    if (!pathname.startsWith('/api/extension/v1/')) {
      response.writeHead(404).end();
      return;
    }
    const profile = {
      user: { id: 'u-1', email: 'jordan@example.com', displayName: 'Jordan Rivera' },
      scopes: ['applications:read'],
      capabilities: [],
      profile: { fullName: 'Jordan Rivera', firstName: 'Jordan', lastName: 'Rivera' },
      answers: [],
      counts: { total: 0 },
    };
    response.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    });
    response.end(JSON.stringify(pathname.endsWith('/bootstrap') ? profile : { ok: true }));
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  return site;
}

async function attach(targetId) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId).catch(() => {});
  await cdp.send('Runtime.enable', {}, sessionId);
  return sessionId;
}

before(async () => {
  testDir = await mkdtemp(path.join(os.tmpdir(), 'lj-templates-e2e-'));
  const buildDir = path.join(testDir, 'dist');
  const built = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/build.mjs'), '--out-dir', buildDir],
    {
      encoding: 'utf8',
      env: { ...process.env, JOB_COMPANION_WORKSPACE_ORIGIN: '', JOB_COMPANION_DEV_ORIGINS: '1' },
    },
  );
  assert.equal(built.status, 0, built.stderr);
  const packed = path.join(buildDir, 'chrome');
  const manifest = JSON.parse(await readFile(path.join(packed, 'manifest.json'), 'utf8'));
  // Chrome asks for a site in a dialog no test can answer; the unit tests cover the asking.
  manifest.host_permissions.push('http://127.0.0.1/*');
  await writeFile(path.join(packed, 'manifest.json'), JSON.stringify(manifest));

  server = await startSite();
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const profile = path.join(testDir, 'profile');
  await mkdir(profile);
  chrome = spawn(
    await findChromeBinary(),
    [
      `--user-data-dir=${profile}`,
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-default-apps',
      '--disable-background-timer-throttling',
      '--headless=new',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  cdp = new CdpPipeClient(chrome);
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails: details }, session) => {
    if (session === panel) panelErrors.push(details?.exception?.description || details?.text);
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  ({ id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: packed }));
  const { targetId } = await waitFor(
    async () =>
      (await cdp.send('Target.getTargets')).targetInfos.find(
        ({ type, url }) => type === 'service_worker' && url.includes(extensionId),
      ),
    { label: 'the service worker' },
  );
  worker = await attach(targetId);
  await waitFor(() => cdp.evalInSession(worker, 'Boolean(globalThis.chrome?.storage?.local)'), {
    label: 'extension storage',
  });
  const settings = {
    apiBase: baseUrl,
    appBase: `${baseUrl}/jobs`,
    connectionToken: TOKEN,
    connected: true,
  };
  await cdp.evalInSession(
    worker,
    `chrome.storage.local.set({ linearJobSettings: ${JSON.stringify(settings)} })`,
  );
  page = await openJob('/apply/acme');
  panel = await openPanel();
});

after(async () => {
  chrome?.kill('SIGKILL');
  server?.close();
  await sleep(200);
  if (testDir) await rm(testDir, { recursive: true, force: true }).catch(() => {});
});

/** A job page in its own tab, in front, with the cursor in its text box. */
async function openJob(address) {
  const url = `${baseUrl}${address}`;
  // Beside the first one: the panel only follows the window it is docked to.
  await cdp.evalInSession(
    worker,
    `chrome.tabs.query({ url: 'http://127.0.0.1/*' }).then(([tab]) =>
      chrome.tabs.create({ url: ${JSON.stringify(url)}, ...(tab ? { windowId: tab.windowId } : {}) }))`,
  );
  const { targetId } = await waitFor(
    async () =>
      (await cdp.send('Target.getTargets')).targetInfos.find((target) => target.url === url),
    { label: `${address} to open` },
  );
  const session = await attach(targetId);
  await waitFor(
    () =>
      cdp.evalInSession(
        session,
        `document.readyState === 'complete' && Boolean(document.getElementById('message'))`,
      ),
    { label: `${address} to load` },
  );
  await cdp.send('Target.activateTarget', { targetId });
  await cdp.evalInSession(session, `document.getElementById('message').focus()`);
  return { session, targetId };
}

/** The panel in a window of its own, told which window it stands beside, as Chrome tells it. */
async function openPanel() {
  const { targetId } = await cdp.send('Target.createTarget', {
    url: 'about:blank',
    newWindow: true,
    width: 420,
    height: 860,
  });
  const session = await attach(targetId);
  const windowId = await cdp.evalInSession(
    worker,
    `chrome.tabs.query({ url: 'http://127.0.0.1/*' }).then(([tab]) => tab.windowId)`,
  );
  await cdp.send(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: `if (globalThis.chrome?.windows) chrome.windows.getCurrent = async () => ({ id: ${windowId} });`,
    },
    session,
  );
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width: 420, height: 860, deviceScaleFactor: 2, mobile: false },
    session,
  );
  await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/popup.html` }, session);
  await waitFor(
    () =>
      cdp.evalInSession(
        session,
        `document.readyState === 'complete' && Boolean(document.querySelector('#toolGrid [data-tool="snippets"]'))`,
      ),
    { label: 'the panel to load' },
  );
  await cdp.send('Target.activateTarget', { targetId: page.targetId });
  await cdp.evalInSession(session, HELPERS);
  await cdp.evalInSession(
    session,
    `document.getElementById('tab-tools').click();
     document.querySelector('#toolGrid [data-tool="snippets"]').click();`,
  );
  return session;
}

/** Finds things the way a person does: by the words on them, and only when they show. */
const HELPERS = `globalThis.sheet = {
  body: () => document.getElementById('toolSheetBody'),
  read: (node) => (node?.textContent ?? '').replace(/\\s+/g, ' ').trim(),
  button(words) {
    const node = [...this.body().querySelectorAll('button')].find(
      (item) => item.checkVisibility() && (this.read(item) === words || item.getAttribute('aria-label') === words),
    );
    if (!node) throw new Error('No button says ' + words + '. There is: ' + this.read(this.body()).slice(0, 300));
    return node;
  },
  shows(words) {
    try { return Boolean(this.button(words)); } catch { return false; }
  },
  titles: () => [...document.querySelectorAll('#toolSheetBody [data-template]')].map((item) => item.dataset.template),
  open(id) {
    document.querySelector('#toolSheetBody [data-template="' + id + '"] button').click();
  },
  type(selector, value) {
    const node = this.body().querySelector(selector);
    node.focus();
    node.value = value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  },
  preview() { return this.read(this.body().querySelector('.tpl-preview')); },
  everything() {
    const controls = [...this.body().querySelectorAll('input, textarea')].map((item) => item.value);
    return [this.body().textContent, ...controls].join(' ');
  },
};`;

const inPanel = (expression) => cdp.evalInSession(panel, expression, { userGesture: true });
const click = (words) => inPanel(`sheet.button(${JSON.stringify(words)}).click()`);
const type = (selector, value) =>
  inPanel(`sheet.type(${JSON.stringify(selector)}, ${JSON.stringify(value)})`);
const until = (expression, label) => waitFor(() => inPanel(expression), { label });
const status = () => inPanel(`sheet.read(document.getElementById('status'))`);
const message = ({ session }) =>
  cdp.evalInSession(
    session,
    `({ text: document.getElementById('message').value, inputs: window.inputs })`,
  );

async function picture(name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await sleep(250);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, panel);
  await writeFile(path.join(screenshotDir, `${name}.png`), Buffer.from(data, 'base64'));
}

test('a ready template is found, filled in from the job page, and typed into it', async () => {
  await until(`sheet.titles().includes('thanks-detail')`, 'the templates to show');
  await until(`sheet.titles().some((id) => id.startsWith('job-'))`, 'drafts for the job');
  await picture('templates-list');
  await type('input[type="search"]', 'thank detail');
  const found = await inPanel('sheet.titles()');
  assert.ok(found.includes('thanks-detail') && found.length < 8, found.join(', '));
  await picture('templates-search');

  // The quick copy in the list opens the form when something is missing.
  await click('Copy Thank you, with one detail');
  await until(`Boolean(sheet.body().querySelector('.tpl-preview'))`, 'the form');
  assert.match(await status(), /Fill in: Something they told you/);
  const preview = await inPanel('sheet.preview()');
  assert.match(preview, /Staff Platform Engineer/);
  assert.match(preview, /Acme Cloud/);
  assert.match(preview, /Jordan Rivera/);
  await picture('template-with-a-gap');

  await until(`sheet.shows('Insert')`, 'the text box on the page to be found');
  await click('Insert');
  assert.match(await status(), /Fill in first: Something they told you/);
  assert.deepEqual(await message(page), { text: '', inputs: 0 });
  assert.equal(await inPanel(`document.activeElement?.dataset.key`), 'topic');

  await type('[data-key="topic"]', DETAIL);
  await click('Insert');
  const sent = await waitFor(
    async () => {
      const now = await message(page);
      return now.text && now;
    },
    { label: 'the text on the page' },
  );
  assert.ok(sent.inputs > 0, 'the page is told about the text');
  assert.equal(sent.text.replace(/\s+/g, ' ').trim(), await inPanel('sheet.preview()'));
  assert.ok(sent.text.includes(DETAIL));
  assert.doesNotMatch(sent.text, /\[\[|\{\{|@/);
  await until(
    `/Typed into the page/.test(document.getElementById('status').textContent)`,
    'the note',
  );
  await picture('template-filled-in');
});

test('a copy with your own words is there after the panel closes and opens again', async () => {
  await click('Make it mine');
  await until(`Boolean(sheet.body().querySelector('form'))`, 'the editor');
  await type('form input[type="text"]', 'My short thank you');
  const words =
    'Hi {{contact | default: "there"}}, thank you for the {{role}} talk at {{company}}. I keep thinking about {{topic}}.';
  await type('form textarea', words);
  await picture('template-editor');
  await click('Save');
  await until(`/^Hi .* talk at Acme Cloud/.test(sheet.preview())`, 'the saved template');

  const { targetInfos } = await cdp.send('Target.getTargets');
  const shown = targetInfos.find(
    ({ url }) => url === `chrome-extension://${extensionId}/popup.html`,
  );
  await cdp.send('Target.closeTarget', { targetId: shown.targetId });
  panel = await openPanel();
  await until(`sheet.titles().includes('thanks-detail')`, 'the templates to show again');
  await until(`sheet.titles().some((id) => id.startsWith('mine-'))`, 'your own template');
  await click('Yours');
  const [mine] = await inPanel('sheet.titles()');
  assert.match(mine, /^mine-/);
  await inPanel(`sheet.open(${JSON.stringify(mine)})`);
  await until(
    `/Staff Platform Engineer talk at Acme Cloud/.test(sheet.preview())`,
    'it to fill in',
  );
  await click('Edit');
  assert.equal(await inPanel(`sheet.body().querySelector('form textarea').value`), words);
  await click('Cancel');
});

test('on another company, nothing is left of the first one', async () => {
  const [mine] = await waitFor(() =>
    inPanel(`sheet.titles().filter((id) => id.startsWith('mine-'))`),
  );
  await inPanel(`sheet.open(${JSON.stringify(mine)})`);
  await type('[data-key="topic"]', DETAIL);
  const first = await inPanel('sheet.preview()');
  assert.ok(first.includes('Acme Cloud') && first.includes(DETAIL));

  const next = await openJob('/apply/globex');
  await until(`sheet.shows('Fill it in for this job')`, 'the note about the other job');
  assert.equal(await inPanel('sheet.preview()'), first, 'the open text does not change by itself');
  assert.match(
    await inPanel(`sheet.read(sheet.body().querySelector('.tpl-moved'))`),
    /now shows Head Chef at Globex Kitchens.*still for Staff Platform Engineer at Acme Cloud/,
  );
  await picture('template-another-job');

  await click('Fill it in for this job');
  await until(`/Head Chef talk at Globex Kitchens/.test(sheet.preview())`, 'the new job');
  const left = new RegExp(`Acme|Platform Engineer|${DETAIL}`);
  assert.doesNotMatch(await inPanel('sheet.everything()'), left);
  await type('[data-key="topic"]', 'your tasting menu');
  await until(`sheet.shows('Insert')`, 'the text box on the second page');
  await click('Insert');
  const { text } = await waitFor(
    async () => {
      const now = await message(next);
      return now.text && now;
    },
    { label: 'the text on the second page' },
  );
  assert.match(text, /Head Chef talk at Globex Kitchens.*your tasting menu/);
  assert.doesNotMatch(text, left);

  await click('All templates');
  await click('All');
  await until(`sheet.titles().some((id) => id.startsWith('job-'))`, 'drafts for the second job');
  await inPanel(`sheet.open(sheet.titles().find((id) => id.startsWith('job-')))`);
  await until(`sheet.preview().includes('Globex Kitchens')`, 'a draft for the second job');
  assert.doesNotMatch(await inPanel('sheet.everything()'), left);
  await click('All templates');
});

test('ready dates are offered in words, and go in as dates', async () => {
  await click('All');
  for (const [id, key] of [
    ['schedule-confirm', 'In a week'],
    ['offer-time', 'In 2 weeks'],
    ['follow-week', 'A week ago'],
  ]) {
    await inPanel(`sheet.open(${JSON.stringify(id)})`);
    const picks = await until(
      `(() => {
        const field = [...sheet.body().querySelectorAll('.tpl-field')].find((item) => item.querySelector('input[type="date"]'));
        const names = [...(field?.querySelectorAll('.tpl-picks button') ?? [])].map((item) => sheet.read(item));
        return names.length ? names : null;
      })()`,
      `dates on ${id}`,
    );
    assert.ok(picks.includes(key), `${id}: ${picks.join(', ')}`);
    assert.doesNotMatch(await inPanel('sheet.everything()'), CODE);
    if (id === 'schedule-confirm') await picture('template-dates');
    await click(key);
    const day = await inPanel(`sheet.body().querySelector('input[type="date"]').value`);
    assert.match(day, /^\d{4}-\d\d-\d\d$/);
    // A template may say the whole date or only "Dec 20".
    const date = new Date(`${day}T00:00:00Z`);
    const said = ['long', 'short'].map((month) =>
      date.toLocaleDateString('en', { day: 'numeric', month, timeZone: 'UTC' }),
    );
    const preview = await inPanel('sheet.preview()');
    assert.ok(
      said.some((words) => preview.includes(words)),
      `${id}: ${preview}`,
    );
    assert.doesNotMatch(preview, CODE);
    await click('All templates');
  }
  assert.deepEqual(panelErrors, []);
});
