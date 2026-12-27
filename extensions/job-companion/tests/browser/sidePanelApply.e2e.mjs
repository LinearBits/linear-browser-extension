import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpPipeClient, findChromeBinary, sleep, waitFor } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const screenshotDir = process.env.LJ_SCREENSHOT_DIR || '';

async function startLiveServer() {
  const VALID_TOKEN = 'ljx_live_sidepanel_apply_token';
  const db = {
    activeResumeId: 'res-backend',
    resumes: [
      {
        id: 'res-backend',
        title: 'Backend Go Resume',
        targetRole: 'Backend Engineer',
        isActive: true,
        isDefault: true,
        variants: [
          { id: 'var-acme', title: 'Acme Distributed Variant', targetCompany: 'Acme Cloud' },
          { id: 'var-staff', title: 'Staff Platform Variant', targetRole: 'Staff Platform Engineer' },
        ],
      },
      { id: 'res-fullstack', title: 'Full-Stack React Resume', targetRole: 'Senior Full-Stack Engineer' },
      { id: 'res-aiml', title: 'AI ML Engineer Resume', targetRole: 'Machine Learning Engineer' },
    ],
    applications: [],
    downloadedFiles: [],
    verification: {
      found: true,
      code: '123456',
      subject: 'Verify your Acme Cloud application',
      from: 'recruiting@acmecloud.example',
      senderVerified: true,
      link: 'https://acmecloud.example/verify',
    },
  };

  let baseUrl = '';
  const readJson = (req) =>
    new Promise((resolve) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
    });
  const sendJson = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
    });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
      });
      res.end();
      return;
    }
    const url = new URL(req.url || '/', baseUrl);
    const p = url.pathname;

    if (p === '/jobs/staff-platform') {
      const ld = {
        '@context': 'https://schema.org/',
        '@type': 'JobPosting',
        title: 'Staff Platform Engineer',
        hiringOrganization: { '@type': 'Organization', name: 'Acme Cloud' },
        jobLocation: { '@type': 'Place', address: { addressLocality: 'Remote', addressCountry: 'US' } },
        description: 'Build distributed Go services, PostgreSQL storage engines, and Kubernetes platforms at scale.',
      };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Staff Platform Engineer — Acme Cloud</title>
        <script type="application/ld+json">${JSON.stringify(ld)}</script></head>
        <body><main>
          <h1>Staff Platform Engineer</h1>
          <p>Acme Cloud · Remote (US)</p>
          <p>Build distributed Go services, PostgreSQL storage engines, and Kubernetes platforms at scale.</p>
          <a id="apply-link" href="${baseUrl}/apply/staff-platform">Apply for this job</a>
        </main></body></html>`);
      return;
    }

    if (p === '/apply/staff-platform') {
      const ld = {
        '@context': 'https://schema.org/',
        '@type': 'JobPosting',
        title: 'Staff Platform Engineer',
        hiringOrganization: { '@type': 'Organization', name: 'Acme Cloud' },
        jobLocation: { '@type': 'Place', address: { addressLocality: 'Remote', addressCountry: 'US' } },
        description: 'Build distributed Go services, PostgreSQL storage engines, and Kubernetes platforms at scale.',
      };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Apply · Staff Platform Engineer — Acme Cloud</title>
        <script type="application/ld+json">${JSON.stringify(ld)}</script></head>
        <body><main>
          <h1>Apply · Staff Platform Engineer</h1>
          <p>Acme Cloud · Remote (US)</p>
          <form id="application-form" aria-label="Apply for this job" method="POST" action="/apply/submitted">
            <label for="first_name">First Name *</label><input id="first_name" name="first_name" autocomplete="given-name" required><br>
            <label for="last_name">Last Name *</label><input id="last_name" name="last_name" autocomplete="family-name" required><br>
            <label for="email">Email *</label><input id="email" name="email" type="email" autocomplete="email" required><br>
            <label for="phone">Phone</label><input id="phone" name="phone" type="tel" autocomplete="tel"><br>
            <label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin" type="url"><br>
            <label for="resume_upload">Resume / CV *</label><input id="resume_upload" name="resume" type="file" accept=".pdf,.docx" required><br>
            <label for="why_acme">Why do you want to work at Acme Cloud? *</label><textarea id="why_acme" name="why_acme" required></textarea><br>
            <button type="submit">Submit Application</button>
          </form>
        </main></body></html>`);
      return;
    }

    if (p.startsWith('/api/extension/v1/')) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${VALID_TOKEN}`) {
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      if (p === '/api/extension/v1/bootstrap') {
        return sendJson(res, 200, {
          user: { id: 'u-live-1', email: 'jordan@example.com', displayName: 'Jordan Rivera' },
          scopes: ['applications:read', 'applications:write', 'vault:read', 'mail:read'],
          capabilities: ['portal-credentials', 'inbox-threads'],
          applyInboxAddress: 'jordan.rivera@careers.linearbits.com',
          profile: {
            fullName: 'Jordan Rivera',
            firstName: 'Jordan',
            lastName: 'Rivera',
            email: 'jordan.rivera@careers.linearbits.com',
            phone: '+1 555-019-2834',
            location: 'Austin, TX',
            linkedinUrl: 'https://linkedin.com/in/jordan-rivera',
          },
          answers: [
            {
              id: 'ans-why',
              question: 'Why do you want to work at Acme Cloud?',
              answer: 'I love building resilient Go distributed systems and storage platforms.',
            },
          ],
          activeResumeId: db.activeResumeId,
          counts: { total: db.applications.length },
          weeklyGoal: 10,
        });
      }
      if (p === '/api/extension/v1/resumes') {
        return sendJson(res, 200, {
          items: db.resumes,
          activeResumeId: db.activeResumeId,
          activeResumeVariantId: '',
        });
      }
      if (p === '/api/extension/v1/resumes/recommend') {
        return sendJson(res, 200, {
          recommendedResumeId: 'res-backend::var-acme',
          recommendations: [
            { resumeId: 'res-backend::var-acme', title: 'Acme Distributed Variant', roleName: 'Staff Platform', score: 94 },
          ],
        });
      }
      const fileMatch = p.match(/^\/api\/extension\/v1\/resumes\/([^/]+)\/file$/);
      if (fileMatch) {
        const resId = decodeURIComponent(fileMatch[1]);
        const variantId = url.searchParams.get('variantId') || '';
        const filename = variantId === 'var-acme'
          ? 'Jordan_Rivera_Acme_Distributed_Variant.pdf'
          : `Jordan_Rivera_${resId}.pdf`;
        db.downloadedFiles.push({ resId, variantId, filename, format: url.searchParams.get('format') || 'pdf' });
        const pdf = Buffer.from(`%PDF-1.4\n% ${filename}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(pdf);
        return;
      }
      if (p === '/api/extension/v1/applications/status') {
        const body = await readJson(req);
        const match = db.applications.find((a) => a.canonicalUrl === body.url || a.sourceUrl === body.url);
        return sendJson(res, 200, match ? { tracked: true, status: match.status, application: match, notes: match.notes || '', tags: [], updatedAt: match.updatedAt } : { tracked: false });
      }
      if (p === '/api/extension/v1/applications/batch-status') {
        return sendJson(res, 200, { matches: {} });
      }
      if (p === '/api/extension/v1/applications/by-url' && req.method === 'PUT') {
        const body = await readJson(req);
        const existing = db.applications.find((a) => a.canonicalUrl === body.canonicalUrl);
        const app = {
          id: existing?.id || `app-live-${db.applications.length + 1}`,
          jobTitle: body.title,
          jobCompany: body.company,
          sourceUrl: body.url,
          canonicalUrl: body.canonicalUrl,
          applyUrl: body.applyUrl || body.url,
          status: body.status,
          appliedAt: body.appliedAt || new Date().toISOString(),
          resumeId: body.resumeId || '',
          resumeVariantId: body.resumeVariantId || '',
          nextFollowUpAt: body.nextFollowUpAt || '',
          nextAction: body.nextAction || '',
          notes: body.notes || '',
          updatedAt: new Date().toISOString(),
        };
        if (existing) Object.assign(existing, app);
        else db.applications.push(app);
        return sendJson(res, 200, { status: app.status, application: app, created: !existing });
      }
      if (p === '/api/extension/v1/applications') {
        return sendJson(res, 200, { applications: db.applications, total: db.applications.length });
      }
      if (p === '/api/extension/v1/follow-ups') {
        return sendJson(res, 200, { items: [], total: 0 });
      }
      if (p === '/api/extension/v1/follow-ups/history') {
        const upcoming = db.applications
          .filter((a) => a.nextFollowUpAt)
          .map((a) => ({ targetType: 'application', applicationId: a.id, jobTitle: a.jobTitle, company: a.jobCompany, dueAt: a.nextFollowUpAt }));
        return sendJson(res, 200, { upcoming, history: [] });
      }
      if (p === '/api/extension/v1/credentials') {
        return sendJson(res, 200, {
          identity: {
            email: 'jordan.rivera@careers.linearbits.com',
            username: 'jordan.r42',
            inboxStatus: 'active',
            secretsReady: true,
            hasCustomPassword: true,
            sharedPasswordWeak: false,
          },
          siteKey: 'generic:127.0.0.1',
          siteLabel: 'Acme Cloud',
          portalUrl: `${baseUrl}/apply/staff-platform`,
          portalAccount: null,
          accountsCount: 0,
        });
      }
      if (p === '/api/extension/v1/inbox/summary') {
        return sendJson(res, 200, {
          address: 'jordan.rivera@careers.linearbits.com',
          unreadCount: 1,
          verification: db.verification,
        });
      }
      if (p === '/api/extension/v1/answers/suggest') {
        return sendJson(res, 200, {
          answer: 'I love building resilient Go distributed systems and storage platforms.',
          source: 'library',
        });
      }
      if (p === '/api/extension/v1/catalog/match') {
        return sendJson(res, 200, { matched: false, confidence: 'none' });
      }
      if (p === '/api/extension/v1/daily-plan') {
        return sendJson(res, 200, { sprint: null, items: [] });
      }
      if (p === '/api/extension/v1/intel') {
        return sendJson(res, 200, { salary: null, company: null, relatedApplications: [] });
      }
      return sendJson(res, 200, { ok: true });
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, VALID_TOKEN, db };
}

