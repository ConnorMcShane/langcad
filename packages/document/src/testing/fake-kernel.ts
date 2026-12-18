// A fake GeometryKernel for tests. It models just enough B-rep behaviour for the document layer:
// prisms and revolves from profile regions (with creation labels and positional history), fillet
// and chamfer, shell, boolean, and the split and unify maintenance operations. Geometry is
// approximate (sampled curves, no real surface intersections). Its history follows the rules
// in contracts/kernel.ts, so provenance tests exercise the real tracking code.

import {
  type Bounds,
  type GeometryKernel,
  type HistoryMapping,
  type KernelCapabilities,
  type KernelOp,
  type KernelResult,
  type OutAddr,
  type OutSubshape,
  type PlaneFrame,
  type TessellatedBody,
  type TessellationQuality,
  type ProfileCurve,
  type ProfileRegion,
  type ShapeToken,
  type SubshapeAddr,
  type V2,
  type V3,
} from '../contracts/kernel';

interface FFace {
  readonly origin?: string;
  readonly normal?: V3;
  readonly area: number;
  readonly centroid: V3;
  readonly geom: string;
}

interface FEdge {
  readonly a: number;
  readonly b: number;
  readonly length: number;
  readonly mid: V3;
}

interface FSolid {
  readonly faces: readonly FFace[];
  readonly edges: readonly FEdge[];
  readonly minDim: number;
  readonly bounds: Bounds;
}

/** The fake's error. Recognised by name and code, as the document layer recognises any binding's. */
export class KernelError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'KernelError';
    this.code = code;
  }
}

export interface FakeKernelOptions {
  /** Artificial latency per operation, used by cancellation tests. */
  readonly delayMs?: number;
  /** Extra failure rule. Returning a message makes the operation fail with that message. */
  readonly failWhen?: (op: KernelOp) => string | undefined;
}

let sessionCounter = 0;

export class FakeKernel implements GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities = { name: 'fake-kernel', history: true };
  /** Names of operations executed, in order. Tests use this to prove what was recomputed. */
  readonly calls: string[] = [];
  private readonly shapes = new Map<ShapeToken, FSolid>();
  private nextToken = 0;
  private readonly delayMs: number;
  private readonly failWhen: ((op: KernelOp) => string | undefined) | undefined;

  constructor(options: FakeKernelOptions = {}) {
    this.sessionId = `fake-${++sessionCounter}`;
    this.delayMs = options.delayMs ?? 0;
    this.failWhen = options.failWhen;
  }

  async run(op: KernelOp, inputs: readonly ShapeToken[], options: { readonly signal?: AbortSignal } = {}): Promise<KernelResult> {
    if (options.signal?.aborted) throw new KernelError('CANCELLED', 'operation cancelled before start');
    this.calls.push(op.op);
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    const failure = this.failWhen?.(op);
    if (failure) throw new KernelError('FAILED_OPERATION', failure);
    const solids = inputs.map((t) => {
      const s = this.shapes.get(t);
      if (!s) throw new KernelError('UNKNOWN_TOKEN', `unknown or released token ${t}`);
      return s;
    });
    switch (op.op) {
      case 'extrude':
        return this.store(prism(op.frame, [op.region], op.from, op.to), []);
      case 'revolve':
        return this.store(...revolve(op.frame, [op.region], op.angle));
      case 'boolean':
        if (solids.length !== 2) throw new KernelError('INVALID_INPUT', 'boolean takes exactly two inputs');
        return this.store(...booleanOp(solids, op.kind));
      case 'fillet':
      case 'chamfer':
        return this.store(...this.edgeOp(solids, op.edges, op.op === 'fillet' ? op.radius : op.distance, op.op));
      case 'shell':
        return this.store(...shell(solids, op.thickness, op.openFaces));
      case 'unify':
        return this.store(...unifyBody(one(solids)));
      case 'transform':
        throw new KernelError('FAILED_OPERATION', 'the fake kernel does not transform bodies');
      case 'sweep':
      case 'loft':
        throw new KernelError('FAILED_OPERATION', `the fake kernel does not make a ${op.op}: sweep and loft are tested on the real kernel`);
      case 'import':
        throw new KernelError('FAILED_OPERATION', 'the fake kernel does not read files: import tests use the real kernel');
      case 'thread':
        throw new KernelError('FAILED_OPERATION', 'the fake kernel does not cut threads');
      case 'offsetFaces':
      case 'thickenSheet':
      case 'draft':
      case 'chainSheet':
        throw new KernelError('FAILED_OPERATION', `the fake kernel does not make a ${op.op}: thicken, draft, rib and surface are tested on the real kernel`);
    }
  }

  private edgeOp(solids: FSolid[], edges: readonly SubshapeAddr[], size: number, kind: 'fillet' | 'chamfer'): [FSolid, HistoryMapping[]] {
    const solid = one(solids);
    if (size <= 0) throw new KernelError('FAILED_OPERATION', `${kind} size must be positive`);
    if (2 * size >= solid.minDim) {
      throw new KernelError('FAILED_OPERATION', `${kind} of ${size} mm does not fit a solid with minimum dimension ${solid.minDim} mm`);
    }
    return edgeRound(solid, edges, size, kind);
  }

  private store(solid: FSolid, history: HistoryMapping[]): KernelResult {
    const token = `${this.sessionId}:s${++this.nextToken}`;
    this.shapes.set(token, solid);
    const faces: OutSubshape[] = solid.faces.map((f, i) => ({
      kind: 'face',
      index: i,
      origin: f.origin,
      fingerprint: { type: 'face', geom: f.geom, area: f.area, centroid: f.centroid, ...(f.normal ? { axis: f.normal } : {}) },
    }));
    const edges: OutSubshape[] = solid.edges.map((e, i) => ({
      kind: 'edge',
      index: i,
      faces: [e.a, e.b],
      fingerprint: { type: 'edge', geom: 'line', length: e.length, centroid: e.mid },
    }));
    return { shape: token, faces, edges, history, bounds: solid.bounds };
  }

  /** Releasing an unknown token is a no-op, as the contract requires. */
  async release(token: ShapeToken): Promise<void> {
    this.shapes.delete(token);
  }

  async tessellate(token: ShapeToken, _quality: TessellationQuality): Promise<TessellatedBody> {
    const solid = this.shapes.get(token);
    if (!solid) throw new KernelError('UNKNOWN_TOKEN', `unknown or released token ${token}`);
    return {
      faces: solid.faces.map((_, index) => ({ index, positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) })),
      edges: solid.edges.map((_, index) => ({ index, points: new Float32Array(0) })),
      vertices: [],
    };
  }

  async dispose(): Promise<void> {
    this.shapes.clear();
  }

  /** Number of live tokens. Used to prove that release is called. */
  liveTokens(): number {
    return this.shapes.size;
  }
}

