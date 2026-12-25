// The Licences page: the third-party software in the app, with each licence text. The data is made by `npm run notices`
// (scripts/third-party-notices.mjs) and loaded only when the page opens, so it adds nothing to the first load.

import { useEffect, useState } from 'react';
import { PRODUCT_NAME } from '@cad/config';
import { LIBRARIES_FILE } from '@cad/config/libraries';
import type { NoticeComponent, NoticeData, NoticePackage } from '../../../../scripts/third-party-notices.mjs';
import './licences.css';

type Loaded = { state: 'loading' } | { state: 'ready'; data: NoticeData } | { state: 'failed' };

/** Loads the generated data once, when the page is first shown. */
export function useNotices(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    import('./third-party.generated.json').then(
      (m) => {
        if (live) setLoaded({ state: 'ready', data: m.default as NoticeData });
      },
      () => {
        if (live) setLoaded({ state: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return loaded;
}

function Texts({ files }: { files: readonly { file: string; label?: string; text: string }[] }) {
  return (
    <>
      {files.map((f) => (
        <figure key={f.file} className="licence-text">
          <figcaption>
            {f.label ? (
              <>
                {f.label} <span className="licence-file">{f.file}</span>
              </>
            ) : (
              <span className="licence-file">{f.file}</span>
            )}
          </figcaption>
          <pre>{f.text}</pre>
        </figure>
      ))}
    </>
  );
}

function PackageRow({ p }: { p: NoticePackage }) {
  return (
    <details className="licence-item">
      <summary>
        <span className="licence-name">
          {p.name} {p.version}
        </span>
        <span className="licence-tag">{p.licence || 'no licence declared'}</span>
      </summary>
      <div className="licence-body">
        {p.homepage ? <p>Homepage: {p.homepage}</p> : null}
        {p.repository ? <p>Source: {p.repository}</p> : null}
        {p.files.length === 0 ? <p>No licence file is in the package. The licence above is the one its package.json declares.</p> : <Texts files={p.files} />}
      </div>
    </details>
  );
}

function ComponentRow({ c }: { c: NoticeComponent }) {
  return (
    <details className="licence-item">
      <summary>
        <span className="licence-name">{c.name}</span>
        <span className="licence-tag">{c.licence}</span>
      </summary>
      <div className="licence-body">
        <p>Version: {c.version}. Shipped with the app: {c.shipped ? 'yes' : 'no'}. {c.where}</p>
        <p>{c.notice}</p>
        {c.sources.length > 0 ? <p>Source: {c.sources.join('; ')}</p> : null}
        {c.note ? <p className="licence-missing">{c.note}</p> : null}
        <Texts files={c.files} />
      </div>
    </details>
  );
}

export function LicencesPage() {
  const loaded = useNotices();
  return (
    <div className="licences" data-testid="licences-page">
      <h2>Licences</h2>
      <p>
        {PRODUCT_NAME} is under the MIT licence. The software below is third-party, and each item keeps its own licence. The same list, as one document, is
        THIRD_PARTY_NOTICES.md in the project.
      </p>
      <p>
        This app uses Open CASCADE Technology for its shapes and PlaneGCS for its sketches, both under the LGPL. You may replace them with your own build: put
        the .wasm file beside the app and write its name in {LIBRARIES_FILE}. docs/LICENCES.md in the project says how.
      </p>
      {loaded.state === 'loading' ? <p role="status">Loading the licence list…</p> : null}
      {loaded.state === 'failed' ? <p role="alert">The licence list could not be loaded. THIRD_PARTY_NOTICES.md in the project has the same text.</p> : null}
      {loaded.state === 'ready' ? (
        <>
          <section>
            <h3>Packages in the app ({loaded.data.packages.length})</h3>
            {loaded.data.packages.map((p) => (
              <PackageRow key={`${p.name}@${p.version}`} p={p} />
            ))}
          </section>
          <section>
            <h3>Parts that are not npm packages</h3>
            {loaded.data.components.map((c) => (
              <ComponentRow key={c.id} c={c} />
            ))}
          </section>
        </>
      ) : null}
    </div>
  );
}
