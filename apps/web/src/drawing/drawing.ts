// The Drawing tool: a drawing with sizes for each part that is shown.
import { createStore } from 'zustand/vanilla';
import type { ModelDocument, SheetMark, TessellatedBody } from '@cad/document';
import { partsList } from '@cad/engine/parts';
import type { downloadFile } from '../export/ui/download';
import { zipEntries } from '@cad/engine/files/writers';
import type { DisplayMesh } from '../viewport/display-mesh';
import type { MadePage } from '../ui/PageDialog';
import type { DrawingInput, DrawingReply } from './drawing.worker';

export const drawingStore = createStore<{ readonly open: boolean }>(() => ({ open: false }));
export const openDrawing = (): void => drawingStore.setState({ open: true });
export const closeDrawing = (): void => drawingStore.setState({ open: false });

/** The body with each face on its own, since a flat face and a round one are read apart. */
export function bodyWithFaces(mesh: Pick<DisplayMesh, 'positions' | 'normals' | 'indices' | 'faces' | 'edges' | 'edgePoints'>): TessellatedBody {
  return {
    faces: mesh.faces.map((f, index) => {
      const own = mesh.indices.subarray(f.firstTriangle * 3, (f.firstTriangle + f.triangleCount) * 3);
      const place = new Map<number, number>();
      const indices = Uint32Array.from(own, (i) => {
        if (!place.has(i)) place.set(i, place.size);
        return place.get(i)!;
      });
      const pick = (from: Float32Array): Float32Array => Float32Array.from([...place.keys()].flatMap((i) => [from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!]));
      return { index, positions: pick(mesh.positions), normals: pick(mesh.normals), indices };
    }),
    edges: mesh.edges.map((e, index) => ({ index, points: mesh.edgePoints.slice(e.firstPoint * 3, (e.firstPoint + e.pointCount) * 3) })),
    vertices: [],
  };
}

/** One sheet for each part to make: copies share one, and bought parts need none. With nothing to make, every body gets one. */
export function drawingInput(doc: ModelDocument, meshes: readonly DisplayMesh[], params: Parameters<typeof partsList>[2], sheet: readonly SheetMark[] = [], looks: Parameters<typeof partsList>[3] = new Map()): DrawingInput {
  const shown = new Map(meshes.map((m) => [m.bodyId, m]));
  const bodies = doc.bodies.filter((b) => shown.has(b.id));
  const made = partsList(doc, bodies, params, looks).filter((p) => p.get === 'make' && shown.has(p.id));
  const list = made.length > 0 ? made.map((p) => ({ id: p.id, name: p.name, count: p.count })) : bodies.map((b) => ({ id: b.id, name: b.name, count: 1 }));
  return { title: doc.name, parts: list.map(({ id, name, count }) => ({ id, name, count, mesh: bodyWithFaces(shown.get(id)!), added: sheet.flatMap((m, index) => (m.body === id ? [{ view: m.view, to: m.to, at: m.at, ...(m.from ? { from: m.from } : {}), ...(m.text === undefined ? {} : { text: m.text }), index }] : [])) })) };
}

const fileName = (s: string): string => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'part';

/** The sheets as SVG files: one file for one part, and a zip for more. */
export async function svgFiles(title: string, names: readonly string[], html: string): Promise<Parameters<typeof downloadFile>[0]> {
  const sheets = [...html.matchAll(/<svg [\s\S]*?<\/svg>/g)].map((m) => new TextEncoder().encode(m[0]));
  if (sheets.length === 1) return { name: `${fileName(names[0] ?? title)}.svg`, type: 'image/svg+xml', bytes: sheets[0]! };
  // Two parts may have one name.
  const entries = sheets.map((data, i) => ({ name: `${i + 1}-${fileName(names[i] ?? 'part')}.svg`, data }));
  return { name: `${fileName(title)}-drawings.zip`, type: 'application/zip', bytes: new Uint8Array(await zipEntries(entries)) };
}

export function drawingPage(input: DrawingInput): MadePage {
  return {
    heading: input.parts.length > 1 ? 'Drawings' : 'Drawing',
    wait: 'Drawing the parts…',
    title: input.title,
    id: 'drawing',
    keep: { label: 'Save as SVG', file: (html) => svgFiles(input.title, input.parts.map((p) => p.name), html) },
    make: (done, failed) => {
      const worker = new Worker(new URL('./drawing.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<DrawingReply>) => {
        worker.terminate();
        if ('html' in event.data) done(event.data.html);
        else failed(event.data.failed);
      };
      worker.onerror = (event) => {
        worker.terminate();
        failed(event.message || 'the worker stopped');
      };
      worker.postMessage(input);
      return () => worker.terminate();
    },
  };
}