function one(solids: FSolid[]): FSolid {
  const s = solids[0];
  if (!s) throw new KernelError('INVALID_INPUT', 'operation needs an input shape');
  return s;
}

// ---------- geometry helpers ----------

function toModel(frame: PlaneFrame, p: V2, z: number): V3 {
  const y = cross(frame.normal, frame.xDir);
  return [
    frame.origin[0] + p[0] * frame.xDir[0] + p[1] * y[0] + z * frame.normal[0],
    frame.origin[1] + p[0] * frame.xDir[1] + p[1] * y[1] + z * frame.normal[1],
    frame.origin[2] + p[0] * frame.xDir[2] + p[1] * y[2] + z * frame.normal[2],
  ];
}

/** y = normal x x, the frame's only y direction (ADR-006). */
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Samples a curve into a polyline in plane-local coordinates. */
function sampleCurve(c: ProfileCurve): V2[] {
  switch (c.kind) {
    case 'line':
      return [c.start, c.end];
    case 'spline':
      return [...c.points];
    case 'ellipse': {
      const n = 64;
      const pts: V2[] = [];
      for (let i = 0; i <= n; i++) {
        const t = (2 * Math.PI * i) / n;
        const x = c.majorRadius * Math.cos(t), y = c.minorRadius * Math.sin(t);
        pts.push([c.center[0] + x * Math.cos(c.rotation) - y * Math.sin(c.rotation), c.center[1] + x * Math.sin(c.rotation) + y * Math.cos(c.rotation)]);
      }
      return pts;
    }
    case 'arc':
    case 'circle': {
      const sweep = c.kind === 'arc' ? c.sweep : Math.PI * 2;
      const start = c.kind === 'arc' ? c.startAngle : 0;
      const n = 32;
      const pts: V2[] = [];
      for (let i = 0; i <= n; i++) {
        const a = start + (sweep * i) / n;
        pts.push([c.center[0] + c.radius * Math.cos(a), c.center[1] + c.radius * Math.sin(a)]);
      }
      return pts;
    }
  }
}

