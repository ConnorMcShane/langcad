// Photo or hand sketch to CAD. A photo gives few sizes and a sketch is not to scale, as people really send them. The pictures are made
// by src/run/make-pictures.mts, so what is right is known. These tasks are on trial: they run by name (--task) or with --trial, and do
// not count in the score of a run yet.

import { boxSize, follows, fullyHeld, oneSolid, params, probe, round, sameShape, volume } from '../checks';
import { barAlongX, block, fit, range, reach, screwHoles, share } from '../fit';
import type { Solid, V3 } from '../solid';
import type { Task } from '../task';

// ---- A pipe on a wall ----

const PIPE = 16;
const PIPE_Z = 40;
/** The gap between wall and pipe can only be judged from the photo: 16 mm there. The bracket is tested at the gap it was made for. */
const GAPS = range(2, 60, 117);
const across = (s: Solid): readonly [number, number] => [s.min[0] + 0.3, s.max[0] - 0.3];
const under = (s: Solid, y: number): number => share(s, range(across(s)[0] + 1, across(s)[1] - 1, 5).flatMap((x) => range(215, 325, 9).map((t): V3 => [x, y + (PIPE + 2.5) * Math.cos((t * Math.PI) / 180), PIPE_Z + (PIPE + 2.5) * Math.sin((t * Math.PI) / 180)])));
const clear = (s: Solid, y: number, up = 0): boolean => share(s, barAlongX(y, PIPE_Z + up, PIPE - 0.1, across(s))) === 0;
const bestGap = (s: Solid): number | undefined => GAPS.map((g) => ({ g, u: clear(s, -(g + PIPE)) ? under(s, -(g + PIPE)) : -1 })).filter((x) => x.u >= 0).sort((a, b) => b.u - a.u)[0]?.g;

