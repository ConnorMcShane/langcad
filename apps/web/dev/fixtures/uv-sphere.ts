import type {
  DisplayEdge,
  DisplayFace,
  DisplayMesh,
  EdgeDescriptor,
  FaceDescriptor,
} from '../../src/viewport/display-mesh';
import type { Vec3 } from '../../src/viewport/camera-math';
import { TriangleSink } from './triangle-sink';

/**
 * Large generated fixture: a UV sphere cut into patchesU x patchesV faces. Each
 * patch owns its vertices, as tessellation per face would. The patch
 * boundaries are the edges. The triangle count is about 2 * segU * segV, so
 * 500 x 500 gives roughly half a million triangles and 224 x 224 gives roughly
 * a hundred thousand. Used by the viewport's performance checks and benchmark.
 */
export interface UvSphereOptions {
  bodyId: string;
  radius: number;
  segU: number;
  segV: number;
  patchesU: number;
  patchesV: number;
}

export const LARGE_SPHERE: UvSphereOptions = {
  bodyId: 'uv-sphere-500k',
  radius: 40,
  segU: 500,
  segV: 500,
  patchesU: 10,
  patchesV: 10,
};

export const MEDIUM_SPHERE: UvSphereOptions = {
  bodyId: 'uv-sphere-100k',
  radius: 40,
  segU: 224,
  segV: 224,
  patchesU: 8,
  patchesV: 8,
};

export function uvSphere(options: UvSphereOptions): DisplayMesh {
  const { bodyId, radius: R, segU, segV, patchesU, patchesV } = options;
  if (segU % patchesU !== 0 || segV % patchesV !== 0) {
    throw new Error('uvSphere: segments must divide evenly into patches.');
  }
  const su = segU / patchesU;
  const sv = segV / patchesV;
  const centre: Vec3 = [0, 0, R];
  const point = (u: number, v: number): Vec3 => {
    const theta = (Math.PI * v) / segV;
    const phi = (2 * Math.PI * u) / segU;
    return [
      centre[0] + R * Math.sin(theta) * Math.cos(phi),
      centre[1] + R * Math.sin(theta) * Math.sin(phi),
      centre[2] + R * Math.cos(theta),
    ];
  };
  const normalAt = (p: Vec3): Vec3 => [(p[0] - centre[0]) / R, (p[1] - centre[1]) / R, (p[2] - centre[2]) / R];

  const sink = new TriangleSink();
  const faces: DisplayFace[] = [];
  for (let pv = 0; pv < patchesV; pv++) {
    for (let pu = 0; pu < patchesU; pu++) {
      const first = sink.indices.length / 3;
      const ids: number[][] = [];
      for (let i = 0; i <= su; i++) {
        const row: number[] = [];
        for (let j = 0; j <= sv; j++) {
          const p = point(pu * su + i, pv * sv + j);
          row.push(sink.vertex(p, normalAt(p)));
        }
        ids.push(row);
      }
      let area = 0;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let count = 0;
      for (let i = 0; i < su; i++) {
        for (let j = 0; j < sv; j++) {
          const a = ids[i]![j]!;
          const b = ids[i + 1]![j]!;
          const c = ids[i + 1]![j + 1]!;
          const d = ids[i]![j + 1]!;
          const mid = point(pu * su + i + 0.5, pv * sv + j + 0.5);
          sink.triangle(a, b, c, normalAt(mid));
          sink.triangle(a, c, d, normalAt(mid));
          const p00 = point(pu * su + i, pv * sv + j);
          const p10 = point(pu * su + i + 1, pv * sv + j);
          const p11 = point(pu * su + i + 1, pv * sv + j + 1);
          const p01 = point(pu * su + i, pv * sv + j + 1);
          area += triangleArea(p00, p10, p11) + triangleArea(p00, p11, p01);
          cx += mid[0];
          cy += mid[1];
          cz += mid[2];
          count++;
        }
      }
      const descriptor: FaceDescriptor = {
        surface: 'sphere',
        area,
        centroid: [cx / count, cy / count, cz / count],
        radius: R,
      };
      faces.push({ firstTriangle: first, triangleCount: sink.indices.length / 3 - first, descriptor });
    }
  }

  // Edges: one meridian per patch column boundary, one latitude circle per patch row boundary.
  const edgePoints: number[] = [];
  const edges: DisplayEdge[] = [];
  for (let pu = 0; pu < patchesU; pu++) {
    const first = edgePoints.length / 3;
    for (let j = 0; j <= segV; j++) edgePoints.push(...point(pu * su, j));
    edges.push({
      firstPoint: first,
      pointCount: segV + 1,
      descriptor: { curve: 'circle', length: Math.PI * R, radius: R, center: centre } as EdgeDescriptor,
    });
  }
  for (let pv = 1; pv < patchesV; pv++) {
    const first = edgePoints.length / 3;
    for (let i = 0; i <= segU; i++) edgePoints.push(...point(i, pv * sv));
    const ring = R * Math.sin((Math.PI * pv * sv) / segV);
    edges.push({
      firstPoint: first,
      pointCount: segU + 1,
      descriptor: {
        curve: 'circle',
        length: 2 * Math.PI * ring,
        radius: ring,
        center: [centre[0], centre[1], centre[2] + R * Math.cos((Math.PI * pv * sv) / segV)],
      },
    });
  }

  // Vertices: the two poles and the grid crossings of the patch boundaries.
  const vertices: number[] = [...point(0, 0), ...point(0, segV)];
  for (let pu = 0; pu < patchesU; pu++) {
    for (let pv = 1; pv < patchesV; pv++) vertices.push(...point(pu * su, pv * sv));
  }

  return {
    bodyId,
    chordTolerance: R * (1 - Math.cos(Math.PI / Math.max(segU, segV))),
    positions: new Float32Array(sink.positions),
    normals: new Float32Array(sink.normals),
    indices: new Uint32Array(sink.indices),
    faces,
    edgePoints: new Float32Array(edgePoints),
    edges,
    vertices: new Float32Array(vertices),
  };
}

/** Area of the triangle (a, b, c). */
function triangleArea(a: Vec3, b: Vec3, c: Vec3): number {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}
