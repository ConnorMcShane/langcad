/** Shared test helpers. Every test runs the real kernel (occt-wasm 5.27.0) in Node. */
import { KernelSession } from '../src/session.js';
import type { Vec3, PlanarProfile } from '../src/types.js';
import { expect } from 'vitest';

export async function session(): Promise<KernelSession> {
  return KernelSession.create();
}

/** A closed rectangle in the XY plane, with its corner at (x0, y0). */
export function rectProfile(x0: number, y0: number, w: number, h: number): PlanarProfile {
  return {
    frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
    outer: {
      kind: 'path',
      start: [x0, y0],
      segments: [
        { kind: 'line', to: [x0 + w, y0] },
        { kind: 'line', to: [x0 + w, y0 + h] },
        { kind: 'line', to: [x0, y0 + h] },
        { kind: 'line', to: [x0, y0] },
      ],
    },
  };
}

export function close(actual: number, expected: number, relTol = 1e-6, absTol = 1e-6): void {
  const tol = Math.max(absTol, Math.abs(expected) * relTol);
  expect(Math.abs(actual - expected), `expected ${expected}, got ${actual}`).toBeLessThanOrEqual(tol);
}

export function sameVec(a: Vec3, b: Vec3, tol = 1e-6): void {
  for (let i = 0; i < 3; i++) close(a[i]!, b[i]!, 0, tol);
}
