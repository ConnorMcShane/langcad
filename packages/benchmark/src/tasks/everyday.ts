// Requests in the words of a person who wants a thing, with few sizes. Many designs are right, so the checks ask only what must hold
// for the thing to work: that it moves as asked, that nothing collides, that it goes together, and that what it is for fits. On trial
// first (ADR-026).

import { checkMotion, movedMeshes, NOTHING_MOVES, posesOf, put, type Drive, type Pose } from '@cad/engine/moving';
import { about, clear, drivesOf, goesTogether, stirred } from '../assembly';
import type { Check, Part } from '../checks';
import { range, reach } from '../fit';
import type { Piece } from '../motion';
import type { Solid, V3 } from '../solid';
import type { Task } from '../task';

const DEG = Math.PI / 180;
const sizeOf = (s: Solid): V3 => [0, 1, 2].map((k) => s.max[k]! - s.min[k]!) as unknown as V3;
const room = (s: Solid): number => sizeOf(s).reduce((a, b) => a * b, 1);
const largestFirst = (made: readonly Piece[]): Piece[] => [...made].sort((a, b) => room(b.solid) - room(a.solid));
const middleOf = (s: Solid): V3 => [0, 1, 2].map((k) => (s.min[k]! + s.max[k]!) / 2) as unknown as V3;
const n = (x: number): string => String(Number(x.toFixed(1)) + 0);
const cornersOf = (p: Part, id: string): V3[] => (p.built.meshes.get(id)?.faces ?? []).flatMap((f) => Array.from({ length: f.positions.length / 3 }, (_, i): V3 => [f.positions[i * 3]!, f.positions[i * 3 + 1]!, f.positions[i * 3 + 2]!]));
const turnOf = (m: Pose | undefined): number => (m ? Math.acos(Math.max(-1, Math.min(1, (m[0]! + m[5]! + m[10]! - 1) / 2))) : 0);
const at = (p: Part, d: Drive, value: number): Map<string, Pose> => posesOf(p.built.mechanism, new Map([[d.id, value]]));

/** At least so many parts, none of them in pieces. */
const sound = (least: number): Check =>
  about('parts', `At least ${least} parts to make, each one closed solid`, `${least} or more, 1 solid each`, (made, p) => {
    const broken = p.bodies.filter((b) => made.some((q) => q.id === b.id) && (b.solids ?? 1) !== 1).map((b) => b.id);
    return { pass: made.length >= least && broken.length === 0, actual: `${made.length} parts${broken.length > 0 ? `, in pieces: ${broken.join(', ')}` : ''}` };
  }, { group: 'valid' });

/** The outside of the thing, largest side first, whichever way it lies. */
const about3 = (want: readonly (readonly [number, number])[], expected: string, count = Infinity): Check =>
  about('size', 'About as large as asked', expected, (made) => {
    const all = largestFirst(made).slice(0, count).map((q) => q.solid);
    const size = [0, 1, 2].map((k) => Math.max(...all.map((s) => s.max[k]!)) - Math.min(...all.map((s) => s.min[k]!))).sort((a, b) => b - a);
    return { pass: want.every(([low, high], k) => size[k]! >= low && size[k]! <= high), actual: `${size.map(n).join(' x ')} mm` };
  }, { group: 'size' });

// ---- Boxes that open ----

/** The box is the part with the most room in it, and the lid is what a joint takes away from over it. */
const hollow = about('hollow', 'There is room inside', 'half of the box or more is free', (made, p) => {
  const box = largestFirst(made)[0];
  const volume = p.bodies.find((b) => b.id === box?.id)?.volume;
  const full = box && volume !== undefined ? volume / room(box.solid) : 1;
  return { pass: full <= 0.5, actual: `${n(100 * (1 - full))}% of its space is free` };
});

const opens = (travel: string): Check =>
  about('opens', 'Closed it covers the box, and open one can reach in', travel, (made, p) => {
    const box = largestFirst(made)[0];
    if (!box) return { pass: false, actual: 'there is no box' };
    const [x, y, z] = middleOf(box.solid);
    const over = (id: string, pose: Pose | undefined): boolean => {
      const s = made.find((q) => q.id === id)!.solid;
      return reach(pose ? s.moved((v) => put(pose, v)) : s, [x, y, z], [0, 0, 1], 150, 0.5) !== null;
    };
    const lids = made.filter((q) => q !== box && over(q.id, undefined)).map((q) => q.id);
    const free = p.built.mechanism.drives.some((d) => [d.from, d.to].some((v) => {
      const poses = at(p, d, v);
      const holder = poses.get(box.id);
      return !holder?.some((c, i) => Math.abs(c - (i % 5 === 0 ? 1 : 0)) > 1e-6) && lids.every((id) => !over(id, poses.get(id)));
    }));
    return { pass: lids.length > 0 && free, actual: lids.length === 0 ? 'nothing covers it' : free ? `${lids.join(', ')} moves away` : `${lids.join(', ')} stays over it` };
  }, { weight: 4, group: 'structure' });

