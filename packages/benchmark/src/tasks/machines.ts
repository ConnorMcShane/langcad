// Machines: motors, gears, screws and many parts that must work together (ADR-031). Many designs are right, so the checks ask what must
// hold for the machine to work: which motor moves what and how far, that the motors are screwed on, that nothing collides, and that it
// can be put together. On trial first.

import { put, type Drive } from '@cad/engine/moving';
import { about, boughtPieces, clear, cornersOf, goesTogether, middleOf, poseAt, sizeOf, sound } from '../assembly';
import type { Check, Part } from '../checks';
import { range, reach } from '../fit';
import { around, across, carried, drivenBy, lineOf, motors, motorsOf, off, screwedOn, speedOf, tipOf, turnAbout } from '../machines';
import type { Piece } from '../motion';
import type { V3 } from '../solid';
import type { Task } from '../task';

const DEG = Math.PI / 180;
const Z: V3 = [0, 0, 1];
const n = (x: number): string => String(Number(x.toFixed(1)) + 0);

// ---- Remote control car ----

interface Wheel {
  readonly id: string;
  readonly x: boolean;
  readonly y: boolean;
  /** The joints that roll it, and how fast. */
  readonly rolls: readonly { readonly drive: Drive; readonly speed: number }[];
}

/** What stands on the ground at a corner and rolls about its own middle. A wheel from the library is as good as one that is printed. */
function wheelsOf(made: readonly Piece[], p: Part): Wheel[] {
  const low = p.solid!.min[2];
  const [cx, cy] = middleOf(p.solid!);
  return [...made, ...boughtPieces(p)].flatMap((q): Wheel[] => {
    if (q.solid.min[2] > low + 0.35) return [];
    const rolls = p.built.mechanism.drives.flatMap((drive) => {
      const pose = drive.unit === 'angle' ? poseAt(p, drive, 0.2).get(q.id) : undefined;
      // To steer is no rolling: a wheel that rolls tilts what was upright.
      const speed = pose ? Math.acos(Math.max(-1, Math.min(1, pose[10]!))) / 0.2 : 0;
      return pose && speed > 0.01 && Math.abs(q.solid.moved((v) => put(pose, v)).min[2] - low) <= 0.35 ? [{ drive, speed }] : [];
    });
    const [x, y] = middleOf(q.solid);
    return rolls.length > 0 ? [{ id: q.id, x: x > cx, y: y > cy, rolls }] : [];
  });
}

/** The two wheels that the motor turns, and the other two. */
function axles(made: readonly Piece[], p: Part): { readonly driven: Wheel[]; readonly free: Wheel[]; readonly speed: number } {
  const wheels = wheelsOf(made, p);
  for (const d of motorsOf(p, '28BYJ-48').flatMap((m) => drivenBy(p, m))) {
    const driven = wheels.filter((w) => w.rolls.some((r) => r.drive.id === d.id));
    const speeds = driven.map((w) => w.rolls.find((r) => r.drive.id === d.id)!.speed);
    if (driven.length === 2 && driven[0]!.x === driven[1]!.x && driven[0]!.y !== driven[1]!.y && Math.abs(speeds[0]! - speeds[1]!) < 0.01) return { driven, free: wheels.filter((w) => w.x !== driven[0]!.x), speed: speeds[0]! };
  }
  return { driven: [], free: [], speed: 0 };
}

