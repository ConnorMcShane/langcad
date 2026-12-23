// Editing: the part is open, and the request names what must change. Everything else must stay as it is.

import { boxSize, follows, fullyHeld, keepsRest, oneSolid, params, probe, removed, round, sameShape, uses, volume } from '../checks';
import type { Task } from '../task';

const MOTOR_START = `model("Motor stand")

param width = 56 mm, min: 44 mm
param base_depth = 50 mm
param height = 54 mm
param wall = 5 mm, min: 3 mm
param motor_pitch = 31 mm
param pilot = 22.5 mm
param shaft_height = 31 mm

# An L seen from the side: the foot lies on the bed, the plate stands at the back.
side_view = sketch(on: YZ) {
  outline = path((0, 0), (base_depth, 0), (base_depth, height), (base_depth - wall, height), (base_depth - wall, wall), (0, wall))
}
body = extrude(side_view, distance: width, symmetric: true)

motor_face = sketch(on: body.side(outline_4)) {
  pilot_hole = circle(center: (0, shaft_height), diameter: pilot)
  screws = ring(circle(diameter: 3.4 mm), center: (0, shaft_height), diameter: motor_pitch * sqrt(2), count: 4, start: 45 deg)
}
motor_holes = extrude(motor_face, through: true, cut: body)

slot_sketch = sketch(on: XY) {
  left = slot(center: (-width / 2 + 10 mm, 20 mm), size: (5.5 mm, 16 mm))
  right = slot(center: (width / 2 - 10 mm, 20 mm), size: (5.5 mm, 16 mm))
}
slots = extrude(slot_sketch, distance: wall, cut: body)

gusset_plane = plane(YZ, offset: width / 2 - 4 mm)
gusset_side = sketch(on: gusset_plane) {
  web = path((base_depth - wall, wall), (base_depth - wall, height - 6 mm), (12 mm, wall))
}
gusset = extrude(gusset_side, distance: 4 mm, join: body)
other_gusset = mirror(gusset, plane: YZ)
`;

const edit = (source: string, changes: readonly (readonly [string, string])[]): string =>
  changes.reduce((s, [from, to]) => {
    if (s.split(from).length !== 2) throw new Error(`'${from}' must be in the program once`);
    return s.replace(from, () => to);
  }, source);