function curveLength(c: ProfileCurve): number {
  if (c.kind === 'line') return Math.hypot(c.end[0] - c.start[0], c.end[1] - c.start[1]);
  const pts = sampleCurve(c);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return len;
}

function loopArea(curves: readonly ProfileCurve[]): number {
  const pts = curves.flatMap(sampleCurve);
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function regionArea(r: ProfileRegion): number {
  return loopArea(r.outer) - r.holes.reduce((s, h) => s + loopArea(h), 0);
}

function centroidOf(curves: readonly ProfileCurve[]): V2 {
  const pts = curves.flatMap(sampleCurve);
  const x = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const y = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return [x, y];
}

function geomOf(c: ProfileCurve): string {
  if (c.kind === 'line') return 'plane';
  if (c.kind === 'spline') return 'bspline';
  if (c.kind === 'ellipse') return 'extrusion';
  return 'cylinder';
}

// ---------- prism and revolve ----------

/**
 * Builds a prism from regions. Faces: for each region a bottom and a top cap, then one lateral
 * face per curve (labelled by the curve's creation label). Edges: bottom and top edges of every
 * curve, and one vertical edge per vertex of every loop.
 */
function prism(frame: PlaneFrame, regions: readonly ProfileRegion[], from: number, to: number): FSolid {
  const top = to;
  const height = top - from;
  if (height <= 0) throw new KernelError('FAILED_OPERATION', 'extrusion has no thickness');
  const faces: FFace[] = [];
  const edges: FEdge[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  regions.forEach((r, ri) => {
    const suffix = regions.length > 1 ? `#${ri}` : '';
    const capBottom = faces.length;
    const capArea = regionArea(r);
    const outerPts = r.outer.flatMap(sampleCurve);
    for (const p of outerPts) {
      minX = Math.min(minX, p[0]);
      minY = Math.min(minY, p[1]);
      maxX = Math.max(maxX, p[0]);
      maxY = Math.max(maxY, p[1]);
    }
    const c0 = centroidOf(r.outer);
    faces.push({ origin: `cap:bottom${suffix}`, normal: negate(frame.normal), area: capArea, centroid: toModel(frame, c0, from), geom: 'plane' });
    faces.push({ origin: `cap:top${suffix}`, normal: frame.normal, area: capArea, centroid: toModel(frame, c0, top), geom: 'plane' });
    const loops = [r.outer, ...r.holes];
    for (const loop of loops) {
      const first = faces.length;
      for (const c of loop) {
        const mid = sampleCurve(c);
        const m = mid[Math.floor(mid.length / 2)]!;
        faces.push({ origin: c.label, area: curveLength(c) * height, centroid: toModel(frame, m, (from + top) / 2), geom: geomOf(c) });
      }
      loop.forEach((c, i) => {
        const lat = first + i;
        const next = first + ((i + 1) % loop.length);
        const m = sampleCurve(c)[0]!;
        edges.push({ a: capBottom, b: lat, length: curveLength(c), mid: toModel(frame, m, from) });
        edges.push({ a: capBottom + 1, b: lat, length: curveLength(c), mid: toModel(frame, m, top) });
        const v = sampleCurve(c)[sampleCurve(c).length - 1]!;
        edges.push({ a: lat, b: next, length: height, mid: toModel(frame, v, (from + top) / 2) });
      });
    }
  });
  const width = maxX - minX;
  const depth = maxY - minY;
  const corners: V3[] = [];
  for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [from, top]) corners.push(toModel(frame, [x, y], z));
  return { faces, edges, minDim: Math.min(width, depth, height), bounds: boundsOf(corners) };
}

function negate(v: V3): V3 {
  return [-v[0], -v[1], -v[2]];
}

/** Revolve: a full turn has no caps and every profile face maps to the solid. A partial turn has two caps. */
function revolve(frame: PlaneFrame, regions: readonly ProfileRegion[], angle: number): [FSolid, HistoryMapping[]] {
  const faces: FFace[] = [];
  const history: HistoryMapping[] = [];
  const full = Math.abs(angle - Math.PI * 2) < 1e-9;
  let profileFace = 0;
  for (const r of regions) {
    for (const c of [...r.outer, ...r.holes.flat()]) {
      const m = sampleCurve(c)[0]!;
      faces.push({ origin: c.label, area: curveLength(c) * angle * Math.max(Math.abs(m[0]), 1), centroid: toModel(frame, m, 0), geom: geomOf(c) });
      history.push({ relation: 'generated', from: { input: 0, kind: 'face', index: profileFace++ }, to: [{ kind: 'solid', index: 0 }] });
    }
    if (!full) {
      faces.push({ origin: 'cap:start', normal: negate(frame.normal), area: regionArea(r), centroid: toModel(frame, centroidOf(r.outer), 0), geom: 'plane' });
      faces.push({ origin: 'cap:end', normal: frame.normal, area: regionArea(r), centroid: toModel(frame, centroidOf(r.outer), 0), geom: 'plane' });
    }
  }
  // The profile swept about the axis stays within the sphere of its farthest point from the origin.
  const reach = Math.max(1e-6, ...regions.flatMap((r) => [...r.outer, ...r.holes.flat()]).flatMap(sampleCurve).map((p) => Math.hypot(p[0], p[1])));
  const o = frame.origin;
  const bounds: Bounds = { min: [o[0] - reach, o[1] - reach, o[2] - reach], max: [o[0] + reach, o[1] + reach, o[2] + reach] };
  return [{ faces, edges: [], minDim: 1, bounds }, history];
}

// ---------- booleans ----------

/** True when two boxes share some volume. Touching only at a face does not count. */
function boxesOverlap(a: Bounds, b: Bounds): boolean {
  return [0, 1, 2].every((i) => a.min[i]! < b.max[i]! && b.min[i]! < a.max[i]!);
}

function booleanOp(solids: FSolid[], kind: 'fuse' | 'cut' | 'intersect'): [FSolid, HistoryMapping[]] {
  const [a, ...rest] = solids;
  if (!a) throw new KernelError('INVALID_INPUT', 'boolean needs at least one input');
  const history: HistoryMapping[] = [];
  let faces: FFace[] = [...a.faces];
  let edges: FEdge[] = [...a.edges];
  // The target's faces are modified when a tool overlaps it (the fake has no surface intersection, so the boxes decide).
  const contact = rest.some((t) => boxesOverlap(a.bounds, t.bounds));
  a.faces.forEach((_, i) => history.push({ relation: contact ? 'modified' : 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] }));
  a.edges.forEach((_, i) => history.push({ relation: 'same', from: { input: 0, kind: 'edge', index: i }, to: [{ kind: 'edge', index: i }] }));
  if (kind === 'fuse') {
    for (const [ti, t] of rest.entries()) {
      const offset = faces.length;
      const eOffset = edges.length;
      faces = [...faces, ...t.faces];
      edges = [...edges, ...t.edges.map((e) => ({ ...e, a: e.a + offset, b: e.b + offset }))];
      t.faces.forEach((_, i) => history.push({ relation: 'same', from: { input: ti + 1, kind: 'face', index: i }, to: [{ kind: 'face', index: offset + i }] }));
      t.edges.forEach((_, i) => history.push({ relation: 'same', from: { input: ti + 1, kind: 'edge', index: i }, to: [{ kind: 'edge', index: eOffset + i }] }));
    }
  } else {
    rest.forEach((t, ti) => t.faces.forEach((_, i) => history.push({ relation: 'deleted', from: { input: ti + 1, kind: 'face', index: i }, to: [] })));
  }
  const bounds = kind === 'fuse' ? unionBounds(solids.map((t) => t.bounds)) : kind === 'intersect' ? intersectBounds(solids.map((t) => t.bounds)) : a.bounds;
  return [{ faces, edges, minDim: Math.min(a.minDim, ...rest.map((t) => t.minDim)), bounds }, history];
}