const car: Task = {
  id: 'machine-1-car',
  category: 'machine',
  level: 3,
  title: 'Remote control car that drives and steers',
  prompt: `Design a remote control car for 3D printing. I want to see it drive and steer in the 3D view.

- It is about 200 mm long, with its length along X, and stands on four wheels.
- A 28BYJ-48 stepper motor turns both back wheels through a pair of gears.
- An SG90 servo steers the two front wheels: both turn to the same side together, 15 degrees or more each way. They also roll freely.
- Put in the motor, the servo, and the screws that hold them.
- Nothing may collide, and I must be able to put it together.`,
  reference: `model("Remote control car")
param wheel_d = 50 mm
param axle_z = wheel_d / 2
param floor_z = 52 mm # under the plate, clear of the wheels
param floor_t = 4 mm
param back_x = -60 mm
param front_x = 60 mm
param half = 30 mm
param pivot_y = 22 mm # the two pivots of the front wheels
param rod = 6 mm
param pin = 8 mm
param motor_x = back_x + 25 mm # 12 and 28 teeth of 1.25
floor_plane = plane(XY, offset: floor_z)
floor_sketch = sketch(on: floor_plane) {
  outline = rect(corner: (-90, -half), size: (190, 2 * half), corner_radius: 5 mm)
  left_pivot = circle(center: (front_x, pivot_y), diameter: pin + sliding)
  right_pivot = circle(center: (front_x, -pivot_y), diameter: pin + sliding)
  servo_room = rect(center: (front_x + 5.5 mm, 0), size: (23.2, 12.8))
  servo_1 = circle(center: (front_x + 19.5 mm, 0), diameter: 1.6 mm)
  servo_2 = circle(center: (front_x - 8.5 mm, 0), diameter: 1.6 mm)
}
chassis = extrude(floor_sketch, distance: floor_t)
wall_plane = plane(XZ, offset: -half)
wall_sketch = sketch(on: wall_plane) { side = rect(corner: (back_x - 8 mm, 15 mm), size: (16 mm, floor_z + 1 mm - 15 mm)) }
left_wall = extrude(wall_sketch, distance: 4 mm, join: chassis)
wall_plane_2 = plane(XZ, offset: half - 4 mm)
wall_sketch_2 = sketch(on: wall_plane_2) { side = rect(corner: (back_x - 8 mm, 15 mm), size: (16 mm, floor_z + 1 mm - 15 mm)) }
right_wall = extrude(wall_sketch_2, distance: 4 mm, join: chassis)
bore_sketch = sketch(on: wall_plane) { bore = circle(center: (back_x, axle_z), diameter: rod + sliding) }
bore = extrude(bore_sketch, distance: 2 * half, cut: chassis)
# The motor hangs on this wall, its shaft towards +Y.
motor_plane = plane(XZ, offset: 5 mm)
motor_wall_sketch = sketch(on: motor_plane) {
  side = rect(corner: (motor_x - 6 mm, 2 mm), size: (22 mm, floor_z - 1 mm))
  boss = circle(center: (motor_x, axle_z), diameter: 9.4 mm)
  low_screw = circle(center: (motor_x + 8 mm, axle_z - 17.5 mm), diameter: 4.3 mm)
  high_screw = circle(center: (motor_x + 8 mm, axle_z + 17.5 mm), diameter: 4.3 mm)
}
motor_wall = extrude(motor_wall_sketch, distance: 3 mm, join: chassis)
drive_motor = motor("28BYJ-48", at: (motor_x, -8 mm, axle_z), facing: Y, turn: 90 deg)
motor_screws = screw("M4", length: 8 mm, at: [(motor_x + 8 mm, -5 mm, axle_z - 17.5 mm), (motor_x + 8 mm, -5 mm, axle_z + 17.5 mm)], facing: Y)
motor_nuts = nut("M4", at: [(motor_x + 8 mm, -9 mm, axle_z - 17.5 mm), (motor_x + 8 mm, -9 mm, axle_z + 17.5 mm)], facing: -Y)
gear_plane = plane(XZ, offset: 4.5 mm)
axle_gear_sketch = sketch(on: gear_plane) {
  teeth = gear(center: (back_x, axle_z), teeth: 28, module: 1.25 mm)
  bore = circle(center: (back_x, axle_z), diameter: rod + tight)
}
axle_gear = extrude(axle_gear_sketch, distance: 6 mm, flip: true)
pinion_sketch = sketch(on: gear_plane) {
  teeth = gear(teeth: 12, meets: axle_gear_sketch.teeth)
  bore = circle(center: teeth, diameter: 5 mm + tight)
}
pinion = extrude(pinion_sketch, distance: 6 mm, flip: true)
axle_sketch = sketch(on: XZ) { round = circle(center: (back_x, axle_z), diameter: rod) }
axle = extrude(axle_sketch, distance: 92 mm, symmetric: true)
wheel_plane = plane(XZ, offset: -45 mm)
wheel_sketch = sketch(on: wheel_plane) {
  tyre = circle(center: (back_x, axle_z), diameter: wheel_d)
  bore = circle(center: (back_x, axle_z), diameter: rod + tight)
}
back_left = extrude(wheel_sketch, distance: 12 mm)
back_right = move(back_left, by: (0, -78 mm, 0), copy: true)
front_wheel_sketch = sketch(on: wheel_plane) {
  tyre = circle(center: (front_x, axle_z), diameter: wheel_d)
  bore = circle(center: (front_x, axle_z), diameter: rod + sliding)
}
front_left = extrude(front_wheel_sketch, distance: 12 mm)
front_right = move(front_left, by: (0, -78 mm, 0), copy: true)
# Each front wheel turns on a stub of a knuckle, and the knuckle turns in the plate.
post_plane = plane(XY, offset: 18 mm)
post_sketch = sketch(on: post_plane) { round = circle(center: (front_x, pivot_y), diameter: pin) }
left_knuckle = extrude(post_sketch, distance: 50 mm)
collar_plane = plane(XY, offset: floor_z - 4.5 mm)
collar_sketch = sketch(on: collar_plane) { round = circle(center: (front_x, pivot_y), diameter: 12 mm) }
collar = extrude(collar_sketch, distance: 4 mm, join: left_knuckle)
stub_plane = plane(XZ, offset: -49.5 mm)
stub_sketch = sketch(on: stub_plane) { round = circle(center: (front_x, axle_z), diameter: rod) }
stub = extrude(stub_sketch, distance: 27.5 mm, join: left_knuckle)
cap_plane = plane(XZ, offset: -46 mm)
cap_sketch = sketch(on: cap_plane) {
  edge = circle(center: (front_x, axle_z), diameter: 12 mm)
  bore = circle(center: (front_x, axle_z), diameter: rod + tight)
}
left_cap = extrude(cap_sketch, distance: 3 mm, flip: true)
right_cap = move(left_cap, by: (0, -95 mm, 0), copy: true)
turned_knuckle = rotate(left_knuckle, about: Z, angle: 180 deg, copy: true)
right_knuckle = move(turned_knuckle, by: (2 * front_x, 0, 0))
steer_servo = motor("SG90", at: (front_x, 0, floor_z + floor_t))
servo_screws = screw("M2", length: 6 mm, at: [(front_x + 19.5 mm, 0, floor_z + floor_t + 2.5 mm), (front_x - 8.5 mm, 0, floor_z + floor_t + 2.5 mm)])
steer_plane = plane(XY, offset: floor_z + floor_t + 7 mm)
servo_gear_sketch = sketch(on: steer_plane) {
  teeth = gear(center: (front_x, 0), teeth: 20, module: 1 mm)
  bore = circle(center: (front_x, 0), diameter: 4.8 mm + tight)
}
servo_gear = extrude(servo_gear_sketch, distance: 5 mm)
left_gear_sketch = sketch(on: steer_plane) {
  teeth = gear(teeth: 24, meets: servo_gear_sketch.teeth, toward: 90 deg)
  bore = circle(center: teeth, diameter: pin + tight)
}
left_gear = extrude(left_gear_sketch, distance: 5 mm)
right_gear_sketch = sketch(on: steer_plane) {
  teeth = gear(teeth: 24, meets: servo_gear_sketch.teeth, toward: -90 deg)
  bore = circle(center: teeth, diameter: pin + tight)
}
right_gear = extrude(right_gear_sketch, distance: 5 mm)
motor_turn = hinge(pinion, on: drive_motor, axis: Y, at: (motor_x, 0, axle_z))
axle_turn = hinge(axle_gear, on: chassis, axis: Y, at: (back_x, 0, axle_z))
drive = gears(pinion, axle_gear)
axle_fit = attach(axle, to: axle_gear)
back_left_fit = attach(back_left, to: axle)
back_right_fit = attach(back_right, to: axle)
steer = hinge(servo_gear, on: steer_servo, axis: Z, at: (front_x, 0, 0), from: -30 deg, to: 30 deg)
left_turn = hinge(left_gear, on: chassis, axis: Z, at: (front_x, pivot_y, 0))
right_turn = hinge(right_gear, on: chassis, axis: Z, at: (front_x, -pivot_y, 0))
left_steer = gears(servo_gear, left_gear)
right_steer = gears(servo_gear, right_gear)
left_fit = attach(left_knuckle, to: left_gear)
right_fit = attach(turned_knuckle, to: right_gear)
left_roll = hinge(front_left, on: left_knuckle, axis: Y, at: (front_x, 0, axle_z))
right_roll = hinge(front_right, on: turned_knuckle, axis: Y, at: (front_x, 0, axle_z))
left_cap_fit = attach(left_cap, to: left_knuckle)
right_cap_fit = attach(right_cap, to: turned_knuckle)
`,
  traps: [
    { what: 'the motor turns only its own gear', change: (r) => r.replace(/drive = gears[^\n]*\n/, ''), caughtBy: ['drives', 'clear'] },
    { what: 'one back wheel is not on the axle', change: (r) => r.replace(/back_left_fit = [^\n]*\n/, ''), caughtBy: ['stands', 'drives'] },
    { what: 'one front wheel does not steer', change: (r) => r.replace(/right_steer = [^\n]*\n/, ''), caughtBy: ['steers'] },
    { what: 'it steers a little', change: (r) => r.replace('from: -30 deg, to: 30 deg', 'from: -8 deg, to: 8 deg'), caughtBy: ['steers'] },
    { what: 'the front wheels do not roll', change: (r) => r.replace(/(left|right)_roll = hinge\((\w+), on: (\w+),[^\n]*/g, '$1_roll = attach($2, to: $3)'), caughtBy: ['stands'] },
    { what: 'no screws for the servo', change: (r) => r.replace(/servo_screws = [^\n]*\n/, ''), caughtBy: ['held'] },
    { what: 'the front wheels hit the plate', change: (r) => r.replace('param floor_z = 52 mm', 'param floor_z = 47 mm').replace('param half = 30 mm', 'param half = 40 mm'), caughtBy: ['clear'] },
  ],
  checks: [
    sound(8, (p) => wheelsOf([], p).length),
    about('size', 'About 200 mm long', '170 to 230 mm along X', (_made, p) => {
      const long = sizeOf(p.solid!)[0];
      return { pass: long >= 170 && long <= 230, actual: `${n(long)} mm` };
    }, { group: 'size' }),
    motors({ '28BYJ-48': 1, SG90: 1 }),
    screwedOn(2),
    about('stands', 'It stands on four wheels, and each rolls about its middle', 'one at each corner', (made, p) => {
      const corners = new Set(wheelsOf(made, p).map((w) => `${w.x} ${w.y}`));
      return { pass: corners.size === 4, actual: `${corners.size} of 4` };
    }, { weight: 3, group: 'structure' }),
    about('drives', 'The motor turns both back wheels through gears', 'two wheels at one end, as fast as each other', (made, p) => {
      const { driven, speed } = axles(made, p);
      const geared = p.built.mechanism.joints.some((j) => j.kind === 'gears');
      return { pass: driven.length === 2 && geared, actual: driven.length === 2 ? `${driven.map((w) => w.id).join(' and ')}, ${n(speed * 100)}% as fast as the motor${geared ? '' : ', without gears'}` : 'it does not turn two wheels' };
    }, { weight: 4, group: 'structure' }),
    about('steers', 'The servo turns both front wheels to the same side', '15 degrees or more each way', (made, p) => {
      const { free } = axles(made, p);
      const both = [true, false].map((y) => free.find((w) => w.y === y));
      const best = motorsOf(p, 'SG90').flatMap((m) => drivenBy(p, m)).map((d) => {
        const [a, b] = [d.from, d.to].map((v) => both.map((w) => (w ? turnAbout(poseAt(p, d, v).get(w.id), Z) / DEG : 0)));
        const same = (x: readonly number[]): number => (x[0]! * x[1]! > 0 ? Math.min(...x.map(Math.abs)) * Math.sign(x[0]!) : 0);
        return [same(a!), same(b!)] as const;
      }).sort((s, t) => Math.abs(t[0] - t[1]) - Math.abs(s[0] - s[1]))[0] ?? [0, 0];
      return { pass: best[0] * best[1] < 0 && best.every((x) => Math.abs(x) >= 14.9), actual: best[0] === best[1] ? 'the servo does not turn them together' : `${n(best[0])} and ${n(best[1])} degrees` };
    }, { weight: 4, group: 'structure' }),
    clear(),
    goesTogether(),
  ],
};

// ---- Quadcopter ----

/** The propellers: what turns all the way about an upright axis and is 5 inches across. One from the library is as good as one that is drawn. */
const propellers = (made: readonly Piece[], p: Part): { readonly id: string; readonly at: V3; readonly across: number }[] =>
  p.built.mechanism.drives.flatMap((d) => {
    const line = lineOf(p, d);
    if (d.unit !== 'angle' || !line || Math.abs(line.dir[2]) < 0.999 || d.to - d.from < 359 * DEG) return [];
    const along = carried(p, d);
    const wide = [...made, ...boughtPieces(p)].filter((q) => along.has(q.id)).map((q) => 2 * Math.max(...cornersOf(p, q.id).map((v) => off(line, v))));
    const most = Math.max(0, ...wide);
    return most >= 122 && most <= 132 ? [{ id: d.id, at: line.point, across: most }] : [];
  });

interface Arm {
  readonly id: string;
  /** Screws through it near the middle of the frame, and how many of them have a part above and a part below the arm. */
  readonly screws: number;
  readonly between: number;
}

function armsOf(made: readonly Piece[], p: Part): Arm[] {
  const screws = p.built.compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'screw' ? p.bodies.filter((b) => b.id === f.id) : []));
  const [cx, cy] = middleOf(p.solid!);
  const places = screws.flatMap((s) => {
    const seen = new Map(s.round.filter((r) => r.along === 'Z').flatMap((r) => r.at).map((at) => [`${n(at[0])} ${n(at[1])}`, at] as const));
    return [...seen.values()].filter((at) => Math.hypot(at[0] - cx, at[1] - cy) < 70).map((at) => ({ x: at[0], y: at[1], low: s.min[2]!, high: s.max[2]! }));
  });
  return made.flatMap((q): Arm[] => {
    const far = cornersOf(p, q.id).map((v) => Math.hypot(v[0] - cx, v[1] - cy));
    if (Math.min(...far) > 60 || Math.max(...far) < 85) return [];
    const spots = places.flatMap((s) => {
      const levels = range(s.low, s.high, 41).filter((z) => around(q.solid, [s.x, s.y, z], Z, 3) >= 7);
      return levels.length >= 3 ? [{ x: s.x, y: s.y, low: levels[0]!, high: levels.at(-1)! }] : [];
    });
    const others = made.filter((o) => o !== q);
    // Round the hole, near to it or further out: a screw by the edge of a plate holds as well.
    const beside = (x: number, y: number, z: number, dir: number): string | undefined => others.find((o) => [2.4, 3.2, 4].some((r) => range(0, 315, 8).filter((a) => reach(o.solid, [x + r * Math.cos(a * DEG), y + r * Math.sin(a * DEG), z], [0, 0, dir], 4, 0.25) !== null).length >= 6))?.id;
    const between = spots.filter((s) => {
      const [under, over] = [beside(s.x, s.y, s.low, -1), beside(s.x, s.y, s.high, 1)];
      return under !== undefined && over !== undefined && under !== over;
    }).length;
    return [{ id: q.id, screws: spots.length, between }];
  });
}

