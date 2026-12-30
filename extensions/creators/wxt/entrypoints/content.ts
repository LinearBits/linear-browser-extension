import { defineContentScript } from 'wxt/utils/define-content-script';
import '../../public/capture-origins.js';
import '../../public/content.js';

export default defineContentScript({
  matches: ['https://*/*', 'http://*/*'],
  runAt: 'document_idle',
  allFrames: false,
  main() {
    // Content bridge attaches on load via public/content.js with trusted origins injected.
  },
});
