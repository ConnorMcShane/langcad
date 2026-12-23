// Parts with harder geometry, and parts that must work together. On trial, as the photo and sketch tasks are.

import { boxSize, oneSolid, params, probe, sameShape, uses, volume } from '../checks';
import { fit, range, share } from '../fit';
import { bodies, gearsRun, hingeMoves, pieceAt, threadFits } from '../motion';
import type { V3 } from '../solid';
import type { Task } from '../task';

const hexagon = (x: number, z: number, flats: number, inside: boolean): V3[] => range(0, 300, 6).map((a): V3 => {
  const r = flats / 2 + (inside ? -0.4 : 0.4);
  return [x + r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180), z];
});
/** A hexagon may be turned any way: some turn must put its six flats in place. */
const isHexagon = (has: (p: V3) => boolean, x: number, z: number, flats: number): boolean => {
  const turned = (p: V3, t: number): V3 => [x + (p[0] - x) * Math.cos(t) - p[1] * Math.sin(t), (p[0] - x) * Math.sin(t) + p[1] * Math.cos(t), p[2]];
  return range(0, 59, 60).some((d) => {
    const t = (d * Math.PI) / 180;
    return hexagon(x, z, flats, true).every((p) => has(turned(p, t))) && hexagon(x, z, flats, false).every((p) => !has(turned(p, t)));
  });
};

const screw: Task = {
  id: 'complex-1-screw-and-nut',
  category: 'complex',
  level: 2,
  title: 'Hex screw with a nut that fits',
  prompt: `Design a hexagon screw M16 with a pitch of 2 mm, and a nut that fits it. I will print both, so the threads must be real geometry, with a little clearance: the nut must turn on the screw freely, and must hold.

- The screw stands on its head, with its axis on the Z axis. The head lies on the ground, is 10 mm high and measures 24 mm across the flats. Above it the shank is 40 mm long, and has thread from at least 5 mm above the head up to its end.
- The nut lies on the ground beside it, with its axis parallel to Z through x = 40 mm, y = 0. It is 13 mm high and measures 24 mm across the flats.
- They are two separate bodies. Both have a normal right-hand thread.`,
  reference: `model("Screw and nut")
param flats = 24 mm
param clearance = 0.2 mm
head_sketch = sketch(on: XY) { hex = polygon(center: (0, 0), sides: 6, across: flats) }
screw = extrude(head_sketch, distance: 10 mm)
shank_sketch = sketch(on: screw.top) { shank = circle(center: (0, 0), diameter: 16 mm) }
shank = extrude(shank_sketch, distance: 40 mm, join: screw)
screw_thread = thread(shank.side(shank), size: "M16", pitch: 2 mm, length: 35 mm, clearance: clearance, real: true)
nut_sketch = sketch(on: XY) {
  hex = polygon(center: (40 mm, 0), sides: 6, across: flats)
  p = point((40 mm, 0))
}
nut = extrude(nut_sketch, distance: 13 mm)
nut_marks = sketch(on: nut.top) { p = point((40 mm, 0)) }
nut_hole = hole(nut_marks, diameter: 14.035 mm, through: true)
nut_thread = thread(nut_hole, size: "M16", pitch: 2 mm, type: internal, clearance: clearance, real: true)
`,
  traps: [
    { what: 'no real thread', change: (r) => r.replaceAll(', real: true', ''), caughtBy: ['pitch', 'turns'] },
    { what: 'nut too wide to hold', change: (r) => r.replace('diameter: 14.035 mm', 'diameter: 17 mm').replace(/nut_thread[^\n]*\n/, ''), caughtBy: ['holds'] },
    { what: 'left-hand screw', change: (r) => r.replace('screw_thread = thread(shank.side(shank), ', 'screw_thread = thread(shank.side(shank), hand: left, '), caughtBy: ['pitch', 'turns'] },
  ],
  checks: [
    bodies(2),
    ...threadFits({ screwX: 0, nutX: 40, pitch: 2, radii: [6.7, 8.1], screwZ: 25, nutZ: 3, long: 7 }),
    fit('screw-size', 'The screw: head 24 mm across flats and 10 mm high, 50 mm in all', 'a hexagon to z = 10, the end at z = 50', (_s, p) => {
      const s = pieceAt(p, 0);
      const hex = s !== null && isHexagon((q) => s.has(q), 0, 5, 24);
      const over = s === null ? 1 : share(s, [[10, 0, 10.3], [-10, 0, 10.3], [0, 10, 10.3]]);
      return { pass: hex && over === 0 && Math.abs(s.min[2]) < 0.05 && Math.abs(s.max[2] - 50) < 0.1, actual: s === null ? 'no screw' : `${hex ? 'a hexagon' : 'no such hexagon'}, z ${s.min[2].toFixed(1)} to ${s.max[2].toFixed(1)}${over > 0 ? ', and the head is too high' : ''}` };
    }, { group: 'size' }),
    fit('nut-size', 'The nut: 24 mm across flats and 13 mm high', 'a hexagon at x = 40, z from 0 to 13', (_s, p) => {
      const s = pieceAt(p, 40);
      const hex = s !== null && isHexagon((q) => s.has(q), 40, 6.5, 24);
      return { pass: hex && Math.abs(s.min[2]) < 0.05 && Math.abs(s.max[2] - 13) < 0.1, actual: s === null ? 'no nut' : `${hex ? 'a hexagon' : 'no such hexagon'}, z ${s.min[2].toFixed(1)} to ${s.max[2].toFixed(1)}` };
    }, { group: 'size' }),
  ],
};

