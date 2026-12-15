// Binding-agnostic geometry kernel interface (async, operation-level), plus a fake
// kernel that models just enough B-rep behaviour to test the document layer:
// box/extrude, fillet, split and unify, each with positional history.
//
// Rules the interface imposes on any real binding (for example occt-wasm or replicad):
//   1. Operations are the unit of work. The document layer never calls booleans or
//      fillets directly; it builds a KernelOp and gets back a KernelResult.
//   2. Shape tokens are valid only in the session that produced them. Never persist them.
//   3. History is positional (index into the input and output sub-shape lists in the
//      order the binding reports them). Unchanged sub-shapes must be reported with
//      relation 'same'. OCCT's history lists omit unchanged sub-shapes, so the adapter
//      has to add them (for example with IsSame).
//   4. A cancellation signal is honoured between operations only. A kernel call that is
//      already running is not interrupted; the way to cancel it is to terminate the worker.

import type { Fingerprint, TopoType } from './schema.ts';

export type ShapeToken = string;

export interface SubshapeAddr {
  /** Index of the input shape in the operation's input list. */
  readonly input: number;
  readonly kind: TopoType;
  readonly index: number;
}

export interface OutAddr {
  readonly kind: TopoType;
  readonly index: number;
}

export type HistoryRelation = 'same' | 'modified' | 'generated' | 'deleted';

export interface HistoryMapping {
  readonly relation: HistoryRelation;
  readonly from: SubshapeAddr;
  /** Output sub-shapes. Empty for 'deleted'. A merge gives several 'from' entries pointing at one 'to'. */
  readonly to: readonly OutAddr[];
}

export interface OutSubshape {
  readonly kind: TopoType;
  readonly index: number;
  readonly fingerprint: Fingerprint;
  /** Creation provenance label set by the operation, e.g. 'cap:top' or 'lat:e3'. Used only for newly created sub-shapes. */
  readonly origin?: string;
  /** For edges: indices of the two adjacent faces in the output. */
  readonly faces?: readonly [number, number];
}

export interface KernelResult {
  readonly shape: ShapeToken;
  readonly faces: readonly OutSubshape[];
  readonly edges: readonly OutSubshape[];
  readonly history: readonly HistoryMapping[];
}

export type KernelOp =
  | { readonly op: 'extrudeRect'; readonly width: number; readonly height: number; readonly depth: number; readonly sideOrigins: readonly [string, string, string, string] }
  | { readonly op: 'fillet'; readonly radius: number; readonly edges: readonly SubshapeAddr[] }
  | { readonly op: 'chamfer'; readonly distance: number; readonly edges: readonly SubshapeAddr[] }
  | { readonly op: 'splitFace'; readonly face: number }
  | { readonly op: 'unifyFaces'; readonly a: number; readonly b: number };

export interface KernelCapabilities {
  readonly name: string;
  readonly history: boolean;
}

export interface GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities;
  run(op: KernelOp, inputs: readonly ShapeToken[], options?: { readonly signal?: AbortSignal }): Promise<KernelResult>;
  release(token: ShapeToken): Promise<void>;
  dispose(): Promise<void>;
}

export type KernelErrorCode = 'FAILED_OPERATION' | 'INVALID_INPUT' | 'CANCELLED';

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  constructor(code: KernelErrorCode, message: string) {
    super(message);
    this.name = 'KernelError';
    this.code = code;
  }
}

// ---------- fake kernel ----------

type V3 = readonly [number, number, number];

interface FFace {
  readonly origin?: string;
  readonly normal: V3;
  readonly area: number;
  readonly centroid: V3;
  readonly geom: 'plane' | 'cylinder';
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
}

export interface FakeKernelOptions {
  /** Artificial latency per operation, used by cancellation tests. */
  readonly delayMs?: number;
}

let sessionCounter = 0;

export class FakeKernel implements GeometryKernel {
  readonly sessionId: string;
  readonly capabilities: KernelCapabilities = { name: 'fake-kernel', history: true };
  /** Names of operations executed, in order. Tests use this to prove which features were recomputed. */
  readonly calls: string[] = [];
  private readonly shapes = new Map<ShapeToken, FSolid>();
  private nextToken = 0;
  private readonly delayMs: number;

