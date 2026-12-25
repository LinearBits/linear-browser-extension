// The kit shared with the popup, loaded in order for the service worker.
import './companion-kit-policy.js';
import './companion-kit-rating.js';
import './companion-kit-outreach.js';
import './companion-kit-match.js';
import './companion-kit-sites.js';
import './companion-kit-search.js';
import './companion-kit-needs.js';
import './companion-kit-plan.js';
import './companion-kit-history.js';
import './companion-kit-brief.js';
import './companion-kit-people.js';
import './companion-kit-prep.js';
import './companion-kit-zones.js';
import './companion-kit-tools.js';
import './companion-kit.js';

export const companionKit = globalThis.LinearJobKit;
