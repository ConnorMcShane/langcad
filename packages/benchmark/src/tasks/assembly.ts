// Assemblies: several parts that fit, move and go together. On trial first (ADR-025).

import { about, buys, carries, clear, goesTogether, madeParts, moves, stirred, type Motion } from '../assembly';
import { block, range, reach, share } from '../fit';
import type { Piece } from '../motion';
import type { Solid, V3 } from '../solid';
import type { Task } from '../task';
import { put } from '@cad/engine/moving';

const near = (a: number, b: number, by = 0.15): boolean => Math.abs(a - b) <= by;
const sizeOf = (s: Solid): V3 => [0, 1, 2].map((k) => s.max[k]! - s.min[k]!) as unknown as V3;
const isBox = (s: Solid | undefined, min: V3, max: V3): boolean => s !== undefined && [0, 1, 2].every((k) => near(s.min[k]!, min[k]!) && near(s.max[k]!, max[k]!));
const place = (s: Solid | undefined): string => (s ? `x ${s.min[0].toFixed(1)} to ${s.max[0].toFixed(1)}, y ${s.min[1].toFixed(1)} to ${s.max[1].toFixed(1)}, z ${s.min[2].toFixed(1)} to ${s.max[2].toFixed(1)}` : 'no such part');
const room = (s: Solid): number => sizeOf(s).reduce((a, b) => a * b, 1);
const largestFirst = (made: readonly Piece[]): Solid[] => made.map((q) => q.solid).sort((a, b) => room(b) - room(a));

// ---- A drawer in a case ----

const OUT: Motion = { kind: 'slider', along: [0, 1, 0] };
const drawerPlay = (made: readonly Piece[]): number[] => {
  const [box, drawer] = largestFirst(made);
  if (!box || !drawer) return [];
  // From the outside of the drawer to the wall of the case: left, right and below, half way back.
  const [y, z] = [(drawer.min[1] + drawer.max[1]) / 2, drawer.min[2] + 6];
  return [
    reach(box, [drawer.min[0], y, z], [-1, 0, 0], 20, 0.02),
    reach(box, [drawer.max[0], y, z], [1, 0, 0], 20, 0.02),
    reach(box, [(drawer.min[0] + drawer.max[0]) / 2, y, drawer.min[2]], [0, 0, -1], 20, 0.02),
  ].map((d) => d ?? 99);
};