  constructor(options: FakeKernelOptions = {}) {
    this.sessionId = `fake-${++sessionCounter}`;
    this.delayMs = options.delayMs ?? 0;
  }

  async run(op: KernelOp, inputs: readonly ShapeToken[], options: { readonly signal?: AbortSignal } = {}): Promise<KernelResult> {
    if (options.signal?.aborted) throw new KernelError('CANCELLED', 'operation cancelled before start');
    this.calls.push(op.op);
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    const inputSolids = inputs.map((t) => {
      const s = this.shapes.get(t);
      if (!s) throw new KernelError('INVALID_INPUT', `unknown or released token ${t}`);
      return s;
    });
    switch (op.op) {
      case 'extrudeRect':
        return this.store(extrudeRect(op), []);
      case 'fillet':
        return this.store(...this.edgeOp(inputSolids, op.edges, op.radius, 'fillet'));
      case 'chamfer':
        return this.store(...this.edgeOp(inputSolids, op.edges, op.distance, 'chamfer'));
      case 'splitFace':
        return this.store(...splitFace(inputSolids[0]!, op.face));
      case 'unifyFaces':
        return this.store(...unifyFaces(inputSolids[0]!, op.a, op.b));
    }
  }

  private edgeOp(inputs: FSolid[], edges: readonly SubshapeAddr[], size: number, kind: 'fillet' | 'chamfer'): [FSolid, HistoryMapping[]] {
    const solid = inputs[0];
    if (!solid) throw new KernelError('INVALID_INPUT', 'edge operation needs one input');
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
      fingerprint: { type: 'face', geom: f.geom, area: f.area, centroid: f.centroid, axis: f.normal },
    }));
    const edges: OutSubshape[] = solid.edges.map((e, i) => ({
      kind: 'edge',
      index: i,
      faces: [e.a, e.b],
      fingerprint: { type: 'edge', geom: 'line', length: e.length, centroid: e.mid },
    }));
    return { shape: token, faces, edges, history };
  }

  async release(token: ShapeToken): Promise<void> {
    this.shapes.delete(token);
  }

  async dispose(): Promise<void> {
    this.shapes.clear();
  }

  /** Number of live tokens. Used to prove that release is called. */
  liveTokens(): number {
    return this.shapes.size;
  }
}

function extrudeRect(op: Extract<KernelOp, { op: 'extrudeRect' }>): FSolid {
  const { width: w, height: h, depth: d, sideOrigins: s } = op;
  const faces: FFace[] = [
    { origin: 'cap:bottom', normal: [0, 0, -1], area: w * h, centroid: [w / 2, h / 2, 0], geom: 'plane' },
    { origin: 'cap:top', normal: [0, 0, 1], area: w * h, centroid: [w / 2, h / 2, d], geom: 'plane' },
    { origin: s[0], normal: [0, -1, 0], area: w * d, centroid: [w / 2, 0, d / 2], geom: 'plane' },
    { origin: s[1], normal: [1, 0, 0], area: h * d, centroid: [w, h / 2, d / 2], geom: 'plane' },
    { origin: s[2], normal: [0, 1, 0], area: w * d, centroid: [w / 2, h, d / 2], geom: 'plane' },
    { origin: s[3], normal: [-1, 0, 0], area: h * d, centroid: [0, h / 2, d / 2], geom: 'plane' },
  ];
  // Faces: 0 bottom, 1 top, 2 front(y=0), 3 right(x=w), 4 back(y=h), 5 left(x=0).
  const edges: FEdge[] = [
    { a: 0, b: 2, length: w, mid: [w / 2, 0, 0] },
    { a: 0, b: 3, length: h, mid: [w, h / 2, 0] },
    { a: 0, b: 4, length: w, mid: [w / 2, h, 0] },
    { a: 0, b: 5, length: h, mid: [0, h / 2, 0] },
    { a: 1, b: 2, length: w, mid: [w / 2, 0, d] },
    { a: 1, b: 3, length: h, mid: [w, h / 2, d] },
    { a: 1, b: 4, length: w, mid: [w / 2, h, d] },
    { a: 1, b: 5, length: h, mid: [0, h / 2, d] },
    { a: 2, b: 3, length: d, mid: [w, 0, d / 2] },
    { a: 3, b: 4, length: d, mid: [w, h, d / 2] },
    { a: 4, b: 5, length: d, mid: [0, h, d / 2] },
    { a: 5, b: 2, length: d, mid: [0, 0, d / 2] },
  ];
  return { faces, edges, minDim: Math.min(w, h, d) };
}

