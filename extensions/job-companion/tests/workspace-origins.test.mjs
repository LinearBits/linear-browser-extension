import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  FIRST_PARTY_HOSTS,
  JOBS_APP_PATH,
  PRODUCTION_WORKSPACE_ORIGINS,
  isJobsAppPath,
  isLoopbackHost,
  isTrustedWorkspaceUrl,
} from '../workspace-origins.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const origins = (source) => [...source.matchAll(/'(https:\/\/[a-z.-]+)(?:\/\*)?'/g)].map((match) => match[1]);

test('the content-script bridge trusts exactly the production workspace origins', () => {
  const bridge = read('linearbits-bridge.js');
  const declared = /PRODUCTION_WORKSPACE_ORIGINS = new Set\(\[([\s\S]*?)\]\)/.exec(bridge);
  assert.ok(declared, 'linearbits-bridge.js no longer declares PRODUCTION_WORKSPACE_ORIGINS');
  assert.deepEqual(new Set(origins(declared[1])), PRODUCTION_WORKSPACE_ORIGINS);
});

test('the manifests and the production build grant the bridge only first-party hosts', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const bridge = manifest.content_scripts.find(({ js }) => js.includes('linearbits-bridge.js'));
  const urls = bridge.matches.map((match) => new URL(match.replace('/*', '/')));
  assert.deepEqual(new Set(urls.filter(({ protocol }) => protocol === 'https:').map(({ hostname }) => hostname)), FIRST_PARTY_HOSTS);
  for (const url of urls.filter(({ protocol }) => protocol !== 'https:')) {
    assert.equal(url.protocol, 'http:', url.href);
    assert.ok(isLoopbackHost(url.hostname), url.href);
  }
  const build = read('scripts/build.mjs');
  const production = /PRODUCTION_HOST_PERMISSIONS = \[([^\]]*)\]/.exec(build);
  assert.deepEqual(new Set(origins(production[1])), PRODUCTION_WORKSPACE_ORIGINS);
  const bridgeMatches = /PRODUCTION_BRIDGE_MATCHES = \[([^\]]*)\]/.exec(build);
  const patterns = [...bridgeMatches[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(
    new Set(patterns),
    new Set([...PRODUCTION_WORKSPACE_ORIGINS].map((origin) => `${origin}${JOBS_APP_PATH}*`)),
  );
});

test('production LinearBits is trusted only inside the Jobs app, in the background and the bridge', () => {
  for (const url of ['https://linearbits.com/jobs', 'https://www.linearbits.com/jobs/apply/ai?view=setup']) {
    assert.ok(isTrustedWorkspaceUrl(url, ''), url);
    assert.ok(isTrustedWorkspaceUrl(url, 'https://linearbits.com'), url);
  }
  for (const url of ['https://linearbits.com/', 'https://linearbits.com/learn', 'https://www.linearbits.com/jobsite']) {
    assert.ok(!isTrustedWorkspaceUrl(url, ''), url);
    assert.ok(!isTrustedWorkspaceUrl(url, 'https://linearbits.com'), url);
  }
  for (const path of ['/jobs', '/jobs/', '/jobs/pipeline']) assert.ok(isJobsAppPath(path), path);
  for (const path of ['/', '/jobsite', '/learn/jobs']) assert.ok(!isJobsAppPath(path), path);
  assert.match(read('linearbits-bridge.js'), /path === '\/jobs' \|\| path\.startsWith\('\/jobs\/'\)/);
});

test('only first-party HTTPS and loopback HTTP workspaces are trusted without a pinned origin', () => {
  for (const url of ['https://linearbits.com/jobs', 'https://www.linearbits.com/jobs/', 'https://learn-dev.linearbits.com/x', 'http://localhost:5173/', 'http://127.0.0.1:3000/']) {
    assert.ok(isTrustedWorkspaceUrl(url, ''), url);
  }
  for (const url of ['https://evil.linearbits.com/', 'http://linearbits.com/', 'https://linearbits.com.evil.test/', 'https://localhost/', 'file:///tmp/x', 'not a url']) {
    assert.ok(!isTrustedWorkspaceUrl(url, ''), url);
  }
});

test('a pinned workspace trusts itself, and production trusts both of its spellings', () => {
  assert.ok(isTrustedWorkspaceUrl('http://localhost:5173/jobs', 'http://localhost:5173'));
  assert.ok(!isTrustedWorkspaceUrl('https://linearbits.com/', 'http://localhost:5173'));
  assert.ok(isTrustedWorkspaceUrl('https://www.linearbits.com/jobs', 'https://linearbits.com'));
  assert.ok(!isTrustedWorkspaceUrl('https://learn-dev.linearbits.com/', 'https://linearbits.com'));
});
