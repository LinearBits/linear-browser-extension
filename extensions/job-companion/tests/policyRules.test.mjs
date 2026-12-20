import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { policyRulesDocument } from '../policy-rules.js';
import { createPolicyEngine } from '../policy-engine.js';
import { extractJobPage } from '../extract.js';
import {
  POLICY_GOLDEN_FIXTURE,
  POLICY_RULES_MODULE,
  renderPolicyRulesModule,
  syncPolicyRules,
} from '../scripts/policy-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engine = createPolicyEngine(policyRulesDocument());
const golden = JSON.parse(await readFile(path.join(root, POLICY_GOLDEN_FIXTURE), 'utf8'));

test('every backend golden case classifies the same way in the extension', () => {
  assert.ok(golden.length >= 40);
  for (const item of golden) {
    const got = engine.classifyPolicy(item.text);
    assert.deepEqual(
      {
        sponsorship: got.sponsorship,
        clearance: got.clearance,
        citizenship: got.citizenship,
        relocation: got.relocationOffered,
      },
      item.want,
      item.name,
    );
  }
});

test('version 2 negation: stop characters, colon forms and negated offers', () => {
  const doc = policyRulesDocument();
  assert.equal(doc.version, 2);
  assert.equal(doc.policy.negation.stopChars, '\n.;!?');
  assert.equal(engine.classifyPolicy('we will not be able to sponsor visas').sponsorship, 'no');
  const notRequired = engine.classifyPolicy('Security Clearance: Not Required');
  assert.equal(notRequired.clearance, false);
  assert.equal(notRequired.sponsorship, '');
  const nextLine = engine.classifyPolicy('Remote: No\nTop Secret clearance required');
  assert.equal(nextLine.clearance, true);
  assert.equal(nextLine.sponsorship, 'no');
  assert.equal(engine.classifyPolicy('Remote: No Top Secret clearance required').clearance, false);
  assert.equal(engine.classifyPolicy('We are not willing to sponsor.').sponsorshipYes, false);
  assert.equal(engine.classifyPolicy('Happy to sponsor the right candidate.').sponsorship, 'yes');
});

const docWith = (description, title = 'Systems Engineer') => ({
  title,
  querySelectorAll(selector) {
    return selector.includes('ld+json')
      ? [
          {
            textContent: JSON.stringify({
              '@type': 'JobPosting',
              title,
              hiringOrganization: { name: 'Acme' },
              description,
            }),
          },
        ]
      : [];
  },
  querySelector() {
    return null;
  },
});
const signals = (description) =>
  extractJobPage('https://boards.greenhouse.io/acme/jobs/1', docWith(description)).insights
    .policySignals;

test('extraction keeps line breaks for the policy rules', () => {
  const lines = signals('<p>Remote: No</p><p>Top Secret clearance required</p>');
  assert.equal(lines.securityClearance, 'required');
  assert.equal(lines.sponsorship, 'no');
  assert.equal(
    signals('<ul><li>Security Clearance: Not Required</li></ul>').securityClearance,
    'none',
  );
  const refusal = signals('<p>We will not be able to sponsor visas for this role.</p>');
  assert.equal(refusal.sponsorship, 'no');
  assert.equal(refusal.visaSponsorship, 'none');
  assert.ok(refusal.evidence.some((item) => /able to sponsor/i.test(item)));
  const uk = signals(
    '<p>You must hold SC clearance. We cannot offer Skilled Worker sponsorship.</p>',
  );
  assert.equal(uk.securityClearance, 'required');
  assert.equal(signals('<p>No relocation assistance.</p>').relocation, 'none');
  assert.equal(signals('<p>Relocation package provided.</p>').relocation, 'offered');
});

test('posting health reads the backend table: weights, labels and full-text rules', () => {
  const description = 'We are building a talent pool on behalf of our client. '.repeat(3);
  const flags = engine.healthFlags({ company: 'Acme', description, fullText: false });
  assert.deepEqual(
    flags.map((flag) => flag.code),
    ['evergreen_pool', 'third_party_recruiter'],
  );
  const evergreen = policyRulesDocument().health.rules.find(
    (rule) => rule.code === 'evergreen_pool',
  );
  assert.equal(flags[0].weight, evergreen.weight);
  assert.equal(flags[0].label, evergreen.label);
  const full = engine.healthFlags({ description: 'Short role text.', fullText: true });
  assert.deepEqual(
    full.map((flag) => flag.code),
    ['pay_undisclosed', 'vague_scope'],
  );
  assert.deepEqual(
    engine
      .healthFlags({ description: 'Short role text.', fullText: true, payDisclosed: true })
      .map((f) => f.code),
    ['vague_scope'],
  );
  assert.deepEqual(
    engine.healthFlags({ description: 'Fine.', head: 'Reposted 2 days ago' }).map((f) => f.code),
    ['reposted'],
  );

  const job = extractJobPage(
    'https://boards.greenhouse.io/acme/jobs/1',
    docWith('Join our evergreen requisition as a rockstar engineer.'),
  );
  const codes = job.insights.postingHealth.flags.map((flag) => flag.code);
  assert.ok(
    codes.includes('evergreen_pool') && codes.includes('vague_scope'),
    JSON.stringify(codes),
  );
});

