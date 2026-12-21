import { createRoot } from 'react-dom/client';
import { DEFAULT_DOCK_EDGE, isDockEdge } from './catalog';
import { Dock } from './Dock';
import './dock.css';

const root = createRoot(document.getElementById('root')!);

// The edge decides the bar's shape, so it is read before the first render sizes the window.
void chrome.storage.local
  .get('captureDockEdge')
  .then(({ captureDockEdge }) => captureDockEdge)
  .catch(() => undefined)
  .then((edge) => root.render(<Dock initialEdge={isDockEdge(edge) ? edge : DEFAULT_DOCK_EDGE} />));
