import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import '../companion-kit-policy.js';
import '../companion-kit-rating.js';
import '../companion-kit-outreach.js';
import '../companion-kit.js';
import { localAtsFallback } from '../background-helpers.js';
import { loadOverlay } from './overlayHarness.mjs';
import { popupRuntime, popupScriptUrl } from './popupHarness.mjs';

const kit = globalThis.LinearJobKit;
const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

test('fitScoreSource names the server scorer and labels local scores as an offline estimate', () => {
  assert.match(
    kit.fitScoreSource({ scorerVersion: 'hybrid-v1', lexiconScore: 58, vectorScore: 80 }).title,
    /hybrid-v1 .*keywords 58, semantic 80/,
  );
  assert.match(
    kit.fitScoreSource({ scorerVersion: 'lexicon-v1', lexiconScore: 61 }).title,
    /lexicon-v1 \(keyword match: keywords 61\)/,
  );
  assert.match(
    kit.fitScoreSource({ scorerVersion: 'lexicon-semantic-v1' }).title,
    /semantic skill credit/,
  );
  assert.equal(kit.fitScoreSource({}).title, 'Linear Jobs score');
  const local = kit.fitScoreSource({ source: 'local-fallback' });
  assert.equal(local.estimate, true);
  assert.equal(local.label, 'Estimate (offline)');
  assert.match(local.title, /Not comparable with Linear Jobs scores/);
});

test('the local fallback marks itself as an estimate', () => {
  const job = { insights: { skills: ['Go', 'SQL'] } };
  const scored = localAtsFallback(job, { profileSummary: { skills: ['go'] } });
  assert.equal(scored.overallScore, 50);
  assert.equal(scored.estimate, true);
  assert.equal(scored.label, 'Estimate (offline)');
  assert.equal(localAtsFallback(job, null).estimate, true);
});

test('the job overlay shows an offline estimate apart from a Linear Jobs score', async (t) => {
  const source = readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8');
  for (const [state, text, title] of [
    [{ matchScore: 82, matchTitle: 'Linear Jobs score · hybrid-v1' }, '82% match', /hybrid-v1/],
    [
      { matchScore: null, matchEstimate: 40, matchTitle: 'Estimate (offline): x' },
      '40% · Estimate (offline)',
      /Estimate/,
    ],
  ]) {
    const window = new Window({ url: 'https://boards.greenhouse.io/acme/jobs/1' });
    window.chrome = {
      runtime: {
        sendMessage: async () => ({
          ok: true,
          hasJob: true,
          pillEnabled: true,
          status: 'untracked',
          statusLabel: 'Untracked',
          ...state,
        }),
        onMessage: { addListener() {}, removeListener() {} },
      },
    };
    const { controller, shadow } = loadOverlay(window, source);
    t.after(async () => {
      controller.teardown();
      await window.happyDOM.close();
    });
    await controller.refresh();
    const badge = shadow.getElementById('ljMatchBadge');
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, text);
    assert.match(badge.title, title);
  }
});

test('the popup shows the scorer on hover and never replaces a Linear Jobs score with an estimate', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const answers = [
    {
      ok: true,
      overallScore: 64,
      verdict: 'moderate',
      scorerVersion: 'hybrid-v1',
      lexiconScore: 58,
      vectorScore: 80,
      source: 'server',
    },
    {
      ok: true,
      overallScore: 30,
      verdict: 'stretch',
      source: 'local-fallback',
      estimate: true,
      matchedKeywords: ['Go'],
      missingKeywords: ['SQL'],
    },
  ];
  const { context, nodes } = popupRuntime(source, {
    runtime: {
      lastError: null,
      async sendMessage(message) {
        if (message.action === 'getSettings') {
          return {
            ok: true,
            settings: {
              apiBase: 'https://linearbits.com',
              appBase: 'https://linearbits.com/jobs',
              connected: true,
            },
          };
        }
        if (message.action === 'inspect')
          return { ok: true, job: null, status: { status: 'untracked' } };
        if (message.action === 'scoreAts') return answers.shift();
        return { ok: true };
      },
    },
  });
  await tick();
  const job = JSON.stringify({
    title: 'Engineer',
    company: 'Acme',
    description: 'Go and SQL services.',
    insights: { skills: ['Go', 'SQL'] },
  });
  vm.runInContext(`render({ job: ${job}, status: { status: 'saved' } })`, context);

  nodes.get('runAtsScoreBtn').click();
  await tick();
  assert.equal(nodes.get('atsScoreBadge').textContent, '64% · moderate');
  assert.match(nodes.get('atsScoreBadge').title, /hybrid-v1 .*keywords 58, semantic 80/);
  assert.equal(nodes.get('fitRingValue').textContent, '64');
  assert.match(nodes.get('fitRing').title, /hybrid-v1/);

  nodes.get('runAtsScoreBtn').click();
  await tick();
  assert.equal(nodes.get('atsScoreBadge').textContent, '30% · Estimate (offline)');
  assert.match(nodes.get('atsScoreBadge').title, /Not comparable/);
  assert.equal(vm.runInContext('state.matchScore', context), 64);
  assert.equal(vm.runInContext('state.matchEstimate', context), 30);
  assert.equal(nodes.get('fitRingValue').textContent, '64');

  vm.runInContext(`render({ job: ${job}, status: { status: 'saved' } })`, context);
  vm.runInContext(`state.matchEstimate = 30; renderInsights(state.job)`, context);
  assert.equal(nodes.get('fitRingLabel').textContent, 'Est.');
  assert.match(nodes.get('fitRing').getAttribute('aria-label'), /^Estimate \(offline\) score 30/);
});