const drawer: Task = {
  id: 'assembly-1-drawer',
  category: 'assembly',
  level: 2,
  title: 'Drawer that slides out of its case',
  prompt: `Design a small case with one drawer, for 3D printing. I want to pull the drawer out in the 3D view.

- The case is 100 mm wide (X), 80 mm deep (Y) and 40 mm high, with walls of 3 mm all round. It stands on the ground, centred on x = 0, with its front at y = 0 and its back at y = 80 mm. Its front is open, all other sides are closed.
- The drawer is a second part. It fills the case, is open at the top, and has walls and a floor of 2 mm. Leave 0.2 to 0.8 mm of play to the left, to the right and below.
- I must be able to pull it out with a finger: give its front a grip that stands out, or a hole of at least 12 mm.
- Draw it closed. It slides out to the front, by at least 60 mm.`,
  reference: `model("Drawer")
param width = 100 mm
param depth = 80 mm
param height = 40 mm
param wall = 3 mm
param play = 0.4 mm
param thin = 2 mm
case_sketch = sketch(on: XZ) { outline = rect(center: (0, height / 2), size: (width, height)) }
case = extrude(case_sketch, distance: depth, flip: true)
room_sketch = sketch(on: XZ) { room = rect(center: (0, height / 2), size: (width - 2 * wall, height - 2 * wall)) }
room = extrude(room_sketch, distance: depth - wall, flip: true, cut: case)
drawer_plane = plane(XY, offset: wall + play)
drawer_sketch = sketch(on: drawer_plane) { outline = rect(center: (0, (depth - wall - play) / 2), size: (width - 2 * wall - 2 * play, depth - wall - play)) }
drawer = extrude(drawer_sketch, distance: height - 2 * wall - 2 * play)
hollow = shell(drawer, open: drawer.top, thickness: thin)
finger_sketch = sketch(on: XZ) { finger = circle(center: (0, height / 2), diameter: 14 mm) }
finger = extrude(finger_sketch, distance: 2 * thin, flip: true, cut: drawer)
pull = slider(drawer, on: case, along: -Y, to: 65 mm)
`,
  traps: [
    { what: 'no joint', change: (r) => r.replace(/pull = [^\n]*\n/, ''), caughtBy: ['slides'] },
    { what: 'slides into the back wall', change: (r) => r.replace('along: -Y', 'along: Y'), caughtBy: ['opens', 'clear'] },
    { what: 'no play', change: (r) => r.replace('play = 0.4 mm', 'play = 0 mm'), caughtBy: ['play'] },
    { what: 'nothing to pull', change: (r) => r.replace(/finger_sketch[^\n]*\nfinger = [^\n]*\n/, ''), caughtBy: ['grip'] },
    { what: 'a solid block for a drawer', change: (r) => r.replace(/hollow = [^\n]*\n/, ''), caughtBy: ['tray'] },
  ],
  checks: [
    madeParts(2),
        about('case', 'The case: 100 x 80 x 40 mm, walls of 3 mm, open to the front', 'x -50 to 50, y 0 to 80, z 0 to 40, and room behind the front', (made) => {
      const [box] = largestFirst(made);
      const walls = box ? share(box, [...block([-49.8, 5, 5], [-47.2, 75, 35]), ...block([47.2, 5, 5], [49.8, 75, 35]), ...block([-45, 5, 0.2], [45, 75, 2.8]), ...block([-45, 5, 37.2], [45, 75, 39.8]), ...block([-45, 77.2, 5], [45, 79.8, 35])]) : 0;
      const inside = box ? share(box, block([-46.5, 0.2, 3.5], [46.5, 76.5, 36.5])) : 1;
      return { pass: isBox(box, [-50, 0, 0], [50, 80, 40]) && walls > 0.99 && inside < 0.01, actual: `${place(box)}; walls ${(walls * 100).toFixed(0)}% there, room ${(100 - inside * 100).toFixed(0)}% free` };
    }, { weight: 3 }),
    about('tray', 'The drawer fills the case, is open at the top, and has a floor and walls', 'a tray at least 88 x 70 x 25 mm', (made) => {
      const d = largestFirst(made)[1];
      if (!d) return { pass: false, actual: 'there is no drawer' };
      const z = sizeOf(d);
      const [x, y] = [(d.min[0] + d.max[0]) / 2, d.max[1]];
      const inside = share(d, block([x - 38, y - 60, d.min[2] + 3], [x + 38, y - 8, d.max[2] + 1]));
      const floor = share(d, block([x - 38, y - 60, d.min[2] + 0.3], [x + 38, y - 8, d.min[2] + 1.7]));
      return { pass: z[0] >= 88 && z[1] >= 70 && z[2] >= 25 && inside < 0.01 && floor > 0.99, actual: `${z.map((v) => v.toFixed(1)).join(' x ')} mm, ${(100 - inside * 100).toFixed(0)}% free inside, floor ${(floor * 100).toFixed(0)}% closed` };
    }, { weight: 3 }),
    about('play', 'Play between the drawer and the case', '0.2 to 0.8 mm left, right and below', (made) => {
      const gaps = drawerPlay(made);
      return { pass: gaps.length === 3 && gaps.every((g) => g >= 0.15 && g <= 0.85), actual: gaps.map((g) => `${g.toFixed(2)} mm`).join(', ') || 'there is no drawer' };
    }),
    about('grip', 'Something to pull it by', 'a grip that stands out by 5 mm or more, or a hole of 12 mm or more', (made) => {
      const d = largestFirst(made)[1];
      if (!d) return { pass: false, actual: 'there is no drawer' };
      const hole = range(-35, 35, 29).some((x) => range(9, 32, 24).some((z) => range(0, 330, 12).every((t) => {
        const at: V3 = [x + 5.8 * Math.cos((t * Math.PI) / 180), -1, z + 5.8 * Math.sin((t * Math.PI) / 180)];
        return z + 5.8 < d.max[2] + 6 && reach(d, at, [0, 1, 0], 12) === null;
      })));
      const out = -d.min[1];
      return { pass: hole || out >= 5, actual: hole ? 'a hole in the front' : out > 0.5 ? `stands out by ${out.toFixed(1)} mm` : 'a plain front' };
    }),
    moves('slides', 'The drawer slides out to the front, 60 mm or more', OUT, 60),
    about('opens', 'Pulled out by 60 mm, it is in front of the case', 'the drawer has moved 60 mm to the front', (made, p) => {
      const d = made.find((q) => q.solid === largestFirst(made)[1]);
      return { pass: d !== undefined && carries(p, OUT, 60, d.id, [0, 0, 20], [0, -60, 20]), actual: d ? 'by its joint' : 'there is no drawer' };
    }),
    clear(),
    goesTogether(),
  ],
};

