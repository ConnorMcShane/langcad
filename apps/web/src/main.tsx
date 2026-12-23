import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './styles/tokens.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/viewport.css';
import './styles/feature-tree.css';
import './styles/toolbar.css';
import './styles/looks.css';
import { applyLook } from './app/look';

applyLook();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
