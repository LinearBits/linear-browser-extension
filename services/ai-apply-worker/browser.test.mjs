import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { startWorker } from './worker.mjs';

test('real Chromium pauses on review and resumes later work after delivering the pending report', { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'apply-worker-browser-'));
  const finishes = [];
  const events = [];
  let claims = 0;
  let offeredJobs = 2;
  let submissions = 0;
  let rejectHandoffFinish = true;
  let rejectedReports = 0;
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-subj', '/CN=localhost', '-days', '1'], { stdio: 'ignore' });
  const employer = createHttpsServer({ key: await readFile(join(dir, 'key.pem')), cert: await readFile(join(dir, 'cert.pem')) }, (req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url.startsWith('/done')) {
      submissions++;
      return res.end('<h1>Thank you for applying</h1><p>Your application has been submitted.</p>');
    }
    res.end(req.url === '/captcha'
      ? '<h1>Application</h1><div class="g-recaptcha" style="width:300px;height:80px">Please verify you are human</div>'
      : '<h1>Application</h1><form action="/done"><label>Full name<input name="name" required></label><label>Email<input name="email" type="email" required></label><button type="submit">Submit application</button></form>');
  });
  await new Promise((resolve) => employer.listen(0, '127.0.0.1', resolve));
  const employerBase = `https://127.0.0.1:${employer.address().port}`;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(req.headers.authorization, 'Bearer ljx_fixture');
    res.setHeader('Content-Type', 'application/json');
    const send = (value) => res.end(JSON.stringify(value));
    if (req.url.endsWith('/status')) {
      return send({ enabled: true, entitled: true, queued: offeredJobs - claims });
    }
    if (req.url.endsWith('/claim')) {
      claims++;
      const applyUrl = `${employerBase}/${claims === 2 ? 'captcha' : 'apply'}`;
      return send({
        run: { id: `run-${claims}`, applyUrl, atsProvider: 'generic' },
        packet: {
          job: { title: 'Test Engineer', company: 'Fixture', applyUrl },
          profile: { fullName: 'Fixture Applicant', email: 'fixture@example.invalid' },
          policy: { maxPages: 4, acceptRequiredConsents: false },
        },
      });
    }
    if (req.url.endsWith('/events')) events.push(JSON.parse(body));
    if (req.url.endsWith('/finish')) {
      const report = JSON.parse(body);
      if (report.outcome === 'needs_user' && rejectHandoffFinish) {
        rejectedReports++;
        res.statusCode = 503;
        return send({ error: 'Fixture unavailable' });
      }
      finishes.push(report);
    }
    return send({});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const apiBase = `http://127.0.0.1:${server.address().port}`;
  const fixtureChromium = {
    launchPersistentContext: (profile, options) => chromium.launchPersistentContext(profile, {
      ...options,
      proxy: { ...options.proxy, bypass: `${options.proxy.bypass},${new URL(employerBase).host}` },
      args: [...options.args, '--ignore-certificate-errors'],
    }),
  };
  let worker;
  try {
    const tokenFile = join(dir, 'token');
    await writeFile(tokenFile, 'ljx_fixture', { mode: 0o600 });
    const config = { tokenFile, profileDir: join(dir, 'profile'), apiBase, appBase: apiBase + '/jobs', headed: false };
    worker = await startWorker(config, fixtureChromium);
    let state = await worker.control('tick');
    assert.equal(state.outcome, 'submitted', JSON.stringify({ finishes, events }));
    assert.equal(claims, 1);
    assert.equal(submissions, 1);
    state = await worker.control('tick');
    assert.equal(state.outcome, 'needs_user');
    assert.equal(state.halted, true);
    assert.equal(rejectedReports, 3);
    offeredJobs = 3;
    await worker.control('tick');
    assert.equal(claims, 2);
    assert.equal(rejectedReports, 3, 'an automatic tick does not retry a halted report');
    assert.deepEqual(finishes.map((item) => item.outcome), ['submitted']);
    assert.ok(finishes[0].confirmationUrl);
    const sw = worker.context.serviceWorkers()[0];
    const local = await sw.evaluate(() => chrome.storage.local.get(null));
    assert.ok(!JSON.stringify(local).includes('ljx_fixture'));
    await worker.context.close();
    worker = await startWorker(config, fixtureChromium);
    state = await worker.control('tick');
    assert.equal(state.halted, true);
    assert.equal(claims, 2, 'a restart must preserve the human-review pause');

    state = await worker.control('resume');
    assert.equal(state.halted, true, 'an undelivered report still blocks claims after review');
    assert.equal(rejectedReports, 6);
    assert.equal(claims, 2);

    rejectHandoffFinish = false;
    offeredJobs = 2;
    state = await worker.control('resume');
    assert.equal(state.halted, false, 'review stays acknowledged even when there is no new work');
    assert.equal(state.outcome, 'needs_user', 'resume preserves the previous application outcome');
    assert.equal(claims, 2);
    assert.deepEqual(finishes.map((item) => item.outcome), ['submitted', 'needs_user']);
    await worker.context.close();

    offeredJobs = 3;
    worker = await startWorker(config, fixtureChromium);
    state = await worker.control('tick');
    assert.equal(state.outcome, 'submitted');
    assert.equal(state.halted, false);
    assert.equal(claims, 3, 'the worker claims only the newly offered application after restart');
    assert.equal(submissions, 2);
    offeredJobs = 4;
    await worker.control('stop');
    state = await worker.control('tick');
    assert.equal(state.enabled, false);
    assert.equal(claims, 3, 'a late tick must not claim an application after stopping');
  } finally {
    await worker?.context.close();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => employer.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
