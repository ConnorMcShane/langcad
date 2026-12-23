// The production GeometryKernel: the document layer's contract, implemented over the kernel worker.
//
// Lives in apps/web because it is the one place that knows both sides. Neither @cad/kernel nor @cad/document
// imports the other in production code. The contract's operations are single steps (ADR-006). Two of them need
// work from this layer:
//   - extrude and revolve take one region. A profile face is made from the region for the step, and released in
//     a `finally`, so it never outlives its sweep, on success, failure or abort;
//   - tessellation is returned per face, per edge and per vertex, in position order, with no vertex shared
//     between faces (the contract's TessellatedBody).
// Everything else maps one to one. History and creation labels pass through unchanged. Errors pass through
// unchanged, so the document layer recognises them by name and code.

import type { ImportProgress, KernelClient, KernelOp as WireOp, PathSegment3, PlanarProfile, ProfileLoop, ProfileSegment, TessellationResult, Vec3 as WireVec3 } from '@cad/kernel';
import type {
  GeometryKernel,
  KernelCapabilities,
  KernelOp,
  KernelResult,
  PlaneFrame,
  ProfileCurve,
  ProfileRegion,
  ShapeToken,
  TessellatedBody,
  TessellationQuality,
  V2,
  V3,
  RawMeasure,
  SweepPathSpec,
} from '@cad/document';

const CAPABILITIES: KernelCapabilities = { name: 'occt-wasm 5.27.0 (kernel worker)', history: true };

export interface CallOptions {
  readonly signal?: AbortSignal;
}

/** A GeometryKernel over a KernelClient. The client owns the worker; disposing this disposes the client. */
export class KernelGeometry implements GeometryKernel {
  readonly capabilities = CAPABILITIES;
  readonly #client: KernelClient;
  readonly #importListeners = new Set<(progress: ImportProgress | null) => void>();

  constructor(client: KernelClient) {
    this.#client = client;
  }

  /**
   * Told each phase of an import while one runs (reading, faces, sewing, checking, describing), and null when it ends.
   * Returns the unsubscribe function.
   */
  subscribeImportProgress(listener: (progress: ImportProgress | null) => void): () => void {
    this.#importListeners.add(listener);
    return () => {
      this.#importListeners.delete(listener);
    };
  }

  /** The current worker's session id. It changes when the worker is replaced, and every earlier token is then stale. */
  get sessionId(): string {
    return this.#client.sessionId;
  }

  /** The client underneath, for the app's own diagnostics (crash count, in-flight calls). */
  get client(): KernelClient {
    return this.#client;
  }

  /** The exact geometry of one face, edge or vertex of a body, by index. Read-only: the body does not change. */
  async measure(token: ShapeToken, kind: 'face' | 'edge' | 'vertex', index: number, options: { readonly signal?: AbortSignal } = {}): Promise<RawMeasure> {
    return this.#client.measure(token, kind, index, options.signal ? { signal: options.signal } : {});
  }

  async distance(a: ShapeToken, kindA: 'face' | 'edge' | 'vertex', indexA: number, b: ShapeToken, kindB: 'face' | 'edge' | 'vertex', indexB: number, options: { readonly signal?: AbortSignal } = {}): Promise<number> {
    return this.#client.distance(a, kindA, indexA, b, kindB, indexB, options.signal ? { signal: options.signal } : {});
  }

  async run(op: KernelOp, inputs: readonly ShapeToken[], options: { readonly signal?: AbortSignal } = {}): Promise<KernelResult> {
    const callOptions: CallOptions = options.signal ? { signal: options.signal } : {};
    const result = await this.#dispatch(op, inputs, callOptions);
    // An abort that arrives after the result is complete still counts: the caller asked to stop, so the result is
    // released and not returned. A sweep does this itself (#sweep); this covers the other operations.
    if (options.signal?.aborted) {
      await this.#releaseQuietly(result.shape);
      throw abortError('the operation was cancelled after it finished, so its result was discarded');
    }
    return result;
  }

