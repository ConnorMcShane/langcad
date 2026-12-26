// The engine for a program of one's own, in Node: text in; a report, a picture, a guide, drawings and files for printing out.
//
//   const cad = openCad();
//   const part = await cad.build(text);
//   console.log(part.words());
//   if (part.ok) await writeFile('part.3mf', await part.file('3mf'));
//   await cad.close();
//
// The command line is written with this, so what it can do, a program can do.

import { assemblyGuide, type GuideInput } from './assembly-guide';
import { buildProgram, type Built } from './build';
import { drawingsPage, drawPart } from './drawing';
import { arranged, spread } from './exploded';
import { writeBodies, type FileFormat, type MeshQuality, type Plate } from './files';
import { createHeadlessEngine } from './headless';
import { coloursOf, looksOf, paintOf } from './looks';
import { movedMeshes } from './moving';
import { partHints } from './parts';
import { renderPng, type RenderOptions } from './render';
import { formatReport } from './report';

export interface CadPart {
  /** True when every step was built. What could be built is there also when it is false. */
  readonly ok: boolean;
  readonly built: Built;
  /** The report in words: errors with their lines, sizes, checks for printing, what to buy. */
  words(): string;
  /** A picture as PNG; `apart` draws the parts away from each other. Null when there is nothing to draw. */
  picture(options?: Omit<RenderOptions, 'colours'> & { readonly apart?: boolean }): Promise<Uint8Array | null>;
  /** The assembly guide as one HTML page. Null for fewer than two parts. */
  guide(): Promise<string | null>;
  /** Drawings with sizes as one HTML page, an A4 sheet for each part to make. Null when nothing was built. */
  drawings(): string | null;
  /** The parts as a file. `made` leaves out what is bought. `plate` lays them out for a printer of that size, in 3MF and STL. Null when there is nothing to write. Only until the next build. */
  file(format: FileFormat, options?: { readonly quality?: MeshQuality; readonly made?: boolean; readonly title?: string; readonly plate?: Plate }): Promise<Uint8Array | null>;
}

export interface Cad {
  build(source: string): Promise<CadPart>;
  close(): Promise<void>;
}

export interface CadOptions {
  /** Named in the files that are written. */
  readonly application?: string;
  /** Reads a stored file by its SHA-256, for a program that imports one. */
  readonly blobs?: (sha256: string) => Promise<Uint8Array | undefined>;
}

export function openCad(options: CadOptions = {}): Cad {
  const engine = createHeadlessEngine(options.blobs);
  return {
    build: async (source) => partOf(await buildProgram(engine, source), source),
    close: () => engine.dispose(),
  };

  function partOf(built: Built, source: string): CadPart {
    const { compiled, result, mechanism, meshes, report } = built;
    const title = compiled.document.name;
    const made = report.parts.filter((p) => p.get === 'make' && !p.wire);
    return {
      ok: report.ok,
      built,
      words: () => formatReport(source, report),
      picture: async ({ apart, ...view } = {}) => (await renderPng(apart ? movedMeshes(meshes, spread(arranged(report.fit, mechanism.byHand), 1)) : [...meshes.values()], { ...view, colours: coloursOf(built) })) ?? null,
      async guide() {
        if (report.fit.length < 2 || !result) return null;
        const shown = new Set(report.fit.map((s) => s.body));
        const input: GuideInput = {
          title,
          bodies: new Map([...meshes].filter(([id]) => shown.has(id))),
          names: new Map(report.bodies.map((b) => [b.id, b.name])),
          hints: partHints(compiled.document, mechanism, result.paramValues, result.sketches),
          parts: report.parts,
          drives: mechanism.drives,
          painted: paintOf(looksOf(compiled)),
          ...(mechanism.byHand ? { byHand: mechanism.byHand } : {}),
        };
        return assemblyGuide(input);
      },
      drawings() {
        const parts = made.length > 0 ? made.map((p) => ({ name: p.name, count: p.count, mesh: meshes.get(p.id) })) : report.bodies.filter((b) => b.visible).map((b) => ({ name: b.name, count: 1, mesh: meshes.get(b.id) }));
        const sheets = parts.flatMap(({ mesh, ...p }) => (mesh ? (drawPart({ ...p, mesh }, title) ?? []) : []));
        return sheets.length > 0 ? drawingsPage(title, sheets) : null;
      },
      async file(format, choice = {}) {
        // With one body there is no list of parts: it is what is made.
        const wanted = choice.made && report.parts.length > 0 ? new Set(made.flatMap((p) => p.bodies.map((b) => b.id))) : null;
        const names = new Map(report.bodies.map((b) => [b.id, b.name]));
        const looks = looksOf(compiled);
        const bodies = [...(result?.bodies ?? [])].flatMap(([id, b]) => {
          if (!meshes.has(id) || (wanted && !wanted.has(id))) return [];
          const color = looks.get(id)?.color;
          return [{ token: b.token, name: names.get(id) ?? id, bounds: b.bounds, ...(color ? { color } : {}) }];
        });
        if (bodies.length === 0) return null;
        return writeBodies(engine.kernel.client, { bodies, format, title: choice.title ?? title, application: options.application ?? 'cad', ...(choice.quality ? { quality: choice.quality } : {}), ...(choice.plate ? { plate: choice.plate } : {}) });
      },
    };
  }
}
