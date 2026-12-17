/**
 * Helix curves: the kernel operation `helix` (contract.ts). Research: docs/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md section 4.
 * A cylindrical helix is the library's own curve. A conical one (an end radius) is a spline through densely sampled points
 * of the helix; the spline's length is checked against a numerical integral in the tests.
 */
import { KernelError } from './errors.js';
import type { Handle } from './occt/adapter.js';
import type { Kernel, Scope } from './kernel.js';
import { recordOfWire, type PathRecord } from './sweep.js';
import { finite, invalid, length, unitVec3, vec3 } from './validate.js';
import type { Hand, Vec3 } from './types.js';

export interface HelixSpec {
  origin: Vec3;
  axis: Vec3;
  pitch: number;
  turns: number;
  radius: number;
  endRadius?: number;
  hand: Hand;
}

/** Sample count for a conical helix: about 32 per turn, at least 48, at most 4000. */
export function conicalSamples(turns: number): number {
  return Math.min(4000, Math.max(48, Math.ceil(turns * 32)));
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function helixCurve(kernel: Kernel, spec: HelixSpec, s: Scope): { wire: Handle; record: PathRecord } {
  const occt = kernel.occt;
  const origin = vec3('helix', 'origin', spec.origin);
  const axis = unitVec3('helix', 'axis', spec.axis);
  const pitch = length('helix', 'pitch', spec.pitch);
  const turns = finite('helix', 'turns', spec.turns);
  if (!(turns > 0) || turns > 10000) throw invalid('helix', `turns must be above 0 and at most 10000, got ${turns}`);
  const radius = length('helix', 'radius', spec.radius);
  if (spec.hand !== 'right' && spec.hand !== 'left') throw invalid('helix', `hand must be right or left, got ${String(spec.hand)}`);
  const left = spec.hand === 'left';
  const height = turns * pitch;
  const conical = spec.endRadius !== undefined && Math.abs(length('helix', 'endRadius', spec.endRadius) - radius) > 1e-9;
  let wire: Handle;
  let kind: 'helix' | 'spline';
  let curvature: number;
  if (!conical) {
    wire = s.own(occt.helix(origin, axis, pitch, height, radius, left));
    kind = 'helix';
    // Radius of curvature of a cylindrical helix: (r^2 + c^2) / r with c = pitch / (2 pi).
    const c = pitch / (2 * Math.PI);
    curvature = (radius * radius + c * c) / radius;
  } else {
    const endRadius = spec.endRadius!;
    // A frame perpendicular to the axis: e1 is the start direction, e2 = axis x e1 is a quarter turn on.
    const seed: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = unitVec3('helix', 'axis frame', cross(axis, seed));
    const e2 = cross(axis, e1);
    const sign = left ? -1 : 1;
    const n = conicalSamples(turns);
    const pts: Vec3[] = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const theta = sign * 2 * Math.PI * turns * t;
      const r = radius + (endRadius - radius) * t;
      const z = height * t;
      pts.push([
        origin[0] + z * axis[0] + r * (Math.cos(theta) * e1[0] + Math.sin(theta) * e2[0]),
        origin[1] + z * axis[1] + r * (Math.cos(theta) * e1[1] + Math.sin(theta) * e2[1]),
        origin[2] + z * axis[2] + r * (Math.cos(theta) * e1[2] + Math.sin(theta) * e2[2]),
      ]);
    }
    const edge = s.own(occt.splineEdge(pts));
    wire = s.own(occt.wire([edge]));
    kind = 'spline';
    let rMin = Infinity;
    for (let k = 1; k + 1 <= n; k++) {
      const a = pts[k - 1]!;
      const b = pts[k]!;
      const c = pts[k + 1]!;
      const area2 = Math.hypot(...cross(sub(b, a), sub(c, a)));
      if (area2 > 1e-12) rMin = Math.min(rMin, (Math.hypot(...sub(b, a)) * Math.hypot(...sub(c, b)) * Math.hypot(...sub(c, a))) / (2 * area2));
    }
    curvature = rMin;
    if (!(endRadius > 0)) throw new KernelError({ reason: 'INVALID_INPUT', feature: 'helix', message: 'the end radius must be above zero' });
  }
  const edges = occt.subShapes(wire, 'edge').map((e) => s.own(e));
  if (edges.length !== 1) throw new KernelError({ reason: 'CONSTRUCTION_FAILED', feature: 'helix', message: `the helix has ${edges.length} edges, expected 1` });
  const range = occt.curveRange(edges[0]!);
  const start = occt.curvePoint(edges[0]!, range.first);
  const end = occt.curvePoint(edges[0]!, range.last);
  const record = recordOfWire(occt, s, wire, ['helix'], [kind], [curvature], edges, [], start, end);
  return { wire: s.keep(wire), record };
}
