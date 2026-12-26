/**
 * Development-only plan page at /dev/ and /dev/index.html. It reads docs/notes/PLAN.md at build time (Vite ?raw import), so an
 * edit to that file appears on the page without code changes. It is excluded from the production build.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/tokens.css';
import './plan.css';
import planSource from '../../../../docs/notes/PLAN.md?raw';
import { PlanPage } from './PlanPage';
import { followTheme } from './theme';

followTheme();

const root = document.getElementById('root');
if (!root) throw new Error('The plan page needs a #root element in dev/index.html.');
createRoot(root).render(
  <StrictMode>
    <PlanPage source={planSource} />
  </StrictMode>,
);