// ---------- edge rounding, shell and maintenance ----------

/**
 * Rounds or chamfers the given input edges. Each adjacent face keeps its index and is reported
 * as modified. Each rounded edge adds one new face, generated from that edge. Unchanged faces and
 * edges are reported as 'same'.
 */
function edgeRound(solid: FSolid, edges: readonly SubshapeAddr[], size: number, kind: 'fillet' | 'chamfer'): [FSolid, HistoryMapping[]] {
  const faces = solid.faces.map((f) => ({ ...f }));
  const outEdges: FEdge[] = solid.edges.map((e) => ({ ...e }));
  const history: HistoryMapping[] = [];
  const touchedFaces = new Set<number>();
  const removed = new Set<number>();
  const generated: { from: SubshapeAddr; face: number }[] = [];

  for (const addr of edges) {
    if (addr.kind !== 'edge') throw new KernelError('INVALID_INPUT', 'edge operation needs edge addresses');
    const e = solid.edges[addr.index];
    if (!e) throw new KernelError('INVALID_INPUT', `no input edge ${addr.index}`);
    if (removed.has(addr.index)) continue;
    removed.add(addr.index);
    for (const fi of [e.a, e.b]) {
      touchedFaces.add(fi);
      const f = faces[fi]!;
      faces[fi] = { ...f, area: f.area - size * e.length };
    }
    const newFace = faces.length;
    faces.push({
      origin: kind,
      area: kind === 'fillet' ? (Math.PI / 2) * size * e.length : size * e.length,
      centroid: e.mid,
      geom: kind === 'fillet' ? 'cylinder' : 'plane',
    });
    generated.push({ from: addr, face: newFace });
    outEdges.push({ a: e.a, b: newFace, length: e.length, mid: e.mid }, { a: newFace, b: e.b, length: e.length, mid: e.mid });
  }

  // The filleted originals are dropped; the rest and the new edges are kept, in that order.
  const keepIndex = new Map<number, number>();
  const keep: FEdge[] = [];
  outEdges.forEach((e, i) => {
    if (i < solid.edges.length && removed.has(i)) return;
    keepIndex.set(i, keep.length);
    keep.push(e);
  });
  for (const fi of touchedFaces) history.push({ relation: 'modified', from: { input: 0, kind: 'face', index: fi }, to: [{ kind: 'face', index: fi }] });
  for (const g of generated) history.push({ relation: 'generated', from: g.from, to: [{ kind: 'face', index: g.face }] });
  for (let i = 0; i < solid.faces.length; i++) {
    if (!touchedFaces.has(i)) history.push({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] });
  }
  for (let i = 0; i < solid.edges.length; i++) {
    if (removed.has(i)) continue;
    history.push({ relation: 'same', from: { input: 0, kind: 'edge', index: i }, to: [{ kind: 'edge', index: keepIndex.get(i)! }] });
  }
  return [{ faces, edges: keep, minDim: solid.minDim, bounds: solid.bounds }, history];
}

