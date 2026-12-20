import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  aiApplyApprovedAnswerFor,
  aiApplyApprovedAnswers,
  aiApplyAtsTenant,
  aiApplyHandOffText,
  aiApplyIsMultiTenantHost,
  aiApplyVerificationLinkTrusted,
} from '../ai-apply-controls.js';
import { createHash } from 'node:crypto';
import { accountFingerprintFor, companionBuildKind, normalizePairingCode } from '../background-connection.js';

const trusted = (link, context) => aiApplyVerificationLinkTrusted(new URL(link), context);

test('emailed links open only on the employer domain or the same ATS tenant, never a multi-tenant host (2.14)', () => {
  const employer = { applyUrls: ['https://careers.acme.com/apply/42'], siteKey: 'generic:careers.acme.com' };
  assert.equal(trusted('https://login.acme.com/verify?t=1', employer), true);
  assert.equal(trusted('https://acme.com.evil.test/verify', employer), false);
  assert.equal(trusted('https://evilcorp.bamboohr.com/verify', employer), false, 'any ATS host is not enough');

  const greenhouse = {
    applyUrls: ['https://job-boards.greenhouse.io/acme/jobs/4012345'],
    siteKey: 'greenhouse:job-boards.greenhouse.io/acme',
  };
  assert.equal(trusted('https://boards.greenhouse.io/acme/confirm?t=1', greenhouse), true);
  assert.equal(trusted('https://boards.greenhouse.io/evilcorp/confirm', greenhouse), false);
  assert.equal(trusted('https://boards.greenhouse.io/embed/job_app?for=acme', greenhouse), true);

  const workday = { applyUrls: ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/42'], siteKey: 'workday:acme.wd5.myworkdayjobs.com' };
  assert.equal(trusted('https://acme.wd1.myworkdayjobs.com/verify', workday), true);
  assert.equal(trusted('https://other.wd5.myworkdayjobs.com/verify', workday), false);

  for (const host of ['docs.google.com', 'forms.gle', 'acme.sharepoint.com', 'acme.typeform.com', 'acme.notion.site', 'login.microsoftonline.com']) {
    assert.equal(aiApplyIsMultiTenantHost(host), true, host);
    assert.equal(trusted(`https://${host}/verify`, { applyUrls: [`https://${host}/apply`] }), false, host);
  }
  assert.equal(aiApplyAtsTenant('https://jobs.lever.co/acme/123'), 'acme');
  assert.equal(aiApplyAtsTenant('https://acme.bamboohr.com/careers/1'), 'acme');
});

test('approved answers match the question text and stay verbatim (2.15)', () => {
  const approved = aiApplyApprovedAnswers({
    approvedAnswers: [
      { question: 'Why do you want to work here?', answer: '  Because — verbatim.  ' },
      { question: '', answer: 'ignored' },
      { question: 'Empty', answer: '' },
    ],
  });
  assert.equal(approved.size, 1);
  assert.equal(aiApplyApprovedAnswerFor(approved, { label: 'Why do you want to work here? *' }), '  Because — verbatim.  ');
  assert.equal(aiApplyApprovedAnswerFor(approved, { label: 'Why us (required)' }), null);
  assert.equal(aiApplyApprovedAnswers({}).size, 0);
  const letter = 'a'.repeat(12_000);
  const whole = aiApplyApprovedAnswers({ approvedAnswers: [{ question: 'Cover letter', answer: letter }] });
  assert.equal(aiApplyApprovedAnswerFor(whole, { label: 'Cover letter' }), letter);
});

test('worker hand-off text never asks anyone to click a tab', () => {
  for (const reason of ['update', 'scope', 'reconnect', 'review-before-submit', 'uncertain-submit', 'captcha', 'verification']) {
    const text = aiApplyHandOffText(reason, { surface: 'worker', title: 'Engineer', company: 'Acme' });
    assert.doesNotMatch(text, /\btab\b|click/i, reason);
    assert.ok(text.length > 20, reason);
  }
  assert.match(aiApplyHandOffText('update'), /Update Job Companion/);
  for (const reason of ['scope', 'reconnect'])
    assert.match(aiApplyHandOffText(reason, { surface: 'worker' }), /AI_APPLY_PROFILE_DIR to a new directory/);
});

test('connection helpers: fingerprint, pairing codes and build kind', async () => {
  assert.equal(
    await accountFingerprintFor('p1'),
    createHash('sha256').update('linear-jobs-account:p1').digest('hex').slice(0, 32),
  );
  assert.equal(normalizePairingCode('abcd-efgh'), 'ABCDEFGH');
  assert.equal(normalizePairingCode(' oiL1 2345 '), '01112345');
  assert.equal(normalizePairingCode('abc'), '');
  assert.equal(normalizePairingCode('ABCD-EFGU'), '', 'U is not Crockford base32');
  assert.equal(companionBuildKind({ update_url: 'https://clients2.google.com/service/update2/crx' }, ''), 'store');
  assert.equal(companionBuildKind({}, 'https://jobs.example.test'), 'workspace');
  assert.equal(companionBuildKind({}, ''), 'dev');
});

test('the bridge relays applicationsChanged and connectionChanged events to the Jobs page only', () => {
  const source = readFileSync(new URL('../linearbits-bridge.js', import.meta.url), 'utf8');
  let runtimeListener;
  const posted = [];
  const context = {
    window: {
      location: { origin: 'https://linearbits.com', pathname: '/jobs/pipeline' },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      postMessage(message, origin) {
        posted.push({ message, origin });
      },
    },
    document: { documentElement: { dataset: {} } },
    CustomEvent: class {},
    chrome: {
      runtime: {
        id: 'ext-1',
        sendMessage: async () => ({ ok: true }),
        getManifest: () => ({ version: '0.9.0' }),
        onMessage: { addListener(listener) { runtimeListener = listener; }, removeListener() {} },
      },
    },
  };
  context.globalThis = context;
  runInNewContext(source, context);
  runtimeListener({ action: 'bridge:event', type: 'applicationsChanged', data: { ids: ['app-1', 7] } }, { id: 'ext-1' });
  runtimeListener({ action: 'bridge:event', type: 'secretDump', data: { token: 'x' } }, { id: 'ext-1' });
  runtimeListener({ action: 'bridge:event', type: 'applicationsChanged', data: { ids: ['x'] } }, { id: 'other-ext' });
  assert.deepEqual(JSON.parse(JSON.stringify(posted)), [
    {
      message: { channel: 'linear-job-companion', source: 'linearbits-extension', type: 'applicationsChanged', bridgeId: 'ext-1', ids: ['app-1', '7'] },
      origin: 'https://linearbits.com',
    },
  ]);
  context.window.location.pathname = '/learn';
  runtimeListener({ action: 'bridge:event', type: 'applicationsChanged', data: { ids: ['app-2'] } }, { id: 'ext-1' });
  assert.equal(posted.length, 1);
});
