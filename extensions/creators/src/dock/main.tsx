import { createRoot } from 'react-dom/client';
import { Dock } from './Dock';
import './dock.css';
import './compact.css';

createRoot(document.getElementById('root')!).render(<Dock />);
