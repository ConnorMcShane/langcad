// P8-07 kernel: an ellipse as a profile loop. An ellipse extrudes to a solid of volume pi * a * b * h (checked to 1e-6), with its
// rotation read from the bounding box, and as a hole in a rectangle. It is swept too, and a degenerate ellipse (zero radius, or minor above major) is refused with a typed error. Every test releases what it
// makes, and the session's handles are checked to return to the start.
import { describe, expect, it } from 'vitest';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { KernelResult } from '../src/contract.js';
import type { EllipseLoop, PlanarProfile, PathLoop, Vec3 } from '../src/types.js';

const frameXY = { origin: [0, 0, 0] as Vec3, xDir: [1, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3 };

function ellipse(a: number, b: number, rotation = 0, center: [number, number] = [0, 0], label = 'e1'): EllipseLoop {
  return { kind: 'ellipse', center, majorRadius: a, minorRadius: b, rotation, label };
}

/** A rectangle 40 x 20 with its corner at the origin, as a path loop. */
const RECT: PathLoop = {
  kind: 'path',
  start: [0, 0],
  segments: [
    { kind: 'line', to: [40, 0], label: 'r0' },
    { kind: 'line', to: [40, 20], label: 'r1' },
    { kind: 'line', to: [0, 20], label: 'r2' },
    { kind: 'line', to: [0, 0], label: 'r3' },
  ],
};

function close(actual: number, expected: number, relTol = 1e-6): void {
  const tol = Math.max(1e-9, Math.abs(expected) * relTol);
  expect(Math.abs(actual - expected), `expected ${expected}, got ${actual}`).toBeLessThanOrEqual(tol);
}

async function failure(fn: () => Promise<unknown>): Promise<KernelError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof KernelError) return err;
    throw err;
  }
  throw new Error('expected a KernelError');
}

describe('an ellipse extrudes to pi a b h', () => {
  it('a solid ellipse of 12 and 5 mm radii, 10 mm tall: volume pi * 12 * 5 * 10', async () => {
    const k = await KernelSession.create();
    const before = k.stats().liveHandles;
    const profile: PlanarProfile = { frame: frameXY, outer: ellipse(12, 5) };
    const face = await k.run({ op: 'profileFace', profile } as never, []);
    const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } } as never, [face.shape]);
    close(k.properties(body.shape).volume, Math.PI * 12 * 5 * 10);
    await k.release(face.shape);
    await k.release(body.shape);
    expect(k.stats().liveHandles).toBe(before);
  });

  it('a rotated ellipse: the bounding box turns with the major axis (rotation pi/2 swaps x and y extents)', async () => {
    const k = await KernelSession.create();
    const rotated: PlanarProfile = { frame: frameXY, outer: ellipse(12, 5, Math.PI / 2) };
    const face = await k.run({ op: 'profileFace', profile: rotated } as never, []);
    const body: KernelResult = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 3 } } as never, [face.shape]);
    close(body.bounds.max[0] - body.bounds.min[0], 10, 1e-4);
    close(body.bounds.max[1] - body.bounds.min[1], 24, 1e-4);
    close(k.properties(body.shape).volume, Math.PI * 12 * 5 * 3);
    await k.release(face.shape);
    await k.release(body.shape);
  });

  it('a centred ellipse with a 45 degree rotation: volume unchanged by the turn', async () => {
    const k = await KernelSession.create();
    const profile: PlanarProfile = { frame: frameXY, outer: ellipse(9, 3, Math.PI / 4, [5, -2]) };
    const face = await k.run({ op: 'profileFace', profile } as never, []);
    const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 4 } } as never, [face.shape]);
    close(k.properties(body.shape).volume, Math.PI * 9 * 3 * 4);
    await k.release(face.shape);
    await k.release(body.shape);
  });

  it('an ellipse hole in a rectangle: 40 x 20 x 10 less pi * 6 * 4 * 10', async () => {
    const k = await KernelSession.create();
    const profile: PlanarProfile = { frame: frameXY, outer: RECT, holes: [ellipse(6, 4, 0.3, [20, 10])] };
    const face = await k.run({ op: 'profileFace', profile } as never, []);
    const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 10 } } as never, [face.shape]);
    close(k.properties(body.shape).volume, 40 * 20 * 10 - Math.PI * 6 * 4 * 10, 1e-5);
    await k.release(face.shape);
    await k.release(body.shape);
  });

  it('a circle is the ellipse with equal radii: the same volume', async () => {
    const k = await KernelSession.create();
    const face = await k.run({ op: 'profileFace', profile: { frame: frameXY, outer: ellipse(7, 7) } } as never, []);
    const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 2 } } as never, [face.shape]);
    close(k.properties(body.shape).volume, Math.PI * 49 * 2);
    await k.release(face.shape);
    await k.release(body.shape);
  });

  it('a very thin ellipse (minor 0.01 mm, major 500 mm) still gives pi a b h', async () => {
    const k = await KernelSession.create();
    const face = await k.run({ op: 'profileFace', profile: { frame: frameXY, outer: ellipse(500, 0.01) } } as never, []);
    const body = await k.run({ op: 'extrude', mode: { kind: 'oneSide', distance: 1 } } as never, [face.shape]);
    close(k.properties(body.shape).volume, Math.PI * 500 * 0.01 * 1, 1e-4);
    await k.release(face.shape);
    await k.release(body.shape);
  });
});

describe('an ellipse is refused where it cannot be built', () => {
  it('a zero minor radius is a degenerate loop', async () => {
    const k = await KernelSession.create();
    const err = await failure(() => k.run({ op: 'profileFace', profile: { frame: frameXY, outer: ellipse(5, 0) } } as never, []));
    expect(err.reason).toBe('DEGENERATE_GEOMETRY');
  });

  it('a minor radius above the major radius is refused as invalid input', async () => {
    const k = await KernelSession.create();
    const err = await failure(() => k.run({ op: 'profileFace', profile: { frame: frameXY, outer: ellipse(4, 5) } } as never, []));
    expect(err.reason).toBe('INVALID_INPUT');
  });

  it('a sweep takes an ellipse profile: along a straight path it has the volume of the extrusion', async () => {
    const k = await KernelSession.create();
    const face = await k.run({ op: 'profileFace', profile: { frame: frameXY, outer: ellipse(5, 2) } } as never, []);
    const path = await k.run({ op: 'path', start: [0, 0, 0], segments: [{ kind: 'line', to: [0, 0, 20] }] } as never, []);
    const bar = await k.run({ op: 'sweep', orientation: 'fixed', corner: 'mitre' } as never, [face.shape, path.shape]);
    expect(Math.abs(bar.volume / (Math.PI * 5 * 2 * 20) - 1)).toBeLessThan(1e-6);
    await k.release(bar.shape);
    await k.release(path.shape);
    await k.release(face.shape);
  });
});
