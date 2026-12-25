// A page made from the model in a dialog: to read, to print or save as a PDF, or to keep as a file.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { downloadFile } from '../export/ui/download';
import { Icon } from './Icon';
import './page-dialog.css';

export interface MadePage {
  /** In the head of the dialog, such as "Assembly guide". */
  readonly heading: string;
  /** While it is made. */
  readonly wait: string;
  /** The name of the model, for the name of the file. */
  readonly title: string;
  /** The parts of the dialog are found by this name in tests, and the file ends with it. */
  readonly id: string;
  /** Another way to keep it: the name of the button, and the file made from the page. */
  readonly keep?: { readonly label: string; readonly file: (html: string) => Promise<Parameters<typeof downloadFile>[0]> };
  /** What can be done on the page itself: called each time it is shown. Gives back what stops it. */
  readonly onShown?: (page: Document) => () => void;
  /** Makes the page and hands it over as HTML. Gives back what stops it. */
  readonly make: (done: (html: string) => void, failed: (why: string) => void) => () => void;
}

export function PageDialog({ page, onClose, tools }: { page: MadePage; onClose: () => void; tools?: ReactNode }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { heading, id, make, onShown } = page;
  // A page that is made again stays in view until the new one is there, and at the same place.
  const scroll = useRef(0);
  const [shownDoc, setShownDoc] = useState<Document | null>(null);
  useEffect(() => (shownDoc && onShown ? onShown(shownDoc) : undefined), [shownDoc, onShown]);
  useEffect(() => closeRef.current?.focus(), []);
  useEffect(() => {
    setFailed(null);
    return make((next) => {
      scroll.current = frame.current?.contentWindow?.scrollY ?? 0;
      setHtml(next);
    }, (why) => {
      setHtml(null);
      setFailed(why);
    });
  }, [make]);

  const save = (): void => {
    if (html === null) return;
    const name = page.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'model';
    downloadFile({ name: `${name}-${id}.html`, type: 'text/html', bytes: new TextEncoder().encode(html) });
  };

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="dialog page-dialog" data-testid={id}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <header className="dialog-header">
          <h2 id={`${id}-title`}>{heading}</h2>
          <div className="page-dialog-actions">
            <button type="button" className="btn" disabled={html === null} data-testid={`${id}-save`} onClick={save}>Save as a web page</button>
            {page.keep ? <button type="button" className="btn" disabled={html === null} data-testid={`${id}-keep`} onClick={() => void (html !== null && page.keep?.file(html).then(downloadFile))}>{page.keep.label}</button> : null}
            <button type="button" className="btn" disabled={html === null} data-testid={`${id}-print`} title="In the print window you can choose to save it as a PDF" onClick={() => frame.current?.contentWindow?.print()}>Print or save as PDF</button>
            <button ref={closeRef} type="button" className="icon-only" aria-label={`Close ${heading.toLowerCase()}`} data-testid={`${id}-close`} onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        {tools}
        {/* No scripts in the page: the names in it come from the program. */}
        {html !== null ? <iframe ref={frame} title={heading} sandbox="allow-same-origin allow-modals" srcDoc={html} onLoad={(e) => { e.currentTarget.contentWindow?.scrollTo(0, scroll.current); setShownDoc(e.currentTarget.contentDocument); }} data-testid={`${id}-page`} /> : <p className="page-dialog-wait" role="status">{failed !== null ? `It could not be made: ${failed}` : page.wait}</p>}
      </div>
    </div>
  );
}
