// Test-only adapter: runs the real packages/kernel (occt-wasm, in Node) behind the document
// layer's GeometryKernel contract. Production code never imports this file or the kernel.
//
// The adapter does three things the contract asks for and the kernel does not do itself:
//   - maps each single-step document operation onto kernel operations (profiles are made and
//     released inside the step, so a profile face never outlives its extrusion);
//   - reports bounds on every result, from the kernel's bounding box;
//   - treats a release of an unknown token as a no-op, as the contract requires.

import { KernelSession } from '../../../kernel/src/session';
import type { TessellationResult } from '../../../kernel/src/types';
import type { PlaneFrame, V2, V3 } from '@cad/language';
import type { Bounds, SweepPathSpec, GeometryKernel, KernelCapabilities, KernelOp, KernelResult, ProfileCurve, ProfileRegion, ShapeToken, SubshapeAddr, TessellatedBody, TessellationQuality } from '../../src/contracts/kernel';

// The kernel's own shapes, as the adapter needs them. Kept local so no kernel type leaks out.
type KProfileLoop = Record<string, unknown>;

function loopOf(curves: readonly ProfileCurve[]): KProfileLoop {
  if (curves.length === 1 && curves[0]!.kind === 'circle') {
    const c = curves[0]!;
    return { kind: 'circle', center: c.center, radius: c.radius, label: kernelLabel(c.label) };
  }
  const first = curves[0];
  if (!first || (first.kind !== 'line' && first.kind !== 'arc' && first.kind !== 'spline')) {
    throw new Error('the adapter needs a path loop or a single circle');
  }
  const start = curveStart(first);
  return {
    kind: 'path',
    start,
    segments: curves.map((c) => segmentOf(c)),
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
      // The point at parameter 0 of the ellipse (the end of the major axis).
      return [c.center[0] + c.majorRadius * Math.cos(c.rotation), c.center[1] + c.majorRadius * Math.sin(c.rotation)];
  }
}