  async #dispatch(op: KernelOp, inputs: readonly ShapeToken[], callOptions: CallOptions): Promise<KernelResult> {
    switch (op.op) {
      case 'extrude':
        return this.#sweep(op.frame, op.region, op.from, callOptions, () => ({
          op: 'extrude',
          mode: { kind: 'oneSide', distance: op.to - op.from },
        }));
      case 'revolve':
        return this.#sweep(op.frame, op.region, 0, callOptions, () => ({
          op: 'revolve',
          origin: [...op.axisOrigin] as WireVec3,
          direction: [...op.axisDir] as WireVec3,
          angle: op.angle,
        }));
      case 'sweep':
        return this.#sweepStep(op, inputs, callOptions);
      case 'loft':
        return this.#loftStep(op, callOptions);
      case 'boolean':
        return this.#client.run({ op: op.kind }, [...inputs], callOptions);
      case 'fillet':
        return this.#client.run({ op: 'fillet', radius: op.radius, edges: op.edges.map(addr) }, [...inputs], callOptions);
      case 'chamfer':
        return this.#client.run({ op: 'chamfer', distance: op.distance, edges: op.edges.map(addr) }, [...inputs], callOptions);
      case 'shell':
        return this.#client.run({ op: 'shell', thickness: op.thickness, faces: op.openFaces.map(addr) }, [...inputs], callOptions);
      case 'unify':
        return this.#client.run({ op: 'unify' }, [...inputs], callOptions);
      case 'transform':
        return this.#client.run({ op: 'transform', matrix: [...op.matrix] }, [...inputs], callOptions);
      case 'import':
        return this.#importFile(op, callOptions);
      case 'offsetFaces':
        return this.#client.run({ op: 'offsetFaces', faces: op.faces.map(addr), distance: op.distance }, [...inputs], callOptions);
      case 'thickenSheet':
        return this.#client.run({ op: 'thickenSheet', thickness: op.thickness }, [...inputs], callOptions);
      case 'draft':
        return this.#client.run(
          { op: 'draft', faces: op.faces.map(addr), angle: op.angle, direction: [...op.direction] as WireVec3, neutral: { origin: [...op.neutral.origin] as WireVec3, normal: [...op.neutral.normal] as WireVec3 } },
          [...inputs],
          callOptions,
        );
      case 'chainSheet': {
        const path = pathOpOf({ kind: 'chain', start: op.start, segments: op.segments }) as Extract<WireOp, { op: 'path' }>;
        return this.#client.run({ op: 'chainSheet', start: path.start, segments: path.segments, depth: [...op.depth] as WireVec3, ...(op.closed ? { closed: true } : {}) }, [], callOptions);
      }
      case 'thread':
        return this.#client.run({ op: 'thread', kind: op.kind, diameter: op.diameter, pitch: op.pitch, length: op.length, hand: op.hand, clearance: op.clearance, origin: op.origin, axis: op.axis }, [...inputs], callOptions);
    }
    throw new Error(`unsupported operation ${(op as { op: string }).op}`);
  }

  /**
   * Reads one imported file in the worker. Progress goes to the listeners; a cancel (the signal) stops it at the next
   * phase. The listeners get null when the read ends, whatever its outcome.
   */
  async #importFile(op: { readonly format: 'step' | 'stl' | '3mf'; readonly units: 'mm' | 'cm' | 'm' | 'in'; readonly bytes: Uint8Array }, callOptions: CallOptions): Promise<KernelResult> {
    const listeners = this.#importListeners;
    const onProgress = (progress: ImportProgress): void => {
      for (const l of [...listeners]) l(progress);
    };
    try {
      return await this.#client.importFile({ format: op.format, units: op.units, bytes: op.bytes }, { ...callOptions, onProgress });
    } finally {
      for (const l of [...listeners]) l(null);
    }
  }

  /**
   * Makes the profile face for one region, runs the sweep on it, and releases the profile face whatever happens.
   * A result that arrives after the caller aborted is released too, so an abort never leaves a body behind.
   */
  async #sweep(frame: PlaneFrame, region: ProfileRegion, shift: number, options: CallOptions, step: () => WireOp): Promise<KernelResult> {
    const profile = profileOf(frame, region, shift);
    const face = await this.#client.run({ op: 'profileFace', profile }, [], options);
    try {
      const result = await this.#client.run(step(), [face.shape], options);
      if (options.signal?.aborted) {
        await this.#releaseQuietly(result.shape);
        throw abortError('the sweep was cancelled after it finished, so its result was discarded');
      }
      return result;
    } finally {
      await this.#releaseQuietly(face.shape);
    }
  }

  /**
   * One region swept along one path. The profile face and the path are made for the step and released in `finally`s, so
   * neither outlives the sweep, on success, failure or abort. A result that arrives after an abort is released too.
   */
  async #sweepStep(op: Extract<KernelOp, { op: 'sweep' }>, inputs: readonly ShapeToken[], options: CallOptions): Promise<KernelResult> {
    const face = await this.#client.run({ op: 'profileFace', profile: profileOf(op.frame, op.region, 0) }, [], options);
    try {
      // A path of body edges is one ordered wire made from the body, which is the sweep's input 0 (P7-06).
      const path = op.path.kind === 'edges'
        ? await this.#client.run({ op: 'edgePath', edges: op.path.edges.map((e) => e.index) }, [inputs[0]!], options)
        : await this.#client.run(pathOpOf(op.path), [], options);
      try {
        const twist = op.twist !== undefined && op.twist !== 0 ? { twist: op.twist } : {};
        const result = await this.#client.run({ op: 'sweep', orientation: op.orientation, corner: op.corner, ...twist }, [face.shape, path.shape], options);
        if (options.signal?.aborted) {
          await this.#releaseQuietly(result.shape);
          throw abortError('the sweep was cancelled after it finished, so its result was discarded');
        }
        return result;
      } finally {
        await this.#releaseQuietly(path.shape);
      }
    } finally {
      await this.#releaseQuietly(face.shape);
    }
  }

  /** A loft through its sections in order: one profile face per section, all released after the loft. */
  async #loftStep(op: Extract<KernelOp, { op: 'loft' }>, options: CallOptions): Promise<KernelResult> {
    const faces: ShapeToken[] = [];
    try {
      for (const sec of op.sections) {
        const face = await this.#client.run({ op: 'profileFace', profile: profileOf(sec.frame, sec.region, 0) }, [], options);
        faces.push(face.shape);
      }
      const endPoint = op.apex ? { endPoint: [...op.apex] as WireVec3 } : {};
      const result = await this.#client.run({ op: 'loft', ruled: op.ruled, ...endPoint }, faces, options);
      if (options.signal?.aborted) {
        await this.#releaseQuietly(result.shape);
        throw abortError('the loft was cancelled after it finished, so its result was discarded');
      }
      return result;
    } finally {
      for (const t of faces) await this.#releaseQuietly(t);
    }
  }

  async release(token: ShapeToken): Promise<void> {
    await this.#client.release(token);
  }

  async tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody> {
    return tessellatedBodyOf(await this.#client.tessellate(token, quality.linear, quality.angular));
  }

  async dispose(): Promise<void> {
    await this.#client.dispose();
  }

  /** A release that fails must not mask the outcome of the sweep. The token is gone with its worker either way. */
  async #releaseQuietly(token: ShapeToken): Promise<void> {
    try {
      await this.#client.release(token);
    } catch {
      /* the token belonged to a worker that is gone, or the client is disposed */
    }
  }
}

