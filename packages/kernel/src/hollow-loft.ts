/**
 * The shell of a loft between two flat ends. OCCT cannot offset the ruled sides of such a body: it fails with one open end, and
 * with both ends open it can run for ever. So the hollow is made as a person would draw it: both end outlines are set inwards, a
 * second loft joins them, and that is cut out.
 */
import type { BodyResult, Kernel, Scope } from './kernel.js';
import type { Handle } from './occt/adapter.js';
import type { HistoryMapping } from './contract.js';
import { KernelError } from './errors.js';
import type { Vec3 } from './types.js';

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const TOLERANCE = 1e-3;

export interface LoftBody {
  /** Positions of the two flat ends, and of the sides between them. */
  readonly ends: readonly [number, number];
  readonly sides: readonly number[];
  readonly faces: readonly Handle[];
  /** Out of the body, at each end. */
  readonly out: readonly [Vec3, Vec3];
}

/** The body as two parallel flat ends with sides from the one to the other, at least one of them not flat. Null for any other body. */
export function asLoft(kernel: Kernel, body: Handle, s: Scope): LoftBody | null {
  const { occt } = kernel;
  const faces = occt.subShapes(body, 'face').map((f) => s.own(f));
  const freeform = faces.flatMap((f, i) => (occt.surface(f).kind === 'bspline' || occt.surface(f).kind === 'bezier' ? [i] : []));
  if (freeform.length === 0) return null;
  const beside = faces.map(() => new Set<number>());
  for (const pair of occt.edgeFaces(body)) for (const a of pair) for (const b of pair) if (a !== b) beside[a]!.add(b);
  const ends = faces.flatMap((f, i) => (occt.surface(f).kind === 'plane' && freeform.every((k) => beside[k]!.has(i)) ? [i] : []));
  if (ends.length !== 2) return null;
  const [a, b] = ends as [number, number];
  const sides = faces.flatMap((_, i) => (i === a || i === b ? [] : [i]));
  if (beside[a]!.has(b) || !sides.every((i) => beside[i]!.has(a) && beside[i]!.has(b))) return null;
  if (ends.some((i) => occt.subShapeCount(faces[i]!, 'wire') !== 1)) return null;
  const out = [occt.surfaceNormalAtCentre(faces[a]!), occt.surfaceNormalAtCentre(faces[b]!)] as const;
  if (dot(out[0], out[1]) > -1 + 1e-9) return null;
  // With a section in between, the sides are not straight. Then a loft of the two ends alone is another body.
  const again = s.own(occt.loftWithHistory(ends.map((i) => s.own(occt.subShapes(faces[i]!, 'wire')[0]!)), true, {}).result);
  const volume = occt.volume(body);
  return Math.abs(occt.volume(again) - volume) < volume * 1e-3 ? { ends: [a, b], sides, faces, out } : null;
}

/** The outline of a flat end, set inwards by `by`. A straight bar on that end is shelled, which OCCT does well, and its core has it. */
function inset(kernel: Kernel, end: Handle, inwards: Vec3, by: number, s: Scope): Handle {
  const { occt } = kernel;
  const bar = s.own(occt.extrude(end, times(inwards, 4 * by)));
  const flat = occt.subShapes(bar, 'face').map((f) => s.own(f)).filter((f) => occt.surface(f).kind === 'plane' && Math.abs(dot(occt.surfaceNormalAtCentre(f), inwards)) > 1 - 1e-9);
  const pipe = s.own(occt.shell(bar, flat, by, TOLERANCE).result);
  const core = s.own(occt.boolean('cut', bar, pipe).result);
  const at = dot(occt.surfaceCenter(end), inwards);
  const face = occt.subShapes(core, 'face').map((f) => s.own(f)).filter((f) => occt.surface(f).kind === 'plane' && dot(occt.surfaceNormalAtCentre(f), inwards) < -1 + 1e-9 && Math.abs(dot(occt.surfaceCenter(f), inwards) - at) < 1e-6);
  if (occt.subShapeCount(core, 'solid') !== 1 || face.length !== 1 || occt.subShapeCount(face[0]!, 'wire') !== 1) throw new Error('the outline cannot be set inwards that far');
  const [wire, outer] = [s.own(occt.subShapes(face[0]!, 'wire')[0]!), s.own(occt.subShapes(end, 'wire')[0]!)];
  // Past the middle of a circle the outline would turn inside out.
  if (!(occt.area(face[0]!) < occt.area(end)) || occt.distance(wire, outer) < by * 0.99) throw new Error('the outline cannot be set inwards that far');
  return wire;
}

/** `open` are positions of the ends to take away: one or both. The walls are at least `thickness` at the middle of every side. */
export function hollowLoft(kernel: Kernel, body: Handle, loft: LoftBody, open: readonly number[], thickness: number, s: Scope): BodyResult {
  const { occt } = kernel;
  try {
    // The ends are set inwards along their plane, so a leaning side needs more to have the full thickness across it.
    const upright = Math.min(...loft.sides.map((i) => Math.sqrt(Math.max(0, 1 - dot(occt.surfaceNormalAtCentre(loft.faces[i]!), loft.out[0]) ** 2))));
    const by = thickness / Math.max(upright, 0.1);
    const wires = loft.ends.map((i, k) => inset(kernel, loft.faces[i]!, times(loft.out[k]!, -1), by, s));
    let core = s.own(occt.loftWithHistory(wires, true, {}).result);
    loft.ends.forEach((i, k) => {
      if (open.includes(i)) return;
      // A closed end keeps a floor of the full thickness.
      const box = occt.bbox(body);
      const wide = Math.hypot(...([0, 1, 2] as const).map((x) => box.max[x] - box.min[x]));
      const disc = s.own(occt.face(s.own(occt.wire([s.own(occt.circleEdge(occt.surfaceCenter(loft.faces[i]!), loft.out[k]!, 2 * wide))]))));
      core = s.own(occt.boolean('cut', core, s.own(occt.extrude(disc, times(loft.out[k]!, -thickness)))).result);
    });
    const cut = kernel.boolean('cut', body, core, s);
    const made = occt.subShapes(cut.body, 'face').map((f) => s.own(f));
    const fromBody = cut.history.filter((m) => m.from.input === 0);
    const known = new Set(fromBody.flatMap((m) => m.to.flatMap((t) => (t.kind === 'face' ? [t.index] : []))));
    // Every new wall belongs to the outer face it runs along, as for any other shell.
    const walls: HistoryMapping[] = made.flatMap((f, index) => {
      if (known.has(index)) return [];
      const c = occt.surfaceCenter(f);
      const away = (i: number): number => Math.hypot(...([0, 1, 2] as const).map((x) => occt.surfaceCenter(loft.faces[i]!)[x] - c[x]));
      const from = [...loft.sides, ...loft.ends.filter((i) => !open.includes(i))].reduce((a, b) => (away(b) < away(a) ? b : a));
      return [{ relation: 'generated' as const, from: { input: 0, kind: 'face' as const, index: from }, to: [{ kind: 'face' as const, index }] }];
    });
    return { body: cut.body, history: [...fromBody, ...walls] };
  } catch (e) {
    throw new KernelError({ reason: 'SHELL_FAILED', feature: 'shell', message: e instanceof Error ? e.message : String(e), likelyCause: 'the wall is too thick for the smaller end of the loft. Try a smaller thickness' });
  }
}