const pipe: Task = {
  id: 'rough-1-pipe-bracket',
  category: 'rough',
  level: 2,
  title: 'Bracket for a pipe, from a photo',
  drawing: 'photo-pipe.png',
  prompt: `I took this photo of a pipe in my garage, looking along the wall. The wall is on the right. The pipe is 32 mm in diameter. I did not measure how far it is from the wall, so judge that from the photo.

Design a bracket that I can 3D print and screw to the wall, so that the pipe rests in it. The pipe is laid in from above, and must not roll off to the front: at the front the bracket must come up to about the middle of the pipe. Use two screws of 4 mm that go straight into the wall, and leave room to reach them with a screwdriver while the pipe is in place.

So that it fits my other parts, place it like this: the wall is the plane y = 0 and the room is at negative y. The pipe runs from left to right (along x), with its middle line 40 mm above z = 0. The bracket is centred on x = 0 and is 20 to 40 mm wide.`,
  reference: `model("Pipe bracket")
param pipe = 32 mm
param gap = 16 mm
param play = 0.5 mm
param r = pipe / 2 + play
param middle = -(gap + pipe / 2)
side = sketch(on: YZ) {
  outline = path((0, -12 mm), (0, 92 mm), (-5 mm, 92 mm), (-5 mm, 40 mm), (middle + r, 40 mm), arc(to: (middle - r, 40 mm), center: (middle, 40 mm), turn: cw), (middle - r - 6 mm, 40 mm), (middle - r - 6 mm, 17 mm), (-5 mm, 17 mm), (-5 mm, -12 mm))
}
bracket = extrude(side, distance: 24 mm, symmetric: true)
spots = sketch(on: XZ) {
  a = point((0, 80 mm))
  b = point((0, 0))
}
screws = extrude(spots_round, distance: 10 mm, symmetric: true, cut: bracket)
`.replace('spots = sketch(on: XZ) {\n  a = point((0, 80 mm))\n  b = point((0, 0))\n}', 'spots_round = sketch(on: XZ) {\n  a = circle(center: (0, 80 mm), diameter: 4.5 mm)\n  b = circle(center: (0, 0), diameter: 4.5 mm)\n}'),
  traps: [
    { what: 'pipe too close to the wall', change: (r) => r.replace('gap = 16 mm', 'gap = 30 mm'), caughtBy: ['gap'] },
    { what: 'pipe hole as if 32 mm were the radius', change: (r) => r.replace('r = pipe / 2 + play', 'r = pipe / 2 - 3 mm'), caughtBy: ['fits'] },
    { what: 'screw behind the pipe', change: (r) => r.replace('(0, 80 mm)', '(0, 44 mm)'), caughtBy: ['screws'] },
    { what: 'nothing in front of the pipe', change: (r) => r.replace(/\(middle - r - 6 mm, 40 mm\), \(middle - r - 6 mm, 17 mm\)/, '(middle - r - 6 mm, 19 mm), (middle - r - 6 mm, 17 mm)').replace('arc(to: (middle - r, 40 mm), center: (middle, 40 mm), turn: cw)', '(middle, 23.4 mm)'), caughtBy: ['front'] },
  ],
  checks: [
    oneSolid(),
    fit('wall', 'Lies flat against the wall', 'the back at y = 0, with at least 4 cm2 on the wall', (s) => {
      const area = share(s, block([s.min[0], -0.3, s.min[2]], [s.max[0], -0.3, s.max[2]], 25)) * (s.max[0] - s.min[0]) * (s.max[2] - s.min[2]);
      return { pass: Math.abs(s.max[1]) < 0.05 && area >= 400, actual: `the back is at y = ${s.max[1].toFixed(2)}, ${(area / 100).toFixed(1)} cm2 on the wall` };
    }),
    fit('fits', 'The pipe fits, and the bracket carries it', 'room for a 32 mm pipe, with the bracket right under it', (s) => {
      const g = bestGap(s);
      if (g === undefined) return { pass: false, actual: 'no room for the pipe there' };
      const u = under(s, -(g + PIPE));
      return { pass: u >= 0.75, actual: `with a gap of ${g.toFixed(1)} mm the pipe has room, and ${Math.round(u * 100)}% of its underside is carried` };
    }, { weight: 3 }),
    fit('gap', 'The gap to the wall agrees with the photo (16 mm)', '11 to 21 mm', (s) => {
      const g = bestGap(s);
      return { pass: g !== undefined && g >= 11 && g <= 21, actual: g === undefined ? 'no room for the pipe' : `${g.toFixed(1)} mm` };
    }, { weight: 2 }),
    fit('above', 'The pipe can be laid in from above', 'the way up is free', (s) => {
      const g = bestGap(s);
      const free = g !== undefined && [6, 12, 20, 30, 45, 60].every((up) => clear(s, -(g + PIPE), up));
      return { pass: free, actual: free ? 'free' : 'something is in the way' };
    }),
    fit('front', 'Does not roll off to the front', 'material in front of the pipe, up to about its middle', (s) => {
      const g = bestGap(s);
      const top = g === undefined ? 0 : share(s, range(-3, 3, 3).flatMap((x) => range(PIPE_Z - 10, PIPE_Z - 4, 4).map((z): V3 => [x, -(g + PIPE) - Math.sqrt(PIPE * PIPE - (PIPE_Z - z) ** 2) - 2.5, z])));
      return { pass: top >= 0.75, actual: `${Math.round(top * 100)}% of the places in front of the pipe have material` };
    }),
    fit('screws', 'Two screws reach the wall beside the pipe', 'two holes of 4 to 5.5 mm along y, open to the front, not behind the pipe', (s, p) => {
      const count = screwHoles(s, p, [4, 5.5], 7, ([, , z]) => Math.abs(z - PIPE_Z) > PIPE + 3.5);
      return { pass: count >= 2, actual: `${count} such hole${count === 1 ? '' : 's'}` };
    }, { group: 'holes', weight: 3 }),
    fit('width', 'Centred, and 20 to 40 mm wide', 'x from -w/2 to w/2, w from 20 to 40 mm', (s) => ({ pass: Math.abs(s.min[0] + s.max[0]) < 0.1 && s.size[0] > 19.9 && s.size[0] < 40.1, actual: `x ${s.min[0].toFixed(1)} to ${s.max[0].toFixed(1)}` }), { group: 'size', weight: 1 }),
    fullyHeld(),
  ],
};

// ---- A charger on a desk ----

