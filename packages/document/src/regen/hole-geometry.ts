// Geometry of one hole cutter, as plain numbers. The cutter is a closed half-section in (u, r): u runs along the hole
// axis, starting at the sketch plane and going into the material, and r is the radial distance from the axis. The
// kernel turns the section into a solid by revolving it a full turn about the axis, so a through hole, a blind hole
// with a drill point, a counterbore and a countersink are all one revolve each (no new kernel operation).
//
// Everything here is in mm and radians. Nothing here touches the kernel or the document.

export type HoleHeadSpec =
  | { readonly kind: 'counterbore'; readonly radius: number; readonly depth: number }
  /** `halfAngle` is half the included angle, in radians: the cone's surface makes this angle with the axis. */
  | { readonly kind: 'countersink'; readonly radius: number; readonly halfAngle: number };

export interface HoleCutSpec {
  /** Hole radius (mm). */
  readonly radius: number;
  /** Where the cutter starts along the axis. 0 when the sketch plane is inside the material, else a little outside. */
  readonly start: number;
  /** Depth of the hole's end, measured from the sketch plane into the material (mm). */
  readonly end: number;
  /** Length of a drill point beyond `end`. 0 for a flat bottom. */
  readonly tip: number;
  readonly head?: HoleHeadSpec;
}

export interface CutSegment {
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  /** What the segment makes, for example 'wall'. Used to name the face the kernel makes from it. */
  readonly role: string;
}

/** A plain-words problem with a hole's numbers. `code` is the feature failure code. */
export interface HoleProblem {
  readonly code: 'HOLE_HEAD_SIZE' | 'HOLE_DEPTH' | 'HOLE_ANGLE';
  readonly message: string;
}

/** Length of a drill point of the given included angle (radians) for a hole of this radius. */
export function drillPointLength(radius: number, includedAngle: number): number {
  return radius / Math.tan(includedAngle / 2);
}

/**
 * The first problem with the cutter's numbers, in words, or undefined. Checked before any kernel call, so a bad
 * combination is reported as the user's input and not as a kernel failure.
 */
export function holeCutProblem(spec: HoleCutSpec): HoleProblem | undefined {
  const head = spec.head;
  if (head === undefined) return undefined;
  if (head.kind === 'counterbore') {
    if (!(head.radius > spec.radius)) {
      return { code: 'HOLE_HEAD_SIZE', message: 'the counterbore must be wider than the hole it sits on' };
    }
    if (!(head.depth > 0 && head.depth < spec.end)) {
      return { code: 'HOLE_DEPTH', message: 'the counterbore must be shallower than the hole it sits on' };
    }
    return undefined;
  }
  if (!(head.radius > spec.radius)) {
    return { code: 'HOLE_HEAD_SIZE', message: 'the countersink must be wider than the hole it sits on' };
  }
  if (!(head.halfAngle > 0 && head.halfAngle < Math.PI / 2)) {
    return { code: 'HOLE_ANGLE', message: 'the countersink angle must be between 0 and 180 degrees' };
  }
  const depth = (head.radius - spec.radius) * Math.tan(head.halfAngle);
  if (!(depth < spec.end)) {
    return { code: 'HOLE_DEPTH', message: 'the countersink reaches deeper than the hole' };
  }
  return undefined;
}

/**
 * The closed loop of the cutter's half-section, starting at (start, 0). The last segment returns to the start along the
 * axis, so the kernel makes no face from it (a revolved segment on the axis collapses).
 */
export function holeCutSegments(spec: HoleCutSpec): CutSegment[] {
  const R = spec.radius;
  const s = spec.start;
  const e = spec.end;
  const segs: CutSegment[] = [];
  const add = (from: readonly [number, number], to: readonly [number, number], role: string): void => {
    segs.push({ from, to, role });
  };

  const head = spec.head;
  if (head === undefined) {
    add([s, 0], [s, R], 'entry');
    add([s, R], [e, R], 'wall');
  } else if (head.kind === 'counterbore') {
    add([s, 0], [s, head.radius], 'entry');
    add([s, head.radius], [head.depth, head.radius], 'counterbore-wall');
    add([head.depth, head.radius], [head.depth, R], 'counterbore-floor');
    add([head.depth, R], [e, R], 'wall');
  } else {
    // The cone runs from the sketch plane (radius head.radius) to the hole radius at depth hc.
    const tan = Math.tan(head.halfAngle);
    const r0 = head.radius - s / tan;
    const hc = (head.radius - R) * tan;
    add([s, 0], [s, r0], 'entry');
    add([s, r0], [hc, R], 'countersink');
    add([hc, R], [e, R], 'wall');
  }

  if (spec.tip > 0) {
    add([e, R], [e + spec.tip, 0], 'drill-point');
    add([e + spec.tip, 0], [s, 0], 'axis');
  } else {
    add([e, R], [e, 0], 'bottom');
    add([e, 0], [s, 0], 'axis');
  }
  return segs;
}
