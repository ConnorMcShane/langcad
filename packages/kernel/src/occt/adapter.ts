/// <reference path="../env.d.ts" />
/**
 * The only module that imports occt-wasm (ADR-002). It returns plain numbers, arrays and typed
 * arrays. Its handles are opaque numbers the caller must release. Library errors become KernelError
 * here, with the feature name the caller supplies. Nothing it exports is a library type.
 */
import { OcctError, OcctErrorCode, OcctKernel, JoinType, SweepMode, TransitionMode, type SweepFullOptions, type LabelTag } from 'occt-wasm';
import occtModuleFactory from 'occt-wasm/dist/occt-wasm.js';
import { KernelError, isWasmTrap, type KernelReason } from '../errors.js';
import { composePlacements, IDENTITY_PLACEMENT, type Placement } from '../import/placement.js';
import type { Vec3 } from '../types.js';

/** An arena handle of the kernel. Opaque outside this file. Owned by whoever created it until released. */
export type Handle = number & { readonly __kernelHandle: true };

export type ShapeKind = 'vertex' | 'edge' | 'wire' | 'face' | 'shell' | 'solid';

/** EvolutionData with its library types removed. Positions use the library's order for each kind. */
/** One part of a STEP file as XCAF reads it: its name, its colour if it has one, and its shape placed in the file. */
export interface XcafPart {
  readonly name: string;
  readonly colour: readonly [number, number, number] | undefined;
  /** Owned by the caller, who releases it. */
  readonly shape: Handle;
}

export interface RawEvolution {
  result: Handle;
  modifiedIndexed: number[];
  generatedIndexed: number[];
  deletedIndexed: number[];
  edgeModifiedIndexed: number[];
  edgeGeneratedIndexed: number[];
  edgeDeletedIndexed: number[];
  firstShapeIndexed: number[];
  lastShapeIndexed: number[];
  /** `[spineEdge, profileEdge, count, face, ...]` by position: the faces a sweep made from each spine and profile edge pair. */
  spineGeneratedIndexed: number[];
  inputShapes: number[];
}

export interface RawMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceGroups: Int32Array;
  faceGroupsIndexed: Int32Array;
}

export interface RawEdgePolylines {
  points: Float32Array;
  edgeGroups: Int32Array;
  edgeGroupsIndexed: Int32Array;
}

export interface RawSurface {
  kind: string;
  radius?: number;
  majorRadius?: number;
  axis?: Vec3;
  /** A point on the axis of a cylinder, cone, sphere or torus. */
  location?: Vec3;
}

export interface RawCurve {
  kind: string;
  radius?: number;
  /** The direction of a line, or the normal of a circle or ellipse. */
  axis?: Vec3;
  /** A point on a line, or the centre of a circle or ellipse. */
  location?: Vec3;
}

export interface AdapterOptions {
  /** A URL or path to occt-wasm.wasm, or its bytes. Default: next to the glue module. */
  wasm?: string | URL | ArrayBuffer | Uint8Array;
}

const HASH_BOUND = 2_147_483_647;
const silent = (): void => undefined;

/** Map a library error onto a KernelError. The feature decides the code, so the message names what failed. */
export function toKernelError(feature: string, e: unknown, faultyEdges?: readonly number[]): KernelError {
  if (e instanceof KernelError) return e;
  if (isWasmTrap(e)) {
    // The module trapped mid-call. Its state is unknown, so the worker is replaced; bodies do not survive.
    return new KernelError({
      reason: 'WORKER_CRASHED',
      feature,
      message: `the kernel trapped inside WebAssembly (${e instanceof Error ? e.message : String(e)})`,
      likelyCause: 'An internal fault in the kernel module. The worker is being replaced; rebuild the bodies from the document.',
    });
  }
  const raw = e instanceof Error ? e.message : String(e);
  const message = raw.replace(/\s*\[faulty edges:[^\]]*\]/, '').replace(/^[\w]+: /, '').trim() || 'operation failed';
  const reason = reasonFor(feature, e);
  const init = {
    reason,
    feature,
    message,
    ...(faultyEdges && faultyEdges.length > 0 ? { faultyEdges } : {}),
  };
  return new KernelError(init);
}