// ---- Gears ----

/** Half the angle of a tooth, seen from the middle of the gear, at a radius: the involute of a 20 degree gear, a little thinner for play. */
function flank(teeth: number, m: number, play: number): (r: number) => number {
  const inv = (a: number): number => Math.tan(a) - a;
  const pitch = (m * teeth) / 2;
  const base = pitch * Math.cos(Math.PI / 9);
  return (r) => Math.PI / (2 * teeth) - play / (2 * pitch) + inv(Math.PI / 9) - inv(Math.acos(Math.min(1, base / Math.max(r, base))));
}

/** One tooth as a path, turned by `turn` around (cx, 0). */
function toothPath(teeth: number, m: number, cx: number, turn: number): string {
  const half = flank(teeth, m, 0.2);
  const pitch = (m * teeth) / 2;
  const rs = range(pitch - 1.25 * m - 0.3, pitch + m, 8);
  const at = (r: number, t: number): string => `(${(cx + r * Math.cos(t + turn)).toFixed(4)}, ${(r * Math.sin(t + turn)).toFixed(4)})`;
  return [...rs.map((r) => at(r, -half(r))), ...[...rs].reverse().map((r) => at(r, half(r)))].join(', ');
}

const gears: Task = {
  id: 'complex-2-gear-pair',
  category: 'complex',
  level: 3,
  title: 'Two gears that run together',
  prompt: `Design two spur gears that run together, for 3D printing. Both have module 2 mm, a pressure angle of 20 degrees and are 8 mm thick.

- Gear 1 has 20 teeth and turns about the Z axis. Gear 2 has 30 teeth and turns about the line parallel to Z through x = 50 mm, y = 0.
- Both lie on the ground, and each has a hole of 6 mm in its middle.
- Place them so that the teeth stand in each other without touching, with a little play. When gear 1 turns, gear 2 must turn with it, without the teeth cutting into each other.
- They are two separate bodies.`,
  reference: `model("Gear pair")
param thick = 8 mm
disc_1 = sketch(on: XY) { root = circle(center: (0, 0), diameter: 35 mm) }
gear_1 = extrude(disc_1, distance: thick)
tooth_1_sketch = sketch(on: XY) { flank = path(${toothPath(20, 2, 0, 0)}) }
tooth_1 = extrude(tooth_1_sketch, distance: thick, join: gear_1)
teeth_1 = circular_pattern(tooth_1, about: Z, count: 20)
disc_2 = sketch(on: XY) {
  root = circle(center: (50 mm, 0), diameter: 55 mm)
}
gear_2 = extrude(disc_2, distance: thick)
tooth_2_sketch = sketch(on: XY) { flank = path(${toothPath(30, 2, 50, Math.PI / 30)}) }
tooth_2 = extrude(tooth_2_sketch, distance: thick, join: gear_2)
teeth_2 = circular_pattern(tooth_2, about: gear_2.side(root), count: 30)
bore_1_sketch = sketch(on: XY) { bore = circle(center: (0, 0), diameter: 6 mm) }
bore_1 = extrude(bore_1_sketch, distance: thick, cut: gear_1)
bore_2_sketch = sketch(on: XY) { bore = circle(center: (50 mm, 0), diameter: 6 mm) }
bore_2 = extrude(bore_2_sketch, distance: thick, cut: gear_2)
`,
  traps: [
    { what: 'one tooth missing', change: (r) => r.replace('count: 20', 'count: 19'), caughtBy: ['teeth-1', 'run'] },
    { what: 'teeth on top of each other', change: (r) => r.replace(toothPath(30, 2, 50, Math.PI / 30), toothPath(30, 2, 50, 0)), caughtBy: ['mesh'] },
    { what: 'plain discs', change: (r) => r.replace(/teeth_[12] = [^\n]*\n/g, ''), caughtBy: ['teeth-1', 'teeth-2', 'run'] },
  ],
  checks: [
    bodies(2),
    ...gearsRun({ teeth: [20, 30], module: 2, z: 4 }),
    fit('thick', 'Both 8 mm thick, on the ground', 'z from 0 to 8', (_s, p) => {
      const all = [pieceAt(p, 0), pieceAt(p, 50)];
      return { pass: all.every((s) => s !== null && Math.abs(s.min[2]) < 0.05 && Math.abs(s.max[2] - 8) < 0.05), actual: all.map((s) => (s === null ? 'none' : `z ${s.min[2].toFixed(1)} to ${s.max[2].toFixed(1)}`)).join(' and ') };
    }, { group: 'size', weight: 1 }),
    fit('bores', 'A 6 mm hole in the middle of each', 'free to 3 mm from the axis, material outside it', (_s, p) => {
      const good = [0, 50].map((x) => {
        const s = pieceAt(p, x);
        const ring = (r: number): V3[] => range(0, 330, 12).map((t): V3 => [x + r * Math.cos((t * Math.PI) / 180), r * Math.sin((t * Math.PI) / 180), 4]);
        return s !== null && share(s, ring(2.85)) === 0 && share(s, ring(3.2)) === 1;
      });
      return { pass: good.every(Boolean), actual: `${good.filter(Boolean).length} of 2` };
    }, { group: 'holes', weight: 1 }),
  ],
};

