// The user guide: a dialog with the pages on the left, search at the top of the list, and the page on the right. It opens
// from the guide button in the top bar and from the shortcut sheet. Everything is bundled, so it works offline.

import { useEffect, useRef } from 'react';
import { Markdown } from '../assistant/ui/Markdown';
import { LicencesPage } from '../legal/LicencesPage';
import { Icon } from '../ui/Icon';
import { GUIDE_PAGES, pageById, searchPages, type GuidePage, type GuideSection } from './content';
import { LICENCES_PAGE, useGuide } from './guide-state';
import './guide.css';

const SECTIONS: readonly GuideSection[] = ['Guide', 'Part tools', 'Sketch tools'];

/** A test id that is safe in a selector, from a page id such as "tools/part/extrude". */
export function navTestId(id: string): string {
  return `guide-nav-${id.replace(/[^a-z0-9]+/gi, '-')}`;
}

function NavButton({ id, label, current, onChoose }: { id: string; label: string; current: boolean; onChoose: (id: string) => void }) {
  return (
    <button
      type="button"
      className="guide-nav-item"
      aria-current={current ? 'page' : undefined}
      data-testid={navTestId(id)}
      onClick={() => onChoose(id)}
    >
      {label}
    </button>
  );
}

export function GuideDialog() {
  const page = useGuide((s) => s.page);
  const query = useGuide((s) => s.query);
  const close = useGuide((s) => s.close);
  const choose = useGuide((s) => s.choose);
  const setQuery = useGuide((s) => s.setQuery);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const current: GuidePage | undefined = pageById(page);
  const results = searchPages(query);
  const searching = query.trim().length > 0;

  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        className="dialog guide-dialog"
        data-testid="guide-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        }}
      >
        <header className="dialog-header">
          <h2 id="guide-title">User guide</h2>
          <button ref={closeRef} type="button" className="icon-only" aria-label="Close user guide" onClick={close} data-testid="guide-close">
            <Icon name="close" />
          </button>
        </header>
        <div className="guide-body">
          <nav className="guide-nav" aria-label="Guide pages">
            <input
              type="search"
              className="dialog-input guide-search"
              placeholder="Search the guide"
              aria-label="Search the guide"
              value={query}
              data-testid="guide-search"
              onChange={(e) => setQuery(e.target.value)}
            />
            {searching ? (
              <>
                <h3>{results.length === 0 ? 'No pages found' : `${results.length} found`}</h3>
                {results.map((p) => (
                  <NavButton key={p.id} id={p.id} label={p.title} current={p.id === page} onChoose={choose} />
                ))}
              </>
            ) : (
              SECTIONS.map((section) => {
                const pages = GUIDE_PAGES.filter((p) => p.section === section);
                if (pages.length === 0) return null;
                return (
                  <section key={section}>
                    <h3>{section}</h3>
                    {pages.map((p) => (
                      <NavButton key={p.id} id={p.id} label={p.title} current={p.id === page} onChoose={choose} />
                    ))}
                  </section>
                );
              })
            )}
            {!searching ? (
              <section>
                <h3>Help</h3>
                <NavButton id={LICENCES_PAGE} label="Licences" current={page === LICENCES_PAGE} onChoose={choose} />
              </section>
            ) : null}
          </nav>
          <article className="guide-page" data-testid="guide-page" aria-label={current?.title ?? 'Licences'}>
            {page === LICENCES_PAGE ? (
              <LicencesPage />
            ) : current ? (
              <div key={current.id}>
                <h2>{current.title}</h2>
                {current.coming ? (
                  <p className="guide-coming" data-testid="guide-coming">
                    Coming in a later version. This page describes what is planned.
                  </p>
                ) : null}
                <Markdown source={current.body} />
              </div>
            ) : (
              <p>This page is not in the guide.</p>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}
