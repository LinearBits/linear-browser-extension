import { defineContentScript } from 'wxt/utils/define-content-script';
import '../../src/content.css';
import '../../src/roomCatalog.js';
import '../../src/roomOverlay.js';
import '../../src/content.js';

export default defineContentScript({
  matches: ['*://leetcode.com/*', '*://*.leetcode.com/*'],
  runAt: 'document_idle',
  main() {
    // Self-initializing content bridge mounts Shadow DOM overlay when loaded.
  },
});