const drone: Task = {
  id: 'machine-2-drone',
  category: 'machine',
  level: 3,
  title: 'Quadcopter with arms that can be replaced',
  prompt: `Design a quadcopter drone frame for 3D printing, with its motors and propellers. I want to see the propellers spin in the 3D view.

- The four motors stand in a square, 220 mm from each one to the one opposite it.
- The frame has two centre plates. The four arms are parts of their own: each lies between the plates and is held there by two screws or more, so that I can replace a broken arm.
- Draw each motor as a round part, 28 mm across. A propeller of 5 inches (127 mm) sits on top of each motor and turns all the way round.
- A centre plate has four M3 holes for a flight controller, 30.5 x 30.5 mm apart.
- The drone stands on landing feet, and the propellers point up.
- Put in the screws. Nothing may collide, and I must be able to put it together.`,
  reference: `model("Quadcopter")
param plate = 80 mm
param plate_t = 3 mm
param arm_t = 6 mm
param arm_w = 14 mm
param reach = 110 mm # from the middle to a motor
param low = 25 mm # under the lower plate
param rod = 5 mm
bottom_plane = plane(XY, offset: low)
bottom_sketch = sketch(on: bottom_plane) {
  outline = rect(center: (0, 0), size: (plate, plate), corner_radius: 8 mm)
  inner = ring(circle(diameter: 3.4 mm), center: (0, 0), diameter: 36 mm, count: 4)
  outer = ring(circle(diameter: 3.4 mm), center: (0, 0), diameter: 64 mm, count: 4)
  board = grid(circle(diameter: 3.4 mm), center: (0, 0), count: (2, 2), spacing: (30.5 mm, 30.5 mm))
}
bottom = extrude(bottom_sketch, distance: plate_t)
top = move(bottom, by: (0, 0, plate_t + arm_t), copy: true)
arm_sketch = sketch(on: bottom.top) {
  outline = rect(corner: (12 mm, -arm_w / 2), size: (reach + 2 mm, arm_w), corner_radius: 4 mm)
  a = circle(center: (18 mm, 0), diameter: 3.4 mm)
  b = circle(center: (32 mm, 0), diameter: 3.4 mm)
  c = circle(center: (reach - 8 mm, 0), diameter: 3.4 mm)
  d = circle(center: (reach + 8 mm, 0), diameter: 3.4 mm)
}
arm = extrude(arm_sketch, distance: arm_t)
foot_sketch = sketch(on: XY) { round = circle(center: (90 mm, 0), diameter: 10 mm) }
foot = extrude(foot_sketch, distance: low + plate_t + 1 mm, join: arm)
arm_2 = rotate(arm, about: Z, angle: 90 deg, copy: true)
arm_3 = rotate(arm, about: Z, angle: 180 deg, copy: true)
arm_4 = rotate(arm, about: Z, angle: 270 deg, copy: true)
motor_sketch = sketch(on: arm.top) {
  can = circle(center: (reach, 0), diameter: 28 mm)
  c = circle(center: (reach - 8 mm, 0), diameter: 2.5 mm)
  d = circle(center: (reach + 8 mm, 0), diameter: 2.5 mm)
}
motor = extrude(motor_sketch, distance: 15 mm)
rod_sketch = sketch(on: motor.top) { rod = circle(center: (reach, 0), diameter: rod) }
rod_up = extrude(rod_sketch, distance: 12 mm, join: motor)
motor_2 = rotate(motor, about: Z, angle: 90 deg, copy: true)
motor_3 = rotate(motor, about: Z, angle: 180 deg, copy: true)
motor_4 = rotate(motor, about: Z, angle: 270 deg, copy: true)
prop_plane = plane(XY, offset: low + plate_t + arm_t + 17 mm)
prop_sketch = sketch(on: prop_plane) {
  blades = rect(center: (reach, 0), size: (10 mm, 127 mm), corner_radius: 4 mm)
  bore = circle(center: (reach, 0), diameter: rod + tight)
}
prop = extrude(prop_sketch, distance: 4 mm)
prop_2 = rotate(prop, about: Z, angle: 90 deg, copy: true)
prop_3 = rotate(prop, about: Z, angle: 180 deg, copy: true)
prop_4 = rotate(prop, about: Z, angle: 270 deg, copy: true)
param roof = low + 2 * plate_t + arm_t
arm_bolts = screw("M3", length: 16 mm, at: [(18, 0, roof), (32, 0, roof), (-18, 0, roof), (-32, 0, roof), (0, 18, roof), (0, 32, roof), (0, -18, roof), (0, -32, roof)])
arm_nuts = nut("M3", at: [(18, 0, low), (32, 0, low), (-18, 0, low), (-32, 0, low), (0, 18, low), (0, 32, low), (0, -18, low), (0, -32, low)], facing: -Z)
param under = low + plate_t
param near = reach - 8 mm
param far = reach + 8 mm
motor_bolts = screw("M3", length: 10 mm, at: [(near, 0, under), (far, 0, under), (-near, 0, under), (-far, 0, under), (0, near, under), (0, far, under), (0, -near, under), (0, -far, under)], facing: -Z)
spin_1 = hinge(prop, on: motor, axis: Z, at: (reach, 0, 0))
spin_2 = hinge(prop_2, on: motor_2, axis: Z, at: (0, reach, 0))
spin_3 = hinge(prop_3, on: motor_3, axis: Z, at: (-reach, 0, 0))
spin_4 = hinge(prop_4, on: motor_4, axis: Z, at: (0, -reach, 0))
`,
  traps: [
    { what: 'one propeller does not turn', change: (r) => r.replace(/spin_3 = [^\n]*\n/, ''), caughtBy: ['spin'] },
    { what: 'the motors are too close', change: (r) => r.replace('param reach = 110 mm', 'param reach = 92 mm').replace('circle(center: (90 mm, 0), diameter: 10 mm)', 'circle(center: (70 mm, 0), diameter: 10 mm)'), caughtBy: ['square'] },
    { what: 'small propellers', change: (r) => r.replace('127 mm', '100 mm'), caughtBy: ['spin'] },
    { what: 'one screw for each arm', change: (r) => r.replace(/, \(-?32, 0, \w+\)|, \(0, -?32, \w+\)/g, ''), caughtBy: ['arms'] },
    { what: 'no upper plate', change: (r) => r.replace(/top = [^\n]*\n/, ''), caughtBy: ['arms'] },
    { what: 'no holes for the controller', change: (r) => r.replace(/ {2}board = [^\n]*\n/, ''), caughtBy: ['controller'] },
    { what: 'it stands on the plate', change: (r) => r.replace('param low = 25 mm', 'param low = 0 mm'), caughtBy: ['feet'] },
    { what: 'the propellers are in the motors', change: (r) => r.replace('arm_t + 17 mm)', 'arm_t + 13 mm)'), caughtBy: ['clear'] },
  ],
  checks: [
    sound(14, (p) => propellers([], p).length),
    about('spin', 'Four propellers of 127 mm that turn all the way', '4, 122 to 132 mm across', (made, p) => {
      const found = propellers(made, p);
      return { pass: found.length === 4, actual: found.length > 0 ? `${found.length}: ${found.map((f) => `${n(f.across)} mm`).join(', ')}` : 'none' };
    }, { weight: 4, group: 'structure' }),
    about('square', 'The motors stand in a square, 220 mm from corner to corner', '4 shafts, 216 to 224 mm to the one opposite, 152 to 159 mm to the next', (made, p) => {
      const at = propellers(made, p).map((f) => f.at);
      const between = at.flatMap((a, i) => at.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))).sort((a, b) => a - b);
      return { pass: at.length === 4 && between.slice(0, 4).every((d) => d >= 152 && d <= 159) && between.slice(4).every((d) => d >= 216 && d <= 224), actual: between.map((d) => `${n(d)} mm`).join(', ') || 'no propellers' };
    }, { weight: 3, group: 'size' }),
    about('motor', 'A round motor of 28 mm under each propeller', '4', (made, p) => {
      const ids = new Set(made.map((q) => q.id));
      const at = propellers(made, p).map((f) => f.at);
      const found = at.filter(([x, y]) => p.bodies.some((b) => ids.has(b.id) && b.round.some((r) => r.along === 'Z' && r.diameter >= 27 && r.diameter <= 29 && r.at.some((v) => Math.hypot(v[0] - x, v[1] - y) < 0.3))));
      return { pass: found.length === 4, actual: `${found.length} of 4` };
    }, { weight: 2 }),
    about('arms', 'Four arms between two plates, each held by two screws or more', '4 arms of their own', (made, p) => {
      const arms = armsOf(made, p);
      return { pass: arms.length === 4 && arms.every((a) => a.between >= 2), actual: arms.map((a) => `${a.id}: ${a.screws} screws, ${a.between} between plates`).join('; ') || 'no arm of its own' };
    }, { weight: 4, group: 'structure' }),
    about('controller', 'Four M3 holes, 30.5 x 30.5 mm apart', 'holes of 3 to 3.7 mm', (made, p) => {
      const ids = new Set(made.map((q) => q.id));
      const good = p.bodies.filter((b) => ids.has(b.id)).some((b) => {
        const at = b.round.filter((r) => r.along === 'Z' && r.diameter >= 2.99 && r.diameter <= 3.71).flatMap((r) => r.at);
        const is = (x: number, y: number): boolean => at.some((v) => Math.hypot(v[0] - x, v[1] - y) < 0.25);
        // From one hole along one side to the next, and round the corner from both.
        return at.some((a) => at.some((c) => {
          const [dx, dy] = [c[0] - a[0], c[1] - a[1]];
          return Math.abs(Math.hypot(dx, dy) - 30.5) < 0.2 && is(a[0] - dy, a[1] + dx) && is(c[0] - dy, c[1] + dx);
        }));
      });
      return { pass: good, actual: good ? 'they are there' : 'not found' };
    }, { weight: 2, group: 'holes' }),
    about('feet', 'It stands on feet, clear of the plates', 'feet on the ground, 100 mm or more apart, and the middle 5 mm or more above it', (_made, p) => {
      const s = p.solid!;
      const [cx, cy] = middleOf(s);
      const low = p.bodies.flatMap((b) => cornersOf(p, b.id)).filter((v) => v[2] < s.min[2] + 0.3);
      const wide = [0, 1].map((k) => Math.max(...low.map((v) => v[k]!)) - Math.min(...low.map((v) => v[k]!)));
      const under = Math.min(...[-20, 0, 20].flatMap((x) => [-20, 0, 20].map((y) => reach(s, [cx + x, cy + y, s.min[2]], Z, 80, 0.25) ?? 80)));
      return { pass: wide.every((w) => w >= 100) && under >= 5, actual: `${wide.map(n).join(' x ')} mm apart, ${n(under)} mm under the middle` };
    }, { weight: 2 }),
    clear(),
    goesTogether(),
  ],
};

