import { createRoot } from 'react-dom/client';
import { RecordingTools } from '@linearbits/recording-tools';
import recordingToolsCss from '@linearbits/recording-tools/recordingTools.css?inline';

// The drawing engine for LinearBits pages that do not mount the site overlay themselves.
// It renders marks only: the dock window owns every control, so nothing here is chrome
// that a window capture could pick up. content.js (same isolated world) relays commands.

declare global {
  interface Window {
    __linearbitsCaptureTools?: boolean;
  }
}

if (!window.__linearbitsCaptureTools && document.body) {
  window.__linearbitsCaptureTools = true;
  const host = document.createElement('div');
  // RecordingTools' zapper and redaction skip this id, so the engine never hides itself.
  host.id = 'linearbits-cross-site-tools';
  host.style.cssText =
    'all: initial; position: fixed; inset: 0; z-index: 2147483646; pointer-events: none; --z-recording: 2147483600;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = recordingToolsCss;
  const overlayMount = document.createElement('div');
  const rootMount = document.createElement('div');
  shadow.append(style, rootMount, overlayMount);
  document.documentElement.appendChild(host);
  const root = createRoot(rootMount);
  root.render(
    <RecordingTools
      initialOpen
      showLauncher={false}
      portalTarget={overlayMount}
      zoomTarget={document.body}
    />,
  );
  // content.js asks the engine to step aside once the site's own overlay mounts.
  window.addEventListener(
    'linearbits:capture-engine-retire',
    () => {
      root.unmount();
      host.remove();
      window.__linearbitsCaptureTools = false;
    },
    { once: true },
  );
}