function pointOnArc(center: V2, radius: number, angle: number): V2 {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

/**
 * The kernel labels a swept face 'lat:<segment label>' itself, so the document's 'lat:e1' is passed
 * as 'e1'. Cap labels ('cap:top') come from the kernel and need no change.
 */
function kernelLabel(label: string): string {
  return label.startsWith('lat:') ? label.slice(4) : label;
}

function segmentOf(c: ProfileCurve): Record<string, unknown> {
  switch (c.kind) {
    case 'line':
      return { kind: 'line', to: c.end, label: kernelLabel(c.label) };
    case 'arc': {
      const via = pointOnArc(c.center, c.radius, c.startAngle + c.sweep / 2);
      const to = pointOnArc(c.center, c.radius, c.startAngle + c.sweep);
      return { kind: 'arc', via, to, label: kernelLabel(c.label) };
    }
    case 'spline':
      return { kind: 'spline', through: c.points.slice(1), label: kernelLabel(c.label) };
    case 'circle':
    case 'ellipse':
      throw new Error('a circle or an ellipse is a loop, not a segment');
  }
}

function profileOf(frame: PlaneFrame, region: ProfileRegion, shift: number): Record<string, unknown> {
  const origin: V3 = [
    frame.origin[0] + shift * frame.normal[0],
    frame.origin[1] + shift * frame.normal[1],
    frame.origin[2] + shift * frame.normal[2],
  ];
  const outer = region.outer.length === 1 && region.outer[0]!.kind === 'circle' ? (region.outer[0] as ProfileCurve) : undefined;
  const outerLoop = outer ? loopOf([outer]) : loopOf(region.outer);
  return {
    frame: { origin, xDir: frame.xDir, normal: frame.normal },
    outer: outerLoop,
    holes: region.holes.map((h) => loopOf(h)),
  };
}

export interface RealKernelOptions {
  readonly sessionId?: string;
}

/** A GeometryKernel backed by a real KernelSession. */
export class RealKernel implements GeometryKernel {
  readonly capabilities: KernelCapabilities = { name: 'occt-wasm 5.27.0 (test adapter)', history: true };
  /** The underlying session, for tests that need the kernel's own queries (volume, token counts). */
  readonly session: KernelSession;

  private constructor(session: KernelSession) {
    this.session = session;
  }

  static async create(options: RealKernelOptions = {}): Promise<RealKernel> {
    return new RealKernel(await KernelSession.create({ sessionId: options.sessionId }));
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  /** Tokens the session still holds. */
  liveTokens(): number {
    return this.session.stats().tokens;
  }

  async run(op: KernelOp, inputs: readonly ShapeToken[], options: { readonly signal?: AbortSignal } = {}): Promise<KernelResult> {
    switch (op.op) {
      case 'extrude': {
        // One region per sweep. The profile face is a temporary: it is released after the sweep.
        const profile = await this.session.run({ op: 'profileFace', profile: profileOf(op.frame, op.region, op.from) } as never, []);
        try {
          const r = await this.session.run({ op: 'extrude', mode: { kind: 'oneSide', distance: op.to - op.from } } as never, [profile.shape]);
          return this.wrap(r);
        } finally {
          await this.release(profile.shape);
        }
      }
      case 'revolve': {
        const profile = await this.session.run({ op: 'profileFace', profile: profileOf(op.frame, op.region, 0) } as never, []);
        try {
          const r = await this.session.run({ op: 'revolve', origin: op.axisOrigin, direction: op.axisDir, angle: op.angle } as never, [profile.shape]);
          return this.wrap(r);
        } finally {
          await this.release(profile.shape);
        }
      }
      case 'sweep': {
        // One region along one path. The profile and the path are temporaries, released after the sweep.
        const profile = await this.session.run({ op: 'profileFace', profile: profileOf(op.frame, op.region, 0) } as never, []);
        let path: ShapeToken | undefined;
        try {
          // A path of body edges is made from the body (input 0), in the kernel's own order (P7-06).
          path = op.path.kind === 'edges'
            ? (await this.session.run({ op: 'edgePath', edges: op.path.edges.map((e) => e.index) } as never, [inputs[0]!])).shape
            : (await this.session.run(pathOpOf(op.path) as never, [])).shape;
          const twist = op.twist !== undefined && op.twist !== 0 ? { twist: op.twist } : {};
          const r = await this.session.run({ op: 'sweep', orientation: op.orientation, corner: op.corner, ...twist } as never, [profile.shape, path]);
          return this.wrap(r);
        } finally {
          if (path !== undefined) await this.release(path);
          await this.release(profile.shape);
        }
      }
      case 'loft': {
        // One face per section, released after the loft.
        const faces: ShapeToken[] = [];
        try {
          for (const sec of op.sections) {
            const f = await this.session.run({ op: 'profileFace', profile: profileOf(sec.frame, sec.region, 0) } as never, []);
            faces.push(f.shape);
          }
          const endPoint = op.apex ? { endPoint: [...op.apex] } : {};
          return this.wrap(await this.session.run({ op: 'loft', ruled: op.ruled, ...endPoint } as never, faces));
        } finally {
          for (const t of faces) await this.release(t);
        }
      }
      case 'boolean':
        return this.wrap(await this.session.run((op.kind === 'fuse' ? { op: 'fuse', unify: op.unify } : { op: op.kind }) as never, inputs));
      case 'fillet':
        return this.wrap(await this.session.run({ op: 'fillet', radius: op.radius, edges: op.edges.map(addr) } as never, inputs));
      case 'chamfer':
        return this.wrap(await this.session.run({ op: 'chamfer', distance: op.distance, edges: op.edges.map(addr) } as never, inputs));
      case 'shell':
        return this.wrap(await this.session.run({ op: 'shell', thickness: op.thickness, faces: op.openFaces.map(addr) } as never, inputs));
      case 'unify':
        return this.wrap(await this.session.run({ op: 'unify' } as never, inputs));
      case 'transform':
        return this.wrap(await this.session.run({ op: 'transform', matrix: [...op.matrix] } as never, inputs));
      case 'import': {
        // The session's import reads the file in the kernel; its result already carries parts and sewn.
        const r = await this.session.importFile({ format: op.format, units: op.units, bytes: op.bytes });
        return { ...this.wrap(r), parts: r.parts, sewn: r.sewn, ...(r.leftOut ? { leftOut: r.leftOut } : {}) };
      }
      case 'offsetFaces':
        return this.wrap(await this.session.run({ op: 'offsetFaces', faces: op.faces.map(addr), distance: op.distance } as never, inputs));
      case 'thickenSheet':
        return this.wrap(await this.session.run({ op: 'thickenSheet', thickness: op.thickness } as never, inputs));
      case 'draft':
        return this.wrap(await this.session.run({ op: 'draft', faces: op.faces.map(addr), angle: op.angle, direction: [...op.direction], neutral: { origin: [...op.neutral.origin], normal: [...op.neutral.normal] } } as never, inputs));
      case 'chainSheet': {
        const path = pathOpOf({ kind: 'chain', start: op.start, segments: op.segments });
        return this.wrap(await this.session.run({ op: 'chainSheet', start: path.start, segments: path.segments, depth: [...op.depth], closed: op.closed === true } as never, []));
      }
      case 'thread':
        return this.wrap(
          await this.session.run({ op: 'thread', kind: op.kind, diameter: op.diameter, pitch: op.pitch, length: op.length, hand: op.hand, clearance: op.clearance, origin: op.origin, axis: op.axis } as never, inputs),
        );
    }
    void options;
    throw new Error(`unsupported operation ${(op as { op: string }).op}`);
  }

  /** Releasing an unknown token is a no-op (ADR-006). The session refuses it, so it is caught here. */
  async release(token: ShapeToken): Promise<void> {
    try {
      await this.session.release(token);
    } catch (err) {
      if ((err as { code?: string }).code !== 'UNKNOWN_TOKEN') throw err;
    }
  }

  async tessellate(token: ShapeToken, quality: TessellationQuality): Promise<TessellatedBody> {
    return tessellatedBodyOf(this.session.tessellate(token, quality.linear, quality.angular));
  }

  async dispose(): Promise<void> {
    await this.session.dispose();
  }

  private wrap(r: { shape: ShapeToken; faces: KernelResult['faces']; edges: KernelResult['edges']; history: KernelResult['history']; bounds: Bounds; solids: number; volume: number }): KernelResult {
    return { shape: r.shape, faces: r.faces, edges: r.edges, history: r.history, bounds: r.bounds, solids: r.solids, volume: r.volume };
  }
}

/**
 * The contract's display geometry from the kernel's tessellation. Faces are split out of the shared vertex
 * list, so no vertex is shared between faces. Edge polylines are copied per edge position.
 */
function tessellatedBodyOf(t: TessellationResult): TessellatedBody {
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

/** The kernel operation that makes a sweep path: a chain of pieces, or a helix. */
function pathOpOf(p: Exclude<SweepPathSpec, { kind: 'edges' }>): Record<string, unknown> {
  if (p.kind === 'helix') {
    const endRadius = p.endRadius !== undefined ? { endRadius: p.endRadius } : {};
    return { op: 'helix', origin: [...p.origin], axis: [...p.axis], pitch: p.pitch, turns: p.turns, radius: p.radius, ...endRadius, hand: p.hand };
  }
  return {
    op: 'path',
    start: [...p.start],
    segments: p.segments.map((g) => {
      if (g.kind === 'line') return { kind: 'line', to: [...g.to], label: g.label };
      if (g.kind === 'arc') return { kind: 'arc', via: [...g.via], to: [...g.to], label: g.label };
      return { kind: 'spline', through: g.through.map((q) => [...q]), label: g.label };
    }),
  };
}

function addr(a: SubshapeAddr): SubshapeAddr {
  return { input: a.input, kind: a.kind, index: a.index };
}

/** Volume of a token, from the real kernel. Tests use this to check geometry. */
export function volumeOf(kernel: RealKernel, token: ShapeToken): number {
  return kernel.session.properties(token).volume;
}
