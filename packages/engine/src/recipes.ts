// Short parts that show how one thing is made in the CAD language. A model looks one up when its part needs that thing, so the guide
// stays short. Every recipe is built in a test. None of them is a part of the benchmark: that would teach the answers.

export interface Recipe {
  readonly name: string;
  /** What it shows, in one line. */
  readonly shows: string;
  readonly program: string;
  /** Words in a request that ask for this thing. */
  readonly asks: RegExp;
}

export const RECIPES: readonly Recipe[] = [
  {
    name: 'box-with-lid',
    asks: /\b(with|and) (a|its) (\w+ )?lid\b/i,
    shows: 'A hollow box, and a lid with a rim that goes into it. Two parts, drawn closed: each in its place.',
    program: `model("Box with lid")
param length = 70 mm
param width = 46 mm
param height = 28 mm
param wall = 2 mm
param rim_height = 4 mm
box_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (length, width), corner_radius: 5 mm) }
box = extrude(box_sketch, distance: height)
hollow = shell(box, thickness: wall, open: box.top)
# The lid lies on the box, where it belongs. Its rim hangs down inside the walls, a sliding fit smaller.
lid_plane = plane(XY, offset: height)
lid_sketch = sketch(on: lid_plane) { outline = rect(center: (0, 0), size: (length, width), corner_radius: 5 mm) }
lid = extrude(lid_sketch, distance: wall)
rim_plane = plane(XY, offset: height - rim_height)
rim_sketch = sketch(on: rim_plane) {
  outside = rect(center: (0, 0), size: (length - 2 * wall - 2 * sliding, width - 2 * wall - 2 * sliding), corner_radius: 3 mm - sliding)
  inside = rect(center: (0, 0), size: (length - 4 * wall - 2 * sliding, width - 4 * wall - 2 * sliding), corner_radius: 1 mm)
}
rim = extrude(rim_sketch, distance: rim_height, join: lid)`,
  },
  {
    name: 'slots-in-a-wall',
    asks: /\b(vents|ventilation|louvres?)\b/i,
    shows: 'A row of slots in an upright wall, in the middle of it. The sketch lies on the wall, and x there runs along the wall.',
    program: `model("Speaker front")
param length = 90 mm
param height = 50 mm
param depth = 30 mm
param wall = 3 mm
param slots = 7
param pitch = 9 mm
body_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (length, depth)) }
body = extrude(body_sketch, distance: height)
hollow = shell(body, thickness: wall, open: body.top)
# grid is centred on its center, so the row is in the middle. Cut only as deep as the wall.
slot_sketch = sketch(on: body.front) { row = grid(slot(size: (4 mm, 24 mm)), center: (0, height / 2), count: (slots, 1), spacing: (pitch, 0)) }
openings = extrude(slot_sketch, distance: wall, cut: body)`,
  },
  {
    name: 'upright-plate',
    asks: /\b(L-shaped|angle bracket|shelf bracket)\b/i,
    shows: 'A plate on the ground with a second plate standing at its back edge, a rib between them, and holes through both.',
    program: `model("Camera stand")
param width = 64 mm
param depth = 42 mm
param height = 38 mm
param t = 5 mm
# The origin is the middle of the back edge: the part lies at y from -depth to 0.
floor_sketch = sketch(on: XY) { outline = rect(center: (0, -depth / 2), size: (width, depth)) }
stand = extrude(floor_sketch, distance: t)
# Seen from above, the wall is a thin rect along the back edge. It starts on the floor plate.
wall_sketch = sketch(on: stand.top) { outline = rect(center: (0, -t / 2), size: (width, t)) }
back_wall = extrude(wall_sketch, distance: height - t, join: stand)
# The rib is drawn from the side: x is the model's y there. It is centred on x = 0.
rib_sketch = sketch(on: YZ) { outline = path((-t, t), (-t, height - 8 mm), (-depth + 8 mm, t)) }
rib_wall = extrude(rib_sketch, distance: 4 mm, symmetric: true, join: stand)
floor_spots = sketch(on: stand.top) {
  a = point((-22 mm, -26 mm))
  b = point((22 mm, -26 mm))
}
floor_holes = hole(floor_spots, diameter: 5 mm, through: true)
wall_spots = sketch(on: back_wall.front) {
  a = point((-20 mm, 26 mm))
  b = point((20 mm, 26 mm))
}
wall_holes = hole(wall_spots, diameter: 4 mm, depth: t)`,
  },
  {
    name: 'knob',
    asks: /\b(knob|pulley|wheel)\b/i,
    shows: 'A round part as one half outline, turned about its axis, with a groove, a blind hole and grips around it.',
    program: `model("Knob")
param diameter = 36 mm
param height = 22 mm
param shaft = 6 mm
half = sketch(on: XZ) {
  axis = line((0, 0), (0, height), construction: true)
  outline = path((0, 0), (11 mm, 0), (11 mm, 6 mm), (diameter / 2, 8 mm), (diameter / 2, height - 3 mm), arc(to: (diameter / 2 - 3 mm, height), center: (diameter / 2 - 3 mm, height - 3 mm)), (0, height))
}
knob = revolve(half, axis: half.axis)
shaft_sketch = sketch(on: XY) { hole = circle(center: (0, 0), diameter: shaft) }
shaft_hole = extrude(shaft_sketch, distance: 14 mm, cut: knob)
grip_sketch = sketch(on: XY) { grip = circle(center: (diameter / 2 + 1 mm, 0), diameter: 6 mm) }
grip = extrude(grip_sketch, distance: height, cut: knob)
grips = circular_pattern(grip, about: Z, count: 10)`,
  },
  {
    name: 'clip',
    asks: /\b(clip|cradle|hook)\b/i,
    shows: 'One outline with an arc for a round thing that is pushed in, pulled out to a width. For clips, cradles and hooks.',
    program: `model("Cable clip")
param cable = 8 mm
param play = 0.3 mm
param t = 2.5 mm
param width = 12 mm
param r = cable / 2 + play
param mid = t + r
# Seen from the front. The arc is more than half a circle, so the cable snaps in from above.
clip_sketch = sketch(on: XZ) {
  outline = path((-r - t, 0), (r + 16 mm, 0), (r + 16 mm, t), (r + t, t), (r + t, mid + 2 mm), (r * 0.9, mid + r * 0.435890), arc(to: (-r * 0.9, mid + r * 0.435890), center: (0, mid), turn: cw), (-r - t, mid + 2 mm))
}
clip = extrude(clip_sketch, distance: width, symmetric: true)
screw_spot = sketch(on: clip.side(outline_3)) { s = point((r + 9.5 mm, 0)) }
screw = hole(screw_spot, diameter: 3.5 mm, through: true, countersink: (7 mm, 90 deg))`,
  },
  {
    name: 'fan-guard',
    asks: /\b(fan|grille?) ?(guard|cover)?\b/i,
    shows: 'Openings that repeat around the middle: draw one, cut it, and turn the cut with circular_pattern.',
    program: `model("Fan guard")
param size = 60 mm
param spokes = 6
guard_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (size, size), corner_radius: 4 mm)
  screws = grid(circle(diameter: 4.3 mm), center: (0, 0), count: (2, 2), spacing: (50 mm, 50 mm))
}
guard = extrude(guard_sketch, distance: 3 mm)
# One opening between two spokes: from radius 8 to 26, 40 degrees wide.
opening_sketch = sketch(on: guard.top) {
  opening = path((7.518, -2.736), (24.432, -8.893), arc(to: (24.432, 8.893), center: (0, 0)), (7.518, 2.736), arc(to: (7.518, -2.736), center: (0, 0), turn: cw))
}
opening = extrude(opening_sketch, through: true, cut: guard)
openings = circular_pattern(opening, about: Z, count: spokes)`,
  },
  {
    name: 'bent-tube',
    asks: /\b(bent|elbow|(pipe|tube) bend)\b/i,
    shows: 'A tube or a bar along a bent line: a round profile at the start of the line, swept along it. A second sweep makes it hollow.',
    program: `model("Drawer handle")
param bar = 10 mm
param inside = 6 mm
param reach = 30 mm
param span = 96 mm
param bend = 14 mm
route = sketch(on: XZ) {
  way = path((0, 0), (0, reach - bend), arc(to: (bend, reach), center: (bend, reach - bend), turn: cw), (span - bend, reach), arc(to: (span, reach - bend), center: (span - bend, reach - bend), turn: cw), (span, 0), closed: false)
}
bar_sketch = sketch(on: XY) { round = circle(center: (0, 0), diameter: bar) }
handle = sweep(bar_sketch, path: route)
bore_sketch = sketch(on: XY) { bore = circle(center: (0, 0), diameter: inside) }
bore = sweep(bore_sketch, path: route, cut: handle)`,
  },
  {
    name: 'square-to-round',
    asks: /\b(funnel|transition|duct adapter|square to round)\b/i,
    shows: 'A shape that changes from one outline to another, made hollow: a loft between two planes, and a smaller loft cut from it.',
    program: `model("Hose adapter")
param side = 50 mm
param hose = 32 mm
param height = 45 mm
param wall = 2 mm
high_plane = plane(XY, offset: height)
low = sketch(on: XY) { square = rect(center: (0, 0), size: (side, side), corner_radius: 6 mm) }
high = sketch(on: high_plane) { round = circle(center: (0, 0), diameter: hose) }
adapter = loft(low, high)
low_inside = sketch(on: XY) { square = rect(center: (0, 0), size: (side - 2 * wall, side - 2 * wall), corner_radius: 4 mm) }
high_inside = sketch(on: high_plane) { round = circle(center: (0, 0), diameter: hose - 2 * wall) }
hollow = loft(low_inside, high_inside, cut: adapter)`,
  },
  {
    name: 'screw-thread',
    asks: /\b(thread(ed)?|nut)\b/i,
    shows: 'A real thread on a rod, and the same thread in a hole, with play so that they turn after printing.',
    program: `model("Bottle neck and cap")
param play = 0.3 mm
# The rod is as thick as the size says: M20 is 20 mm. The thread starts at its free end.
neck_sketch = sketch(on: XY) { rim = circle(center: (0, 0), diameter: 28 mm) }
neck = extrude(neck_sketch, distance: 4 mm)
rod_sketch = sketch(on: neck.top) { rod = circle(center: (0, 0), diameter: 20 mm) }
rod = extrude(rod_sketch, distance: 16 mm, join: neck)
outside = thread(rod.side(rod), size: "M20", pitch: 2.5 mm, length: 13 mm, clearance: play, real: true)
# The hole is narrower than the size: the diameter minus 1.0825 times the pitch, plus the play. It must be a hole step.
cap_sketch = sketch(on: XY) { outline = circle(center: (40 mm, 0), diameter: 28 mm) }
cap = extrude(cap_sketch, distance: 14 mm)
cap_spot = sketch(on: cap.top) { middle = point((40 mm, 0)) }
cap_hole = hole(cap_spot, diameter: 17.294 mm + play, depth: 11 mm)
inside = thread(cap_hole, size: "M20", pitch: 2.5 mm, type: internal, clearance: play, real: true)`,
  },
  {
    name: 'gear-wheel',
    asks: /\bgears?\b/i,
    shows: 'Two gears that run together. The second one gets its place and the turn of its teeth from the first.',
    program: `model("Two gears")
param tooth_size = 1.5 mm
param thick = 6 mm
param shaft = 5 mm
small_sketch = sketch(on: XY) {
  pinion = gear(center: (0, 0), teeth: 15, module: tooth_size)
  bore = circle(center: (0, 0), diameter: shaft)
}
small_gear = extrude(small_sketch, distance: thick)
param apart = tooth_size * (15 + 36) / 2   # between the two axes
large_sketch = sketch(on: XY) {
  wheel = gear(teeth: 36, meets: small_sketch.pinion)
  bore = circle(center: (apart, 0), diameter: shaft)
}
large_gear = extrude(large_sketch, distance: thick)`,
  },
  {
    name: 'planetary-gears',
    asks: /\b(planetary|planet gears?|epicyclic|ring gears?|sun gears?|internal gears?)\b/i,
    shows: 'A sun gear with a knob turns three planets, which roll round inside a ring and take a slow carrier with a pointer along. All parts go in from above.',
    program: `model("Planetary gears")
param tooth_size = 1.5 mm
# The ring has the teeth of the sun and twice those of a planet: 15 + 2 * 15 = 45. Sun and ring together, 60, can be divided by the 3 planets.
# The carrier turns 15 / (15 + 45) times as fast as the sun: once for 4 turns.
param far = tooth_size * (15 + 15) / 2 # from the sun to a planet
param outside = 80 mm
param base = 4 mm
param thick = 8 mm
param axle = 8 mm
param pin = 6 mm
param gear_z = base + 0.3 mm
param top = base + thick + 1 mm # the upper edge of the ring
floor_sketch = sketch(on: XY) {
  rim = circle(center: (0, 0), diameter: outside)
  bore = circle(center: (0, 0), diameter: axle + sliding)
}
housing = extrude(floor_sketch, distance: base)
gear_plane = plane(XY, offset: gear_z)
sun_sketch = sketch(on: gear_plane) { teeth = gear(center: (0, 0), teeth: 15, module: tooth_size) }
sun = extrude(sun_sketch, distance: thick)
planet_1_sketch = sketch(on: gear_plane) {
  teeth = gear(teeth: 15, meets: sun_sketch.teeth, toward: 0 deg)
  bore = circle(center: (far, 0), diameter: pin + sliding)
}
planet_1 = extrude(planet_1_sketch, distance: thick)
planet_2_sketch = sketch(on: gear_plane) {
  teeth = gear(teeth: 15, meets: sun_sketch.teeth, toward: 120 deg)
  bore = circle(center: (far * cos(120 deg), far * sin(120 deg)), diameter: pin + sliding)
}
planet_2 = extrude(planet_2_sketch, distance: thick)
planet_3_sketch = sketch(on: gear_plane) {
  teeth = gear(teeth: 15, meets: sun_sketch.teeth, toward: 240 deg)
  bore = circle(center: (far * cos(240 deg), far * sin(240 deg)), diameter: pin + sliding)
}
planet_3 = extrude(planet_3_sketch, distance: thick)
# The ring lies round planet 1, and its middle is back at the sun.
ring_plane = plane(XY, offset: base)
ring_sketch = sketch(on: ring_plane) {
  rim = circle(center: (0, 0), diameter: outside)
  teeth = gear(teeth: 45, inside: true, meets: planet_1_sketch.teeth, toward: 180 deg)
}
ring_wall = extrude(ring_sketch, distance: top - base, join: housing)
# The sun and its axle are one part: the axle turns in the floor and carries the knob.
axle_sketch = sketch(on: XY) { round = circle(center: (0, 0), diameter: axle) }
sun_axle = extrude(axle_sketch, distance: top + 18 mm, join: sun)
# The carrier lies on the ring, and its pins hang down into the planets.
carrier_plane = plane(XY, offset: top + 0.5 mm)
carrier_sketch = sketch(on: carrier_plane) {
  outline = circle(center: (0, 0), diameter: 2 * far + 16 mm)
  bore = circle(center: (0, 0), diameter: axle + sliding)
}
carrier = extrude(carrier_sketch, distance: 4 mm)
pin_plane = plane(XY, offset: base + 1 mm)
pin_sketch = sketch(on: pin_plane) { pins = ring(circle(diameter: pin), center: (0, 0), diameter: 2 * far, count: 3) }
pins = extrude(pin_sketch, distance: top - base, join: carrier)
pointer_sketch = sketch(on: carrier_plane) { outline = hull(circle(center: (far, 0), diameter: 14), circle(center: (outside / 2 - 3 mm, 0), diameter: 4)) }
pointer = extrude(pointer_sketch, distance: 4 mm, join: carrier)
# The knob is pressed on the axle and keeps the carrier down.
knob_plane = plane(XY, offset: top + 5 mm)
knob_sketch = sketch(on: knob_plane) {
  outline = circle(center: (0, 0), diameter: 26)
  bore = circle(center: (0, 0), diameter: axle + tight)
}
knob = extrude(knob_sketch, distance: 13 mm)
knob_soft = fillet(edge(knob.top, knob.side(outline)), radius: 3 mm)
turn = hinge(sun, on: housing, axis: Z, at: (0, 0, 0))
knob_on = attach(knob, to: sun)
carrier_turn = hinge(carrier, on: housing, axis: Z, at: (0, 0, 0))
planet_1_turn = hinge(planet_1, on: carrier, axis: planet_1.side(bore))
planet_2_turn = hinge(planet_2, on: carrier, axis: planet_2.side(bore))
planet_3_turn = hinge(planet_3, on: carrier, axis: planet_3.side(bore))
mesh_1 = gears(sun, planet_1)
mesh_2 = gears(sun, planet_2)
mesh_3 = gears(sun, planet_3)
# The ring stands still, so the planets take the carrier round.
ring_mesh = gears(planet_1, housing)`,
  },
  {
    name: 'gear-and-rack',
    asks: /\b(rack and pinion|pinion|toothed (rack|bar)|gear rack|linear actuator)\b/i,
    shows: 'A gear that pushes a straight bar with teeth: a turn becomes a slide.',
    program: `model("Gear and rack")
param tooth_size = 1.5 mm
param thick = 8 mm
param shaft = 6 mm
small = sketch(on: XY) {
  pinion = gear(center: (0, 0), teeth: 18, module: tooth_size)
  bore = circle(center: (0, 0), diameter: shaft)
}
pinion = extrude(small, distance: thick)
bar_sketch = sketch(on: XY) {
  bar = rack(teeth: 20, meets: small.pinion, toward: -90 deg, base: 6 mm)
}
bar = extrude(bar_sketch, distance: thick)
drive = gears(pinion, bar)`,
  },
  {
    name: 'worm-drive',
    asks: /\b(worm|(very|really) slow(ly)?|self[- ]locking)\b/i,
    shows: 'A worm that turns a wheel 30 times slower, the wheel on a post. The wheel cannot turn the worm back.',
    program: `model("Worm drive")
# The worm lies along X on YZ planes, and its wheel lies flat. One turn of the worm moves the wheel by one tooth: 30 to 1.
param tooth = 1.5 mm
param thick = 10 mm
param high = 20 mm # the axis of the worm above the ground
param post = 8 mm
worm_plane = plane(YZ, offset: -20 mm)
worm_sketch = sketch(on: worm_plane) {
  screw = worm(center: (0, high), module: tooth)
  bore = circle(center: screw, diameter: 5 mm + tight)
}
screw = extrude(worm_sketch, distance: 40 mm)
# Half its thickness below the axis of the worm. Its place and its slanted teeth follow from the worm.
wheel_plane = plane(XY, offset: high - thick / 2)
wheel_sketch = sketch(on: wheel_plane) {
  wheel = gear(teeth: 30, meets: worm_sketch.screw)
  bore = circle(center: wheel, diameter: post + sliding)
}
wheel = extrude(wheel_sketch, distance: thick)
base_sketch = sketch(on: XY) { outline = rect(corner: (-32, -14), size: (64, 74), corner_radius: 4) }
base = extrude(base_sketch, distance: 5 mm)
seat_sketch = sketch(on: base.top) { seat = circle(center: wheel_sketch.wheel, diameter: post + 6 mm) }
seat_up = extrude(seat_sketch, distance: high - thick / 2 - 5.5 mm, join: base)
post_sketch = sketch(on: base.top) { pin = circle(center: wheel_sketch.wheel, diameter: post) }
post_up = extrude(post_sketch, distance: high + thick / 2 - 3 mm, join: base)
wheel_turn = hinge(wheel, on: base, axis: post_up.side(pin))
drive = gears(screw, wheel)`,
  },
  {
    name: 'belt-drive',
    asks: /\b((timing|toothed|drive) belts?|belts?[- ](drives?|driven)|belts? and (\w+ )?pulleys?|pulleys? (and|with) (a |the )?(\w+ )?belts?|(timing|toothed) pulleys?|gt2)\b/i,
    shows: 'A motor that turns a larger wheel with a toothed belt: two pulleys, the belt, and the joint that turns them together.',
    program: `model("Belt drive")
param plate_t = 6 mm
param apart = 31 mm # NEMA 17
param q = apart / 2
param post = 8 mm
param wide = 7 mm # the belt is 6
pulley_plane = plane(XY, offset: plate_t + 4 mm)
motor_sketch = sketch(on: pulley_plane) {
  small = pulley(center: (0, 0), teeth: 20)
  bore = circle(center: (0, 0), diameter: 5 mm + tight)
}
motor_pulley = extrude(motor_sketch, distance: wide)
# Its place follows from the length of the belt.
wheel_sketch = sketch(on: pulley_plane) {
  large = pulley(teeth: 60, meets: motor_sketch.small, belt: 250 mm)
  bore = circle(center: large, diameter: post + sliding)
}
wheel = extrude(wheel_sketch, distance: wide)
belt_plane = plane(XY, offset: plate_t + 4.5 mm)
belt_sketch = sketch(on: belt_plane) { loop = belt(from: motor_sketch.small, to: wheel_sketch.large) }
belt_loop = extrude(belt_sketch, distance: 6 mm)
plate_sketch = sketch(on: XY) {
  outline = rect(corner: (-26, -26), size: (124, 52), corner_radius: 4)
  pilot = circle(center: (0, 0), diameter: 22 mm + sliding)
  screws = grid(circle(diameter: 3.4), center: (0, 0), count: (2, 2), spacing: (apart, apart))
}
plate = extrude(plate_sketch, distance: plate_t)
post_sketch = sketch(on: plate.top) { pin = circle(center: wheel_sketch.large, diameter: post) }
post_up = extrude(post_sketch, distance: wide + 6 mm, join: plate)
motor_body = motor("NEMA17", at: (0, 0, 0))
bolts = screw("M3", length: plate_t + 4 mm, at: [(q, q, plate_t), (-q, q, plate_t), (-q, -q, plate_t), (q, -q, plate_t)])
motor_turn = hinge(motor_pulley, on: motor_body, axis: Z, at: (0, 0, 0))
wheel_turn = hinge(wheel, on: plate, axis: post_up.side(pin))
drive = gears(motor_pulley, wheel)`,
  },
  {
    name: 'wheels-on-an-axle',
    asks: /\b(axles?|wheels|toy (car|truck|lorry|train|tractor|bus))\b/i,
    shows: 'Two wheels that turn and stay on, and that can be put together: the axle turns in the block, and a wheel is pressed on each end.',
    program: `model("Wheels on an axle")
param wide = 30 mm # the block, along the axle
param rod = 5 mm
param wheel_d = 26 mm
param wheel_w = 8 mm
param gap = 1 mm # between a wheel and the block
param high = wheel_d / 2 # the axle above the ground
param side = wide / 2 + gap # where a wheel starts
# The axle is a part of its own and slides in from the side. Caps in one piece with a fixed axle would leave the wheels no way in.
block_plane = plane(YZ, offset: -wide / 2)
block_sketch = sketch(on: block_plane) {
  outline = rect(center: (0, high + 4 mm), size: (24 mm, 20 mm), corner_radius: 3 mm)
  bore = circle(center: (0, high), diameter: rod + loose)
}
block = extrude(block_sketch, distance: wide)
axle_plane = plane(YZ, offset: -side - wheel_w)
axle_sketch = sketch(on: axle_plane) { round = circle(center: (0, high), diameter: rod) }
axle = extrude(axle_sketch, distance: 2 * (side + wheel_w))
right_plane = plane(YZ, offset: side)
right_sketch = sketch(on: right_plane) {
  tyre = circle(center: (0, high), diameter: wheel_d)
  bore = circle(center: (0, high), diameter: rod + tight)
}
right_wheel = extrude(right_sketch, distance: wheel_w)
left_wheel = move(right_wheel, by: (-2 * side - wheel_w, 0, 0), copy: true)
axle_turn = hinge(axle, on: block, axis: X, at: (0, 0, high))
right_on = attach(right_wheel, to: axle)
left_on = attach(left_wheel, to: axle)`,
  },
  {
    name: 'motor-mount',
    asks: /\b(motors?|servos?|steppers?|nema ?\d*|motori[sz]ed)\b/i,
    shows: 'A motor under a plate: the hole for its pilot, its four screws, and a wheel that its shaft turns.',
    program: `model("Motor mount")
param plate_t = 6 mm
param apart = 31 mm # NEMA 17
param q = apart / 2
plate_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (60, 60), corner_radius: 4)
  pilot = circle(center: (0, 0), diameter: 22 mm + sliding)
  screws = grid(circle(diameter: 3.4), center: (0, 0), count: (2, 2), spacing: (apart, apart))
}
plate = extrude(plate_sketch, distance: plate_t)
# It hangs under the plate, its shaft up through it.
drive = motor("NEMA17", at: (0, 0, 0))
# Its screw holes are 4.5 mm deep.
bolts = screw("M3", length: plate_t + 4 mm, at: [(q, q, plate_t), (-q, q, plate_t), (-q, -q, plate_t), (q, -q, plate_t)])
wheel_plane = plane(XY, offset: plate_t + 6 mm)
wheel_sketch = sketch(on: wheel_plane) {
  rim = circle(center: (0, 0), diameter: 34)
  bore = circle(center: (0, 0), diameter: 5 mm + tight)
}
wheel = extrude(wheel_sketch, distance: 10 mm)
turn = hinge(wheel, on: drive, axis: Z, at: (0, 0, plate_t), from: 0 deg, to: 360 deg)`,
  },
  {
    name: 'robot-arm',
    asks: /\b(robots?|robotic|grippers?|cranes?|arms?|levers?)\b/i,
    shows: 'The look of a printed machine: a turned foot, a fork that grows out of it, and a thick arm with a waist and soft edges that turns in it.',
    program: `model("Robot arm")
param joint = 60 mm # the round end at the shoulder
param wrist = 40 mm
param reach = 120 mm
param shoulder = 95 mm # height of its axis
param arm_width = 30 mm
param cheek = 12 mm # each side of the fork
param fork_width = arm_width + 2 * sliding + 2 * cheek
param pin = 12 mm
foot_sketch = sketch(on: XZ) {
  axis = line((0, 0), (0, 10), construction: true)
  outline = path((0, 0), (66, 0), (66, 6), arc(to: (48, 24), center: (66, 24), turn: cw), (48, 34), (0, 34))
}
foot = revolve(foot_sketch, axis: foot_sketch.axis)
foot_rim = chamfer(edges(foot, furthest: -Z), distance: 0.8 mm)
# One outline for the fork, from inside the foot up round the axis. Round it, then join it, then open it for the arm.
fork_sketch = sketch(on: XZ) { outline = hull(circle(center: (0, shoulder), diameter: joint), circle(center: (0, 42), diameter: 70), waist: 50) }
fork = extrude(fork_sketch, distance: fork_width, symmetric: true)
fork_soft = fillet(edges(fork), radius: 5 mm)
base = union(foot, fork)
gap_sketch = sketch(on: YZ) { slit = arch(foot: (0, shoulder + joint), center: (0, 53), width: arm_width + 2 * sliding) }
gap = extrude(gap_sketch, distance: 200 mm, symmetric: true, cut: foot)
arm_sketch = sketch(on: XZ) { outline = hull(circle(center: (0, shoulder), diameter: joint), circle(center: (0, shoulder + reach), diameter: wrist), waist: 32) }
arm = extrude(arm_sketch, distance: arm_width, symmetric: true)
arm_soft = fillet(edges(arm), radius: 7 mm)
bore_sketch = sketch(on: XZ) { bore = circle(center: (0, shoulder), diameter: pin + sliding) }
arm_bore = extrude(bore_sketch, through: true, cut: arm)
pin_sketch = sketch(on: XZ) { rod = circle(center: (0, shoulder), diameter: pin) }
axle = extrude(pin_sketch, distance: fork_width, symmetric: true)
fork_hole = sketch(on: XZ) { bore = circle(center: (0, shoulder), diameter: pin + tight) }
fork_bore = extrude(fork_hole, through: true, cut: foot)
lift = hinge(arm, on: foot, axis: axle.side(rod), from: -70 deg, to: 70 deg)
hold = attach(axle, to: foot)`,
  },
  {
    name: 'crank-and-slide',
    asks: /\b(cranks?|\w*-?cranked|crankshafts?|(connecting|push) ?rods?|linkages?|pistons?|automat(a|ons?)|wipers?)\b/i,
    shows: 'A crank that is turned round and moves a slide up and down through a rod. The rod has a hinge at both ends, and a cap on each pin holds it. All of it can be put together.',
    program: `model("Crank and slide")
param plate_t = 6 mm
param stroke = 16 mm # how far the slide goes
param reach = stroke / 2 # from the axis of the crank to its pin
param rod_long = 38 mm
param axis_z = 28 mm
param pin = 5 mm
param low = axis_z - reach # the pin of the crank, drawn at its lowest
param high = low + rod_long # the pin of the slide
# Layers from the back to the front: handle, plate, crank and slide, rod, caps. So nothing meets on the way round.
param mid = plate_t + 0.5 mm
param thick = 5 mm
param rod_at = mid + thick + 0.5 mm
param cap_at = rod_at + thick + 0.5 mm
param front = cap_at + 4 mm
plate_sketch = sketch(on: XZ) { outline = rect(corner: (-30, 0), size: (60, 108), corner_radius: 8) }
plate = extrude(plate_sketch, distance: plate_t)
guide_plane = plane(XZ, offset: plate_t)
guide_sketch = sketch(on: guide_plane) { block = rect(corner: (-14, 84), size: (28, 18), corner_radius: 3) }
guide = extrude(guide_sketch, distance: 11 mm, join: plate)
channel_sketch = sketch(on: XY) { slot = rect(center: (0, -mid - thick / 2), size: (12 mm + 2 * sliding, thick + 2 * sliding)) }
channel = extrude(channel_sketch, through: true, cut: plate)
bore_sketch = sketch(on: XZ) { bore = circle(center: (0, axis_z), diameter: 8 mm + sliding) }
bore = extrude(bore_sketch, through: true, cut: plate)
# The crank: a disc, a pin in front, and a shaft through the plate to the handle.
crank_plane = plane(XZ, offset: mid)
crank_sketch = sketch(on: crank_plane) { disc = circle(center: (0, axis_z), diameter: 28 mm) }
crank = extrude(crank_sketch, distance: thick)
crank_rim = chamfer(edges(crank.top), distance: 0.8 mm)
crank_pin_sketch = sketch(on: crank_plane) { round = circle(center: (0, low), diameter: pin) }
crank_pin = extrude(crank_pin_sketch, distance: front - mid, join: crank)
back_plane = plane(XZ, offset: -10.5 mm)
shaft_sketch = sketch(on: back_plane) { round = circle(center: (0, axis_z), diameter: 8 mm) }
shaft = extrude(shaft_sketch, distance: mid + 10.5 mm, join: crank)
handle_sketch = sketch(on: back_plane) {
  outline = hull(circle(center: (0, axis_z), diameter: 18), circle(center: (36, axis_z), diameter: 14))
  hole_s = circle(center: (0, axis_z), diameter: 8 mm + tight)
}
handle = extrude(handle_sketch, distance: 10 mm)
# The slide goes up into the guide from below, before the crank is there.
slide_sketch = sketch(on: crank_plane) { bar = rect(corner: (-6, high - 5 mm), size: (12, 70), corner_radius: 2) }
slide = extrude(slide_sketch, distance: thick)
slide_pin_sketch = sketch(on: crank_plane) { round = circle(center: (0, high), diameter: pin) }
slide_pin = extrude(slide_pin_sketch, distance: front - mid, join: slide)
rod_plane = plane(XZ, offset: rod_at)
rod_sketch = sketch(on: rod_plane) {
  outline = hull(circle(center: (0, low), diameter: 11), circle(center: (0, high), diameter: 11))
  low_eye = circle(center: (0, low), diameter: pin + sliding)
  high_eye = circle(center: (0, high), diameter: pin + sliding)
}
rod = extrude(rod_sketch, distance: thick)
cap_plane = plane(XZ, offset: cap_at)
low_cap_sketch = sketch(on: cap_plane) {
  edge_c = circle(center: (0, low), diameter: 10)
  bore = circle(center: (0, low), diameter: pin + tight)
}
low_cap = extrude(low_cap_sketch, distance: 4 mm)
cap_rim = chamfer(edge(low_cap.top, low_cap.side(edge_c)), distance: 0.6 mm)
high_cap = move(low_cap, by: (0, 0, rod_long), copy: true)
# The crank leads. The rod closes the loop with its second hinge, and the slide follows.
turn = hinge(crank, on: plate, axis: -Y, at: (0, 0, axis_z))
low_end = hinge(rod, on: crank, axis: -Y, at: (0, 0, low))
high_end = hinge(rod, on: slide, axis: -Y, at: (0, 0, high))
up_down = slider(slide, on: plate, along: Z, to: stroke)
handle_on = attach(handle, to: crank)
low_cap_on = attach(low_cap, to: crank)
high_cap_on = attach(high_cap, to: slide)`,
  },
  {
    name: 'cam-and-follower',
    asks: /\b(cams?|camshafts?|followers?|music box)\b/i,
    shows: 'A cam on a shaft lifts a part that falls back by its own weight. More cams go on the same shaft, each turned further. All of it can be put together: the shaft goes in from the side, through the cam.',
    program: `model("Cam and follower")
param wide = 50 mm # inside, between the walls
param wall = 5 mm
param deep = 34 mm
param high = 62 mm # up to the top plate
param axis_z = 26 mm
param rod = 6 mm
param cam_r = 11 mm
param off = 5 mm # how far the middle of the cam lies beside the shaft: the lift is twice this
param stem = 8 mm
param low = axis_z + cam_r - off # the foot of the follower at its lowest
param side = wide / 2
# The frame is one part, open in front and at the back.
frame_sketch = sketch(on: XZ) {
  outline = rect(corner: (-side - wall, 0), size: (wide + 2 * wall, high + wall), corner_radius: 4)
  room = rect(corner: (-side, wall), size: (wide, high - wall), corner_radius: 2)
}
frame = extrude(frame_sketch, distance: deep, symmetric: true)
shaft_hole = sketch(on: YZ) { bore = circle(center: (0, axis_z), diameter: rod + sliding) }
shaft_bore = extrude(shaft_hole, through: true, cut: frame)
stem_spot = sketch(on: frame.side(outline_top)) { spot = point((0, 0)) }
stem_bore = hole(stem_spot, diameter: stem + sliding, depth: wall + 1 mm)
# The cam is drawn with its thick side down, so the follower starts at its lowest.
cam_plane = plane(YZ, offset: -4 mm)
cam_sketch = sketch(on: cam_plane) {
  disc = circle(center: (0, axis_z - off), diameter: 2 * cam_r)
  bore = circle(center: (0, axis_z), diameter: rod + tight)
}
cam = extrude(cam_sketch, distance: 8 mm)
shaft_plane = plane(YZ, offset: -side - wall - 1 mm)
shaft_sketch = sketch(on: shaft_plane) { round = circle(center: (0, axis_z), diameter: rod) }
shaft = extrude(shaft_sketch, distance: wide + 2 * wall + 12 mm)
handle_plane = plane(YZ, offset: side + wall + 1 mm)
handle_sketch = sketch(on: handle_plane) {
  outline = hull(circle(center: (0, axis_z), diameter: 14), circle(center: (24, axis_z), diameter: 11))
  bore = circle(center: (0, axis_z), diameter: rod + tight)
}
handle = extrude(handle_sketch, distance: 8 mm)
# A wide foot, so that the cam always has something to push. The figure is pressed on the stem from above and stops it from falling out.
foot_sketch = sketch(on: XZ) {
  axis = line((0, 0), (0, 10), construction: true)
  outline = path((0, low), (13, low), (13, low + 3 mm), (stem / 2, low + 6 mm), (stem / 2, high + wall + 20 mm), (0, high + wall + 20 mm))
}
foot = revolve(foot_sketch, axis: foot_sketch.axis)
figure_plane = plane(XY, offset: high + wall + 2 mm)
figure_sketch = sketch(on: figure_plane) {
  outline = circle(center: (0, 0), diameter: 22)
  bore = circle(center: (0, 0), diameter: stem + tight)
}
figure = extrude(figure_sketch, distance: 18 mm)
figure_soft = fillet(edge(figure.top, figure.side(outline)), radius: 6 mm)
turn = hinge(shaft, on: frame, axis: X, at: (0, 0, axis_z))
cam_on = attach(cam, to: shaft)
handle_on = attach(handle, to: shaft)
up_down = slider(foot, on: frame, along: Z, to: 2 * off)
figure_on = attach(figure, to: foot)
lift = rests(foot, on: cam)`,
  },
  {
    name: 'motor-inside-an-arm',
    asks: /\b(robots?|robotic|arms?|grippers?)\b[\s\S]*\b(motors?|servos?)\b|\b(motors?|servos?)\b[\s\S]*\b(robots?|robotic|arms?|grippers?)\b/i,
    shows: 'A hollow, rounded arm with a motor inside: blocks that carry its tabs, a cover with a window for the shaft, a way out for the cable, and the next part on the shaft. Every arm that carries a motor is made this way.',
    program: `model("Arm with its motor inside")
param reach = 110 mm # between its two axes
param wall = 2.4 mm
param behind = 16 mm # room for the motor behind its tabs
param front = 7.2 mm # and in front of them, up to the cover
param seat = wall + behind # the tabs lie here, counted from the back
param deep = seat + front
# The housing: round its back edge first, then hollow it, open at the front.
arm_sketch = sketch(on: XZ) { outline = hull(circle(center: (0, 0), diameter: 40), circle(center: (0, reach), diameter: 34), waist: 28) }
arm = extrude(arm_sketch, distance: deep)
arm_soft = fillet(edges(arm.bottom), radius: 6 mm)
hollow = shell(arm, open: arm.top, thickness: wall)
# Two blocks carry the tabs of the motor, which goes in from the front. Two posts take the screws of the cover.
seat_plane = plane(XZ, offset: seat)
block_sketch = sketch(on: seat_plane) {
  above = rect(center: (0, reach + 9.6 mm), size: (12, 5.6))
  below = rect(center: (0, reach - 20.8 mm), size: (12, 7.4))
}
blocks = extrude(block_sketch, distance: behind + 1 mm, flip: true, join: arm)
pilot_sketch = sketch(on: seat_plane) {
  above = circle(center: (0, reach + 8.5 mm), diameter: 1.6)
  below = circle(center: (0, reach - 19.5 mm), diameter: 1.6)
}
pilots = extrude(pilot_sketch, distance: 9 mm, flip: true, cut: arm)
cover_plane = plane(XZ, offset: deep)
post_sketch = sketch(on: cover_plane) { posts = grid(circle(diameter: 8), center: (0, 48 mm), count: (1, 2), spacing: (0, 44)) }
posts = extrude(post_sketch, distance: deep - 1 mm, flip: true, join: arm)
insert_sketch = sketch(on: cover_plane) { holes = grid(circle(diameter: 4), center: (0, 48 mm), count: (1, 2), spacing: (0, 44)) }
insert_holes = extrude(insert_sketch, distance: 6.7 mm, flip: true, cut: arm)
# The cover has the same outline. Its window lets the shaft out.
cover_sketch = sketch(on: cover_plane) { outline = hull(circle(center: (0, 0), diameter: 40), circle(center: (0, reach), diameter: 34), waist: 28) }
cover = extrude(cover_sketch, distance: wall)
cover_soft = fillet(edges(cover.top), radius: 1.6 mm)
cover_holes_sketch = sketch(on: cover_plane) {
  window = circle(center: (0, reach), diameter: 13)
  screws = grid(circle(diameter: 3.4), center: (0, 48 mm), count: (1, 2), spacing: (0, 44))
}
cover_holes = extrude(cover_holes_sketch, distance: wall, cut: cover)
# The cable leaves at the lower axis, where the arm bends it least.
exit_sketch = sketch(on: XZ) { hole = circle(center: (0, 0), diameter: 8) }
exit = extrude(exit_sketch, distance: wall, cut: arm)
servo = motor("SG90", at: (0, -seat, reach), facing: -Y, turn: -90 deg)
servo_screws = screw("M2", length: 8 mm, facing: -Y, at: [(0, -seat - 2.5 mm, reach + 8.5 mm), (0, -seat - 2.5 mm, reach - 19.5 mm)])
inserts = insert("M3", facing: -Y, at: [(0, -deep, 26 mm), (0, -deep, 70 mm)])
cover_screws = screw("M3", length: 8 mm, facing: -Y, at: [(0, -deep - wall, 26 mm), (0, -deep - wall, 70 mm)])
# The hand turns just clear of the cover.
hand_plane = plane(XZ, offset: deep + wall + sliding)
hand_sketch = sketch(on: hand_plane) { outline = hull(circle(center: (0, reach), diameter: 30), circle(center: (0, reach + 60 mm), diameter: 18)) }
hand = extrude(hand_sketch, distance: 14 mm)
hand_soft = fillet(edges(hand.top), radius: 4 mm)
# A hub on it goes in through the window, so that the shaft holds it well.
hub_sketch = sketch(on: hand_plane) { hub = circle(center: (0, reach), diameter: 11) }
hub = extrude(hub_sketch, distance: 2.8 mm, flip: true, join: hand)
hand_bore_sketch = sketch(on: hand_plane) { bore = circle(center: (0, reach), diameter: 4.8 mm + tight) }
hand_bore = extrude(hand_bore_sketch, through: true, cut: hand)
bend = hinge(hand, on: servo, from: -90 deg, to: 90 deg)`,
  },
  {
    name: 'cable-in-a-groove',
    asks: /\b(cables?|wires?|wiring|cords?)\b/i,
    shows: 'A cable from place to place, the groove it is laid in, small tabs that hold it down and a slot where it leaves through a wall.',
    program: `model("Cable in a base")
param width = 110 mm
param depth = 60 mm
param thick = 9 mm
param wall = 3 mm
param wire = 4 mm # over its sleeve
param low = thick - 1.6 mm - wire / 2 # the middle of the cable: the holding tabs fit over it
param out = 14 mm # how high it leaves through the back wall
base_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (width, depth), corner_radius: 6 mm) }
base = extrude(base_sketch, distance: thick)
back_sketch = sketch(on: base.top) { outline = rect(center: (0, depth / 2 - wall / 2), size: (70 mm, wall)) }
back = extrude(back_sketch, distance: 20 mm, join: base)
# The cable first, from the front edge to behind the back wall. It turns only where there is room for its bends.
power = cable(from: (-30 mm, -depth / 2, low), to: (15 mm, depth / 2 + 8 mm, thick + out), via: [(-30 mm, -10 mm, low), (15 mm, -10 mm, low), (15 mm, 8 mm, low), (15 mm, 20 mm, thick + out)], diameter: wire, bend: 8 mm)
# Then its room: a groove that is open above, also in the wall. Without open: it is a round hole all along.
groove = channel(base, cable: power, open: Z)
# Small tabs from one side and the other hold it down. They cover half of the groove, so it can be pushed in past them.
tab_plane = plane(XY, offset: thick - 1.2 mm)
tabs_sketch = sketch(on: tab_plane) {
  one = rect(center: (-31.3 mm, -22 mm), size: (2.4 mm, 5 mm))
  two = rect(center: (-10 mm, -8.7 mm), size: (5 mm, 2.4 mm))
}
tabs = extrude(tabs_sketch, distance: 1.2 mm, join: base)
soft = chamfer(edges(base.bottom), distance: 0.8 mm)`,
  },
];

/** The special things come first: a wheel with teeth is a gear, and a threaded knob needs its thread explained. */
const FIRST = ['motor-inside-an-arm', 'worm-drive', 'planetary-gears', 'screw-thread', 'gear-and-rack', 'gear-wheel', 'belt-drive', 'robot-arm', 'cam-and-follower', 'crank-and-slide', 'motor-mount', 'wheels-on-an-axle', 'bent-tube', 'square-to-round', 'box-with-lid'];

/**
 * The one recipe that a request asks for in so many words, or none. A small model that may choose for itself reads one that does not
 * suit its part, and copies it.
 */
export function recipeFor(request: string): Recipe | undefined {
  const words = request.replace(/\b(no|without)( an?| any)? \w+/gi, '');
  const rank = (r: Recipe): number => (FIRST.includes(r.name) ? FIRST.indexOf(r.name) : FIRST.length);
  return RECIPES.filter((r) => r.asks.test(words)).sort((a, b) => rank(a) - rank(b))[0];
}
