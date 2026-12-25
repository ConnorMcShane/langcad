// Which pages of a long PDF go with the message. It sits above the message box, so it also works in the assistant's own window.
import { useEffect, useRef, useState } from 'react';
import { getAssistantStore, useAssistant } from '../store';

function PageTile({ number, chosen, full, onPick }: { number: number; chosen: boolean; full: boolean; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  // A page is drawn when it comes into view: a data sheet can have hundreds.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const Seen = el.ownerDocument.defaultView?.IntersectionObserver ?? IntersectionObserver;
    const seen = new Seen((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      getAssistantStore().getState().pdfPreview(number).then((u) => alive && setUrl(u), () => alive && setFailed(true));
    });
    seen.observe(el);
    return () => {
      alive = false;
      seen.disconnect();
    };
  }, [number]);
  return (
    <li>
      <button ref={ref} type="button" className={`pdf-page${chosen ? ' is-chosen' : ''}`} aria-pressed={chosen} aria-label={`Page ${number}`} disabled={full && !chosen} data-testid={`pdf-page-${number}`} onClick={onPick}>
        {url ? <img src={url} alt="" /> : <span className="pdf-page-wait">{failed ? 'No preview' : ''}</span>}
        <span className="pdf-page-number">{number}</span>
      </button>
    </li>
  );
}

export function PdfPicker() {
  const pdf = useAssistant((s) => s.pdf);
  if (!pdf) return null;
  return <Picker key={pdf.id} name={pdf.name} pages={pdf.pages} busy={pdf.busy} />;
}

function Picker({ name, pages, busy }: { name: string; pages: number; busy: boolean }) {
  const room = useAssistant((s) => s.imageRoom());
  const [chosen, setChosen] = useState<number[]>([]);
  const store = getAssistantStore();
  const pick = (n: number): void => setChosen((c) => (c.includes(n) ? c.filter((x) => x !== n) : [...c, n].sort((a, b) => a - b)));
  return (
    <section className="pdf-picker" aria-label="Pages to attach" data-testid="pdf-picker">
      <p>
        <strong>{name}</strong> has {pages} pages. Choose the ones with the drawing, up to {room}.
      </p>
      <ul>
        {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
          <PageTile key={n} number={n} chosen={chosen.includes(n)} full={chosen.length >= room} onPick={() => pick(n)} />
        ))}
      </ul>
      <div className="assistant-actions-row">
        <button type="button" className="btn" disabled={chosen.length === 0 || chosen.length > room || busy} data-testid="pdf-attach" onClick={() => void store.getState().attachPdfPages(chosen)}>
          {busy ? 'Attaching…' : chosen.length > 1 ? `Attach ${chosen.length} pages` : 'Attach page'}
        </button>
        <button type="button" className="btn btn-quiet" data-testid="pdf-cancel" onClick={() => store.getState().closePdf()}>
          Cancel
        </button>
      </div>
    </section>
  );
}