async function capture(cdp, sessionId, filename) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  await writeFile(path.join(screenshotDir, filename), Buffer.from(data, 'base64'));
}

async function main() {
  const testDir = await mkdtemp(path.join(os.tmpdir(), 'lj-sidepanel-e2e-'));
  const buildDir = path.join(testDir, 'dist');
  const distChrome = path.join(buildDir, 'chrome');
  const buildRes = spawnSync(
    process.execPath,
    [path.join(root, 'scripts/build.mjs'), '--out-dir', buildDir],
    {
      stdio: 'inherit',
      env: { ...process.env, JOB_COMPANION_WORKSPACE_ORIGIN: '', JOB_COMPANION_DEV_ORIGINS: '1' },
    },
  );
  assert.equal(buildRes.status, 0, 'build.mjs failed');
  const manifestPath = path.join(distChrome, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions.push('http://127.0.0.1/*');
  await writeFile(manifestPath, JSON.stringify(manifest));

  const live = await startLiveServer();
  const chromeBin = await findChromeBinary();
  const userDataDir = path.join(testDir, 'profile');
  await mkdir(userDataDir);

  const chromeProc = spawn(
    chromeBin,
    [
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-default-apps',
      '--disable-popup-blocking',
      '--disable-background-timer-throttling',
      '--headless=new',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] },
  );

  try {
    const cdp = new CdpPipeClient(chromeProc);
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: distChrome });
    assert.ok(extensionId, 'extensionId missing');
    console.log(`1. Loaded extension ${extensionId}`);

    const swTarget = await waitFor(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'service_worker' && t.url === `chrome-extension://${extensionId}/background.bundle.js`);
    }, { label: 'service worker' });
    const { sessionId: sw } = await cdp.send('Target.attachToTarget', { targetId: swTarget.targetId, flatten: true });
    await cdp.send('Runtime.enable', {}, sw);
    await waitFor(
      () => cdp.evalInSession(sw, 'Boolean(globalThis.chrome?.storage?.local)'),
      { label: 'extension storage API ready' },
    );

    // Seed settings directly via extension API (paired to live local server).
    await cdp.evalInSession(sw, `(async () => {
      await chrome.storage.local.set({
        linearJobSettings: {
          apiBase: ${JSON.stringify(live.baseUrl)},
          appBase: ${JSON.stringify(live.baseUrl + '/jobs')},
          connectionToken: ${JSON.stringify(live.VALID_TOKEN)},
          connected: true
        }
      });
      return true;
    })()`);

    // Open the real Apply page in a Chrome tab and keep it focused.
    const { targetId: jobTabTargetId } = await cdp.send('Target.createTarget', { url: `${live.baseUrl}/apply/staff-platform` });
    const { sessionId: jobTab } = await cdp.send('Target.attachToTarget', { targetId: jobTabTargetId, flatten: true });
    await cdp.send('Page.enable', {}, jobTab);
    await cdp.send('Runtime.enable', {}, jobTab);
    await waitFor(
      () => cdp.evalInSession(jobTab, `document.readyState === 'complete' && Boolean(document.querySelector('#resume_upload'))`),
      { label: 'apply form loaded' },
    );
    console.log('2. Opened live employer application form tab');

    // Open Job Companion Side Panel HTML (popup.html) in a narrow right-hand side-panel viewport (420x860).
    const { targetId: panelTargetId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extensionId}/popup.html`,
    });
    const { sessionId: panel } = await cdp.send('Target.attachToTarget', { targetId: panelTargetId, flatten: true });
    await cdp.send('Page.enable', {}, panel);
    await cdp.send('Runtime.enable', {}, panel);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 2, mobile: false }, panel);
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error' || params.type === 'warning') {
        console.log('[chrome]', params.type, (params.args || []).map((a) => a.value || a.description).join(' '));
      }
    });
    cdp.on('Runtime.exceptionThrown', (params) => {
      console.log('[chrome exception]', params.exceptionDetails?.exception?.description || params.exceptionDetails?.text);
    });
    await waitFor(() => cdp.evalInSession(panel, `document.readyState === 'complete' && Boolean(globalThis.__applyStudio)`), { label: 'side panel scripts ready' });

    // Point active tab lookup to the employer Apply tab (since popup.html itself is open as a target).
    await cdp.evalInSession(sw, `(() => {
      const origQuery = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (q) => {
        if (q && q.active) {
          const all = await origQuery({});
          const match = all.find((t) => t.url && t.url.includes('/apply/staff-platform'));
          if (match) return [match];
        }
        return origQuery(q);
      };
    })()`);

    // Test "Always open in Side Panel" preference.
    const spBehavior = await cdp.evalInSession(panel, `(async () => {
      const btn = document.getElementById('sidePanelDefaultToggle');
      btn.click();
      await new Promise((r) => setTimeout(r, 350));
      const b = await chrome.sidePanel.getPanelBehavior();
      const status = document.getElementById('status')?.textContent || '';
      return { checked: btn.getAttribute('aria-checked'), openPanelOnActionClick: b.openPanelOnActionClick, status };
    })()`, { userGesture: true });
    console.log('   spBehavior =', spBehavior);
    assert.equal(spBehavior.checked, 'true');
    assert.equal(spBehavior.openPanelOnActionClick, true);
    console.log('3. Verified right-hand Side Panel default behavior toggle');

    // Switch to Apply tab and trigger inspect so Apply Studio loads real resumes from the live server.
    await cdp.evalInSession(panel, `(() => {
      document.getElementById('tab-apply').click();
      document.getElementById('rescan').click();
    })()`, { userGesture: true });

    await waitFor(
      () => cdp.evalInSession(panel, `document.querySelectorAll('#applyResumeChips .resume-chip').length === 5`),
      { label: '5 resume versions rendered in Apply Studio' },
    );
    console.log('4. Verified all 5 résumé versions (3 base + 2 tailored variants) render beside Smart Fill & Attach');

    // Verify search filter narrows chips.
    const filteredCount = await cdp.evalInSession(panel, `(() => {
      const s = document.getElementById('applyResumeSearch');
      s.value = 'machine';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      const n = document.querySelectorAll('#applyResumeChips .resume-chip').length;
      s.value = '';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      return n;
    })()`);
    assert.equal(filteredCount, 1);

    // Pick the tailored Acme Distributed Variant chip.
    const chosenHint = await cdp.evalInSession(panel, `(() => {
      const chip = Array.from(document.querySelectorAll('#applyResumeChips .resume-chip'))
        .find((el) => el.dataset.value === 'res-backend::var-acme');
      chip.click();
      return document.getElementById('smartFillResumeHint').textContent;
    })()`, { userGesture: true });
    assert.match(chosenHint, /Acme Distributed Variant/);
    await capture(cdp, panel, 'sidepanel-before-fill.png');

    // Click Smart Fill & Attach!
    await cdp.evalInSession(panel, `document.getElementById('smartFillAttachBtn').click()`, { userGesture: true });
    await waitFor(
      () => cdp.evalInSession(jobTab, `document.getElementById('resume_upload').files.length === 1`),
      { timeoutMs: 12_000, label: 'resume PDF attached to live file input' },
    );
    const formState = await cdp.evalInSession(jobTab, `({
      firstName: document.getElementById('first_name').value,
      lastName: document.getElementById('last_name').value,
      email: document.getElementById('email').value,
      phone: document.getElementById('phone').value,
      linkedin: document.getElementById('linkedin').value,
      resumeFileName: document.getElementById('resume_upload').files[0]?.name || '',
      resumeFileSize: document.getElementById('resume_upload').files[0]?.size || 0,
    })`);
    assert.equal(formState.firstName, 'Jordan');
    assert.equal(formState.lastName, 'Rivera');
    assert.equal(formState.email, 'jordan.rivera@careers.linearbits.com');
    assert.equal(formState.resumeFileName, 'Jordan_Rivera_Acme_Distributed_Variant.pdf');
    assert.ok(formState.resumeFileSize > 20, 'attached PDF has real bytes');
    console.log('5. Verified real Chrome form fill + tailored résumé PDF attachment:', formState);

    await sleep(300);
    await capture(cdp, panel, 'sidepanel-after-fill.png');

    // Verify attached pill updated in Side Panel.
    const attachedPill = await cdp.evalInSession(panel, `document.getElementById('applyResumeAttachedPill').textContent`);
    assert.match(attachedPill, /Acme Distributed Variant/);

    // Click "Applied + Follow up 3d" and verify live server persistence!
    await cdp.evalInSession(panel, `document.getElementById('markAppliedFollow3dBtn').click()`, { userGesture: true });
    await waitFor(() => live.db.applications.length === 1 && live.db.applications[0].status === 'applied', {
      label: 'application persisted as applied to LinearJob API',
    });
    const saved = live.db.applications[0];
    assert.equal(saved.jobTitle, 'Staff Platform Engineer');
    assert.equal(saved.jobCompany, 'Acme Cloud');
    assert.equal(saved.canonicalUrl, `${live.baseUrl}/apply/staff-platform`);
    assert.equal(saved.resumeId, 'res-backend');
    assert.equal(saved.resumeVariantId, 'var-acme');
    assert.ok(saved.appliedAt && saved.appliedAt.startsWith(new Date().toISOString().slice(0, 10)));
    assert.ok(saved.nextFollowUpAt, 'nextFollowUpAt must be persisted');
    assert.match(saved.nextAction, /Follow up 3 days/);
    console.log('6. Verified LinearJob server recorded:', saved);

    await waitFor(
      () => cdp.evalInSession(panel, `!document.getElementById('quickAppliedCard').hidden`),
      { label: 'applied confirmation card visible' },
    );
    const appliedSummary = await cdp.evalInSession(panel, `document.getElementById('quickAppliedSummary').textContent`);
    assert.match(appliedSummary, /Applied/);
    assert.match(appliedSummary, /Follow up/);
    assert.match(appliedSummary, /Acme Distributed/);
    await cdp.evalInSession(panel, `document.getElementById('quickAppliedCard').scrollIntoView({ block: 'center' })`);
    await sleep(200);
    await capture(cdp, panel, 'sidepanel-applied.png');

    // Verify portal credentials and Apply codes & address in the Side Panel.
    await waitFor(
      () => cdp.evalInSession(panel, `document.getElementById('portalEmailText').textContent.includes('jordan.rivera@careers.linearbits.com')`),
      { label: 'portal email visible' },
    );
    await cdp.evalInSession(panel, `document.getElementById('inboxPanel').open = true`);
    await waitFor(
      () => cdp.evalInSession(panel, `document.querySelectorAll('#inboxItemsList .list-row').length === 1`),
      { label: 'verification message visible' },
    );
    const inboxState = await cdp.evalInSession(panel, `({
      address: document.getElementById('inboxAddressText').textContent,
      unread: document.getElementById('inboxUnreadBadge').textContent,
      code: document.querySelector('#inboxItemsList .code-chip').textContent,
      actions: Array.from(document.querySelectorAll('#inboxItemsList button'), button => button.textContent),
      openInbox: document.getElementById('inboxOpenWebBtn').textContent,
    })`);
    assert.equal(inboxState.address, 'jordan.rivera@careers.linearbits.com');
    assert.equal(inboxState.unread, '1 unread');
    assert.equal(inboxState.code, '123456');
    assert.deepEqual(inboxState.actions, ['Copy code', 'Verify']);
    assert.equal(inboxState.openInbox, 'Open inbox');
    console.log('7. Verified portal login card and Apply codes & address in Chrome!');
    console.log('LIVE_SIDEPANEL_APPLY_E2E_PASS');
  } catch (err) {
    console.error('E2E_FAILURE:', err);
    process.exitCode = 1;
  } finally {
    chromeProc.kill('SIGTERM');
    await sleep(300);
    live.server.close();
    await rm(testDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
