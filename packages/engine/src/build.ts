// Program text to a built part: compile, build, measure. One path for the app's assistant, the command line and the tests.

import { applyConfiguration, compileProgram, type BlobSource, type Compiled, type GeometryKernel, type RegenResult, type Regenerator, type TessellatedBody, type TessellationQuality } from '@cad/document';
import { mechanismOf, NOTHING_MOVES, type Mechanism } from './moving';
import { reportOf, type BuildReport } from './report';

export interface Built {
  readonly compiled: Compiled;
  readonly result: RegenResult | null;
  /** The meshes of the bodies the program shows. */
  readonly meshes: ReadonlyMap<string, TessellatedBody>;
  readonly report: BuildReport;
  /** How the parts move, on the bodies as built. */
  readonly mechanism: Mechanism;
}

export interface BuildEngine {
  readonly kernel: GeometryKernel;
  readonly regenerator: Regenerator;
}

/** Fine enough to look round in a picture and to find overhangs, coarse enough to be quick. */
const QUALITY: TessellationQuality = { linear: 0.1, angular: 0.25 };

/** The joints of a program on the bodies it made. */
export function jointsOf(compiled: Compiled, result: Pick<RegenResult, 'bodies' | 'sketches'>): Mechanism {
  if (compiled.joints.length === 0) return NOTHING_MOVES;
  return mechanismOf(compiled.joints, result, (sketch, line) => {
    const f = compiled.document.features.find((x) => x.id === sketch);
    const e = f?.kind === 'sketch' ? f.entities.find((x) => x.id === line) : undefined;
    return e?.kind === 'line' ? [e.start, e.end] : undefined;
  });
}

let generation = 0;

export async function buildProgram(engine: BuildEngine, source: string, options: { readonly id?: string; readonly blobs?: BlobSource } = {}): Promise<Built> {
  const compiled = compileProgram(source, options.id !== undefined ? { id: options.id } : {});
  if (compiled.document.features.length === 0) return { compiled, result: null, meshes: new Map(), report: reportOf(compiled, null), mechanism: NOTHING_MOVES };
  // The steps that compiled are built also when others did not, so one report shows both kinds of error.
  const doc = applyConfiguration(compiled.document, compiled.document.activeConfigurationId);
  const more = options.blobs ? { blobs: options.blobs } : {};
  let result = (await engine.regenerator.regenerate(doc, { generation: ++generation, ...more })).current;
  // A body whose last step failed is not in the result. Built again without the failed steps (from the cache), the part so far can
  // be seen and measured, and an error about a face can say which faces there are.
  const failed = new Set(doc.features.filter((f) => !['ok', 'suppressed', 'rolledBack'].includes(result.features.get(f.id)?.state ?? 'blocked')).map((f) => f.id));
  if (failed.size > 0 && failed.size < doc.features.length) {
    const partial = await engine.regenerator.regenerate({ ...doc, features: doc.features.map((f) => (failed.has(f.id) ? { ...f, suppressed: true } : f)) }, { generation: ++generation, ...more });
    result = { ...result, bodies: partial.current.bodies };
  }
  const meshes = new Map<string, TessellatedBody>();
  for (const [id, b] of result.bodies) {
    if (compiled.document.bodies.find((x) => x.id === id)?.visible === false) continue;
    meshes.set(id, await engine.kernel.tessellate(b.token, QUALITY));
  }
  const mechanism = jointsOf(compiled, result);
  return { compiled, result, meshes, report: reportOf(compiled, result, meshes, mechanism), mechanism };
}