function reasonFor(feature: string, e: unknown): KernelReason {
  const byFeature: Record<string, KernelReason> = {
    fillet: 'FILLET_FAILED',
    chamfer: 'CHAMFER_FAILED',
    shell: 'SHELL_FAILED',
    fuse: 'BOOLEAN_FAILED',
    cut: 'BOOLEAN_FAILED',
    intersect: 'BOOLEAN_FAILED',
    transform: 'CONSTRUCTION_FAILED',
    tessellate: 'TESSELLATION_FAILED',
    importStep: 'IMPORT_FAILED',
    importStl: 'IMPORT_FAILED',
    exportStep: 'EXPORT_FAILED',
    exportStl: 'EXPORT_FAILED',
    extrude: 'CONSTRUCTION_FAILED',
    revolve: 'CONSTRUCTION_FAILED',
    primitive: 'CONSTRUCTION_FAILED',
    profile: 'CONSTRUCTION_FAILED',
    measure: 'INVALID_RESULT',
    path: 'CONSTRUCTION_FAILED',
    sweep: 'SWEEP_FAILED',
    loft: 'LOFT_FAILED',
    helix: 'CONSTRUCTION_FAILED',
    thread: 'THREAD_FAILED',
    offsetFaces: 'THICKEN_FAILED',
    thickenSheet: 'THICKEN_FAILED',
    draft: 'DRAFT_FAILED',
    chainSheet: 'SHEET_FAILED',
  };
  if (byFeature[feature]) return byFeature[feature]!;
  if (e instanceof OcctError) {
    switch (e.code) {
      case OcctErrorCode.BooleanFailed:
        return 'BOOLEAN_FAILED';
      case OcctErrorCode.TessellationFailed:
        return 'TESSELLATION_FAILED';
      case OcctErrorCode.ImportExportFailed:
        return 'IMPORT_FAILED';
      case OcctErrorCode.ConstructionFailed:
        return 'CONSTRUCTION_FAILED';
      default:
        return 'KERNEL_INTERNAL';
    }
  }
  return 'KERNEL_INTERNAL';
}

const v = (p: Vec3) => ({ x: p[0], y: p[1], z: p[2] });
const t = (p: { x: number; y: number; z: number }): Vec3 => [p.x, p.y, p.z];
const t3 = t;

/** Thin, typed view of the kernel. Each call runs under `feature` so failures name what failed. */
export class OcctAdapter {
  readonly #k: OcctKernel;
  readonly #hashes = (h: Handle, kind: ShapeKind): number[] =>
    this.#k.subShapeHashes(h as never, kind, HASH_BOUND);

  private constructor(kernel: OcctKernel) {
    this.#k = kernel;
  }

  static async create(options: AdapterOptions = {}): Promise<OcctAdapter> {
    const kernel = await OcctKernel.init({
      ...(options.wasm !== undefined ? { wasm: options.wasm } : {}),
      createModule: (o: Record<string, unknown>) => occtModuleFactory({ ...o, print: silent, printErr: silent }),
    });
    return new OcctAdapter(kernel);
  }

  /** Arena handles alive in the kernel. A leak shows up as growth here. */
  get liveHandles(): number {
    return this.#k.shapeCount;
  }

  dispose(): void {
    this.#k[Symbol.dispose]();
  }

  release(h: Handle): void {
    this.#k.release(h as never);
  }

  /** Run a library call under a feature name. Library errors become KernelError. */
  run<T>(feature: string, fn: () => T, faultyEdgeMap?: (ids: readonly number[]) => readonly number[]): T {
    try {
      return fn();
    } catch (e) {
      const ids = e instanceof OcctError && e.faultyEdges ? e.faultyEdges.map((h) => h as number) : undefined;
      const faulty = ids && faultyEdgeMap ? faultyEdgeMap(ids) : undefined;
      throw toKernelError(feature, e, faulty);
    }
  }

  // ---- construction -------------------------------------------------------------------------