// ---- A bent pipe ----

const elbow: Task = {
  id: 'complex-3-pipe-bend',
  category: 'complex',
  level: 2,
  title: 'Pipe bend with two flanges',
  prompt: `Design a pipe bend with a flange at each end, as one solid. All sizes are in millimetres.

- The pipe is 30 mm outside and 24 mm inside. Its middle line starts at the origin and goes straight up to z = 40, turns by a quarter circle of 40 mm radius towards +X, and then goes straight in the direction +X for another 30 mm. So it ends at x = 70, z = 80.
- At each end there is a round flange of 60 mm diameter and 6 mm thickness. It lies within the length of the pipe: the lower one from z = 0 to z = 6, the other one from x = 64 to x = 70.
- Each flange has four holes of 6 mm for screws, evenly spaced on a circle of 46 mm. On the lower flange two of them are on the X axis, on the other flange two of them are at the height of the middle line.
- The inside of the pipe is free from end to end.

Use params with exactly these names: outside, inside, bend_radius.`,
  reference: `model("Pipe bend")
param outside = 30 mm
param inside = 24 mm
param bend_radius = 40 mm
param lower = 40 mm
param upper = 30 mm
param end_x = bend_radius + upper
param end_z = lower + bend_radius
route = sketch(on: XZ) {
  a = line((0, 0), (0, lower))
  b = arc(center: (bend_radius, lower), start: (bend_radius, end_z), end: (0, lower))
  c = line((bend_radius, end_z), (end_x, end_z))
}
ring_sketch = sketch(on: XY) { wall = circle(center: (0, 0), diameter: outside) }
pipe = sweep(ring_sketch, path: route)
foot_sketch = sketch(on: XY) { rim = circle(center: (0, 0), diameter: 60 mm) }
foot = extrude(foot_sketch, distance: 6 mm, join: pipe)
head_plane = plane(YZ, offset: end_x)
head_sketch = sketch(on: head_plane) { rim = circle(center: (0, end_z), diameter: 60 mm) }
head = extrude(head_sketch, distance: 6 mm, flip: true, join: pipe)
bore_sketch = sketch(on: XY) { bore = circle(center: (0, 0), diameter: inside) }
bore = sweep(bore_sketch, path: route, cut: pipe)
foot_marks = sketch(on: XY) { holes = ring(circle(diameter: 6 mm), center: (0, 0), diameter: 46 mm, count: 4) }
foot_holes = extrude(foot_marks, distance: 6 mm, cut: pipe)
head_marks = sketch(on: head_plane) { holes = ring(circle(diameter: 6 mm), center: (0, end_z), diameter: 46 mm, count: 4) }
head_holes = extrude(head_marks, distance: 6 mm, flip: true, cut: pipe)
`,
  traps: [
    { what: 'solid bar', change: (r) => r.replace(/bore = sweep[^\n]*\n/, ''), caughtBy: ['bore', 'volume'] },
    { what: 'tight bend', change: (r) => r.replace('bend_radius = 40 mm', 'bend_radius = 30 mm'), caughtBy: ['size', 'params'] },
    { what: 'holes between the axes', change: (r) => r.replace('holes = ring(circle(diameter: 6 mm), center: (0, 0), diameter: 46 mm, count: 4)', 'holes = ring(circle(diameter: 6 mm), center: (0, 0), diameter: 46 mm, count: 4, start: 45 deg)'), caughtBy: ['foot-holes'] },
  ],
  checks: (() => {
    const bend = (r: number): V3[] => range(0, 90, 10).map((a): V3 => [40 - r * Math.cos((a * Math.PI) / 180), 0, 40 + r * Math.sin((a * Math.PI) / 180)]);
    return [
      oneSolid(),
      boxSize(),
      volume(),
      sameShape(),
      probe('bore', 'Free inside from end to end', { weight: 3, free: [[0, 0, 1], [0, 0, 20], [11.5, 0, 20], [0, 11.5, 30], ...bend(40), ...bend(29), ...bend(51), [50, 0, 80], [69, 0, 80], [60, 11.5, 80]] }),
      probe('wall', 'A wall of 3 mm all along the bend', { weight: 2, solid: [...bend(26.5), ...bend(53.5), [13.5, 0, 25], [50, 0, 93.5]], free: [...bend(24.5), ...bend(55.6)] }),
      probe('foot-holes', 'Four holes in the lower flange', { group: 'holes', weight: 2, free: [[23, 0, 3], [-23, 0, 3], [0, 23, 3], [0, -23, 3], [25.7, 0, 3]], solid: [[16.3, 16.3, 3], [-16.3, 16.3, 3], [26.5, 0, 3], [29, 0, 3]] }),
      probe('head-holes', 'Four holes in the upper flange', { group: 'holes', weight: 2, free: [[67, 23, 80], [67, -23, 80], [67, 0, 103], [67, 0, 57]], solid: [[67, 16.3, 96.3], [67, -16.3, 63.7], [67, 26.5, 80]] }),
      uses('sweep-step', 'The bend is a sweep or a turned profile', ['sweep', 'revolve']),
      params({ outside: 30, inside: 24, bend_radius: 40 }),
    ];
  })(),
};