/** Along the axis of the lid there is a bore for the pin, in the lid and in the box. */
const pinBore = about('pin', 'A 3 mm pin fits through the hinge', 'bores of 3 to 4 mm on the axis, in the box and in the lid', (made, p) => {
  const found = p.built.mechanism.drives.flatMap((d) => {
    const j = p.built.mechanism.joints.find((x) => x.id === d.id);
    if (!j || j.kind !== 'hinge') return [];
    const { point, dir } = j.line;
    const side: V3 = Math.abs(dir[2]) < 0.9 ? [dir[1], -dir[0], 0] : [1, 0, 0];
    const long = Math.hypot(...side);
    const u = side.map((c) => c / long) as unknown as V3;
    const w: V3 = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
    const box = largestFirst(made)[0]!;
    const middle = middleOf(box.solid);
    const off = middle.reduce((s, c, k) => s + (c - point[k]!) * dir[k]!, 0);
    const bored = (q: Piece | undefined): boolean => q !== undefined && range(off - 60, off + 60, 121).filter((t) => {
      const c = point.map((x, k) => x + t * dir[k]!) as unknown as V3;
      const out = range(0, 315, 8).map((a) => reach(q.solid, c, [0, 1, 2].map((k) => Math.cos(a * DEG) * u[k]! + Math.sin(a * DEG) * w[k]!) as unknown as V3, 3, 0.1));
      return out.filter((r) => r !== null && r >= 1.45 && r <= 2.05).length >= 7;
    }).length >= 3;
    return bored(box) && bored(made.find((q) => q.id === d.body)) ? [d.id] : [];
  });
  return { pass: found.length > 0, actual: found.length > 0 ? `yes, at ${found[0]}` : 'not in both' };
}, { weight: 3 });

const hingedBox: Task = {
  id: 'everyday-1-screw-box',
  category: 'everyday',
  level: 2,
  title: 'A box for screws with a lid on a hinge',
  prompt: 'make me a small box for screws, about 80 by 50 by 30 mm, with a lid on a hinge that opens. I want to 3D print it and use a 3 mm pin for the hinge',
  reference: `model("Hinged box")
param width = 80 mm
param depth = 50 mm
param height = 30 mm
param wall = 2.5 mm
param pin = 3 mm
param barrel = 8 mm
param axis_y = depth / 2 + barrel / 2 + 1 mm
param axis_z = height - barrel / 2
param knuckle = 20 mm
param play = 0.4 mm
base_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (width, depth)) }
base = extrude(base_sketch, distance: height)
hollow = shell(base, open: base.top, thickness: wall)
middle_plane = plane(YZ, offset: -knuckle / 2)
middle_sketch = sketch(on: middle_plane) {
  outline = path((depth / 2 - 1 mm, height - barrel), (axis_y, height - barrel), arc(to: (axis_y, height), center: (axis_y, axis_z)), (depth / 2 - 1 mm, height))
}
middle_knuckle = extrude(middle_sketch, distance: knuckle, join: base)
base_bore_sketch = sketch(on: middle_plane) { bore = circle(center: (axis_y, axis_z), diameter: pin + play) }
base_bore = extrude(base_bore_sketch, distance: knuckle, cut: base)
lid_plane = plane(XY, offset: height + play)
lid_sketch = sketch(on: lid_plane) { outline = rect(center: (0, 0), size: (width, depth)) }
lid = extrude(lid_sketch, distance: wall)
left_plane = plane(YZ, offset: -1.5 * knuckle - play)
left_sketch = sketch(on: left_plane) {
  outline = path((axis_y - barrel / 2, axis_z), arc(to: (axis_y + barrel / 2, axis_z), center: (axis_y, axis_z)), (axis_y + barrel / 2, height + play + wall), (depth / 2 - 1 mm, height + play + wall), (depth / 2 - 1 mm, height + play), (axis_y - barrel / 2, height + play))
  bore = circle(center: (axis_y, axis_z), diameter: pin + play)
}
left_knuckle = extrude(left_sketch, distance: knuckle, join: lid)
right_knuckle = linear_pattern(left_knuckle, along: X, count: 2, spacing: 2 * (knuckle + play))
lid_hinge = hinge(lid, on: base, axis: X, at: (0, axis_y, axis_z), from: -110 deg, to: 0 deg)
`,
  traps: [
    { what: 'the lid does not move', change: (r) => r.replace(/lid_hinge = [^\n]*\n/, ''), caughtBy: ['opens', 'pin'] },
    { what: 'the lid opens a little', change: (r) => r.replace('from: -110 deg', 'from: -20 deg'), caughtBy: ['opens'] },
    { what: 'a solid block', change: (r) => r.replace(/hollow = [^\n]*\n/, ''), caughtBy: ['hollow'] },
    { what: 'bores for a pin of 5 mm', change: (r) => r.replace('pin = 3 mm', 'pin = 5 mm'), caughtBy: ['pin'] },
    { what: 'far too large', change: (r) => r.replace('width = 80 mm', 'width = 140 mm'), caughtBy: ['size'] },
    { what: 'the lid lies in the box', change: (r) => r.replace('offset: height + play)', 'offset: height - 2 mm)'), caughtBy: ['clear'] },
  ],
  checks: [sound(2), about3([[72, 95], [45, 70], [26, 48]], 'about 80 x 50 x 30 mm', 2), hollow, opens('the lid turns out of the way'), pinBore, clear(), goesTogether()],
};

// ---- Toy car ----

