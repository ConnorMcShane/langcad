// Program text to a built part: compile, build, measure. One path for the app's assistant, the command line and the tests.

import { withContacts } from './resting';
import { Solid } from './solid';
import { applyConfiguration, compileProgram, type BlobSource, type BodyState, type Compiled, type GeometryKernel, type RegenResult, type Regenerator, type TessellatedBody, type TessellationQuality } from '@cad/document';
import { jointsOf, NOTHING_MOVES, type Mechanism } from './moving';
import { bodiesOf, reportOf, type BuildReport } from './report';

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

/** The mesh of each body as built. A body that no step changed is the same one in the next build, and keeps its mesh. */
const drawn = new WeakMap<BodyState, TessellatedBody>();

let generation = 0;

export interface BuildOptions {
  readonly id?: string;
  readonly blobs?: BlobSource;
  /** Only builds, for a question about the bodies: no meshes, no checks, and a report with nothing but the bodies. */
  readonly unchecked?: boolean;
}

export async function buildProgram(engine: BuildEngine, source: string, options: BuildOptions = {}): Promise<Built> {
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
  if (options.unchecked) return { compiled, result, meshes: new Map(), report: { ...reportOf(compiled, null), bodies: bodiesOf(compiled, result) }, mechanism: NOTHING_MOVES };
  const meshes = new Map<string, TessellatedBody>();
  for (const [id, b] of result.bodies) {
    if (compiled.document.bodies.find((x) => x.id === id)?.visible === false) continue;
    let mesh = drawn.get(b);
    if (!mesh) drawn.set(b, (mesh = await engine.kernel.tessellate(b.token, QUALITY)));
    meshes.set(id, mesh);
  }
  const joints = jointsOf(compiled, result);
  const mechanism = joints.rests ? withContacts(joints, new Map([...meshes].flatMap(([id, mesh]) => { const s = Solid.ofMesh(mesh); return s ? [[id, s] as const] : []; }))) : joints;
  return { compiled, result, meshes, report: reportOf(compiled, result, meshes, mechanism), mechanism };
}
