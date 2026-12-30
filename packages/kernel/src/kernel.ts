/**
 * The kernel: operations on opaque handles, with validation, typed errors, scoped disposal and
 * decoded history. Handles returned to the caller are owned by the caller, who must release them.
 * Everything created on the way is released before the call returns, on success or failure.
 */
import { asLoft, hollowLoft } from './hollow-loft.js';
import { hollowTight } from './tight-corners.js';
import { composeHistory } from './history-compose.js';
import { OcctAdapter, type Handle, type RawEvolution } from './occt/adapter.js';
import { type MeshPiece, piecesOfStl, signedVolumeOfStl } from './import/stl.js';
import { KernelError, likelyCauseFor, type KernelReason } from './errors.js';
import { decodeHistory, type DecodedHistory } from './history.js';
import { assembleTessellation } from './tessellation.js';
import { MIN_VOLUME, checkProfile, coordinate, degenerate, invalid, length, nonZeroDistance, point2, unitVec3, vec3 } from './validate.js';
import type { HistoryMapping, OutSubshape, SubshapeAddr, TopoType, Fingerprint } from './contract.js';
import type { ExtrudeMode, PlanarProfile, Properties, ProfileLoop, SubKind, SubMeasure, TessellationResult, Vec3 } from './types.js';

export type { Handle } from './occt/adapter.js';

const SHELL_TOLERANCE = 1e-6;
/** The likely cause of a shell whose open face meets an inside corner. Tested in shell-joined.test.ts. */
export const INSIDE_CORNER_CAUSE =
  'The open face meets an inside corner of the part, an edge where the solid is concave. The walls cannot be built at such a corner, whatever the thickness. Open a face that does not meet an inside corner.';
/** |direction . normal| below this means the direction is in the profile plane. */
const PARALLEL_TOL = 1e-9;

/** A result whose volume is not above MIN_VOLUME is flat or empty, whatever the kernel reported. */
function assertHasVolume(volume: number, feature: string, reason: KernelReason, message: string): void {
  if (!(Math.abs(volume) > MIN_VOLUME)) throw new KernelError({ reason, feature, message: `${message} (volume ${volume} mm^3)` });
}

/** The failure reason when an operation leaves no faces at all. */
const EMPTY_RESULT_REASON: Readonly<Record<'fuse' | 'cut' | 'intersect' | 'fillet' | 'chamfer' | 'shell' | 'unify' | 'transform' | 'offset' | 'thicken' | 'draft', KernelReason>> = {
  fuse: 'BOOLEAN_FAILED',
  cut: 'BOOLEAN_FAILED',
  intersect: 'BOOLEAN_FAILED',
  fillet: 'FILLET_FAILED',
  chamfer: 'CHAMFER_FAILED',
  shell: 'SHELL_FAILED',
  unify: 'INVALID_RESULT',
  transform: 'INVALID_RESULT',
  offset: 'THICKEN_FAILED',
  thicken: 'THICKEN_FAILED',
  draft: 'DRAFT_FAILED',
};

/** Owns handles created during one operation. Released on close unless kept; a failed call releases kept ones too. */
/** Millimetres per unit an import can name. */
export const UNIT_TO_MM: Readonly<Record<ImportUnits, number>> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

/** A blend on one of two edges that meet at less than this (measured: from 7 to 19 degrees it can fail) has no clean place to end. */
const SLIGHT_BEND = (20 * Math.PI) / 180;

/** Sewing tolerance in mm. STL and 3MF coordinates are float32, so duplicate corners agree far closer than this. */
export const SEW_TOLERANCE = 1e-4;

export type { ImportUnits } from './kernel-units.js';
import type { ImportUnits } from './kernel-units.js';

/** A part made by an import: its handle is held by the caller's scope until it is combined or returned. */
export interface ImportPart {
  readonly name: string;
  readonly colour?: readonly [number, number, number];
  readonly solids: number;
  readonly sewn: boolean;
  readonly handle: Handle;
}

export class Scope {
  readonly #occt: OcctAdapter;
  readonly #owned = new Set<Handle>();
  readonly #kept = new Set<Handle>();

  constructor(occt: OcctAdapter) {
    this.#occt = occt;
  }

  own(h: Handle): Handle {
    this.#owned.add(h);
    return h;
  }

  /** Hand a handle to the caller: it is no longer released by this scope when the call succeeds. */
  keep(h: Handle): Handle {
    this.#owned.delete(h);
    this.#kept.add(h);
    return h;
  }

  /** Releases a handle that was kept for the caller, once this scope no longer needs it (an intermediate body). */
  drop(h: Handle): void {
    this.#kept.delete(h);
    this.#occt.release(h);
  }

