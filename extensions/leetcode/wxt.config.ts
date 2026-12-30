import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const iconsDir = resolve(rootDir, 'src/icons');

export default defineConfig({
  srcDir: 'wxt',
  entrypointsDir: 'entrypoints',
  outDir: 'dist/wxt',
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}',
  publicDir: 'wxt/public',
  hooks: {
    'build:publicAssets': async (_wxt, files) => {
      for (const name of await readdir(iconsDir)) {
        if (!name.endsWith('.png')) continue;
        files.push({
          absoluteSrc: resolve(iconsDir, name),
          relativeDest: `icons/${name}`,
        });
      }
    },
  },
  manifest: ({ browser }) => ({
    name: 'LinearBits - Spatial Memory Rooms for LeetCode',
    version: '1.0.2',
    description:
      'Unlock instant spatial algorithm retention: overlays 1:12 miniature memory rooms and invariant landmarks on LeetCode problems.',
    homepage_url: 'https://linearbits.com/learn/memory/rooms',
    icons: {
      16: 'icons/icon16.png',
      32: 'icons/icon32.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    action: {
      default_title: 'LinearBits for LeetCode',
      default_icon: {
        16: 'icons/icon16.png',
        32: 'icons/icon32.png',
        48: 'icons/icon48.png',
        128: 'icons/icon128.png',
      },
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'leetcode@linearbits.com',
              strict_min_version: '128.0',
              data_collection_permissions: { required: ['none'] },
            },
          },
        }
      : {}),
  }),
});
