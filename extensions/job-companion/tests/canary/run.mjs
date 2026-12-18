// Nightly live-ATS canary: loads the built extension in real Chrome, opens
// each target's current public posting, and runs the service worker's own
// extraction plus a dry-run autofill probe. The probe types nothing and
// never submits. Results go to --out for report.mjs to compare.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { CdpPipeClient, findChromeBinary, sleep, waitFor } from '../browser/cdp.mjs';
import { summarizeExtraction, summarizeFill } from './compare.mjs';
import { CANARY_TARGETS, resolveTarget } from './targets.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const PROBE_VAULT = {
  fullName: 'Canary Probe',
  email: 'canary-probe@example.invalid',
  phone: '+1 555 0100',
  location: 'Remote',
  linkedinUrl: 'https://www.linkedin.com/in/canary-probe',
  dryRun: true,
  returnPreview: true,
};
const BLOCKED_PAGE =
  /just a moment|attention required|access denied|are you a robot|security check|verify you are human|sign up \| linkedin|log ?in \| linkedin/i;

export async function buildExtension(dir) {
  const buildDir = path.join(dir, 'dist');
  const built = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/build.mjs'), '--out-dir', buildDir],
    {
      stdio: 'inherit',
      env: { ...process.env, JOB_COMPANION_WORKSPACE_ORIGIN: '', JOB_COMPANION_DEV_ORIGINS: '' },
    },
  );
  assert.equal(built.status, 0, 'scripts/build.mjs must succeed');
  const extensionDir = path.join(buildDir, 'chrome');
  const manifestPath = path.join(extensionDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), 'https://*/*'])];
  manifest.optional_host_permissions = (manifest.optional_host_permissions || []).filter(
    (origin) => origin !== 'https://*/*',
  );
  await writeFile(manifestPath, JSON.stringify(manifest));
  return extensionDir;
}

export async function serviceWorker(cdp, extensionId) {
  const target = await waitFor(
    async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find(
        (item) =>
          item.type === 'service_worker' &&
          item.url === `chrome-extension://${extensionId}/background.bundle.js`,
      );
    },
    { label: 'extension service worker', timeoutMs: 20_000 },
  );
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  });
  await cdp.send('Runtime.enable', {}, sessionId);
  return (body) => cdp.evalInSession(sessionId, `(async () => { ${body} })()`);
}

export async function openPage(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Network.enable', {}, sessionId);
  const documents = new Map();
  cdp.on('Network.responseReceived', (params, from) => {
    if (from === sessionId && params.type === 'Document')
      documents.set(params.frameId, params.response?.status || 0);
  });
  return {
    targetId,
    sessionId,
    async navigate(url) {
      const navigation = await cdp.send('Page.navigate', { url }, sessionId).catch(() => null);
      if (!navigation) return { error: 'load-timeout' };
      const { frameId, errorText } = navigation;
      if (errorText) return { error: 'navigation-failed' };
      await waitFor(() => cdp.evalInSession(sessionId, `document.readyState === 'complete'`), {
        label: 'page load',
        timeoutMs: 45_000,
        intervalMs: 300,
      }).catch(() => null);
      const status = documents.get(frameId) || 0;
      if (status >= 400) return { error: `http-${status}` };
      const blocked = await cdp
        .evalInSession(
          sessionId,
          `(() => /\\/(authwall|login|checkpoint)\\b/.test(location.pathname) ||
            ${BLOCKED_PAGE}.test(document.title) ||
            Boolean(document.querySelector('#challenge-form, .cf-challenge, iframe[src*="captcha-delivery.com"]')) ||
            (Boolean(document.querySelector('iframe[src*="captcha" i]')) &&
              document.querySelectorAll('input, textarea, select').length < 3))()`,
        )
        .catch(() => false);
      if (blocked) return { error: 'blocked' };
      return { href: await cdp.evalInSession(sessionId, 'location.href') };
    },
    close: () => cdp.send('Target.closeTarget', { targetId }).catch(() => {}),
  };
}