const toyCar: Task = {
  id: 'everyday-2-toy-car',
  category: 'everyday',
  level: 2,
  title: 'A toy car with wheels that turn',
  prompt: 'make me a toy car to 3D print, about 100 mm long, with four wheels that really turn on axles',
  reference: `model("Toy car")
param length = 100 mm
param width = 50 mm
param rod = 6 mm
param thick = 8 mm
param room = 1 mm
frame_plane = plane(XY, offset: 10 mm)
frame_sketch = sketch(on: frame_plane) { outline = rect(center: (0, 0), size: (length, width), corner_radius: 4 mm) }
frame = extrude(frame_sketch, distance: 18 mm)
cabin_sketch = sketch(on: frame.top) { outline = rect(center: (-8 mm, 0), size: (45 mm, 40 mm)) }
cabin = extrude(cabin_sketch, distance: 14 mm, join: frame)
bores_sketch = sketch(on: XZ) {
  back = circle(center: (-length / 4, 18 mm), diameter: rod + sliding)
  front = circle(center: (length / 4, 18 mm), diameter: rod + sliding)
}
bores = extrude(bores_sketch, through: true, cut: frame)
axle_sketch = sketch(on: XZ) { round = circle(center: (length / 4, 18 mm), diameter: rod) }
axle = extrude(axle_sketch, distance: width + 2 * (thick + room), symmetric: true)
back_axle = move(axle, by: (-length / 2, 0, 0), copy: true)
wheel_sketch = sketch(on: XY) {
  rim = circle(center: (0, 0), diameter: 36 mm)
  bore = circle(center: (0, 0), diameter: rod + tight)
}
wheel = extrude(wheel_sketch, distance: thick)
wheel_2 = place(wheel, face: wheel.bottom, on: frame.back, gap: room, axis: wheel.side(bore), around: back_axle.side(round), copy: true)
wheel_3 = place(wheel, face: wheel.bottom, on: frame.front, gap: room, axis: wheel.side(bore), around: back_axle.side(round), copy: true)
wheel_4 = place(wheel, face: wheel.bottom, on: frame.back, gap: room, axis: wheel.side(bore), around: axle.side(round), copy: true)
wheel_1 = place(wheel, face: wheel.bottom, on: frame.front, gap: room, axis: wheel.side(bore), around: axle.side(round))
back_turn = hinge(back_axle, on: frame, axis: back_axle.side(round))
front_turn = hinge(axle, on: frame, axis: axle.side(round))
fix_1 = attach(wheel, to: axle)
fix_4 = attach(wheel_4, to: axle)
fix_2 = attach(wheel_2, to: back_axle)
fix_3 = attach(wheel_3, to: back_axle)
`,
  traps: [
    { what: 'nothing turns', change: (r) => r.replace(/(back|front)_turn = [^\n]*\n/g, ''), caughtBy: ['wheels', 'round'] },
    { what: 'one wheel is stuck', change: (r) => r.replace(/fix_4 = [^\n]*\n/, ''), caughtBy: ['wheels'] },
    { what: 'the body lies on the ground', change: (r) => r.replace('distance: 18 mm)', 'distance: 28 mm, flip: true)'), caughtBy: ['wheels'] },
    { what: 'wheels in the body', change: (r) => r.replace('room = 1 mm', 'room = -2 mm'), caughtBy: ['clear'] },
    { what: 'far too long', change: (r) => r.replace('length = 100 mm', 'length = 170 mm'), caughtBy: ['size'] },
  ],
  checks: [
    sound(5),
    about('size', 'About 100 mm long', '85 to 125 mm', (_made, p) => {
      const long = Math.max(...sizeOf(p.solid!));
      return { pass: long >= 85 && long <= 125, actual: `${n(long)} mm` };
    }, { group: 'size' }),
    about('wheels', 'It stands on four wheels, and each turns about its middle', 'one at each corner', (made, p) => {
      const poses = stirred(p);
      const low = p.solid!.min[2];
      const [cx, cy] = middleOf(p.solid!);
      const corners = new Set(made.flatMap((q) => {
        const pose = poses.get(q.id);
        // A wheel that turns about its middle stays as low as it was.
        if (turnOf(pose) < 0.1 || Math.abs(q.solid.moved((v) => put(pose!, v)).min[2] - low) > 0.35) return [];
        return cornersOf(p, q.id).filter((v) => v[2] < low + 0.35).map((v) => `${v[0] > cx} ${v[1] > cy}`);
      }));
      return { pass: corners.size === 4, actual: `${corners.size} of 4` };
    }, { weight: 4, group: 'structure' }),
    about('round', 'They turn all the way', '360 degrees or more', (_made, p) => {
      const spans = p.built.mechanism.drives.filter((d) => d.unit === 'angle').map((d) => (d.to - d.from) / DEG);
      return { pass: spans.length > 0 && spans.every((s) => s >= 359.9), actual: spans.length > 0 ? spans.map((s) => `${s.toFixed(0)} degrees`).join(', ') : 'nothing turns' };
    }, { weight: 1, group: 'structure' }),
    clear(),
    goesTogether(),
  ],
};

// ---- Gearbox ----

/** What turns fastest and what turns slowest when the crank is turned a little. */
function speeds(p: Part): { readonly drive: Drive; readonly fast: string[]; readonly slow: string[]; readonly ratio: number } | null {
  const found = p.built.mechanism.drives.filter((d) => d.unit === 'angle').map((drive) => {
    const turns = [...at(p, drive, 0.2)].map(([id, m]) => [id, turnOf(m)] as const).filter(([, t]) => t > 1e-3);
    const [most, least] = [Math.max(...turns.map(([, t]) => t)), Math.min(...turns.map(([, t]) => t))];
    const those = (t: number): string[] => turns.filter(([, x]) => Math.abs(x - t) < 1e-3).map(([id]) => id);
    return { drive, fast: those(most), slow: those(least), ratio: turns.length > 0 ? most / least : 0 };
  });
  return found.sort((a, b) => b.ratio - a.ratio)[0] ?? null;
}

