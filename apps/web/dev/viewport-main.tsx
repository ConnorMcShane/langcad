import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/app/App';
import { bodyCatalog } from '../src/viewport/body-catalog';
import { runViewportCommand } from '../src/viewport/viewport-registry';
import '../src/styles/tokens.css';
import '../src/styles/layout.css';
import '../src/styles/components.css';
import '../src/styles/viewport.css';
import './styles.css';
import { boxWithHole } from './fixtures/box-hole';
import { plate } from './fixtures/plate';
import { permuteFaces } from './fixtures/permute-faces';
import { LARGE_SPHERE, uvSphere } from './fixtures/uv-sphere';
import { runPickingBenchmark, type BenchResult } from './bench/picking-bench';

/** Number of replacements in the resource-growth check. */
const REPLACE_COUNT = 50;

/**
 * Development-only page at /dev/viewport.html. It runs the real app shell with
 * hand-built fixtures added to the body catalog, through the same API that the
 * modelling layer will use. Nothing here is part of the normal app or the production build.
 */
function DevBar() {
  const [message, setMessage] = useState('Pick a fixture to load it into the viewport.');
  const [bench, setBench] = useState<BenchResult | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchError, setBenchError] = useState<string | null>(null);

  const put = (mesh: ReturnType<typeof boxWithHole>, label: string) => {
    const errors = bodyCatalog.getState().putBody(mesh);
    setMessage(errors.length ? `Rejected: ${errors.slice(0, 3).join(' ')}` : `${label} loaded.`);
  };

  const replace = () => {
    if (!bodyCatalog.getState().bodies['box-hole']) put(boxWithHole(), 'Box with hole');
    for (let i = 0; i < REPLACE_COUNT; i++) bodyCatalog.getState().putBody(boxWithHole());
    setMessage(`Replaced the box ${REPLACE_COUNT} times.`);
  };

  const runBench = () => {
    setBenchRunning(true);
    setBenchError(null);
    runPickingBenchmark()
      .then((result) => {
        setBench(result);
        (window as unknown as { __benchResult?: BenchResult }).__benchResult = result;
      })
      .catch((err: unknown) => setBenchError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBenchRunning(false));
  };

  return (
    <>
      <div className="dev-bar" role="region" aria-label="Fixtures (development only)">
        <button type="button" data-testid="dev-load-box" onClick={() => put(boxWithHole(), 'Box with hole')}>
          Box with hole
        </button>
        <button
          type="button"
          data-testid="dev-load-large"
          onClick={() => put(uvSphere(LARGE_SPHERE), 'Large generated mesh (500k triangles)')}
        >
          Large mesh 500k
        </button>
        <button type="button" data-testid="dev-load-plate" onClick={() => put(plate('plate', [120, 120, 0]), '5 mm plate (off the origin planes)')}>
          5 mm plate
        </button>
        <button
          type="button"
          data-testid="dev-replace-reordered"
          onClick={() => {
            // Same geometry, faces stored in reverse: every face index changes, but the keys do not.
            put(permuteFaces(boxWithHole(), [6, 5, 4, 3, 2, 1, 0]), 'Box with hole, faces reordered');
          }}
        >
          Replace box, faces reordered
        </button>
        <button type="button" data-testid="dev-replace" onClick={replace}>
          Replace box x{REPLACE_COUNT}
        </button>
        <button type="button" data-testid="dev-remove" onClick={() => bodyCatalog.getState().removeBody('box-hole')}>
          Remove box
        </button>
        <button type="button" data-testid="dev-clear" onClick={() => bodyCatalog.getState().clearBodies()}>
          Clear
        </button>
        <button type="button" data-testid="dev-fit" onClick={() => runViewportCommand({ type: 'fit' })}>
          Fit
        </button>
        <button type="button" data-testid="dev-bench" onClick={runBench} disabled={benchRunning}>
          {benchRunning ? 'Benchmarking…' : 'Picking benchmark'}
        </button>
        <span className="dev-message" data-testid="dev-message" role="status">
          {message}
        </span>
        {benchError ? (
          <pre className="dev-bench" role="alert" data-testid="dev-bench-error">
            {benchError}
          </pre>
        ) : null}
        {bench ? (
          <pre className="dev-bench" data-testid="dev-bench-result">
            {JSON.stringify(bench, null, 2)}
          </pre>
        ) : null}
      </div>
    </>
  );
}

function DevPage() {
  return (
    <>
      <App />
      <DevBar />
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <DevPage />
  </StrictMode>,
);