/** Shell: open faces are removed, the rest are kept, and one inner face is generated per open face. */
function shell(solids: FSolid[], thickness: number, openFaces: readonly SubshapeAddr[]): [FSolid, HistoryMapping[]] {
  const solid = one(solids);
  if (thickness <= 0 || 2 * thickness >= solid.minDim) {
    throw new KernelError('FAILED_OPERATION', `shell of ${thickness} mm does not fit a solid with minimum dimension ${solid.minDim} mm`);
  }
  const open = new Set(openFaces.map((a) => a.index));
  for (const a of openFaces) if (a.kind !== 'face' || !solid.faces[a.index]) throw new KernelError('INVALID_INPUT', `no open face ${a.index}`);
  const faces: FFace[] = [];
  const newIndex = new Map<number, number>();
  const history: HistoryMapping[] = [];
  solid.faces.forEach((f, i) => {
    if (open.has(i)) {
      history.push({ relation: 'deleted', from: { input: 0, kind: 'face', index: i }, to: [] });
      return;
    }
    newIndex.set(i, faces.length);
    faces.push(f);
    history.push({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: newIndex.get(i)! }] });
  });
  for (const i of open) {
    const f = solid.faces[i]!;
    const to: OutAddr = { kind: 'face', index: faces.length };
    faces.push({ origin: 'shell', area: f.area, centroid: f.centroid, geom: f.geom });
    history.push({ relation: 'generated', from: { input: 0, kind: 'face', index: i }, to: [to] });
  }
  return [{ faces, edges: [], minDim: solid.minDim - 2 * thickness, bounds: solid.bounds }, history];
}

/** Whole-body unify: the faces are unchanged, every face maps to itself. */
function unifyBody(solid: FSolid): [FSolid, HistoryMapping[]] {
  const history: HistoryMapping[] = solid.faces.map((_, i) => ({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] }));
  return [{ ...solid }, history];
}

function boundsOf(points: readonly V3[]): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, p[i]!);
      max[i] = Math.max(max[i]!, p[i]!);
    }
  return { min, max };
}

function unionBounds(bs: readonly Bounds[]): Bounds {
  return boundsOf(bs.flatMap((b) => [b.min, b.max]));
}

function intersectBounds(bs: readonly Bounds[]): Bounds {
  const min: [number, number, number] = [0, 0, 0];
  const max: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    min[i] = Math.max(...bs.map((b) => b.min[i]!));
    max[i] = Math.min(...bs.map((b) => b.max[i]!));
  }
  return { min, max };
}

