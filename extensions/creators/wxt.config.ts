import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'wxt';
import { recordingToolsViteAliases } from '../../scripts/recording-tools-path.mjs';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  srcDir: 'wxt',
  entrypointsDir: 'entrypoints',
  outDir: 'dist/wxt',
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}',
  publicDir: 'public',
  hooks: {
    'build:publicAssets': (_wxt, files) => {
      const skip = new Set(['manifest.json', 'background.js', 'content.js', 'capture-origins.js']);
      for (let i = files.length - 1; i >= 0; i -= 1) {
        if (skip.has(files[i]?.relativeDest ?? '')) {
          files.splice(i, 1);
        }
      }
      files.push({
        absoluteSrc: resolve(rootDir, 'dist/tools.js'),
        relativeDest: 'tools.js',
      });
    },
  },
  vite: () => ({
    plugins: [react()],
    resolve: {
      alias: recordingToolsViteAliases(),
      dedupe: ['react', 'react-dom', 'lucide-react'],
    },
  }),
  manifest: ({ browser }) => ({
    name: 'LinearBits Creators',
    version: '1.1.0',
    description:
      'Annotate websites with off-camera drawing controls, highlights and a floating teleprompter for your screen recordings.',
    homepage_url: 'https://linearbits.com/capture-extension.html',
    ...(browser === 'chrome' ? { minimum_chrome_version: '116' } : {}),
    icons: {
      16: 'icons/icon16.png',
      32: 'icons/icon32.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    action: {
      default_title: 'Open the LinearBits Creators dock',
      default_icon: 'icons/icon32.png',
    },
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+Q', mac: 'MacCtrl+Shift+D' },
        description: 'Open the capture dock',
      },
      'toggle-prompter': {
        suggested_key: { default: 'Alt+Shift+8', mac: 'MacCtrl+Shift+P' },
        description: 'Open or close the floating teleprompter',
      },
      'prompter-play': {
        suggested_key: { default: 'Alt+Shift+Space', mac: 'MacCtrl+Shift+Space' },
        description: 'Play or pause the script, or go to the next point',
      },
      'clear-marks': {
        suggested_key: { default: 'Alt+Shift+9', mac: 'MacCtrl+Shift+X' },
        description: 'Clear annotations: marks, spotlight, zoom and blur',
      },
    },
    permissions: ['storage', 'scripting', 'system.display', 'contextMenus'],
    host_permissions: ['https://*/*', 'http://*/*'],
    options_page: 'options.html',
    web_accessible_resources: [
      {
        resources: ['camera.html', 'camera.js', 'tokens.css'],
        matches: ['https://*/*', 'http://*/*'],
      },
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'creators@linearbits.com',
              strict_min_version: '128.0',
              data_collection_permissions: { required: ['none'] },
            },
          },
        }
      : {}),
  }),
});
