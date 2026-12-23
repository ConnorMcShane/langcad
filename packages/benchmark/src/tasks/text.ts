// Text to CAD: the whole part is in the words.

import { boxSize, follows, fullyHeld, oneSolid, params, probe, round, sameShape, uses, volume } from '../checks';
import type { Task } from '../task';

const bracket: Task = {
  id: 'text-1-wall-bracket',
  category: 'text',
  level: 1,
  title: 'L-shaped wall bracket',
  prompt: `Design an L-shaped wall bracket.

- The base plate lies flat on the ground. It is 80 mm wide from left to right and 50 mm deep from front to back.
- At the back edge of the base a vertical plate stands up over the full width. Its top is 60 mm above the ground. The back of the vertical plate is flush with the back edge of the base.
- Both plates are 5 mm thick.
- The base has two 6.5 mm holes straight through it. They are 50 mm apart, centred on the width, and 20 mm from the front edge.
- The vertical plate has two 5.5 mm holes straight through it, also 50 mm apart and centred on the width, 45 mm above the ground.
- The inside corner where the two plates meet has a 6 mm fillet over the full width. Nothing else is rounded.

Use params with exactly these names: width, depth, height, thickness, hole_spacing. When one of them changes, the part must follow: the holes stay centred on the width, and their distances from the front edge and from the ground stay the same.`,
  reference: `model("Wall bracket")
param width = 80 mm
param depth = 50 mm
param height = 60 mm
param thickness = 5 mm
param hole_spacing = 50 mm
side_view = sketch(on: YZ) {
  outline = path((0, 0), (depth, 0), (depth, height), (depth - thickness, height), (depth - thickness, thickness), (0, thickness))
}
bracket = extrude(side_view, distance: width, symmetric: true)
base_marks = sketch(on: bracket.side(outline_5)) {
  left = point((-hole_spacing / 2, 20 mm))
  right = point((hole_spacing / 2, 20 mm))
}
base_holes = hole(base_marks, diameter: 6.5 mm, through: true)
wall_marks = sketch(on: bracket.side(outline_4)) {
  left = point((-hole_spacing / 2, 45 mm))
  right = point((hole_spacing / 2, 45 mm))
}
wall_holes = hole(wall_marks, diameter: 5.5 mm, through: true)
corner = fillet(edge(bracket.side(outline_4), bracket.side(outline_5)), radius: 6 mm)
`,
  traps: [
    { what: 'a solid block', change: (r) => r.replace(', (depth - thickness, height), (depth - thickness, thickness), (0, thickness))', ', (depth - thickness, height), (depth - thickness, height - thickness), (0, height - thickness))').replace('fillet(edge(bracket.side(outline_4), bracket.side(outline_5)), radius: 6 mm)', 'chamfer(edges(bracket, parallel: Z, furthest: +Y), distance: 0.1 mm)'), caughtBy: ['shape', 'volume'] },
    { what: 'base holes 2 mm off', change: (r) => r.replaceAll('20 mm))', '22 mm))'), caughtBy: ['base-holes'] },
    { what: 'width typed in for the holes', change: (r) => r.replaceAll('hole_spacing / 2', '25 mm'), caughtBy: ['follows-width'] },
    { what: 'no fillet', change: (r) => r.replace(/corner = .*\n/, ''), caughtBy: ['fillet', 'fillet-step'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('base-holes', 'Two 6.5 mm holes in the base', { diameter: 6.5, along: 'Z', at: [[-25, 20], [25, 20]] }),
    round('wall-holes', 'Two 5.5 mm holes in the wall', { diameter: 5.5, along: 'Y', at: [[-25, 45], [25, 45]] }),
    probe('fillet', 'A 6 mm fillet in the inside corner', { solid: [[0, 44, 6], [38, 44, 6]], free: [[0, 42, 8], [-38, 42, 8]] }),
    uses('fillet-step', 'The rounding is a fillet step', ['fillet']),
    params({ width: 80, depth: 50, height: 60, thickness: 5, hole_spacing: 50 }),
    fullyHeld(),
    follows('follows-width', 'Follows width and hole_spacing', { width: '110 mm', hole_spacing: '70 mm' }),
    follows('follows-thickness', 'Follows thickness, height and depth', { thickness: '8 mm', height: '75 mm', depth: '64 mm' }),
  ],
};

const housing: Task = {
  id: 'text-2-bearing-housing',
  category: 'text',
  level: 2,
  title: 'Flanged bearing housing',
  prompt: `Design a flanged bearing housing. It is round, stands on the ground on its flange, and its axis is vertical through the origin.

- Flange: 90 mm diameter, 8 mm thick.
- Boss: 52 mm diameter, in the middle of the flange. Its top is 40 mm above the ground.
- A 30 mm bore goes all the way through along the axis.
- A bearing seat of 40 mm diameter is cut 12 mm deep into the top of the boss, around the bore.
- Six bolt holes of 6.6 mm go through the flange, evenly spaced on a 72 mm bolt circle. The first one is on the +X axis. Each has a counterbore for the screw head from the top of the flange, 11 mm in diameter and 4 mm deep.
- A 3 mm fillet joins the boss to the top of the flange, all the way round.
- The outer top edge of the boss has a 1 mm chamfer.

Use params with exactly these names: flange_diameter, bolt_circle, bolt_count, bore, height. When one of them changes, the part must follow. The seat stays 12 mm deep from the top.`,
  reference: `model("Bearing housing")
param flange_diameter = 90 mm
param bolt_circle = 72 mm
param bolt_count = 6
param bore = 30 mm
param height = 40 mm
param flange_thickness = 8 mm
flange_sketch = sketch(on: XY) { rim = circle((0, 0), diameter: flange_diameter) }
flange = extrude(flange_sketch, distance: flange_thickness)
boss_sketch = sketch(on: flange.top) { wall = circle((0, 0), diameter: 52 mm) }
boss = extrude(boss_sketch, distance: height - flange_thickness, join: flange)
bore_mark = sketch(on: boss.top) { middle = point((0, 0)) }
bore_hole = hole(bore_mark, diameter: bore, through: true, counterbore: (40 mm, 12 mm))
bolt_marks = sketch(on: flange.top) { marks = ring(point(), center: (0, 0), diameter: bolt_circle, count: bolt_count) }
bolts = hole(bolt_marks, diameter: 6.6 mm, through: true, counterbore: (11 mm, 4 mm))
foot = fillet(edge(flange.top, boss.side(wall)), radius: 3 mm)
rim_edge = chamfer(edge(boss.top, boss.side(wall)), distance: 1 mm)
`,
  traps: [
    { what: 'five bolts', change: (r) => r.replace('bolt_count = 6', 'bolt_count = 5'), caughtBy: ['bolts', 'params'] },
    { what: 'turned by half a step', change: (r) => r.replace('count: bolt_count)', 'count: bolt_count, start: 30 deg)'), caughtBy: ['bolts'] },
    { what: 'seat too shallow', change: (r) => r.replace('(40 mm, 12 mm)', '(40 mm, 8 mm)'), caughtBy: ['seat'] },
    { what: 'no chamfer', change: (r) => r.replace(/rim_edge = .*\n/, ''), caughtBy: ['chamfer-step'] },
    { what: 'bolt count typed in', change: (r) => r.replace('count: bolt_count)', 'count: 6)'), caughtBy: ['follows-bolts'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('bolts', 'Six 6.6 mm bolt holes, the first on +X', { diameter: 6.6, along: 'Z', at: [0, 60, 120, 180, 240, 300].map((a) => [36 * Math.cos((a * Math.PI) / 180), 36 * Math.sin((a * Math.PI) / 180)] as const) }),
    probe('counterbores', 'Counterbores 11 mm wide and 4 mm deep', { group: 'holes', free: [[36 + 4.8, 0, 7.5], [36 + 4.8, 0, 4.4]], solid: [[36 + 4.8, 0, 3.6]] }),
    round('bore', 'A 30 mm bore on the axis', { diameter: 30, along: 'Z', at: [[0, 0]], weight: 1 }),
    round('seat-size', 'A 40 mm bearing seat on the axis', { diameter: 40, along: 'Z', at: [[0, 0]], weight: 1 }),
    probe('seat', 'The seat is 12 mm deep', { group: 'holes', free: [[17.5, 0, 28.4]], solid: [[17.5, 0, 27.6], [23, 0, 34]] }),
    uses('fillet-step', 'The foot is rounded with a fillet step', ['fillet']),
    uses('chamfer-step', 'The rim is bevelled with a chamfer step', ['chamfer']),
    uses('repeat', 'The bolt holes are one repeat, not six copies', ['ring', 'circular_pattern']),
    params({ flange_diameter: 90, bolt_circle: 72, bolt_count: 6, bore: 30, height: 40 }),
    fullyHeld(),
    follows('follows-bolts', 'Follows bolt_count, bolt_circle and flange_diameter', { bolt_count: '8', bolt_circle: '84 mm', flange_diameter: '104 mm' }),
    follows('follows-height', 'Follows height and bore', { height: '55 mm', bore: '26 mm' }),
  ],
};

const enclosure: Task = {
  id: 'text-3-enclosure',
  category: 'text',
  level: 3,
  title: 'Electronics enclosure',
  prompt: `Design the lower half of an electronics enclosure: an open box without a lid. The box stands on the ground, and the middle of its footprint is at the origin.

- Outside: 110 mm long from left to right, 70 mm wide from front to back, 32 mm high. The four upright outer corners are rounded with an 8 mm radius.
- The top is open. The walls and the floor are 2.5 mm thick everywhere, also around the corners.
- Four round standoffs for a circuit board stand on the floor inside. They are 8 mm in diameter and 6 mm high above the inner floor. Their centres form a 90 mm by 50 mm rectangle in the middle of the box.
- Each standoff has a 3 mm hole from its top, 5 mm deep. The holes do not come out at the bottom.
- The front wall (towards you, the lowest y) has an opening for a cable: a slot with round ends, 14 mm wide and 7 mm high, in the middle of the length, with its centre 16 mm above the ground. The slot goes through the front wall only.
- The floor has five ventilation slots with round ends, each 30 mm long from left to right and 3 mm wide. They lie side by side, 7 mm from centre to centre, and the group is centred on the origin.

Use params with exactly these names: length, width, height, wall, board_x, board_y. board_x and board_y are the distances between the standoffs (90 mm and 50 mm). wall sets the thickness of the walls and of the floor. When one of them changes, the part must follow.`,
  reference: `model("Enclosure")
param length = 110 mm
param width = 70 mm
param height = 32 mm
param wall = 2.5 mm
param board_x = 90 mm
param board_y = 50 mm
footprint = sketch(on: XY) { outline = rect(center: (0, 0), size: (length, width), corner_radius: 8 mm) }
box = extrude(footprint, distance: height)
hollow = shell(box, open: box.top, thickness: wall)
floor_plane = plane(XY, offset: wall)
standoff_sketch = sketch(on: floor_plane) { posts = grid(circle(diameter: 8 mm), center: (0, 0), count: (2, 2), spacing: (board_x, board_y)) }
standoffs = extrude(standoff_sketch, distance: 6 mm, join: box)
screw_marks = sketch(on: standoffs.top) { marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (board_x, board_y)) }
screws = hole(screw_marks, diameter: 3 mm, depth: 5 mm)
cable_sketch = sketch(on: box.side(outline_bottom)) { opening = slot(center: (0, 16 mm), size: (14 mm, 7 mm)) }
cable = extrude(cable_sketch, distance: wall + 1 mm, cut: box)
vent_sketch = sketch(on: XY) {
  a = slot(center: (0, -14 mm), size: (30 mm, 3 mm))
  b = slot(center: (0, -7 mm), size: (30 mm, 3 mm))
  c = slot(center: (0, 0), size: (30 mm, 3 mm))
  d = slot(center: (0, 7 mm), size: (30 mm, 3 mm))
  e = slot(center: (0, 14 mm), size: (30 mm, 3 mm))
}
vents = extrude(vent_sketch, distance: wall, cut: box)
`,
  traps: [
    { what: 'walls twice as thick', change: (r) => r.replace('thickness: wall)', 'thickness: 2 * wall)'), caughtBy: ['walls', 'shape', 'volume'] },
    { what: 'cable slot in the back wall', change: (r) => r.replace('outline_bottom', 'outline_top'), caughtBy: ['cable'] },
    { what: 'screw holes through the floor', change: (r) => r.replace('depth: 5 mm', 'through: true'), caughtBy: ['screw-depth'] },
    { what: 'standoffs do not follow the board', change: (r) => r.replaceAll('(board_x, board_y)', '(90 mm, 50 mm)'), caughtBy: ['follows-board'] },
    { what: 'floor typed in', change: (r) => r.replace('offset: wall', 'offset: 2.5 mm'), caughtBy: ['follows-wall'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    probe('walls', 'Walls and floor 2.5 mm thick, open at the top', { weight: 2, solid: [[-53.7, 0, 20], [53.7, 0, 20], [30, 33.7, 20], [30, -33.7, 20], [40, 0, 1.25]], free: [[-52, 0, 20], [52, 0, 20], [30, 32, 20], [30, -32, 20], [40, 0, 3], [0, 25, 31.5]] }),
    round('standoffs', 'Four 8 mm standoffs', { kind: 'boss', diameter: 8, along: 'Z', at: [[-45, -25], [45, -25], [-45, 25], [45, 25]] }),
    round('screws', 'Four 3 mm screw holes in the standoffs', { diameter: 3, along: 'Z', at: [[-45, -25], [45, -25], [-45, 25], [45, 25]] }),
    probe('screw-depth', 'Standoffs 6 mm high, screw holes 5 mm deep', { group: 'holes', solid: [[-45, -25, 3.2], [45, 25, 3.2], [-42, -25, 8.2]], free: [[-45, -25, 3.8], [45, 25, 3.8], [-42, -25, 8.8]] }),
    probe('cable', 'A 14 x 7 mm slot in the front wall only', { weight: 2, free: [[0, -34, 16], [6, -34, 16], [-6, -34, 16], [0, -34, 19.2], [0, -34, 12.8]], solid: [[0, 34, 16], [7.4, -34, 16], [0, -34, 19.8], [6.6, -34, 19], [0, -34, 12.2]] }),
    probe('vents', 'Five 30 x 3 mm slots in the floor', { weight: 2, free: [-14, -7, 0, 7, 14].flatMap((y) => [[0, y, 1.2], [14, y, 1.2], [-14, y, 1.2]] as [number, number, number][]), solid: [[0, 3.5, 1.2], [0, -3.5, 1.2], [0, 10.5, 1.2], [15.4, 0, 1.2], [0, 17.5, 1.2]] }),
    params({ length: 110, width: 70, height: 32, wall: 2.5, board_x: 90, board_y: 50 }),
    fullyHeld(),
    follows('follows-board', 'Follows length, width, board_x and board_y', { length: '140 mm', width: '86 mm', board_x: '118 mm', board_y: '62 mm' }),
    follows('follows-wall', 'Follows wall and height', { wall: '4 mm', height: '40 mm' }),
  ],
};

const clamp: Task = {
  id: 'text-h-pipe-clamp',
  category: 'text',
  level: 2,
  title: 'Pipe saddle clamp',
  heldOut: true,
  prompt: `Design a saddle clamp that holds a pipe down on the ground.

- The pipe lies along the front-to-back direction (Y). Its diameter is 32 mm, and it rests on the ground, so its centre is 16 mm above the ground, at x = 0.
- The strap follows the pipe: straight up on both sides from the ground to the height of the pipe centre, then a half circle over the top. It is 4 mm thick everywhere and touches the pipe on the inside. The space for the pipe is open at the bottom.
- On both sides a flat foot, 4 mm thick, lies on the ground and runs outwards from the strap. The clamp is 84 mm wide from the end of one foot to the end of the other.
- The clamp is 24 mm long in the direction of the pipe, from y = -12 to y = 12.
- Each foot has one 5.5 mm screw hole straight down through it, 32 mm from the middle of the pipe, in the middle of the length.

Use params with exactly these names: pipe_diameter, strap_thickness, strap_length, screw_spacing. strap_length is the 24 mm. screw_spacing is the distance between the two screw holes, 64 mm. When one of them changes, the part must follow. The feet always end 10 mm outside the centres of the screw holes, and are as thick as the strap.`,
  reference: `model("Pipe clamp")
param pipe_diameter = 32 mm
param strap_thickness = 4 mm
param strap_length = 24 mm
param screw_spacing = 64 mm
param r = pipe_diameter / 2
param outer = pipe_diameter / 2 + strap_thickness
param reach = screw_spacing / 2 + 10 mm
front = sketch(on: XZ) {
  outline = path((-reach, 0), (-r, 0), (-r, r), arc(to: (r, r), center: (0, r), turn: cw), (r, 0), (reach, 0), (reach, strap_thickness), (outer, strap_thickness), (outer, r), arc(to: (-outer, r), center: (0, r)), (-outer, strap_thickness), (-reach, strap_thickness))
}
strap = extrude(front, distance: strap_length, symmetric: true)
marks = sketch(on: XY) {
  left = circle((-screw_spacing / 2, 0), diameter: 5.5 mm)
  right = circle((screw_spacing / 2, 0), diameter: 5.5 mm)
}
screws = extrude(marks, distance: strap_thickness, cut: strap)
`,
  traps: [
    { what: 'filled under the pipe', change: (r) => r.replace('(-reach, 0), (-r, 0), (-r, r), arc(to: (r, r), center: (0, r), turn: cw), (r, 0), (reach, 0)', '(-reach, 0), (reach, 0)').replace(/param r = .*\n/, 'param r = pipe_diameter / 2\n'), caughtBy: ['pipe', 'shape'] },
    { what: 'screws too close', change: (r) => r.replace('screw_spacing = 64 mm', 'screw_spacing = 60 mm'), caughtBy: ['screws', 'size'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    probe('pipe', 'Room for the pipe, open at the bottom', { weight: 2, free: [[0, 0, 0.5], [0, 0, 31.5], [15.5, 0, 16], [-15.5, 0, 1], [11, 10, 27]], solid: [[0, 0, 32.5], [0, 0, 35.5], [16.5, 0, 16], [-19.5, 0, 16]] }),
    round('screws', 'Two 5.5 mm screw holes', { diameter: 5.5, along: 'Z', at: [[-32, 0], [32, 0]] }),
    probe('feet', 'Feet 4 mm thick', { solid: [[-26, 6, 3.7], [40, 6, 3.7]], free: [[-26, 6, 4.3], [40, 6, 4.3]] }),
    params({ pipe_diameter: 32, strap_thickness: 4, strap_length: 24, screw_spacing: 64 }),
    fullyHeld(),
    follows('follows-pipe', 'Follows pipe_diameter and screw_spacing', { pipe_diameter: '40 mm', screw_spacing: '76 mm' }),
    follows('follows-strap', 'Follows strap_thickness and strap_length', { strap_thickness: '5 mm', strap_length: '30 mm' }),
  ],
};

export const TEXT_TASKS: readonly Task[] = [bracket, housing, enclosure, clamp];
