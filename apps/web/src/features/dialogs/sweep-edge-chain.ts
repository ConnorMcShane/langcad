// The edges a click takes for a sweep path (P7-06): the clicked edge and its tangent chain, the edges that run on from it
// smoothly at each end. A chain stops where a third edge meets its end, where the next edge turns (more than the angle
// tolerance), and where it closes on itself. Works on the displayed edge polylines, whose array position is the edge's index in
// the body (display-mesh.ts), so the picks it returns are the body's edge indices. Pure, so the viewport and the tests share it.

/** The part of a display mesh the chain needs: each edge's points (a range of the edge points array). */
export interface ChainMesh {
  readonly edges: readonly { readonly firstPoint: number; readonly pointCount: number }[];
  /** 3 floats per point, body space. */
  readonly edgePoints: Float32Array;
}

type V3 = readonly [number, number, number];

/** Two end points meet when they are this close (body units, mm). */
const MEET_TOL = 1e-3;
/**
 * The default turn that still counts as smooth: 0.2 rad (about 11 degrees). The end direction of a displayed polyline is its first
 * or last segment, which is off the true tangent by about half a segment's angle at each of the two edges meeting, so a tighter
 * bound would split smooth edges (a quarter arc of 12 segments is off by 0.13 rad in total). A kink of 11 degrees or less is
 * taken as smooth; a corner of 90 degrees never is.
 */
export const SMOOTH_TURN = 0.2;

function pointOf(mesh: ChainMesh, p: number): V3 {
  return [mesh.edgePoints[3 * p]!, mesh.edgePoints[3 * p + 1]!, mesh.edgePoints[3 * p + 2]!];
}

function unit(a: V3): V3 | undefined {
  const n = Math.hypot(a[0], a[1], a[2]);
  return n < 1e-12 ? undefined : [a[0] / n, a[1] / n, a[2] / n];
}

function dist(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** One end of an edge: its end point, and the unit direction that leaves the edge at that end (into the edge's interior). */
interface End {
  readonly edge: number;
  readonly at: 'start' | 'end';
  readonly point: V3;
  readonly inward: V3;
}

/** The two ends of an edge, or undefined when the edge has too few points to have a direction. */
function endsOf(mesh: ChainMesh, edge: number): [End, End] | undefined {
  const e = mesh.edges[edge];
  if (!e || e.pointCount < 2) return undefined;
  const first = e.firstPoint;
  const last = e.firstPoint + e.pointCount - 1;
  const startDir = unit([pointOf(mesh, first + 1)[0] - pointOf(mesh, first)[0], pointOf(mesh, first + 1)[1] - pointOf(mesh, first)[1], pointOf(mesh, first + 1)[2] - pointOf(mesh, first)[2]]);
  const endDir = unit([pointOf(mesh, last)[0] - pointOf(mesh, last - 1)[0], pointOf(mesh, last)[1] - pointOf(mesh, last - 1)[1], pointOf(mesh, last)[2] - pointOf(mesh, last - 1)[2]]);
  if (!startDir || !endDir) return undefined;
  return [
    { edge, at: 'start', point: pointOf(mesh, first), inward: startDir },
    { edge, at: 'end', point: pointOf(mesh, last), inward: [-endDir[0], -endDir[1], -endDir[2]] as const },
  ];
}

/** The ends of every edge of the mesh, with the edges that have a usable direction. */
function allEnds(mesh: ChainMesh): End[] {
  const out: End[] = [];
  mesh.edges.forEach((_e, i) => {
    const ends = endsOf(mesh, i);
    if (ends) out.push(...ends);
  });
  return out;
}

/**
 * The edge indices of the tangent chain that holds `seed`, the seed included, in ascending order. The chain grows from each end
 * of the seed: across a point where exactly one other edge meets, while that edge runs on smoothly (its direction is opposite
 * the current edge's, within `smooth`). A seed with no usable direction is its own chain.
 */
export function tangentChainOf(mesh: ChainMesh, seed: number, smooth = SMOOTH_TURN): number[] {
  const seedEnds = endsOf(mesh, seed);
  if (!seedEnds) return [seed];
  const ends = allEnds(mesh);
  const cosTol = Math.cos(smooth);
  const chain = new Set<number>([seed]);
  // The ends that meet `point`, other than the edge `except`.
  const meeting = (point: V3, except: number): End[] => ends.filter((x) => x.edge !== except && dist(x.point, point) <= MEET_TOL);
  for (const start of seedEnds) {
    // `ext` is the chain's open end: its point is where the chain would continue, and its inward direction points back along
    // the edge the chain already has.
    let ext: End = start;
    for (;;) {
      const others = meeting(ext.point, ext.edge);
      // A junction (three or more edges meet) or a free end stops the walk.
      if (others.length !== 1) break;
      const next = others[0]!;
      // Running on smoothly means the next edge leaves the point against the chain's own inward direction.
      const dot = ext.inward[0] * next.inward[0] + ext.inward[1] * next.inward[1] + ext.inward[2] * next.inward[2];
      if (dot > -cosTol) break;
      // Back on an edge of the chain: the chain closes on itself.
      if (chain.has(next.edge)) break;
      chain.add(next.edge);
      ext = endsOf(mesh, next.edge)!.find((x) => x.at !== next.at)!;
    }
  }
  return [...chain].sort((a, b) => a - b);
}