  close(succeeded: boolean): void {
    for (const h of this.#owned) this.#occt.release(h);
    this.#owned.clear();
    if (!succeeded) {
      for (const h of this.#kept) this.#occt.release(h);
    }
    this.#kept.clear();
  }
}

/** A face made from a profile: the segments it was built from, mapped to edge positions of the face. */
export interface ProfileFace {
  face: Handle;
  /** Outward plane normal of the frame the profile was drawn on. */
  normal: Vec3;
  /** One entry per profile segment (outer loop first, then holes). `edge` is the position in the face. */
  segments: { label: string; edge: number }[];
}

/** A solid made by a sweep, with the face each segment's side became and the caps' origins. */
export interface SweepResult {
  body: Handle;
  history: HistoryMapping[];
  /** Result face positions labelled by the operation: 'cap:bottom', 'cap:top', 'lat:<segment label>'. */
  origins: { face: number; origin: string }[];
}

export interface BodyResult {
  body: Handle;
  history: HistoryMapping[];
  /** Measured when the body was checked, so that nobody measures it again. */
  volume?: number;
}

export interface KnownSubshapes {
  readonly face: ReadonlyMap<number, Fingerprint>;
  readonly edge: ReadonlyMap<number, Fingerprint>;
}

export interface KernelOptions {
  /** A URL or path to occt-wasm.wasm, or its bytes. */
  wasm?: string | URL | ArrayBuffer | Uint8Array;
}

/** The angular deflection (radians) used when a caller gives none: occt-wasm's documented meshing default (TessellateOptions). */
const DEFAULT_STL_ANGULAR = 0.5;

export class Kernel {
  readonly #occt: OcctAdapter;

  private constructor(occt: OcctAdapter) {
    this.#occt = occt;
  }

  static async create(options: KernelOptions = {}): Promise<Kernel> {
    return new Kernel(await OcctAdapter.create(options));
  }

  /** Arena handles alive in the library. Used by the leak tests. */
  get liveHandles(): number {
    return this.#occt.liveHandles;
  }

  /** The library adapter, for the operation modules (sweep, loft, thread). Not exported from the package. */
  get occt(): OcctAdapter {
    return this.#occt;
  }

  dispose(): void {
    this.#occt.dispose();
  }

  release(h: Handle): void {
    this.#occt.release(h);
  }

  /** Run `fn` with a scope. The scope's intermediates are released whether or not `fn` throws. */
  scoped<T>(fn: (s: Scope) => T): T {
    const s = new Scope(this.#occt);
    let ok = false;
    try {
      const out = fn(s);
      ok = true;
      return out;
    } finally {
      s.close(ok);
    }
  }

  // ---- primitives ---------------------------------------------------------------------------

  box(x: number, y: number, z: number): Handle {
    return this.#occt.box(length('box', 'x', x), length('box', 'y', y), length('box', 'z', z));
  }

  cylinder(radius: number, height: number): Handle {
    return this.#occt.cylinder(length('cylinder', 'radius', radius), length('cylinder', 'height', height));
  }

  sphere(radius: number): Handle {
    return this.#occt.sphere(length('sphere', 'radius', radius));
  }

  /** A moved copy of a body. Topology is unchanged, so each face and edge is `modified` into the same position. */
  translateBody(h: Handle, d: Vec3, s: Scope): BodyResult {
    vec3('translate', 'offset', d);
    const body = s.own(this.#occt.translate(h, d));
    const faces = this.#occt.subShapeCount(h, 'face');
    const edges = this.#occt.subShapeCount(h, 'edge');
    const history: HistoryMapping[] = [];
    for (let i = 0; i < faces; i++) history.push({ relation: 'modified', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] });
    for (let i = 0; i < edges; i++) history.push({ relation: 'modified', from: { input: 0, kind: 'edge', index: i }, to: [{ kind: 'edge', index: i }] });
    return { body: s.keep(body), history };
  }

  // ---- profiles -----------------------------------------------------------------------------

  /** A planar profile as a face, with each profile segment traced to its face edge. */
  profileFace(profile: PlanarProfile, s: Scope, keep = true): ProfileFace {
    checkProfile(profile);
    const o = vec3('profile', 'frame.origin', profile.frame.origin);
    const n = unitVec3('profile', 'frame.normal', profile.frame.normal);
    const xRaw = vec3('profile', 'frame.xDir', profile.frame.xDir);
    const dot = xRaw[0] * n[0] + xRaw[1] * n[1] + xRaw[2] * n[2];
    const xp: Vec3 = [xRaw[0] - dot * n[0], xRaw[1] - dot * n[1], xRaw[2] - dot * n[2]];
    const xl = Math.hypot(...xp);
    if (xl < 1e-7) throw degenerate('profile', 'frame.xDir is parallel to frame.normal');
    const x: Vec3 = [xp[0] / xl, xp[1] / xl, xp[2] / xl];
    const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
    const to3 = (p: readonly [number, number]): Vec3 => [
      o[0] + p[0] * x[0] + p[1] * y[0],
      o[1] + p[0] * x[1] + p[1] * y[1],
      o[2] + p[0] * x[2] + p[1] * y[2],
    ];

    const labelled: { label: string; edge: Handle }[] = [];
    const loopWire = (loop: ProfileLoop, index: number): Handle => {
      if (loop.kind === 'circle') {
        const label = loop.label ?? `loop${index}`;
        const e = s.own(this.#occt.circleEdge(to3(loop.center), n, loop.radius));
        labelled.push({ label, edge: e });
        return s.own(this.#occt.wire([e]));
      }
      if (loop.kind === 'ellipse') {
        // The major axis lies along cos(rotation) x + sin(rotation) y, in the profile plane.
        const label = loop.label ?? `loop${index}`;
        const c = Math.cos(loop.rotation);
        const sn = Math.sin(loop.rotation);
        const major: Vec3 = [c * x[0] + sn * y[0], c * x[1] + sn * y[1], c * x[2] + sn * y[2]];
        const e = s.own(this.#occt.ellipseEdge(to3(loop.center), n, major, loop.majorRadius, loop.minorRadius));
        labelled.push({ label, edge: e });
        return s.own(this.#occt.wire([e]));
      }
      const edges: Handle[] = [];
      let cur = point2('profile', 'start', loop.start);
      loop.segments.forEach((seg, i) => {
        const label = seg.label ?? `loop${index}.${i}`;
        let e: Handle;
        if (seg.kind === 'line') {
          e = this.#occt.lineEdge(to3(cur), to3(seg.to));
          cur = seg.to;
        } else if (seg.kind === 'arc') {
          e = this.#occt.arcEdge(to3(cur), to3(seg.via), to3(seg.to));
          cur = seg.to;
        } else {
          e = this.#occt.splineEdge([to3(cur), ...seg.through.map(to3)]);
          cur = seg.through[seg.through.length - 1]!;
        }
        s.own(e);
        edges.push(e);
        labelled.push({ label, edge: e });
      });
      return s.own(this.#occt.wire(edges));
    };

    const outer = loopWire(profile.outer, 0);
    let face = s.own(this.#occt.face(outer));
    const holes = (profile.holes ?? []).map((h, i) => loopWire(h, i + 1));
    if (holes.length > 0) face = s.own(this.#occt.addHoles(face, holes));
    if (!this.#occt.isValid(face)) {
      throw new KernelError({ reason: 'CONSTRUCTION_FAILED', feature: 'profile', message: 'the loops did not form a valid planar face' });
    }
    // makeWire copies edges, so the handles made above are not the face's own edges. Match by curve midpoint.
    const faceEdges = this.#occt.subShapes(face, 'edge').map((e) => s.own(e));
    const faceMids = faceEdges.map((e) => this.#occt.curveMidpoint(e));
    const used = new Set<number>();
    const segments = labelled.map(({ label, edge }) => {
      const m = this.#occt.curveMidpoint(edge);
      const pos = faceMids.findIndex((f, j) => !used.has(j) && Math.hypot(f[0] - m[0], f[1] - m[1], f[2] - m[2]) < 1e-6);
      if (pos < 0) {
        throw new KernelError({
          reason: 'INVALID_RESULT',
          feature: 'profile',
          message: `segment ${label} has no matching edge in the face the kernel built`,
        });
      }
      used.add(pos);
      return { label, edge: pos };
    });
    return { face: keep ? s.keep(face) : face, normal: n, segments };
  }

  // ---- sweeps -------------------------------------------------------------------------------

  extrude(profile: ProfileFace, mode: ExtrudeMode, s: Scope): SweepResult {
    let face = profile.face;
    let v: Vec3;
    const n = profile.normal;
    if (mode.kind === 'oneSide') {
      const d = length('extrude', 'distance', mode.distance);
      const dir = mode.direction ? unitVec3('extrude', 'direction', mode.direction) : n;
      // A direction in the profile plane sweeps the face into itself: the solid would have no volume.
      if (Math.abs(dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2]) < PARALLEL_TOL) {
        throw degenerate('extrude', 'the direction lies in the profile plane, so the extrusion has no volume');
      }
      v = [dir[0] * d, dir[1] * d, dir[2] * d];
    } else if (mode.kind === 'symmetric') {
      const d = length('extrude', 'distance', mode.distance);
      face = s.own(this.#occt.translate(face, [-n[0] * d * 0.5, -n[1] * d * 0.5, -n[2] * d * 0.5]));
      v = [n[0] * d, n[1] * d, n[2] * d];
    } else {
      const a = length('extrude', 'distanceA', mode.distanceA);
      const b = length('extrude', 'distanceB', mode.distanceB);
      face = s.own(this.#occt.translate(face, [-n[0] * b, -n[1] * b, -n[2] * b]));
      v = [n[0] * (a + b), n[1] * (a + b), n[2] * (a + b)];
    }
    const raw = this.#occt.extrudeWithHistory(face, v);
    s.own(raw.result);
    return this.#sweep(raw, face, profile, 'extrude', s);
  }

  revolve(profile: ProfileFace, origin: Vec3, direction: Vec3, angle: number, s: Scope): SweepResult {
    const o = vec3('revolve', 'origin', origin);
    const d = unitVec3('revolve', 'direction', direction);
    if (!Number.isFinite(angle) || angle <= 0 || angle > 2 * Math.PI + 1e-9) {
      throw invalid('revolve', `angle must be in (0, 2*PI], got ${angle}`);
    }
    const raw = this.#occt.revolveWithHistory(profile.face, o, d, angle);
    s.own(raw.result);
    return this.#sweep(raw, profile.face, profile, 'revolve', s);
  }

  #sweep(raw: RawEvolution, input: Handle, profile: ProfileFace, feature: string, s: Scope): SweepResult {
    const body = raw.result;
    if (!this.#occt.isValid(body)) {
      throw new KernelError({ reason: 'INVALID_RESULT', feature, message: 'the swept solid fails validity' });
    }
    assertHasVolume(this.#occt.volume(body), feature, 'DEGENERATE_GEOMETRY', 'the swept solid has no volume');
    const decoded = this.#decode(feature === 'extrude' ? 'extrude' : 'revolve', raw, [input], s, body, body, true);
    // The side each profile segment swept into: the faces generated from that profile edge.
    const origins: { face: number; origin: string }[] = [];
    for (const seg of profile.segments) {
      for (const m of decoded.mappings) {
        if (m.relation === 'generated' && m.from.kind === 'edge' && m.from.index === seg.edge && m.from.input === 0) {
          for (const to of m.to) if (to.kind === 'face') origins.push({ face: to.index, origin: `lat:${seg.label}` });
        }
      }
    }
    for (const m of decoded.mappings) {
      if (m.from.kind === 'face' && m.from.input === 0 && m.relation === 'modified') {
        for (const to of m.to) origins.push({ face: to.index, origin: 'cap:bottom' });
      }
      if (m.from.kind === 'face' && m.from.input === 0 && m.relation === 'generated') {
        for (const to of m.to) origins.push({ face: to.index, origin: 'cap:top' });
      }
    }
    if (decoded.unaccounted.length > 0) {
      throw new KernelError({
        reason: 'INVALID_RESULT',
        feature: 'history',
        message: `${decoded.unaccounted.length} input sub-shape(s) have no history relation`,
      });
    }
    return { body: s.keep(body), history: decoded.mappings, origins };
  }

  // ---- booleans, edge features, shell -------------------------------------------------------

  /**
   * A boolean of two bodies. `keep` false leaves the result owned by the scope (an intermediate of a larger operation).
   * `unify` (kept results only) merges the faces that it leaves side by side in one plane, or on one round surface. `apart` says that there is room between
   * the boxes round the two bodies: joining them is putting them side by side.
   */
  boolean(op: 'fuse' | 'cut' | 'intersect', a: Handle, b: Handle, s: Scope, keep = true, unify = true, apart = false): BodyResult {
    const body = (op === 'fuse' && apart ? this.#sideBySide(a, b, s, keep) : null) ?? this.#finishBody(this.#occt.boolean(op, a, b), [a, b], op, s, 'boolean', keep);
    if (!unify || !keep) return body;
    // A join leaves the faces of the two bodies that lie in one plane as separate faces, and so does a cut that ends level with a
    // face beside it: its new floor and that face are one flat to a person. Unify them (OCCT's
    // unifySameDomain, with its history), and compose the two histories so each original face maps to the merged one.
    const merged = this.#occt.unifyWithHistory(body.body);
    // A merge leaves fewer faces or edges. With as many as before nothing was merged, and the body, which is checked, is the result.
    if ((['face', 'edge'] as const).every((kind) => this.#occt.subShapeCount(merged.result, kind) === this.#occt.subShapeCount(body.body, kind))) {
      s.own(merged.result);
      return body;
    }
    const unified = this.#finishBody(merged, [body.body], 'unify', s, 'unify');
    s.drop(body.body);
    return { ...unified, history: composeHistory(body.history, unified.history) };
  }

  /**
   * Two bodies with room between them as one body. Both were checked when they were made and neither changes, so there is nothing to
   * cut or to check. Null when a face or an edge of theirs is not found in the result.
   */
  #sideBySide(a: Handle, b: Handle, s: Scope, keep: boolean): BodyResult | null {
    const solids = [a, b].flatMap((h) => this.#occt.subShapes(h, 'solid')).map((h) => s.own(h));
    const body = s.own(this.#occt.compound(solids));
    const history: HistoryMapping[] = [];
    for (const kind of ['face', 'edge'] as const) {
      let found = 0;
      for (const [input, h] of [a, b].entries()) {
        const at = this.#occt.indexedIn(body, h, kind);
        for (const [index, to] of at.entries()) {
          if (to < 0) return null;
          found++;
          history.push({ relation: 'same', from: { input, kind, index }, to: [{ kind, index: to }] });
        }
      }
      if (found !== this.#occt.subShapeCount(body, kind)) return null;
    }
    return { body: keep ? s.keep(body) : body, history };
  }

  fillet(solid: Handle, edgePositions: readonly number[], radius: number, s: Scope): BodyResult {
    const r = length('fillet', 'radius', radius);
    const edges = this.#pick(solid, 'edge', edgePositions, 'fillet', s);
    // Faulty edges come back as the kernel's handles. Map each to its position in the body, not its place in the list.
    const edgeIds = new Map(edges.map((h, i) => [h as number, edgePositions[i]!]));
    try {
      const raw = this.#occt.fillet(solid, edges, r, (ids) => ids.map((id) => edgeIds.get(id)).filter((i): i is number => i !== undefined));
      return this.#finishBody(raw, [solid], 'fillet', s, 'fillet');
    } catch (e) {
      throw this.#notACorner(e, solid, edgePositions, 'fillet') ?? this.#withSizeHint(e, solid, r, 'fillet');
    }
  }

  chamfer(solid: Handle, edgePositions: readonly number[], distance: number, s: Scope): BodyResult {
    const d = length('chamfer', 'distance', distance);
    const edges = this.#pick(solid, 'edge', edgePositions, 'chamfer', s);
    // Faulty edges come back as the kernel's handles. Map each to its position in the body, not its place in the list.
    const edgeIds = new Map(edges.map((h, i) => [h as number, edgePositions[i]!]));
    try {
      const raw = this.#occt.chamfer(solid, edges, d, (ids) => ids.map((id) => edgeIds.get(id)).filter((i): i is number => i !== undefined));
      return this.#finishBody(raw, [solid], 'chamfer', s, 'chamfer');
    } catch (e) {
      throw this.#notACorner(e, solid, edgePositions, 'chamfer') ?? this.#withSizeHint(e, solid, d, 'chamfer');
    }
  }

  shell(solid: Handle, facePositions: readonly number[], thickness: number, s: Scope): BodyResult {
    const t = nonZeroDistance('shell', 'thickness', thickness);
    // Coplanar faces that are kept apart (a join with unify off, as older files store it) make OCCT's thick solid fail
    // on every face next to them. Unify first, open the merged face of each pick, and compose the two histories.
    const unified = this.unify(solid, s);
    const picks = this.#mergedPicks(unified.history, facePositions);
    if (this.#occt.subShapeCount(unified.body, 'solid') > 1) {
      const each = this.#eachPiece(unified.body, picks, s, (solid, open) => this.shell(solid, open, t, s));
      s.drop(unified.body);
      const kept = each.history.filter((m) => m.relation !== 'generated');
      return { body: each.body, history: [...composeHistory(unified.history, kept), ...this.#shellGenerated(unified.history, each.history)] };
    }
    const faces = this.#pick(unified.body, 'face', picks, 'shell', s);
    const loft = t > 0 ? asLoft(this, unified.body, s) : null;
    if (loft && picks.every((p) => loft.ends.includes(p))) {
      const hollow = hollowLoft(this, unified.body, loft, picks, t, s);
      s.drop(unified.body);
      const kept = hollow.history.filter((m) => m.relation !== 'generated');
      return { body: hollow.body, history: [...composeHistory(unified.history, kept), ...this.#shellGenerated(unified.history, hollow.history)] };
    }
    let raw: RawEvolution;
    try {
      raw = this.#occt.shell(unified.body, faces, t, SHELL_TOLERANCE);
    } catch (e) {
      const tight = t > 0 && picks.length > 0 ? hollowTight(this, unified.body, picks, t, s) : null;
      if (!tight) throw this.#shellFailure(e, unified.body, picks, t);
      s.drop(unified.body);
      const kept = tight.history.filter((m) => m.relation !== 'generated');
      return { body: tight.body, history: [...composeHistory(unified.history, kept), ...this.#shellGenerated(unified.history, tight.history)] };
    }
    const shelled = this.#finishBody(raw, [unified.body], 'shell', s, 'shell');
    s.drop(unified.body);
    // The shell's generated walls are not a continuation of their parent face, so composeHistory must not join them to it
    // (that made the parent a split of two faces). They are re-attached to the input faces by #shellGenerated.
    const continued = shelled.history.filter((m) => m.relation !== 'generated');
    const history = [...composeHistory(unified.history, continued), ...this.#shellGenerated(unified.history, shelled.history)];
    return { body: shelled.body, history };
  }

  /** A body of several loose pieces: OCCT hollows, or moves the faces of, one solid at a time. `work` is done on the pieces with a picked face; the others stay as they are. */
  #eachPiece(body: Handle, picks: readonly number[], s: Scope, work: (solid: Handle, picks: readonly number[]) => BodyResult): BodyResult {
    const pieces = this.#occt.subShapes(body, 'solid').map((h) => {
      const solid = s.own(h);
      const own = this.#occt.indexedIn(body, solid, 'face');
      const open = picks.map((p) => own.indexOf(p)).filter((p) => p >= 0);
      return { solid, done: open.length > 0 ? work(solid, open) : null };
    });
    const result = s.keep(this.#occt.compound(pieces.map((p) => p.done?.body ?? p.solid)));
    const history: HistoryMapping[] = [];
    for (const { solid, done } of pieces) {
      const from = { face: this.#occt.indexedIn(body, solid, 'face'), edge: this.#occt.indexedIn(body, solid, 'edge'), vertex: this.#occt.indexedIn(body, solid, 'vertex') };
      const end = done?.body ?? solid;
      const to = { face: this.#occt.indexedIn(result, end, 'face'), edge: this.#occt.indexedIn(result, end, 'edge'), vertex: this.#occt.indexedIn(result, end, 'vertex') };
      if (done) {
        for (const m of done.history) {
          history.push({ ...m, from: { ...m.from, index: from[m.from.kind][m.from.index]! }, to: m.to.map((o) => (o.kind === 'solid' ? o : { kind: o.kind, index: to[o.kind][o.index]! })) });
        }
        s.drop(done.body);
      } else {
        for (const kind of ['face', 'edge'] as const) from[kind].forEach((index, i) => history.push({ relation: 'same', from: { input: 0, kind, index }, to: [{ kind, index: to[kind][i]! }] }));
      }
    }
    return { body: result, history };
  }

  /**
   * The walls the shell step generated (the cavity faces). composeHistory follows only the input sub-shapes of the
   * unify step, so these are re-attached here: each generated mapping now names the original input face it came from.
   */
  #shellGenerated(unifyHistory: readonly HistoryMapping[], shellHistory: readonly HistoryMapping[]): HistoryMapping[] {
    const out: HistoryMapping[] = [];
    const seen = new Set<string>();
    for (const g of shellHistory) {
      if (g.relation !== 'generated') continue;
      for (const u of unifyHistory) {
        if (u.relation === 'deleted' || u.from.kind !== g.from.kind) continue;
        if (!u.to.some((t) => t.kind === g.from.kind && t.index === g.from.index)) continue;
        const key = `${u.from.input}:${u.from.kind}:${u.from.index}>${g.to.map((t) => `${t.kind}${t.index}`).join(',')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ relation: 'generated', from: u.from, to: g.to });
      }
    }
    return out;
  }

  /** The faces of the unified body that the picked faces of the input became (a merged face is opened whole). */
  #mergedPicks(history: readonly HistoryMapping[], positions: readonly number[]): number[] {
    const out = new Set<number>();
    for (const p of positions) {
      const hits = history.filter((m) => m.relation !== 'deleted' && m.from.kind === 'face' && m.from.index === p);
      if (hits.length === 0) throw invalid('shell', `face ${p} has no counterpart after its faces were unified`);
      for (const m of hits) for (const to of m.to) if (to.kind === 'face') out.add(to.index);
    }
    return [...out].sort((a, b) => a - b);
  }

  /**
   * A shell that OCCT cannot build. The library's words ("the solid is too thin for this depth") are used only when
   * the depth really is too large. An open face that meets an inside corner is named as such: OCCT cannot build the
   * walls at an inside corner for any thickness, so the cause is the corner, not the depth.
   */
  #shellFailure(e: unknown, body: Handle, picks: readonly number[], t: number): unknown {
    if (!(e instanceof KernelError) || e.feature !== 'shell') return e;
    const message = e.message.slice('shell: '.length);
    if (this.#touchesInsideCorner(body, picks)) {
      return new KernelError({
        reason: 'SHELL_FAILED',
        feature: 'shell',
        message: 'OCCT could not build the walls next to the open face',
        likelyCause: INSIDE_CORNER_CAUSE,
      });
    }
    const bb = this.#occt.bbox(body);
    const minExtent = Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
    const tooDeep = t >= minExtent / 2;
    return new KernelError({
      reason: 'SHELL_FAILED',
      feature: 'shell',
      message,
      likelyCause: tooDeep
        ? `The thickness ${t} mm is at least half the part's smallest size (${minExtent} mm), so the walls would meet. Reduce the thickness.`
        : 'The walls could not be built for this open face and thickness. A fillet or chamfer touching the open face is the usual cause; shell first, then fillet the rim.',
    });
  }

  /** True when an edge of a picked face is an inside corner: a bend (not a tangent join) where the neighbour lies outside the picked face. */
  #touchesInsideCorner(body: Handle, picks: readonly number[]): boolean {
    const adjacency = this.#occt.edgeFaces(body);
    const edges = this.#occt.subShapes(body, 'edge');
    const faces = this.#occt.subShapes(body, 'face');
    try {
      for (const p of picks) {
        for (let e = 0; e < adjacency.length; e++) {
          const pair = adjacency[e]!;
          if (!pair.includes(p)) continue;
          const q = pair.find((f) => f !== p);
          if (q === undefined) continue;
          const m = this.#occt.linearCenter(edges[e]!);
          const n = this.#outwardAt(faces[p]!, m);
          const nq = this.#outwardAt(faces[q]!, m);
          // A smooth join (tangent faces, such as a fillet's edge) is not a corner. Only a real bend can be one.
          if (n === undefined || nq === undefined || Math.abs(n[0] * nq[0] + n[1] * nq[1] + n[2] * nq[2]) > 1 - 1e-9) continue;
          const cq = this.#occt.surfaceCenter(faces[q]!);
          if ((cq[0] - m[0]) * n[0] + (cq[1] - m[1]) * n[1] + (cq[2] - m[2]) * n[2] > 1e-9) return true;
        }
      }
      return false;
    } finally {
      for (const h of [...edges, ...faces]) this.#occt.release(h);
    }
  }

  /**
   * Why a fillet or a chamfer could not be made, when one of its edges is no corner at all: the seam of a face that goes all
   * the way round, or an edge between two faces that run smoothly into each other. Asked only after a failure.
   */
  #notACorner(e: unknown, body: Handle, positions: readonly number[], feature: string): KernelError | undefined {
    if (!(e instanceof KernelError) || e.code !== 'FAILED_OPERATION') return undefined;
    const adjacency = this.#occt.edgeFaces(body);
    if (positions.some((p) => adjacency[p]?.length === 1)) {
      return new KernelError({ reason: 'EDGE_IS_SEAM', feature, message: 'an edge is the seam of a closed face' });
    }
    const edges = this.#occt.subShapes(body, 'edge');
    const faces = this.#occt.subShapes(body, 'face');
    try {
      const smooth = positions.some((p) => {
        const [a, b] = adjacency[p] ?? [];
        if (a === undefined || b === undefined) return false;
        const at = this.#occt.linearCenter(edges[p]!);
        const n = this.#outwardAt(faces[a]!, at);
        const m = this.#outwardAt(faces[b]!, at);
        // Only a straight edge has its middle on it, which is where the two faces are compared.
        return n !== undefined && m !== undefined && this.#occt.curve(edges[p]!).kind === 'line' && Math.abs(n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) > 1 - 1e-9;
      });
      if (smooth) return new KernelError({ reason: 'EDGE_IS_SMOOTH', feature, message: 'an edge joins two faces with no corner' });
      return this.#runsOn(edges, faces, adjacency, positions) ? new KernelError({ reason: 'EDGE_RUNS_ON', feature, message: 'an edge meets one that is not picked at a slight bend' }) : undefined;
    } finally {
      for (const h of [...edges, ...faces]) this.#occt.release(h);
    }
  }

  /** True when a picked edge goes on, round the same face, in an edge that is not picked, and their other two faces meet at less than SLIGHT_BEND. */
  #runsOn(edges: readonly Handle[], faces: readonly Handle[], adjacency: readonly (readonly number[])[], positions: readonly number[]): boolean {
    const ends = edges.map((e) => {
      const vertices = this.#occt.subShapes(e, 'vertex');
      const at = vertices.map((v) => this.#occt.vertexPoint(v));
      for (const v of vertices) this.#occt.release(v);
      return at;
    });
    return positions.some((p) =>
      edges.some((_, q) => {
        if (positions.includes(q)) return false;
        const shared = adjacency[p]?.find((f) => adjacency[q]?.includes(f));
        const mine = adjacency[p]?.find((f) => f !== shared);
        const next = adjacency[q]?.find((f) => f !== shared);
        if (shared === undefined || mine === undefined || next === undefined || mine === next) return false;
        const at = ends[p]!.find((a) => ends[q]!.some((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6));
        const n = at && this.#outwardAt(faces[mine]!, at);
        const m = at && this.#outwardAt(faces[next]!, at);
        const cos = n && m ? Math.abs(n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) : 0;
        // A blend goes along by itself where there is no bend at all.
        return cos > Math.cos(SLIGHT_BEND) && cos < 1 - 1e-6;
      }),
    );
  }

  /** The outward normal of a planar or cylindrical face at a point on it, or undefined for other kinds. */
  #outwardAt(face: Handle, at: Vec3): Vec3 | undefined {
    const surf = this.#occt.surface(face);
    if (surf.kind === 'plane') return surf.axis;
    if (surf.kind === 'cylinder' && surf.axis && surf.location) {
      const d: Vec3 = [at[0] - surf.location[0], at[1] - surf.location[1], at[2] - surf.location[2]];
      const a = surf.axis;
      const along = d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
      const r: Vec3 = [d[0] - along * a[0], d[1] - along * a[1], d[2] - along * a[2]];
      const len = Math.hypot(...r);
      return len > 0 ? [r[0] / len, r[1] / len, r[2] / len] : undefined;
    }
    return undefined;
  }

  /**
   * Moves the given faces of a solid along their normals by `distance` (mm): positive moves them out of the material, negative
   * in. The rest of the body is kept, and a face that is moved keeps its identity in the history (P8-02, thicken of a solid).
   */
  offsetFaces(solid: Handle, facePositions: readonly number[], distance: number, s: Scope): BodyResult {
    const d = nonZeroDistance('offsetFaces', 'distance', distance);
    if (facePositions.length > 0 && this.#occt.subShapeCount(solid, 'solid') > 1) return this.#eachPiece(solid, facePositions, s, (piece, own) => this.offsetFaces(piece, own, d, s));
    const faces = this.#pick(solid, 'face', facePositions, 'offsetFaces', s);
    const raw = this.#occt.offsetFacesWithHistory(solid, faces, d, SHELL_TOLERANCE);
    const body = this.#finishBody(raw, [solid], 'offset', s, 'offsetFaces');
    // An offset never makes a face: each input face is the same face, moved or extended, so the library's 'generated' for
    // a face with one result face is identity. It is reported as 'modified', which keeps the face's name for later features.
    return {
      ...body,
      history: body.history.map((m): HistoryMapping => (m.relation === 'generated' && m.from.kind === 'face' && m.to.length === 1 && m.to[0]!.kind === 'face' ? { ...m, relation: 'modified' } : m)),
    };
  }

  /** A face or an open shell thickened into a solid, `thickness` along its normal (P8-02, thicken of a sheet body). */
  thickenSheet(sheet: Handle, thickness: number, s: Scope): BodyResult {
    const t = nonZeroDistance('thickenSheet', 'thickness', thickness);
    const raw = this.#occt.thickenWithHistory(sheet, t, SHELL_TOLERANCE);
    return this.#finishBody(raw, [sheet], 'thicken', s, 'thickenSheet');
  }

  /**
   * Tilts the given faces of a body by `angle` radians (above 0, below 90 degrees) about `direction`, each face held where it
   * meets the neutral plane. A positive angle removes material on the side `direction` points to (P8-02).
   */
  draftFaces(shape: Handle, facePositions: readonly number[], angle: number, direction: Vec3, neutral: { origin: Vec3; normal: Vec3 }, s: Scope): BodyResult {
    if (!(Number.isFinite(angle) && angle > 0 && angle < Math.PI / 2)) {
      throw invalid('draft', `the draft angle must be above 0 and below 90 degrees, got ${angle} radians`);
    }
    const dir = unitVec3('draft', 'pull direction', direction);
    const origin = vec3('draft', 'neutral origin', neutral.origin);
    const normal = unitVec3('draft', 'neutral normal', neutral.normal);
    const faces = this.#pick(shape, 'face', facePositions, 'draft', s);
    const raw = this.#occt.draftWithHistory(shape, faces, angle, dir, { origin, normal });
    return this.#finishBodyRaw(raw, [shape], 'draft', s, 'draft', true, true);
  }

  unify(solid: Handle, s: Scope): BodyResult {
    const raw = this.#occt.unifyWithHistory(solid);
    return this.#finishBody(raw, [solid], 'unify', s, 'unify');
  }

  // ---- measurement and description ----------------------------------------------------------

  /** The number of solids in the body, and its volume (mm^3). A boolean result with two solids is two loose bodies. */
  measure(body: Handle, s: Scope, volume = this.#occt.volume(body)): { solids: number; volume: number } {
    void s;
    return { solids: this.#occt.subShapeCount(body, 'solid'), volume };
  }

  /** Exact geometry of one sub-shape, by its index in the body's list of that kind (the same index describe reports). */
  measureSub(body: Handle, kind: SubKind, index: number, s: Scope): SubMeasure {
    const own = s.own(this.#subAt(body, kind, index));
    if (kind === 'face') {
      return { kind: 'face', area: this.#occt.area(own), surface: this.#occt.surface(own), centre: this.#occt.surfaceCenter(own), normal: this.#occt.surfaceNormalAtCentre(own) };
    }
    if (kind === 'edge') {
      return { kind: 'edge', length: this.#occt.length(own), curve: this.#occt.curve(own), midpoint: this.#occt.linearCenter(own) };
    }
    return { kind: 'vertex', point: this.#occt.vertexPoint(own) };
  }

  /** The shortest distance between one sub-shape of a body and one of another (or the same) body. Read-only. */
  distanceSubs(a: Handle, kindA: SubKind, indexA: number, b: Handle, kindB: SubKind, indexB: number, s: Scope): number {
    const ha = s.own(this.#subAt(a, kindA, indexA));
    const hb = s.own(this.#subAt(b, kindB, indexB));
    return this.#occt.distance(ha, hb);
  }

  #subAt(body: Handle, kind: SubKind, index: number): Handle {
    const h = this.#occt.subShapes(body, kind)[index];
    if (h === undefined) throw new KernelError({ reason: 'INVALID_INPUT', feature: 'measure', message: `the body has no ${kind} ${index}` });
    return h;
  }

  properties(body: Handle, s: Scope): Properties {
    const faces = this.#occt.subShapeCount(body, 'face');
    const edges = this.#occt.subShapeCount(body, 'edge');
    const vertices = this.#occt.subShapeCount(body, 'vertex');
    const bb = this.#occt.bbox(body);
    void s;
    return {
      volume: this.#occt.volume(body),
      area: this.#occt.area(body),
      bbox: bb,
      centerOfMass: this.#occt.centerOfMass(body),
      valid: this.#occt.isValid(body),
      faces,
      edges,
      vertices,
    };
  }

  /** Axis-aligned bounds of a body, from the kernel's precise bounding box. Every result reports them (ADR-006). */
  bounds(body: Handle, s: Scope): { min: Vec3; max: Vec3 } {
    void s;
    const bb = this.#occt.bbox(body);
    return { min: [bb.min[0], bb.min[1], bb.min[2]], max: [bb.max[0], bb.max[1], bb.max[2]] };
  }

  shapeType(body: Handle): string {
    return this.#occt.shapeType(body);
  }

  /**
   * Moves a body by a 3x4 row-major affine matrix. The linear part must be invertible; a mirror (negative determinant)
   * is allowed and the result is still a solid with positive volume.
   */
  transformBody(h: Handle, matrix: readonly number[], s: Scope): BodyResult {
    if (matrix.length !== 12 || matrix.some((x) => !Number.isFinite(x))) {
      throw invalid('transform', 'the transform must be 12 finite numbers, a 3x4 row-major affine matrix');
    }
    const det =
      matrix[0]! * (matrix[5]! * matrix[10]! - matrix[6]! * matrix[9]!) -
      matrix[1]! * (matrix[4]! * matrix[10]! - matrix[6]! * matrix[8]!) +
      matrix[2]! * (matrix[4]! * matrix[9]! - matrix[5]! * matrix[8]!);
    for (const i of [3, 7, 11]) coordinate('transform', 'the shift', matrix[i]);
    // Singular is judged relative to the size of the linear part: the determinant over the product of the three column
    // lengths is 1 for any rotation, mirror or uniform scale, however small. An absolute test refused a uniform scale of
    // 1e-4 or less, which shrinks the body but does not flatten it.
    // Column c of the linear part holds entries c, c + 4 and c + 8 of the twelve numbers (each row has four: three linear, one shift).
    const col = (c: number): number => Math.hypot(matrix[c]!, matrix[c + 4]!, matrix[c + 8]!);
    const size = col(0) * col(1) * col(2);
    if (!(size > 0) || !(Math.abs(det) > 1e-12 * size)) throw degenerate('transform', 'the transform flattens the body: its linear part has no inverse');
    const raw = this.#occt.transform(h, matrix);
    return this.#finishBodyRaw(raw, [h], 'transform', s, 'transform');
  }

  /** Face and edge fingerprints, computed once from the body. Positions are the body's getSubShapes order. */
  /** `known` holds, by position, what is already known of faces and edges that an operation left as they were. */
  describe(body: Handle, s: Scope, known?: KnownSubshapes): { faces: OutSubshape[]; edges: OutSubshape[] } {
    const faceHandles = this.#occt.subShapes(body, 'face').map((h) => s.own(h));
    const faces = faceHandles.map((f, index): OutSubshape => {
      const before = known?.face.get(index);
      if (before) return { kind: 'face', index, fingerprint: before };
      const surf = this.#occt.surface(f);
      // The face's outward normal. A plane's own (surface) normal ignores the face's orientation, so a face that bounds
      // the solid from the other side would point inwards. surfaceNormal takes the orientation into account.
      const normal = surf.kind === 'plane' ? this.#occt.surfaceNormalAtCentre(f) : (surf.axis ?? this.#occt.surfaceNormalAtCentre(f));
      const fp: Fingerprint = {
        type: 'face',
        geom: surf.kind,
        area: this.#occt.area(f),
        centroid: this.#occt.surfaceCenter(f),
        axis: normal,
        ...(surf.radius !== undefined ? { radius: surf.radius } : {}),
        ...(surf.location !== undefined ? { location: surf.location } : {}),
      };
      return { kind: 'face', index, fingerprint: fp };
    });
    const edgeHandles = this.#occt.subShapes(body, 'edge').map((h) => s.own(h));
    const adjacency = this.#occt.edgeFaces(body);
    const edges = edgeHandles.map((e, index): OutSubshape => {
      const adj = adjacency[index] ?? [];
      const faces: [number, number] = [adj[0] ?? -1, adj[1] ?? -1];
      const before = known?.edge.get(index);
      if (before) return { kind: 'edge', index, fingerprint: before, faces };
      const c = this.#occt.curve(e);
      const fp: Fingerprint = {
        type: 'edge',
        geom: c.kind,
        length: this.#occt.length(e),
        centroid: this.#occt.curveMidpoint(e),
        ...(c.axis ? { axis: c.axis } : {}),
        ...(c.radius !== undefined ? { radius: c.radius } : {}),
        ...(c.location !== undefined ? { location: c.location } : {}),
      };
      return { kind: 'edge', index, fingerprint: fp, faces };
    });
    return { faces, edges };
  }

  /** Triangulation, edge polylines and vertices, with maps back to face and edge positions. */
  tessellate(body: Handle, linearDeflection: number, angularDeflection: number, s: Scope): TessellationResult {
    const lin = length('tessellate', 'linearDeflection', linearDeflection);
    if (!(angularDeflection > 0 && angularDeflection < Math.PI)) {
      throw invalid('tessellate', `angularDeflection must be in (0, PI), got ${angularDeflection}`);
    }
    const mesh = this.#occt.mesh(body, lin, angularDeflection);
    const lines = this.#occt.edgePolylines(body);
    const vertexHandles = this.#occt.subShapes(body, 'vertex').map((v) => s.own(v));
    const vertices = new Float32Array(vertexHandles.length * 3);
    vertexHandles.forEach((v, i) => vertices.set(this.#occt.vertexPoint(v), 3 * i));
    return assembleTessellation(mesh, lines, vertices, {
      faces: this.#occt.subShapeCount(body, 'face'),
      edges: this.#occt.subShapeCount(body, 'edge'),
      vertices: vertexHandles.length,
    });
  }

  exportStep(body: Handle): string {
    return this.#occt.exportStep(body);
  }

  importStep(text: string, s: Scope): Handle {
    if (text.trim().length === 0) throw invalid('importStep', 'the STEP text is empty');
    return s.keep(this.#occt.importStep(text));
  }

  exportStl(body: Handle, linearDeflection: number, angularDeflection = DEFAULT_STL_ANGULAR): Uint8Array {
    return this.exportStlParts([body], linearDeflection, angularDeflection);
  }

  /**
   * Several bodies as one binary STL, in millimetres. Each body is copied and triangulated at the given linear and
   * angular deflection, so the file does not depend on what was meshed before (the writer would reuse a finer mesh).
   * The copies are joined in a compound for the writer only: they are not fused, so each keeps its own closed surface,
   * and overlapping bodies stay as separate shells.
   */
  exportStlParts(bodies: readonly Handle[], linearDeflection: number, angularDeflection = DEFAULT_STL_ANGULAR): Uint8Array {
    if (bodies.length === 0) throw invalid('exportStl', 'there are no bodies to export');
    const lin = length('exportStl', 'linearDeflection', linearDeflection);
    if (!(angularDeflection > 0 && angularDeflection < Math.PI)) {
      throw invalid('exportStl', `angularDeflection must be in (0, PI), got ${angularDeflection}`);
    }
    return this.scoped((s) => {
      const meshed = bodies.map((b) => {
        const copy = s.own(this.#occt.copy(b));
        this.#occt.meshForExport(copy, lin, angularDeflection);
        return copy;
      });
      return this.#occt.exportStl(meshed.length === 1 ? meshed[0]! : s.own(this.#occt.compound(meshed)), lin);
    });
  }

  /**
   * Several parts as one STEP file in millimetres (see OcctAdapter.exportStepParts). Each part is named after its name,
   * and the file's top product takes `productName`.
   */
  exportStepParts(parts: readonly { handle: Handle; name: string }[], productName: string): string {
    if (parts.length === 0) throw invalid('exportStep', 'there are no bodies to export');
    return this.scoped((s) => this.#occt.exportStepParts(parts, productName, parts.length > 1 ? s.own(this.#occt.compound([])) : undefined));
  }

  /**
   * The parts of a STEP file, each with its name and colour (XCAF). The shapes are read in millimetres: OCCT converts the
   * file's own unit. Each part's handle is kept by the scope, so the caller releases it.
   */
  importStepParts(text: string, s: Scope): { parts: ImportPart[]; leftOut: number } {
    if (text.trim().length === 0) throw invalid('importStep', 'the STEP text is empty');
    const parts = this.#occt.xcafParts(text);
    if (parts.length === 0) throw new KernelError({ reason: 'IMPORT_FAILED', feature: 'importStep', message: 'the STEP file holds no part' });
    // Loose surfaces beside solids are left behind by the program that wrote the file. With them the body is no closed solid, and
    // nothing could be cut or combined, so they are left out and counted. A file of surfaces only is kept as it is.
    const count = parts.map((p) => this.#occt.subShapeCount(p.shape, 'solid'));
    const clean = count.some((n) => n > 0);
    let leftOut = 0;
    const kept = parts.flatMap((p, i): ImportPart[] => {
      const solids = count[i]!;
      let handle = p.shape;
      if (clean) {
        const inside = this.#occt.subShapes(p.shape, 'solid').map((h) => s.own(h));
        const loose = this.#occt.subShapeCount(p.shape, 'face') - inside.reduce((n, h) => n + this.#occt.subShapeCount(h, 'face'), 0);
        if (loose > 0) {
          leftOut += loose;
          s.own(p.shape);
          if (solids === 0) return [];
          handle = solids === 1 ? inside[0]! : this.#occt.compound(inside);
        }
      }
      s.keep(handle);
      return [{ name: p.name, ...(p.colour ? { colour: p.colour } : {}), solids, sewn: solids > 0 && this.#occt.isValid(handle), handle }];
    });
    return { parts: kept, leftOut };
  }

  /**
   * One mesh (an STL file, or one 3MF object) as a solid. The triangles are scaled to millimetres, then sewn into a shell
   * and made into a solid. A mesh that does not close, or sews into something that is not a valid solid, is kept as its
   * triangles and reported unsewn: it must not be cut or combined. The handle is kept by the scope.
   */
  importMeshPart(bytes: Uint8Array, units: ImportUnits, name: string, s: Scope): ImportPart {
    // Triangles are sewn into one shell, and a solid has one: separate pieces, as an STL of several parts holds, are made one by one.
    const pieces = piecesOfStl(bytes);
    const whole = pieces && this.#solidOfPieces(pieces, units, name, s);
    if (whole) return whole;
    let shape = s.own(this.#occt.importStl(bytes));
    const factor = UNIT_TO_MM[units];
    if (factor !== 1) shape = s.own(this.#occt.scaleShape(shape, factor));
    if (this.#occt.subShapeCount(shape, 'face') === 0) {
      throw new KernelError({ reason: 'IMPORT_FAILED', feature: 'importMesh', message: `${name} holds no triangles` });
    }
    const faces = this.#occt.subShapes(shape, 'face').map((f) => s.own(f));
    try {
      const solid = s.own(this.#occt.sewAndSolidify(faces, SEW_TOLERANCE));
      const solids = this.#occt.subShapeCount(solid, 'solid');
      // A solid is taken only when its shell is closed: every edge shared by exactly two faces. An open mesh (a hole) or a
      // mesh with a doubled face is not a solid, and is kept as its triangles. The solid's validity is not checked here (it
      // costs about 11 s per 16,000 triangles); a self-intersecting solid fails at its first boolean, in words.
      if (solids > 0 && this.#occt.everyEdgeHasTwoFaces(solid)) {
        // A sewn solid comes out inside out when the triangles wind inward. The file's own volume, from its triangles, says which.
        const oriented = signedVolumeOfStl(bytes) < 0 ? s.own(this.#occt.reverseShape(solid)) : solid;
        return { name, solids, sewn: true, handle: s.keep(oriented) };
      }
    } catch (e) {
      // A worker that trapped must not be read as "does not sew": it is reported as it is.
      if (e instanceof KernelError && e.reason === 'WORKER_CRASHED') throw e;
    }
    return { name, solids: 0, sewn: false, handle: s.keep(shape) };
  }

  /** Each piece of a mesh as a solid, and a piece that is a hollow space cut from the one round it. Undefined when a piece does not close. */
  #solidOfPieces(pieces: readonly MeshPiece[], units: ImportUnits, name: string, s: Scope): ImportPart | undefined {
    const solids = new Map<number, Handle>();
    const volume = (h: Handle): number => this.#occt.volume(h);
    const done = (): undefined => {
      for (const h of solids.values()) s.drop(h);
      return undefined;
    };
    for (const [i, piece] of pieces.entries()) {
      const made = this.importMeshPart(piece.stl, units, name, s);
      solids.set(i, made.handle);
      if (!made.sewn) return done();
    }
    for (const [i, { within }] of pieces.entries()) {
      const room = solids.get(i)!;
      const size = volume(room);
      // The smallest one round it first. The volume left says whether it was inside: all of it, or nothing.
      for (const k of [...within].reverse()) {
        const outer = solids.get(k)!;
        const before = volume(outer);
        const raw = this.#occt.boolean('cut', outer, room);
        const cut = this.#unwrapSingleSolid(s.own(raw.result), s).body;
        const gone = before - volume(cut);
        if (Math.abs(gone) < size * 1e-3) continue;
        if (Math.abs(gone - size) > size * 1e-3 || !this.#occt.isValid(cut)) return done();
        solids.set(k, s.keep(cut));
        solids.delete(i);
        s.drop(outer);
        s.drop(room);
        break;
      }
    }
    const handle = solids.size === 1 ? [...solids.values()][0]! : s.keep(this.#occt.compound([...solids.values()]));
    if (solids.size > 1) for (const h of solids.values()) s.drop(h);
    return { name, solids: solids.size, sewn: true, handle };
  }

  /** Several part handles as one compound, kept by the scope. The parts stay valid; the caller may release them. */
  combineParts(handles: readonly Handle[], s: Scope): Handle {
    return s.keep(this.#occt.compound(handles));
  }

  importStl(bytes: Uint8Array, s: Scope): Handle {
    if (bytes.byteLength < 84) throw invalid('importStl', 'the STL is shorter than its 84-byte header');
    return s.keep(this.#occt.importStl(bytes));
  }

  // ---- internals ----------------------------------------------------------------------------

  /** Sub-shape handles of `body` at the given positions, owned by the scope. */
  #pick(body: Handle, kind: TopoType, positions: readonly number[], feature: string, s: Scope): Handle[] {
    const all = this.#occt.subShapes(body, kind as 'edge' | 'face').map((h) => s.own(h));
    if (positions.length === 0) throw invalid(feature, `at least one ${kind} is required`);
    const seen = new Set<number>();
    return positions.map((p) => {
      if (!Number.isInteger(p) || p < 0 || p >= all.length) {
        throw invalid(feature, `${kind} ${String(p)} is outside 0..${all.length - 1} of this body`);
      }
      if (seen.has(p)) throw invalid(feature, `${kind} ${p} is listed twice`);
      seen.add(p);
      return all[p]!;
    });
  }

  #finishBody(raw: RawEvolution, inputs: Handle[], operation: keyof typeof EMPTY_RESULT_REASON, s: Scope, feature: string, keep = true): BodyResult {
    return this.#finishBodyRaw(raw, inputs, operation, s, feature, keep);
  }

  /**
   * `edgesByFaces`: the library reports the faces of this operation (a draft) but no edges. Each input edge without a relation
   * then maps to the one result edge between the results of the two faces it joins (see #edgesByFaces).
   */
  #finishBodyRaw(raw: RawEvolution, inputs: Handle[], operation: keyof typeof EMPTY_RESULT_REASON, s: Scope, feature: string, keep = true, edgesByFaces = false): BodyResult {
    s.own(raw.result);
    // Booleans and edge features return a compound around one solid. Hand out the solid, and remap history.
    const unwrapped = this.#unwrapSingleSolid(raw.result, s);
    // A tangent contact (two solids meeting at one point, edge or face) can leave no solid at all.
    // Report it as the operation's failure rather than handing out an empty shape.
    if (this.#occt.subShapeCount(unwrapped.body, 'face') === 0) {
      throw new KernelError({
        reason: EMPTY_RESULT_REASON[operation],
        feature,
        message: `${operation} left no faces: the result is empty`,
      });
    }
    const volume = this.#occt.volume(unwrapped.body);
    assertHasVolume(volume, feature, EMPTY_RESULT_REASON[operation], `${operation} left a solid with no volume`);
    if (!this.#occt.isValid(unwrapped.body)) {
      throw new KernelError({ reason: 'INVALID_RESULT', feature, message: `${operation} produced a shape that fails validity` });
    }
    const decoded = this.#decode(operation, raw, inputs, s, raw.result, unwrapped.body, false, unwrapped);
    let mappings = decoded.mappings;
    let unaccounted = decoded.unaccounted;
    if (edgesByFaces) {
      const byFaces = this.#edgesByFaces(inputs[0]!, unwrapped.body, mappings, unaccounted);
      mappings = [...mappings, ...byFaces.mappings];
      unaccounted = byFaces.unaccounted;
    }
    if (unaccounted.length > 0) {
      throw new KernelError({
        reason: 'INVALID_RESULT',
        feature: 'history',
        message: `${unaccounted.length} input sub-shape(s) have no history relation after ${operation}`,
      });
    }
    return { body: keep ? s.keep(unwrapped.body) : unwrapped.body, history: mappings, volume };
  }

  /**
   * Edge history from face history, for an operation whose library reports faces only. An input edge joins two input faces;
   * when both have one result face, the edge maps to the single result edge that joins those two. Edges it cannot place are
   * left unaccounted, and the caller refuses the operation.
   */
  #edgesByFaces(input: Handle, result: Handle, mappings: readonly HistoryMapping[], unaccounted: readonly SubshapeAddr[]): { mappings: HistoryMapping[]; unaccounted: SubshapeAddr[] } {
    const faceOf = new Map<number, number>();
    // A face the library reports as generated from an input face is that face, tilted: the walls of a draft are reported so.
    for (const m of mappings) {
      if (m.from.kind !== 'face' || m.from.input !== 0 || m.relation === 'deleted') continue;
      if (m.to.length === 1 && m.to[0]!.kind === 'face' && !faceOf.has(m.from.index)) faceOf.set(m.from.index, m.to[0]!.index);
    }
    const inputEdges = this.#occt.edgeFaces(input);
    const resultEdges = this.#occt.edgeFaces(result);
    const out: HistoryMapping[] = [];
    const left: SubshapeAddr[] = [];
    for (const addr of unaccounted) {
      if (addr.kind !== 'edge' || addr.input !== 0) {
        left.push(addr);
        continue;
      }
      const pair = inputEdges[addr.index];
      // The seam of a face that goes all the way round has that one face, and so has the seam of its result.
      const seam = pair?.length === 1;
      const a = pair?.length === 2 || seam ? faceOf.get(pair![0]!) : undefined;
      const b = seam ? a : pair?.length === 2 ? faceOf.get(pair[1]!) : undefined;
      if (a === undefined || b === undefined) {
        left.push(addr);
        continue;
      }
      const found = resultEdges.flatMap((faces, e) => (faces.length === (seam ? 1 : 2) && faces.includes(a) && faces.includes(b) ? [e] : []));
      if (found.length !== 1) {
        left.push(addr);
        continue;
      }
      out.push({ relation: 'modified', from: addr, to: [{ kind: 'edge', index: found[0]! }] });
    }
    return { mappings: out, unaccounted: left };
  }

  /** If `result` is a compound holding exactly one solid, return that solid and the position maps for it. */
  #unwrapSingleSolid(result: Handle, s: Scope): { body: Handle; maps: ((kind: TopoType | 'solid', p: number) => number) | null } {
    if (this.#occt.shapeType(result) !== 'compound' || this.#occt.subShapeCount(result, 'solid') !== 1) {
      return { body: result, maps: null };
    }
    const solid = s.own(this.#occt.subShapes(result, 'solid')[0]!);
    const faceMap = this.#occt.indexedIn(solid, result, 'face');
    const edgeMap = this.#occt.indexedIn(solid, result, 'edge');
    const vertexMap = this.#occt.indexedIn(solid, result, 'vertex');
    const maps = (kind: TopoType | 'solid', p: number): number => {
      if (kind === 'solid') return p === 0 ? 0 : -1;
      const table = kind === 'face' ? faceMap : kind === 'edge' ? edgeMap : vertexMap;
      return table[p] ?? -1;
    };
    return { body: solid, maps };
  }

  #decode(
    operation: DecodedOperation,
    raw: RawEvolution,
    inputs: Handle[],
    s: Scope,
    result: Handle,
    body: Handle,
    sweep: boolean,
    unwrapped?: { body: Handle; maps: ((kind: TopoType | 'solid', p: number) => number) | null },
  ): DecodedHistory {
    void body;
    const remap = unwrapped?.maps ?? ((_: TopoType | 'solid', p: number) => p);
    // Unchanged positions are read from the raw result, the same coordinates as the lists.
    const unchangedFaces = inputs.map((h) => this.#occt.indexedIn(result, h, 'face'));
    const unchangedEdges = inputs.map((h) => this.#occt.indexedIn(result, h, 'edge'));
    void s;
    void operation;
    return decodeHistory({
      lists: raw,
      inputFaceCounts: raw.inputShapes.filter((_, i) => i % 3 === 1),
      inputEdgeCounts: raw.inputShapes.filter((_, i) => i % 3 === 2),
      unchangedFaces,
      unchangedEdges,
      remap,
      sweep,
    });
  }

  #withSizeHint(e: unknown, solid: Handle, size: number, feature: string): unknown {
    if (!(e instanceof KernelError) || e.feature !== feature || e.code !== 'FAILED_OPERATION') return e;
    const bb = this.#occt.bbox(solid);
    const minExtent = Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
    const hint =
      size >= minExtent / 2
        ? ` The ${feature} size ${size} mm is at least half the body's smallest extent (${minExtent} mm).`
        : '';
    return new KernelError({
      reason: e.reason,
      feature,
      message: e.message.slice(feature.length + 2),
      likelyCause: `${likelyCauseFor(feature)}${hint}`,
      ...(e.faultyEdges ? { faultyEdges: e.faultyEdges } : {}),
    });
  }
}

type DecodedOperation = 'extrude' | 'revolve' | 'fuse' | 'cut' | 'intersect' | 'fillet' | 'chamfer' | 'shell' | 'unify' | 'transform' | 'offset' | 'thicken' | 'draft';
