// The kit shared with the popup, loaded in order for the service worker.
import './companion-kit-policy.js';
import './companion-kit-rating.js';
import './companion-kit-outreach.js';
import './companion-kit-match.js';
import './companion-kit-sites.js';
import './companion-kit-search.js';
import './companion-kit-needs.js';
import './companion-kit-plan.js';
import './companion-kit-journal.js';
import './companion-kit-tools.js';
import './companion-kit-decoder.js';
import './companion-kit-calc.js';
import './companion-kit.js';

export const companionKit = globalThis.LinearJobKit;
