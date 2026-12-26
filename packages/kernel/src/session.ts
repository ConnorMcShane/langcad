/**
 * A kernel session: issues string tokens for bodies, runs KernelOps, and implements the GeometryKernel
 * contract (docs/notes/RESEARCH/PARAMETRIC_ARCHITECTURE.md section 6). Tokens start with the session id, so a
 * token from another session, or from before a crash, is rejected rather than resolved to the wrong body.
 * Nothing here is persisted: tokens and positions are transient.
 */
import { soon } from './soon.js';
import { Kernel, UNIT_TO_MM, type Handle, type KnownSubshapes, type ImportPart, type ImportUnits, type ProfileFace, type SweepResult, type BodyResult, type KernelOptions, Scope } from './kernel.js';
import { InputError, binaryStl, inspectStl, readThreeMf, MAX_IMPORT_BYTES, megabytes, type ThreeMfModel } from './import/index.js';
import type { ImportFileRequest, ImportInspection, ImportPhase } from './import/types.js';
export type { ImportFileRequest, ImportInspection, ImportPhase } from './import/types.js';
import { KernelError, likelyCauseFor } from './errors.js';
import type { Fingerprint, GeometryKernel, HistoryMapping, ImportedPart, KernelOp, KernelResult, OutSubshape, ShapeToken, SubshapeAddr } from './contract.js';
import type { ExtrudeMode, PlanarProfile, Properties, SubKind, SubMeasure, TessellationResult, Vec3 } from './types.js';
import { invalid, vec3 } from './validate.js';
import { buildPath, sweepSolid, type PathRecord } from './sweep.js';
import { fitChainToProfile, membersOf, orderEdges, wireOfChain } from './edge-path.js';
import { loftSolid } from './loft.js';
import { helixCurve } from './helix.js';
import { threadGroove } from './thread.js';
import { chainSheet } from './sheet.js';

interface TokenRecord {
  handle: Handle;
  /** For profile faces: the normal of the frame the profile was drawn on, and the profile's segments. */
  profile?: { normal: Vec3; segments: { label: string; edge: number }[] };
  /** For profile faces: the planar profile it was made from (a sweep rebuilds its loops from this). */
  planar?: PlanarProfile;
  /** For paths: the edge labels and positions, from `path`. */
  path?: PathRecord;
  /** The box round a body, once it was measured. */
  bounds?: Box;
  /** Its faces and edges by position, once they were described. */
  described?: { readonly face: readonly OutSubshape[]; readonly edge: readonly OutSubshape[] };
}
type Box = NonNullable<KernelResult['bounds']>;

/**
 * What is known of the faces and edges that an operation left as they were. A face of the second body can come out turned round
 * (the wall of a cut), so without room between the bodies only the first one counts.
 */
function unchanged(inputs: readonly (TokenRecord | undefined)[], history: readonly HistoryMapping[]): KnownSubshapes {
  const known = { face: new Map<number, Fingerprint>(), edge: new Map<number, Fingerprint>() };
  for (const { relation, from, to } of history) {
    if (relation !== 'same' || to.length !== 1 || to[0]!.kind !== from.kind) continue;
    if (from.kind !== 'face' && from.kind !== 'edge') continue;
    const before = inputs[from.input]?.described?.[from.kind][from.index];
    if (before) known[from.kind].set(to[0]!.index, before.fingerprint);
  }
  return known;
}

/** Bodies whose boxes are this far apart (mm) do not touch. */
const APART = 0.01;
const areApart = (a: Box | undefined, b: Box | undefined): boolean =>
  a !== undefined && b !== undefined && [0, 1, 2].some((k) => a.min[k]! - b.max[k]! > APART || b.min[k]! - a.max[k]! > APART);

let sessionCounter = 0;

export interface SessionOptions extends KernelOptions {
  /** Identifies this session in its tokens. Default: a new unique id. */
  sessionId?: string;
}

export class KernelSession implements GeometryKernel {
  readonly sessionId: string;
  readonly capabilities = { name: 'occt-wasm 5.27.0', history: true } as const;
  readonly #kernel: Kernel;
  readonly #tokens = new Map<ShapeToken, TokenRecord>();
  #next = 0;
  #disposed = false;

