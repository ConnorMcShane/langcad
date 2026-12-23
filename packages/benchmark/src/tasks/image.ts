// Drawing to CAD: the sizes are only on the drawing. The words say how the part stands and what the params are called.

import { boxSize, follows, fullyHeld, oneSolid, params, probe, round, sameShape, uses, volume } from '../checks';
import type { Task } from '../task';

const plate: Task = {
  id: 'image-1-mounting-plate',
  category: 'image',
  level: 1,
  title: 'Mounting plate, one view',
  drawing: 'mounting-plate.png',
  prompt: `Model the part in the attached drawing. All sizes are in millimetres.

The drawing shows the plate from above. Lay it flat on the ground, with the long side from left to right, as drawn.

Use params with exactly these names: length, width, thickness, for the overall sizes. When length or width changes, the four corner holes keep their distance from the edges. The large hole and the slot keep their distances from the left and the bottom edge, as they are dimensioned.`,
  reference: `model("Mounting plate")
param length = 120 mm
param width = 70 mm
param thickness = 6 mm
base = sketch(on: XY) {
  outline = rect(corner: (0, 0), size: (length, width), corner_radius: 10 mm)
  corners = grid(circle(diameter: 7 mm), center: (length / 2, width / 2), count: (2, 2), spacing: (length - 20 mm, width - 20 mm))
  large = circle((38 mm, 35 mm), diameter: 26 mm)
  opening = slot(center: (86 mm, 35 mm), size: (12 mm, 36 mm))
}
plate = extrude(base, distance: thickness)
`,
  traps: [
    { what: 'slot lies flat', change: (r) => r.replace('size: (12 mm, 36 mm)', 'size: (36 mm, 12 mm)'), caughtBy: ['slot'] },
    { what: 'mirrored', change: (r) => r.replace('(38 mm, 35 mm)', '(82 mm, 35 mm)').replace('(86 mm, 35 mm)', '(34 mm, 35 mm)'), caughtBy: ['large', 'slot', 'shape'] },
    { what: 'corner holes read as 6 mm', change: (r) => r.replace('diameter: 7 mm', 'diameter: 6 mm'), caughtBy: ['corners'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('corners', 'Four 7 mm corner holes', { diameter: 7, along: 'Z', at: [[10, 10], [110, 10], [10, 60], [110, 60]] }),
    round('large', 'One 26 mm hole', { diameter: 26, along: 'Z', at: [[38, 35]] }),
    probe('slot', 'A 12 x 36 mm upright slot', { weight: 2, free: [[86, 35, 3], [86, 52, 3], [86, 18, 3], [91.5, 35, 3], [80.5, 35, 3]], solid: [[86, 53.5, 3], [86, 16.5, 3], [92.5, 35, 3], [91.5, 52, 3]] }),
    probe('radius', 'Corners rounded with 10 mm', { free: [[2.5, 2.5, 3], [117.5, 67.5, 3]], solid: [[3.5, 3.5, 3], [116.5, 66.5, 3]] }),
    params({ length: 120, width: 70, thickness: 6 }),
    fullyHeld(),
    follows('follows-size', 'Follows length, width and thickness', { length: '150 mm', width: '80 mm', thickness: '9 mm' }),
  ],
};

const wheel: Task = {
  id: 'image-2-rope-wheel',
  category: 'image',
  level: 2,
  title: 'Rope wheel, section and top view',
  drawing: 'rope-wheel.png',
  prompt: `Model the part in the attached drawing. All sizes are in millimetres.

The drawing shows a wheel for a rope: a view from above, and section A-A through its axis. Lay the wheel down with its axis vertical through the origin and the lower face of the hub on the ground, as in the section.

Use params with exactly these names: outer_diameter, bore, hub_height, hole_count. hub_height is the full height of the hub. The rim and the web stay in the middle of that height. hole_count is the number of round holes in the web. When one of them changes, the part must follow. The rim keeps its thickness, and the first hole stays on the +X axis.`,
  reference: `model("Rope wheel")
param outer_diameter = 100 mm
param bore = 12 mm
param hub_height = 30 mm
param hole_count = 6
param mid = hub_height / 2
half = sketch(on: XZ) {
  axis = line((0, 0), (0, hub_height), construction: true)
  outline = path((bore / 2, 0), (18 mm, 0), (18 mm, mid - 4 mm), (outer_diameter / 2 - 12 mm, mid - 4 mm), (outer_diameter / 2 - 12 mm, mid - 12 mm), (outer_diameter / 2, mid - 12 mm), (outer_diameter / 2, mid - 5 mm), arc(to: (outer_diameter / 2, mid + 5 mm), center: (outer_diameter / 2, mid), turn: cw), (outer_diameter / 2, mid + 12 mm), (outer_diameter / 2 - 12 mm, mid + 12 mm), (outer_diameter / 2 - 12 mm, mid + 4 mm), (18 mm, mid + 4 mm), (18 mm, hub_height), (bore / 2, hub_height))
}
wheel = revolve(half, axis: half.axis)
hole_sketch = sketch(on: XY) { holes = ring(circle(diameter: 14 mm), center: (0, 0), diameter: 56 mm, count: hole_count) }
holes = extrude(hole_sketch, distance: hub_height, cut: wheel)
`,
  traps: [
    { what: 'no groove', change: (r) => r.replace(/arc\(to: \(outer_diameter \/ 2, mid \+ 5 mm\), center: [^)]*\), turn: cw\)/, '(outer_diameter / 2, mid + 5 mm)'), caughtBy: ['groove'] },
    { what: 'web as thick as the rim', change: (r) => r.replaceAll('mid - 4 mm', 'mid - 11.9 mm').replaceAll('mid + 4 mm', 'mid + 11.9 mm'), caughtBy: ['web', 'shape', 'volume'] },
    { what: 'rim on the ground', change: (r) => r.replace('mid = hub_height / 2', 'mid = 12 mm'), caughtBy: ['web'] },
    { what: 'four holes', change: (r) => r.replace('hole_count = 6', 'hole_count = 4'), caughtBy: ['holes'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('bore', 'A 12 mm bore on the axis', { diameter: 12, along: 'Z', at: [[0, 0]], weight: 1 }),
    round('holes', 'Six 14 mm holes in the web', { diameter: 14, along: 'Z', at: [0, 60, 120, 180, 240, 300].map((a) => [28 * Math.cos((a * Math.PI) / 180), 28 * Math.sin((a * Math.PI) / 180)] as const) }),
    probe('web', 'A web 8 mm thick, in the middle', { weight: 2, solid: [[0, 28, 11.4], [0, 28, 18.6], [0, 44, 3.4], [0, 40, 26.6]], free: [[0, 28, 10.6], [0, 28, 19.4], [0, 44, 2.6], [0, 40, 27.4]] }),
    probe('hub', 'A 36 mm hub', { solid: [[0, 17.6, 1], [0, 17.6, 29]], free: [[0, 18.4, 1], [0, 18.4, 29]] }),
    probe('groove', 'A round groove of 5 mm radius in the rim', { weight: 2, free: [[0, 45.4, 15], [0, 49.5, 10.6], [0, 49.5, 19.4]], solid: [[0, 44.6, 15], [0, 49.5, 9.4], [0, 46, 11]] }),
    uses('revolve-step', 'The section is turned with a revolve step', ['revolve']),
    uses('repeat', 'The holes are one repeat', ['ring', 'circular_pattern']),
    params({ outer_diameter: 100, bore: 12, hub_height: 30, hole_count: 6 }),
    fullyHeld(),
    follows('follows-size', 'Follows outer_diameter and bore', { outer_diameter: '116 mm', bore: '15 mm' }),
    follows('follows-hub', 'Follows hub_height and hole_count', { hub_height: '36 mm', hole_count: '5' }),
  ],
};

const fork: Task = {
  id: 'image-3-fork-bracket',
  category: 'image',
  level: 3,
  title: 'Fork bracket, three views',
  drawing: 'fork-bracket.png',
  prompt: `Model the part in the attached drawing. All sizes are in millimetres.

The drawing shows a fork bracket in three views: from the front, from the right side and from above. Stand it on the ground on its base plate, as in the front view, with the 90 mm side from left to right.

Use params with exactly these names: base_length, base_width, base_thickness, gap, ear_thickness, pivot_height. gap is the free space between the two ears. pivot_height is the height of the cross hole above the ground. When one of them changes, the part must follow: the fork stays in the middle of the base, the ears keep their round top around the cross hole, and the holes in the base keep their distance from the edges.`,
  reference: `model("Fork bracket")
param base_length = 90 mm
param base_width = 60 mm
param base_thickness = 10 mm
param gap = 26 mm
param ear_thickness = 12 mm
param pivot_height = 55 mm
base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (base_length, base_width), corner_radius: 6 mm)
}
base = extrude(base_sketch, distance: base_thickness)
ear_plane = plane(YZ, offset: gap / 2)
ear_sketch = sketch(on: ear_plane) {
  outline = path((-20 mm, base_thickness), (20 mm, base_thickness), (20 mm, pivot_height), arc(to: (-20 mm, pivot_height), center: (0, pivot_height)))
}
ear = extrude(ear_sketch, distance: ear_thickness, join: base)
other_plane = plane(YZ, offset: -gap / 2 - ear_thickness)
other_sketch = sketch(on: other_plane) {
  outline = path((-20 mm, base_thickness), (20 mm, base_thickness), (20 mm, pivot_height), arc(to: (-20 mm, pivot_height), center: (0, pivot_height)))
}
other_ear = extrude(other_sketch, distance: ear_thickness, join: base)
pivot_sketch = sketch(on: YZ) { pivot = circle((0, pivot_height), diameter: 16 mm) }
pivot = extrude(pivot_sketch, distance: gap + 4 * ear_thickness, symmetric: true, cut: base)
bolt_marks = sketch(on: base.top) { marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (base_length - 20 mm, base_width - 20 mm)) }
bolts = hole(bolt_marks, diameter: 9 mm, through: true)
feet = fillet([edge(base.top, ear.top), edge(base.top, other_ear.bottom)], radius: 4 mm)
`,
  traps: [
    { what: 'one ear', change: (r) => r.replace(/other_ear = .*\n/, '').replace('[edge(base.top, ear.top), edge(base.top, other_ear.bottom)]', 'edge(base.top, ear.top)'), caughtBy: ['ears', 'shape'] },
    { what: 'ears turned a quarter', change: (r) => r.replace('plane(YZ, offset: gap / 2)', 'plane(XZ, offset: gap / 2)').replace('plane(YZ, offset: -gap / 2 - ear_thickness)', 'plane(XZ, offset: -gap / 2 - ear_thickness)').replace('pivot_sketch = sketch(on: YZ)', 'pivot_sketch = sketch(on: XZ)').replace(/feet = .*\n/, '').replace(/bolts = .*\n/, ''), caughtBy: ['pivot', 'shape'] },
    { what: 'no fillets at the feet', change: (r) => r.replace(/feet = .*\n/, ''), caughtBy: ['feet'] },
    { what: 'pivot typed in', change: (r) => r.replaceAll('(0, pivot_height)', '(0, 55 mm)').replaceAll('20 mm, pivot_height)', '20 mm, 55 mm)'), caughtBy: ['follows-fork'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    probe('ears', 'Two ears 12 mm thick, 26 mm apart', { weight: 2, solid: [[13.4, 12, 40], [24.6, 12, 40], [-13.4, 12, 40], [-24.6, 12, 40]], free: [[12.6, 12, 40], [25.4, 12, 40], [-12.6, 12, 40], [-25.4, 12, 40], [0, 0, 11]] }),
    probe('round-top', 'Ears 40 mm wide with a round top', { solid: [[19, 19.6, 50], [19, -19.6, 50], [19, 13.8, 68.8], [-19, 0, 74.6]], free: [[19, 20.4, 50], [19, 14.6, 69.6], [-19, -14.6, 69.6]] }),
    round('pivot', 'A 16 mm cross hole through both ears', { diameter: 16, along: 'X', at: [[0, 55]] }),
    round('bolts', 'Four 9 mm holes in the base', { diameter: 9, along: 'Z', at: [[-35, -20], [35, -20], [-35, 20], [35, 20]] }),
    probe('feet', 'A 4 mm fillet outside each ear', { solid: [[25.8, 0, 10.8], [-25.8, 0, 10.8]], free: [[27.2, 0, 12.2], [-27.2, 0, 12.2], [12.2, 0, 10.5]] }),
    uses('fillet-step', 'The feet are rounded with a fillet step', ['fillet']),
    params({ base_length: 90, base_width: 60, base_thickness: 10, gap: 26, ear_thickness: 12, pivot_height: 55 }),
    fullyHeld(),
    follows('follows-fork', 'Follows gap, ear_thickness and pivot_height', { gap: '20 mm', ear_thickness: '9 mm', pivot_height: '68 mm' }),
    follows('follows-base', 'Follows base_length, base_width and base_thickness', { base_length: '110 mm', base_width: '72 mm', base_thickness: '14 mm' }),
  ],
};

const lever: Task = {
  id: 'image-h-lever',
  category: 'image',
  level: 2,
  title: 'Lever, two views',
  heldOut: true,
  drawing: 'lever.png',
  prompt: `Model the part in the attached drawing. All sizes are in millimetres.

The drawing shows a lever from above and from the front. Lay it flat on the ground as in the front view, with the round boss on the left and pointing up.

Use params with exactly these names: centre_distance, thickness, boss_height. centre_distance is the distance between the centres of the two end holes. boss_height is the height of the top of the boss above the ground. When one of them changes, the part must follow. The slot stays halfway between the two end holes.`,
  reference: `model("Lever")
param centre_distance = 90 mm
param thickness = 8 mm
param boss_height = 18 mm
arm_sketch = sketch(on: XY) {
  outline = slot(center: (centre_distance / 2, 0), size: (centre_distance + 30 mm, 30 mm))
  window = slot(center: (centre_distance / 2, 0), size: (36 mm, 10 mm))
  far = circle((centre_distance, 0), diameter: 10 mm)
}
arm = extrude(arm_sketch, distance: thickness)
boss_sketch = sketch(on: arm.top) { wall = circle((0, 0), diameter: 26 mm) }
boss = extrude(boss_sketch, distance: boss_height - thickness, join: arm)
shaft_mark = sketch(on: boss.top) { middle = point((0, 0)) }
shaft = hole(shaft_mark, diameter: 14 mm, through: true)
rim = chamfer(edge(boss.top, boss.side(wall)), distance: 1.5 mm)
`,
  traps: [
    { what: 'boss at the other end', change: (r) => r.replace('wall = circle((0, 0)', 'wall = circle((centre_distance, 0)').replace('middle = point((0, 0))', 'middle = point((centre_distance, 0))').replace('far = circle((centre_distance, 0)', 'far = circle((0, 0)'), caughtBy: ['shaft', 'far', 'boss'] },
    { what: 'no window', change: (r) => r.replace(/ {2}window = .*\n/, ''), caughtBy: ['window'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('shaft', 'A 14 mm hole through the boss', { diameter: 14, along: 'Z', at: [[0, 0]] }),
    round('far', 'A 10 mm hole at the other end', { diameter: 10, along: 'Z', at: [[90, 0]] }),
    probe('boss', 'A 26 mm boss, 18 mm high, with a chamfer', { solid: [[0, 12.6, 12], [0, 11, 17.7]], free: [[0, 13.4, 12], [0, 12.7, 17.7], [90, 8, 9]] }),
    probe('window', 'A 36 x 10 mm slot halfway', { weight: 2, free: [[45, 0, 4], [62, 0, 4], [28, 0, 4], [45, 4.6, 4]], solid: [[63.5, 0, 4], [26.5, 0, 4], [45, 5.4, 4]] }),
    uses('chamfer-step', 'The boss is bevelled with a chamfer step', ['chamfer']),
    params({ centre_distance: 90, thickness: 8, boss_height: 18 }),
    fullyHeld(),
    follows('follows-length', 'Follows centre_distance, thickness and boss_height', { centre_distance: '120 mm', thickness: '10 mm', boss_height: '24 mm' }),
  ],
};

export const IMAGE_TASKS: readonly Task[] = [plate, wheel, fork, lever];
