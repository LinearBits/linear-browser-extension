import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { extensionNotices } from './extension-notices.mjs';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('each extension and the standalone worker carry the same AGPL text and attribution', async () => {
  const folders = ['extensions/creators', 'extensions/job-companion', 'extensions/leetcode', 'services/ai-apply-worker'];
  const license = await read('LICENSE');
  const notice = await read('NOTICE');
  assert.match(notice, /Based on Linear Jobs by LinearBits/);
  for (const folder of folders) {
    assert.equal(JSON.parse(await read(`${folder}/package.json`)).license, 'AGPL-3.0-or-later', folder);
    assert.equal(await read(`${folder}/LICENSE`), license, folder);
    assert.equal(await read(`${folder}/NOTICE`), notice, folder);
  }
});

test('relative links in the distributed notices resolve inside every ZIP', async () => {
  for (const file of extensionNotices.filter((name) => name.endsWith('.md'))) {
    for (const [, href] of (await read(file)).matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(?:https?:|mailto:|#)/.test(href)) continue;
      assert.ok(extensionNotices.includes(href.split('#')[0]), `${file} links to missing ${href}`);
    }
  }
});

test('Creators notices preserve the bundled libraries’ license texts', async () => {
  const notices = await read('ATTRIBUTIONS.md');
  for (const name of ['react', 'react-dom', 'scheduler', 'lucide-react', 'tailwindcss', 'rolldown']) {
    assert.ok(notices.includes((await read(`node_modules/${name}/LICENSE`)).trim()), name);
  }
  const vite = await read('node_modules/vite/LICENSE.md');
  const core = vite.split('# Licenses of bundled dependencies')[0];
  assert.ok(notices.includes(core.slice(core.indexOf('MIT License')).trim()), 'vite');
});
