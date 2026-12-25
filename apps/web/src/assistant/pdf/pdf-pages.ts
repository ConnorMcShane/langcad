// Turns the pages of a PDF into pictures, on this computer. The reader (pdf.js by Mozilla) is large, so this file is
// loaded only when somebody attaches a PDF. Reading runs in the reader's own worker.

import { GlobalWorkerOptions, VerbosityLevel, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// What a PDF may need and not bring along: symbol fonts, tables for Asian text, and the readers of two picture formats that
// scanners use. Only the addresses are in the bundle; a file is fetched when a page asks for it. The Liberation fonts in the
// package are left out for their licence (ADR-040): the fonts of the computer stand in.
const FILES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>(
      [
        '../../../../../node_modules/pdfjs-dist/standard_fonts/*.pfb',
        '../../../../../node_modules/pdfjs-dist/cmaps/*.bcmap',
        '../../../../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
      ],
      { query: '?url', import: 'default', eager: true },
    ),
  ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]),
);

class PackagedFiles {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = FILES[filename];
    if (!url) throw new Error(`${filename} is not part of the app`);
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${filename} could not be loaded`);
    return new Uint8Array(await answer.arrayBuffer());
  }
}

/** A picture larger than this is stored as a JPEG: a scan, not a drawing with thin lines. */
const MAX_PNG_BYTES = 1_500_000;

export interface PdfPages {
  readonly count: number;
  /** Page 1 is the first. The longer side of the picture gets this many pixels. */
  picture(page: number, longSide: number): Promise<{ bytes: Uint8Array; type: 'image/png' | 'image/jpeg' }>;
  close(): void;
}

const toBlob = (canvas: HTMLCanvasElement, type: string): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the page could not be drawn'))), type, 0.9));

export async function openPdf(bytes: Uint8Array): Promise<PdfPages> {
  GlobalWorkerOptions.workerSrc = workerUrl;
  // The reader takes the bytes over, so it gets its own copy.
  const task = getDocument({ data: bytes.slice(), BinaryDataFactory: PackagedFiles, useWorkerFetch: false, useSystemFonts: true, verbosity: VerbosityLevel.ERRORS });
  const pdf = await task.promise.catch((e: unknown) => {
    void task.destroy();
    throw new Error(e instanceof Error && e.name === 'PasswordException' ? 'is locked with a password' : 'cannot be read as a PDF');
  });
  // One page at a time: a sheet of 2000 pixels takes some memory.
  let last: Promise<unknown> = Promise.resolve();
  let closed = false;
  return {
    count: pdf.numPages,
    picture(number, longSide) {
      const next = last.then(async () => {
        if (closed) throw new Error('was closed');
        const page = await pdf.getPage(number);
        const natural = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: longSide / Math.max(natural.width, natural.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await page.render({ canvas, viewport, background: '#ffffff' }).promise;
        let blob = await toBlob(canvas, 'image/png');
        if (blob.size > MAX_PNG_BYTES) blob = await toBlob(canvas, 'image/jpeg');
        page.cleanup();
        canvas.width = 0;
        return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type === 'image/jpeg' ? ('image/jpeg' as const) : ('image/png' as const) };
      });
      last = next.catch(() => undefined);
      return next;
    },
    close() {
      closed = true;
      void task.destroy();
    },
  };
}
