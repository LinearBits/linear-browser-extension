import { defineBackground } from 'wxt/utils/define-background';
import '../../public/background.js';

export default defineBackground({
  type: 'module',
  main() {
    // Background lifecycle and listeners initialize cleanly from public/background.js.
  },
});