  private constructor(kernel: Kernel, sessionId: string) {
    this.#kernel = kernel;
    this.sessionId = sessionId;
  }

  static async create(options: SessionOptions = {}): Promise<KernelSession> {
    const kernel = await Kernel.create(options);
    const id = options.sessionId ?? `k${++sessionCounter}-${Math.random().toString(36).slice(2, 8)}`;
    return new KernelSession(kernel, id);
  }

  /** Tokens and library handles currently held. A leak shows as growth in either. */
  stats(): { tokens: number; liveHandles: number } {
    return { tokens: this.#tokens.size, liveHandles: this.#kernel.liveHandles };
  }

  async run(op: KernelOp, inputs: readonly ShapeToken[], options: { signal?: AbortSignal } = {}): Promise<KernelResult> {
    return this.runSync(op, inputs, options.signal);
  }

  /** The synchronous form of `run`, used by the worker. */
  runSync(op: KernelOp, inputs: readonly ShapeToken[], signal?: AbortSignal): KernelResult {
    this.#assertOpen();
    if (typeof op !== 'object' || op === null || typeof (op as { op?: unknown }).op !== 'string') {
      throw invalid('run', 'the operation must be an object with an `op` name');
    }
    if (!Array.isArray(inputs)) throw invalid(op.op, 'inputs must be an array of tokens');
    if (signal?.aborted) throw new KernelError({ reason: 'CANCELLED', feature: op.op, message: 'cancelled before it started' });
    const handles = inputs.map((t) => this.#resolve(t));
    const need = (n: number) => {
      if (handles.length !== n) throw invalid(op.op, `${op.op} takes ${n} input token(s), got ${handles.length}`);
    };
    switch (op.op) {
      case 'box':
        need(0);
        return this.#primitive(() => this.#kernel.box(op.x, op.y, op.z));
      case 'cylinder':
        need(0);
        return this.#primitive(() => this.#kernel.cylinder(op.radius, op.height));
      case 'sphere':
        need(0);
        return this.#primitive(() => this.#kernel.sphere(op.radius));
      case 'translate': {
        need(1);
        const d = vec3('translate', 'offset', [op.x, op.y, op.z]);
        return this.#finishBody(handles, (s) => this.#kernel.translateBody(handles[0]!, d, s));
      }
      case 'profileFace': {
        need(0);
        const pf = this.#kernel.scoped((s) => this.#kernel.profileFace(op.profile as PlanarProfile, s));
        const token = this.#issue({ handle: pf.face, profile: { normal: pf.normal, segments: pf.segments }, planar: structuredClone(op.profile as PlanarProfile) });
        return this.#result(token, pf.face, []);
      }
      case 'extrudeRect': {
        need(0);
        const { width: w, height: h, depth: d, sideOrigins: s4 } = op;
        const profile: PlanarProfile = {
          frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
          outer: {
            kind: 'path',
            start: [0, 0],
            segments: [
              { kind: 'line', to: [w, 0], label: s4[0] },
              { kind: 'line', to: [w, h], label: s4[1] },
              { kind: 'line', to: [0, h], label: s4[2] },
              { kind: 'line', to: [0, 0], label: s4[3] },
            ],
          },
        };
        // The sweep is finished outside the scope: #finishSweep owns the body from then on, so a failure there
        // must not also be released by the scope.
        const swept = this.#kernel.scoped((s) => {
          const pf = this.#kernel.profileFace(profile, s, false);
          return this.#kernel.extrude(this.#asProfile(pf), { kind: 'oneSide', distance: d, direction: [0, 0, 1] }, s);
        });
        return this.#finishSweep(swept);
      }
      case 'extrude': {
        need(1);
        const rec = this.#profileOf(inputs[0]!, 'extrude');
        return this.#finishSweep(this.#kernel.scoped((s) => this.#kernel.extrude(this.#asProfile(rec, handles[0]!), op.mode as ExtrudeMode, s)));
      }
      case 'revolve': {
        need(1);
        const rec = this.#profileOf(inputs[0]!, 'revolve');
        return this.#finishSweep(
          this.#kernel.scoped((s) => this.#kernel.revolve(this.#asProfile(rec, handles[0]!), op.origin, op.direction, op.angle, s)),
        );
      }
      case 'path': {
        need(0);
        const built = this.#kernel.scoped((s) => buildPath(this.#kernel.occt, s, op.start, op.segments));
        return this.#finishCurve(built.wire, built.record, 'path');
      }
      case 'edgePath': {
        need(1);
        const built = this.#kernel.scoped((s) => {
          const members = membersOf(this.#kernel.occt, s, handles[0]!, op.edges);
          return wireOfChain(this.#kernel.occt, s, orderEdges(members), true);
        });
        return this.#finishCurve(built.wire, built.record, 'path');
      }
      case 'sweep': {
        if (handles.length < 2) throw invalid('sweep', 'a sweep needs at least one profile token and a path token');
        const profiles = inputs.slice(0, -1).map((t) => this.#profileInput(t, 'sweep'));
        const path = this.#pathOf(inputs[inputs.length - 1]!, 'sweep');
        const spec = {
          orientation: op.orientation,
          corner: op.corner,
          ...(op.up !== undefined ? { up: op.up } : {}),
          ...(op.twist !== undefined ? { twist: op.twist } : {}),
        };
        return this.#finishSweep(
          this.#kernel.scoped((s) => {
            // A path of body edges starts where the profile sits: its chain is rebuilt from that start (edge-path.ts).
            const fitted = path.record.edgeChain && profiles[0] ? fitChainToProfile(this.#kernel.occt, s, path.handle, path.record, profiles[0].planar) : { wire: path.handle, record: path.record };
            return sweepSolid(this.#kernel, profiles, { wire: fitted.wire, record: fitted.record }, spec, s);
          }),
        );
      }
      case 'helix': {
        need(0);
        const built = this.#kernel.scoped((s) => helixCurve(this.#kernel, op, s));
        return this.#finishCurve(built.wire, built.record, 'helix');
      }
      case 'thread': {
        need(0);
        return this.#finishSweep(this.#kernel.scoped((s) => threadGroove(this.#kernel, op, s)));
      }
      case 'loft': {
        if (handles.length < (op.startPoint || op.endPoint ? 1 : 2)) throw invalid('loft', 'a loft needs at least two profile tokens, or one and a point');
        const sections = inputs.map((t) => this.#profileInput(t, 'loft'));
        const spec = { ruled: op.ruled, ...(op.startPoint !== undefined ? { startPoint: op.startPoint } : {}), ...(op.endPoint !== undefined ? { endPoint: op.endPoint } : {}) };
        return this.#finishSweep(this.#kernel.scoped((s) => loftSolid(this.#kernel, sections, spec, s)));
      }
      case 'fuse':
      case 'cut':
      case 'intersect': {
        need(2);
        const unify = op.op === 'fuse' ? op.unify !== false : true;
        const [a, b] = [this.#tokens.get(inputs[0]!), this.#tokens.get(inputs[1]!)];
        const apart = areApart(a?.bounds, b?.bounds);
        return this.#finishBody([handles[0]!, handles[1]!], (s) => this.#kernel.boolean(op.op, handles[0]!, handles[1]!, s, true, unify, apart), apart ? [a, b] : [a]);
      }
      case 'fillet': {
        need(1);
        const positions = this.#positions(op.edges, 'edge', 'fillet');
        return this.#finishBody(handles, (s) => this.#kernel.fillet(handles[0]!, positions, op.radius, s));
      }
      case 'chamfer': {
        need(1);
        const positions = this.#positions(op.edges, 'edge', 'chamfer');
        return this.#finishBody(handles, (s) => this.#kernel.chamfer(handles[0]!, positions, op.distance, s));
      }
      case 'shell': {
        need(1);
        const positions = this.#positions(op.faces, 'face', 'shell');
        return this.#finishBody(handles, (s) => this.#kernel.shell(handles[0]!, positions, op.thickness, s));
      }
      case 'unify':
        need(1);
        return this.#finishBody(handles, (s) => this.#kernel.unify(handles[0]!, s));
      case 'transform':
        need(1);
        return this.#finishBody(handles, (s) => this.#kernel.transformBody(handles[0]!, op.matrix, s));
      case 'offsetFaces': {
        need(1);
        const positions = this.#positions(op.faces, 'face', 'offsetFaces');
        return this.#finishBody(handles, (s) => this.#kernel.offsetFaces(handles[0]!, positions, op.distance, s));
      }
      case 'thickenSheet':
        need(1);
        return this.#finishBody(handles, (s) => this.#kernel.thickenSheet(handles[0]!, op.thickness, s));
      case 'draft': {
        need(1);
        const positions = this.#positions(op.faces, 'face', 'draft');
        return this.#finishBody(handles, (s) => this.#kernel.draftFaces(handles[0]!, positions, op.angle, op.direction, op.neutral, s));
      }
      case 'chainSheet': {
        need(0);
        return this.#finishSheet(this.#kernel.scoped((s) => chainSheet(this.#kernel, op.start, op.segments, op.depth, s, op.closed === true)));
      }
      default: {
        const unknown: never = op;
        throw invalid('run', `unknown operation ${String((unknown as { op?: unknown }).op)}`);
      }
    }
  }

  async release(token: ShapeToken): Promise<void> {
    this.releaseSync(token);
  }

  /**
   * Frees a token. A token this session does not hold (never issued, already released, or from another
   * session) is a no-op, as ADR-006 requires: the caller's intent, that the token be gone, already holds.
   */
  releaseSync(token: ShapeToken): void {
    const rec = typeof token === 'string' ? this.#tokens.get(token) : undefined;
    if (!rec) return;
    this.#tokens.delete(token);
    this.#kernel.release(rec.handle);
  }

  async dispose(): Promise<void> {
    this.disposeSync();
  }

  disposeSync(): void {
    if (this.#disposed) return;
    for (const rec of this.#tokens.values()) this.#kernel.release(rec.handle);
    this.#tokens.clear();
    this.#kernel.dispose();
    this.#disposed = true;
  }

  // ---- measurement and files ----------------------------------------------------------------

  /** Face and edge fingerprints of a live body, in position order. */
  describe(token: ShapeToken): { faces: OutSubshape[]; edges: OutSubshape[] } {
    const h = this.#resolve(token);
    return this.#kernel.scoped((s) => this.#kernel.describe(h, s));
  }

  properties(token: ShapeToken): Properties {
    const h = this.#resolve(token);
    return this.#kernel.scoped((s) => this.#kernel.properties(h, s));
  }

  /** The exact geometry of one face, edge or vertex, by its index in the body. Read-only: nothing is changed. */
  measure(token: ShapeToken, kind: SubKind, index: number): SubMeasure {
    const h = this.#resolve(token);
    return this.#kernel.scoped((s) => this.#kernel.measureSub(h, kind, index, s));
  }

  /** The shortest distance between a face, edge or vertex of one body and one of another. Read-only. */
  distance(a: ShapeToken, kindA: SubKind, indexA: number, b: ShapeToken, kindB: SubKind, indexB: number): number {
    const ha = this.#resolve(a);
    const hb = this.#resolve(b);
    return this.#kernel.scoped((s) => this.#kernel.distanceSubs(ha, kindA, indexA, hb, kindB, indexB, s));
  }

  tessellate(token: ShapeToken, linearDeflection: number, angularDeflection: number): TessellationResult {
    const h = this.#resolve(token);
    return this.#kernel.scoped((s) => this.#kernel.tessellate(h, linearDeflection, angularDeflection, s));
  }

  exportStep(token: ShapeToken): string {
    return this.#kernel.exportStep(this.#resolve(token));
  }

  importStep(text: string): ShapeToken {
    this.#assertOpen();
    const h = this.#kernel.scoped((s) => this.#kernel.importStep(text, s));
    return this.#issue({ handle: h });
  }

  exportStl(token: ShapeToken, linearDeflection: number, angularDeflection?: number): Uint8Array {
    return this.exportStlParts([token], linearDeflection, angularDeflection);
  }

  /**
   * Several live bodies as one binary STL in millimetres, triangulated at `linearDeflection` (mm) and
   * `angularDeflection` (radians). Every body is kept; see Kernel.exportStlParts.
   */
  exportStlParts(tokens: readonly ShapeToken[], linearDeflection: number, angularDeflection?: number): Uint8Array {
    this.#assertOpen();
    if (!Array.isArray(tokens)) throw invalid('exportStl', 'the bodies must be an array of tokens');
    return this.#kernel.exportStlParts(
      tokens.map((t) => this.#resolve(t)),
      linearDeflection,
      angularDeflection,
    );
  }

  /**
   * Several live bodies as one STEP text in millimetres. Each part is named by its `name`; the file's top product is
   * `productName`. See Kernel.exportStepParts for how one or several parts are written.
   */
  exportStepParts(parts: readonly { token: ShapeToken; name: string }[], productName: string): string {
    this.#assertOpen();
    if (!Array.isArray(parts)) throw invalid('exportStep', 'the parts must be an array of { token, name }');
    if (typeof productName !== 'string') throw invalid('exportStep', 'the product name must be a string');
    const resolved = parts.map((p) => {
      if (typeof p?.name !== 'string') throw invalid('exportStep', 'each part needs a name');
      return { handle: this.#resolve(p.token), name: p.name };
    });
    return this.#kernel.exportStepParts(resolved, productName);
  }

  importStl(bytes: Uint8Array): ShapeToken {
    this.#assertOpen();
    const h = this.#kernel.scoped((s) => this.#kernel.importStl(bytes, s));
    return this.#issue({ handle: h });
  }

  /**
   * Reads an imported file into one body: STEP (its parts, with names and colours), or an STL or 3MF mesh sewn into solids.
   * A mesh that does not close is kept as its triangles and reported unsewn (`sewn: false`). Runs in the worker. Progress is
   * reported between phases, and a cancel is seen at each phase boundary (a single sewing call cannot be interrupted).
   */
  async importFile(request: ImportFileRequest, hooks: ImportHooks = {}): Promise<KernelResult> {
    this.#assertOpen();
    const { format, units, bytes } = request ?? ({} as ImportFileRequest);
    if (!(bytes instanceof Uint8Array)) throw importError('importFile', 'the file is not a set of bytes');
    if (format !== 'step' && format !== 'stl' && format !== '3mf') throw importError('importFile', 'the file format must be step, stl or 3mf');
    if (!(units in UNIT_TO_MM)) throw importError('importFile', 'the units must be mm, cm, m or in');
    checkSize(bytes);
    // Every handle this import holds. A failure at any point releases all of them, so nothing is left behind.
    const held: Handle[] = [];
    const parts: ImportPart[] = [];
    let token: ShapeToken | undefined;
    let leftOut = 0;
    try {
      hooks.progress?.('reading');
      await turn(hooks);
      if (format === 'step') {
        const text = decodeText(bytes, 'STEP');
        if (!text.startsWith('ISO-10303')) throw importError('importStep', 'the file does not start like a STEP file');
        hooks.progress?.('faces');
        const read = this.#kernel.scoped((s) => this.#kernel.importStepParts(text, s));
        leftOut = read.leftOut;
        for (const p of read.parts) {
          parts.push(p);
          held.push(p.handle);
        }
      } else if (format === 'stl') {
        inspectStlOrThrow(bytes);
        hooks.progress?.('faces');
        await turn(hooks);
        const p = this.#kernel.scoped((s) => this.#kernel.importMeshPart(bytes, units, 'Mesh', s));
        parts.push(p);
        held.push(p.handle);
      } else {
        const model = await readThreeMfOrThrow(bytes);
        if (model.units !== units) {
          throw importError('importFile', `the file declares ${UNIT_NAME[model.units]} as its unit, but this feature expects ${UNIT_NAME[units]}. Reopen the step to import the file again.`);
        }
        for (const obj of model.objects) {
          checkCancelled(hooks);
          hooks.progress?.('sewing', obj.name);
          await turn(hooks);
          const stl = binaryStl(obj.triangles);
          const p = this.#kernel.scoped((s) => this.#kernel.importMeshPart(stl, model.units, obj.name, s));
          parts.push(p);
          held.push(p.handle);
        }
      }
      checkCancelled(hooks);
      await turn(hooks);
      hooks.progress?.('checking');
      let body: Handle;
      if (parts.length > 1) {
        body = this.#kernel.scoped((s) => this.#kernel.combineParts(parts.map((p) => p.handle), s));
        for (const p of parts) this.#kernel.release(p.handle);
        held.length = 0;
        held.push(body);
      } else {
        body = parts[0]!.handle;
      }
      checkCancelled(hooks);
      hooks.progress?.('describing');
      await turn(hooks);
      const sewn = parts.every((p) => p.sewn);
      token = this.#issue({ handle: body });
      const made = this.#finishImported(token, body, parts, sewn);
      return leftOut > 0 ? { ...made, leftOut } : made;
    } catch (e) {
      if (token !== undefined) this.#tokens.delete(token);
      for (const h of held) this.#kernel.release(h);
      throw e;
    }
  }

  /**
   * What an import file holds, read without building any geometry: its format, triangle count and declared unit. Throws a
   * KernelError with a sentence for the user when the file is too large, damaged, or not the format it claims.
   */
  async inspectImport(format: ImportFileRequest['format'], bytes: Uint8Array): Promise<ImportInspection> {
    this.#assertOpen();
    if (!(bytes instanceof Uint8Array)) throw importError('inspectImport', 'the file is not a set of bytes');
    checkSize(bytes);
    if (format === 'stl') {
      const i = inspectStlOrThrow(bytes);
      return { format, bytes: bytes.byteLength, triangles: i.triangles, stlFormat: i.format };
    }
    if (format === '3mf') {
      const model = await readThreeMfOrThrow(bytes);
      return { format, bytes: bytes.byteLength, triangles: model.triangleCount, declaredUnits: model.units, objects: model.objects.length };
    }
    if (format !== 'step') throw importError('inspectImport', 'the file format must be step, stl or 3mf');
    const text = decodeText(bytes, 'STEP');
    if (!text.startsWith('ISO-10303')) throw importError('inspectImport', 'the file does not start like a STEP file');
    return { format, bytes: bytes.byteLength };
  }

  #finishImported(token: ShapeToken, body: Handle, parts: ImportPart[], sewn: boolean): KernelResult {
    const r = this.#result(token, body, []);
    const labels = faceLabels(r.faces);
    const reported: ImportedPart[] = parts.map((p) => ({ name: p.name, ...(p.colour ? { colour: p.colour } : {}), solids: p.solids, sewn: p.sewn }));
    return {
      ...r,
      faces: r.faces.map((f, i) => ({ ...f, origin: labels[i]! })),
      parts: reported,
      sewn,
      volume: sewn ? r.volume : 0,
    };
  }

  // ---- internals ----------------------------------------------------------------------------

  #assertOpen(): void {
    if (this.#disposed) throw new KernelError({ reason: 'UNKNOWN_TOKEN', feature: 'session', message: 'the session is disposed' });
  }

  #unknown(token: ShapeToken): KernelError {
    return new KernelError({
      reason: 'UNKNOWN_TOKEN',
      feature: 'session',
      message: `token ${token} is not live in session ${this.sessionId}`,
      likelyCause:
        'The token was released, was never issued by this session, or came from before the worker restarted. Tokens are not persisted; rebuild the body.',
    });
  }

  #resolve(token: ShapeToken): Handle {
    return this.#record(token).handle;
  }

  #record(token: ShapeToken): TokenRecord {
    this.#assertOpen();
    if (typeof token !== 'string' || !token.startsWith(`${this.sessionId}:`)) throw this.#unknown(String(token));
    const rec = this.#tokens.get(token);
    if (!rec) throw this.#unknown(token);
    return rec;
  }