const charger: Task = {
  id: 'rough-2-charger-tray',
  category: 'rough',
  level: 2,
  title: 'Tray for a laptop charger, from a photo',
  drawing: 'photo-charger.png',
  prompt: `This is the charger of my laptop. Its body is 120 mm long, without the cables. I have no other sizes, so work out the width and the height from the photo.

Design a tray that I can 3D print to hold it: a closed floor, and walls all round that come up to about half the height of the charger. The charger must go in from above and fit without much play: 1 to 3 mm in all is good. At each short side the cable must be able to stay in the charger, so leave an opening in the middle of that wall that is open at the top.

Lay the tray flat on the ground, centred on the origin, with the long side from left to right.`,
  reference: `model("Charger tray")
param length = 120 mm
param width = 60 mm
param tall = 36 mm
param play = 1.5 mm
param wall = 3 mm
outer = sketch(on: XY) { outline = rect(center: (0, 0), size: (length + play + 2 * wall, width + play + 2 * wall)) }
tray = extrude(outer, distance: wall + tall / 2)
inner = sketch(on: tray.top) { room = rect(center: (0, 0), size: (length + play, width + play)) }
pocket = extrude(inner, distance: tall / 2, cut: tray)
ends = sketch(on: tray.top) { opening = rect(center: (0, 0), size: (length + 40 mm, 14 mm)) }
cables = extrude(ends, distance: tall / 2, cut: tray)
`,
  traps: [
    { what: 'as wide as it is tall', change: (r) => r.replace('width = 60 mm', 'width = 36 mm'), caughtBy: ['pocket-width'] },
    { what: 'no play', change: (r) => r.replace('play = 1.5 mm', 'play = -0.5 mm'), caughtBy: ['pocket-length'] },
    { what: 'openings too narrow for the cable', change: (r) => r.replace('size: (length + 40 mm, 14 mm)', 'size: (length + 40 mm, 4 mm)'), caughtBy: ['cables'] },
    { what: 'walls as high as the charger', change: (r) => r.replace('distance: wall + tall / 2', 'distance: wall + tall').replaceAll('distance: tall / 2', 'distance: tall'), caughtBy: ['height'] },
  ],
  checks: (() => {
    const floor = (s: Solid): number => {
      const d = reach(s, [30, 15, s.max[2] + 1], [0, 0, -1]);
      return d === null ? NaN : s.max[2] + 1 - d;
    };
    const room = (s: Solid, k: 0 | 1): number | null => {
      const z = floor(s) + 6;
      const from: V3 = k === 0 ? [0, 20, z] : [40, 0, z];
      const dir = (sign: 1 | -1): V3 => (k === 0 ? [sign, 0, 0] : [0, sign, 0]);
      const [a, b] = [reach(s, from, dir(1)), reach(s, from, dir(-1))];
      return a === null || b === null || a === 0 ? null : a + b;
    };
    const pocket = (id: string, k: 0 | 1, low: number, high: number, label: string): ReturnType<typeof fit> =>
      fit(id, label, `${low} to ${high} mm inside`, (s) => {
        const w = room(s, k);
        return { pass: w !== null && w >= low - 0.15 && w <= high + 0.15, actual: w === null ? 'no walls on both sides' : `${w.toFixed(1)} mm` };
      }, { weight: 3 });
    return [
      oneSolid(),
      pocket('pocket-length', 0, 120.4, 125, 'Long enough for the charger'),
      pocket('pocket-width', 1, 56, 68, 'As wide as the charger on the photo (60 mm)'),
      fit('floor', 'A closed floor of at least 1 mm', 'material under the whole charger', (s) => {
        const all = share(s, range(-50, 50, 9).flatMap((x) => range(-22, 22, 7).map((y): V3 => [x, y, s.min[2] + 0.5])));
        return { pass: all > 0.99 && floor(s) - s.min[2] >= 0.95, actual: `${Math.round(all * 100)}% closed, ${(floor(s) - s.min[2]).toFixed(1)} mm thick` };
      }),
      fit('height', 'Walls to about half the height of the charger (18 mm)', '13 to 24 mm above the floor', (s) => ({ pass: s.max[2] - floor(s) >= 13 && s.max[2] - floor(s) <= 24, actual: `${(s.max[2] - floor(s)).toFixed(1)} mm` })),
      fit('cables', 'An opening for the cable in the middle of both short walls', 'at least 7 mm wide, open at the top', (s) => {
        const ends = [-1, 1].filter((side) => share(s, range(56, s.max[0] + 1, 12).flatMap((x) => [-3.5, 0, 3.5].flatMap((y) => range(Math.min(floor(s) + 13, s.max[2] - 1), s.max[2] + 1, 5).map((z): V3 => [side * x, y, z])))) === 0);
        return { pass: ends.length === 2, actual: `${ends.length} of 2 open` };
      }, { weight: 3 }),
      fit('place', 'On the ground, centred, long side from left to right', 'z from 0, centred on x and y', (s) => ({ pass: Math.abs(s.min[2]) < 0.05 && Math.abs(s.min[0] + s.max[0]) < 0.2 && Math.abs(s.min[1] + s.max[1]) < 0.2 && s.size[0] > s.size[1], actual: `x ${s.min[0].toFixed(1)} to ${s.max[0].toFixed(1)}, y ${s.min[1].toFixed(1)} to ${s.max[1].toFixed(1)}, z from ${s.min[2].toFixed(1)}` }), { group: 'size', weight: 1 }),
      fullyHeld(),
    ];
  })(),
};