const gearbox: Task = {
  id: 'everyday-3-gearbox',
  category: 'everyday',
  level: 3,
  title: 'A little gearbox with a crank',
  prompt: 'design a little hand cranked gearbox: a crank handle on a small gear that turns a bigger gear 3 times slower, on a base plate with shafts, for 3D printing. I want to see it move',
  reference: `model("Hand crank gearbox")
param tooth_size = 2 mm
param shaft = 8 mm
param thick = 8 mm
param apart = tooth_size * (14 + 42) / 2
base_sketch = sketch(on: XY) { outline = rect(center: (apart / 2, 0), size: (140 mm, 90 mm), corner_radius: 5 mm) }
base = extrude(base_sketch, distance: 5 mm)
shafts_sketch = sketch(on: base.top) {
  small = circle(center: (0, 0), diameter: shaft)
  large = circle(center: (apart, 0), diameter: shaft)
}
shafts = extrude(shafts_sketch, distance: thick + 1 mm, join: base)
gear_plane = plane(XY, offset: 5.5 mm)
pinion_sketch = sketch(on: gear_plane) {
  pinion = gear(center: (0, 0), teeth: 14, module: tooth_size)
  bore = circle(center: (0, 0), diameter: shaft + loose)
}
pinion = extrude(pinion_sketch, distance: thick)
wheel_sketch = sketch(on: gear_plane) {
  wheel = gear(teeth: 42, meets: pinion_sketch.pinion)
  bore = circle(center: (apart, 0), diameter: shaft + loose)
}
wheel = extrude(wheel_sketch, distance: thick)
arm_plane = plane(XY, offset: 5.5 mm + thick + 1 mm)
arm_sketch = sketch(on: arm_plane) { outline = slot(center: (-17 mm, 0), size: (50 mm, 14 mm)) }
arm = extrude(arm_sketch, distance: 5 mm)
hub_sketch = sketch(on: arm.bottom) {
  ring = circle(center: (0, 0), diameter: 14 mm)
  bore = circle(center: (0, 0), diameter: shaft + loose)
}
hub = extrude(hub_sketch, distance: 1 mm, flip: true, join: arm)
knob_sketch = sketch(on: arm.top) { knob = circle(center: (-34 mm, 0), diameter: 10 mm) }
knob = extrude(knob_sketch, distance: 20 mm, join: arm)
drive = gears(pinion, wheel)
crank = attach(arm, to: pinion)
`,
  traps: [
    { what: 'twice as slow, not three times', change: (r) => r.replaceAll('42', '28'), caughtBy: ['ratio'] },
    { what: 'the gears do not drive each other', change: (r) => r.replace('drive = gears(pinion, wheel)', 'turn = hinge(pinion, on: base, axis: Z)'), caughtBy: ['ratio', 'teeth'] },
    { what: 'the crank stays behind', change: (r) => r.replace(/crank = [^\n]*\n/, ''), caughtBy: ['crank'] },
    { what: 'a base under one gear only', change: (r) => r.replace('center: (apart / 2, 0), size: (140 mm', 'center: (0, 0), size: (30 mm').replace(/  large = [^\n]*\n/, ''), caughtBy: ['base'] },
    { what: 'shafts wider than the bores', change: (r) => r.replaceAll('shaft + loose', 'shaft - 1 mm'), caughtBy: ['clear'] },
  ],
  checks: [
    // The crank and its gear may be one part.
    sound(3),
    about('ratio', 'The big gear turns three times slower', '3 to 1', (_made, p) => {
      const r = speeds(p)?.ratio ?? 0;
      return { pass: Math.abs(r - 3) <= 0.03, actual: r === 0 ? 'nothing turns' : `${Number(r.toFixed(2))} to 1` };
    }, { weight: 4, group: 'structure' }),
    about('teeth', 'The teeth hold each other', 'one gear cannot turn while the other stands still', (_made, p) => {
      const s = speeds(p);
      if (!s || s.ratio < 1.01) return { pass: false, actual: 'there are no two speeds' };
      const held = [0.1, 0.2, 0.3, 0.4].some((v) => {
        const poses = at(p, s.drive, s.drive.to >= v ? v : -v);
        const meshes = new Map([...s.slow, ...s.fast].flatMap((id) => {
          const mesh = p.built.meshes.get(id);
          const pose = s.slow.includes(id) ? poses.get(id) : undefined;
          return mesh ? [[id, pose ? movedMeshes(new Map([[id, mesh]]), new Map([[id, pose]]))[0]! : mesh] as const] : [];
        }));
        return checkMotion(NOTHING_MOVES, meshes).overlaps.some((o) => s.slow.includes(o.a) !== s.slow.includes(o.b));
      });
      return { pass: held, actual: held ? 'they do' : 'they slip past each other' };
    }, { weight: 3 }),
    about('crank', 'A handle beside and above the gears turns with the small one', 'it can be gripped', (_made, p) => {
      const s = speeds(p);
      const line = s && p.built.mechanism.joints.flatMap((j) => (s.fast.includes(j.body) && 'line' in j && !('slides' in j) ? [j.line] : j.kind === 'gears' && s.fast.includes(j.by) ? [j.byLine] : []))[0];
      if (!s || !line || s.ratio < 1.01) return { pass: false, actual: 'no small gear turns a big one' };
      const along = (v: V3): number => v.reduce((t, x, k) => t + (x - line.point[k]!) * line.dir[k]!, 0);
      const slow = s.slow.flatMap((id) => cornersOf(p, id)).map(along);
      const [low, high] = [slow.reduce((a, b) => Math.min(a, b), Infinity), slow.reduce((a, b) => Math.max(a, b), -Infinity)];
      const handle = s.fast.some((id) => cornersOf(p, id).some((v) => {
        const t = along(v);
        return (t > high + 3 || t < low - 3) && Math.hypot(...v.map((x, k) => x - line.point[k]! - t * line.dir[k]!)) >= 12;
      }));
      return { pass: handle, actual: handle ? 'yes' : 'nothing to grip turns with it' };
    }, { weight: 3 }),
    about('base', 'A base that stands still under both gears', 'one part below them', (made, p) => {
      const s = speeds(p);
      if (!s) return { pass: false, actual: 'nothing turns' };
      const poses = at(p, s.drive, 0.2);
      // The gears turn about this axis: the base lies under them along it.
      const m = poses.get(s.slow[0] ?? '');
      const turn = m ? [m[9]! - m[6]!, m[2]! - m[8]!, m[4]! - m[1]!].map(Math.abs) : [0, 0, 1];
      const upright = turn.indexOf(Math.max(...turn));
      const under = (q: Piece, id: string): boolean => {
        const g = made.find((x) => x.id === id);
        return g !== undefined && [0, 1, 2].every((k) => { const c = middleOf(g.solid)[k]!; return k === upright || (c > q.solid.min[k]! && c < q.solid.max[k]!); });
      };
      const base = made.find((q) => turnOf(poses.get(q.id)) < 1e-6 && s.slow.some((id) => under(q, id)) && s.fast.some((id) => under(q, id)));
      return { pass: base !== undefined, actual: base?.id ?? 'no such part' };
    }),
    clear(),
    goesTogether(),
  ],
};