  #profileOf(token: ShapeToken, feature: string): TokenRecord {
    const rec = this.#record(token);
    if (!rec.profile) {
      throw invalid(feature, `${feature} needs a profile face token, made by profileFace or extrudeRect's profile`);
    }
    return rec;
  }

  /** A profile token's segments and planar profile, as a sweep reads them. */
  #profileInput(token: ShapeToken, feature: string): { planar: PlanarProfile; segments: { label: string; edge: number }[] } {
    const rec = this.#profileOf(token, feature);
    if (!rec.planar || !rec.profile) throw invalid(feature, `${feature} needs a profile face token, made by profileFace`);
    return { planar: rec.planar, segments: rec.profile.segments };
  }

  #pathOf(token: ShapeToken, feature: string): { handle: Handle; record: PathRecord } {
    const rec = this.#record(token);
    if (!rec.path) throw invalid(feature, `${feature} needs a path token, made by path`);
    return { handle: rec.handle, record: rec.path };
  }

  #asProfile(rec: TokenRecord | ProfileFace, handle?: Handle): ProfileFace {
    if ('face' in rec) return rec;
    if (!rec.profile) throw invalid('extrude', 'the input is not a profile face');
    return { face: handle ?? rec.handle, normal: rec.profile.normal, segments: rec.profile.segments };
  }

  #issue(rec: TokenRecord): ShapeToken {
    const token = `${this.sessionId}:${++this.#next}`;
    this.#tokens.set(token, rec);
    return token;
  }

  #positions(addrs: readonly SubshapeAddr[], kind: 'edge' | 'face', feature: string): number[] {
    return addrs.map((a) => {
      if (a.input !== 0) throw invalid(feature, `${feature} takes its ${kind}s from input 0, got input ${a.input}`);
      if (a.kind !== kind) throw invalid(feature, `${feature} needs ${kind} addresses, got ${a.kind}`);
      return a.index;
    });
  }

  #primitive(make: () => Handle): KernelResult {
    const h = make();
    try {
      const token = this.#issue({ handle: h });
      return this.#result(token, h, []);
    } catch (e) {
      this.#kernel.release(h);
      throw e;
    }
  }

  #finishBody(_inputs: Handle[], make: (s: Scope) => BodyResult, before: readonly (TokenRecord | undefined)[] = []): KernelResult {
    const out = this.#kernel.scoped(make);
    const token = this.#issue({ handle: out.body });
    try {
      return this.#result(token, out.body, out.history, [], out.volume, unchanged(before, out.history));
    } catch (e) {
      this.#tokens.delete(token);
      this.#kernel.release(out.body);
      throw e;
    }
  }

  #finishSweep(out: SweepResult): KernelResult {
    const token = this.#issue({ handle: out.body });
    try {
      return this.#result(token, out.body, out.history, out.origins);
    } catch (e) {
      this.#tokens.delete(token);
      this.#kernel.release(out.body);
      throw e;
    }
  }

  /**
   * A sheet (an open shell, no volume): issue its token and report it with no solids and no volume, since a sheet encloses none.
   * Its faces carry the origins the chain gave them. Owns the sheet on success.
   */
  #finishSheet(out: SweepResult): KernelResult {
    const token = this.#issue({ handle: out.body });
    try {
      const r = this.#result(token, out.body, out.history, out.origins);
      return { ...r, solids: 0, volume: 0 };
    } catch (e) {
      this.#tokens.delete(token);
      this.#kernel.release(out.body);
      throw e;
    }
  }

  /** A wire (a path): issue its token, and report its edges with the `path:<label>` origins. Owns the wire on success. */
  #finishCurve(wire: Handle, record: PathRecord, feature: string): KernelResult {
    const token = this.#issue({ handle: wire, path: record });
    try {
      const d = this.#kernel.scoped((s) => this.#kernel.describe(wire, s));
      const bounds = this.#kernel.scoped((s) => this.#kernel.bounds(wire, s));
      const edges = d.edges.map((e) => {
        const k = record.positions.indexOf(e.index);
        return k >= 0 ? { ...e, origin: `${feature}:${record.labels[k]}` } : e;
      });
      return { shape: token, faces: [], edges, history: [], bounds, solids: 0, volume: 0 };
    } catch (e) {
      this.#tokens.delete(token);
      this.#kernel.release(wire);
      throw e;
    }
  }

  /** Describe the body once and assemble the contract result, bounds included (ADR-006). */
  #result(token: ShapeToken, body: Handle, history: HistoryMapping[], origins: { face: number; origin: string }[] = [], volumeKnown?: number, known?: KnownSubshapes): KernelResult {
    const d = this.#kernel.scoped((s) => this.#kernel.describe(body, s, known));
    const bounds = this.#kernel.scoped((s) => this.#kernel.bounds(body, s));
    const { solids, volume } = this.#kernel.scoped((s) => this.#kernel.measure(body, s, volumeKnown));
    const record = this.#tokens.get(token);
    if (record) Object.assign(record, { bounds, described: { face: d.faces, edge: d.edges } });
    const faces: OutSubshape[] = d.faces.map((f) => {
      const o = origins.find((x) => x.face === f.index);
      return o ? { ...f, origin: o.origin } : f;
    });
    return { shape: token, faces, edges: d.edges, history, bounds, solids, volume };
  }
}

