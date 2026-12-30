// The assembly guide: one page that says which parts there are, and then, step by step, which part goes where. The order and the ways
// come from the shapes (exploded.ts), the pictures from the renderer, the words from fixed sentences. No model writes any of it, so
// it cannot say something that the design does not do. The page holds its own pictures: it can be saved, sent and printed as it is.

import type { TessellatedBody } from '@cad/document';
import { arranged, clearBy, dirOf, spread, takeApart, type Box, type FitStep, type PartHint, type Way } from './exploded';
import { movedMeshes, type Drive, type Pose } from './moving';
import type { PartLine } from './parts';
import { encodePng } from './png';
import { AA, cross, dot, paint, PART_COLOURS, smaller } from './render';
import { Solid, type V3 } from './solid';

export interface GuideInput {
  readonly title: string;
  readonly bodies: ReadonlyMap<string, TessellatedBody>;
  readonly names: ReadonlyMap<string, string>;
  readonly hints: ReadonlyMap<string, PartHint>;
  readonly parts: readonly PartLine[];
  readonly drives: readonly Drive[];
  /** Where the first picture draws a part, from its own place (mm), when that was given by hand. */
  readonly byHand?: ReadonlyMap<string, V3>;
  /** Which colour each body has in the 3D view, by its place in the list of colours. Without it: in the order of the bodies. */
  readonly colours?: ReadonlyMap<string, number>;
  /** The colours the program gives to parts. */
  readonly painted?: ReadonlyMap<string, V3>;
}

type P2 = readonly [number, number];

interface Scene {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** A number beside its part: where the part is seen, and where the number stands. */
  readonly labels: readonly { readonly number: number; readonly at: P2; readonly stands: P2 }[];
  /** The way a new part goes in. */
  readonly paths: readonly (readonly [P2, P2])[];
}

/** Steps for one picture: screws, washers and nuts that share a line go together. */
export interface GuideStep {
  readonly fits: readonly FitStep[];
}

const SIZE = [1100, 760] as const;
/** The least height of a large picture: the numbers need room. */
const LOW = 480;
/** The small picture of a part in the lists. */
const SMALL = [300, 200] as const;
const PALE: V3 = [226, 229, 233];
const T = 1 / Math.sqrt(3);
/** Looked at from above first: that is how things lie on a table. */
const EYES: readonly V3[] = [[T, -T, T], [-T, -T, T], [T, T, T], [-T, T, T], [T, -T, -T], [-T, -T, -T], [T, T, -T], [-T, T, -T]];
const FROM: Readonly<Record<Way, string>> = { Z: 'from above', '-Z': 'from below', X: 'from the right', '-X': 'from the left', Y: 'from the back', '-Y': 'from the front' };

const basisOf = (eye: V3): { readonly right: V3; readonly up: V3 } => {
  const flat = Math.hypot(eye[0], eye[1]);
  const right: V3 = [-eye[1] / flat, eye[0] / flat, 0];
  return { right, up: cross(eye, right) };
};

function boxOf(meshes: readonly TessellatedBody[]): Box {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (const f of m.faces) for (let i = 0; i < f.positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, f.positions[i]!);
    max[i % 3] = Math.max(max[i % 3]!, f.positions[i]!);
  }
  return { min, max };
}

/** Where the model lands on a picture of this size, seen from `eye`. */
function camera(box: Box, eye: V3, w: number, h: number): Parameters<typeof paint>[1] & { readonly at: (p: V3) => P2 } {
  const { right, up } = basisOf(eye);
  const corners = Array.from({ length: 8 }, (_, i): V3 => [i & 1 ? box.max[0]! : box.min[0]!, i & 2 ? box.max[1]! : box.min[1]!, i & 4 ? box.max[2]! : box.min[2]!]);
  const span = (d: V3): P2 => [Math.min(...corners.map((c) => dot(c, d))), Math.max(...corners.map((c) => dot(c, d)))];
  const [[r0, r1], [u0, u1], [e0, e1]] = [span(right), span(up), span(eye)];
  const [W, H] = [w * AA, h * AA];
  const scale = Math.min((W * 0.84) / Math.max(r1 - r0, 1e-6), (H * 0.84) / Math.max(u1 - u0, 1e-6));
  const [cx, cy] = [W / 2 - ((r0 + r1) / 2) * scale, H / 2 + ((u0 + u1) / 2) * scale];
  return { W, H, right, up, eye, scale, cx, cy, reach: e1 - e0, at: (p) => [(cx + dot(p, right) * scale) / AA, (cy - dot(p, up) * scale) / AA] };
}