// ---- Held out ----

const hinge: Task = {
  id: 'complex-h-hinge',
  category: 'complex',
  level: 3,
  heldOut: true,
  title: 'Hinge that is printed in one go',
  prompt: `Design a hinge that comes out of the 3D printer in one piece and moves at once: two leaves that are held together by a pin which is part of one of them. They are two separate bodies that do not touch.

- The hinge lies open and flat on the ground. The pin runs along the Y axis direction, through x = 0 and z = 4 mm. The hinge reaches from y = 0 to y = 40 mm.
- One leaf is at negative x and reaches to x = -30 mm, the other one is at positive x and reaches to x = 30 mm. Both are 3 mm thick and lie on the ground.
- Leave a gap of 0.3 to 0.6 mm between everything that moves.
- The leaf at positive x must swing up to 90 degrees without touching the other one, and the leaves must not come apart in any direction.`,
  reference: `model("Hinge")
param gap = 0.4 mm
leaf_a_sketch = sketch(on: XY) { outline = path((-30, 0), (0, 0), (0, 13), (-5, 13), (-5, 27), (0, 27), (0, 40), (-30, 40)) }
leaf_a = extrude(leaf_a_sketch, distance: 3 mm)
round_a_sketch = sketch(on: XZ) { eye = circle(center: (0, 4), diameter: 8 mm) }
round_a1 = extrude(round_a_sketch, distance: 13 mm, flip: true, join: leaf_a)
back = plane(XZ, offset: -27 mm)
round_a2_sketch = sketch(on: back) { eye = circle(center: (0, 4), diameter: 8 mm) }
round_a2 = extrude(round_a2_sketch, distance: 13 mm, flip: true, join: leaf_a)
pin_sketch = sketch(on: XZ) { pin = circle(center: (0, 4), diameter: 4 mm) }
pin = extrude(pin_sketch, distance: 40 mm, flip: true, join: leaf_a)
leaf_b_sketch = sketch(on: XY) { outline = path((30, 0), (5, 0), (5, 13 + 0.4), (0, 13 + 0.4), (0, 27 - 0.4), (5, 27 - 0.4), (5, 40), (30, 40)) }
leaf_b = extrude(leaf_b_sketch, distance: 3 mm)
front = plane(XZ, offset: -13.4 mm)
round_b_sketch = sketch(on: front) { eye = circle(center: (0, 4), diameter: 8 mm) }
round_b = extrude(round_b_sketch, distance: 13.2 mm, flip: true, join: leaf_b)
bore_sketch = sketch(on: front) { bore = circle(center: (0, 4), diameter: 4 mm + 2 * gap) }
bore = extrude(bore_sketch, distance: 13.2 mm, flip: true, cut: leaf_b)
`.replaceAll('13 + 0.4', '13.4').replaceAll('27 - 0.4', '26.6'),
  traps: [
    { what: 'no play around the pin', change: (r) => r.replace('4 mm + 2 * gap', '3.6 mm'), caughtBy: ['swings'] },
    { what: 'no pin', change: (r) => r.replace(/pin = extrude[^\n]*\n/, ''), caughtBy: ['captive'] },
  ],
  checks: [
    bodies(2),
    ...hingeMoves({ axis: [0, 4], leaves: [-15, 15] }),
    boxSize(),
    fit('leaves', 'Two leaves of 3 mm on the ground', 'material to z = 3 on both sides, free above it', (_s, p) => {
      const good = [-1, 1].map((d) => {
        const s = pieceAt(p, d * 15);
        const at = (z: number): V3[] => [10, 20, 29].flatMap((x) => [2, 20, 38].map((y): V3 => [d * x, y, z]));
        return s !== null && share(s, at(0.3)) > 0.7 && share(s, at(2.7)) > 0.7 && share(s, at(3.3)) === 0;
      });
      return { pass: good.every(Boolean), actual: `${good.filter(Boolean).length} of 2` };
    }),
  ],
};

export const COMPLEX_TASKS: readonly Task[] = [screw, gears, elbow, hinge];