export interface ImportHooks {
  readonly signal?: AbortSignal;
  readonly progress?: (phase: ImportPhase, detail?: string) => void;
}

/** Face labels from geometry alone: the same file gives the same labels, and a changed face gets a changed label. */
export function faceLabels(faces: readonly OutSubshape[]): string[] {
  const seen = new Map<string, number>();
  return faces.map((f) => {
    const c = f.fingerprint.centroid;
    const base = `${f.fingerprint.geom}:${(f.fingerprint.area ?? 0).toFixed(3)}:${c[0].toFixed(2)},${c[1].toFixed(2)},${c[2].toFixed(2)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

function importError(feature: string, message: string): KernelError {
  return new KernelError({ reason: 'INVALID_INPUT', feature, message, likelyCause: likelyCauseFor(feature) });
}

/** Maps a reader's InputError onto the kernel's error, keeping its sentence and its reason. */
function fromInput(feature: string, e: unknown): KernelError {
  if (e instanceof InputError) {
    return new KernelError({ reason: e.code === 'IMPORT_TOO_LARGE' ? 'IMPORT_TOO_LARGE' : 'IMPORT_FAILED', feature, message: e.message, likelyCause: likelyCauseFor(feature) });
  }
  throw e;
}

function checkSize(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_IMPORT_BYTES) {
    throw new KernelError({
      reason: 'IMPORT_TOO_LARGE',
      feature: 'importFile',
      message: `The file is ${megabytes(bytes.byteLength)}. The limit is ${megabytes(MAX_IMPORT_BYTES)}. Reduce the file and import it again.`,
      likelyCause: likelyCauseFor('importFile'),
    });
  }
  if (bytes.byteLength === 0) throw importError('importFile', 'the file is empty');
}

function decodeText(bytes: Uint8Array, what: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw importError('importStep', `the ${what} file is not valid text`);
  }
}

function inspectStlOrThrow(bytes: Uint8Array): ReturnType<typeof inspectStl> {
  try {
    return inspectStl(bytes);
  } catch (e) {
    throw fromInput('importStl', e);
  }
}

async function readThreeMfOrThrow(bytes: Uint8Array): Promise<ThreeMfModel> {
  try {
    return await readThreeMf(bytes);
  } catch (e) {
    throw fromInput('importFile', e);
  }
}

function checkCancelled(hooks: ImportHooks): void {
  if (hooks.signal?.aborted) throw new KernelError({ reason: 'CANCELLED', feature: 'importFile', message: 'the import was cancelled' });
}

/** The name a 3MF file gives each unit, for messages. */
const UNIT_NAME: Readonly<Record<ImportUnits, string>> = { mm: 'millimetre', cm: 'centimetre', m: 'metre', in: 'inch' };

/** Lets queued messages (a cancel) run between phases. A WASM call itself cannot be interrupted. */
async function turn(hooks: ImportHooks): Promise<void> {
  await new Promise<void>((resolve) => soon(resolve));
  checkCancelled(hooks);
}