// ---- Phone holder ----

/** Ways the parts can stand: as drawn, and along the way of each joint. */
const standing = (p: Part, made: readonly Piece[], steps: number): Piece[][] => [
  [...made],
  ...p.built.mechanism.drives.filter((d) => d.unit === 'length' || d.to - d.from < 359 * DEG).flatMap((d) => range(d.from, d.to, steps).map((v) => {
    const poses = at(p, d, v);
    return made.map((q) => { const m = poses.get(q.id); return m ? { id: q.id, solid: q.solid.moved((x) => put(m, x)) } : q; });
  })),
];

const phone: Task = {
  id: 'everyday-4-phone-holder',
  category: 'everyday',
  level: 3,
  title: 'A phone holder for a bicycle',
  prompt: 'please make me an adjustable phone holder for my iphone 14 pro that can attatch to my bike handle bars',
  reference: `model("Phone holder")
param bar = 25.4 mm
plate_sketch = sketch(on: XY) { outline = rect(corner: (-41 mm, -20 mm), size: (61 mm, 40 mm)) }
plate = extrude(plate_sketch, distance: 8 mm)
jaw_sketch = sketch(on: XZ) { outline = path((-41 mm, 0), (-37 mm, 0), (-37 mm, 18 mm), (-34 mm, 18 mm), (-34 mm, 22 mm), (-41 mm, 22 mm)) }
fixed_jaw = extrude(jaw_sketch, distance: 40 mm, symmetric: true, join: plate)
clamp_sketch = sketch(on: XY) { outline = rect(center: (-10 mm, 0), size: (30 mm, 64 mm)) }
upper = extrude(clamp_sketch, distance: 14 mm, flip: true, join: plate)
tunnel_plane = plane(YZ, offset: -30 mm)
tunnel_at = sketch(on: tunnel_plane) { outline = rect(center: (0, 3.5 mm), size: (12 mm + sliding * 2, 3 mm + sliding * 2)) }
tunnel = extrude(tunnel_at, distance: 60 mm, cut: plate)
tongue_plane = plane(YZ, offset: -12 mm)
tongue_sketch = sketch(on: tongue_plane) { outline = rect(center: (0, 3.5 mm), size: (12 mm, 3 mm)) }
jaw = extrude(tongue_sketch, distance: 50 mm)
hook_sketch = sketch(on: XZ) { outline = path((37 mm, 0), (41 mm, 0), (41 mm, 22 mm), (34 mm, 22 mm), (34 mm, 18 mm), (37 mm, 18 mm)) }
hook = extrude(hook_sketch, distance: 40 mm, symmetric: true, join: jaw)
lower_plane = plane(XY, offset: -15 mm)
lower_sketch = sketch(on: lower_plane) { outline = rect(center: (-10 mm, 0), size: (30 mm, 64 mm)) }
lower = extrude(lower_sketch, distance: 14 mm, flip: true)
bar_sketch = sketch(on: YZ) { ring = circle(center: (0, -14.5 mm), diameter: bar + loose) }
bar_upper = extrude(bar_sketch, through: true, cut: plate)
bar_lower = extrude(bar_sketch, through: true, cut: lower)
spots = sketch(on: XY) {
  a = circle(center: (-10 mm, -26 mm), diameter: 4 mm + loose)
  b = circle(center: (-10 mm, 26 mm), diameter: 4 mm + loose)
}
holes_upper = extrude(spots, through: true, cut: plate)
holes_lower = extrude(spots, through: true, cut: lower)
bolts = screw("M4", length: 35 mm, at: [(-10, -26, -29), (-10, 26, -29)], facing: -Z)
bolt_nuts = nut("M4", at: [(-10, -26, 0), (-10, 26, 0)])
adjust = slider(jaw, on: plate, along: X, from: -5 mm, to: 6 mm)
clamp_fix = attach(lower, to: plate)
`,
  traps: [
    { what: 'nothing can be adjusted', change: (r) => r.replace(/adjust = [^\n]*\n/, ''), caughtBy: ['adjusts'] },
    { what: 'too narrow for the phone', change: (r) => r.replace('from: -5 mm, to: 6 mm', 'from: -5 mm, to: -4 mm').replace(/\(37 mm, /g, '(33 mm, ').replace(/\(34 mm, /g, '(30 mm, '), caughtBy: ['phone'] },
    { what: 'no room for the handlebar', change: (r) => r.replace('bar = 25.4 mm', 'bar = 12 mm'), caughtBy: ['bar'] },
    { what: 'the jaw sits in the plate', change: (r) => r.replace(/tunnel = [^\n]*\n/, ''), caughtBy: ['clear'] },
  ],
  checks: [
    sound(2),
    about('adjusts', 'Something can be adjusted', 'a part that slides or turns', (_made, p) => {
      const d = p.built.mechanism.drives;
      return { pass: d.length > 0, actual: d.map((x) => `${x.body} ${x.unit === 'angle' ? 'turns' : 'slides'}`).join(', ') || 'nothing moves' };
    }, { weight: 3, group: 'structure' }),
    about('phone', 'An iPhone 14 Pro fits between two sides that hold it', 'a gap of 71.5 to 78 mm (or 147.5 to 154 mm), 8 mm deep', (made, p) => {
      const seen: number[] = [];
      for (const pieces of standing(p, made, 25)) {
        // The two sides look at each other along one axis, and the phone is 8 mm thick along another.
        for (const [k, t] of [[0, 1], [0, 2], [1, 0], [1, 2], [2, 0], [2, 1]] as const) {
          const l = 3 - k - t;
          const turned = pieces.map((q) => q.solid.moved((v) => [v[t]!, v[l]!, v[k]!]));
          const [low, high] = [[0, 1].map((i) => Math.min(...turned.map((s) => s.min[i]!))), [0, 1].map((i) => Math.max(...turned.map((s) => s.max[i]!)))];
          for (const b of range(low[1]!, high[1]!, 13).slice(1, -1)) {
            let run: number[] = [];
            for (let a = low[0]! + 0.5; a < high[0]!; a += 1) {
              const walls = turned.flatMap((s) => { const c = s.crossings(a, b); return c.flatMap((z, i) => (i % 2 === 0 ? [[z, c[i + 1] ?? z] as const] : [])); }).sort((x, y) => x[0] - y[0]);
              let end = -Infinity;
              let gap = 0;
              for (const [from, to] of walls) {
                if (end > -Infinity) gap = Math.max(gap, from - end);
                end = Math.max(end, to);
              }
              run = gap >= 71.4 ? [...run, gap] : [];
              const near = run.slice(-8);
              if (near.length === 8) seen.push(Math.min(...near));
            }
          }
        }
        if (seen.some((g) => g <= 78 || (g >= 147.4 && g <= 154))) break;
      }
      const good = seen.find((g) => g <= 78 || (g >= 147.4 && g <= 154));
      return { pass: good !== undefined, actual: good !== undefined ? `a gap of ${n(good)} mm` : seen.length > 0 ? `the closest is ${n(Math.min(...seen))} mm` : 'no gap is wide enough' };
    }, { weight: 4 }),
    about('bar', 'A handlebar goes through it', 'a round opening of 22 to 36 mm', (_made, p) => {
      const s = p.solid!;
      const found = p.bodies.flatMap((b) => b.round.filter((r) => r.diameter >= 22 && r.diameter <= 36 && 'XYZ'.includes(r.along)).flatMap((r) => r.at.flatMap((c) => {
        const k = 'XYZ'.indexOf(r.along);
        const [u, v] = [0, 1, 2].filter((x) => x !== k) as [number, number];
        const out = range(0, 345, 24).map((a) => { const d: [number, number, number] = [0, 0, 0]; d[u] = Math.cos(a * DEG); d[v] = Math.sin(a * DEG); return reach(s, c, d, r.diameter / 2 + 3, 0.5); });
        // Halves with a slit between them hold a bar too.
        return out.every((x) => x === null || x >= r.diameter / 2 - 1) && out.filter((x) => x !== null).length >= 14 ? [r.diameter] : [];
      })));
      return { pass: found.length > 0, actual: found.length > 0 ? `${n(found[0]!)} mm` : 'none' };
    }, { weight: 3 }),
    clear(),
    goesTogether(),
  ],
};

// ---- Turntable ----

/** Where the shaft of the motor is and points, in words of the program that was built. */
const motorsOf = (p: Part): { readonly id: string; readonly size: string; readonly at: V3 | undefined }[] =>
  p.built.compiled.document.features.flatMap((f) => {
    if (f.kind !== 'standardPart' || f.part !== 'motor') return [];
    const shaft = p.bodies.find((b) => b.id === f.id)?.round.find((r) => Math.abs(r.diameter - 5) < 0.01);
    return [{ id: f.id, size: f.size, at: shaft?.at[0] as V3 | undefined }];
  });

const turntable: Task = {
  id: 'everyday-5-turntable',
  category: 'everyday',
  level: 2,
  title: 'A turntable with a motor',
  prompt: 'make me a small turntable for taking photos of things, about 120 mm across, turned by a NEMA 17 motor that sits inside the base and is held by its screws. put the motor and the screws in the model too, I will 3D print the rest',
  reference: `model("Turntable")
param side = 80 mm
param wall = 6 mm
param base_height = 48 mm
param across = 120 mm
param apart = 31 mm
param q = apart / 2
param under = base_height - wall
base_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (side, side), corner_radius: 10 mm) }
base = extrude(base_sketch, distance: base_height)
hollow = shell(base, open: base.bottom, thickness: wall)
holes_sketch = sketch(on: base.top) {
  pilot = circle(center: (0, 0), diameter: 22 mm + sliding)
  screws = grid(circle(diameter: 3.4 mm), center: (0, 0), count: (2, 2), spacing: (apart, apart))
}
holes = extrude(holes_sketch, distance: wall, cut: base)
drive = motor("NEMA17", at: (0, 0, under))
bolts = screw("M3", length: wall + 4 mm, at: [(q, q, base_height), (-q, q, base_height), (-q, -q, base_height), (q, -q, base_height)])
table_plane = plane(XY, offset: base_height + 7 mm)
table_sketch = sketch(on: table_plane) { rim = circle(center: (0, 0), diameter: across) }
table = extrude(table_sketch, distance: 14 mm)
bore_sketch = sketch(on: table_plane) { bore = circle(center: (0, 0), diameter: 5 mm + tight) }
table_bore = extrude(bore_sketch, distance: 11.5 mm, cut: table)
table_turn = hinge(table, on: drive, axis: Z, at: (0, 0, base_height), from: 0 deg, to: 360 deg)
`,
  traps: [
    { what: 'the table does not turn', change: (r) => r.replace(/table_turn = [^\n]*\n/, ''), caughtBy: ['turns'] },
    { what: 'no motor', change: (r) => r.replace(/drive = [^\n]*\n/, '').replace('on: drive', 'on: base'), caughtBy: ['motor', 'turns'] },
    { what: 'no screws', change: (r) => r.replace(/bolts = [^\n]*\n/, ''), caughtBy: ['screws'] },
    { what: 'screws beside the holes of the motor', change: (r) => r.replace('param apart = 31 mm', 'param apart = 28 mm'), caughtBy: ['screws', 'clear'] },
    { what: 'the motor stands out below', change: (r) => r.replace('base_height = 48 mm', 'base_height = 38 mm'), caughtBy: ['inside'] },
    { what: 'the shaft is beside the middle', change: (r) => r.replace('axis: Z, at: (0, 0, base_height)', 'axis: Z, at: (8, 0, base_height)'), caughtBy: ['turns'] },
    { what: 'a small table', change: (r) => r.replace('across = 120 mm', 'across = 70 mm'), caughtBy: ['table'] },
    { what: 'no room for the pilot', change: (r) => r.replace('22 mm + sliding', '10 mm'), caughtBy: ['clear'] },
  ],
  checks: [
    sound(2),
    about('motor', 'It has a NEMA 17 motor', 'one NEMA17', (_made, p) => {
      const all = motorsOf(p).map((m) => m.size);
      return { pass: all.length === 1 && all[0] === 'NEMA17', actual: all.join(', ') || 'no motor' };
    }, { weight: 3, group: 'structure' }),
    about('screws', 'Four M3 screws hold the motor', 'one in each of its holes', (_made, p) => {
      const c = motorsOf(p)[0]?.at;
      const shafts = p.built.compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'screw' && f.size === 'M3' ? (p.bodies.find((b) => b.id === f.id)?.round ?? []) : [])).filter((r) => Math.abs(r.diameter - 3) < 0.01).flatMap((r) => r.at);
      const good = c ? shafts.filter((v) => Math.abs(Math.hypot(v[0]! - c[0], v[1]! - c[1]) - 31 / Math.SQRT2) < 0.4).length : 0;
      return { pass: good === 4, actual: `${good} of 4` };
    }, { weight: 2, group: 'structure' }),
    about('table', 'The table is about 120 mm across, and nothing stands out of it', '110 to 130 mm, the highest thing there is', (made, p) => {
      const top = [...made].sort((a, b) => b.solid.max[2] - a.solid.max[2])[0];
      const [x, y] = top ? sizeOf(top.solid) : [0, 0];
      return { pass: top !== undefined && top.solid.max[2] >= p.solid!.max[2] - 0.05 && [x, y].every((d) => d >= 110 && d <= 130), actual: `${n(x)} x ${n(y)} mm${top && p.solid!.max[2] - top.solid.max[2] > 0.05 ? `, and something stands ${n(p.solid!.max[2] - top.solid.max[2])} mm out of it` : ''}` };
    }, { group: 'size' }),
    about('turns', 'The motor turns the table, all the way round', '360 degrees or more, about the shaft', (made, p) => {
      const c = motorsOf(p)[0]?.at;
      const top = [...made].sort((a, b) => b.solid.max[2] - a.solid.max[2])[0];
      const good = p.built.mechanism.drives.some((d) => {
        const j = p.built.mechanism.joints.find((x) => x.id === d.id);
        if (!c || !top || !j || j.kind !== 'hinge' || (d.to - d.from) / DEG < 359.9) return false;
        const { point, dir } = j.line;
        return Math.abs(dir[2]) > 0.999 && Math.hypot(point[0] - c[0], point[1] - c[1]) < 0.2 && turnOf(at(p, d, d.from + 0.5).get(top.id)) > 0.1;
      });
      return { pass: good, actual: good ? 'yes' : 'no' };
    }, { weight: 4, group: 'structure' }),
    about('inside', 'The motor is inside the base', 'not below it, and not beside it', (made, p) => {
      const m = p.bodies.find((b) => b.id === motorsOf(p)[0]?.id);
      const low = Math.min(...made.map((q) => q.solid.min[2]));
      const holder = m && made.find((q) => [0, 1].every((k) => q.solid.min[k]! <= m.min[k]! + 0.05 && q.solid.max[k]! >= m.max[k]! - 0.05) && q.solid.min[2] < low + 0.05);
      const pass = m !== undefined && m.min[2]! >= low - 0.05 && holder !== undefined;
      return { pass, actual: !m ? 'no motor' : pass ? 'inside' : m.min[2]! < low - 0.05 ? `${n(low - m.min[2]!)} mm below the base` : 'not in the base' };
    }, { weight: 2, group: 'structure' }),
    clear(),
    goesTogether(),
  ],
};