const tabLookup = (href) => `
  const tabs = await chrome.tabs.query({});
  const tab = tabs.find((item) => item.url === ${JSON.stringify(href)}) ||
    tabs.find((item) => /^https:/.test(item.url || ''));
  if (!tab) throw new Error('canary tab not found');`;

async function extract(sw, href) {
  let last = summarizeExtraction(null, 'not-run');
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const answer = await sw(`${tabLookup(href)}
      try {
        return { job: await extractFromTab(tab.id, tab.url) };
      } catch (error) {
        return { error: String(error && error.message || error) };
      }`).catch((error) => ({ error: error.message }));
    last = summarizeExtraction(answer?.job, answer?.error);
    if (last.ok) return last;
    await sleep(2_000);
  }
  return last;
}

async function probeFill(sw, href) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const results = await sw(`${tabLookup(href)}
      const frameIds = await probeApplicationFrames(tab.id);
      if (!frameIds.length) return [];
      const filled = await executeWithDeps({
        target: { tabId: tab.id, frameIds },
        func: fillFormFromVault,
        args: [${JSON.stringify(PROBE_VAULT)}],
      });
      return filled.map((entry) => entry.result);`).catch(() => []);
    const summary = summarizeFill(results);
    if (summary.scopes) return summary;
    await sleep(2_000);
  }
  return summarizeFill([]);
}

async function checkTarget(cdp, sw, target) {
  const base = { id: target.id, label: target.label, ats: target.ats };
  const resolved = await resolveTarget(target);
  if (resolved.unavailable) return { ...base, status: 'unavailable', reason: resolved.unavailable };
  const page = await openPage(cdp);
  try {
    const opened = await page.navigate(resolved.postingUrl);
    if (opened.error)
      return { ...base, status: 'unavailable', reason: opened.error, url: resolved.postingUrl };
    const extraction = await extract(sw, opened.href);
    let fill = null;
    let fillUnavailable = '';
    if (resolved.applyUrl) {
      const apply =
        resolved.applyUrl === resolved.postingUrl ? opened : await page.navigate(resolved.applyUrl);
      if (apply.error) fillUnavailable = apply.error;
      else fill = await probeFill(sw, apply.href);
    }
    return {
      ...base,
      status: 'ok',
      url: resolved.postingUrl,
      extraction,
      fill,
      ...(fillUnavailable ? { fillUnavailable } : {}),
    };
  } finally {
    await page.close();
  }
}

async function main() {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, only: { type: 'string' } },
  });
  const out = path.resolve(values.out || 'canary-results.json');
  const only = values.only ? new Set(values.only.split(',').map((id) => id.trim())) : null;
  const targets = CANARY_TARGETS.filter((target) => !only || only.has(target.id));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'linear-job-canary-'));
  let chrome = null;
  try {
    const extensionDir = await buildExtension(dir);
    const userDataDir = path.join(dir, 'profile');
    await mkdir(userDataDir);
    chrome = spawn(
      await findChromeBinary(),
      [
        `--user-data-dir=${userDataDir}`,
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
    const cdp = new CdpPipeClient(chrome);
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: extensionDir });
    const sw = await serviceWorker(cdp, extensionId);
    const results = [];
    for (const target of targets) {
      const result = await checkTarget(cdp, sw, target).catch((error) => ({
        id: target.id,
        label: target.label,
        ats: target.ats,
        status: 'ok',
        extraction: summarizeExtraction(null, error),
        fill: null,
      }));
      console.log(
        `${target.id}: ${result.status}${result.reason ? ` (${result.reason})` : ''}` +
          (result.extraction ? ` extraction=${result.extraction.ok ? 'ok' : 'failed'}` : '') +
          (result.fill ? ` fillable=${result.fill.fillable}` : ''),
      );
      results.push(result);
    }
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(
      out,
      `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), targets: results }, null, 2)}\n`,
    );
    console.log(`Wrote ${results.length} canary results to ${out}.`);
  } finally {
    chrome?.kill('SIGKILL');
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await main();
