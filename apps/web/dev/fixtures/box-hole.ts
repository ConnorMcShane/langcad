import type { DisplayEdge, DisplayFace, DisplayMesh, EdgeDescriptor, FaceDescriptor } from '../../src/viewport/display-mesh';
import type { Vec3 } from '../../src/viewport/camera-math';
import { TriangleSink } from './triangle-sink';

/**
 * Hand-built fixture: a 40 x 40 x 20 mm box with a 16 mm through hole, centred
 * on the origin and standing on the XY plane. It is built the way the kernel's
 * tessellation will present a body: every face owns its vertices, edges are
 * polylines, and vertices are the corners plus the rim seams.
 */

export const BOX_HALF = 20;
export const BOX_HEIGHT = 20;
export const HOLE_RADIUS = 8;
const HOLE_SEGMENTS = 48;
const ANNULUS_RINGS = 4;
const CHORD_TOLERANCE = 0.05;

/** Face indices, which are topology identities in the fixture. */
export const BOX_FACE = {
  top: 0,
  bottom: 1,
  plusX: 2,
  minusX: 3,
  plusY: 4,
  minusY: 5,
  hole: 6,
} as const;

/** Edge indices. Edge 0 is the front top edge, edge 6 the back bottom edge, 12 and 13 the hole rims. */
export const BOX_EDGE = {
  topFront: 0,
  bottomFront: 4,
  backBottom: 6,
  holeTop: 12,
  holeBottom: 13,
} as const;

/** Vertex indices. Vertices 0-3 are the top corners, 4-7 the bottom corners, 8 and 9 the rim seams. */
export const BOX_VERTEX = {
  topFrontRight: 1,
  seamTop: 8,
} as const;

/** Stable keys, in the same order as the face and vertex arrays. They survive a replace of the body. */
export const BOX_FACE_KEYS = ['top', 'bottom', '+x', '-x', '+y', '-y', 'hole'] as const;
export const BOX_VERTEX_KEYS = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'seam-top', 'seam-bottom'] as const;