// ---- Robot arm ----

/** What each motor moves, from the one that moves most to the one that moves least. */
const chain = (p: Part): { readonly drive: Drive; readonly size: string; readonly moves: Set<string> }[] =>
  motorsOf(p).flatMap((m) => drivenBy(p, m).slice(0, 1).map((drive) => ({ drive, size: m.size, moves: carried(p, drive) }))).sort((a, b) => b.moves.size - a.moves.size);

/** The two fingers: what the last motor moves away from each other the furthest. */
function fingers(made: readonly Piece[], p: Part): { readonly ids: readonly [string, string]; readonly opens: number } | null {
  const [, , elbow, grip] = chain(p);
  const from = elbow && lineOf(p, elbow.drive);
  if (!from || !grip) return null;
  const poses = [grip.drive.from, grip.drive.to].map((v) => poseAt(p, grip.drive, v));
  const tips = made.filter((q) => grip.moves.has(q.id)).map((q) => ({ id: q.id, at: poses.map((m) => tipOf(p, q.id, from, m.get(q.id))) }));
  const gap = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return tips.flatMap((a, i) => tips.slice(i + 1).map((b) => ({ ids: [a.id, b.id] as const, opens: Math.abs(gap(a.at[0]!, b.at[0]!) - gap(a.at[1]!, b.at[1]!)) }))).sort((a, b) => b.opens - a.opens)[0] ?? null;
}

