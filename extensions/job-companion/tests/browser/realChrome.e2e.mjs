import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFieldEngineE2E, startFieldEngineSite } from './fieldEngineFixtures.mjs';
import { CdpPipeClient, findChromeBinary, sleep, waitFor } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { version: manifestVersion } = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const screenshotDir = process.env.LJ_SCREENSHOT_DIR || '';

async function startAiApplySite(tempDir) {
  const configPath = path.join(tempDir, 'fixture-cert.cnf');
  const keyPath = path.join(tempDir, 'fixture-key.pem');
  const certPath = path.join(tempDir, 'fixture-cert.pem');
  await writeFile(configPath, `[req]
prompt = no
distinguished_name = name
x509_extensions = extensions
[name]
CN = localhost
[extensions]
subjectAltName = IP:127.0.0.1,DNS:localhost
`);
  const certificate = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1',
    '-keyout', keyPath, '-out', certPath, '-config', configPath,
  ], { encoding: 'utf8' });
  assert.equal(certificate.status, 0, `Could not create local HTTPS fixture: ${certificate.stderr}`);

  const state = { submitted: null, submissionCount: 0, registration: null, logins: [], gatedSubmitted: null };
  const server = https.createServer({
    key: await readFile(keyPath),
    cert: await readFile(certPath),
  }, async (req, res) => {
    if (req.method === 'GET' && req.url === '/acme/jobs/4012345') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><title>Platform Engineer at Acme</title><body>
        <main><h1>Platform Engineer</h1>
          <form id="application-form" aria-label="Apply for this job" method="POST" action="/acme/jobs/4012345/applications">
            <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
            <label for="last_name">Last Name *</label><input id="last_name" name="last_name" required>
            <label for="email">Email *</label><input id="email" name="email" type="email" required>
            <label for="emailExperience">Have you worked on email address validation?</label><textarea id="emailExperience" name="emailExperience"></textarea>
            <label for="why">Why do you want to work at Acme? *</label><textarea id="why" name="why" required></textarea>
            <button type="submit">Submit Application</button>
          </form>
        </main></body></html>`);
      return;
    }
    // A job that needs a candidate account first, like Taleo or SuccessFactors:
    // the sign-up form asks for a username as well as the email.
    if (req.method === 'GET' && req.url === '/acme/jobs/4012346') {
      const signedIn = /(?:^|;\s*)acme_session=1/.test(req.headers.cookie || '');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (!signedIn && state.registration) {
        // After sign-up the site asks the candidate to sign in with the username.
        res.end(`<!doctype html><html lang="en"><title>Sign in · Acme Careers</title><body>
          <main><h1>Sign in</h1>
            <form method="POST" action="/acme/account/login">
              <label for="login_user">User Name</label><input id="login_user" name="username">
              <label for="login_password">Password</label><input id="login_password" name="password" type="password">
              <button type="submit">Sign In</button>
            </form>
          </main></body></html>`);
        return;
      }
      res.end(signedIn
        ? `<!doctype html><html lang="en"><title>Data Engineer at Acme</title><body>
          <main><h1>Data Engineer</h1>
            <form id="application-form" aria-label="Apply for this job" method="POST" action="/acme/jobs/4012346/applications">
              <label for="first_name">First Name *</label><input id="first_name" name="first_name" required>
              <label for="last_name">Last Name *</label><input id="last_name" name="last_name" required>
              <label for="email">Email *</label><input id="email" name="email" type="email" required>
              <button type="submit">Submit Application</button>
            </form>
          </main></body></html>`
        : `<!doctype html><html lang="en"><title>Create an account · Acme Careers</title><body>
          <main><h1>Create an account to apply</h1>
            <form method="POST" action="/acme/account/register">
              <label for="username">User Name *</label><input id="username" name="username" required>
              <label for="reg_email">Email Address *</label><input id="reg_email" name="email" type="email" required>
              <label for="reg_email2">Re-enter Email Address *</label><input id="reg_email2" name="email2" type="email" required>
              <label for="password">Password *</label><input id="password" name="password" type="password" required>
              <label for="password2">Confirm Password *</label><input id="password2" name="password2" type="password" required>
              <button type="submit">Create Account</button>
            </form>
          </main></body></html>`);
      return;
    }
    if (req.method === 'POST' && req.url === '/acme/account/register') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      state.registration = Object.fromEntries(new URLSearchParams(raw));
      res.writeHead(303, { Location: '/acme/jobs/4012346' });
      res.end();
      return;
    }
    if (req.method === 'POST' && req.url === '/acme/account/login') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const login = Object.fromEntries(new URLSearchParams(raw));
      const ok = Boolean(state.registration) && login.username === state.registration.username && login.password === state.registration.password;
      state.logins.push({ username: login.username, ok });
      res.writeHead(303, ok
        ? { Location: '/acme/jobs/4012346', 'Set-Cookie': 'acme_session=1; Path=/; Secure; SameSite=Lax' }
        : { Location: '/acme/jobs/4012346' });
      res.end();
      return;
    }
    if (req.method === 'POST' && req.url === '/acme/jobs/4012346/applications') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      state.gatedSubmitted = Object.fromEntries(new URLSearchParams(raw));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="en"><title>Thank you</title><body><h1>Thank you for applying.</h1><p>Your application to Acme has been received.</p></body></html>');
      return;
    }
    if (req.method === 'POST' && req.url === '/acme/jobs/4012345/applications') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const fields = new URLSearchParams(raw);
      state.submitted = Object.fromEntries(fields);
      state.submissionCount += 1;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="en"><title>Thank you</title><body><h1>Thank you for applying.</h1><p>Your application to Acme has been received.</p></body></html>');
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `https://127.0.0.1:${server.address().port}`;
  return { server, state, url: `${origin}/acme/jobs/4012345`, gatedUrl: `${origin}/acme/jobs/4012346` };
}

/**
 * Starts a stateful local LinearBits web + `/api/extension/v1/*` + realistic ATS job/feed server.
 */
async function startFixtureServer() {
  const VALID_TOKEN = 'ljx_e2e_live_companion_token';
  const staleDate = new Date(Date.now() - 78 * 86_400_000).toISOString().slice(0, 10);

  const state = {
    activeResumeId: 'res-systems',
    resumes: [
      {
        id: 'res-systems',
        title: 'Staff Distributed Systems Resume',
        targetRole: 'Staff Backend Engineer',
        isDefault: true,
        updatedAt: '2026-11-10T12:00:00Z',
      },
      {
        id: 'res-fullstack',
        title: 'Product & TypeScript Resume',
        targetRole: 'Senior Full-Stack Engineer',
        isDefault: false,
        updatedAt: '2026-11-05T12:00:00Z',
      },
    ],
    applications: [
      {
        id: 'app-existing-1',
        jobTitle: 'Principal Go Engineer',
        jobCompany: 'Northstar Cloud',
        capturedLocation: 'Remote',
        status: 'applied',
        sourceUrl: '', // populated once port is bound
        canonicalUrl: '',
        notes: 'Referred by Alex',
        updatedAt: '2026-11-09T10:00:00Z',
      },
    ],
    answers: [
      {
        id: 'ans-1',
        question: 'Why do you want to join',
        answer:
          'I thrive on building resilient distributed storage and high-throughput Go services with measurable latency wins.',
        category: 'motivation',
      },
    ],
    coverLetters: [],
    contacts: [],
    apiCalls: [],
    aiApply: { queued: 2, packet: null, events: [], answers: [], accounts: [], finish: null, failSubmitEvent: false, failedSubmitEvents: 0 },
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
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key, X-AI-Apply-Runner-Id',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key, X-AI-Apply-Runner-Id',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', baseUrl);
    const pathname = url.pathname;

    // --- 1. LinearBits Web App Pairing Page (F1) ----------------------------
    if (pathname === '/jobs' || pathname.startsWith('/jobs/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Linear Jobs — Companion Bridge</title></head>
  <body>
    <h1>Linear Jobs Workspace</h1>
    <div id="bridgeStatus">idle</div>
    <script>
      window.__bridgeReplies = [];
      window.addEventListener('message', (event) => {
        if (event.source !== window) return;
        if (
          event.data &&
          event.data.channel === 'linear-job-companion' &&
          event.data.source === 'linearbits-extension'
        ) {
          window.__bridgeReplies.push(event.data);
        }
      });
      window.sendBridgeRequest = (type, payload = {}) => {
        const requestId = 'req-' + Math.random().toString(36).slice(2, 9);
        window.postMessage(
          {
            channel: 'linear-job-companion',
            source: 'linearbits-web',
            type,
            requestId,
            payload,
          },
          window.location.origin,
        );
        return requestId;
      };
    </script>
  </body>
</html>`);
      return;
    }

    // --- 2. Realistic Job Posting + Application Form Page -------------------
    if (pathname === '/careers/staff-systems-engineer') {
      const postingJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'JobPosting',
        title: 'Staff Distributed Systems Engineer',
        datePosted: staleDate,
        validThrough: '2027-02-15',
        employmentType: 'FULL_TIME',
        jobLocationType: 'TELECOMMUTE',
        hiringOrganization: {
          '@type': 'Organization',
          name: 'Northstar Cloud',
          sameAs: 'https://northstar.example.com',
        },
        jobLocation: {
          '@type': 'Place',
          address: { addressLocality: 'San Francisco', addressRegion: 'CA', addressCountry: 'US' },
        },
        description: [
          'Northstar Cloud is building next-generation consensus and storage infrastructure.',
          'We maintain an evergreen talent pool for future openings across our core platform org.',
          'Requirements: 7+ years building production systems in Go, Kubernetes, PostgreSQL, Kafka, TypeScript, and System Design.',
          'Policy notice: Candidates must be a U.S. Citizen. We are unable to sponsor visas (no H-1B sponsorship) at this time.',
          'Relocation assistance provided for hybrid teammates.',
          'Questions? Reach Hiring Manager Elena Rostova at elena.rostova@northstar.example.com.',
        ].join(' '),
      };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Staff Distributed Systems Engineer — Northstar Cloud</title>
    <script type="application/ld+json">${JSON.stringify(postingJsonLd)}</script>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 820px; margin: 32px auto; padding: 0 20px; color: #0f172a; line-height: 1.55; }
      .jd-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 24px; }
      form { border: 1px solid #cbd5e1; border-radius: 12px; padding: 20px; display: grid; gap: 12px; background: #f8fafc; }
      label { display: grid; gap: 4px; font-weight: 600; font-size: 14px; }
      input, textarea, select { padding: 8px 10px; border: 1px solid #94a3b8; border-radius: 6px; font-size: 14px; }
    </style>
  </head>
  <body>
    <article class="jd-card">
      <h1>Staff Distributed Systems Engineer</h1>
      <p class="company">Northstar Cloud · San Francisco, CA (Remote Eligible)</p>
      <p>Northstar Cloud is building next-generation consensus and distributed storage infrastructure. We maintain an evergreen talent pool for future openings across our core platform engineering group.</p>
      <h2>What You Will Build &amp; Need</h2>
      <ul>
        <li>7+ years designing fault-tolerant services in Go, TypeScript, PostgreSQL, Redis, Kafka, and Kubernetes.</li>
        <li>Deep fluency in distributed systems, graph routing, dynamic concurrency control, and system design.</li>
        <li>We are unable to sponsor visas at this time and U.S. Citizenship is required for federal enclaves. Relocation assistance provided.</li>
      </ul>
      <p>Hiring team: <a href="mailto:elena.rostova@northstar.example.com">Elena Rostova</a> · <a href="https://www.linkedin.com/in/elena-rostova-cloud">Elena Rostova (VP Engineering)</a></p>
    </article>

    <form id="application_form" action="/apply-submit" method="post">
      <h2>Apply for this Job</h2>
      <label for="first_name">First Name *
        <input id="first_name" name="first_name" autocomplete="given-name" required />
      </label>
      <label for="last_name">Last Name *
        <input id="last_name" name="last_name" autocomplete="family-name" required />
      </label>
      <label for="email">Email *
        <input id="email" name="email" type="email" autocomplete="email" required />
      </label>
      <label for="phone">Phone
        <input id="phone" name="phone" type="tel" autocomplete="tel" />
      </label>
      <label for="linkedin_url">LinkedIn Profile
        <input id="linkedin_url" name="linkedin" placeholder="https://linkedin.com/in/..." />
      </label>
      <label for="why_company">Why do you want to join Northstar Cloud?
        <textarea id="why_company" name="why_company" rows="4" placeholder="Share your motivation..."></textarea>
      </label>
      <label for="resume_upload">Resume / CV *
        <input id="resume_upload" name="resume" type="file" />
      </label>
      <button type="submit">Submit Application</button>
    </form>
  </body>
</html>`);
      return;
    }

    // --- 3. Multi-Card Job Board Feed Page (F12) ----------------------------
    if (pathname === '/feed/jobs') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Engineering Roles Feed</title></head>
  <body>
    <h1>Open Engineering Jobs</h1>
    <ul class="jobs-list">
      <li class="job-card-container">
        <h2><a href="${baseUrl}/jobs/opening/principal-go-engineer">Principal Go Engineer</a></h2>
        <span class="company">Northstar Cloud</span>
        <span class="location">Remote</span>
      </li>
      <li class="job-card-container">
        <h2><a href="${baseUrl}/jobs/opening/staff-systems-engineer">Staff Distributed Systems Engineer</a></h2>
        <span class="company">Northstar Cloud</span>
        <span class="location">San Francisco, CA</span>
      </li>
      <li class="job-card-container">
        <h2><a href="${baseUrl}/jobs/opening/rust-storage-lead">Rust Storage Tech Lead</a></h2>
        <span class="company"> Oxide-Style Infra</span>
        <span class="location">Remote</span>
      </li>
    </ul>
  </body>
</html>`);
      return;
    }

    // --- 4. Extension v1 API (`/api/extension/v1/*`) ------------------------
    if (pathname.startsWith('/api/extension/v1/')) {
      const sub = pathname.slice('/api/extension/v1'.length);
      state.apiCalls.push({ method: req.method, path: sub });
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${VALID_TOKEN}`) {
        sendJson(res, 401, { error: 'Unauthorized extension token' });
        return;
      }

      if (req.method === 'POST' && sub === '/catalog/match') {
        sendJson(res, 200, {
          matched: true, confidence: 'exact', matchedBy: 'url',
          job: { id: 'fixture-role', origin: 'public_catalog', title: 'Staff Distributed Systems Engineer', company: 'Northstar Cloud', source: 'greenhouse', status: 'active', lastSeenAt: new Date().toISOString(), applyUrl: `http://127.0.0.1:${server.address().port}/careers/staff-systems-engineer` },
          company: { name: 'Northstar Cloud', openRoles: 12 }, candidates: [], companyRoles: [],
        });
        return;
      }
      if (req.method === 'GET' && sub === '/bootstrap') {
        sendJson(res, 200, {
          apiVersion: '2026-11-11',
          connected: true,
          accountEmail: 'ada@linearbits.example.com',
          profile: {
            profileId: 'ada-profile',
            fullName: 'Ada Lovelace',
            email: 'ada@linearbits.example.com',
            phone: '+1-415-555-0199',
            location: 'San Francisco, CA',
            linkedinUrl: 'https://www.linkedin.com/in/adalovelace',
            githubUrl: 'https://github.com/adalovelace',
            portfolioUrl: 'https://adalovelace.dev',
            workAuthorized: true,
            needsSponsorship: true,
          },
          profileSummary: {
            fullName: 'Ada Lovelace',
            headline: 'Staff Distributed Systems Engineer',
            skills: ['Go', 'PostgreSQL', 'TypeScript', 'System Design'],
            requiresSponsorship: true,
          },
          answers: state.answers,
          resumes: state.resumes,
          activeResumeId: state.activeResumeId,
          pipelineCounts: { saved: 1, applied: 1, interviewing: 0 },
          inboxSummary: {
            address: 'ada.apply@inbox.linearbits.com',
            unreadCount: 2,
          },
        });
        return;
      }

      if (req.method === 'POST' && sub === '/applications/status') {
        const body = await readJson(req);
        const found = state.applications.find(
          (a) => a.canonicalUrl === body.url || a.url === body.url,
        );
        sendJson(res, 200, {
          status: found ? found.status : 'untracked',
          matchScore: 86,
          matchVerdict: 'strong',
          application: found || null,
        });
        return;
      }

      if (req.method === 'PUT' && sub === '/applications/by-url') {
        const body = await readJson(req);
        state.lastCapture = body;
        const canon = body.canonicalUrl || body.url;
        let app = state.applications.find((a) => a.canonicalUrl === canon);
        if (!app && body.refreshOnly) { sendJson(res, 404, { error: 'untracked' }); return; }
        if (!app) {
          app = {
            id: `app-${state.applications.length + 1}`,
            jobTitle: body.title || 'Untitled',
            jobCompany: body.company || '',
            capturedLocation: body.location || '',
            sourceUrl: canon,
            canonicalUrl: canon,
            status: body.status || 'saved',
            notes: body.notes || '',
            updatedAt: new Date().toISOString(),
          };
          state.applications.unshift(app);
        } else {
          if (!body.refreshOnly) app.status = body.status || app.status;
          if (!body.refreshOnly && body.notes !== undefined) app.notes = body.notes;
          app.updatedAt = new Date().toISOString();
        }
        sendJson(res, 200, {
          status: app.status,
          matchScore: 88,
          matchVerdict: 'strong',
          application: app,
        });
        return;
      }

      if (req.method === 'POST' && sub === '/applications/batch-status') {
        const body = await readJson(req);
        const matches = {};
        const items = Array.isArray(body.items)
          ? body.items
          : (body.urls || []).map((u) => ({ key: u, url: u }));
        for (const item of items) {
          const hit = state.applications.find(
            (a) => a.canonicalUrl === item.url || a.url === item.url,
          );
          if (hit) {
            matches[item.key || item.url] = {
              tracked: true,
              status: hit.status,
              applicationId: hit.id,
              updatedAt: hit.updatedAt,
            };
          }
        }
        sendJson(res, 200, { matches });
        return;
      }

      if (req.method === 'GET' && sub === '/applications') {
        const statusFilter = url.searchParams.get('status') || '';
        const items = state.applications.filter(
          (a) => !statusFilter || statusFilter === 'all' || a.status === statusFilter,
        );
        sendJson(res, 200, { items, counts: { total: state.applications.length } });
        return;
      }

      if (req.method === 'PATCH' && sub.startsWith('/applications/')) {
        const id = decodeURIComponent(sub.slice('/applications/'.length));
        const body = await readJson(req);
        const app = state.applications.find((a) => a.id === id);
        if (!app) {
          sendJson(res, 404, { error: 'Application not found' });
          return;
        }
        if (body.status) app.status = body.status;
        if (body.notes !== undefined) app.notes = body.notes;
        app.updatedAt = new Date().toISOString();
        sendJson(res, 200, { application: app });
        return;
      }

      if (req.method === 'GET' && sub === '/resumes') {
        sendJson(res, 200, { items: state.resumes, activeResumeId: state.activeResumeId });
        return;
      }

      if (req.method === 'PUT' && sub === '/resumes/active') {
        const body = await readJson(req);
        state.activeResumeId = body.resumeId || state.activeResumeId;
        for (const r of state.resumes) r.isDefault = r.id === state.activeResumeId;
        sendJson(res, 200, { activeResumeId: state.activeResumeId, items: state.resumes });
        return;
      }

      if (req.method === 'GET' && sub.startsWith('/resumes/') && sub.endsWith('/file')) {
        const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="Ada_Lovelace_Resume.pdf"',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(pdfBytes);
        return;
      }

      if (req.method === 'POST' && sub === '/ats-score') {
        sendJson(res, 200, {
          resumeId: state.activeResumeId,
          match: {
            score: 88,
            verdict: 'Strong Fit',
            matchedSkills: ['Go', 'PostgreSQL', 'TypeScript', 'System Design'],
            missingSkills: ['Kubernetes', 'Kafka'],
            recommendations: [
              'Highlight Kubernetes operator or cluster scaling metrics in your Staff bullet points.',
              'Mention Kafka event streaming throughput in your Northstar summary.',
            ],
          },
        });
        return;
      }

      if (req.method === 'GET' && sub === '/cover-letters') {
        sendJson(res, 200, { coverLetters: state.coverLetters });
        return;
      }

      if (req.method === 'POST' && sub === '/cover-letters/generate') {
        const body = await readJson(req);
        const text = `Dear ${body.company || 'Northstar Cloud'} Hiring Team,\n\nAs a Staff Distributed Systems Engineer experienced in Go, PostgreSQL, and fault-tolerant storage, I am excited to apply for ${body.jobTitle || 'this role'} at ${body.company || 'Northstar Cloud'}.\n\nBest regards,\nAda Lovelace`;
        const coverLetter = {
          id: `cl-${state.coverLetters.length + 1}`,
          title: `${body.company || 'Company'} — ${body.jobTitle || 'Role'}`,
          body: text,
        };
        if (body.save) state.coverLetters.unshift(coverLetter);
        sendJson(res, 200, { body: text, coverLetter, source: 'ai' });
        return;
      }

      if (req.method === 'POST' && sub === '/answers/suggest') {
        const body = await readJson(req);
        sendJson(res, 200, {
          answer: `I want to join ${body.company || 'Northstar Cloud'} because building consensus-grade Go and PostgreSQL infrastructure matches my core track record.`,
          source: 'library',
          matchedQuestion: 'Why do you want to join',
        });
        return;
      }

      if (req.method === 'POST' && sub === '/answers') {
        const body = await readJson(req);
        const created = {
          id: `ans-${state.answers.length + 1}`,
          question: body.question,
          answer: body.answer,
          category: body.category || 'general',
        };
        state.answers.push(created);
        sendJson(res, 201, { item: created });
        return;
      }

      if (req.method === 'GET' && sub === '/intel') {
        sendJson(res, 200, {
          salary: {
            currency: 'USD',
            p25: 188000,
            median: 215000,
            p75: 248000,
            sampleSize: 42,
            windowDays: 90,
          },
          company: {
            name: 'Northstar Cloud',
            industry: 'Cloud Infrastructure & Distributed Databases',
            remoteShare: 0.82,
            openRoles: 6,
            topRoles: ['Staff Distributed Systems Engineer', 'Principal Go Engineer'],
            description: 'Series C cloud database and consensus infrastructure provider.',
          },
          relatedApplications: state.applications
            .filter((a) => (a.jobCompany || a.company) === 'Northstar Cloud')
            .map((a) => ({ id: a.id, jobTitle: a.jobTitle || a.title, status: a.status, updatedAt: a.updatedAt })),
        });
        return;
      }

      if (req.method === 'GET' && sub === '/contacts') {
        sendJson(res, 200, { contacts: state.contacts });
        return;
      }

      if (req.method === 'POST' && sub === '/contacts') {
        const body = await readJson(req);
        const contact = {
          id: `cnt-${state.contacts.length + 1}`,
          fullName: body.fullName || body.name,
          role: body.role || 'Hiring Manager',
          companyName: body.companyName || body.company || 'Northstar Cloud',
          email: body.email || '',
          linkedinUrl: body.linkedinUrl || '',
          touches: body.logTouch
            ? [{ channel: body.touchChannel || 'email', summary: body.touchSummary }]
            : [],
        };
        state.contacts.unshift(contact);
        sendJson(res, 201, { contact, deduped: false });
        return;
      }

      if (req.method === 'GET' && sub === '/inbox/summary') {
        sendJson(res, 200, {
          address: 'ada.apply@inbox.linearbits.com',
          unreadCount: 2,
          verification: {
            found: true,
            from: 'no-reply@northstar.example.com',
            subject: 'Your Northstar application verification code',
            code: '739204',
            link: 'https://northstar.example.com/verify-application',
            receivedAt: new Date().toISOString(),
          },
        });
        return;
      }

      if (req.method === 'GET' && sub === '/ai-apply/status') {
        sendJson(res, 200, { enabled: true, mode: 'auto', queued: state.aiApply.queued, needsUser: 0 });
        return;
      }

      if (req.method === 'POST' && sub === '/ai-apply/claim') {
        if (!state.aiApply.packet || state.aiApply.queued === 0) {
          res.writeHead(204).end();
          return;
        }
        const body = await readJson(req);
        state.aiApply.queued = 0;
        state.aiApply.runnerId = body.runnerId;
        sendJson(res, 200, state.aiApply.packet);
        return;
      }

      if (sub.startsWith('/ai-apply/runs/')) {
        const suffix = sub.slice(sub.lastIndexOf('/'));
        const body = req.method === 'POST' ? await readJson(req) : {};
        if (body.runnerId !== state.aiApply.runnerId) {
          sendJson(res, 409, { error: 'Runner lease lost' });
          return;
        }
        if (suffix === '/events' && req.method === 'POST') {
          if (body.step === 'submit' && state.aiApply.failSubmitEvent) {
            state.aiApply.failedSubmitEvents += 1;
            sendJson(res, 503, { error: 'Pre-submit event unavailable' });
            return;
          }
          state.aiApply.events.push(body);
          sendJson(res, 200, { leaseExpiresAt: new Date(Date.now() + 600_000).toISOString() });
          return;
        }
        if (suffix === '/answers' && req.method === 'POST') {
          state.aiApply.answers.push(...body.questions);
          sendJson(res, 200, {
            answers: body.questions.map((question) => ({
              key: question.key,
              answer: 'I build reliable developer platforms and want to help Acme do the same.',
              source: 'library',
            })),
          });
          return;
        }
        if (suffix === '/account' && req.method === 'POST') {
          state.aiApply.accounts.push(body);
          sendJson(res, 200, { account: { siteKey: body.siteKey, status: body.status } });
          return;
        }
        if (suffix === '/finish' && req.method === 'POST') {
          state.aiApply.finish = body;
          sendJson(res, 200, { run: { id: state.aiApply.packet.run.id, status: body.outcome } });
          return;
        }
        sendJson(res, 404, { error: `Unhandled AI Apply endpoint ${req.method} ${sub}` });
        return;
      }

      sendJson(res, 404, { error: `Unhandled mock endpoint ${req.method} ${sub}` });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  state.applications[0].sourceUrl = `${baseUrl}/jobs/opening/principal-go-engineer`;
  state.applications[0].canonicalUrl = `${baseUrl}/jobs/opening/principal-go-engineer`;

  return { server, baseUrl, state, token: VALID_TOKEN };
}

async function captureScreenshotIfRequested(cdp, sessionId, filename) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
  await writeFile(path.join(screenshotDir, filename), Buffer.from(data, 'base64'));
}

async function runE2E(testDir) {
  console.log('1. Building unpacked extension in a temporary directory...');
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
  assert.equal(buildRes.status, 0, 'scripts/build.mjs must succeed');
  const testManifestPath = path.join(distChrome, 'manifest.json');
  const testManifest = JSON.parse(await readFile(testManifestPath, 'utf8'));
  testManifest.host_permissions.push('https://*/*');
  testManifest.optional_host_permissions = testManifest.optional_host_permissions.filter(
    (origin) => origin !== 'https://*/*',
  );
  await writeFile(testManifestPath, JSON.stringify(testManifest));

  const chromeBin = await findChromeBinary();
  const userDataDir = path.join(testDir, 'profile');
  await mkdir(userDataDir);
  const fixture = await startFixtureServer();
  const fieldSite = await startFieldEngineSite();
  let aiSite = null;

  console.log(`2. Launching real Google Chrome (${chromeBin}) with CDP pipe...`);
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
      '--ignore-certificate-errors',
      '--headless=new',
      '--window-size=1280,900',
      'about:blank',
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
    },
  );

  try {
    const cdp = new CdpPipeClient(chromeProc);
    await cdp.send('Target.setDiscoverTargets', { discover: true });

    console.log('3. Loading unpacked MV3 extension via Extensions.loadUnpacked...');
    const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: distChrome });
    assert.ok(extensionId, 'Extensions.loadUnpacked returned a real Chrome extensionId');
    console.log(`   -> Loaded extensionId: ${extensionId}`);

    // Wait for service_worker target (`background.bundle.js`)
    const swTarget = await waitFor(
      async () => {
        const { targetInfos } = await cdp.send('Target.getTargets');
        return targetInfos.find(
          (t) =>
            t.type === 'service_worker' &&
            t.url === `chrome-extension://${extensionId}/background.bundle.js`,
        );
      },
      { label: 'MV3 service_worker target' },
    );
    const { sessionId: swSession } = await cdp.send('Target.attachToTarget', {
      targetId: swTarget.targetId,
      flatten: true,
    });
    await cdp.send('Runtime.enable', {}, swSession);

    console.log('3b. Testing the shared field engine on Workday, embedded Greenhouse and Lever pages...');
    await runFieldEngineE2E({ cdp, extensionId, site: fieldSite });
    console.log('   -> Field engine filled all three application pages in real Chrome!');

    // --- F1: 1-Click Zero-Token Browser Pairing via linearbits-bridge.js ----
    console.log('4. Testing F1: 1-Click Browser Pairing on LinearBits web origin...');
    const { targetId: jobsWebTargetId } = await cdp.send('Target.createTarget', {
      url: `${fixture.baseUrl}/jobs`,
    });
    const { sessionId: jobsWebSession } = await cdp.send('Target.attachToTarget', {
      targetId: jobsWebTargetId,
      flatten: true,
    });
    await cdp.send('Page.enable', {}, jobsWebSession);
    await cdp.send('Runtime.enable', {}, jobsWebSession);

    const pingReply = await waitFor(
      async () =>
        cdp.evalInSession(
          jobsWebSession,
          `(() => {
            if (typeof window.sendBridgeRequest !== 'function') return null;
            window.sendBridgeRequest('ping');
            return window.__bridgeReplies.find((r) => r.type === 'ping' && r.ok === true);
          })()`,
        ),
      { label: 'linearbits-bridge.js ping response' },
    );
    assert.equal(pingReply.data.installed, true);
    assert.equal(pingReply.data.version, manifestVersion);
    const markerVersion = await cdp.evalInSession(
      jobsWebSession,
      `document.documentElement.dataset.linearJobCompanion`,
    );
    assert.equal(markerVersion, manifestVersion, 'dataset.linearJobCompanion injected at document_start');

    await cdp.evalInSession(
      jobsWebSession,
      `window.sendBridgeRequest('pair', {
        apiBase: ${JSON.stringify(fixture.baseUrl)},
        appBase: ${JSON.stringify(`${fixture.baseUrl}/jobs`)},
        connectionToken: ${JSON.stringify(fixture.token)}
      })`,
      { userGesture: true },
    );

    const pairReply = await waitFor(
      async () =>
        cdp.evalInSession(
          jobsWebSession,
          `window.__bridgeReplies.find((r) => r.type === 'pair')`,
        ),
      { label: 'linearbits-bridge.js pair reply' },
    );
    const pairPayload = pairReply.data || pairReply;
    assert.equal(pairPayload.ok, true, JSON.stringify(pairReply));
    assert.equal(pairPayload.paired, false, 'a first pair waits for the extension-owned confirmation');
    assert.equal(pairPayload.pendingConfirmation, true);
    assert.equal(
      JSON.stringify(pairReply).includes(fixture.token),
      false,
      'F1 security invariant: bearer token is never echoed back to page window',
    );

    // X15: the extension's own window names the account; the page cannot answer it.
    const confirmTarget = await waitFor(
      async () => {
        const { targetInfos } = await cdp.send('Target.getTargets');
        return targetInfos.find((t) => t.url === `chrome-extension://${extensionId}/pair-confirm.html`);
      },
      { label: 'pair-confirm.html window' },
    );
    const { sessionId: confirmSession } = await cdp.send('Target.attachToTarget', {
      targetId: confirmTarget.targetId,
      flatten: true,
    });
    await cdp.send('Runtime.enable', {}, confirmSession);
    const confirmTitle = await waitFor(
      async () =>
        cdp.evalInSession(
          confirmSession,
          `(() => { const button = document.getElementById('connect'); return button && !button.hidden ? document.getElementById('title').textContent : null; })()`,
        ),
      { label: 'pairing confirmation prompt' },
    );
    assert.equal(confirmTitle, 'Connect Job Companion to ada@linearbits.example.com?');
    // A scripted click and input in the first 800 ms are ignored: connect with a real pointer click after it.
    await cdp.evalInSession(confirmSession, `document.getElementById('connect').click()`);
    await new Promise((resolve) => setTimeout(resolve, 900));
    const connectPoint = await cdp.evalInSession(
      confirmSession,
      `(() => { const r = document.getElementById('connect').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, x: connectPoint.x, y: connectPoint.y, button: 'left', clickCount: 1 }, confirmSession);
    }
    const pairedSettings = await waitFor(
      async () => {
        const settings = await cdp.evalInSession(
          swSession,
          `chrome.storage.local.get('linearJobSettings').then((stored) => stored.linearJobSettings || null)`,
        );
        return settings?.apiBase === fixture.baseUrl && settings?.tokenCipher ? settings : null;
      },
      { label: 'confirmed pairing saved' },
    );
    assert.equal(pairedSettings.connectionToken || '', '', 'the token is stored only as AES-GCM ciphertext');
    assert.equal(JSON.stringify(pairedSettings).includes(fixture.token), false);
    await cdp.send('Target.closeTarget', { targetId: jobsWebTargetId });
    console.log('   -> F1 1-Click Browser Pairing verified!');

    // --- Open realistic job posting + application form tab ------------------
    console.log('5. Opening realistic ATS job posting & application form tab...');
    const jobUrl = `${fixture.baseUrl}/careers/staff-systems-engineer`;
    const { targetId: jobTabTargetId } = await cdp.send('Target.createTarget', { url: jobUrl });
    const { sessionId: jobTabSession } = await cdp.send('Target.attachToTarget', {
      targetId: jobTabTargetId,
      flatten: true,
    });
    await cdp.send('Page.enable', {}, jobTabSession);
    await cdp.send('Runtime.enable', {}, jobTabSession);
    await waitFor(
      () => cdp.evalInSession(jobTabSession, `document.readyState === 'complete' && Boolean(document.querySelector('#application_form'))`),
      { label: 'job posting DOM ready' },
    );
    await cdp.send('Target.activateTarget', { targetId: jobTabTargetId });

    // Open Companion UI in its own tab/frame while stubbing chrome.tabs.query({ active: true })
    // in the service worker only if popup tab itself is active — EVEN BETTER: open popup.html in a
    // second window or let's inspect how background.js resolves `getActiveTab()`!
    // In Chrome, if popup.html is opened as a regular tab in the same window, `tabs.query({ active: true })`
    // returns the active tab of the window. If we open popup.html in `newWindow: true` OR keep `jobTab` active
    // in Window 1 while popup.html is in Window 2 (`lastFocusedWindow: false`), let's make sure `jobTab` stays
    // the active HTTP tab! Let's check: in `background.js`, `getActiveTab()` queries `{ active: true, currentWindow: true }`.
    // When `popup.html` runs in its own window (`newWindow: true`) or tab, if we keep `jobTab` active in Window 1
    // and ensure `chrome.permissions.contains` grants localhost/127.0.0.1 (which `manifest.json` ALREADY grants
    // in `host_permissions`: `"http://127.0.0.1/*"`!), let's open `popup.html` inside an `<iframe>` or separate window!
    // Wait: if `popup.html` is in Window 2, `currentWindow: true` in SW (where SW has no current window) returns
    // the last focused window's active tab! So if we activate `jobTabTargetId` right before popup calls `inspect`,
    // `tabs.query({ active: true, currentWindow: true })` in the Service Worker returns `jobTabTargetId`!!
    const { targetId: popupTargetId } = await cdp.send('Target.createTarget', {
      url: 'about:blank',
      newWindow: true,
      width: 680,
      height: 860,
    });
    const { sessionId: popupSession } = await cdp.send('Target.attachToTarget', {
      targetId: popupTargetId,
      flatten: true,
    });
    await cdp.send('Page.enable', {}, popupSession);
    await cdp.send('Runtime.enable', {}, popupSession);
    // A docked side panel belongs to the window of the tab beside it, and the panel ignores
    // tab changes from any other window. Here it has its own, so it reports the job tab's.
    const jobWindowId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({}).then((tabs) => tabs.find((tab) => tab.url === ${JSON.stringify(jobUrl)})?.windowId)`,
    );
    assert.ok(Number.isInteger(jobWindowId), 'The job tab has a window');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (globalThis.chrome?.windows) chrome.windows.getCurrent = async () => ({ id: ${jobWindowId} });`,
    }, popupSession);
    await cdp.send('Page.navigate', { url: `chrome-extension://${extensionId}/popup.html` }, popupSession);

    const popupErrors = [];
    cdp.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid === popupSession) popupErrors.push(params.exceptionDetails?.text || 'error');
    });

    await waitFor(
      () => cdp.evalInSession(popupSession, `document.readyState === 'complete' && typeof render === 'function'`),
      { label: 'popup.html initialized' },
    );

    // Focus the job tab's window so SW `tabs.query({ active: true })` targets the job tab!
    await cdp.send('Target.activateTarget', { targetId: jobTabTargetId });
    await sleep(150);
    const inspectDiag = await cdp.evalInSession(
      popupSession,
      `(async () => {
        const res = await send('inspect');
        state.bootstrap = await send('getCompanionBootstrap');
        render(res);
        return { ok: res.ok, error: res.error, title: res.job?.title || '', statusText: document.getElementById('status')?.textContent || '' };
      })()`,
    );
    if (!inspectDiag.ok) {
      throw new Error(`inspect failed in Chrome: ${JSON.stringify(inspectDiag)}`);
    }
    const extractedTitle = await waitFor(
      async () => {
        const title = await cdp.evalInSession(
          popupSession,
          `state.job && state.job.title === 'Staff Distributed Systems Engineer' ? state.job.title : ''`,
        );
        return title;
      },
      { label: 'popup extracted Staff Distributed Systems Engineer from live job tab' },
    );
    assert.equal(extractedTitle, 'Staff Distributed Systems Engineer');

    console.log('5b. Opening on Home: this job, one search, and job sites that move by dragging...');
    const homeState = () => cdp.evalInSession(popupSession, `(async () => ({
      selected: document.getElementById('tab-home').getAttribute('aria-selected'),
      job: document.getElementById('homeJobTitle').textContent,
      action: document.getElementById('homeJobAction').textContent,
      unfolded: ['siteFilters', 'siteEditor'].filter((id) => !document.getElementById(id).hidden),
      names: [...document.querySelectorAll('#siteList .site-name')].map((node) => node.textContent),
      stored: (await chrome.storage.local.get('linearJobSitesV1')).linearJobSitesV1?.order || null,
      opened: (await chrome.tabs.query({})).filter(({ url }) => /linkedin\\.com|indeed\\.com|glassdoor\\.com/.test(url)).length,
    }))()`);
    await waitFor(async () => (await homeState()).names.length === 8, { label: 'job sites shown' });
    const firstView = await homeState();
    assert.equal(firstView.selected, 'true');
    assert.equal(firstView.job, 'Staff Distributed Systems Engineer');
    assert.equal(firstView.action, 'Save');
    assert.deepEqual(firstView.unfolded, []);
    assert.equal(firstView.names[0], 'LinkedIn');
    await captureScreenshotIfRequested(cdp, popupSession, '00-home.png');
    const tileCentre = (index) => cdp.evalInSession(popupSession, `(() => {
      const box = document.querySelectorAll('#siteList .site-tile')[${index}].getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    const from = await tileCentre(0);
    const to = await tileCentre(2);
    const mouse = (type, x, y) => cdp.send('Input.dispatchMouseEvent',
      { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, popupSession);
    await mouse('mousePressed', from.x, from.y);
    for (let step = 1; step <= 10; step += 1)
      await mouse('mouseMoved', from.x + ((to.x - from.x) * step) / 10, from.y + ((to.y - from.y) * step) / 10);
    await mouse('mouseReleased', to.x, to.y);
    await waitFor(async () => (await homeState()).stored?.[2] === 'linkedin', { label: 'dragged job site order saved' });
    const moved = await homeState();
    assert.deepEqual(moved.names.slice(0, 3), ['Indeed', 'Glassdoor', 'LinkedIn']);
    assert.equal(moved.opened, 0, 'dragging a job site never opens it');
    await cdp.evalInSession(popupSession, `document.getElementById('homeJobOpen').click()`);
    assert.equal(await cdp.evalInSession(popupSession, `state.activeTab`), 'job');
    console.log('   -> Home opened first, and a dragged job site kept its place!');

    // Verify Adaptive 2-Column Side Panel layout at 680px width + zero FOUC theme-init
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 680, height: 860, deviceScaleFactor: 2, mobile: false },
      popupSession,
    );
    await waitFor(() => cdp.evalInSession(popupSession, `document.getElementById('policyRadarBadge').textContent === 'Mismatch Alert'`), { label: 'profile-backed policy assessment ready' });
    const uiMetrics = await cdp.evalInSession(
      popupSession,
      `(() => {
        const grid = document.querySelector('#panel-job .panel-grid');
        const cols = getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/).length;
        return {
          cols,
          openSections: document.querySelectorAll('#panel-job details[open]').length,
          toolsHidden: document.getElementById('jobTools').hidden,
          primary: document.querySelector('#primaryAction .btn')?.id,
          colorScheme: document.documentElement.style.colorScheme,
          healthVisible: !document.getElementById('postingHealthCard').hidden,
          healthBadge: document.getElementById('postingHealthBadge').textContent,
          policyVisible: !document.getElementById('policyRadarCard').hidden,
          policyBadge: document.getElementById('policyRadarBadge').textContent,
          connectedBadge: document.getElementById('connectionBadgeText').textContent,
        };
      })()`,
    );
    assert.equal(uiMetrics.cols, 2, 'Side Panel viewport (>=560px) renders 2-column .panel-grid');
    assert.equal(uiMetrics.openSections, 0);
    assert.equal(uiMetrics.toolsHidden, true);
    assert.equal(uiMetrics.primary, 'save');
    assert.equal(uiMetrics.healthVisible, true, 'F6 Posting Health card visible');
    assert.match(uiMetrics.healthBadge, /Supported by records/);
    await cdp.evalInSession(popupSession, `document.getElementById('postingHealthCard').open = true`);
    const evidence = await cdp.evalInSession(popupSession, `document.getElementById('postingHealthFlags').textContent`);
    assert.match(evidence, /Matching posting in LinearBits/);
    assert.match(evidence, /Northstar Cloud is in our catalog/);
    assert.match(evidence, /Recently seen/);
    assert.equal(uiMetrics.policyVisible, true, 'F10 Visa/Clearance Policy Radar visible');
    assert.equal(uiMetrics.policyBadge, 'Mismatch Alert', 'F10 detects sponsorship dealbreaker');
    console.log('   -> Job extraction, 2-col Side Panel, F6 Ghost-Job Health & F10 Policy Radar verified!');

    for (const width of [320, 380, 400, 480]) {
      await cdp.send('Emulation.setDeviceMetricsOverride',
        { width, height: 860, deviceScaleFactor: 1, mobile: false }, popupSession);
      const size = await cdp.evalInSession(popupSession,
        `({ content: document.documentElement.scrollWidth, viewport: innerWidth })`);
      assert.ok(size.content <= size.viewport, `Companion fits ${width}px without horizontal overflow`);
      const visibleIcons = await cdp.evalInSession(popupSession, `(() => {
        const icons = document.querySelectorAll('.brand-mark svg, #workspaceTablist .tab svg');
        return [...icons].filter(icon => {
          const rect = icon.getBoundingClientRect();
          const parent = icon.parentElement.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.left >= parent.left && rect.right <= parent.right;
        }).length;
      })()`);
      assert.equal(visibleIcons, 7, `Brand and six workspace icons fit at ${width}px`);
      await waitFor(() => cdp.evalInSession(popupSession, `(() => {
        const header = document.getElementById('appbar').getBoundingClientRect();
        const dock = document.querySelector('.tabs').getBoundingClientRect();
        return dock.top >= header.bottom && Math.abs(dock.bottom - innerHeight) <= 1;
      })()`), { label: `the dock sits at the bottom, clear of the header, at ${width}px` });
    }
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width: 680, height: 860, deviceScaleFactor: 2, mobile: false }, popupSession);

    console.log('5c. History, a reminder and the Tools tab, through the real service worker...');
    const desk = await cdp.evalInSession(popupSession, `(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const until = async (test) => {
        for (let turn = 0; turn < 60; turn += 1) {
          if (await test()) return true;
          await wait(100);
        }
        return false;
      };
      const stored = async (key) => (await chrome.storage.local.get(key))[key];
      const tabBefore = document.querySelector('.tab[aria-selected="true"]').id;
      const logged = await until(async () => (await stored('linearJobJournalV1'))?.length > 0);
      const [entry] = (await stored('linearJobJournalV1')) || [];

      document.getElementById('homeRemind').click();
      document.querySelector('#homeRemindMenu button:nth-of-type(2)').click();
      const reminded = await until(async () => Boolean(await chrome.alarms.get('linear-job-nudge')));
      const reminders = ((await stored('linearJobNudgesV1')) || []).length;

      document.getElementById('tab-tools').click();
      await until(() => document.querySelectorAll('#toolHome .tool-tile:not(:disabled)').length === 11);
      const tiles = document.querySelectorAll('#toolHome .tool-tile:not(:disabled)').length;
      document.querySelector('[data-tool="checklist"]').click();
      await until(() => document.querySelectorAll('#toolSheetBody input[type="checkbox"]').length > 0);
      const steps = document.querySelectorAll('#toolSheetBody input[type="checkbox"]').length;
      document.querySelector('#toolSheetBody input[type="checkbox"]').click();
      const ticked = await until(async () =>
        Object.keys((await stored('linearJobChecklistsV1'))?.jobs || {}).length === 1);
      document.getElementById('toolBack').click();

      document.getElementById('tab-track').click();
      document.getElementById('trackViewHistory').click();
      await until(() => document.querySelectorAll('#journalList .journal-row').length > 0);
      const rows = document.querySelectorAll('#journalList .journal-row').length;
      document.getElementById('trackViewWeek').click();

      await chrome.runtime.sendMessage({ action: 'journal:removeNudge', url: entry?.key });
      const cleared = await until(async () => !(await chrome.alarms.get('linear-job-nudge')));
      document.getElementById(tabBefore).click();
      return { logged, title: entry?.title, visits: entry?.visits, reminded, reminders, tiles, steps, ticked, rows, cleared };
    })()`);
    assert.equal(desk.logged, true, 'the job on the page is added to History');
    assert.match(desk.title, /\S/);
    assert.equal(desk.visits, 1);
    assert.equal(desk.reminded, true, 'a reminder sets its alarm in Chrome');
    assert.equal(desk.reminders, 1);
    assert.equal(desk.tiles, 11, 'every tool is offered while a job is open');
    assert.equal(desk.steps, 6);
    assert.equal(desk.ticked, true, 'a ticked step is saved for this job');
    assert.equal(desk.rows, 1, 'Track → History lists the job');
    assert.equal(desk.cleared, true, 'removing the reminder clears its alarm');
    console.log('   -> History logged the job, a reminder set and cleared its alarm, and the Tools tab opened a tool!');

    await cdp.evalInSession(popupSession, `renderInsights({ ...state.job, description: 'Please pay an upfront training fee before applying.' })`);
    const highConcern = await cdp.evalInSession(popupSession, `document.getElementById('postingHealthBadge').textContent`);
    assert.match(highConcern, /High concern/);
    await cdp.evalInSession(popupSession, `document.getElementById('postingHealthCard').scrollIntoView({ block: 'start' })`);
    await captureScreenshotIfRequested(cdp, popupSession, '00-posting-high-concern.png');
    await cdp.evalInSession(popupSession, `renderInsights(state.job); window.scrollTo(0, 0)`);

    // Save job & F16 Offline Markdown Snapshot
    await cdp.evalInSession(popupSession, `document.getElementById('save').click()`);
    await waitFor(
      () => cdp.evalInSession(popupSession, `state.currentStatus === 'saved'`),
      { label: 'job saved to backend pipeline' },
    );
    await waitFor(() => cdp.evalInSession(popupSession, `!state.busy`), { label: 'save completed' });
    assert.equal(await cdp.evalInSession(popupSession, `document.getElementById('save').textContent`), 'Update job details');
    assert.equal(await cdp.evalInSession(popupSession, `document.querySelector('#primaryAction .btn')?.id`), 'applied');
    const tracked = fixture.state.applications.find((app) => app.canonicalUrl === fixture.state.lastCapture.canonicalUrl);
    tracked.status = 'interviewing';
    await cdp.evalInSession(popupSession, `state.currentStatus = 'interviewing'; syncControls(); document.getElementById('save').click()`);
    await waitFor(() => fixture.state.lastCapture.refreshOnly === true, { label: 'refresh-only job capture delivered' });
    await waitFor(() => cdp.evalInSession(popupSession, `!state.busy && state.currentStatus === 'interviewing'`), { label: 'refresh preserved interviewing stage' });
    assert.equal(tracked.status, 'interviewing');
    tracked.status = 'saved';
    await cdp.evalInSession(popupSession, `state.currentStatus = 'saved'; syncControls()`);
    await captureScreenshotIfRequested(cdp, popupSession, '01-sidepanel-job-tab.png');

    // --- F13: Dry-Run Autofill Preview Dialog -> Selective Fill -> 1-Click Undo ---
    console.log('6. Testing F13: Dry-Run Preview <dialog>, Selective Fill & 1-Click Undo on live DOM...');
    await cdp.send('Target.activateTarget', { targetId: jobTabTargetId });
    await cdp.evalInSession(popupSession, `document.getElementById('tab-apply').click()`);
    async function openAutofillPreview() {
      await cdp.evalInSession(popupSession, `document.getElementById('previewFillBtn').click()`);
      return waitFor(
        () =>
          cdp.evalInSession(
            popupSession,
            `document.getElementById('autofillPreviewDialog').open ? document.getElementById('autofillPreviewList').children.length : 0`,
          ),
        { label: 'autofillPreviewDialog modal opened with field diffs' },
      );
    }
    const previewCount = await openAutofillPreview();
    assert.ok(previewCount >= 4, `Expected >=4 preview fields, got ${previewCount}`);

    // Verify dry-run did NOT mutate the live job tab DOM yet!
    const beforeFillEmail = await cdp.evalInSession(
      jobTabSession,
      `document.getElementById('email').value`,
    );
    assert.equal(beforeFillEmail, '', 'Dry-run must not mutate DOM before confirmation');

    // Retain exactly what the old confirmation would have sent. The panel
    // discards its copy as soon as Chrome delivers the navigation event.
    const oldSelection = await cdp.evalInSession(popupSession, `(() => {
      const { tabId, tabUrl, fields } = state.autofillPreview;
      return { action: 'fillSelected', tabId, tabUrl,
        fields: fields.map(({ key, documentId, pageUrl }) => ({ key, documentId, pageUrl })) };
    })()`);
    const timeOrigin = await cdp.evalInSession(jobTabSession, 'performance.timeOrigin');
    await cdp.send('Page.reload', {}, jobTabSession);
    await waitFor(
      () => cdp.evalInSession(jobTabSession, `performance.timeOrigin !== ${timeOrigin} && Boolean(document.getElementById('email'))`),
      { label: 'reloaded application form ready at the same URL' },
    );
    const staleFill = await cdp.evalInSession(popupSession,
      `chrome.runtime.sendMessage(${JSON.stringify(oldSelection)})`);
    assert.equal(staleFill.ok, false, 'The old preview cannot fill the reloaded form');
    assert.match(staleFill.error, /open a new autofill preview/i);
    assert.equal(await cdp.evalInSession(jobTabSession, `document.getElementById('email').value`), '');
    await waitFor(() => cdp.evalInSession(popupSession,
      `!document.getElementById('autofillPreviewDialog').open && !state.autofillPreview`), {
      label: 'reloading the page clears the previous preview',
    });
    await waitFor(() => cdp.evalInSession(popupSession, `!document.getElementById('previewFillBtn').disabled`), {
      label: 'autofill preview available after reinspection',
    });
    await openAutofillPreview();

    // Uncheck Phone in the preview dialog, then click "Fill Selected"
    await cdp.evalInSession(
      popupSession,
      `(() => {
        for (const row of document.querySelectorAll('#autofillPreviewList .preview-row')) {
          if (row.textContent.toLowerCase().includes('phone')) {
            const cb = row.querySelector('input[type="checkbox"]');
            if (cb) cb.checked = false;
          }
        }
        document.getElementById('confirmPreviewFillBtn').click();
      })()`,
    );

    const liveFilled = await waitFor(
      async () => {
        const vals = await cdp.evalInSession(
          jobTabSession,
          `({
            firstName: document.getElementById('first_name').value,
            lastName: document.getElementById('last_name').value,
            email: document.getElementById('email').value,
            phone: document.getElementById('phone').value,
          })`,
        );
        return vals.email === 'ada@linearbits.example.com' ? vals : null;
      },
      { label: 'selective autofill committed to live job form' },
    );
    assert.equal(liveFilled.firstName, 'Ada');
    assert.equal(liveFilled.lastName, 'Lovelace');
    assert.equal(liveFilled.email, 'ada@linearbits.example.com');
    assert.equal(liveFilled.phone, '', 'Unchecked Phone field was skipped');

    // Now click 1-Click Undo Autofill!
    await cdp.send('Target.activateTarget', { targetId: jobTabTargetId });
    await cdp.evalInSession(popupSession, `document.getElementById('undoFillBtn').click()`);
    await waitFor(
      async () => {
        const emailVal = await cdp.evalInSession(
          jobTabSession,
          `document.getElementById('email').value`,
        );
        return emailVal === '';
      },
      { label: '1-click undoLastAutofill restored empty inputs' },
    );
    console.log('   -> F13 Dry-Run Preview, Selective Fill & 1-Click Undo verified on live DOM!');

    // --- Apply Tab: F2, F3, F19, F20 ---------------------------------------
    console.log('7. Testing Apply Tab (F2 Résumé, F3 ATS Score, F19 OTP HUD, F20 AI Apply)...');
    await cdp.evalInSession(popupSession, `activateTab('apply')`);
    await waitFor(
      () => cdp.evalInSession(popupSession, `document.getElementById('applyResumeSelect').options.length >= 2`),
      { label: 'F2 résumé variants loaded' },
    );
    // Switch active résumé variant (F2)
    await cdp.evalInSession(
      popupSession,
      `(() => {
        const sel = document.getElementById('applyResumeSelect');
        sel.value = 'res-fullstack';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        document.getElementById('setActiveResumeBtn').click();
      })()`,
    );
    await waitFor(
      () => fixture.state.activeResumeId === 'res-fullstack',
      { label: 'F2 active résumé updated on server' },
    );

    // F2 Instant PDF Download
    const pdfDownload = await cdp.evalInSession(
      popupSession,
      `send('downloadResumeFile', { resumeId: 'res-fullstack', format: 'pdf' })`,
    );
    assert.equal(pdfDownload.filename, 'Ada_Lovelace_Resume.pdf');
    assert.ok(pdfDownload.base64.length > 20);

    // F3 Server ATS Score
    await cdp.evalInSession(popupSession, `document.getElementById('runAtsScoreBtn').click()`);
    const atsBadge = await waitFor(
      async () => {
        const txt = await cdp.evalInSession(
          popupSession,
          `document.getElementById('atsScoreBadge').textContent`,
        );
        return txt.includes('88%') ? txt : '';
      },
      { label: 'F3 server ATS score rendered' },
    );
    assert.match(atsBadge, /88%/);

    // F19 Apply-Inbox OTP HUD
    const inboxHud = await waitFor(
      async () => {
        const alias = await cdp.evalInSession(
          popupSession,
          `document.getElementById('inboxAddressText').textContent`,
        );
        const list = await cdp.evalInSession(
          popupSession,
          `document.getElementById('inboxItemsList').textContent`,
        );
        return alias.includes('ada.apply@inbox.linearbits.com') && list.includes('739204')
          ? { alias, list }
          : null;
      },
      { label: 'F19 Apply-Inbox alias & OTP code HUD' },
    );
    assert.match(inboxHud.list, /739204/);
    await cdp.evalInSession(popupSession, `openSection('apply', 'inboxPanel')`);
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width: 320, height: 860, deviceScaleFactor: 1, mobile: false }, popupSession);
    assert.ok(await cdp.evalInSession(popupSession, `(() => {
      const list = document.getElementById('inboxItemsList');
      return list.clientWidth > 0 && list.scrollWidth <= list.clientWidth;
    })()`), 'Inbox warnings and actions fit a narrow side panel');
    await cdp.send('Emulation.setDeviceMetricsOverride',
      { width: 680, height: 860, deviceScaleFactor: 2, mobile: false }, popupSession);
    await captureScreenshotIfRequested(cdp, popupSession, '02-sidepanel-apply-tab.png');
    console.log('   -> F2, F3 & F19 verified!');

    // --- Track Tab: weekly goal from the real activity log ---
    console.log('8. Testing the Track tab (weekly goal from the activity log)...');
    await cdp.evalInSession(popupSession, `activateTab('track')`);
    const weekly = await waitFor(
      async () => {
        const text = await cdp.evalInSession(
          popupSession,
          `document.getElementById('goalHeadline').textContent`,
        );
        const activity = await cdp.evalInSession(
          popupSession,
          `chrome.storage.local.get('linearJobActivityV1').then((v) => (v.linearJobActivityV1 || []).map((e) => e.status))`,
        );
        return /applications this week/.test(text) && activity.includes('saved') ? { text, activity } : null;
      },
      { label: 'Track tab weekly goal rendered from the background activity log' },
    );
    assert.match(weekly.text, /of 10 applications this week/);
    // Update the tracked role's stage to 'interviewing' from the Role tab selector
    await cdp.evalInSession(
      popupSession,
      `(() => {
        activateTab('job');
        const sel = document.getElementById('statusSelect');
        sel.value = 'interviewing';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`,
    );
    await waitFor(
      () => fixture.state.applications.some((a) => a.status === 'interviewing'),
      { label: 'Stage selector synced status=interviewing' },
    );
    console.log('   -> Track goal and stage sync verified!');

    // --- In-Page Companion Overlay: F11 Pill, F14 JD Lens, F5 In-Page Chip, F12 Feed Badges ---
    console.log('10. Testing In-Page Overlay (F11 Shadow-DOM Pill, F14 JD Highlighter, F5 Field Chip, F12 Feed Scanner)...');
    await cdp.send('Target.activateTarget', { targetId: jobTabTargetId });
    // Enable tracking on the job origin so background registers watcher.js + job-overlay.js!
    const enableRes = await cdp.evalInSession(
      popupSession,
      `send('enableTracking', { urls: [${JSON.stringify(jobUrl)}] })`,
    );
    assert.equal(enableRes.ok, true);

    // The overlay's shadow root is closed, so the job page sees no shadowRoot. Reach it through
    // the DevTools DOM domain, as the Elements panel does, and run `fn` with the root as `this`.
    const inOverlay = async (fn) => {
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 }, jobTabSession);
      const { nodeId } = await cdp.send(
        'DOM.querySelector',
        { nodeId: root.nodeId, selector: '#linear-job-companion-root' },
        jobTabSession,
      );
      if (!nodeId) return null;
      const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: 1, pierce: true }, jobTabSession);
      const shadowRoot = node.shadowRoots?.find((r) => r.shadowRootType === 'closed');
      if (!shadowRoot) return null;
      const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: shadowRoot.backendNodeId }, jobTabSession);
      const res = await cdp.send(
        'Runtime.callFunctionOn',
        { objectId: object.objectId, functionDeclaration: fn, returnByValue: true, awaitPromise: true },
        jobTabSession,
      );
      await cdp.send('Runtime.releaseObject', { objectId: object.objectId }, jobTabSession);
      if (res.exceptionDetails) {
        throw new Error(`overlay call failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
      }
      return res.result?.value;
    };

    // Reload job tab so Chrome injects the dynamically registered job-overlay.js & watcher.js!
    await cdp.send('Page.reload', {}, jobTabSession);
    await waitFor(
      () => inOverlay(`function () { return Boolean(this.querySelector('.lj-pill')); }`),
      { label: 'F11 Shadow-DOM Floating Companion Pill mounted on live job page' },
    );
    const pillState = await waitFor(
      () =>
        inOverlay(`function () {
          const pill = this.querySelector('.lj-pill');
          if (!pill || pill.hidden) return null;
          return {
            status: this.getElementById('ljStatusBadge')?.textContent,
            match: this.getElementById('ljMatchBadge')?.textContent,
            rating: this.getElementById('ljRatingBadge')?.textContent,
          };
        }`),
      { label: 'F11 Shadow-DOM Pill rendered live match & status' },
    );
    assert.match(pillState.status, /Interviewing|Saved/);
    assert.match(pillState.rating, /Supported by records/);
    const pageView = await cdp.evalInSession(
      jobTabSession,
      `(() => {
        const host = document.getElementById('linear-job-companion-root');
        return { mounted: Boolean(host), shadowRoot: host?.shadowRoot ?? null, pillInPage: Boolean(document.querySelector('.lj-pill')) };
      })()`,
    );
    assert.deepEqual(pageView, { mounted: true, shadowRoot: null, pillInPage: false }, 'job page cannot read the companion pill');

    // The overlay ignores page-script clicks, so press its controls the way a person does.
    const clickOverlay = async (selector) => {
      const point = await inOverlay(`function () {
        const el = this.querySelector(${JSON.stringify(selector)});
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, visible: rect.width > 0 && rect.height > 0 };
      }`);
      assert.equal(point.visible, true, `${selector} is visible on the job page`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 }, jobTabSession);
      }
    };

    // F14 The launcher starts compact. Open the job tools before using the skill lens.
    assert.equal(await inOverlay(`function () { return this.getElementById('ljPanel').hidden; }`), true);
    await clickOverlay('#ljToggleBtn');
    await clickOverlay('#ljHighlightBtn');
    const highlightCount = await waitFor(
      () =>
        cdp.evalInSession(
          jobTabSession,
          `document.querySelectorAll('mark[data-lj-highlight]').length`,
        ),
      { label: 'F14 JD Skill & Policy <mark> highlights painted on page' },
    );
    assert.ok(highlightCount >= 3, `Expected >=3 JD highlights, got ${highlightCount}`);

    // F5 Focused Screening Textarea -> In-Page "Draft with Linear" Chip!
    await cdp.evalInSession(
      jobTabSession,
      `(() => {
        const ta = document.getElementById('why_company');
        ta.focus();
        ta.dispatchEvent(new Event('focusin', { bubbles: true }));
      })()`,
    );
    await waitFor(
      () => inOverlay(`function () { return !this.querySelector('.lj-chip').hidden; }`),
      { label: 'F5 in-page "Draft with Linear" chip appeared on textarea focus' },
    );
    await clickOverlay('.lj-chip');
    const chipFilledText = await waitFor(
      async () => {
        const v = await cdp.evalInSession(
          jobTabSession,
          `document.getElementById('why_company').value`,
        );
        return v.includes('Northstar Cloud') ? v : '';
      },
      { label: 'F5 in-page chip inserted grounded answer into textarea' },
    );
    assert.match(chipFilledText, /Northstar Cloud/);
    await captureScreenshotIfRequested(cdp, jobTabSession, '04-inpage-companion-overlay.png');

    // F12 Multi-Card Job Board Feed Duplicate Badges & Batch Save
    await cdp.send('Page.navigate', { url: `${fixture.baseUrl}/feed/jobs` }, jobTabSession);
    await waitFor(
      () =>
        cdp.evalInSession(
          jobTabSession,
          `document.querySelectorAll('[data-lj-feed-badge]').length >= 1`,
        ),
      { label: 'F12 job-overlay painted duplicate status badges on feed cards' },
    );

    // --- F15: Command Palette (<dialog closedby="any">) ---------------------
    console.log('11. Testing F15: Command Palette (⌘K) modal dialog...');
    await cdp.evalInSession(popupSession, `document.getElementById('openCommandPalette').click()`);
    const paletteOpen = await cdp.evalInSession(
      popupSession,
      `document.getElementById('commandPalette').open && document.getElementById('commandPaletteList').children.length >= 10`,
    );
    assert.equal(paletteOpen, true, 'F15 Command Palette <dialog> opened with command items');
    await cdp.evalInSession(popupSession, `document.getElementById('closeCommandPaletteBtn').click()`);

    // A separate HTTPS loopback site exercises the real AI Apply runner without
    // contacting an employer. The API remains the token-authenticated local fixture.
    console.log('12. Testing AI Apply claim → form → screening answer → submission in Chrome...');
    aiSite = await startAiApplySite(userDataDir);
    const runId = '3f2b8c1e-7a4d-4e9b-9c11-5a6d7e8f9a0b';
    fixture.state.aiApply.queued = 1;
    fixture.state.aiApply.packet = {
      run: {
        id: runId,
        applicationId: 'a1d2c3b4-0000-4000-8000-000000000001',
        status: 'running',
        applyUrl: aiSite.url,
        atsProvider: 'greenhouse',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
      packet: {
        job: { title: 'Platform Engineer', company: 'Acme', applyUrl: aiSite.url, description: 'Build reliable platforms.' },
        profile: { fullName: 'Ada Lovelace', email: 'ada.apply@careers.linearbits.com' },
        coverLetter: '',
        resume: { available: false },
        account: { siteKey: 'greenhouse:127.0.0.1', siteLabel: 'Acme', username: 'ada.apply@careers.linearbits.com', exists: true },
        policy: { acceptRequiredConsents: false, maxPages: 3 },
      },
    };
    await cdp.send('Target.activateTarget', { targetId: popupTargetId });
    await cdp.evalInSession(
      popupSession,
      `(() => {
        activateTab('apply');
        const bar = document.getElementById('aiApplyRunnerBar');
        if (bar && !bar.open) document.querySelector('#aiApplyRunnerBar > summary')?.click();
      })()`,
    );
    const togglePoint = await cdp.evalInSession(popupSession, `(() => {
      const button = document.getElementById('aiApplyToggle');
      button.scrollIntoView({ block: 'center' });
      const rect = button.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return {
        x,
        y,
        hit: document.elementFromPoint(x, y)?.id || '',
        visible: rect.width > 0 && rect.height > 0,
        disabled: button.disabled,
        checked: button.getAttribute('aria-checked') === 'true',
      };
    })()`);
    assert.equal(togglePoint.visible, true, 'AI Apply toggle is visible in the popup');
    assert.equal(togglePoint.hit, 'aiApplyToggle', 'AI Apply toggle is under the click point');
    assert.equal(togglePoint.disabled, false, 'AI Apply toggle is enabled in the popup');
    if (togglePoint.checked) {
      const runNowPoint = await cdp.evalInSession(popupSession, `(() => {
        const button = document.getElementById('aiApplyRunNowBtn');
        button.scrollIntoView({ block: 'center' });
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        return { x, y, hit: document.elementFromPoint(x, y)?.id || '', visible: rect.width > 0 && rect.height > 0, disabled: button.disabled };
      })()`);
      assert.equal(runNowPoint.visible, true, 'AI Apply Run queue now button is visible');
      assert.equal(runNowPoint.hit, 'aiApplyRunNowBtn', 'Run queue now button is under the click point');
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: runNowPoint.x, y: runNowPoint.y, button: 'left', clickCount: 1 }, popupSession);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: runNowPoint.x, y: runNowPoint.y, button: 'left', clickCount: 1 }, popupSession);
    } else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: togglePoint.x, y: togglePoint.y, button: 'left', clickCount: 1 }, popupSession);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: togglePoint.x, y: togglePoint.y, button: 'left', clickCount: 1 }, popupSession);
    }
    try {
      await waitFor(() => fixture.state.aiApply.finish, {
        timeoutMs: 50_000,
        label: 'real Chrome AI Apply submitted the local form',
      });
    } catch (error) {
      const runner = await cdp.evalInSession(popupSession, `(async () => {
        const result = await send('aiApply:getState', { refresh: true });
        return {
          enabled: result.enabled,
          permission: result.permission,
          connected: result.connected,
          active: result.active,
          last: result.last,
          error: result.error,
          status: document.getElementById('status')?.textContent,
        };
      })()`);
      throw new Error(`${error.message}; runner=${JSON.stringify(runner)}; submission=${JSON.stringify(aiSite.state.submitted)}; API=${JSON.stringify(fixture.state.apiCalls.slice(-12))}; steps=${JSON.stringify(fixture.state.aiApply.events.map((event) => event.step))}`);
    }
    assert.equal(fixture.state.aiApply.finish.outcome, 'submitted');
    assert.deepEqual(aiSite.state.submitted, {
      first_name: 'Ada',
      last_name: 'Lovelace',
      email: 'ada.apply@careers.linearbits.com',
      emailExperience: '',
      why: 'I build reliable developer platforms and want to help Acme do the same.',
    });
    assert.equal(aiSite.state.submissionCount, 1, 'AI Apply must submit the employer form only once');
    assert.ok(fixture.state.aiApply.runnerId, 'claim carried a runner ID');
    assert.ok(fixture.state.aiApply.answers.some((question) => question.label.includes('Acme')));
    assert.ok(fixture.state.aiApply.events.some((event) => event.step === 'fill'));
    assert.ok(fixture.state.aiApply.events.some((event) => event.step === 'submit'));
    console.log('   -> AI Apply submitted the synthetic HTTPS form and reported its steps!');

    await waitFor(
      () => cdp.evalInSession(popupSession, `(async () => {
        const result = await send('aiApply:getState');
        return !result.active && result.last?.outcome === 'submitted';
      })()`),
      { label: 'first AI Apply run finished in the extension' },
    );
    fixture.state.aiApply.queued = 1;
    fixture.state.aiApply.finish = null;
    fixture.state.aiApply.events = [];
    fixture.state.aiApply.failSubmitEvent = true;
    fixture.state.aiApply.failedSubmitEvents = 0;
    fixture.state.aiApply.packet = {
      ...fixture.state.aiApply.packet,
      run: {
        ...fixture.state.aiApply.packet.run,
        id: '3f2b8c1e-7a4d-4e9b-9c11-5a6d7e8f9a0c',
        applicationId: 'a1d2c3b4-0000-4000-8000-000000000002',
      },
    };
    await cdp.evalInSession(popupSession, `send('aiApply:runNow')`);
    await waitFor(
      () => fixture.state.aiApply.failedSubmitEvents > 0 && fixture.state.aiApply.finish?.outcome === 'failed',
      { timeoutMs: 50_000, label: 'pre-submit API failure stopped the second run' },
    );
    assert.equal(aiSite.state.submissionCount, 1, 'a failed pre-submit check must not click the employer form');
    console.log('   -> AI Apply stopped before Submit when the local API rejected its pre-submit event!');

    console.log('13. Testing AI Apply account sign-up with the candidate email, username, and site password...');
    await waitFor(
      () => cdp.evalInSession(popupSession, `(async () => {
        const result = await send('aiApply:getState');
        return !result.active && result.last?.outcome === 'failed';
      })()`),
      { label: 'second AI Apply run finished in the extension' },
    );
    const applyEmail = 'ada.apply@careers.linearbits.com';
    const siteUsername = 'adalovelace4821';
    const sitePassword = 'Qm7!vR2#kT9-pL4@xW8z';
    fixture.state.aiApply.queued = 1;
    fixture.state.aiApply.finish = null;
    fixture.state.aiApply.events = [];
    fixture.state.aiApply.accounts = [];
    fixture.state.aiApply.failSubmitEvent = false;
    fixture.state.aiApply.packet = {
      run: {
        ...fixture.state.aiApply.packet.run,
        id: '3f2b8c1e-7a4d-4e9b-9c11-5a6d7e8f9a0d',
        applicationId: 'a1d2c3b4-0000-4000-8000-000000000003',
        applyUrl: aiSite.gatedUrl,
        atsProvider: '',
      },
      packet: {
        ...fixture.state.aiApply.packet.packet,
        job: { title: 'Data Engineer', company: 'Acme', applyUrl: aiSite.gatedUrl, description: 'Build data pipelines.' },
        account: {
          siteKey: 'generic:127.0.0.1',
          siteLabel: 'Acme',
          username: applyEmail,
          email: applyEmail,
          siteUsername,
          password: sitePassword,
          passwordRef: 'ref-signup-1',
          exists: false,
        },
      },
    };
    await cdp.evalInSession(popupSession, `send('aiApply:runNow')`);
    try {
      await waitFor(() => fixture.state.aiApply.finish, {
        timeoutMs: 60_000,
        label: 'real Chrome AI Apply signed up and submitted the gated form',
      });
    } catch (error) {
      throw new Error(`${error.message}; registration=${JSON.stringify(aiSite.state.registration && { ...aiSite.state.registration, password: '<set>', password2: '<set>' })}; accounts=${JSON.stringify(fixture.state.aiApply.accounts)}; steps=${JSON.stringify(fixture.state.aiApply.events.map((event) => `${event.step}:${event.detail || ''}`))}`);
    }
    assert.equal(fixture.state.aiApply.finish.outcome, 'submitted', `gated run outcome ${JSON.stringify(fixture.state.aiApply.finish)}; steps=${JSON.stringify(fixture.state.aiApply.events.map((event) => `${event.step}:${event.detail || ''}`))}; logins=${JSON.stringify(aiSite.state.logins)}; registration=${JSON.stringify(aiSite.state.registration && Object.keys(aiSite.state.registration))}; accounts=${JSON.stringify(fixture.state.aiApply.accounts)}`);
    assert.deepEqual(aiSite.state.registration, {
      username: siteUsername,
      email: applyEmail,
      email2: applyEmail,
      password: sitePassword,
      password2: sitePassword,
    });
    assert.deepEqual(aiSite.state.logins, [{ username: siteUsername, ok: true }], 'signed in with the username it signed up with');
    assert.equal(aiSite.state.gatedSubmitted?.email, applyEmail);
    const created = fixture.state.aiApply.accounts.find((account) => account.status === 'created');
    assert.ok(created, `runner reported the new account: ${JSON.stringify(fixture.state.aiApply.accounts)}`);
    assert.equal(created.loginWith, 'username');
    assert.equal(created.passwordRef, 'ref-signup-1');
    assert.ok(!JSON.stringify(fixture.state.aiApply.accounts).includes(sitePassword), 'the password never travels back to the API');
    console.log('   -> AI Apply created the account with the apply email + username + site password, then applied!');

    assert.deepEqual(popupErrors, [], `Zero uncaught runtime errors in popup: ${popupErrors.join('; ')}`);
    console.log('ALL 20 COMPANION FEATURES AND AI APPLY RUNNER VERIFIED IN REAL GOOGLE CHROME!');
  } finally {
    chromeProc.kill('SIGKILL');
    fixture.server.close();
    await fieldSite.close();
    aiSite?.server.close();
  }
}

const testDir = await mkdtemp(path.join(os.tmpdir(), 'linear-job-chrome-e2e-'));
try {
  await runE2E(testDir);
} finally {
  await rm(testDir, { recursive: true, force: true });
}
