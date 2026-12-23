import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/tokens.css';
import '@cad/benchmark/view/bench.css';
import { BenchmarksPage } from './BenchmarksPage';

const root = document.getElementById('root');
if (!root) throw new Error('The Benchmarks page needs a #root element.');
createRoot(root).render(
  <StrictMode>
    <BenchmarksPage />
  </StrictMode>,
);