// ---- Plates with screws ----

const HOLES = [[-30, -20], [30, -20], [-30, 20], [30, 20]] as const;
const plates: Task = {
  id: 'assembly-2-bolted-plates',
  category: 'assembly',
  level: 1,
  title: 'Two plates held by four screws',
  prompt: `Two plates of 80 x 60 mm lie on each other and are held together by four M4 screws, each with a washer and a nut below. Design both plates, and put in the screws, washers and nuts as the parts that I will buy.

- The lower plate is 6 mm thick and lies from z = 0 to z = 6 mm. The upper plate is 5 mm thick and lies on it.
- Both are centred on x = 0, y = 0, with the 80 mm along X. The screws stand 10 mm from the edges in each corner.
- The screws come from above with a normal clearance hole through both plates. The washers and the nuts are below.
- Choose a length that is sold: the screw must go all the way through the nut, and stick out by 5 mm at most.`,
  reference: `model("Bolted plates")
param length = 80 mm
param width = 60 mm
param lower_t = 6 mm
param upper_t = 5 mm
param edge = 10 mm
param x = length / 2 - edge
param y = width / 2 - edge
lower_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (length, width))
  a = circle(center: (-x, -y), diameter: 4.5 mm)
  b = circle(center: (x, -y), diameter: 4.5 mm)
  c = circle(center: (-x, y), diameter: 4.5 mm)
  d = circle(center: (x, y), diameter: 4.5 mm)
}
lower = extrude(lower_sketch, distance: lower_t)
upper = move(lower, by: (0, 0, lower_t), copy: true)
trim_plane = plane(XY, offset: lower_t + upper_t)
trim_sketch = sketch(on: trim_plane) { all = rect(center: (0, 0), size: (length + 2 mm, width + 2 mm)) }
trim = extrude(trim_sketch, distance: 5 mm, cut: upper)
bolts = screw("M4", length: 16 mm, at: [(-x, -y, lower_t + upper_t), (x, -y, lower_t + upper_t), (-x, y, lower_t + upper_t), (x, y, lower_t + upper_t)])
washers = washer("M4", at: [(-x, -y, 0), (x, -y, 0), (-x, y, 0), (x, y, 0)], facing: -Z)
nuts = nut("M4", at: [(-x, -y, -0.8 mm), (x, -y, -0.8 mm), (-x, y, -0.8 mm), (x, y, -0.8 mm)], facing: -Z)
`,
  traps: [
    { what: 'screws too short for the nut', change: (r) => r.replace('length: 16 mm', 'length: 12 mm'), caughtBy: ['reach'] },
    { what: 'no washers', change: (r) => r.replace(/washers = [^\n]*\n/, ''), caughtBy: ['bought'] },
    { what: 'holes as wide as the thread', change: (r) => r.replaceAll('diameter: 4.5 mm', 'diameter: 4 mm'), caughtBy: ['holes'] },
    { what: 'plates in each other', change: (r) => r.replace('by: (0, 0, lower_t)', 'by: (0, 0, lower_t - 2 mm)').replace(/trim = [^\n]*\n/, ''), caughtBy: ['plates', 'clear'] },
  ],
  checks: [
    madeParts(2),
    about('plates', 'Two plates of 80 x 60 mm, 6 and 5 mm thick, on each other', 'z 0 to 6 and z 6 to 11', (made) => {
      const [a, b] = made.map((q) => q.solid).sort((p, q) => p.min[2] - q.min[2]);
      return { pass: isBox(a, [-40, -30, 0], [40, 30, 6]) && isBox(b, [-40, -30, 6], [40, 30, 11]), actual: `${place(a)}; ${place(b)}` };
    }, { weight: 3, group: 'size' }),
    about('holes', 'A clearance hole for M4 in each corner of both plates', '4 holes of 4.2 to 5 mm, 10 mm from the edges', (made) => {
      const ring = (x: number, y: number, r: number, z: number): V3[] => range(0, 330, 12).map((t): V3 => [x + r * Math.cos((t * Math.PI) / 180), y + r * Math.sin((t * Math.PI) / 180), z]);
      const good = made.reduce((sum, q) => {
        const z = (q.solid.min[2] + q.solid.max[2]) / 2;
        return sum + HOLES.filter(([x, y]) => share(q.solid, ring(x, y, 2.08, z)) === 0 && share(q.solid, ring(x, y, 2.55, z)) === 1).length;
      }, 0);
      return { pass: made.length === 2 && good === 8, actual: `${good} of 8` };
    }, { weight: 3, group: 'holes' }),
    buys([{ what: 'M4 screws', starts: 'M4 x ', has: 'screw', count: 4 }, { what: 'M4 washers', starts: 'M4 washer', has: '', count: 4 }, { what: 'M4 nuts', starts: 'M4 nut', has: '', count: 4 }]),
    about('reach', 'The screws go through the nut, and stick out by 5 mm at most', 'the ends between z = -4 and z = -9', (_made, p) => {
      const screws = p.built.compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'screw' ? p.bodies.filter((b) => b.id === f.id) : []));
      const ends = screws.map((b) => b.min[2]!);
      return { pass: ends.length > 0 && ends.every((z) => z <= -3.95 && z >= -9.05), actual: ends.length > 0 ? `down to z = ${ends.map((z) => z.toFixed(1)).join(', ')}` : 'there are no screws' };
    }, { weight: 3 }),
    clear(),
    goesTogether(),
  ],
};

