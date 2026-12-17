// Shared helpers for the R6-00 experiments. Node only, pinned occt-wasm 5.27.0.
import { OcctKernel } from 'occt-wasm';

export async function initKernel() {
  const t0 = performance.now();
  const kernel = await OcctKernel.init();
  return { kernel, initMs: performance.now() - t0 };
}

export function now() {
  return performance.now();
}

export function mem() {
  const m = process.memoryUsage();
  return { rssMB: +(m.rss / 1048576).toFixed(1), heapMB: +(m.heapUsed / 1048576).toFixed(1) };
}

/** Run fn, return { value, ms }. */
export function timed(fn) {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: +(performance.now() - t0).toFixed(2) };
}

export function round(x, d = 4) {
  return typeof x === 'number' ? +x.toFixed(d) : x;
}

/** A result row printed as JSON lines, prefixed so runs can be grepped. */
export function row(obj) {
  console.log('RESULT ' + JSON.stringify(obj));
}

/** Closed polyline wire from points (array of [x,y,z]); closed=true adds the closing edge. */
/** Vec3 in occt-wasm is {x,y,z}. Plain arrays are accepted silently and give NaN lengths, so convert here. */
export const V = (a) => ({ x: a[0], y: a[1], z: a[2] });

export function polyWire(k, pts, closed = false) {
  const edges = [];
  for (let i = 0; i < pts.length - 1; i++) edges.push(k.makeLineEdge(V(pts[i]), V(pts[i + 1])));
  if (closed) edges.push(k.makeLineEdge(V(pts[pts.length - 1]), V(pts[0])));
  return k.makeWire(edges);
}

/** Rectangle wire centred at c, spanned by unit vectors u (width w) and v (height h). */
export function rectWire(k, c, u, v, w, h) {
  const p = (a, b) => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b];
  return polyWire(k, [p(-w / 2, -h / 2), p(w / 2, -h / 2), p(w / 2, h / 2), p(-w / 2, h / 2)], true);
}

/** Independent volume from a triangle mesh (divergence theorem), so OCCT's getVolume is cross-checked. */
export function meshVolume(mesh) {
  const P = mesh.positions, I = mesh.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ax = P[a], ay = P[a + 1], az = P[a + 2];
    const bx = P[b], by = P[b + 1], bz = P[b + 2];
    const cx = P[c], cy = P[c + 1], cz = P[c + 2];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

/** Fingerprint-free summary of a shape: faces, edges, validity, volume (OCCT). */
export function summary(k, shape) {
  return {
    faces: k.getSubShapes(shape, 'face').length,
    edges: k.getSubShapes(shape, 'edge').length,
    solids: k.getSubShapes(shape, 'solid').length,
    valid: k.isValid(shape),
    volume: +k.getVolume(shape).toFixed(3),
  };
}