test('scam rules skip warnings and legitimate checks, and keep their evidence', () => {
  assert.deepEqual(
    engine.scamFlags('We run background checks before an offer. Never pay a fee to apply.'),
    [],
  );
  const [flag] = engine.scamFlags('The interview happens on Telegram only. Thanks!');
  assert.equal(flag.code, 'scam_chat');
  assert.match(flag.evidence, /Telegram/);
  assert.equal(
    engine.scamFlags('You will receive a check for $3,000 to buy a laptop.')[0].code,
    'scam_check',
  );
});

test('every pattern compiles as a plain case-insensitive JavaScript RegExp', () => {
  const doc = policyRulesDocument();
  const patterns = [];
  for (const key of [
    'sponsorshipNo',
    'sponsorshipYes',
    'clearance',
    'citizenship',
    'relocationOffered',
  ]) {
    patterns.push(...doc.policy[key].map((rule) => rule.pattern));
  }
  patterns.push(
    doc.policy.negation.before,
    doc.policy.negation.after,
    doc.policy.sponsorshipYesNegation.before,
  );
  patterns.push(...doc.health.rules.map((rule) => rule.pattern).filter(Boolean));
  patterns.push(...doc.scam.rules.flatMap((rule) => [rule.pattern, rule.unless].filter(Boolean)));
  for (const pattern of patterns) {
    assert.doesNotMatch(pattern, /\(\?<[=!]|\(\?[a-z]+[):]/, pattern);
    assert.doesNotThrow(() => new RegExp(pattern, doc.flags));
  }
});

test('extract.js and companion-kit carry no copies of the rule regexes outside the inlined rules', async () => {
  const files = [
    'extract-url.js',
    'extract-policy.js',
    'extract-parsers.js',
    'extract-details.js',
    'extract-linkedin-post.js',
    'extract-job-dom.js',
    'extract-insights.js',
    'extract-contacts.js',
    'extract-feed.js',
    'extract.js',
    'companion-kit-policy.js',
    'companion-kit-rating.js',
    'companion-kit-outreach.js',
    'companion-kit.js',
  ];
  for (const file of files) {
    const source = await readFile(path.join(root, file), 'utf8');
    const outside = source.replace(/\/\/ <inline policy-rules\.js[\s\S]*?\/\/ <\/inline>/g, '');
    for (const fragment of [
      'sponsor(?:ship',
      'ts\\/sci',
      'u\\.?s\\.?\\s+citizen',
      'talent\\s+pool',
      'gift cards?',
      'telegram|whatsapp',
      'talent pool|evergreen',
    ]) {
      assert.ok(!outside.includes(fragment), `${file} still has ${fragment}`);
    }
    if (file === 'companion-kit-policy.js') {
      assert.match(source, /\/\/ <inline policy-rules\.js policy-engine\.js>/);
    }
    if (file === 'extract-policy.js') {
      assert.match(source, /\/\/ <inline policy-engine\.js>/);
    }
    if (file === 'extract.js') {
      assert.match(source, /from '\.\/policy-rules\.js'/);
      assert.match(source, /from '\.\/extract-policy\.js'/);
    }
  }
});

test('the build imports only reviewed backend rules and golden cases', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'policy-rules-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const extension = path.join(dir, 'ext');
  const backend = path.join(dir, 'linear-job');
  await mkdir(path.join(backend, 'backend/jobs/policyrules/testdata'), { recursive: true });
  await mkdir(extension, { recursive: true });
  const rules = await readFile(path.join(root, POLICY_RULES_MODULE), 'utf8');
  const source = `${JSON.stringify(policyRulesDocument(), null, 2)}\n`;
  await writeFile(path.join(backend, 'backend/jobs/policyrules/rules.json'), source);
  const casesPath = path.join(backend, 'backend/jobs/policyrules/testdata/policy_golden.json');
  const cases = await readFile(path.join(root, POLICY_GOLDEN_FIXTURE), 'utf8');
  await writeFile(casesPath, cases);
  const env = { LINEAR_JOB_ROOT: backend };

  assert.equal(renderPolicyRulesModule(source), rules, 'the committed copy matches its rules');
  let result = await syncPolicyRules(extension, { env });
  assert.deepEqual(result.stale, [POLICY_RULES_MODULE, POLICY_GOLDEN_FIXTURE]);
  result = await syncPolicyRules(extension, { env, write: true });
  assert.equal((await syncPolicyRules(extension, { env })).stale.length, 0);
  assert.equal(await readFile(path.join(extension, POLICY_RULES_MODULE), 'utf8'), rules);

  const changed = JSON.parse(source);
  changed.version += 1;
  await writeFile(
    path.join(backend, 'backend/jobs/policyrules/rules.json'),
    JSON.stringify(changed),
  );
  await assert.rejects(
    syncPolicyRules(extension, { env, write: true }),
    /Unreviewed Linear Jobs input .*rules\.json/,
  );
  assert.equal(await readFile(path.join(extension, POLICY_RULES_MODULE), 'utf8'), rules);
  await writeFile(path.join(backend, 'backend/jobs/policyrules/rules.json'), source);
  await writeFile(casesPath, '[]\n');
  await assert.rejects(
    syncPolicyRules(extension, { env, write: true }),
    /Unreviewed Linear Jobs input .*policy_golden\.json/,
  );
  assert.equal(await readFile(path.join(extension, POLICY_GOLDEN_FIXTURE), 'utf8'), cases);

  const missing = await syncPolicyRules(extension, { env: {} });
  assert.equal(typeof missing.available, 'boolean');
  await assert.rejects(
    syncPolicyRules(extension, { env: { LINEAR_JOB_ROOT: path.join(dir, 'nowhere') } }),
  );
});
