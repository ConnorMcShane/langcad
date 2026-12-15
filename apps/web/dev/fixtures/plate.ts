import type { DisplayFace, DisplayMesh } from '../../src/viewport/display-mesh';
import type { Vec3 } from '../../src/viewport/camera-math';
import { TriangleSink } from './triangle-sink';

/**
 * Hand-built fixture: a 60 x 60 x 5 mm plate standing on the XY plane, centred
 * on the origin. It is thin on purpose. Its bottom edges sit 5 mm behind its
 * top face, so any picking slack that scales with view distance would let them
 * be picked through the top face in an orthographic view.
 */

export const PLATE_HALF = 30;
export const PLATE_THICKNESS = 5;
const CHORD_TOLERANCE = 0.01;

/** Edge indices: 0-3 the top loop, 4-7 the bottom loop, 8-11 the verticals. Edge 6 is the back bottom edge. */
export const PLATE_EDGE = { topFront: 0, backBottom: 6 } as const;

/**
 * The plate, centred on `centre`. The default is the origin. A test that needs
 * the origin reference planes out of the way places it clear of them (they span 50 mm).
 */
export function plate(bodyId = 'plate', centre: Vec3 = [0, 0, 0]): DisplayMesh {
  const a = PLATE_HALF;
  const t = PLATE_THICKNESS;
  const sink = new TriangleSink();
  const faces: DisplayFace[] = [];
  const sh = (p: Vec3): Vec3 => [p[0] + centre[0], p[1] + centre[1], p[2] + centre[2]];

  const quad = (c: [Vec3, Vec3, Vec3, Vec3], n: Vec3, key: string) => {
    const first = sink.indices.length / 3;
    const ids = c.map((p) => sink.vertex(sh(p), n));
    sink.triangle(ids[0]!, ids[1]!, ids[2]!, n);
    sink.triangle(ids[0]!, ids[2]!, ids[3]!, n);
    faces.push({
      firstTriangle: first,
      triangleCount: sink.indices.length / 3 - first,
      descriptor: { surface: 'plane', area: 0, centroid: [0, 0, 0], normal: n },
      key,
    });
  };
  quad([[-a, -a, t], [a, -a, t], [a, a, t], [-a, a, t]], [0, 0, 1], 'top');
  quad([[-a, -a, 0], [-a, a, 0], [a, a, 0], [a, -a, 0]], [0, 0, -1], 'bottom');
  quad([[a, -a, 0], [a, a, 0], [a, a, t], [a, -a, t]], [1, 0, 0], '+x');
  quad([[-a, -a, 0], [-a, -a, t], [-a, a, t], [-a, a, 0]], [-1, 0, 0], '-x');
  quad([[-a, a, 0], [-a, a, t], [a, a, t], [a, a, 0]], [0, 1, 0], '+y');
  quad([[-a, -a, 0], [a, -a, 0], [a, -a, t], [-a, -a, t]], [0, -1, 0], '-y');

  const corner = (x: number, y: number, z: number): Vec3 => [x, y, z];
  const loop = (z: number): Vec3[] => [corner(-a, -a, z), corner(a, -a, z), corner(a, a, z), corner(-a, a, z)];
  const edgePoints: number[] = [];
  const edges: { firstPoint: number; pointCount: number; descriptor: { curve: 'line'; length: number }; key: string }[] = [];
  const addLine = (p: Vec3, q: Vec3) => {
    const first = edgePoints.length / 3;
    edgePoints.push(...sh(p), ...sh(q));
    const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    edges.push({ firstPoint: first, pointCount: 2, descriptor: { curve: 'line', length: len }, key: `e${edges.length}` });
  };
  for (const z of [t, 0]) {
    const c = loop(z);
    addLine(c[0]!, c[1]!);
    addLine(c[1]!, c[2]!);
    addLine(c[2]!, c[3]!);
    addLine(c[3]!, c[0]!);
  }
  for (const c of loop(0)) addLine(c, [c[0], c[1], t]);

  const vertices: number[] = [];
  for (const z of [t, 0]) for (const c of loop(z)) vertices.push(...sh(c));

  return {
    bodyId,
    chordTolerance: CHORD_TOLERANCE,
    positions: new Float32Array(sink.positions),
    normals: new Float32Array(sink.normals),
    indices: new Uint32Array(sink.indices),
    faces,
    edgePoints: new Float32Array(edgePoints),
    edges,
    vertices: new Float32Array(vertices),
    vertexKeys: ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'],
  };
}