function abortError(message: string): Error {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

/** The kernel operation that makes a sweep path: a chain of pieces from a start point, or a helix (edge paths are made from the body). */
function pathOpOf(p: Exclude<SweepPathSpec, { kind: 'edges' }>): WireOp {
  if (p.kind === 'helix') {
    return {
      op: 'helix',
      origin: [...p.origin] as WireVec3,
      axis: [...p.axis] as WireVec3,
      pitch: p.pitch,
      turns: p.turns,
      radius: p.radius,
      ...(p.endRadius !== undefined ? { endRadius: p.endRadius } : {}),
      hand: p.hand,
    };
  }
  return {
    op: 'path',
    start: [...p.start] as WireVec3,
    segments: p.segments.map((g): PathSegment3 => {
      if (g.kind === 'line') return { kind: 'line', to: [...g.to] as WireVec3, ...(g.label !== undefined ? { label: g.label } : {}) };
      if (g.kind === 'arc') return { kind: 'arc', via: [...g.via] as WireVec3, to: [...g.to] as WireVec3, ...(g.label !== undefined ? { label: g.label } : {}) };
      return { kind: 'spline', through: g.through.map((q) => [...q] as WireVec3), ...(g.label !== undefined ? { label: g.label } : {}) };
    }),
  };
}

function addr(a: { input: number; kind: 'face' | 'edge' | 'vertex'; index: number }) {
  return { input: a.input, kind: a.kind, index: a.index };
}

// ---- profiles -------------------------------------------------------------------------------------

/** The kernel's profile for one region, shifted along the frame normal by `shift`. Labels follow the kernel's rule. */
export function profileOf(frame: PlaneFrame, region: ProfileRegion, shift: number): PlanarProfile {
  const origin: WireVec3 = [
    frame.origin[0] + shift * frame.normal[0],
    frame.origin[1] + shift * frame.normal[1],
    frame.origin[2] + shift * frame.normal[2],
  ];
  return {
    frame: { origin, xDir: [...frame.xDir] as WireVec3, normal: [...frame.normal] as WireVec3 },
    outer: loopOf(region.outer),
    holes: region.holes.map((h) => loopOf(h)),
  };
}

function loopOf(curves: readonly ProfileCurve[]): ProfileLoop {
  const first = curves[0];
  if (curves.length === 1 && first?.kind === 'circle') {
    return { kind: 'circle', center: [...first.center] as unknown as [number, number], radius: first.radius, label: kernelLabel(first.label) };
  }
  if (curves.length === 1 && first?.kind === 'ellipse') {
    // P8-07: a whole ellipse is a loop of its own, like a circle.
    return { kind: 'ellipse', center: [...first.center] as unknown as [number, number], majorRadius: first.majorRadius, minorRadius: first.minorRadius, rotation: first.rotation, label: kernelLabel(first.label) };
  }
  if (!first || (first.kind !== 'line' && first.kind !== 'arc' && first.kind !== 'spline')) {
    throw new Error('a profile loop must be a path of lines, arcs and splines, or a single circle or ellipse');
  }
  return {
    kind: 'path',
    start: curveStart(first),
    segments: curves.map(segmentOf),
  };
}

function curveStart(c: ProfileCurve): V2 {
  switch (c.kind) {
    case 'line':
      return c.start;
    case 'arc':
      return pointOnArc(c.center, c.radius, c.startAngle);
    case 'spline':
      return c.points[0]!;
    case 'circle':
      return c.center;
    case 'ellipse':
      // The point at parameter 0: the end of the major axis.
      return [c.center[0] + c.majorRadius * Math.cos(c.rotation), c.center[1] + c.majorRadius * Math.sin(c.rotation)];
  }
}

function pointOnArc(center: V2, radius: number, angle: number): V2 {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

/** The kernel labels a swept side 'lat:<segment label>' itself, so the document's 'lat:e1' is passed as 'e1'. */
function kernelLabel(label: string): string {
  return label.startsWith('lat:') ? label.slice(4) : label;
}

function segmentOf(c: ProfileCurve): ProfileSegment {
  switch (c.kind) {
    case 'line':
      return { kind: 'line', to: [...c.end] as unknown as [number, number], label: kernelLabel(c.label) };
    case 'arc': {
      const via = pointOnArc(c.center, c.radius, c.startAngle + c.sweep / 2);
      const to = pointOnArc(c.center, c.radius, c.startAngle + c.sweep);
      return { kind: 'arc', via: [...via] as unknown as [number, number], to: [...to] as unknown as [number, number], label: kernelLabel(c.label) };
    }
    case 'spline':
      return { kind: 'spline', through: c.points.slice(1).map((p) => [...p] as unknown as [number, number]), label: kernelLabel(c.label) };
    case 'circle':
    case 'ellipse':
      throw new Error('a circle or an ellipse is a loop, not a segment');
  }
}

// ---- tessellation ---------------------------------------------------------------------------------

/**
 * The contract's display geometry from the kernel's tessellation. Each face takes its own copy of its vertices,
 * with the normals the kernel gave them. Each edge takes its polyline. Vertices keep their order.
 */
export function tessellatedBodyOf(t: TessellationResult): TessellatedBody {
  const faces: TessellatedBody['faces'][number][] = [];
  for (let f = 0; f < t.faceCount; f++) {
    const first = t.faceTriangles[2 * f]!;
    const count = t.faceTriangles[2 * f + 1]!;
    const local = new Map<number, number>();
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    for (let tri = first; tri < first + count; tri++) {
      for (let k = 0; k < 3; k++) {
        const g = t.indices[3 * tri + k]!;
        let l = local.get(g);
        if (l === undefined) {
          l = local.size;
          local.set(g, l);
          positions.push(t.positions[3 * g]!, t.positions[3 * g + 1]!, t.positions[3 * g + 2]!);
          normals.push(t.normals[3 * g]!, t.normals[3 * g + 1]!, t.normals[3 * g + 2]!);
        }
        indices.push(l);
      }
    }
    faces.push({ index: f, positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices) });
  }
  const edges: TessellatedBody['edges'][number][] = [];
  for (let e = 0; e < t.edgeCount; e++) {
    const first = t.edgePointRanges[2 * e]!;
    const count = t.edgePointRanges[2 * e + 1]!;
    edges.push({ index: e, points: t.edgePoints.slice(3 * first, 3 * (first + count)) });
  }
  const vertices: TessellatedBody['vertices'][number][] = [];
  for (let v = 0; v < t.vertexCount; v++) {
    vertices.push({ index: v, position: [t.vertexPositions[3 * v]!, t.vertexPositions[3 * v + 1]!, t.vertexPositions[3 * v + 2]!] as V3 });
  }
  return { faces, edges, vertices };
}