/** How high a box is for its width, seen from here. */
function shapeOf(box: Box, eye: V3): number {
  const { right, up } = basisOf(eye);
  const long = (d: V3): number => d.reduce((sum, x, k) => sum + Math.abs(x) * (box.max[k]! - box.min[k]!), 0);
  return long(up) / Math.max(long(right), 1e-6);
}

/** Of a body that is several screws, the first one: what lies nearest to its place. */
function firstOf(mesh: TessellatedBody, places: readonly V3[]): TessellatedBody {
  if (places.length < 2) return mesh;
  const far = (p: ArrayLike<number>, i: number, q: V3): number => q.reduce((sum, x, k) => sum + (p[i + k]! - x) ** 2, 0);
  const own = (p: ArrayLike<number>, i: number): boolean => places.every((q) => far(p, i, places[0]!) <= far(p, i, q) + 1e-6);
  return {
    ...mesh,
    faces: mesh.faces.flatMap((f) => {
      const indices = Uint32Array.from(Array.from({ length: f.indices.length / 3 }, (_, t) => [...f.indices.subarray(3 * t, 3 * t + 3)]).filter((t) => t.every((i) => own(f.positions, 3 * i))).flat());
      if (indices.length === 0) return [];
      // Only its own corners stay, as the size of the picture follows from them.
      const place = new Map([...new Set(indices)].map((i, k) => [i, k]));
      const pick = (from: Float32Array): Float32Array => Float32Array.from([...place.keys()].flatMap((i) => [from[3 * i]!, from[3 * i + 1]!, from[3 * i + 2]!]));
      return [{ ...f, positions: pick(f.positions), normals: pick(f.normals), indices: indices.map((i) => place.get(i)!) }];
    }),
    edges: mesh.edges.filter((e) => own(e.points, 0)),
  };
}

/** Only these bodies, each at its own place in the list. */
const only = (meshes: readonly TessellatedBody[], keep: ReadonlySet<number>): TessellatedBody[] => meshes.map((m, i) => (keep.has(i) ? m : { ...m, faces: [], edges: [] }));

function pixels(owner: Int16Array, bodies: Iterable<number>): Map<number, number> {
  const count = new Map([...bodies].map((i) => [i, 0]));
  for (const o of owner) if (count.has(o)) count.set(o, count.get(o)! + 1);
  return count;
}

/**
 * From where the new parts are seen best: where the least seen one has the most pixels, on a small picture. What lies behind others
 * counts a little, so that a part that is hidden from all sides is drawn from where it is largest. A view from below, or another view
 * than the last step, must be clearly better.
 */
function bestEye(meshes: readonly TessellatedBody[], fresh: ReadonlySet<number>, last: V3): { readonly eye: V3; readonly hidden: boolean } {
  const box = boxOf(meshes);
  const bare = meshes.map((m) => ({ ...m, edges: [] }));
  const alone = only(bare, fresh);
  const count = (from: readonly TessellatedBody[], eye: V3): number[] => [...pixels(paint(from, camera(box, eye, 110, 76), () => PALE).owner, fresh).values()];
  // Drawn without the others a part is never smaller than among them. So most views need not be drawn with all the others.
  const views = EYES.map((eye) => ({ eye, whole: count(alone, eye), weight: (eye[2] < 0 ? 0.5 : 1) * (eye === last ? 1.6 : 1) })).map((v) => ({ ...v, most: Math.min(...v.whole) })).sort((a, b) => b.most * b.weight - a.most * a.weight);
  let best = { eye: views[0]!.eye, good: -1, hidden: false };
  for (const { eye, whole, most, weight } of views) {
    if (1.02 * most * weight <= best.good) break;
    const open = count(bare, eye);
    const good = (Math.min(...open) + 0.02 * most) * weight;
    // With some to spare, as this picture is small: the large one decides for each part.
    if (good > best.good) best = { eye, good, hidden: open.some((n, i) => n < 2 * HIDDEN * whole[i]! + 2) };
  }
  return best;
}