  box(dx: number, dy: number, dz: number): Handle {
    return this.run('primitive', () => this.#k.makeBox(dx, dy, dz)) as unknown as Handle;
  }
  cylinder(radius: number, height: number): Handle {
    return this.run('primitive', () => this.#k.makeCylinder(radius, height)) as unknown as Handle;
  }
  sphere(radius: number): Handle {
    return this.run('primitive', () => this.#k.makeSphere(radius)) as unknown as Handle;
  }
  translate(h: Handle, d: Vec3): Handle {
    return this.run('primitive', () => this.#k.translate(h as never, d[0], d[1], d[2])) as unknown as Handle;
  }
  lineEdge(a: Vec3, b: Vec3): Handle {
    return this.run('profile', () => this.#k.makeLineEdge(v(a), v(b))) as unknown as Handle;
  }
  arcEdge(a: Vec3, mid: Vec3, b: Vec3): Handle {
    return this.run('profile', () => this.#k.makeArcEdge(v(a), v(mid), v(b))) as unknown as Handle;
  }
  circleEdge(center: Vec3, normal: Vec3, radius: number): Handle {
    return this.run('profile', () => this.#k.makeCircleEdge(v(center), v(normal), radius)) as unknown as Handle;
  }
  /** A whole ellipse (P8-07): the major axis runs along `xDir`, the minor axis is normal x xDir. */
  ellipseEdge(center: Vec3, normal: Vec3, xDir: Vec3, majorRadius: number, minorRadius: number): Handle {
    return this.run('profile', () => this.#k.makeEllipseArc(v(center), v(normal), majorRadius, minorRadius, 0, Math.PI * 2, v(xDir))) as unknown as Handle;
  }
  splineEdge(points: readonly Vec3[]): Handle {
    return this.run('profile', () => this.#k.interpolatePoints(points.map(v), false)) as unknown as Handle;
  }
  wire(edges: readonly Handle[]): Handle {
    return this.run('profile', () => this.#k.makeWire(edges as never[])) as unknown as Handle;
  }
  face(wire: Handle): Handle {
    return this.run('profile', () => this.#k.makeFace(wire as never)) as unknown as Handle;
  }
  addHoles(face: Handle, holes: readonly Handle[]): Handle {
    return this.run('profile', () => this.#k.addHolesInFace(face as never, holes as never[])) as unknown as Handle;
  }
  extrude(shape: Handle, d: Vec3, feature = 'extrude'): Handle {
    return this.run(feature, () => this.#k.extrude(shape as never, d[0], d[1], d[2])) as unknown as Handle;
  }
  revolve(shape: Handle, origin: Vec3, dir: Vec3, angleRad: number): Handle {
    return this.run('revolve', () =>
      this.#k.revolve(shape as never, { point: v(origin), direction: v(dir) }, angleRad),
    ) as unknown as Handle;
  }

  // ---- history-returning operations ---------------------------------------------------------

  /** Boolean with history. `inputs` are the operands in order; all their faces and edges are tracked. */
  boolean(op: 'fuse' | 'cut' | 'intersect', a: Handle, b: Handle): RawEvolution {
    const hashes = [...this.#hashes(a, 'face'), ...this.#hashes(b, 'face')];
    const run = (): unknown => {
      switch (op) {
        case 'fuse':
          return this.#k.fuseWithHistory(a as never, b as never, hashes, HASH_BOUND);
        case 'cut':
          return this.#k.cutWithHistory(a as never, b as never, hashes, HASH_BOUND);
        case 'intersect':
          return this.#k.intersectWithHistory(a as never, b as never, hashes, HASH_BOUND);
      }
    };
    return this.#evolution(this.run(op, run as () => never) as never);
  }

  fillet(solid: Handle, edges: readonly Handle[], radius: number, mapFaulty: (ids: readonly number[]) => readonly number[]): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    const ev = this.run(
      'fillet',
      () => this.#k.filletWithHistory(solid as never, edges as never[], radius, hashes, HASH_BOUND),
      mapFaulty,
    );
    return this.#evolution(ev);
  }

  chamfer(solid: Handle, edges: readonly Handle[], distance: number, mapFaulty: (ids: readonly number[]) => readonly number[]): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    const ev = this.run(
      'chamfer',
      () => this.#k.chamferWithHistory(solid as never, edges as never[], distance, hashes, HASH_BOUND),
      mapFaulty,
    );
    return this.#evolution(ev);
  }

  /** The body without these faces, with its other faces drawn out until they meet. */
  defeature(solid: Handle, faces: readonly Handle[]): Handle {
    return this.run('shell', () => this.#k.defeature(solid as never, faces as never[], 0)) as never;
  }

  shell(solid: Handle, faces: readonly Handle[], thickness: number, tolerance: number): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    const ev = this.run('shell', () =>
      this.#k.shellWithHistory(solid as never, faces as never[], thickness, tolerance, hashes, HASH_BOUND, JoinType.Arc),
    );
    return this.#evolution(ev);
  }

  extrudeWithHistory(profile: Handle, d: Vec3): RawEvolution {
    const hashes = this.#hashes(profile, 'face');
    return this.#evolution(
      this.run('extrude', () => this.#k.extrudeWithHistory(profile as never, d[0], d[1], d[2], hashes, HASH_BOUND)),
    );
  }

  revolveWithHistory(profile: Handle, origin: Vec3, dir: Vec3, angleRad: number): RawEvolution {
    const hashes = this.#hashes(profile, 'face');
    return this.#evolution(
      this.run('revolve', () =>
        this.#k.revolveWithHistory(
          profile as never,
          { point: v(origin), direction: v(dir) },
          angleRad,
          hashes,
          HASH_BOUND,
        ),
      ),
    );
  }

  /**
   * A loft through the given wires (sections, in order), with history. `vertices` ends it at a point (an apex) instead of a
   * section. Smooth (`ruled` false) joins sections by B-spline surfaces; there are no tangent conditions at the ends.
   */
  loftWithHistory(wires: readonly Handle[], ruled: boolean, vertices: { start?: Handle; end?: Handle }): RawEvolution {
    return this.#evolution(
      this.run('loft', () => this.#k.loftWithHistory(wires as never[], true, ruled, [], HASH_BOUND, vertices as never)),
    );
  }

  /** The solid a right-handed thread removes from a cylinder (library form, see KernelOp `thread`). The caller owns it. */
  threadGroove(origin: Vec3, axis: Vec3, groove: { pitch: number; length: number; coverRadius: number; rootRadius: number; coverHalfWidth: number; rootHalfWidth: number }): Handle {
    return this.run('thread', () => this.#k.threadGroove(v(origin), v(axis), groove)) as unknown as Handle;
  }

  /** A helix wire about `axis` through `origin`, `height` long, `pitch` per turn. Right-handed unless `left`. The caller owns it. */
  helix(origin: Vec3, axis: Vec3, pitch: number, height: number, radius: number, left: boolean): Handle {
    return this.run('helix', () => this.#k.makeHelixWireHanded(v(origin), v(axis), pitch, height, radius, left)) as unknown as Handle;
  }

  /** A vertex point. The caller owns it. */
  vertex(p: Vec3): Handle {
    return this.run('path', () => this.#k.makeVertex(p[0], p[1], p[2])) as unknown as Handle;
  }

  /**
   * A sweep of one closed wire along a spine wire, with history. `mode` is the library's orientation mode; `transition`
   * is the corner transition (the library's default, Transformed, is never used here: it gives an invalid solid at a corner).
   */
  sweepWithHistory(
    profile: Handle,
    spine: Handle,
    o: { mode: 'fixed' | 'frenet' | 'fixedUp' | 'auxiliary'; up?: Vec3; auxSpine?: Handle; transition: 'rightCorner' | 'roundCorner'; tol3d?: number },
  ): RawEvolution {
    const mode = { fixed: SweepMode.Fixed, frenet: SweepMode.Frenet, fixedUp: SweepMode.FixedUp, auxiliary: SweepMode.Auxiliary }[o.mode];
    const options: SweepFullOptions = {
      mode,
      transitionMode: o.transition === 'roundCorner' ? TransitionMode.RoundCorner : TransitionMode.RightCorner,
      ...(o.up ? { up: v(o.up) } : {}),
      ...(o.auxSpine !== undefined ? { auxSpine: o.auxSpine as never } : {}),
      ...(o.tol3d !== undefined ? { tol3d: o.tol3d } : {}),
    };
    return this.#evolution(
      this.run('sweep', () => this.#k.sweepWithHistory(profile as never, spine as never, [], HASH_BOUND, options)),
    );
  }

  /** A 3x4 row-major affine transform (12 numbers): rotation, mirror, translation or scale. Keeps history. */
  transform(solid: Handle, matrix: readonly number[]): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    return this.#evolution(
      this.run('transform', () => this.#k.transformWithHistory(solid as never, [...matrix], hashes, HASH_BOUND)),
    );
  }

  unifyWithHistory(solid: Handle): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    return this.#evolution(
      this.run('unify', () => this.#k.unifySameDomainWithHistory(solid as never, hashes, HASH_BOUND)),
    );
  }

  /** Moves the given faces of a solid along their normals by `distance`: positive moves them out of the material. Keeps history. */
  offsetFacesWithHistory(solid: Handle, faces: readonly Handle[], distance: number, tolerance: number): RawEvolution {
    const hashes = this.#hashes(solid, 'face');
    return this.#evolution(
      this.run('offsetFaces', () => this.#k.offsetFacesWithHistory(solid as never, faces as never[], distance, tolerance, hashes, HASH_BOUND)),
    );
  }

  /** A face or an open shell thickened into a solid: `thickness` along its normal (negative: the other way). Keeps history. */
  thickenWithHistory(sheet: Handle, thickness: number, tolerance: number): RawEvolution {
    const hashes = this.#hashes(sheet, 'face');
    return this.#evolution(
      this.run('thickenSheet', () => this.#k.thickenWithHistory(sheet as never, thickness, tolerance, hashes, HASH_BOUND)),
    );
  }

  /** Tilts the given faces of a shape by `angleRad` about `direction`, each held where it meets the neutral plane. Keeps history. */
  draftWithHistory(shape: Handle, faces: readonly Handle[], angleRad: number, direction: Vec3, neutral: { origin: Vec3; normal: Vec3 }): RawEvolution {
    const hashes = this.#hashes(shape, 'face');
    return this.#evolution(
      this.run('draft', () =>
        this.#k.draftWithHistory(shape as never, faces as never[], angleRad, v(direction), hashes, HASH_BOUND, { origin: v(neutral.origin), normal: v(neutral.normal) }),
      ),
    );
  }

  /**
   * A sheet through two wires of the same edges, joined by a ruled face per edge (an open shell: no caps, no volume). Keeps the
   * history of the first wire's edges. Used for a chain of sketch curves swept by a depth vector.
   */
  sheetWithHistory(wires: readonly Handle[]): RawEvolution {
    return this.#evolution(this.run('chainSheet', () => this.#k.loftWithHistory(wires as never[], false, true, [], HASH_BOUND)));
  }

  #evolution(ev: ReturnType<OcctKernel['cutWithHistory']>): RawEvolution {
    return {
      result: ev.result as unknown as unknown as Handle,
      modifiedIndexed: Array.from(ev.modifiedIndexed),
      generatedIndexed: Array.from(ev.generatedIndexed),
      deletedIndexed: Array.from(ev.deletedIndexed),
      edgeModifiedIndexed: Array.from(ev.edgeModifiedIndexed),
      edgeGeneratedIndexed: Array.from(ev.edgeGeneratedIndexed),
      edgeDeletedIndexed: Array.from(ev.edgeDeletedIndexed),
      firstShapeIndexed: Array.from(ev.firstShapeIndexed),
      lastShapeIndexed: Array.from(ev.lastShapeIndexed),
      spineGeneratedIndexed: Array.from(ev.spineGeneratedIndexed),
      inputShapes: Array.from(ev.inputShapes),
    };
  }

  // ---- topology -----------------------------------------------------------------------------

  /** Sub-shape handles in library order. The caller owns each one and must release it. */
  subShapes(h: Handle, kind: ShapeKind): Handle[] {
    return this.#k.getSubShapes(h as never, kind).map((x) => x as unknown as unknown as Handle);
  }
  subShapeCount(h: Handle, kind: ShapeKind): number {
    return this.#k.subShapeCount(h as never, kind);
  }
  /** For each edge position of `h`, the positions of its adjacent faces (up to two, in library order). */
  edgeFaces(h: Handle): number[][] {
    const a = this.#k.ancestorsIndexed(h as never, 'edge', 'face');
    const out: number[][] = [];
    for (let e = 0; e + 1 < a.offsets.length; e++) {
      out.push(Array.from(a.values.subarray(a.offsets[e]!, a.offsets[e + 1]!)));
    }
    return out;
  }
  /** True when every edge of `h` has exactly two adjacent faces: the shell is closed and manifold, with no free or shared-by-four edge. */
  everyEdgeHasTwoFaces(h: Handle): boolean {
    const a = this.#k.ancestorsIndexed(h as never, 'edge', 'face');
    if (a.offsets.length < 2) return false;
    for (let e = 0; e + 1 < a.offsets.length; e++) if (a.offsets[e + 1]! - a.offsets[e]! !== 2) return false;
    return true;
  }
  /** Position in `shape` of each of `part`'s sub-shapes of `kind`, or -1 where `shape` does not hold it. */
  indexedIn(shape: Handle, part: Handle, kind: ShapeKind): number[] {
    return Array.from(this.#k.subShapesIndexed(shape as never, part as never, kind));
  }
  shapeType(h: Handle): string {
    return this.#k.getShapeType(h as never);
  }
  isSolid(h: Handle): boolean {
    return this.#k.isSolid(h as never);
  }
  isValid(h: Handle): boolean {
    return this.#k.isValid(h as never);
  }
  isNull(h: Handle): boolean {
    return this.#k.isNull(h as never);
  }

  // ---- measurement --------------------------------------------------------------------------

  /** Queries on a body. A library failure here means the body has no usable geometry; it becomes a typed error. */
  private measure<T>(fn: () => T): T {
    return this.run('measure', fn);
  }

  volume(h: Handle): number {
    const of = (x: Handle): number => this.measure(() => this.#k.getVolume(x as never));
    if (this.shapeType(h) !== 'compound') return of(h);
    // A compound can hold a loose sheet beside its solids, as a STEP file can. The library counts that in and gives a wrong number.
    // With no solid in it, as a mesh that was only read, it is measured as it is.
    const solids = this.subShapes(h, 'solid');
    try {
      return solids.length === 0 ? of(h) : solids.reduce((sum, solid) => sum + of(solid), 0);
    } finally {
      for (const solid of solids) this.release(solid);
    }
  }
  area(h: Handle): number {
    return this.measure(() => this.#k.getSurfaceArea(h as never));
  }
  length(h: Handle): number {
    return this.measure(() => this.#k.getLength(h as never));
  }
  centerOfMass(h: Handle): Vec3 {
    return this.measure(() => t(this.#k.getCenterOfMass(h as never)));
  }
  surfaceCenter(face: Handle): Vec3 {
    return this.measure(() => t(this.#k.getSurfaceCenterOfMass(face as never)));
  }
  linearCenter(edge: Handle): Vec3 {
    return this.measure(() => t(this.#k.getLinearCenterOfMass(edge as never)));
  }
  bbox(h: Handle): { min: Vec3; max: Vec3 } {
    return this.measure(() => {
      const b = this.#k.getBoundingBox(h as never, { precise: true });
      return { min: [b.xmin, b.ymin, b.zmin], max: [b.xmax, b.ymax, b.zmax] };
    });
  }
  /** The shortest distance between two shapes (OCCT BRepExtrema), exact and read-only. Zero when they touch. */
  distance(a: Handle, b: Handle): number {
    return this.measure(() => this.#k.distanceBetween(a as never, b as never));
  }
  vertexPoint(vertex: Handle): Vec3 {
    return this.measure(() => t(this.#k.vertexPosition(vertex as never)));
  }
  surface(face: Handle): RawSurface {
    return this.measure(() => this.#surface(face));
  }
  #surface(face: Handle): RawSurface {
    const kind = this.#k.surfaceType(face as never);
    const d = this.#k.surfaceData(face as never);
    const out: RawSurface = { kind };
    if (d.kind === 'cylinder' || d.kind === 'sphere') {
      out.radius = d.radius;
      if (d.kind === 'cylinder') out.axis = t(d.axis);
      out.location = t(d.location);
    } else if (d.kind === 'torus') {
      out.radius = d.minorRadius;
      out.majorRadius = d.majorRadius;
      out.axis = t(d.axis);
      out.location = t(d.location);
    } else if (d.kind === 'cone') {
      out.radius = d.refRadius;
      out.axis = t(d.axis);
      out.location = t(d.location);
    } else if (d.kind === 'plane') {
      out.axis = t(d.normal);
    }
    return out;
  }
  /** Parametric centre of a face, used to sample its normal. */
  surfaceNormalAtCentre(face: Handle): Vec3 {
    const uv = this.#k.uvBounds(face as never);
    return t(this.#k.surfaceNormal(face as never, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2));
  }
  /** The point where surfaceNormalAtCentre is taken. */
  surfacePointAtCentre(face: Handle): Vec3 {
    const uv = this.#k.uvBounds(face as never);
    return t(this.#k.pointOnSurface(face as never, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2));
  }
  curve(edge: Handle): RawCurve {
    return this.measure(() => this.#curve(edge));
  }
  #curve(edge: Handle): RawCurve {
    const kind = this.#k.curveType(edge as never);
    const out: RawCurve = { kind };
    if (kind === 'line' || kind === 'circle' || kind === 'ellipse') {
      const d = this.#k.curveData(edge as never);
      if (d.kind === 'line') {
        out.axis = t(d.direction);
        out.location = t(d.point);
      } else if (d.kind === 'circle') {
        out.radius = d.radius;
        out.axis = t(d.axis);
        out.location = t(d.center);
      } else if (d.kind === 'ellipse') {
        out.radius = d.majorRadius;
        out.axis = t(d.axis);
        out.location = t(d.center);
      }
    }
    return out;
  }
  /** Parameter range of an edge's curve. */
  curveRange(edge: Handle): { first: number; last: number } {
    return this.measure(() => {
      const p = this.#k.curveParameters(edge as never);
      return { first: p.first, last: p.last };
    });
  }
  /** The point of an edge's curve at parameter `t`. */
  curvePoint(edge: Handle, t: number): Vec3 {
    return this.measure(() => t3(this.#k.curvePointAtParam(edge as never, t)));
  }
  curveMidpoint(edge: Handle): Vec3 {
    return this.measure(() => {
      const p = this.#k.curveParameters(edge as never);
      return t(this.#k.curvePointAtParam(edge as never, (p.first + p.last) / 2));
    });
  }

  // ---- tessellation -------------------------------------------------------------------------

  mesh(h: Handle, linearDeflection: number, angularDeflection: number): RawMesh {
    const m = this.run('tessellate', () =>
      this.#k.meshShape(h as never, { linearDeflection, angularDeflection }),
    );
    return {
      positions: m.positions,
      normals: m.normals,
      indices: m.indices,
      faceGroups: m.faceGroups ?? new Int32Array(0),
      faceGroupsIndexed: m.faceGroupsIndexed ?? new Int32Array(0),
    };
  }

  /** Edge polylines from the triangulation stored by the last `mesh` call on this shape. */
  edgePolylines(h: Handle): RawEdgePolylines {
    const w = this.run('tessellate', () => this.#k.wireframe(h as never, { source: 'triangulation' }));
    return { points: w.points, edgeGroups: w.edgeGroups, edgeGroupsIndexed: w.edgeGroupsIndexed };
  }

  // ---- files --------------------------------------------------------------------------------

  exportStep(h: Handle): string {
    return this.run('exportStep', () => this.#k.exportStep(h as never, { unit: 'mm', schema: 'AP214' }));
  }
  importStep(text: string): Handle {
    return this.run('importStep', () => this.#k.importStep(text)) as unknown as Handle;
  }
  exportStl(h: Handle, linearDeflection: number): Uint8Array {
    return this.run('exportStl', () => this.#k.exportStl(h as never, linearDeflection, false));
  }
  importStl(bytes: Uint8Array): Handle {
    return this.run('importStl', () => this.#k.importStl(bytes)) as unknown as Handle;
  }
  /** Sews faces (the triangles of a mesh) into one shell and makes it a solid. Throws when they do not close. */
  sewAndSolidify(faces: readonly Handle[], tolerance: number): Handle {
    return this.run('importMesh', () => this.#k.sewAndSolidify(faces as never[], tolerance)) as unknown as Handle;
  }
  /** The same shape with its orientation reversed. A sewn solid can come out inside out (negative volume). */
  reverseShape(h: Handle): Handle {
    return this.run('importMesh', () => this.#k.reverseShape(h as never)) as unknown as Handle;
  }
  /** Uniform scale about the origin, as a new shape. Used to bring a file's unit to millimetres. */
  scaleShape(h: Handle, factor: number): Handle {
    const m = [factor, 0, 0, 0, 0, factor, 0, 0, 0, 0, factor, 0];
    return this.run('importMesh', () => this.#k.transform(h as never, m)) as unknown as Handle;
  }
  /**
   * The parts of a STEP file, read through XCAF so each keeps its name and colour. Assemblies are walked and each part is
   * placed with its location. Every shape returned is owned by the caller, who releases it.
   */
  xcafParts(text: string): XcafPart[] {
    return this.run('importStep', () => {
      const doc = this.#k.importXCAFFromSTEP(text);
      const out: XcafPart[] = [];
      try {
        // A failure part way through releases the shapes already read, so nothing is left held.
        const walk = (label: LabelTag, placement: Placement, depth: number): void => {
          if (depth > 16) throw new Error('the assembly is nested too deeply');
          const info = doc.getLabelInfo(label);
          if (info.isComponent) {
            const proto = doc.getReferredLabel(label);
            if (proto === null) return;
            const loc = doc.getLocation(label);
            walk(proto, loc.length === 12 ? composePlacements(placement, loc) : placement, depth + 1);
            return;
          }
          if (info.isAssembly) {
            // Its own shape is all its parts together: with the parts as well, each would come in twice.
            if (info.shapeHandle !== null) this.#k.release(info.shapeHandle);
            for (const child of doc.getChildren(label)) walk(child, placement, depth + 1);
            return;
          }
          if (info.shapeHandle !== null) {
            const isIdentity = placement.every((v, i) => v === IDENTITY_PLACEMENT[i]);
            const shape = isIdentity ? (info.shapeHandle as unknown as Handle) : (this.#k.transform(info.shapeHandle, [...placement]) as unknown as Handle);
            if (!isIdentity) this.#k.release(info.shapeHandle);
            out.push({ name: info.name, colour: info.hasColor ? [info.color[0], info.color[1], info.color[2]] : undefined, shape });
          }
        };
        for (const root of doc.getRoots()) walk(root, IDENTITY_PLACEMENT, 0);
        return out;
      } catch (e) {
        for (const p of out) this.#k.release(p.shape as never);
        throw e;
      } finally {
        doc.close();
      }
    }) as XcafPart[];
  }
  /** A deep copy with no triangulation. The caller owns the copy and must release it. */
  copy(h: Handle): Handle {
    return this.run('exportStl', () => this.#k.copy(h as never)) as unknown as Handle;
  }
  /**
   * Triangulates `h` at exactly these deflections. The STL writer reuses a triangulation that is finer than it asks for,
   * so an export mesh is made here, on a copy that holds none, and the writer then writes that mesh.
   */
  meshForExport(h: Handle, linearDeflection: number, angularDeflection: number): void {
    this.run('exportStl', () => this.#k.meshShape(h as never, { linearDeflection, angularDeflection }));
  }
  /** A compound around the given shapes. The caller owns the result and must release it. */
  compound(shapes: readonly Handle[]): Handle {
    return this.run('exportStl', () => this.#k.makeCompound(shapes as never[])) as unknown as Handle;
  }
  /**
   * Writes STEP in millimetres through an XCAF document, so each part carries a name. One part is written as one
   * product named `productName`. Several parts are written as an assembly: its top product is `productName`, and each
   * part is added as a child of it, so its product takes that part's name. `emptyAssembly` is an empty compound the
   * caller owns; it is the assembly's root and is only needed for several parts. The document is closed here.
   */
  exportStepParts(parts: readonly { handle: Handle; name: string }[], productName: string, emptyAssembly: Handle | undefined): string {
    return this.run('exportStep', () => {
      const doc = this.#k.createXCAFDocument();
      try {
        doc.setLengthUnit('mm');
        if (parts.length === 1) {
          doc.setName(doc.addShape(parts[0]!.handle as never), productName);
        } else {
          if (emptyAssembly === undefined) throw new Error('several parts need an assembly root');
          const root = doc.addShape(emptyAssembly as never, { assembly: true });
          doc.setName(root, productName);
          // Each part is named through its own component, so the name cannot land on another part.
          for (const part of parts) {
            const component = doc.addChild(root, part.handle as never);
            doc.setName(doc.getReferredLabel(component) ?? component, part.name);
          }
        }
        return doc.exportSTEP({ unit: 'mm', schema: 'AP214' });
      } finally {
        doc[Symbol.dispose]();
      }
    });
  }

  // ---- lookups used by the kernel -----------------------------------------------------------

  /** Hashes of a shape's faces. Used to track every face through an operation. */
  faceHashes(h: Handle): number[] {
    return this.#hashes(h, 'face');
  }
}
