// The assembly guide in a dialog: to read, to print or save as a PDF, or to keep as a file.
import { useEffect, useRef, useState } from 'react';
import type { GuideInput } from '@cad/engine/assembly-guide';
import { downloadFile } from '../export/ui/download';
import { Icon } from '../ui/Icon';
import { runGuide } from './run-guide';

export function AssemblyGuideDialog({ input, onClose }: { input: GuideInput; onClose: () => void }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const page = useRef<HTMLIFrameElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);
  useEffect(() => {
    setHtml(null);
    setFailed(null);
    return runGuide(input, setHtml, setFailed);
  }, [input]);

  const save = (): void => {
    if (html === null) return;
    const name = input.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'assembly';
    downloadFile({ name: `${name}-assembly-guide.html`, type: 'text/html', bytes: new TextEncoder().encode(html) });
  };

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        role="dialog" aria-modal="true" aria-labelledby="assembly-guide-title" className="dialog assembly-guide" data-testid="assembly-guide"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <header className="dialog-header">
          <h2 id="assembly-guide-title">Assembly guide</h2>
          <div className="assembly-guide-actions">
            <button type="button" className="btn" disabled={html === null} data-testid="assembly-guide-save" onClick={save}>Save as a web page</button>
            <button type="button" className="btn" disabled={html === null} data-testid="assembly-guide-print" title="In the print window you can choose to save it as a PDF" onClick={() => page.current?.contentWindow?.print()}>Print or save as PDF</button>
            <button ref={closeRef} type="button" className="icon-only" aria-label="Close assembly guide" data-testid="assembly-guide-close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        {/* No scripts in the page: the names in it come from the program. */}
        {html !== null ? <iframe ref={page} title="Assembly guide" sandbox="allow-same-origin allow-modals" srcDoc={html} data-testid="assembly-guide-page" /> : <p className="assembly-guide-wait" role="status">{failed !== null ? `The guide could not be made: ${failed}` : 'Drawing the steps…'}</p>}
      </div>
    </div>
  );
}