/**
 * Where a number points at a body: the largest patch that is seen of it (two screws are one body with two patches), and in that patch
 * the pixel nearest to its middle, as a hole may be in the middle itself.
 */
function spotOf(owner: Int16Array, W: number, body: number): P2 | null {
  const done = new Uint8Array(owner.length);
  let patch: number[] = [];
  owner.forEach((o, start) => {
    if (o !== body || done[start]) return;
    const found = [start];
    done[start] = 1;
    for (let n = 0; n < found.length; n++) {
      const i = found[n]!;
      for (const k of [i % W > 0 ? i - 1 : -1, i % W < W - 1 ? i + 1 : -1, i - W, i + W]) {
        if (k < 0 || k >= owner.length || done[k] || owner[k] !== body) continue;
        done[k] = 1;
        found.push(k);
      }
    }
    if (found.length > patch.length) patch = found;
  });
  if (patch.length === 0) return null;
  const mx = patch.reduce((a, i) => a + (i % W), 0) / patch.length;
  const my = patch.reduce((a, i) => a + Math.floor(i / W), 0) / patch.length;
  const far = (i: number): number => ((i % W) - mx) ** 2 + (Math.floor(i / W) - my) ** 2;
  const at = patch.reduce((a, b) => (far(b) < far(a) ? b : a));
  return [(at % W) / AA, Math.floor(at / W) / AA];
}

const RADIUS = 19;
/** A new part of which less than this share is seen, is drawn through what is in front of it. */
const HIDDEN = 0.25;

/** Puts each number outside its part, away from the middle of the picture and from the other numbers. */
function standing(spots: readonly { readonly number: number; readonly at: P2 }[], [w, h]: P2): Scene['labels'] {
  const taken: P2[] = [];
  return spots.map(({ number, at }) => {
    const away = Math.atan2(at[1] - h / 2, at[0] - w / 2);
    let stands: P2 = at;
    search: for (let far = 75; far < 400; far += 25) {
      for (const turn of [0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3, 2, -2, 3]) {
        const p: P2 = [at[0] + far * Math.cos(away + turn), at[1] + far * Math.sin(away + turn)];
        const inside = p[0] > RADIUS + 4 && p[1] > RADIUS + 4 && p[0] < w - RADIUS - 4 && p[1] < h - RADIUS - 4;
        if (!inside || taken.some((t) => Math.hypot(t[0] - p[0], t[1] - p[1]) < RADIUS * 2.6) || spots.some((s) => Math.hypot(s.at[0] - p[0], s.at[1] - p[1]) < RADIUS * 1.8)) continue;
        stands = p;
        break search;
      }
    }
    taken.push(stands);
    return { number, at, stands };
  });
}

async function draw(meshes: readonly TessellatedBody[], eye: V3, colourOf: (i: number) => V3, numbers: ReadonlyMap<number, number>, paths: readonly (readonly [V3, V3])[], through: boolean, size: readonly [number, number] = SIZE): Promise<Scene> {
  const w = size[0];
  const box = boxOf(meshes);
  // A flat thing gets a flat picture, not a tall empty one.
  const h = size === SIZE ? Math.round(Math.min(size[1], Math.max(LOW, w * shapeOf(box, eye)))) : size[1];
  const v = camera(box, eye, w, h);
  const { colour, owner } = paint(meshes, v, colourOf);
  // A new part that is mostly behind others is seen through them.
  const alone = through ? paint(only(meshes, new Set(numbers.keys())), v, colourOf) : undefined;
  const [open, whole] = [pixels(owner, numbers.keys()), pixels(alone?.owner ?? owner, numbers.keys())];
  alone?.owner.forEach((o, i) => {
    if (o < 0 || owner[i] === o || numbers.has(owner[i]!) || open.get(o)! >= HIDDEN * whole.get(o)!) return;
    owner[i] = o;
    for (let k = 3 * i; k < 3 * i + 3; k++) colour[k] = Math.round(0.3 * colour[k]! + 0.7 * alone.colour[k]!);
  });
  const rgb = new Uint8Array(w * h * 3);
  smaller(colour, v.W, w, h, (x, y, c) => rgb.set(c, (y * w + x) * 3));
  const spots = [...numbers].flatMap(([body, number]) => {
    const at = spotOf(owner, v.W, body);
    return at ? [{ number, at }] : [];
  });
  return { png: await encodePng(w, h, rgb), width: w, height: h, labels: standing(spots, [w, h]), paths: paths.map(([a, b]) => [v.at(a), v.at(b)]) };
}