// ---- Held out ----

const pencilBox: Task = {
  id: 'everyday-h-pencil-box',
  category: 'everyday',
  level: 2,
  heldOut: true,
  title: 'A pencil box with a lid that slides',
  prompt: 'I need a pencil box for my kid, inside about 190 by 60 by 30 mm, and the lid should slide open lengthways in grooves so it cannot fall off. For 3D printing please',
  reference: `model("Pencil box")
param long = 190 mm
param wide = 60 mm
param deep = 30 mm
param wall = 4 mm
param lid_thick = 3 mm
param top = wall + deep + lid_thick + 0.6 mm + 2 mm
box_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (long + 2 * wall, wide + 2 * wall)) }
box = extrude(box_sketch, distance: top)
room_plane = plane(XY, offset: wall)
room_sketch = sketch(on: room_plane) { outline = rect(center: (0, 0), size: (long, wide)) }
room = extrude(room_sketch, through: true, cut: box)
groove_plane = plane(XY, offset: wall + deep)
groove_sketch = sketch(on: groove_plane) { outline = rect(corner: (-long / 2, -wide / 2 - 2 mm), size: (long + 2 * wall, wide + 4 mm)) }
groove = extrude(groove_sketch, distance: lid_thick + 0.6 mm, cut: box)
way_plane = plane(XY, offset: wall + deep)
way_sketch = sketch(on: way_plane) { outline = rect(corner: (long / 2 - 1 mm, -wide / 2), size: (3 * wall, wide)) }
way = extrude(way_sketch, distance: 20 mm, cut: box)
lid_plane = plane(XY, offset: wall + deep + 0.3 mm)
lid_sketch = sketch(on: lid_plane) { outline = rect(corner: (-long / 2 + 0.3 mm, -wide / 2 - 1.7 mm), size: (long + wall - 0.3 mm, wide + 3.4 mm)) }
lid = extrude(lid_sketch, distance: lid_thick)
lid_slide = slider(lid, on: box, along: X, to: 190 mm)
`,
  traps: [
    { what: 'the lid does not move', change: (r) => r.replace(/lid_slide = [^\n]*\n/, ''), caughtBy: ['opens', 'slides'] },
    { what: 'the lid lies loose on top', change: (r) => r.replace('wide + 4 mm)', 'wide + 20 mm)').replace('distance: lid_thick + 0.6 mm, cut', 'distance: 20 mm, cut').replace(/way = [^\n]*\n/, ''), caughtBy: ['held'] },
    { what: 'the lid sits in the walls', change: (r) => r.replace(/groove = [^\n]*\n/, ''), caughtBy: ['clear'] },
  ],
  checks: [
    sound(2),
    about3([[190, 225], [60, 85], [32, 60]], 'a little more than 190 x 60 x 30 mm'),
    hollow,
    about('slides', 'The lid slides lengthways', '100 mm or more', (made, p) => {
      const s = largestFirst(made)[0]?.solid;
      const k = s ? [0, 1, 2].sort((a, b) => sizeOf(s)[b]! - sizeOf(s)[a]!)[0]! : 0;
      const best = Math.max(0, ...drivesOf(p, { kind: 'slider', along: [0, 1, 2].map((x) => (x === k ? 1 : 0)) as unknown as V3 }).map(({ drive }) => drive.to - drive.from));
      return { pass: best >= 100, actual: `${n(best)} mm` };
    }, { weight: 3, group: 'structure' }),
    opens('the lid slides out of the way'),
    about('held', 'Closed, the lid cannot be lifted off', 'the box is in its way 6 mm further up', (made, p) => {
      const box = largestFirst(made)[0];
      const lid = made.find((q) => p.built.mechanism.drives.some((d) => d.body === q.id));
      const [a, b] = [box && p.built.meshes.get(box.id), lid && p.built.meshes.get(lid.id)];
      if (!box || !lid || !a || !b || lid === box) return { pass: false, actual: 'no lid that moves' };
      const held = [1.5, 3, 6].some((d) => checkMotion(NOTHING_MOVES, new Map([[box.id, a], [lid.id, { ...b, faces: b.faces.map((f) => ({ ...f, positions: f.positions.map((x, i) => (i % 3 === 2 ? x + d : x)) })) }]])).overlaps.length > 0);
      return { pass: held, actual: held ? 'it is held' : 'it comes off' };
    }, { weight: 3 }),
    clear(),
    goesTogether(),
  ],
};

export const EVERYDAY_TASKS: readonly Task[] = [hingedBox, toyCar, gearbox, phone, turntable, pencilBox];