export function boxWithHole(bodyId = 'box-hole'): DisplayMesh {
  const a = BOX_HALF;
  const H = BOX_HEIGHT;
  const r = HOLE_RADIUS;
  const sink = new TriangleSink();
  const faces: DisplayFace[] = [];

  const beginFace = () => sink.indices.length / 3;
  const endFace = (first: number, descriptor: FaceDescriptor) => {
    faces.push({ firstTriangle: first, triangleCount: sink.indices.length / 3 - first, descriptor });
  };

  // Top and bottom: annulus between the hole and the square, built by radial mapping from the centre.
  const annulus = (z: number, normal: Vec3) => {
    const first = beginFace();
    const ring: number[][] = [];
    for (let k = 0; k < HOLE_SEGMENTS; k++) {
      const t = (2 * Math.PI * k) / HOLE_SEGMENTS;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const boundary = a / Math.max(Math.abs(c), Math.abs(s));
      const row: number[] = [];
      for (let m = 0; m <= ANNULUS_RINGS; m++) {
        const f = m / ANNULUS_RINGS;
        const rad = r + (boundary - r) * f;
        row.push(sink.vertex([rad * c, rad * s, z], normal));
      }
      ring.push(row);
    }
    for (let k = 0; k < HOLE_SEGMENTS; k++) {
      const k2 = (k + 1) % HOLE_SEGMENTS;
      for (let m = 0; m < ANNULUS_RINGS; m++) {
        const a0 = ring[k]![m]!;
        const a1 = ring[k2]![m]!;
        const b0 = ring[k2]![m + 1]!;
        const b1 = ring[k]![m + 1]!;
        sink.triangle(a0, a1, b0, normal);
        sink.triangle(a0, b0, b1, normal);
      }
    }
    const area = 4 * a * a - Math.PI * r * r;
    endFace(first, { surface: 'plane', area, centroid: [0, 0, z], normal });
  };
  // Faces are added in BOX_FACE order, so the array index is the topology index.
  annulus(H, [0, 0, 1]);
  annulus(0, [0, 0, -1]);

  // The four outer sides: a 2 x 2 grid per side, so each face has several triangles.
  const side = (normal: Vec3, t1: Vec3) => {
    const first = beginFace();
    const grid = 2;
    const pts: number[][] = [];
    for (let i = 0; i <= grid; i++) {
      const row: number[] = [];
      for (let j = 0; j <= grid; j++) {
        const s = -a + (2 * a * i) / grid;
        const z = (H * j) / grid;
        row.push(sink.vertex([normal[0] * a + t1[0] * s, normal[1] * a + t1[1] * s, z], normal));
      }
      pts.push(row);
    }
    for (let i = 0; i < grid; i++) {
      for (let j = 0; j < grid; j++) {
        const p00 = pts[i]![j]!;
        const p10 = pts[i + 1]![j]!;
        const p11 = pts[i + 1]![j + 1]!;
        const p01 = pts[i]![j + 1]!;
        sink.triangle(p00, p10, p11, normal);
        sink.triangle(p00, p11, p01, normal);
      }
    }
    endFace(first, {
      surface: 'plane',
      area: 2 * a * H,
      centroid: [normal[0] * a, normal[1] * a, H / 2],
      normal,
    });
  };
  side([1, 0, 0], [0, 1, 0]);
  side([-1, 0, 0], [0, -1, 0]);
  side([0, 1, 0], [-1, 0, 0]);
  side([0, -1, 0], [1, 0, 0]);

  // The hole wall, a cylinder whose normals point into the hole.
  {
    const first = beginFace();
    const top: number[] = [];
    const bottom: number[] = [];
    for (let k = 0; k <= HOLE_SEGMENTS; k++) {
      const t = (2 * Math.PI * k) / HOLE_SEGMENTS;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const inward: Vec3 = [-c, -s, 0];
      top.push(sink.vertex([r * c, r * s, H], inward));
      bottom.push(sink.vertex([r * c, r * s, 0], inward));
    }
    for (let k = 0; k < HOLE_SEGMENTS; k++) {
      const t = (2 * Math.PI * (k + 0.5)) / HOLE_SEGMENTS;
      const desired: Vec3 = [-Math.cos(t), -Math.sin(t), 0];
      sink.triangle(top[k]!, bottom[k]!, bottom[k + 1]!, desired);
      sink.triangle(top[k]!, bottom[k + 1]!, top[k + 1]!, desired);
    }
    endFace(first, {
      surface: 'cylinder',
      area: 2 * Math.PI * r * H,
      centroid: [0, 0, H / 2],
      radius: r,
      axis: [0, 0, 1],
    });
  }

  // Edges: the 12 box edges, then the two hole rims as closed polylines.
  const edgePoints: number[] = [];
  const edges: DisplayEdge[] = [];
  const addLine = (p: Vec3, q: Vec3) => {
    const first = edgePoints.length / 3;
    edgePoints.push(...p, ...q);
    const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const dir: Vec3 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len, (q[2] - p[2]) / len];
    edges.push({ firstPoint: first, pointCount: 2, descriptor: { curve: 'line', length: len, direction: dir } });
  };
  const corners = (z: number): Vec3[] => [
    [-a, -a, z],
    [a, -a, z],
    [a, a, z],
    [-a, a, z],
  ];
  for (const z of [H, 0]) {
    const c = corners(z);
    addLine(c[0]!, c[1]!);
    addLine(c[1]!, c[2]!);
    addLine(c[2]!, c[3]!);
    addLine(c[3]!, c[0]!);
  }
  for (const c of corners(0)) addLine(c, [c[0], c[1], H]);

  for (const z of [H, 0]) {
    const first = edgePoints.length / 3;
    for (let k = 0; k <= HOLE_SEGMENTS; k++) {
      const t = (2 * Math.PI * k) / HOLE_SEGMENTS;
      edgePoints.push(r * Math.cos(t), r * Math.sin(t), z);
    }
    const descriptor: EdgeDescriptor = {
      curve: 'circle',
      length: 2 * Math.PI * r,
      radius: r,
      center: [0, 0, z],
    };
    edges.push({ firstPoint: first, pointCount: HOLE_SEGMENTS + 1, descriptor });
  }

  // Vertices: the eight corners, then the seam point on each hole rim.
  const vertices: number[] = [];
  for (const z of [H, 0]) for (const c of corners(z)) vertices.push(...c);
  vertices.push(r, 0, H, r, 0, 0);

  return {
    bodyId,
    chordTolerance: CHORD_TOLERANCE,
    positions: new Float32Array(sink.positions),
    normals: new Float32Array(sink.normals),
    indices: new Uint32Array(sink.indices),
    faces: faces.map((f, i) => ({ ...f, key: BOX_FACE_KEYS[i] })),
    edgePoints: new Float32Array(edgePoints),
    edges: edges.map((e, i) => ({ ...e, key: `e${i}` })),
    vertices: new Float32Array(vertices),
    vertexKeys: BOX_VERTEX_KEYS,
  };
}