const moveBy = (offset: V3): Pose => [1, 0, 0, offset[0], 0, 1, 0, offset[1], 0, 0, 1, offset[2]];

/** Whether two bought parts sit on one line, as a screw and its nut do. */
function inLine(a: PartHint | undefined, b: PartHint | undefined): boolean {
  if (!a?.facing || !b?.facing || !a.places || !b.places) return false;
  const [d, e] = [a.dir ?? dirOf(a.facing), b.dir ?? dirOf(b.facing)];
  if (Math.abs(dot(d, e)) < 1 - 1e-6) return false;
  return a.places.some((p) => b.places!.some((q) => Math.hypot(...cross(p.map((x, i) => x - q[i]!) as unknown as V3, d)) < 0.02));
}

/** The order of assembly in steps of one picture each. The first step is the part that all the others go on. */
export function guideSteps(fits: readonly FitStep[], hints: ReadonlyMap<string, PartHint>): GuideStep[] {
  const out: { fits: FitStep[] }[] = [];
  for (const f of fits.slice(1)) {
    const last = out.at(-1)?.fits[0]?.group === f.group ? out.at(-1) : undefined;
    // Cables that are joined to a part just before it goes in, and that part, are one step.
    if (last?.fits.every((x) => x.before) && (f.before ?? f.body) === last.fits[0]!.before) last.fits.push(f);
    // Cables that go in after each other are one step.
    else if (last && f.bends && !f.before && last.fits.every((x) => x.bends && !x.before)) last.fits.push(f);
    // An insert goes in hot, so it is a step of its own.
    else if (last && !f.carries && !hints.get(f.body)?.melts && last.fits.every((x) => hints.get(x.body)?.facing && !hints.get(x.body)?.melts) && last.fits.some((x) => inLine(hints.get(x.body), hints.get(f.body)))) last.fits.push(f);
    else out.push({ fits: [f] });
  }
  return out;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const spokenDrive = (d: Drive): string => {
  const say = (v: number): string => (d.unit === 'angle' ? `${Math.round((v * 180) / Math.PI) + 0}°` : `${Number(v.toFixed(1)) + 0} mm`);
  const round = d.unit === 'angle' && d.to - d.from > 2 * Math.PI - 1e-6;
  const name = d.id.replaceAll('_', ' ');
  return `${name[0]!.toUpperCase()}${name.slice(1)} ${round ? 'turns all the way round' : `${d.unit === 'angle' ? 'turns' : 'slides'} from ${say(d.from)} to ${say(d.to)}`}`;
};

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function figure(s: Scene, alt: string): string {
  const n = (x: number): string => x.toFixed(1);
  const lines = s.paths.map(([a, b]) => `<line class="way" x1="${n(a[0])}" y1="${n(a[1])}" x2="${n(b[0])}" y2="${n(b[1])}"/>`).join('');
  const numbers = s.labels.map((l) => {
    const d = Math.hypot(l.stands[0] - l.at[0], l.stands[1] - l.at[1]) || 1;
    const edge = [l.stands[0] + ((l.at[0] - l.stands[0]) / d) * RADIUS, l.stands[1] + ((l.at[1] - l.stands[1]) / d) * RADIUS] as const;
    return `<line class="lead" x1="${n(edge[0])}" y1="${n(edge[1])}" x2="${n(l.at[0])}" y2="${n(l.at[1])}"/><circle class="dot" cx="${n(l.at[0])}" cy="${n(l.at[1])}" r="3.5"/><circle class="ring" cx="${n(l.stands[0])}" cy="${n(l.stands[1])}" r="${RADIUS}"/><text x="${n(l.stands[0])}" y="${n(l.stands[1])}">${l.number}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${s.width} ${s.height}" role="img" aria-label="${esc(alt)}"><image href="data:image/png;base64,${base64(s.png)}" width="${s.width}" height="${s.height}"/>${lines}${numbers}</svg>`;
}

const STYLE = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 900px; padding: 32px 28px; background: #fff; color: #1c2028; font: 15px/1.5 system-ui, sans-serif; }
h1 { margin: 0 0 4px; font-size: 28px; line-height: 1.2; }
h2 { margin: 0 0 6px; font-size: 19px; }
p { margin: 0 0 8px; }
.sub { color: #5a6270; }
svg { display: block; width: 100%; height: auto; border: 1px solid #d9dce1; border-radius: 6px; }
.parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.parts li { position: relative; padding: 8px 10px 10px; border: 1px solid #d9dce1; border-radius: 6px; break-inside: avoid; }
.parts svg { border: 0; }
.parts b { position: absolute; top: 8px; left: 8px; min-width: 24px; height: 24px; border: 1.5px solid #1c2028; border-radius: 12px; background: #fff; text-align: center; font-size: 13px; line-height: 21px; }
section { margin-top: 36px; }
.needs { margin: 0 0 10px; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 20px; }
.needs b { display: inline-block; min-width: 22px; height: 22px; margin-right: 6px; border: 1.5px solid #1c2028; border-radius: 11px; text-align: center; font-size: 12px; line-height: 19px; }
.wiring { width: 100%; border-collapse: collapse; }
.wiring th, .wiring td { padding: 6px 10px 6px 0; border-bottom: 1px solid #d9dce1; text-align: left; }
.wiring i { display: inline-block; width: 12px; height: 12px; margin-right: 8px; border-radius: 6px; print-color-adjust: exact; }
.way { stroke: #c2410c; stroke-width: 2.5; stroke-dasharray: 9 7; }
.lead { stroke: #1c2028; stroke-width: 1.5; }
.dot { fill: #1c2028; }
.ring { fill: #fff; stroke: #1c2028; stroke-width: 2; }
svg text { font: 600 18px system-ui, sans-serif; fill: #1c2028; text-anchor: middle; dominant-baseline: central; }
@page { margin: 14mm; }
@media print {
  body { max-width: none; padding: 0; font-size: 11pt; }
  section { break-inside: avoid; margin-top: 8mm; }
  .steps { break-before: page; }
  .steps section:first-child { margin-top: 0; }
  body > svg, section > svg { width: 68%; margin: 0 auto; }
}`;

/** The guide as one page of HTML, with its pictures in it and no script. */
export async function assemblyGuide(input: GuideInput): Promise<string> {
  const { bodies, hints, parts } = input;
  const solids = new Map([...bodies].flatMap(([id, mesh]) => {
    const s = Solid.ofMesh(mesh);
    return s ? [[id, s] as const] : [];
  }));
  const fits = takeApart(solids, hints);
  const ids = fits.map((f) => f.body);
  // The colours of the app: in the order of the model, not of the assembly.
  const order = input.colours ?? new Map([...bodies.keys()].map((id, i) => [id, i]));
  const colour = (id: string): V3 => input.painted?.get(id) ?? PART_COLOURS[(order.get(id) ?? 0) % PART_COLOURS.length]!;
  const lineOf = new Map(parts.flatMap((p, i) => p.bodies.map((b) => [b.id, { number: i + 1, name: p.name, count: b.count }] as const)));
  const mesh = (id: string): TessellatedBody => bodies.get(id)!;
  /** Where a part goes in: the places of a bought part, and for another the middle of where it and the part it goes on lie over each other. */
  const placesOf = ({ body, on }: FitStep): readonly V3[] => {
    const known = hints.get(body)?.places;
    if (known && known.length > 0) return known;
    const [s, h] = [solids.get(body)!, solids.get(on ?? '')];
    return [[0, 1, 2].map((k) => {
      const [lo, hi] = h ? [Math.max(s.min[k]!, h.min[k]!), Math.min(s.max[k]!, h.max[k]!)] : [s.min[k]!, s.max[k]!];
      return hi >= lo ? (lo + hi) / 2 : (s.min[k]! + s.max[k]!) / 2;
    }) as unknown as V3];
  };

  const apart = spread(arranged(fits, input.byHand), 1);
  const all = movedMeshes(new Map(ids.map((id) => [id, mesh(id)])), apart);
  let { eye } = bestEye(all, new Set(ids.keys()), EYES[0]!);
  // One number for each line of the list: two bodies of one kind have the same number, and it is written at both.
  const overview = await draw(all, eye, (i) => colour(ids[i]!), new Map(ids.flatMap((id, i) => (lineOf.has(id) ? [[i, lineOf.get(id)!.number] as const] : []))), [], false);

  const box = boxOf([...bodies.values()]);
  const gap = Math.max(5, 0.12 * Math.hypot(...box.max.map((x, k) => x - box.min[k]!)));
  const name = (id: string): string => {
    const l = lineOf.get(id);
    return l && hints.get(id)?.facing ? `${l.count} × ${l.name.split(',')[0]}` : (input.names.get(id) ?? id);
  };
  /** What is there already: of the whole, and of each part that is put together apart from the rest. */
  const there = new Map<string | undefined, string[]>([[undefined, [ids[0]!]]]);
  const sections: string[] = [];
  const steps = guideSteps(fits, hints);
  for (const [i, step] of steps.entries()) {
    const group = step.fits[0]!.group;
    const starts = group !== undefined && !there.has(group);
    if (starts) there.set(group, [group]);
    const placed = there.get(group)!;
    /** A part and all that is on it already. */
    const whole = (f: FitStep): readonly string[] => (f.carries ? there.get(f.body)! : [f.body]);
    const offsets = new Map(step.fits.map((f): [string, V3] => {
      if (!f.out || f.bends) return [f.body, [0, 0, 0]];
      const dir = f.dir ?? dirOf(f.out);
      // Parts of this step that go the same way stand behind each other.
      const by = Math.max(...whole(f).filter((id) => solids.has(id)).map((id) => clearBy(solids.get(id)!, dir, placed.map((o) => solids.get(o)!), gap)));
      const before = step.fits.slice(0, step.fits.indexOf(f)).filter((x) => x.out === f.out).length;
      return [f.body, dir.map((x, k) => x * (by + before * gap) - (f.last?.[k] ?? 0)) as unknown as V3];
    }));
    const shown = [...placed, ...step.fits.map((f) => f.body), ...step.fits.flatMap((f) => whole(f).filter((id) => id !== f.body))];
    const poses = new Map(step.fits.flatMap((f) => whole(f).map((id) => [id, moveBy(offsets.get(f.body)!)] as const)));
    const meshes = movedMeshes(new Map(shown.map((id) => [id, mesh(id)])), poses);
    const fresh = new Set(step.fits.map((_, k) => placed.length + k));
    const best = bestEye(meshes, fresh, eye);
    eye = best.eye;
    const paths = step.fits.flatMap((f) => {
      if (!f.out || f.bends) return [];
      return placesOf(f).flatMap((p): [V3, V3][] => {
        const far = p.map((x, k) => x + offsets.get(f.body)![k]!) as unknown as V3;
        // First to the free room before its place, and from there into it.
        const turn = f.last ? (p.map((x, k) => x - f.last![k]!) as unknown as V3) : undefined;
        return turn ? [[far, turn], [turn, p]] : [[far, p]];
      });
    });
    const scene = await draw(meshes, eye, (k) => (k >= placed.length ? colour(shown[k]!) : PALE), new Map([...fresh].flatMap((k) => (lineOf.has(shown[k]!) ? [[k, lineOf.get(shown[k]!)!.number] as const] : []))), paths, best.hidden);
    const from = (f: FitStep): string => `${FROM[f.out!]}${f.dir ? ', at a slant, square to the face it goes on' : ''}`;
    const words = step.fits.map((f) => {
      const host = input.names.get(f.on ?? '') ?? '';
      if (f.bends) {
        const pins = parts.find((p) => p.id === f.body)?.wire?.pins;
        return `${f.before ? 'Join' : 'Lay in'} the <strong>${esc(name(f.body))}</strong>${f.before ? '' : ' as the picture shows'}${pins ? `: from ${esc(pins[0])} to ${esc(pins[1])}` : f.before ? ' at both ends' : ', and join both ends'}.`;
      }
      if (!f.out) return `Fit the <strong>${esc(name(f.body))}</strong>. It cannot slide straight into its place.`;
      if (hints.get(f.body)?.melts) return `Press in <strong>${esc(name(f.body))}</strong> with a hot soldering iron, ${from(f)}, until it is flush. Let it cool before a screw goes in.`;
      const then = f.last ? ` Then push it the last ${Math.round(Math.hypot(...f.last))} mm into its place.` : '';
      return `${hints.get(f.body)?.facing ? `Put in <strong>${esc(name(f.body))}</strong> ${from(f)}.` : `${step.fits.some((x) => x.before) ? 'Then put' : 'Put'} the <strong>${esc(name(f.body))}</strong>${f.carries ? ', with all that is on it,' : ''} on the ${esc(host)}, ${from(f)}.`}${then}`;
    });
    if (starts) words.unshift(`Set the rest aside and take the <strong>${esc(name(group))}</strong>.`);
    if (step.fits[0]!.before) words.unshift(`Hold the ${esc(name(step.fits[0]!.before))} beside its place while you join the wires.`);
    const needs = step.fits.flatMap((f) => (lineOf.has(f.body) ? [`<li><b>${lineOf.get(f.body)!.number}</b>${esc(`${lineOf.get(f.body)!.count} × ${lineOf.get(f.body)!.name}`)}</li>`] : []));
    sections.push(`<section><h2>Step ${i + 1} of ${steps.length}</h2><p>${words.join(' ')}</p><ul class="needs">${needs.join('')}</ul>${figure(scene, `Step ${i + 1}`)}</section>`);
    placed.push(...step.fits.map((f) => f.body));
  }
  const finished = await draw([...bodies.values()], EYES[0]!, (i) => colour([...bodies.keys()][i]!), new Map(), [], false);
  const rows = await Promise.all(parts.map(async (p, i) => {
    const id = p.bodies.find((b) => bodies.has(b.id))?.id;
    const one = id === undefined ? undefined : firstOf(mesh(id), hints.get(id)?.places ?? []);
    const small = one && one.faces.length > 0 ? figure(await draw([one], EYES[0]!, () => colour(id!), new Map(), [], false, SMALL), p.name) : '';
    return { get: p.get, row: `<li><b>${i + 1}</b>${small}<span><strong>${p.count} ×</strong> ${esc(p.name)}</span></li>` };
  }));
  const list = (get: PartLine['get'], title: string): string => {
    const own = rows.filter((r) => r.get === get);
    return own.length === 0 ? '' : `<section class="list" data-list="${get}"><h2>${title}</h2><ul class="parts">${own.map((r) => r.row).join('')}</ul></section>`;
  };
  const tools = [...new Set(ids.flatMap((id) => hints.get(id)?.tool ?? []))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const needed = tools.length === 0 ? '' : `<section class="list" data-list="tools"><h2>Tools</h2><ul>${tools.map((t) => `<li>${esc(`${t[0]!.toUpperCase()}${t.slice(1)}`)}</li>`).join('')}</ul></section>`;
  const joined = parts.flatMap((p, i) => (p.wire?.pins ? [{ number: i + 1, id: p.id, wire: p.wire, pins: p.wire.pins }] : []));
  const swatch = (id: string): string => `<i style="background:rgb(${colour(id).map((x) => Math.round(x)).join(',')})"></i>`;
  const wiring = joined.length === 0 ? '' : `<section data-list="wiring"><h2>Wiring</h2><p class="sub">Cut each wire a few centimetres longer than it is here, so that you can open the case again. Check every joint before you switch the power on.</p><table class="wiring"><thead><tr><th>Wire</th><th>From</th><th>To</th><th>Length</th></tr></thead><tbody>${joined.map((w) => `<tr><td>${swatch(w.id)}${w.number}. ${esc(w.wire.name)}</td><td>${esc(w.pins[0])}</td><td>${esc(w.pins[1])}</td><td>${w.wire.long === undefined ? '' : `${w.wire.long} mm`}</td></tr>`).join('')}</tbody></table></section>`;
  const check = input.drives.length > 0 ? `<section><h2>Check that it moves</h2>${input.drives.map((d) => `<p>${esc(spokenDrive(d))}.</p>`).join('')}</section>` : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(input.title)}: assembly guide</title><style>${STYLE}</style></head>
<body><h1>${esc(input.title)}</h1><p class="sub">Assembly guide. Left, right, front and back are as in the front view of the model.</p>
${figure(finished, 'The finished assembly')}
${list('buy', 'To buy')}${list('make', 'To make')}${needed}
<section><h2>All parts</h2>${figure(overview, 'All parts, drawn apart')}</section>
<p class="sub">Start with the ${esc(input.names.get(ids[0]!) ?? ids[0]!)}.</p>
<div class="steps">${sections.join('\n')}</div>${wiring}${check}
</body></html>
`;
}