// ---- A cart ----

const WHEELS = [[-35, 1], [35, 1], [-35, -1], [35, -1]] as const;
const wheelAt = (made: readonly Piece[], x: number, side: number): Piece | undefined => made.find((q) => {
  const z = sizeOf(q.solid);
  return near(z[0], 30, 0.2) && near(z[2], 30, 0.2) && near(z[1], 8, 0.2) && near((q.solid.min[0] + q.solid.max[0]) / 2, x) && Math.sign(q.solid.min[1] + q.solid.max[1]) === side;
});

const cart: Task = {
  id: 'assembly-3-cart',
  category: 'assembly',
  level: 3,
  title: 'Cart with four wheels that turn',
  prompt: `Design a toy cart for 3D printing, whose wheels turn. I want to see them turn in the 3D view.

- The body is a block of 110 x 50 x 16 mm, with the 110 mm along X, centred on x = 0, y = 0. Its bottom is 8 mm above the ground.
- Two round axles of 6 mm go right through the body along Y, at x = -35 mm and x = 35 mm, 15 mm above the ground. They are parts of their own.
- Four equal wheels of 30 mm diameter and 8 mm thickness sit on the ends of the axles, outside the body, and stand on the ground (z = 0). There must be at least 0.5 mm between a wheel and the body.
- All four wheels turn all the way round. It is your choice whether they turn on the axles or with them, but where something turns there must be play, and nothing may collide.`,
  reference: `model("Cart")
param rod = 6 mm
param at = 35 mm
param high = 15 mm
param wide = 50 mm
param thick = 8 mm
param room = 1 mm
body_plane = plane(XY, offset: 8 mm)
body_sketch = sketch(on: body_plane) { outline = rect(center: (0, 0), size: (110 mm, wide)) }
block = extrude(body_sketch, distance: 16 mm)
bores_sketch = sketch(on: XZ) {
  back = circle(center: (-at, high), diameter: rod + sliding)
  front = circle(center: (at, high), diameter: rod + sliding)
}
bores = extrude(bores_sketch, through: true, cut: block)
axle_sketch = sketch(on: XZ) { round = circle(center: (at, high), diameter: rod) }
axle = extrude(axle_sketch, distance: wide + 2 * (thick + room), symmetric: true)
back_axle = move(axle, by: (-2 * at, 0, 0), copy: true)
wheel_sketch = sketch(on: XY) {
  rim = circle(center: (0, 0), diameter: 30 mm)
  bore = circle(center: (0, 0), diameter: rod + tight)
}
wheel = extrude(wheel_sketch, distance: thick)
wheel_2 = place(wheel, face: wheel.bottom, on: block.back, gap: room, axis: wheel.side(bore), around: back_axle.side(round), copy: true)
wheel_3 = place(wheel, face: wheel.bottom, on: block.front, gap: room, axis: wheel.side(bore), around: back_axle.side(round), copy: true)
wheel_4 = place(wheel, face: wheel.bottom, on: block.back, gap: room, axis: wheel.side(bore), around: axle.side(round), copy: true)
wheel_1 = place(wheel, face: wheel.bottom, on: block.front, gap: room, axis: wheel.side(bore), around: axle.side(round))
back_turn = hinge(back_axle, on: block, axis: back_axle.side(round))
front_turn = hinge(axle, on: block, axis: axle.side(round))
fix_1 = attach(wheel, to: axle)
fix_4 = attach(wheel_4, to: axle)
fix_2 = attach(wheel_2, to: back_axle)
fix_3 = attach(wheel_3, to: back_axle)
`,
  traps: [
    { what: 'nothing turns', change: (r) => r.replace(/(back|front)_turn = [^\n]*\n/g, ''), caughtBy: ['turn'] },
    { what: 'one wheel is left behind', change: (r) => r.replace(/fix_4 = [^\n]*\n/, ''), caughtBy: ['turn'] },
    { what: 'wheels in the body', change: (r) => r.replace('room = 1 mm', 'room = -2 mm'), caughtBy: ['beside', 'clear'] },
    { what: 'wheels in the air', change: (r) => r.replace('high = 15 mm', 'high = 17 mm'), caughtBy: ['ground'] },
    { what: 'axles without play', change: (r) => r.replaceAll('rod + sliding', 'rod - 1 mm'), caughtBy: ['clear'] },
  ],
  checks: [
    madeParts(7),
    about('body', 'The body: 110 x 50 x 16 mm, 8 mm above the ground', 'x -55 to 55, y -25 to 25, z 8 to 24', (made) => {
      const [b] = largestFirst(made);
      return { pass: isBox(b, [-55, -25, 8], [55, 25, 24]), actual: place(b) };
    }, { group: 'size' }),
    about('wheels', 'Four wheels of 30 mm, 8 mm thick, at x = -35 and 35 mm', 'one in each corner', (made) => {
      const found = WHEELS.filter(([x, side]) => wheelAt(made, x, side)).length;
      return { pass: found === 4, actual: `${found} of 4` };
    }, { weight: 3 }),
    about('ground', 'All wheels stand on the ground', 'the lowest point of each at z = 0', (made) => {
      const low = WHEELS.flatMap(([x, side]) => wheelAt(made, x, side)?.solid.min[2] ?? []);
      return { pass: low.length === 4 && low.every((z) => near(z, 0)), actual: low.length === 4 ? `z = ${low.map((z) => z.toFixed(1)).join(', ')}` : `${low.length} wheels in place` };
    }),
    about('beside', 'Room between the wheels and the body', 'at least 0.5 mm', (made) => {
      const gaps = WHEELS.flatMap(([x, side]) => {
        const w = wheelAt(made, x, side)?.solid;
        return w ? [side > 0 ? w.min[1] - 25 : -25 - w.max[1]] : [];
      });
      return { pass: gaps.length === 4 && gaps.every((g) => g >= 0.45), actual: gaps.length === 4 ? `${Math.min(...gaps).toFixed(2)} mm at the closest` : `${gaps.length} wheels in place` };
    }),
    about('axles', 'Two axles of 6 mm that reach from wheel to wheel', 'round bars along Y through the body, at z = 15 mm', (made) => {
      const found = [-35, 35].filter((x) => made.some(({ solid: s }) => near((s.min[0] + s.max[0]) / 2, x) && near(sizeOf(s)[0], 6, 0.2) && near((s.min[2] + s.max[2]) / 2, 15) && s.min[1] < -30 && s.max[1] > 30)).length;
      return { pass: found === 2, actual: `${found} of 2` };
    }),
    about('turn', 'Each wheel turns about its axle', 'all four turn when the joints are moved', (made, p) => {
      const poses = stirred(p);
      const turning = WHEELS.filter(([x, side]) => {
        const w = wheelAt(made, x, side);
        const pose = w && poses.get(w.id);
        if (!w || !pose) return false;
        const y = (w.solid.min[1] + w.solid.max[1]) / 2;
        const [hub, rim] = [put(pose, [x, y, 15]), put(pose, [x, y, 30])];
        return Math.hypot(hub[0] - x, hub[1] - y, hub[2] - 15) < 0.1 && Math.hypot(rim[0] - x, rim[2] - 30) > 2;
      }).length;
      return { pass: turning === 4, actual: `${turning} of 4 turn` };
    }, { weight: 4, group: 'structure' }),
    about('round', 'They turn all the way', 'every joint that turns goes 360 degrees or more', (_made, p) => {
      const spans = p.built.mechanism.drives.filter((d) => d.unit === 'angle').map((d) => ((d.to - d.from) * 180) / Math.PI);
      return { pass: spans.length > 0 && spans.every((s) => s >= 359.9), actual: spans.length > 0 ? spans.map((s) => `${s.toFixed(0)} degrees`).join(', ') : 'nothing turns' };
    }, { weight: 1, group: 'structure' }),
    clear(),
    goesTogether(),
  ],
};