/**
 * Rounds or chamfers the given input edges. Each adjacent face keeps its index and is
 * reported as modified. Each rounded edge adds one new face, which is generated from that
 * edge. Unchanged faces and edges are reported as 'same'.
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
      normal: [0, 0, 0],
      area: kind === 'fillet' ? (Math.PI / 2) * size * e.length : size * e.length,
      centroid: e.mid,
      geom: kind === 'fillet' ? 'cylinder' : 'plane',
    });
    generated.push({ from: addr, face: newFace });
    outEdges.push({ a: e.a, b: newFace, length: e.length, mid: e.mid }, { a: newFace, b: e.b, length: e.length, mid: e.mid });
  }

  // Drop the filleted originals; keep the rest and the new edges, in that order.
  const keep = outEdges.filter((_, i) => !(i < solid.edges.length && removed.has(i)));
  for (const fi of touchedFaces) history.push({ relation: 'modified', from: { input: 0, kind: 'face', index: fi }, to: [{ kind: 'face', index: fi }] });
  for (const g of generated) history.push({ relation: 'generated', from: g.from, to: [{ kind: 'face', index: g.face }] });
  for (let i = 0; i < solid.faces.length; i++) {
    if (!touchedFaces.has(i)) history.push({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] });
  }
  for (let i = 0; i < solid.edges.length; i++) {
    if (!removed.has(i)) history.push({ relation: 'same', from: { input: 0, kind: 'edge', index: i }, to: [{ kind: 'edge', index: keep.indexOf(outEdges[i]!) }] });
  }
  return [{ faces, edges: keep, minDim: solid.minDim }, history];
}

function splitFace(solid: FSolid, face: number): [FSolid, HistoryMapping[]] {
  const f = solid.faces[face];
  if (!f) throw new KernelError('INVALID_INPUT', `no face ${face}`);
  const half: FFace = { ...f, area: f.area / 2 };
  const faces = solid.faces.map((x, i) => (i === face ? half : x));
  const second: FFace = { ...half, centroid: [f.centroid[0] + 0.25, f.centroid[1], f.centroid[2]] };
  faces.push(second);
  const history: HistoryMapping[] = [{ relation: 'modified', from: { input: 0, kind: 'face', index: face }, to: [{ kind: 'face', index: face }, { kind: 'face', index: faces.length - 1 }] }];
  for (let i = 0; i < solid.faces.length; i++) if (i !== face) history.push({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: i }] });
  // Adjacency is not modelled after split/unify in this fake; edges are cleared.
  return [{ faces, edges: [], minDim: solid.minDim }, history];
}

function unifyFaces(solid: FSolid, a: number, b: number): [FSolid, HistoryMapping[]] {
  const fa = solid.faces[a];
  const fb = solid.faces[b];
  if (!fa || !fb) throw new KernelError('INVALID_INPUT', 'unify needs two faces');
  const merged: FFace = { ...fa, area: fa.area + fb.area };
  const faces: FFace[] = [];
  const newIndex = new Map<number, number>();
  solid.faces.forEach((f, i) => {
    if (i === b) return;
    newIndex.set(i, faces.length);
    faces.push(i === a ? merged : f);
  });
  const outA = newIndex.get(a)!;
  const history: HistoryMapping[] = [
    { relation: 'modified', from: { input: 0, kind: 'face', index: a }, to: [{ kind: 'face', index: outA }] },
    { relation: 'modified', from: { input: 0, kind: 'face', index: b }, to: [{ kind: 'face', index: outA }] },
  ];
  for (const [i, j] of newIndex) if (i !== a) history.push({ relation: 'same', from: { input: 0, kind: 'face', index: i }, to: [{ kind: 'face', index: j }] });
  return [{ faces, edges: [], minDim: solid.minDim }, history];
}