const swing = (id: string, which: number, label: string, least: number): Check =>
  about(id, label, `${least} degrees or more`, (made, p) => {
    const joint = chain(p)[which];
    const line = joint && lineOf(p, joint.drive);
    const hand = fingers(made, p)?.ids[0];
    if (!joint || !line || hand === undefined) return { pass: false, actual: 'there is no such joint with a motor on its axis' };
    const turns = Math.abs(speedOf(p, joint.drive, hand, line.dir)) * (joint.drive.to - joint.drive.from) / DEG;
    return { pass: turns >= least - 0.1 && (which > 0 || Math.abs(line.dir[2]) > 0.999), actual: `${n(turns)} degrees` };
  }, { weight: 2, group: 'structure' });

const arm: Task = {
  id: 'machine-3-robot-arm',
  category: 'machine',
  level: 3,
  title: 'Robot arm with four motors and a gripper',
  prompt: `Design a robot arm for my desk, for 3D printing. I want to move every joint in the 3D view.

- Four joints, one after the other, each with its own motor: a base that turns about the upright axis (NEMA 17, 180 degrees or more), a shoulder and an elbow (an SG90 each, 90 degrees or more), and a gripper (SG90).
- The gripper has two fingers that open and close together: one servo moves both, through gears. Their tips open by 30 mm or more.
- From the axis of the shoulder to the tips of the fingers it is about 300 mm. Draw it standing straight up.
- Put in the motors and the screws that hold them. Each motor goes along with the part it is screwed to.
- Nothing may collide, and I must be able to put it together.`,
  reference: `model("Robot arm")
param top_z = 56 mm # of the base
param shoulder_z = 100 mm
param upper = 130 mm # from the shoulder to the elbow
param fore = 90 mm # from the elbow to the fingers
param elbow_z = shoulder_z + upper
param grip_z = elbow_z + fore
base_sketch = sketch(on: XY) { outline = rect(center: (0, 0), size: (80, 80), corner_radius: 6 mm) }
base = extrude(base_sketch, distance: top_z)
room_sketch = sketch(on: XY) { room = rect(center: (0, 0), size: (70, 70)) }
room = extrude(room_sketch, distance: top_z - 4 mm, cut: base)
motor_holes_sketch = sketch(on: base.top) {
  pilot = circle(center: (0, 0), diameter: 22.4 mm)
  screws = grid(circle(diameter: 3.4 mm), center: (0, 0), count: (2, 2), spacing: (31, 31))
}
motor_holes = extrude(motor_holes_sketch, through: true, cut: base)
base_motor = motor("NEMA17", at: (0, 0, top_z - 4 mm))
base_screws = screw("M3", length: 8 mm, at: [(15.5, 15.5, top_z), (-15.5, 15.5, top_z), (-15.5, -15.5, top_z), (15.5, -15.5, top_z)])
table_plane = plane(XY, offset: top_z + 4 mm)
table_sketch = sketch(on: table_plane) {
  outline = circle(center: (0, 0), diameter: 74 mm)
  bore = circle(center: (0, 0), diameter: 5 mm + tight)
}
table = extrude(table_sketch, distance: 8 mm)
upright_plane = plane(XZ, offset: -14 mm)
upright_sketch = sketch(on: upright_plane) {
  outline = rect(corner: (-20, top_z + 11 mm), size: (48, 52))
  servo_room = rect(center: (5.5 mm, shoulder_z), size: (23.2, 12.8))
  a = circle(center: (19.5 mm, shoulder_z), diameter: 1.6 mm)
  b = circle(center: (-8.5 mm, shoulder_z), diameter: 1.6 mm)
}
upright = extrude(upright_sketch, distance: 4 mm, join: table)
shoulder_servo = motor("SG90", at: (0, 10 mm, shoulder_z), facing: -Y)
shoulder_screws = screw("M2", length: 6 mm, at: [(19.5, 7.5, shoulder_z), (-8.5, 7.5, shoulder_z)], facing: -Y)
upper_plane = plane(XZ, offset: -3 mm)
upper_sketch = sketch(on: upper_plane) {
  outline = rect(corner: (-11, shoulder_z - 11 mm), size: (22, upper + 22 mm), corner_radius: 6 mm)
  bore = circle(center: (0, shoulder_z), diameter: 4.8 mm + tight)
  servo_room = rect(center: (0, elbow_z - 5.5 mm), size: (12.8, 23.2))
  a = circle(center: (0, elbow_z - 19.5 mm), diameter: 1.6 mm)
  b = circle(center: (0, elbow_z + 8.5 mm), diameter: 1.6 mm)
}
upper_arm = extrude(upper_sketch, distance: 5 mm)
elbow_servo = motor("SG90", at: (0, -2 mm, elbow_z), facing: -Y, turn: -90 deg)
elbow_screws = screw("M2", length: 6 mm, at: [(0, -4.5, elbow_z - 19.5 mm), (0, -4.5, elbow_z + 8.5 mm)], facing: -Y)
fore_plane = plane(XZ, offset: 9 mm)
fore_sketch = sketch(on: fore_plane) {
  outline = path((-11, elbow_z - 11 mm), (11, elbow_z - 11 mm), (11, grip_z - 25 mm), (24, grip_z - 12 mm), (24, grip_z + 10 mm), (-40, grip_z + 10 mm), (-40, grip_z - 12 mm), (-11, grip_z - 25 mm))
  bore = circle(center: (0, elbow_z), diameter: 4.8 mm + tight)
  servo_room = rect(center: (-20.5 mm, grip_z), size: (23.2, 12.8))
  a = circle(center: (-34.5 mm, grip_z), diameter: 1.6 mm)
  b = circle(center: (-6.5 mm, grip_z), diameter: 1.6 mm)
}
forearm = extrude(fore_sketch, distance: 5 mm)
pin_plane = plane(XZ, offset: 13 mm)
pin_sketch = sketch(on: pin_plane) { round = circle(center: (15 mm, grip_z), diameter: 5 mm) }
finger_pin = extrude(pin_sketch, distance: 18 mm, join: forearm)
grip_servo = motor("SG90", at: (-15 mm, -14 mm, grip_z), facing: -Y, turn: 180 deg)
grip_screws = screw("M2", length: 6 mm, at: [(-34.5, -16.5, grip_z), (-6.5, -16.5, grip_z)], facing: -Y)
finger_plane = plane(XZ, offset: 21 mm)
left_gear_sketch = sketch(on: finger_plane) {
  teeth = gear(center: (-15 mm, grip_z), teeth: 20, module: 1.5 mm)
  bore = circle(center: (-15 mm, grip_z), diameter: 4.8 mm + tight)
}
left_finger = extrude(left_gear_sketch, distance: 5 mm)
left_bar_sketch = sketch(on: finger_plane) { bar = rect(corner: (-12, grip_z + 8 mm), size: (8, 57)) }
left_bar = extrude(left_bar_sketch, distance: 5 mm, join: left_finger)
right_gear_sketch = sketch(on: finger_plane) {
  teeth = gear(teeth: 20, meets: left_gear_sketch.teeth)
  bore = circle(center: teeth, diameter: 5 mm + sliding)
}
right_finger = extrude(right_gear_sketch, distance: 5 mm)
right_bar_sketch = sketch(on: finger_plane) { bar = rect(corner: (4, grip_z + 8 mm), size: (8, 57)) }
right_bar = extrude(right_bar_sketch, distance: 5 mm, join: right_finger)
cap_plane = plane(XZ, offset: 27 mm)
cap_sketch = sketch(on: cap_plane) {
  edge = circle(center: (15 mm, grip_z), diameter: 10 mm)
  bore = circle(center: (15 mm, grip_z), diameter: 5 mm + tight)
}
cap = extrude(cap_sketch, distance: 3 mm)
cap_fit = attach(cap, to: forearm)
base_turn = hinge(table, on: base_motor, axis: Z, at: (0, 0, 0), from: -170 deg, to: 170 deg)
servo_fit_1 = attach(shoulder_servo, to: table)
screw_fit_1 = attach(shoulder_screws, to: table)
shoulder = hinge(upper_arm, on: shoulder_servo, axis: Y, at: (0, 0, shoulder_z), from: -90 deg, to: 90 deg)
servo_fit_2 = attach(elbow_servo, to: upper_arm)
screw_fit_2 = attach(elbow_screws, to: upper_arm)
elbow = hinge(forearm, on: elbow_servo, axis: Y, at: (0, 0, elbow_z), from: -90 deg, to: 90 deg)
servo_fit_3 = attach(grip_servo, to: forearm)
screw_fit_3 = attach(grip_screws, to: forearm)
grip = hinge(left_finger, on: grip_servo, axis: Y, at: (-15, 0, grip_z), from: -35 deg, to: 0 deg)
right_hold = hinge(right_finger, on: forearm, axis: Y, at: (15, 0, grip_z))
fingers = gears(left_finger, right_finger)
`,
  traps: [
    { what: 'the elbow servo stays behind', change: (r) => r.replace(/elbow = hinge\(forearm, on: elbow_servo/, 'elbow = hinge(forearm, on: upper_arm').replace(/(servo|screw)_fit_2 = [^\n]*\n/g, ''), caughtBy: ['along'] },
    { what: 'one finger does not move', change: (r) => r.replace(/fingers = gears[^\n]*\n/, ''), caughtBy: ['grips'] },
    { what: 'the elbow hardly turns', change: (r) => r.replace(/(elbow = .*)from: -90 deg, to: 90 deg/, '$1from: -20 deg, to: 20 deg'), caughtBy: ['elbow'] },
    { what: 'the shoulder is not joined to the base', change: (r) => r.replace(/servo_fit_1 = [^\n]*\n/, ''), caughtBy: ['chain'] },
    { what: 'the fingers begin beyond the shaft of their servo', change: (r) => r.replace('finger_plane = plane(XZ, offset: 21 mm)', 'finger_plane = plane(XZ, offset: 27 mm)').replace('distance: 18 mm, join: forearm', 'distance: 24 mm, join: forearm').replace('cap_plane = plane(XZ, offset: 27 mm)', 'cap_plane = plane(XZ, offset: 33 mm)'), caughtBy: ['chain'] },
    { what: 'a short arm', change: (r) => r.replace('param upper = 130 mm', 'param upper = 70 mm').replace('param fore = 90 mm', 'param fore = 60 mm'), caughtBy: ['reach'] },
    { what: 'no screws for the base motor', change: (r) => r.replace(/base_screws = [^\n]*\n/, ''), caughtBy: ['held'] },
    { what: 'the upper arm is in the upright', change: (r) => r.replace('upper_plane = plane(XZ, offset: -3 mm)', 'upper_plane = plane(XZ, offset: -12 mm)'), caughtBy: ['clear'] },
  ],
  checks: [
    sound(6),
    motors({ NEMA17: 1, SG90: 3 }),
    screwedOn(4),
    about('chain', 'Four joints, one after the other, each on the shaft of its motor', 'each one moves what the next one moves, and more', (_made, p) => {
      const joints = chain(p);
      const inside = joints.slice(1).every((j, i) => j.moves.size < joints[i]!.moves.size && [...j.moves].every((id) => joints[i]!.moves.has(id)));
      // On the screen a part turns with a motor whose shaft ends before it.
      const off = p.built.report.diagnostics.filter((d) => d.code === 'OFF_SHAFT').map((d) => d.message);
      if (off.length > 0) return { pass: false, actual: off.join('; ') };
      return { pass: joints.length === 4 && inside && joints[0]!.size === 'NEMA17', actual: joints.length > 0 ? joints.map((j) => `${j.drive.id} moves ${j.moves.size}`).join(', ') : 'no motor moves anything' };
    }, { weight: 4, group: 'structure' }),
    about('along', 'Each servo goes along with the arm it sits on', 'the shoulder servo turns with the base, the elbow servo with the shoulder, the gripper servo with the elbow', (_made, p) => {
      const joints = chain(p);
      const left = joints.slice(1).flatMap((j, i) => {
        const own = motorsOf(p).find((m) => drivenBy(p, m)[0]?.id === j.drive.id);
        return own && joints[i]!.moves.has(own.id) ? [] : [own?.id ?? j.drive.id];
      });
      return { pass: joints.length === 4 && left.length === 0, actual: joints.length < 4 ? `${joints.length} motors move something` : left.length > 0 ? `${left.join(', ')} stays behind` : 'they do' };
    }, { weight: 2, group: 'structure' }),
    swing('base', 0, 'The base turns about the upright axis', 180),
    swing('shoulder', 1, 'The shoulder turns', 90),
    swing('elbow', 2, 'The elbow turns', 90),
    about('grips', 'One servo opens two fingers', 'the tips move apart by 30 mm or more, both of them', (made, p) => {
      const found = fingers(made, p);
      return { pass: found !== null && found.opens >= 29.9, actual: found ? `${found.ids.join(' and ')}: ${n(found.opens)} mm` : 'there are no two fingers that move' };
    }, { weight: 3, group: 'structure' }),
    about('reach', 'About 300 mm from the shoulder to the tips', '250 to 350 mm', (made, p) => {
      const joint = chain(p)[1];
      const line = joint && lineOf(p, joint.drive);
      const hand = fingers(made, p);
      const far = line && hand ? Math.max(...cornersOf(p, hand.ids[0]).map((v) => off(line, v))) : 0;
      return { pass: far >= 250 && far <= 350, actual: `${n(far)} mm` };
    }, { weight: 2, group: 'size' }),
    clear(),
    goesTogether(),
  ],
};

// ---- Winch ----

/** What the motor turns slowest: how slow, and which parts are on that shaft. */
function slow(made: readonly Piece[], p: Part): { readonly drive: Drive; readonly ratio: number; readonly parts: readonly Piece[]; readonly line: { readonly point: V3; readonly dir: V3 } } | null {
  const found = motorsOf(p, 'NEMA17').flatMap((m) => drivenBy(p, m)).flatMap((drive) => {
    const poses = poseAt(p, drive, 0.2);
    const turns = made.flatMap((q) => {
      const pose = poses.get(q.id);
      const line = p.built.mechanism.joints.flatMap((j) => ('line' in j && j.kind === 'hinge' && j.body === q.id ? [j.line] : []))[0];
      const by = pose ? Math.acos(Math.max(-1, Math.min(1, (pose[0]! + pose[5]! + pose[10]! - 1) / 2))) / 0.2 : 0;
      return by > 1e-3 ? [{ q, by, line }] : [];
    });
    const least = Math.min(...turns.map((t) => t.by));
    const own = turns.filter((t) => Math.abs(t.by - least) < 1e-4);
    const line = own.find((t) => t.line)?.line;
    return line ? [{ drive, ratio: least, parts: own.map((t) => t.q), line }] : [];
  });
  return found.sort((a, b) => a.ratio - b.ratio)[0] ?? null;
}

/** Where a cord can lie on the slow shaft: an even round between two higher rims. */
function drumOf(made: readonly Piece[], p: Part): { readonly from: number; readonly to: number; readonly across: number } | null {
  const s = slow(made, p);
  if (!s) return null;
  const { point, dir } = s.line;
  const [u] = across(dir);
  const along = (v: V3): number => v.reduce((sum, x, k) => sum + (x - point[k]!) * dir[k]!, 0);
  const ends = s.parts.flatMap((q) => cornersOf(p, q.id).map(along));
  const steps = Math.ceil((Math.max(...ends) - Math.min(...ends)) / 0.5);
  const outline = range(Math.min(...ends), Math.max(...ends), steps + 1).map((t) => {
    const at = point.map((x, k) => x + t * dir[k]! + 80 * u[k]!) as unknown as V3;
    return { t, r: Math.max(0, ...s.parts.map((q) => 80 - (reach(q.solid, at, u.map((x) => -x) as unknown as V3, 80, 0.25) ?? 80))) };
  });
  const runs: { from: number; to: number; r: number; i: number; k: number }[] = [];
  outline.forEach(({ t, r }, i) => {
    const last = runs.at(-1);
    if (last && Math.abs(last.r - r) < 0.2) Object.assign(last, { to: t, k: i });
    else runs.push({ from: t, to: t, r, i, k: i });
  });
  const rim = (i: number, step: number, r: number): boolean => [1, 2, 3, 4].some((d) => (outline[i + d * step]?.r ?? 0) >= r + 2.9);
  const best = runs.filter((x) => x.r >= 7.5 && rim(x.i, -1, x.r) && rim(x.k, 1, x.r)).sort((a, b) => b.to - b.from - (a.to - a.from))[0];
  return best ? { from: best.from, to: best.to, across: 2 * best.r } : null;
}

const winch: Task = {
  id: 'machine-h-winch',
  category: 'machine',
  level: 3,
  heldOut: true,
  title: 'Motor winch with a worm gear',
  prompt: `Design a small motor winch for 3D printing. I want to see it turn in the 3D view.

- A NEMA 17 stepper motor turns a worm, and the worm turns a gear wheel. The drum turns 15 times slower than the motor, or slower still.
- The drum sits on the shaft of the gear wheel, which lies level. The cord has 20 mm or more of room between two rims, which stand 3 mm or more above the drum. The drum is 16 mm across or more.
- A small hole in the drum or in a rim, 2 to 4 mm, holds the end of the cord.
- The shaft is held on both sides of the drum.
- All of it stands on a base plate with four screw holes for M4.
- Put in the motor and the screws that hold it. Nothing may collide, and I must be able to put it together.`,
  reference: `model("Winch")
param axis_z = 40 mm # of the motor and the worm
param base_t = 6 mm
param rod = 8 mm
param drum_y = 11 mm
base_sketch = sketch(on: XY) {
  outline = rect(corner: (-45, -32), size: (100, 84), corner_radius: 5 mm)
  a = circle(center: (-38, -25), diameter: 4.5 mm)
  b = circle(center: (48, -25), diameter: 4.5 mm)
  c = circle(center: (-38, 45), diameter: 4.5 mm)
  d = circle(center: (48, 45), diameter: 4.5 mm)
}
frame = extrude(base_sketch, distance: base_t)
motor_wall_sketch = sketch(on: YZ) {
  outline = rect(corner: (-23, base_t - 1 mm), size: (46, 58))
  pilot = circle(center: (0, axis_z), diameter: 22.4 mm)
  screws = grid(circle(diameter: 3.4 mm), center: (0, axis_z), count: (2, 2), spacing: (31, 31))
}
motor_wall = extrude(motor_wall_sketch, distance: 4 mm, join: frame)
drive_motor = motor("NEMA17", at: (0, 0, axis_z), facing: X)
motor_screws = screw("M3", length: 8 mm, at: [(4, 15.5, axis_z + 15.5 mm), (4, -15.5, axis_z + 15.5 mm), (4, 15.5, axis_z - 15.5 mm), (4, -15.5, axis_z - 15.5 mm)], facing: X)
worm_plane = plane(YZ, offset: 5 mm)
worm_sketch = sketch(on: worm_plane) { screw = worm(center: (0, axis_z), module: 1.5 mm) }
worm = extrude(worm_sketch, distance: 40 mm)
shaft_sketch = sketch(on: worm_plane) { bore = circle(center: (0, axis_z), diameter: 5 mm + tight) }
shaft_bore = extrude(shaft_sketch, distance: 20 mm, cut: worm)
wheel_plane = plane(XZ, offset: -5 mm)
wheel_sketch = sketch(on: wheel_plane) {
  wheel = gear(teeth: 20, meets: worm_sketch.screw, toward: 90 deg)
  bore = circle(center: wheel, diameter: rod + tight)
}
wheel = extrude(wheel_sketch, distance: 10 mm)
# The shaft with the drum lies in two posts, above the worm.
param drum_x = 25 mm
param drum_z = axis_z + 22.5 mm
front_post_plane = plane(XZ, offset: 22 mm)
front_post_sketch = sketch(on: front_post_plane) { post = rect(corner: (drum_x - 10 mm, base_t - 1 mm), size: (20 mm, drum_z + 10 mm - base_t)) }
front_post = extrude(front_post_sketch, distance: 6 mm, join: frame)
back_post_plane = plane(XZ, offset: -48 mm)
back_post_sketch = sketch(on: back_post_plane) { post = rect(corner: (drum_x - 10 mm, base_t - 1 mm), size: (20 mm, drum_z + 10 mm - base_t)) }
back_post = extrude(back_post_sketch, distance: 6 mm, join: frame)
bores_sketch = sketch(on: XZ) { bore = circle(center: (drum_x, drum_z), diameter: rod + sliding) }
bores = extrude(bores_sketch, distance: 120 mm, symmetric: true, cut: frame)
shaft_plane = plane(XZ, offset: 30 mm)
rod_sketch = sketch(on: shaft_plane) { round = circle(center: (drum_x, drum_z), diameter: rod) }
shaft = extrude(rod_sketch, distance: 82 mm, flip: true)
drum_plane = plane(XZ, offset: -drum_y)
drum_sketch = sketch(on: drum_plane) {
  core = circle(center: (drum_x, drum_z), diameter: 24 mm)
  bore = circle(center: (drum_x, drum_z), diameter: rod + tight)
}
drum = extrude(drum_sketch, distance: 28 mm, flip: true)
flange_sketch = sketch(on: drum_plane) {
  edge = circle(center: (drum_x, drum_z), diameter: 34 mm)
  bore = circle(center: (drum_x, drum_z), diameter: rod + tight)
}
flange = extrude(flange_sketch, distance: 3 mm, flip: true, join: drum)
far_plane = plane(XZ, offset: -drum_y - 25 mm)
far_sketch = sketch(on: far_plane) {
  edge = circle(center: (drum_x, drum_z), diameter: 34 mm)
  bore = circle(center: (drum_x, drum_z), diameter: rod + tight)
}
far_flange = extrude(far_sketch, distance: 3 mm, flip: true, join: drum)
rope_sketch = sketch(on: far_plane) { rope = circle(center: (drum_x, drum_z + 14.5 mm), diameter: 3 mm) }
rope_hole = extrude(rope_sketch, distance: 3 mm, flip: true, cut: drum)
motor_turn = hinge(worm, on: drive_motor, axis: X, at: (0, 0, axis_z))
wheel_turn = hinge(wheel, on: frame, axis: Y, at: (drum_x, 0, drum_z))
drive = gears(worm, wheel)
shaft_fit = attach(shaft, to: wheel)
drum_fit = attach(drum, to: shaft)
`,
  traps: [
    { what: 'the worm does not turn the wheel', change: (r) => r.replace(/drive = gears[^\n]*\n/, ''), caughtBy: ['slow'] },
    { what: 'the drum is loose', change: (r) => r.replace(/drum_fit = [^\n]*\n/, ''), caughtBy: ['drum'] },
    { what: 'no rims', change: (r) => r.replaceAll('diameter: 34 mm', 'diameter: 24 mm').replace(/rope_sketch[^\n]*\nrope_hole[^\n]*\n/, ''), caughtBy: ['drum', 'cord'] },
    { what: 'held on one side', change: (r) => r.replace(/back_post = [^\n]*\n/, ''), caughtBy: ['shaft'] },
    { what: 'too fast', change: (r) => r.replace('module: 1.5 mm)', 'module: 1.5 mm, starts: 2)'), caughtBy: ['slow'] },
    { what: 'no screws in the motor', change: (r) => r.replace(/motor_screws = [^\n]*\n/, ''), caughtBy: ['held'] },
    { what: 'no holes in the base', change: (r) => r.replace(/ {2}[abcd] = circle[^\n]*diameter: 4\.5 mm\)\n/g, ''), caughtBy: ['base'] },
  ],
  checks: [
    sound(4),
    motors({ NEMA17: 1 }),
    screwedOn(1),
    about('slow', 'The motor turns the drum 15 times slower, or slower still', '0.067 turns or less for each turn of the motor', (made, p) => {
      const s = slow(made, p);
      return { pass: s !== null && s.ratio <= 1 / 14.9, actual: s ? `${s.ratio.toFixed(3)} turns` : 'the motor turns nothing' };
    }, { weight: 4, group: 'structure' }),
    about('drum', 'A drum between two rims on the slow shaft', '20 mm of room or more, 16 mm across or more, level', (made, p) => {
      const d = drumOf(made, p);
      const level = Math.abs(slow(made, p)?.line.dir[2] ?? 1) < 0.01;
      return { pass: d !== null && level && d.to - d.from >= 19 && d.across >= 15.8, actual: d ? `${n(d.to - d.from)} mm of room, ${n(d.across)} mm across${level ? '' : ', not level'}` : 'no drum between rims' };
    }, { weight: 3 }),
    about('cord', 'A hole for the end of the cord', '2 to 4 mm, on what turns with the drum', (made, p) => {
      const s = slow(made, p);
      const found = p.bodies.filter((b) => s?.parts.some((q) => q.id === b.id)).flatMap((b) => b.round.filter((r) => r.diameter >= 1.99 && r.diameter <= 4.51).map((r) => r.diameter));
      return { pass: found.length > 0, actual: found.length > 0 ? `${n(found[0]!)} mm` : 'none' };
    }, { weight: 1, group: 'holes' }),
    about('shaft', 'The shaft is held on both sides of the drum', 'something that stands still round it, on each side', (made, p) => {
      const [s, d] = [slow(made, p), drumOf(made, p)];
      if (!s || !d) return { pass: false, actual: 'there is no drum' };
      const still = made.filter((q) => !carried(p, s.drive).has(q.id));
      const held = (from: number, to: number): boolean => range(from, to, 61).some((t) => still.some((q) => around(q.solid, s.line.point.map((x, k) => x + t * s.line.dir[k]!) as unknown as V3, s.line.dir, 14) >= 7));
      const sides = [held(d.from - 60, d.from), held(d.to, d.to + 60)];
      return { pass: sides.every(Boolean), actual: `${sides.filter(Boolean).length} of 2 sides` };
    }, { weight: 3 }),
    about('base', 'Four screw holes for M4 in the base', '4 or more upright holes of 4 to 5.5 mm', (made, p) => {
      const low = p.solid!.min[2];
      const base = made.filter((q) => q.solid.min[2] < low + 0.1).map((q) => q.id);
      const at = new Set(p.bodies.filter((b) => base.includes(b.id)).flatMap((b) => b.round.filter((r) => r.along === 'Z' && r.diameter >= 3.99 && r.diameter <= 5.51).flatMap((r) => r.at.map((v) => `${n(v[0])} ${n(v[1])}`))));
      return { pass: at.size >= 4, actual: `${at.size}` };
    }, { weight: 1, group: 'holes' }),
    clear(),
    goesTogether(),
  ],
};

export const MACHINE_TASKS: readonly Task[] = [car, drone, arm, winch];
