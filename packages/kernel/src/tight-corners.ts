/**
 * The shell of a body with round corners no larger than its walls are thick. The inside of such a corner is sharp, and OCCT cannot
 * offset a round face to nothing: it fails. So the round corners are taken away first, the sharp body is hollowed, and that hollow
 * is cut out of the body as it was. The walls are the same as an exact offset gives.
 */
import type { BodyResult, Kernel, Scope } from './kernel.js';
import type { Handle } from './occt/adapter.js';
import type { HistoryMapping } from './contract.js';
import type { Vec3 } from './types.js';

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const less = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const TOLERANCE = 1e-6;
/** An inside radius below this is as good as sharp, and OCCT cannot make it (mm). */
const SHARP = 1e-3;

/** Positions of the faces that round an outside corner or edge with a radius no larger than `t`. */
function tightRounds(kernel: Kernel, faces: readonly Handle[], t: number): number[] {
  const { occt } = kernel;
  return faces.flatMap((f, i) => {
    const s = occt.surface(f);
    if (!['cylinder', 'sphere', 'torus'].includes(s.kind) || s.radius === undefined || s.location === undefined || s.radius > t + SHARP) return [];
    const c = occt.surfaceCenter(f);
    let from = less(c, s.location);
    if (s.axis) {
      const along = dot(from, s.axis);
      from = less(from, [s.axis[0] * along, s.axis[1] * along, s.axis[2] * along]);
    }
    if (s.kind === 'torus' && s.axis) {
      // Seen from the nearest point of the circle in the middle of its tube. A ring that goes all the way round has its centroid on
      // the axis, so a point on the face is taken instead.
      const p = less(occt.surfacePointAtCentre(f), s.location);
      const up = dot(p, s.axis);
      const flat = less(p, [s.axis[0] * up, s.axis[1] * up, s.axis[2] * up]);
      const k = (s.majorRadius ?? 0) / (Math.hypot(...flat) || 1);
      from = less(p, [flat[0] * k, flat[1] * k, flat[2] * k]);
    }
    // A whole pin has its middle on its axis: that is no corner. A hollow one looks towards its axis.
    return Math.hypot(...from) > s.radius * 0.1 && dot(from, occt.surfaceNormalAtCentre(f)) > 0 ? i : [];
  });
}

/** Null when no corner is that tight, or when the corners cannot be taken away. `open` are positions of the faces to open. */
export function hollowTight(kernel: Kernel, body: Handle, open: readonly number[], t: number, s: Scope): BodyResult | null {
  const { occt } = kernel;
  const faces = occt.subShapes(body, 'face').map((f) => s.own(f));
  const tight = tightRounds(kernel, faces, t).filter((i) => !open.includes(i));
  if (tight.length === 0) return null;
  try {
    const sharp = s.own(occt.defeature(body, tight.map((i) => faces[i]!)));
    const sides = occt.subShapes(sharp, 'face').map((f) => s.own(f));
    // The open faces again: of the same plane, and the nearest of those.
    const picks = open.map((i) => {
      const [n, c] = [occt.surfaceNormalAtCentre(faces[i]!), occt.surfaceCenter(faces[i]!)];
      const same = sides.filter((f) => occt.surface(f).kind === occt.surface(faces[i]!).kind && dot(occt.surfaceNormalAtCentre(f), n) > 1 - 1e-6 && Math.abs(dot(less(occt.surfaceCenter(f), c), n)) < 1e-4);
      const away = (f: Handle): number => Math.hypot(...less(occt.surfaceCenter(f), c));
      return same.reduce<Handle | undefined>((a, b) => (a === undefined || away(b) < away(a) ? b : a), undefined);
    });
    if (picks.some((p) => p === undefined) || occt.subShapeCount(sharp, 'solid') !== 1) return null;
    const walls = s.own(occt.shell(sharp, picks as Handle[], t, TOLERANCE).result);
    const core = s.own(occt.boolean('cut', sharp, walls).result);
    if (occt.subShapeCount(core, 'solid') !== 1) return null;
    const cut = kernel.boolean('cut', body, core, s);
    if (occt.subShapeCount(cut.body, 'solid') !== 1 || !(occt.volume(cut.body) < occt.volume(body))) return null;
    const made = occt.subShapes(cut.body, 'face').map((f) => s.own(f));
    const fromBody = cut.history.filter((m) => m.from.input === 0);
    const known = new Set(fromBody.flatMap((m) => m.to.flatMap((x) => (x.kind === 'face' ? [x.index] : []))));
    // Every new wall belongs to the outer face that it runs along, as for any other shell: the one it looks away from, t behind it.
    const outer = faces.flatMap((_, i) => (tight.includes(i) || open.includes(i) ? [] : [i]));
    const inner: HistoryMapping[] = made.flatMap((f, index) => {
      if (known.has(index)) return [];
      const [n, c] = [occt.surfaceNormalAtCentre(f), occt.surfaceCenter(f)];
      const off = (i: number): number => {
        const [m, d] = [occt.surfaceNormalAtCentre(faces[i]!), less(occt.surfaceCenter(faces[i]!), c)];
        return (1 + dot(n, m)) * 1e3 + Math.abs(dot(d, m) - t) * 10 + Math.hypot(...d) * 1e-3;
      };
      const from = outer.reduce((a, b) => (off(b) < off(a) ? b : a));
      return [{ relation: 'generated' as const, from: { input: 0, kind: 'face' as const, index: from }, to: [{ kind: 'face' as const, index }] }];
    });
    return { body: cut.body, history: [...fromBody, ...inner] };
  } catch {
    // The person hears why the shell itself failed.
    return null;
  }
}