// ---- A shelf bracket, sketched with all its sizes ----

const shelf: Task = {
  id: 'rough-3-sketch-bracket',
  category: 'rough',
  level: 1,
  title: 'Shelf bracket, from a hand sketch',
  drawing: 'sketch-bracket.png',
  prompt: `I drew this bracket by hand. The proportions of my drawing are not right, but the numbers are, in millimetres. Model the part by the numbers.

The big drawing shows it from the front: put the long arm on the ground and the short arm upright at the left, as drawn. The small drawings show each arm from its outside: all holes are in the middle of the width.

Use params with exactly these names: length, height, width, thickness. When one of them changes, the part must follow. The holes keep their distances from the outer corner, as I wrote them, and the rib keeps its size.`,
  reference: `model("Shelf bracket")
param length = 90 mm
param height = 65 mm
param width = 24 mm
param thickness = 5 mm
side = sketch(on: XZ) { outline = path((0, 0), (length, 0), (length, thickness), (thickness, thickness), (thickness, height), (0, height)) }
bracket = extrude(side, distance: width, symmetric: true)
rib_side = sketch(on: XZ) { outline = path((thickness - 1 mm, thickness - 1 mm), (thickness + 26 mm, thickness - 1 mm), (thickness + 25 mm, thickness), (thickness, thickness + 25 mm), (thickness - 1 mm, thickness + 25 mm)) }
rib = extrude(rib_side, distance: 4 mm, symmetric: true, join: bracket)
floor_spots = sketch(on: XY) {
  a = circle(center: (45 mm, 0), diameter: 5 mm)
  b = circle(center: (75 mm, 0), diameter: 5 mm)
}
floor_holes = extrude(floor_spots, distance: thickness, cut: bracket)
wall_spots = sketch(on: YZ) { a = circle(center: (0, 50 mm), diameter: 5 mm) }
wall_hole = extrude(wall_spots, distance: thickness, cut: bracket)
`.replace('(thickness + 26 mm, thickness - 1 mm), ', '(thickness + 25 mm, thickness - 1 mm), '),
  traps: [
    { what: 'measured from the drawing', change: (r) => r.replace('height = 65 mm', 'height = 90 mm'), caughtBy: ['size', 'params'] },
    { what: 'no rib', change: (r) => r.replaceAll('+ 25 mm', '+ 0.5 mm'), caughtBy: ['rib'] },
    { what: 'hole from the wrong end', change: (r) => r.replace('(45 mm, 0)', '(30 mm, 0)'), caughtBy: ['floor-holes'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('floor-holes', 'Two 5 mm holes in the long arm', { diameter: 5, along: 'Z', at: [[45, 0], [75, 0]] }),
    round('wall-hole', 'One 5 mm hole in the short arm', { diameter: 5, along: 'X', at: [[0, 50]] }),
    probe('rib', 'A rib of 25 x 25 mm, 4 mm thick, in the middle', { weight: 2, solid: [[16, 0, 16], [28, 0, 6], [6, 0, 28], [12, 1.7, 12]], free: [[19, 0, 19], [12, 2.4, 12], [12, -2.4, 12]] }),
    params({ length: 90, height: 65, width: 24, thickness: 5 }),
    fullyHeld(),
    follows('follows-size', 'Follows all four params', { length: '110 mm', height: '80 mm', width: '30 mm', thickness: '6 mm' }),
  ],
};

// ---- A hook for a desk, sketched with a few sizes ----

const hook: Task = {
  id: 'rough-4-sketch-hook',
  category: 'rough',
  level: 3,
  title: 'Headphone hook for a desk, from a hand sketch',
  drawing: 'sketch-hook.png',
  prompt: `This is my idea for a hook for my headphones. It slides onto the edge of my desk from the side and needs no screws. I only wrote down the sizes that matter to me, in millimetres. Choose the rest so that it looks like the sketch and is strong enough to print.

Place it as in the sketch, seen from the front: the top of the desk is z = 0, the edge of the desk is x = 0, and the desk is at negative x. The hook hangs in front of the edge, at positive x. Centre its width on y = 0. The desk must slide in with 0.2 to 1 mm of play.`,
  reference: `model("Headphone hook")
param desk = 25 mm
param play = 0.5 mm
param t = 5 mm
param grip = 40 mm
param width = 30 mm
param arm = 45 mm
param low = -(desk + play + t + 35 mm)
side = sketch(on: XZ) {
  outline = path((-grip, 0), (0, 0), (0, -(desk + play)), (-grip, -(desk + play)), (-grip, -(desk + play + t)), (0, -(desk + play + t)), (0, low - t), (arm + t, low - t), (arm + t, low + 15 mm), (arm, low + 15 mm), (arm, low), (t, low), (t, t), (-grip, t))
}
hook = extrude(side, distance: width, symmetric: true)
`,
  traps: [
    { what: 'made for a thinner desk', change: (r) => r.replace('desk = 25 mm', 'desk = 20 mm'), caughtBy: ['desk'] },
    { what: 'no tip', change: (r) => r.replaceAll('low + 15 mm', 'low + 1 mm'), caughtBy: ['tip'] },
    { what: 'short grip', change: (r) => r.replace('grip = 40 mm', 'grip = 15 mm'), caughtBy: ['grip'] },
  ],
  checks: (() => {
    const y = (s: Solid): number[] => range(s.min[1] + 1, s.max[1] - 1, 3);
    const jaws = (s: Solid, x: number): { up: number | null; down: number | null } => ({ up: reach(s, [x, 0, -12.5], [0, 0, 1], 60), down: reach(s, [x, 0, -12.5], [0, 0, -1], 60) });
    /** The highest material at x, below the desk. */
    const top = (s: Solid, x: number): number | null => {
      const d = reach(s, [x, 0, -26], [0, 0, -1], 150);
      return d === null || d === 0 ? null : -26 - d;
    };
    const floor = (s: Solid): number | null => {
      const all = range(12, 30, 7).map((x) => top(s, x));
      return all.some((h) => h === null) ? null : [...(all as number[])].sort((a, b) => a - b)[3]!;
    };
    return [
      oneSolid(),
      fit('desk', 'A 25 mm desk slides in', 'free from z = -25 to 0, with 0.2 to 1 mm of play', (s) => {
        const free = share(s, range(s.min[0] - 1, -0.1, 12).flatMap((x) => y(s).flatMap((v) => range(-24.9, -0.1, 9).map((z): V3 => [x, v, z])))) === 0;
        const j = jaws(s, -8);
        const gap = j.up === null || j.down === null ? null : j.up + j.down;
        return { pass: free && gap !== null && gap >= 25.1 && gap <= 26.15, actual: gap === null ? 'no jaw above and below the desk' : `${gap.toFixed(1)} mm between the jaws${free ? '' : ', and something is in the way'}` };
      }, { weight: 4 }),
      fit('grip', 'Holds 40 mm of the desk, above and below', 'both jaws reach at least to x = -36, and not past -46', (s) => {
        const far = [-1, 1].map((d) => range(-60, -1, 119).find((x) => (d > 0 ? jaws(s, x).up : jaws(s, x).down) !== null) ?? 0);
        return { pass: far.every((x) => x <= -35.5 && x >= -46), actual: `the jaws reach to x = ${far.map((x) => x.toFixed(1)).join(' and ')}` };
      }),
      fit('width', '30 mm wide, centred', 'y from -15 to 15', (s) => ({ pass: Math.abs(s.min[1] + 15) < 0.1 && Math.abs(s.max[1] - 15) < 0.1, actual: `y ${s.min[1].toFixed(1)} to ${s.max[1].toFixed(1)}` }), { group: 'size' }),
      fit('hook', 'An arm that carries the headphones below the desk', 'a floor from x = 12 to 30, 15 to 90 mm under the desk', (s) => {
        const f = floor(s);
        return { pass: f !== null && f <= -40 && f >= -115, actual: f === null ? 'no arm there' : `the arm is at z = ${f.toFixed(1)}` };
      }, { weight: 3 }),
      fit('tip', 'A tip that keeps them from sliding off', '8 to 30 mm above the arm, at the end', (s) => {
        const f = floor(s);
        const tips = range(32, 80, 97).flatMap((x) => top(s, x) ?? []);
        const high = f === null || tips.length === 0 ? 0 : Math.max(...tips) - f;
        return { pass: high >= 8 && high <= 30, actual: `the end is ${high.toFixed(1)} mm higher than the arm` };
      }, { weight: 3 }),
      fit('strong', 'Nowhere thinner than 3 mm', 'jaws, back and arm at least 3 mm thick', (s) => {
        const j = jaws(s, -8);
        const thick = (from: V3, dir: V3): number => range(0, 40, 401).find((d) => !s.has([from[0] + dir[0] * d, from[1] + dir[1] * d, from[2] + dir[2] * d])) ?? 40;
        const f = floor(s);
        const back = reach(s, [-1, 0, -12.5], [1, 0, 0], 30);
        const all = [j.up === null ? 0 : thick([-8, 0, -12.4 + j.up], [0, 0, 1]), j.down === null ? 0 : thick([-8, 0, -12.6 - j.down], [0, 0, -1]), back === null ? 0 : thick([-0.9 + back, 0, -12.5], [1, 0, 0]), f === null ? 0 : thick([20, 0, f - 0.2], [0, 0, -1])];
        return { pass: all.every((x) => x >= 2.7), actual: `${all.map((x) => x.toFixed(1)).join(', ')} mm` };
      }),
      fullyHeld(),
    ];
  })(),
};

// ---- Held out ----

const block3: Task = {
  id: 'rough-h-pen-block',
  category: 'rough',
  level: 1,
  heldOut: true,
  title: 'Pen block, from a hand sketch',
  drawing: 'sketch-pens.png',
  prompt: `A quick sketch of a block for my pens, from the front and from above. It is not to scale, but the numbers are right, in millimetres. Model the part by the numbers.

Stand it on the ground with the long side from left to right. The front, with the sloped edge, faces you (negative y).

Use params with exactly these names: length, depth, height. When one of them changes, the part must follow: the holes stay in the middle, 28 mm apart, and keep their depth from the top.`,
  reference: `model("Pen block")
param length = 90 mm
param depth = 40 mm
param height = 45 mm
base = sketch(on: XY) { outline = rect(center: (0, 0), size: (length, depth)) }
block = extrude(base, distance: height)
marks = sketch(on: block.top) { holes = grid(circle(diameter: 14 mm), center: (0, 0), count: (3, 1), spacing: (28 mm, 0)) }
pens = extrude(marks, distance: 35 mm, cut: block)
slope = chamfer(edge(block.top, block.front), distance: 8 mm)
`,
  traps: [
    { what: 'holes right through', change: (r) => r.replace('distance: 35 mm', 'distance: 45 mm'), caughtBy: ['depth', 'volume'] },
    { what: 'slope at the back', change: (r) => r.replace('block.front', 'block.back'), caughtBy: ['slope'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('holes', 'Three 14 mm holes, 28 mm apart', { diameter: 14, along: 'Z', at: [[-28, 0], [0, 0], [28, 0]] }),
    probe('depth', '35 mm deep', { weight: 2, free: [[-28, 0, 10.6], [0, 0, 10.6], [28, 0, 10.6]], solid: [[-28, 0, 9.4], [0, 0, 9.4], [28, 0, 9.4]] }),
    probe('slope', 'A sloped edge of 8 x 8 mm at the front', { weight: 2, free: [[0, -19, 40], [40, -14, 44.5], [-40, -17, 42.5]], solid: [[0, -19, 35], [40, -11, 44.5], [0, 19, 44]] }),
    params({ length: 90, depth: 40, height: 45 }),
    fullyHeld(),
    follows('follows-size', 'Follows all three params', { length: '110 mm', depth: '50 mm', height: '55 mm' }),
  ],
};

export const ROUGH_TASKS: readonly Task[] = [pipe, charger, shelf, hook, block3];
