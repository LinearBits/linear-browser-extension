// Runs job-overlay-{ui,tools}.js + job-overlay.js in a happy-dom window and hands the test
// the overlay's shadow root. The root is closed, so `host.shadowRoot` is null for the page
// and for tests alike; the harness keeps the root that attachShadow returns while loading.
import { readFileSync } from 'node:fs';

const uiSource = readFileSync(new URL('../job-overlay-ui.js', import.meta.url), 'utf8');
const filterSource = readFileSync(new URL('../job-overlay-filter.js', import.meta.url), 'utf8');
const toolsSource = readFileSync(new URL('../job-overlay-tools.js', import.meta.url), 'utf8');
const renderSource = readFileSync(new URL('../job-overlay-render.js', import.meta.url), 'utf8');

export function loadOverlay(window, source) {
  const attachShadow = window.Element.prototype.attachShadow;
  let shadow = null;
  let mode = null;
  window.Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    if (this.id === 'linear-job-companion-root') {
      shadow = root;
      mode = init?.mode ?? null;
    }
    return root;
  };
  try {
    window.eval(uiSource);
    window.eval(filterSource);
    window.eval(toolsSource);
    window.eval(renderSource);
    window.eval(source);
  } finally {
    window.Element.prototype.attachShadow = attachShadow;
  }
  return {
    controller: window.__linearJobOverlayController,
    host: window.document.getElementById('linear-job-companion-root'),
    shadow,
    mode,
  };
}