// ---- Held out ----

const FIRST: Motion = { kind: 'hinge', along: [0, 0, 1], through: [0, 0, 0] };
const SECOND: Motion = { kind: 'hinge', along: [0, 0, 1], through: [80, 0, 0] };
const armOf = (made: readonly Piece[], k: number): Piece | undefined => [...made].sort((a, b) => a.solid.max[0] - b.solid.max[0])[k];

const link: Task = {
  id: 'assembly-h-two-arms',
  category: 'assembly',
  level: 3,
  heldOut: true,
  title: 'Two arms on a base, one after the other',
  prompt: `Design a small folding arm of three printed parts that lie flat on each other, and that I can fold in the 3D view.

- The base is a plate of 50 x 50 x 6 mm on the ground, centred on x = 0, y = 0. A round pin of 8 mm stands up in its middle.
- The first arm lies above the base, turns on that pin, and reaches along X to a second pin of 8 mm at x = 80 mm, y = 0. This pin belongs to the first arm and also points up.
- The second arm lies above the first one, turns on the second pin, and reaches on along X. It has a hole of 6 mm at x = 140 mm, y = 0.
- Both arms are 16 mm wide or a little more, and 5 mm thick. Draw them stretched out along X.
- Each arm turns by at least 90 degrees to each side. When the first arm turns, the second one goes with it.
- Each hole on a pin is 0.2 to 0.8 mm wider than the pin.`,
  reference: `model("Folding arm")
param pin = 8 mm
param thick = 5 mm
param gap = 0.4 mm
param wide = 18 mm
base_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (50 mm, 50 mm)) }
base = extrude(base_sketch, distance: 6 mm)
pin_1_sketch = sketch(on: base.top) { pin = circle(center: (0, 0), diameter: pin) }
pin_1 = extrude(pin_1_sketch, distance: thick + gap, join: base)
arm_1_plane = plane(XY, offset: 6 mm + gap)
arm_1_sketch = sketch(on: arm_1_plane) {
  outline = slot(center: (40 mm, 0), size: (80 mm + wide, wide))
  bore = circle(center: (0, 0), diameter: pin + loose)
}
arm_1 = extrude(arm_1_sketch, distance: thick)
pin_2_sketch = sketch(on: arm_1.top) { pin = circle(center: (80 mm, 0), diameter: pin) }
pin_2 = extrude(pin_2_sketch, distance: thick + gap, join: arm_1)
arm_2_plane = plane(XY, offset: 6 mm + thick + 2 * gap)
arm_2_sketch = sketch(on: arm_2_plane) {
  outline = slot(center: (110 mm, 0), size: (60 mm + wide, wide))
  bore = circle(center: (80 mm, 0), diameter: pin + loose)
  eye = circle(center: (140 mm, 0), diameter: 6 mm)
}
arm_2 = extrude(arm_2_sketch, distance: thick)
shoulder = hinge(arm_1, on: base, axis: Z, at: (0, 0, 0), from: -100 deg, to: 100 deg)
elbow = hinge(arm_2, on: arm_1, axis: Z, at: (80 mm, 0, 0), from: -100 deg, to: 100 deg)
`,
  traps: [
    { what: 'the second arm stays behind', change: (r) => r.replace('hinge(arm_2, on: arm_1', 'hinge(arm_2, on: base'), caughtBy: ['follows'] },
    { what: 'the arms lie in each other', change: (r) => r.replace('offset: 6 mm + thick + 2 * gap', 'offset: 6 mm + gap'), caughtBy: ['clear'] },
    { what: 'one joint only', change: (r) => r.replace(/elbow = [^\n]*\n/, ''), caughtBy: ['second'] },
    { what: 'bores as tight as the pins', change: (r) => r.replaceAll('pin + loose', 'pin'), caughtBy: ['play'] },
  ],
  checks: [
    madeParts(3),
    about('base', 'The base: 50 x 50 x 6 mm with a pin of 8 mm', 'a plate on the ground and a pin that goes up through the first arm', (made) => {
      const s = made.map((q) => q.solid).find((q) => near(q.min[0], -25) && near(q.max[0], 25) && near(q.min[1], -25) && near(q.max[1], 25) && near(q.min[2], 0));
      const pin = s !== undefined && s.has([3.6, 0.1, 9]) && s.has([-3.6, 0.1, 9]) && !s.has([4.4, 0.1, 9]) && !s.has([0.1, 4.4, 9]);
      return { pass: s !== undefined && pin && s.has([20, 20, 5.7]) && !s.has([20, 20, 6.3]), actual: s ? (pin ? 'a plate with a pin' : 'a plate without that pin') : 'no such plate' };
    }),
    about('play', 'Each bore is 0.2 to 0.8 mm wider than its pin', 'bores of 8.2 to 8.8 mm on both pins', (made) => {
      const widths = [[armOf(made, 1), 0], [armOf(made, 2), 80]].map(([q, x]) => {
        const s = (q as Piece | undefined)?.solid;
        if (!s) return 0;
        const z = (q as Piece).solid.min[2] + 2.5;
        const [a, b] = [reach(s, [x as number, 0.05, z], [0, 1, 0], 12, 0.01), reach(s, [x as number, -0.05, z], [0, -1, 0], 12, 0.01)];
        return a === null || b === null ? 0 : a + b + 0.1;
      });
      return { pass: widths.every((w) => w >= 8.15 && w <= 8.85), actual: widths.map((w) => `${w.toFixed(2)} mm`).join(', ') };
    }),
    about('eye', 'The second arm ends in a hole of 6 mm at x = 140 mm', 'a hole there, with material round it', (made) => {
      const s = armOf(made, 2)?.solid;
      if (!s) return { pass: false, actual: 'there is no second arm' };
      const z = s.min[2] + 2.5;
      const ring = (r: number): V3[] => range(0, 330, 12).map((t): V3 => [140 + r * Math.cos((t * Math.PI) / 180), r * Math.sin((t * Math.PI) / 180), z]);
      return { pass: share(s, ring(2.85)) === 0 && share(s, ring(3.2)) === 1, actual: share(s, ring(2.85)) === 0 ? 'open there' : 'no hole there' };
    }, { group: 'holes' }),
    moves('first', 'The first arm turns on the base, 90 degrees to each side', FIRST, Math.PI),
    moves('second', 'The second arm turns on the first one, 90 degrees to each side', SECOND, Math.PI),
    about('follows', 'When the first arm turns, the second goes with it', 'its end goes from x = 140 to y = 140', (made, p) => {
      const q = armOf(made, 2);
      const good = q !== undefined && [140, -140].some((y) => carries(p, FIRST, Math.PI / 2, q.id, [140, 0, 14], [0, y, 14]));
      return { pass: good, actual: good ? 'it goes with it' : 'it does not' };
    }, { weight: 4, group: 'structure' }),
    clear(),
    goesTogether(),
  ],
};

export const ASSEMBLY_TASKS: readonly Task[] = [drawer, plates, cart, link];