const motor: Task = {
  id: 'edit-1-bigger-motor',
  category: 'edit',
  level: 1,
  title: 'Motor stand for a bigger motor',
  prompt: `The open part is a stand for a NEMA 17 motor. Change it so that a NEMA 23 motor fits:

- The four motor screws are 47.14 mm apart (the side of their square), and their holes are 5.2 mm in diameter.
- The large hole for the motor's pilot is 38.4 mm in diameter.
- The stand becomes 70 mm wide and 68 mm high, and its walls 6 mm thick.
- The motor shaft is 37 mm above the ground.

Everything else stays as it is.`,
  start: MOTOR_START,
  reference: edit(MOTOR_START, [
    ['width = 56 mm', 'width = 70 mm'],
    ['height = 54 mm', 'height = 68 mm'],
    ['wall = 5 mm', 'wall = 6 mm'],
    ['motor_pitch = 31 mm', 'motor_pitch = 47.14 mm'],
    ['pilot = 22.5 mm', 'pilot = 38.4 mm'],
    ['shaft_height = 31 mm', 'shaft_height = 37 mm'],
    ['diameter: 3.4 mm', 'diameter: 5.2 mm'],
  ]),
  traps: [
    { what: 'screw holes not changed', change: (r) => r.replace('diameter: 5.2 mm', 'diameter: 3.4 mm'), caughtBy: ['screws'] },
    { what: 'a gusset lost', change: (r) => r.replace(/other_gusset = .*\n/, ''), caughtBy: ['kept', 'gussets'] },
    { what: 'sizes typed in', change: (r) => r.replace('width / 2 - 4 mm', '31 mm'), caughtBy: ['kept', 'follows'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('screws', 'Four 5.2 mm screw holes on a 47.14 mm square', { diameter: 5.2, along: 'Y', at: [[-23.57, 13.43], [23.57, 13.43], [-23.57, 60.57], [23.57, 60.57]] }),
    round('pilot', 'A 38.4 mm pilot hole, 37 mm above the ground', { diameter: 38.4, along: 'Y', at: [[0, 37]] }),
    probe('gussets', 'Both gussets still there', { group: 'preserved', solid: [[33, 40, 10], [-33, 40, 10]], free: [[30, 40, 10], [-30, 40, 10]] }),
    params({ width: 70, height: 68, wall: 6, motor_pitch: 47.14, pilot: 38.4, shaft_height: 37, base_depth: 50 }),
    keepsRest(['width', 'height', 'wall', 'motor_pitch', 'pilot', 'shaft_height', 'motor_face']),
    follows('follows', 'Still follows its params', { width: '80 mm', height: '74 mm', shaft_height: '40 mm' }),
  ],
};

const BOX_START = `model("Controller box")

param length = 96 mm
param width = 64 mm
param height = 28 mm
param wall = 2.4 mm
param post_inset = 8 mm

footprint = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (length, width), corner_radius: 5 mm)
}
box = extrude(footprint, distance: height)
hollow = shell(box, open: box.top, thickness: wall)

# Posts in the corners take the lid screws.
post_sketch = sketch(on: XY) {
  posts = grid(circle(diameter: 7 mm), center: (0, 0), count: (2, 2), spacing: (length - 2 * post_inset, width - 2 * post_inset))
}
posts = extrude(post_sketch, distance: height - 3 mm, join: box)
post_marks = sketch(on: posts.top) {
  marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (length - 2 * post_inset, width - 2 * post_inset))
}
post_holes = hole(post_marks, diameter: 2.5 mm, depth: 12 mm)

# The cable comes in on the left.
cable_sketch = sketch(on: box.side(outline_left)) {
  opening = slot(center: (0, height / 2), size: (12 mm, 6 mm))
}
cable = extrude(cable_sketch, distance: wall + 0.5 mm, cut: box)

vent_sketch = sketch(on: XY) {
  vent = slot(center: (-16 mm, 0), size: (3 mm, 30 mm))
}
vent = extrude(vent_sketch, distance: wall, cut: box)
vents = linear_pattern(vent, along: X, count: 5, spacing: 8 mm)
`;

const box: Task = {
  id: 'edit-2-box-features',
  category: 'edit',
  level: 2,
  title: 'Add features to a controller box',
  prompt: `The open part is a box for a controller. Make these changes, and leave everything else as it is:

1. Add a round hole of 12.5 mm for a cable gland through the right wall (the +X side), in the middle of the width and 15 mm above the ground.
2. Add two mounting tabs on the ground, one in the middle of the front side and one in the middle of the back side. Each tab is 16 mm wide from left to right, reaches 12 mm out from the wall, and is 3 mm thick. Its corners are square. Each has a 4.5 mm hole straight down through it, 6 mm from the outside of the wall.
3. The lid screws become bigger: the holes in the four posts must be 3.2 mm in diameter. Their depth stays the same.
4. Make 7 ventilation slots instead of 5, still 8 mm apart. The group must be centred on the origin again.

When length, width or wall changes, the new features must stay in their places on the walls.`,
  start: BOX_START,
  reference: `${edit(BOX_START, [
    ['diameter: 2.5 mm, depth: 12 mm', 'diameter: 3.2 mm, depth: 12 mm'],
    ['center: (-16 mm, 0)', 'center: (-24 mm, 0)'],
    ['count: 5, spacing: 8 mm', 'count: 7, spacing: 8 mm'],
  ])}
gland_sketch = sketch(on: box.side(outline_right)) {
  gland = circle((0, 15 mm), diameter: 12.5 mm)
}
gland = extrude(gland_sketch, distance: wall + 0.5 mm, cut: box)

tab_sketch = sketch(on: XY) {
  front = rect(corner: (-8 mm, -width / 2 - 12 mm), size: (16 mm, 12 mm + wall / 2))
  back = rect(corner: (-8 mm, width / 2 - wall / 2), size: (16 mm, 12 mm + wall / 2))
}
tabs = extrude(tab_sketch, distance: 3 mm, join: box)
tab_hole_sketch = sketch(on: XY) {
  front = circle((0, -width / 2 - 6 mm), diameter: 4.5 mm)
  back = circle((0, width / 2 + 6 mm), diameter: 4.5 mm)
}
tab_holes = extrude(tab_hole_sketch, distance: 3 mm, cut: box)
`,
  traps: [
    { what: 'gland on the left', change: (r) => r.replace('outline_right', 'outline_left'), caughtBy: ['gland'] },
    { what: 'vents not centred', change: (r) => r.replace('(-24 mm, 0)', '(-16 mm, 0)'), caughtBy: ['vents'] },
    { what: 'cable slot lost', change: (r) => r.replace(/cable = .*\n/, ''), caughtBy: ['kept', 'cable'] },
    { what: 'tabs do not follow the width', change: (r) => r.replaceAll('width / 2 - 12 mm', '44 mm').replaceAll('(-8 mm, -44', '(-8 mm, -44'), caughtBy: ['follows'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('gland', 'A 12.5 mm hole in the right wall', { diameter: 12.5, along: 'X', at: [[0, 15]], within: [44, 49] }),
    probe('gland-side', 'The gland hole is on the right only', { group: 'holes', free: [[46.8, 0, 15], [46.8, 5.5, 15]], solid: [[-46.8, 5, 19]] }),
    probe('tabs', 'Two tabs 16 x 12 x 3 mm', { weight: 2, solid: [[7.6, -43.6, 2.6], [-7.6, -43.6, 2.6], [7.6, 43.6, 2.6], [-7.6, 43.6, 0.4]], free: [[8.4, -40, 1.5], [0, -43, 3.4], [-8.4, 40, 1.5], [0, 43, 3.4]] }),
    round('tab-holes', 'A 4.5 mm hole in each tab', { diameter: 4.5, along: 'Z', at: [[0, -38], [0, 38]] }),
    round('post-holes', 'Four 3.2 mm holes in the posts', { diameter: 3.2, along: 'Z', at: [[-40, -24], [40, -24], [-40, 24], [40, 24]] }),
    probe('post-depth', 'The post holes are still 12 mm deep', { group: 'preserved', free: [[40, 24, 13.4]], solid: [[40, 24, 12.6]] }),
    probe('vents', 'Seven slots, centred', { weight: 2, free: [-24, -16, -8, 0, 8, 16, 24].map((x) => [x, 0, 1.2] as const), solid: [[-20, 0, 1.2], [20, 0, 1.2], [-28, 0, 1.2], [32, 0, 1.2]] }),
    probe('cable', 'The cable slot on the left is still there', { group: 'preserved', free: [[-46.8, 0, 14], [-46.8, 5.5, 14]] }),
    keepsRest(['post_holes', 'vent_sketch', 'vent', 'vents']),
    fullyHeld(),
    follows('follows', 'The new features follow length, width and wall', { length: '120 mm', width: '80 mm', wall: '3.2 mm' }),
  ],
};

const VALVE_START = `model("Valve body")

param base_size = 80 mm
param base_thickness = 10 mm
param tower_diameter = 50 mm
param tower_height = 60 mm
param bore = 30 mm
param port_height = 38 mm
param port_bore = 16 mm
param port_reach = 42 mm

base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (base_size, base_size), corner_radius: 8 mm)
}
base = extrude(base_sketch, distance: base_thickness)

tower_sketch = sketch(on: base.top) {
  wall = circle(center: (0, 0), diameter: tower_diameter)
}
tower = extrude(tower_sketch, distance: tower_height - base_thickness, join: base)
rim = chamfer(edge(tower.top, tower.side(wall)), distance: 1.5 mm)

# The side port comes out on the right.
port_sketch = sketch(on: YZ) {
  outside = circle(center: (0, port_height), diameter: port_bore + 10 mm)
}
port = extrude(port_sketch, distance: port_reach, join: base)

bore_mark = sketch(on: tower.top) {
  middle = point((0, 0))
}
main_bore = hole(bore_mark, diameter: bore, through: true)
port_bore_sketch = sketch(on: YZ) {
  inside = circle(center: (0, port_height), diameter: port_bore)
}
port_hole = extrude(port_bore_sketch, distance: port_reach, cut: base)

groove_sketch = sketch(on: tower.top) {
  outer = circle(center: (0, 0), diameter: 42 mm)
  inner = circle(center: (0, 0), diameter: 37 mm)
}
groove = extrude(groove_sketch, distance: 2 mm, cut: base)

bolt_marks = sketch(on: base.top) {
  marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (base_size - 18 mm, base_size - 18 mm))
}
bolts = hole(bolt_marks, diameter: 9 mm, through: true)
`;

const valve: Task = {
  id: 'edit-3-valve-body',
  category: 'edit',
  level: 3,
  title: 'Rework a valve body',
  prompt: `The open part is a valve body with a square base, a round tower and one side port. Rework it, and keep everything that is not named here, with the same step names:

1. The square base becomes a round flange with a diameter of 104 mm. It keeps its thickness. Replace the param base_size with a param flange_diameter.
2. The four bolt holes in the corners go. Instead, six 9 mm holes go straight through the flange, evenly spaced on a bolt circle of 86 mm. The first one is on the +X axis. Make a param bolt_circle for the 86 mm.
3. The side port moves up, so that its axis is 42 mm above the ground, and its bore becomes 18 mm. The wall around the bore stays 5 mm.
4. Add a second port exactly like it on the opposite side (-X), so that both ports open into the main bore.
5. Take away the chamfer on the rim of the tower.

The groove in the top, the tower and the main bore stay as they are.`,
  start: VALVE_START,
  reference: `${edit(VALVE_START, [
    ['param base_size = 80 mm', 'param flange_diameter = 104 mm\nparam bolt_circle = 86 mm'],
    ['port_height = 38 mm', 'port_height = 42 mm'],
    ['port_bore = 16 mm', 'port_bore = 18 mm'],
    ['outline = rect(center: (0, 0), size: (base_size, base_size), corner_radius: 8 mm)', 'outline = circle(center: (0, 0), diameter: flange_diameter)'],
    ['port = extrude(port_sketch, distance: port_reach, join: base)', 'port = extrude(port_sketch, distance: 2 * port_reach, symmetric: true, join: base)'],
    ['port_hole = extrude(port_bore_sketch, distance: port_reach, cut: base)', 'port_hole = extrude(port_bore_sketch, distance: 2 * port_reach, symmetric: true, cut: base)'],
    ['marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (base_size - 18 mm, base_size - 18 mm))', 'marks = ring(point(), center: (0, 0), diameter: bolt_circle, count: 6)'],
    ['rim = chamfer(edge(tower.top, tower.side(wall)), distance: 1.5 mm)\n', ''],
  ])}`,
  traps: [
    { what: 'one port only', change: (r) => r.replaceAll('2 * port_reach, symmetric: true', 'port_reach'), caughtBy: ['ports', 'shape'] },
    { what: 'second port not bored', change: (r) => r.replace('port_hole = extrude(port_bore_sketch, distance: 2 * port_reach, symmetric: true', 'port_hole = extrude(port_bore_sketch, distance: port_reach'), caughtBy: ['ports'] },
    { what: 'chamfer still there', change: (r) => r.replace('\n# The side port', 'rim = chamfer(edge(tower.top, tower.side(wall)), distance: 1.5 mm)\n\n# The side port'), caughtBy: ['no-chamfer', 'rim'] },
    { what: 'groove changed', change: (r) => r.replace('diameter: 42 mm', 'diameter: 41 mm'), caughtBy: ['kept'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    round('bolts', 'Six 9 mm holes on an 86 mm circle, the first on +X', { diameter: 9, along: 'Z', at: [0, 60, 120, 180, 240, 300].map((a) => [43 * Math.cos((a * Math.PI) / 180), 43 * Math.sin((a * Math.PI) / 180)] as const) }),
    probe('ports', 'Two ports, both open into the bore', { weight: 3, free: [[20, 0, 42], [41, 0, 42], [-20, 0, 42], [-41, 0, 42], [-30, 8.6, 42], [30, 0, 50.6]], solid: [[41, 13.6, 42], [-41, 13.6, 42], [41, 0, 55.6], [-41, 0, 28.4]] }),
    probe('rim', 'A sharp rim on the tower', { solid: [[0, 24.6, 59.6], [-24.6, 0, 59.6]] }),
    removed('no-chamfer', 'The chamfer step is gone', 'rim', 'chamfer'),
    probe('groove', 'The groove is still there', { group: 'preserved', free: [[0, 20, 58.4], [0, 14, 30]], solid: [[0, 20, 57.6], [0, 17, 59], [0, 22, 59]] }),
    uses('repeat', 'The bolt holes are one repeat', ['ring', 'circular_pattern']),
    params({ flange_diameter: 104, bolt_circle: 86, port_height: 42, port_bore: 18, base_thickness: 10, tower_diameter: 50, tower_height: 60, bore: 30 }),
    keepsRest(['base_size', 'port_height', 'port_bore', 'port_reach', 'base_sketch', 'port_sketch', 'port', 'port_bore_sketch', 'port_hole', 'bolt_marks', 'bolts', 'rim']),
    fullyHeld(),
    follows('follows-ports', 'Both ports follow port_height and port_bore', { port_height: '36 mm', port_bore: '14 mm' }),
    follows('follows-flange', 'Follows flange_diameter and bolt_circle', { flange_diameter: '120 mm', bolt_circle: '100 mm' }),
  ],
};

const SINK_START = `model("Heat sink")

param length = 80 mm
param width = 50 mm
param base_thickness = 5 mm
param fin_height = 20 mm
param fin_thickness = 2 mm
param fin_count = 8

plate_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (length, width))
}
plate = extrude(plate_sketch, distance: base_thickness)

# The first fin is flush with the left end, the last with the right end.
fin_sketch = sketch(on: plate.top) {
  fin = rect(corner: (-length / 2, -width / 2 + 10 mm), size: (fin_thickness, width - 20 mm))
}
fin = extrude(fin_sketch, distance: fin_height, join: plate)
fins = linear_pattern(fin, along: X, count: fin_count, spacing: (length - fin_thickness) / (fin_count - 1))

screw_marks = sketch(on: plate.top) {
  marks = grid(point(), center: (0, 0), count: (2, 2), spacing: (length - 12 mm, width - 10 mm))
}
screws = hole(screw_marks, diameter: 3.4 mm, through: true)
`;

const sink: Task = {
  id: 'edit-h-heat-sink',
  category: 'edit',
  level: 2,
  title: 'Change a heat sink',
  heldOut: true,
  prompt: `The open part is a heat sink with a row of fins. Make these changes, and leave everything else as it is:

1. Make 11 fins. The first and the last fin stay flush with the two ends of the plate.
2. The fins become 14 mm high and 1.6 mm thick.
3. The four screw holes become 4.5 mm in diameter.
4. Add a flat pocket for a temperature sensor in the middle of the underside of the plate: 14 mm from left to right, 10 mm from front to back and 2 mm deep, with square corners.`,
  start: SINK_START,
  reference: `${edit(SINK_START, [
    ['fin_height = 20 mm', 'fin_height = 14 mm'],
    ['fin_thickness = 2 mm', 'fin_thickness = 1.6 mm'],
    ['fin_count = 8', 'fin_count = 11'],
    ['diameter: 3.4 mm', 'diameter: 4.5 mm'],
  ])}
pocket_sketch = sketch(on: XY) {
  sensor = rect(center: (0, 0), size: (14 mm, 10 mm))
}
pocket = extrude(pocket_sketch, distance: 2 mm, cut: plate)
`,
  traps: [
    { what: 'pocket through the plate', change: (r) => r.replace('pocket_sketch, distance: 2 mm', 'pocket_sketch, distance: 5 mm'), caughtBy: ['pocket'] },
    { what: 'ten fins', change: (r) => r.replace('fin_count = 11', 'fin_count = 10'), caughtBy: ['fins', 'params'] },
  ],
  checks: [
    oneSolid(),
    boxSize(),
    volume(),
    sameShape(),
    probe('fins', 'Eleven fins, 1.6 mm thick, from end to end', { weight: 3, solid: Array.from({ length: 11 }, (_, i) => [-39.2 + i * 7.84, 0, 18] as const), free: Array.from({ length: 10 }, (_, i) => [-39.2 + i * 7.84 + 1.1, 0, 12] as const) }),
    round('screws', 'Four 4.5 mm screw holes', { diameter: 4.5, along: 'Z', at: [[-34, -20], [34, -20], [-34, 20], [34, 20]] }),
    probe('pocket', 'A 14 x 10 x 2 mm pocket underneath', { weight: 2, free: [[0, 0, 0.5], [6.6, 4.6, 1.7]], solid: [[0, 0, 2.4], [7.4, 0, 1], [0, 5.4, 1]] }),
    params({ length: 80, width: 50, base_thickness: 5, fin_height: 14, fin_thickness: 1.6, fin_count: 11 }),
    keepsRest(['fin_height', 'fin_thickness', 'fin_count', 'screws']),
    fullyHeld(),
    follows('follows', 'Still follows its params', { length: '100 mm', fin_count: '9' }),
  ],
};

export const EDIT_TASKS: readonly Task[] = [motor, box, valve, sink];
