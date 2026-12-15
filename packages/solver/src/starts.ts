// Starting positions for the solver's restarts: a seeded generator, and a model scattered from its drawn geometry.

import type { Model } from './model';

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same model with new starting values: points scattered over the drawing's extent, arc radii rescaled. */
export function perturbedModel(model: Model, rnd: () => number): Model {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of model.points) {
    minX = Math.min(minX, model.x0[p.xi]!);
    maxX = Math.max(maxX, model.x0[p.xi]!);
    minY = Math.min(minY, model.x0[p.xi + 1]!);
    maxY = Math.max(maxY, model.x0[p.xi + 1]!);
  }
  const scale = Math.max(10, Math.hypot(maxX - minX, maxY - minY));
  const x0 = Float64Array.from(model.x0);
  for (const p of model.points) {
    x0[p.xi] = x0[p.xi]! + (rnd() * 2 - 1) * scale;
    x0[p.xi + 1] = x0[p.xi + 1]! + (rnd() * 2 - 1) * scale;
  }
  for (const c of model.curves) {
    if (c.kind === 'arc') {
      x0[c.r] = x0[c.r]! * (0.5 + rnd());
      x0[c.asi] = rnd() * 2 * Math.PI;
      x0[c.aei] = x0[c.asi]! + rnd() * 2 * Math.PI;
    } else {
      x0[c.r] = x0[c.r]! * (0.5 + rnd());
    }
  }
  return {
    ...model,
    x0,
    points: model.points.map((p) => ({ ...p, x0: x0[p.xi]!, y0: x0[p.xi + 1]! })),
  };
}
