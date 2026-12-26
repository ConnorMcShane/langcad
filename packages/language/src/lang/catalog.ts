// The CAD language's vocabulary (ADR-019): every operation, its settings and their meaning. One table drives three things: the
// compiler's check of names and missing settings, the hints in its errors, and the skill text a language model reads (skill.ts).
// So what a model is told and what the compiler accepts cannot differ.

import { COLOURS, MATERIALS } from '../data/materials';
import { isoMetricHole } from '../data/iso-metric-holes';
import { BALL_BEARINGS, INSERT_ROOM, METRIC_SETS, MOTORS, SCREW_LENGTHS, TAUGHT_BEARINGS, TAUGHT_MOTORS, THREADED_INSERTS } from '../data/standard-parts';

export interface ArgSpec {
  readonly name: string;
  /** What to write, in the words of the skill. */
  readonly type: string;
  readonly doc: string;
  readonly required?: boolean;
  /** May be written without its name, in this order. */
  readonly positional?: boolean;
  /** Takes every remaining unnamed value. */
  readonly rest?: boolean;
}

export interface OpSpec {
  readonly name: string;
  readonly group: 'sketch' | 'shape' | 'constraint' | 'create' | 'modify' | 'repeat' | 'body' | 'reference' | 'select' | 'standard' | 'joint' | 'other';
  readonly doc: string;
  readonly args: readonly ArgSpec[];
  readonly example?: string;
}

const a = (name: string, type: string, doc: string, flags = ''): ArgSpec => ({
  name,
  type,
  doc,
  ...(flags.includes('!') ? { required: true } : {}),
  ...(flags.includes('p') ? { positional: true } : {}),
  ...(flags.includes('*') ? { rest: true, positional: true } : {}),
});

const CONSTRUCTION = a('construction', 'true', 'a helper curve: it never bounds a profile');
const RESULT: readonly ArgSpec[] = [
  a('cut', 'body', 'remove the shape from this body'),
  a('join', 'body', 'add the shape to this body'),
  a('intersect', 'body', 'keep only what the shape and this body share'),
];
const BODY = a('body', 'body', 'the body to change; needed only when it is not clear from the other settings');

/** The room a screw needs, from the same tables that draw it. */
const SCREW_SIZES = `${Object.entries(METRIC_SETS).map(([k, m]) => `${k}: hole ${isoMetricHole(k)!.clearance.normal}, head ${m.socket.across} x ${m.socket.high}, countersunk ${m.countersunk.across}, nut ${m.nut.across} x ${m.nut.high}`).join('; ')}.`;
const AT = a('at', '(x, y, z) | sketch.a', 'the middle of the face it sits on, for each one, or a list; or a point, circle, rect or slot of a sketch, or a list of them: then it sits in the middle of that, facing out of the sketch, also on a slope. For a countersunk screw: the middle of the top of its head', '!');
const FACING = a('facing', '-Z', 'the way it stands out of that face: X, -X, Y, -Y, Z or -Z (default Z). The shaft of a screw goes the other way, into the part');
const FLIP = a('flip', 'true', 'with at: a sketch, it faces the other way');
const TURN = a('turn', 'angle', 'turns its six sides; 0 puts a corner where polygon(...) puts one');

export const OPS: readonly OpSpec[] = [
  // ---- the sketch and its shapes
  {
    name: 'sketch',
    group: 'sketch',
    doc: 'A flat drawing on a plane. Its closed outlines become profiles; a shape inside another is a hole.',
    args: [a('on', 'plane', 'XY, XZ, YZ, a plane step, or a flat face such as plate.top', '!p'), a('x', 'X | Y | Z', 'on a face: the world axis the sketch x direction follows'), a('imported', 'import(...)', 'where a DXF or SVG sketch came from')],
    example: 'base = sketch(on: XY) {\n  outline = rect(center: (0, 0), size: (width, depth), corner_radius: 5 mm)\n  bore = circle(center: (0, 0), diameter: 22 mm)\n}',
  },
  { name: 'rect', group: 'shape', doc: 'A rectangle. Sides: NAME_bottom, NAME_right, NAME_top, NAME_left.', args: [a('center', '(x, y)', 'its middle'), a('corner', '(x, y)', 'or its lower left corner'), a('size', '(w, h)', 'width along x, height along y', '!'), a('corner_radius', 'length', 'rounds the four corners'), CONSTRUCTION] },
  { name: 'circle', group: 'shape', doc: 'A circle.', args: [a('center', '(x, y) | point', 'its middle', '!p'), a('diameter', 'length', 'give this or radius'), a('radius', 'length', 'give this or diameter'), a('guess', 'number', 'a start radius for a circle sized by constraints'), CONSTRUCTION] },
  { name: 'arch', group: 'shape', doc: 'An outline that is flat at one end and round at the other, with straight sides between: an ear, a lug, a tab with a hole. Sides: NAME_foot, NAME_right, NAME_round, NAME_left.', args: [a('foot', '(x, y)', 'the middle of the flat end', '!'), a('center', '(x, y)', 'the center of the round end, straight above, below or beside the foot', '!'), a('width', 'length', 'how wide; the round end has half of it as its radius', '!'), CONSTRUCTION], example: 'ear = arch(foot: (0, 10), center: (0, 55), width: 40 mm)' },
  { name: 'hull', group: 'shape', doc: 'The outline round two or more circles, as a band pulled tight about them: an arm, a link or a lever that is wide at one joint and narrow at the other. Sides: NAME_1, NAME_2 ..., anticlockwise: lines and arcs in turn, with waist only arcs.', args: [
    a('circles', 'circle(center: (x, y), diameter: d), ...', 'two or more', '!*'), a('waist', 'length', 'with two circles: the sides curve in, to this width at the narrowest place'), CONSTRUCTION],
    example: 'arm = hull(circle(center: (0, 0), diameter: 60 mm), circle(center: (130, 0), diameter: 40 mm), waist: 30 mm)' },
  { name: 'slot', group: 'shape', doc: 'A slot with round ends, along x when it is wider than high, otherwise along y.', args: [a('center', '(x, y)', 'its middle', '!'), a('size', '(w, h)', 'overall width and height, round ends included', '!'), CONSTRUCTION] },
  { name: 'gear', group: 'shape', doc: 'A gear wheel with real (involute) teeth, as one outline. Two gears run together when they have the same module. With meets, the second gear gets its place and the turn of its teeth from the first; draw both on planes that look the same way. With meets and the name of a worm it is the wheel of that worm: draw it on a plane at a right angle to the sketch of the worm, half its thickness below the axis of the worm, and below the extrude of the worm. With inside it is the hole of a ring gear: put a larger circle round it in the same sketch. A ring round a sun and its planets has the teeth of the sun and twice those of a planet, and the teeth of sun and ring together can be divided by the number of planets.', args: [a('teeth', 'number', 'how many', '!'), a('module', 'length', 'the size of the teeth: the gear measures module * teeth across, halfway up the teeth. With meets it is taken from the other gear'), a('center', '(x, y)', 'its middle; give this or meets'), a('meets', 'sketch.gear', 'the gear it runs with'), a('toward', 'angle', 'with meets: which way it lies from the other gear, 0 deg is to the right (default)'), a('play', 'length', 'free room between the teeth (default 0.2 mm, for printing)'), a('pressure', 'angle', 'the slope of the teeth (default 20 deg)'), a('helix', 'angle', 'with center: slanted teeth, which run quieter (default 0 deg); the gear that meets it slants the other way'), a('start', 'angle', 'with center: where the first tooth points'), a('inside', 'true | false', 'the teeth of a ring, pointing in (default false)')], example: 'pinion = gear(center: (0, 0), teeth: 20, module: 2 mm)\nwheel = gear(teeth: 40, meets: small_sketch.pinion)' },
  { name: 'worm', group: 'shape', doc: 'A worm: a screw that turns a wheel slowly, its axis at a right angle to that of the wheel. Its extrude makes the thread, and is as long as the worm. One turn moves the wheel by one tooth, and the wheel cannot turn it back.', args: [a('center', '(x, y)', 'its axis', '!'), a('module', 'length', 'the size of the teeth, as for a gear', '!'), a('diameter', 'length', 'across, halfway up the thread (default 10 * module)'), a('starts', 'number', 'threads side by side: 2 turns the wheel twice as fast (default 1, 4 at most)'), a('play', 'length', 'free room between the teeth (default 0.2 mm, for printing)')], example: 'screw = worm(center: (0, 20 mm), module: 1.5 mm)\nwheel = gear(teeth: 30, meets: worm_sketch.screw)' },
  { name: 'pulley', group: 'shape', doc: 'A pulley with teeth for a GT2 belt (2 mm from tooth to tooth), as one outline. It measures 0.6366 * teeth across, less 0.5 mm. The second pulley gets its place from the first and the length of the belt. The name of a pulley or a gear is also a place, for its bore or its shaft: circle(center: wheel_sketch.large, ...).', args: [a('teeth', 'number', 'how many: 16 or 20 on a motor is usual', '!'), a('center', '(x, y)', 'its middle; give this or meets'), a('meets', 'sketch.pulley', 'the pulley it shares a belt with'), a('belt', 'length', 'with meets: how long the closed belt is, such as 200, 280 or 400 mm'), a('toward', 'angle', 'with meets: which way it lies from the other pulley, 0 deg is to the right (default)')], example: 'small = pulley(center: (0, 0), teeth: 20)\nlarge = pulley(teeth: 60, meets: motor_sketch.small, belt: 200 mm)' },
  { name: 'belt', group: 'shape', doc: 'A closed GT2 belt round two pulleys, as a flat band. Extrude it 6 mm: the usual width. It is a part of its own and needs no joint: gears(...) makes its pulleys turn together.', args: [a('from', 'sketch.pulley', 'one pulley', '!'), a('to', 'sketch.pulley', 'the other', '!')], example: 'loop = belt(from: motor_sketch.small, to: wheel_sketch.large)' },
  { name: 'rack', group: 'shape', doc: 'A straight bar with teeth that a gear pushes along: a turn becomes a slide. It gets its place and the size of its teeth from the gear. Sides: NAME_back, NAME_start, NAME_end.', args: [a('teeth', 'number', 'how many; each takes 3.14 * module of the length', '!'), a('meets', 'sketch.gear', 'the gear it runs with', '!'), a('toward', 'angle', 'which way it lies from the gear: 0 deg is to the right (default), -90 deg is below'), a('base', 'length', 'the solid bar behind the teeth (default 2 * module)'), a('play', 'length', 'free room between the teeth (default 0.2 mm, for printing)')], example: 'bar = rack(teeth: 16, meets: small_sketch.pinion, toward: -90 deg)' },
  { name: 'polygon', group: 'shape', doc: 'A regular polygon. Give across (flat to flat) or diameter (corner to corner). Sides: NAME_1, NAME_2 ...', args: [a('center', '(x, y)', 'its middle', '!'), a('sides', 'number', 'three or more', '!'), a('across', 'length', 'distance between opposite flats'), a('diameter', 'length', 'circle through the corners'), a('rotation', 'angle', 'turns it; 0 puts a corner on +x'), CONSTRUCTION] },
  { name: 'path', group: 'shape', doc: 'An outline from point to point. Each item is a point (x, y) for a straight side, or arc(...). Closed unless closed: false. Sides: NAME_1, NAME_2 ... in order.', args: [a('points', '(x, y) or arc(to: (x, y), ...)', 'two or more, in order; the first is the start', '!*'), a('closed', 'true | false', 'false leaves it open, for a sweep path or a rib'), CONSTRUCTION], example: 'profile = path((0, 0), (40, 0), (40, 10), arc(to: (30, 20), center: (30, 10), turn: ccw), (0, 20))' },
  { name: 'arc', group: 'shape', doc: 'An arc. In a path: arc(to:, center: | through:, turn:). On its own: arc(center, start, end), counter-clockwise.', args: [a('center', '(x, y) | point', 'its middle', 'p'), a('start', '(x, y) | point', 'on its own only', 'p'), a('end', '(x, y) | point', 'on its own only', 'p'), a('to', '(x, y)', 'in a path: where it ends'), a('through', '(x, y)', 'in a path: a point it passes, in place of center'), a('turn', 'ccw | cw', 'in a path with center: the way it turns (default ccw)'), CONSTRUCTION] },
  { name: 'line', group: 'shape', doc: 'One straight line.', args: [a('from', '(x, y) | point', 'its start', '!p'), a('to', '(x, y) | point', 'its end', '!p'), CONSTRUCTION] },
  { name: 'point', group: 'shape', doc: 'A point, for hole centres or for lines to share.', args: [a('at', '(x, y)', 'held exactly here', 'p'), a('guess', '(x, y)', 'starts here; constraints place it'), CONSTRUCTION] },
  { name: 'spline', group: 'shape', doc: 'A smooth curve through points.', args: [a('points', '(x, y) | point', 'two or more', '!*'), CONSTRUCTION] },
  { name: 'ellipse', group: 'shape', doc: 'An ellipse. It must not touch other curves or lie inside them. Sizes are fixed numbers.', args: [a('center', '(x, y) | point', 'its middle', '!p'), a('radii', '(major, minor)', 'half its length and width', '!'), a('rotation', 'angle', 'turns the long axis'), CONSTRUCTION] },
  { name: 'text', group: 'shape', doc: 'Letters as outlines, to raise or engrave.', args: [a('value', '"text"', 'what it says', '!p'), a('at', '(x, y) | point', 'where the baseline starts', '!'), a('height', 'length', 'capital letter height', '!'), a('align', 'center | right', 'puts the middle or the end of the text there: center for a name under a knob'), a('font', '"name"', 'only "Helvetiker" for now'), a('rotation', 'angle', 'turns it')] },
  { name: 'ring', group: 'shape', doc: 'Copies of a shape evenly around a circle. Items: NAME_1, NAME_2 ...', args: [a('shape', 'circle(diameter: d) | point() | rect(size: ...)', 'the shape, without its center', '!p'), a('center', '(x, y)', 'the middle of the circle', '!'), a('diameter', 'length', 'of the circle the copies sit on', '!'), a('count', 'number', 'how many', '!'), a('start', 'angle', 'where the first one is; 0 is +x')], example: 'bolts = ring(circle(diameter: 3.4 mm), center: (0, 0), diameter: 31 mm, count: 4, start: 45 deg)' },
  { name: 'grid', group: 'shape', doc: 'Copies of a shape in rows, centred on a point. Items: NAME_1, NAME_2 ...', args: [a('shape', 'circle(diameter: d) | point() | rect(size: ...)', 'the shape, without its center', '!p'), a('center', '(x, y)', 'the middle of the grid', '!'), a('count', '(nx, ny)', 'how many along x and y', '!'), a('spacing', '(dx, dy)', 'centre to centre; 0 across a single row', '!')] },
  { name: 'use_edge', group: 'shape', doc: 'A body edge copied into the sketch; it follows the body.', args: [a('edge', 'edge(...)', 'the edge', '!p'), a('start', '(x, y) | point', 'its start in the sketch', '!'), a('end', '(x, y) | point', 'its end in the sketch', '!'), a('range', '(from, to)', 'the part of the edge kept by a trim'), CONSTRUCTION] },

  // ---- constraints
  ...['horizontal', 'vertical'].map((name): OpSpec => ({ name, group: 'constraint', doc: `The line is ${name}.`, args: [a('line', 'line', 'the line', '!p')] })),
  ...(
    [
      ['parallel', 'Two lines keep the same direction.'],
      ['perpendicular', 'Two lines at a right angle.'],
      ['tangent', 'Two curves touch smoothly.'],
      ['equal', 'Two lines of one length, or two circles or arcs of one radius.'],
      ['concentric', 'Two circles or arcs share a centre.'],
      ['collinear', 'Two lines on one line.'],
    ] as const
  ).map(([name, doc]): OpSpec => ({ name, group: 'constraint', doc, args: [a('a', 'curve', 'the first', '!p'), a('b', 'curve', 'the second', '!p')] })),
  { name: 'coincident', group: 'constraint', doc: 'Two points in one place.', args: [a('a', 'point', 'the first', '!p'), a('b', 'point', 'the second', '!p')] },
  { name: 'midpoint', group: 'constraint', doc: 'A point in the middle of a line.', args: [a('point', 'point', 'the point', '!p'), a('line', 'line', 'the line', '!p')] },
  { name: 'symmetric', group: 'constraint', doc: 'Two points mirrored about a line or a point.', args: [a('a', 'point', 'the first', '!p'), a('b', 'point', 'the second', '!p'), a('about', 'line | point', 'the mirror', '!p')] },
  { name: 'on_curve', group: 'constraint', doc: 'A point on a line, circle or arc.', args: [a('point', 'point', 'the point', '!p'), a('curve', 'curve', 'the curve', '!p')] },
  { name: 'fixed', group: 'constraint', doc: 'A point that does not move.', args: [a('point', 'point', 'the point', '!p'), a('at', '(x, y)', 'held here; without it, held where it is')] },
  ...(
    [
      ['distance', 'The distance between two points, a point and a line, or two parallel lines.'],
      ['distance_x', 'The distance along x from the first point to the second.'],
      ['distance_y', 'The distance along y from the first point to the second.'],
    ] as const
  ).map(([name, doc]): OpSpec => ({ name, group: 'constraint', doc, args: [a('a', 'point | line', 'from', '!p'), a('b', 'point | line', 'to', '!p'), a('value', 'length', 'the size', '!p')] })),
  { name: 'angle', group: 'constraint', doc: 'The angle between two lines.', args: [a('a', 'line', 'the first', '!p'), a('b', 'line', 'the second', '!p'), a('value', 'angle', 'the size', '!p')] },
  { name: 'radius', group: 'constraint', doc: 'The radius of a circle or arc.', args: [a('curve', 'curve', 'the curve', '!p'), a('value', 'length', 'the size', '!p')] },
  { name: 'diameter', group: 'constraint', doc: 'The diameter of a circle or arc.', args: [a('curve', 'curve', 'the curve', '!p'), a('value', 'length', 'the size', '!p')] },
  { name: 'offset', group: 'constraint', doc: 'Copies of curves kept at one distance. Each pair is [original, copy, side], side 1 or -1.', args: [a('pairs', '[original, copy, side]', 'one or more', '!*'), a('distance', 'length', 'the size', '!')] },

  // ---- features that make material
  {
    name: 'extrude',
    group: 'create',
    doc: 'Pushes a profile straight out of its sketch plane. Alone it makes a new body.',
    args: [a('profile', 'profile', 'a sketch (all of it), or sketch.region(outline)', '!p'), a('distance', 'length', 'how far'), a('through', 'true', 'with cut: all the way through the body, on both sides of the sketch plane; flip: true or false cuts one side only'), a('to', 'plane | face', 'up to a plane or a flat face'), a('extra', 'length', 'with to: go this much further'), a('symmetric', 'true', 'half of distance on each side of the plane'), a('back', 'length', 'also this far on the other side'), a('flip', 'true', 'go the other way'), ...RESULT],
    example: 'plate = extrude(base, distance: 6 mm)\npocket = extrude(recess, distance: 2 mm, cut: plate)',
  },
  { name: 'revolve', group: 'create', doc: 'Turns a profile about a line of the same sketch. The profile must not cross the line.', args: [a('profile', 'profile', 'the profile', '!p'), a('axis', 'sketch.line', 'a line in that sketch; make it construction: true', '!'), a('angle', 'angle', 'how far (default 360 deg)'), ...RESULT] },
  { name: 'sweep', group: 'create', doc: 'Moves a profile along a path. The profile sketch must sit at the start of the path, across it. A path of edges is a run of edges that join end to end on one body.', args: [a('profile', 'profile', 'the profile', '!p'), a('path', 'sketch | [sketch.curve, ...] | [edge(...), ...] | helix', 'the route', '!'), a('corners', 'mitre | round', 'at sharp corners (default round)'), a('orientation', 'follow | upright | fixed', 'how the profile turns (default follow)'), a('twist', 'angle', 'total twist; needs orientation: fixed and a straight path'), ...RESULT] },
  { name: 'loft', group: 'create', doc: 'Blends through two or more profiles, each on its own plane, with no holes in them. One profile and an end give a cone or a pyramid.', args: [a('profiles', 'profile', 'in order', '!*'), a('end', 'sketch.point', 'close to a tip'), a('ruled', 'true', 'straight sides'), ...RESULT] },
  { name: 'rib', group: 'create', doc: 'A wall along open curves, joined to a body.', args: [a('curves', 'sketch | [sketch.curve, ...]', 'the line of the wall', '!p'), a('join', 'body', 'the body it supports', '!'), a('thickness', 'length', 'wall thickness', '!'), a('depth', 'length', 'how far along the sketch normal', '!'), a('side', 'centred | one | other', 'where the thickness goes'), a('flip', 'true', 'go the other way')] },
  { name: 'surface', group: 'create', doc: 'A sheet with no thickness, for thicken.', args: [a('curves', 'sketch | [sketch.curve, ...]', 'the line of the sheet', '!p'), a('depth', 'length', 'how far', '!'), a('flip', 'true', 'go the other way')] },
  { name: 'import', group: 'create', doc: 'A body from a STEP, STL or 3MF file. It has no history, but later steps can cut, join and round it (STEP).', args: [a('file', '"name"', 'the file name', '!p'), a('format', 'step | stl | 3mf', 'the format', '!'), a('units', 'mm | cm | m | in', 'the units', '!'), a('sha256', '"hash"', 'identifies the stored file', '!'), a('bytes', 'number', 'its size', '!')] },

  // ---- features that change a body
  {
    name: 'hole',
    group: 'modify',
    doc: 'Drilled holes at sketch points, into the body. Prefer it to a circle and a cut for screws.',
    args: [a('at', 'sketch | sketch.point | [ ... ]', 'the centres; a sketch means all its points', '!p'), a('diameter', 'length', 'the hole', '!'), a('depth', 'length', 'how deep; give this or through'), a('through', 'true', 'all the way'), a('counterbore', '(diameter, depth)', 'a flat recess for a screw head'), a('countersink', '(diameter, angle)', 'a cone for a screw head, usually 90 deg'), a('tip', 'angle', 'drill point angle; without it the bottom is flat'), a('flip', 'true', 'drill the other way'), BODY],
    example: 'screws = hole(marks, diameter: 3.4 mm, through: true, counterbore: (6.5 mm, 3 mm), body: plate)',
  },
  { name: 'fillet', group: 'modify', doc: 'Rounds edges. Do this late: after cuts and joins.', args: [a('edges', 'edges', 'which edges', '!p'), a('radius', 'length', 'the size', '!'), BODY], example: 'soft = fillet(edges(plate, parallel: Z), radius: 3 mm)' },
  { name: 'chamfer', group: 'modify', doc: 'Bevels edges.', args: [a('edges', 'edges', 'which edges', '!p'), a('distance', 'length', 'the size', '!'), BODY] },
  { name: 'shell', group: 'modify', doc: 'Hollows a body, leaving walls inside its surface. Shell before filleting the open rim.', args: [a('body', 'body', 'the body', '!p'), a('open', 'faces', 'the faces to remove', '!'), a('thickness', 'length', 'wall thickness', '!'), a('direction', 'inward | outward', 'only inward builds today')] },
  { name: 'thread', group: 'modify', doc: 'A screw thread on a round face or a hole.', args: [a('on', 'face | hole', 'the round face, or a hole step', '!p'), a('point', 'sketch.point', 'which hole of the hole step'), a('size', '"M6"', 'the designation', '!'), a('pitch', 'length', 'the pitch', '!'), a('length', 'length', 'how long, from the end of the rod; needed on a rod. In a hole, without it the whole hole'), a('type', 'external | internal', 'default external; internal in a hole'), a('clearance', 'length', 'gap for printing, 0.2 mm is usual (default 0 mm)'), a('hand', 'right | left', 'default right'), a('real', 'true', 'cut the thread; otherwise it is only drawn'), a('standard', 'word', 'default ISO-metric'), BODY] },
  { name: 'draft', group: 'modify', doc: 'Tilts faces, for moulding or to print without supports.', args: [a('faces', 'faces', 'which faces', '!p'), a('angle', 'angle', 'the tilt', '!'), a('pull', 'axis', 'the direction (default Z)'), a('neutral', 'plane', 'where the faces stay put', '!'), BODY] },
  { name: 'thicken', group: 'modify', doc: 'Moves faces outward or inward, or gives a sheet a thickness.', args: [a('faces', 'faces', 'which faces', '!p'), a('thickness', 'length', 'how much', '!'), a('direction', 'outward | inward', 'default outward'), BODY] },

  // ---- repeats
  { name: 'linear_pattern', group: 'repeat', doc: 'Repeats steps, or a whole body, along a direction. count includes the original.', args: [a('of', 'step | [step, ...] | body', 'what to repeat', '!p'), a('along', 'axis', 'X, Y, Z, an edge or a sketch line', '!'), a('count', 'number', 'how many in all', '!'), a('spacing', 'length', 'from one to the next', '!'), BODY] },
  { name: 'circular_pattern', group: 'repeat', doc: 'Repeats steps, or a whole body, about an axis. count includes the original.', args: [a('of', 'step | [step, ...] | body', 'what to repeat', '!p'), a('about', 'axis', 'X, Y, Z, an edge, a round face or a sketch line', '!'), a('count', 'number', 'how many in all', '!'), a('angle', 'angle', 'the whole spread (default 360 deg)'), BODY] },
  { name: 'mirror', group: 'repeat', doc: 'Mirrors steps, or a whole body, in a plane.', args: [a('of', 'step | [step, ...] | body', 'what to mirror', '!p'), a('plane', 'plane', 'the mirror', '!'), a('join', 'true | false', 'false makes the mirror a new body (default true)'), BODY] },

  // ---- whole bodies
  { name: 'union', group: 'body', doc: 'Joins bodies into the first.', args: [a('bodies', 'body', 'the first stays; the others join it', '!*'), a('keep', 'true', 'keep the others too')] },
  { name: 'subtract', group: 'body', doc: 'Removes bodies from the first.', args: [a('bodies', 'body', 'the first stays; the others are removed from it', '!*'), a('keep', 'true', 'keep the others too')] },
  { name: 'common', group: 'body', doc: 'Keeps only what the bodies share.', args: [a('bodies', 'body', 'the first stays', '!*'), a('keep', 'true', 'keep the others too')] },
  { name: 'split', group: 'body', doc: 'Cuts a body in two at a plane. The new half takes this name.', args: [a('body', 'body', 'the body', '!p'), a('plane', 'plane', 'where', '!'), a('keep', 'both | one', 'default both'), a('flip', 'true', 'swap the halves')] },
  { name: 'delete', group: 'body', doc: 'Removes whole bodies.', args: [a('bodies', 'body', 'which', '!*')] },
  { name: 'move', group: 'body', doc: 'Moves a body.', args: [a('body', 'body', 'the body', '!p'), a('by', '(x, y, z)', 'how far', '!'), a('copy', 'true', 'leave the original and make a new body')] },
  { name: 'rotate', group: 'body', doc: 'Turns a body about an axis.', args: [a('body', 'body', 'the body', '!p'), a('about', 'axis', 'X, Y, Z, an edge, a round face or a sketch line', '!'), a('angle', 'angle', 'how far', '!'), a('copy', 'true', 'leave the original and make a new body')] },
  {
    name: 'place',
    group: 'body',
    doc: 'Puts a part where it belongs by how it fits: its face on a face, its axis on an axis. What you leave out stays as it was drawn. A face of the part turns to look at the other one.',
    args: [a('body', 'body', 'the part', '!p'), a('face', 'face', 'a flat face of the part'), a('on', 'face | plane', 'with face: what it goes against'), a('gap', 'length', 'with face: room between the two (default 0)'), a('axis', 'axis', 'a round face or an edge of the part'), a('around', 'axis', 'with axis: the line it goes to, a round face, an edge, X, Y, Z or a sketch line'), a('turn', 'angle', 'turned this far, about that axis or on that face'), a('copy', 'true', 'leave the original and make a new body')],
    example: 'wheel_place = place(wheel, face: wheel.bottom, on: frame.right, axis: wheel.side(bore), around: axle.side(rod), gap: 0.5 mm)',
  },
  { name: 'scale', group: 'body', doc: 'Scales a body about the origin.', args: [a('body', 'body', 'the body', '!p'), a('factor', 'number', 'above zero', '!'), a('copy', 'true', 'leave the original and make a new body')] },

  // ---- references
  { name: 'plane', group: 'reference', doc: 'A flat plane to sketch on: moved from another by offset, turned about an axis, or midway between two.', args: [a('from', 'plane', 'the plane it is measured from', 'p'), a('offset', 'length', 'moved along its normal; may be negative'), a('angle', 'angle', 'with about: turned this far'), a('about', 'axis', 'with angle: an axis parallel to the plane'), a('between', '[plane, plane]', 'midway')], example: 'top_plane = plane(XY, offset: 20 mm)' },
  { name: 'helix', group: 'reference', doc: 'A spiral path for a sweep.', args: [a('radius', 'length', 'its radius'), a('about', 'axis', 'its axis (default Z)'), a('edge', 'edge(...)', 'or the round edge it starts on'), a('pitch', 'length', 'rise in one turn', '!'), a('turns', 'number', 'give this or height'), a('height', 'length', 'give this or turns'), a('end_radius', 'length', 'makes it conical'), a('hand', 'right | left', 'default right')] },

  // ---- selections
  {
    name: 'edges',
    group: 'select',
    doc: 'Every edge that fits all the rules.',
    args: [a('of', 'body | step | face | [face, ...]', 'a body: all its edges; a later step: the edges it made; a face: its border', '!p'), a('parallel', 'X | Y | Z', 'straight edges in this direction'), a('kind', 'line | circle | ...', 'the kind of curve'), a('radius', 'length', 'round edges of this radius'), a('furthest', '+Z | -X | ...', 'the ones furthest this way'), a('near', '(x, y, z)', 'the one nearest this point'), a('on', 'face | [face, ...]', 'only edges on these faces')],
    example: 'edges(plate, parallel: Z)   edges(plate.top)   edges(boss, kind: circle, furthest: +Z)',
  },
  { name: 'faces', group: 'select', doc: 'Every face that fits all the rules.', args: [a('of', 'body | step | face | [face, ...]', 'a body, or a step: the faces it made', '!p'), a('normal', '+Z | -X | ...', 'flat faces that look this way'), a('parallel', 'X | Y | Z', 'flat faces that contain this direction'), a('kind', 'plane | cylinder | ...', 'the kind of surface'), a('radius', 'length', 'round faces of this radius'), a('furthest', '+Z | -X | ...', 'the ones furthest this way'), a('near', '(x, y, z)', 'the one nearest this point')] },
  { name: 'edge', group: 'select', doc: 'The edge between two faces.', args: [a('a', 'face', 'one face', '!p'), a('b', 'face', 'the other', 'p'), a('of', 'step', 'the step that made it'), a('many', 'true', 'every piece of it'), a('near', '(x, y, z)', 'if there are several: the nearest')] },
  { name: 'face', group: 'select', doc: 'A face by its full name, as the report prints it.', args: [a('key', '"name"', 'the name', '!p'), a('of', 'step', 'the step that made it'), a('many', 'true', 'every piece of it')] },
  { name: 'middle', group: 'select', doc: 'The middle between points of a sketch, for at: of a part that is bought.', args: [a('points', 'sketch.point, ...', 'two points or more', '!*')] },
  { name: 'vertex', group: 'select', doc: 'A corner by its full name.', args: [a('key', '"name"', 'the name', '!p'), a('of', 'step', 'the step that made it')] },

  // ---- the model itself
  // ---- parts that are bought
  { name: 'screw', group: 'standard', doc: `A screw with its real head. It makes no hole: cut that first. In mm: ${SCREW_SIZES}`, args: [a('size', '"M5"', 'M2, M2.5, M3, M4, M5, M6, M8, M10 or M12', '!p'), a('length', 'length', `without the head; a countersunk screw is measured with it. Shops have ${SCREW_LENGTHS.slice(0, 14).join(', ')} mm`, '!'), a('head', 'socket | hex | countersunk', 'default socket'), AT, FACING, FLIP, TURN], example: 'bolts = screw("M5", length: 20 mm, at: [(-15, 0, 8), (15, 0, 8)])' },
  { name: 'nut', group: 'standard', doc: 'A hex nut.', args: [a('size', '"M5"', 'as for a screw', '!p'), AT, FACING, FLIP, TURN], example: 'bolt_nuts = nut("M5", at: [(-15, 0, 0), (15, 0, 0)], facing: -Z)' },
  { name: 'washer', group: 'standard', doc: 'A flat washer.', args: [a('size', '"M5"', 'as for a screw', '!p'), AT, FACING, FLIP] },
  { name: 'bearing', group: 'standard', doc: 'A ball bearing.', args: [a('size', '"608"', `${TAUGHT_BEARINGS.map((k) => { const b = BALL_BEARINGS[k]!; return `${k} (${b.bore} x ${b.outside} x ${b.width})`; }).join(', ')}, or another from find_part`, '!p'), AT, FACING, FLIP], example: 'wheel_bearing = bearing("608", at: (0, 0, 3))' },
  { name: 'insert', group: 'standard', doc: `A brass threaded insert, melted into a printed part so that a screw holds in plastic. It lies in its hole, flush with the face. Cut the hole first, narrower than the insert on purpose, ${INSERT_ROOM.below} mm deeper than it is long, with ${INSERT_ROOM.wall} mm or more of wall round it. In mm: ${Object.entries(THREADED_INSERTS).map(([k, s]) => `${k}: hole ${s.hole}, ${s.length} long, ${s.outside} outside`).join('; ')}. The screw into it is a length from a shop, no longer than what it passes through plus the insert.`, args: [a('size', '"M3"', Object.keys(THREADED_INSERTS).join(', '), '!p'), a('at', '(x, y, z) | sketch.a', 'the middle of the open end of its hole, or a list; or the points of the sketch the holes were drilled from', '!'), a('facing', '-Z', 'the way the hole opens: X, -X, Y, -Y, Z or -Z (default Z)'), FLIP], example: 'lid_inserts = insert("M3", at: [(-20, 0, 15), (20, 0, 15)])' },
  { name: 'motor', group: 'standard', doc: `A motor with its shaft and its screw holes. In mm, seen from the shaft: ${TAUGHT_MOTORS.map((k) => `${k}: ${MOTORS[k]!.room}`).join('; ')}. Look others up with find_part. A part on its shaft gets hinge(part, on: motor).`, args: [a('size', '"NEMA17"', `${TAUGHT_MOTORS.join(', ')}, or another from find_part`, '!p'), a('at', '(x, y, z) | sketch.a', 'where the middle of the shaft leaves the mounting face', '!'), a('facing', '-Z', 'the way the shaft points: X, -X, Y, -Y, Z or -Z (default Z). The body goes the other way'), FLIP, a('length', 'length', `of the body, for NEMA17 (default ${MOTORS.NEMA17!.length} mm) and NEMA23 (${MOTORS.NEMA23!.length} mm)`), a('turn', 'angle', 'turns it about its shaft')], example: 'drive = motor("NEMA17", at: (0, 0, 0))' },
  { name: 'part', group: 'standard', doc: 'A library part, bought or saved by the person: electronics, controls, power, motion, hardware. Look it up with find_part first. It makes no holes.', args: [a('size', '"raspberry-pi-5"', 'its name in the library', '!p'), a('at', '(x, y, z) | sketch.a', 'where it sits: a control or a screen on the back of its panel, anything else with the middle of its underside. In a sketch: the middle of a shape, facing out of the sketch, also on a slope', '!'), a('facing', '-Z', 'the way it looks: X, -X, Y, -Y, Z or -Z (default Z)'), FLIP, a('turn', 'angle', 'turns it about that direction'), a('sha256', '"hash"', 'for a saved part: its stored shape, from find_part')], example: 'volume = part("potentiometer-16mm", at: (0, 0, 27))' },
  { name: 'cable', group: 'standard', doc: 'A cable or a wire that you can see, with its length in the parts list. It runs straight from place to place and bends round at each via. It makes no room for itself: that is channel. It does not follow a joint.', args: [a('from', '(x, y, z)', 'where it starts, such as the face of a socket', '!'), a('to', '(x, y, z)', 'where it ends', '!'), a('via', '[(x, y, z), ...]', 'the places between, in order. Start and end with one straight out of each socket'), a('diameter', 'length', 'over its sleeve: a single wire 1.5 mm, USB 4 mm', '!'), a('bend', 'length', 'the radius of its bends (default 3 x diameter)'), a('pins', '("Pico GP5", "encoder A")', 'what its start and its end are joined to, for the wiring list in the guide')], example: 'power = cable(from: (0, 0, 5), to: (80, 30, 5), via: [(20, 0, 5), (60, 30, 5)], diameter: 3 mm)' },
  { name: 'channel', group: 'modify', doc: 'Room for a cable in a part, along the whole cable. With open it is a groove in which the cable is laid from that side; without, a round hole through the part.', args: [a('body', 'body', 'the part to cut', '!p'), a('cable', 'cable step', 'the cable it is for', '!'), a('open', 'Z', 'the open side: X, -X, Y, -Y, Z or -Z.'), a('play', 'length', 'room on each side of the cable (default 0.3 mm)')], example: 'power_groove = channel(base, cable: power, open: Z)' },
  { name: 'hinge', group: 'joint', doc: 'The body turns about an axis. It is drawn at 0 deg. The build turns it all the way and says what it runs into. A rod between a crank and a slide has two, one at each end: the slide then follows the crank.', args: [a('body', 'body', 'the part that turns', '!p'), a('on', 'body', 'the part that holds it; without it, it is held by the ground'), a('axis', 'X | Y | Z | round face | edge | sketch.line', 'what it turns about; leave it out on a motor. Positive angles go anticlockwise when the axis points at you'), a('at', '(x, y, z)', 'a place on the axis, with axis X, Y or Z'), a('from', 'angle', 'how far it goes back (default 0 deg)'), a('to', 'angle', 'how far it opens (default 360 deg: all the way round)')], example: 'lid_hinge = hinge(lid, on: base, axis: X, at: (0, 30, 20), to: 110 deg)' },
  { name: 'slider', group: 'joint', doc: 'The body slides along a line. It is drawn in its place at 0.', args: [a('body', 'body', 'the part that slides', '!p'), a('on', 'body', 'the part that holds it'), a('along', 'X | -X | Y | -Y | Z | -Z | edge | sketch.line', 'the direction', '!'), a('from', 'length', 'how far it goes back (default 0)'), a('to', 'length', 'how far it goes', '!')], example: 'drawer_slide = slider(drawer, on: cabinet, along: X, to: 80 mm)' },
  { name: 'rests', group: 'joint', doc: 'The body lies on another one and is pushed by it, such as a follower on a cam or a lever on a drum with pins. It moves along its own slider or hinge, and falls back until it touches again, or until that joint ends. Draw it where the two touch. The outline of the cam says how far it goes. The build measures it all the way round.', args: [a('body', 'body', 'the part that is pushed; it has a slider or a hinge', '!p'), a('on', 'body', 'the part that pushes it: the cam, or its shaft', '!')], example: 'lift = rests(fish, on: cam)' },
  { name: 'gears', group: 'joint', doc: 'Two gears that drive each other, each about its own middle, two pulleys on one belt, a worm and its wheel, or a gear and the rack it slides. A gear with a hinge on a carriage, rolls along a rack that stands still where the carriage slides: gears(pinion, bar). Planets have a hinge on a carrier, and the carrier one about the middle: gears(sun, planet) for each planet, and gears(planet, ring) for one. A ring without a hinge stands still, and the carrier follows the sun. Both are extrudes of a sketch with a gear, a pulley or a rack, and the ratio follows from the teeth.', args: [a('first', 'body', 'the gear that is turned', '!p'), a('second', 'body', 'the gear, the pulley or the rack it drives', '!p')], example: 'drive = gears(pinion, wheel)' },
  { name: 'attach', group: 'joint', doc: 'The body moves along with another one, such as a knob on a shaft. A body without a joint stands still.', args: [a('body', 'body', 'the part', '!p'), a('to', 'body', 'the part it is fixed to', '!')], example: 'knob_fit = attach(knob, to: shaft)' },
  { name: 'model', group: 'other', doc: 'Names the model. The first line.', args: [a('name', '"text"', 'the name', '!p'), a('units', 'mm | cm | in', 'units the app shows (default mm)')] },
  { name: 'show', group: 'other', doc: 'How a body is listed.', args: [a('body', 'body', 'the body', '!p'), a('name', '"text"', 'its name'), a('visible', 'true | false', 'false hides it')] },
  { name: 'expect', group: 'other', doc: 'What the finished part must measure. It makes no shape; the build says when the part differs.', args: [a('size', '(x, y, z)', 'the whole part: wide, deep, high'), a('hole', 'length', 'the diameter of a round hole'), a('at', '(x, y, z)', 'a place on the middle line of that hole, from the origin of the part')], example: 'expect(hole: 5.5 mm, at: (25, 0, 45))' },
  { name: 'explode', group: 'other', doc: 'Where the exploded view draws a part, instead of the place that is worked out. The model stays as it is.', args: [a('body', 'body', 'the part', '!p'), a('by', '(x, y, z)', 'how far from its assembled place', '!')], example: 'explode(lid, by: (0, 0, 40 mm))' },
  { name: 'look', group: 'other', doc: `The material and the colour of a part, for the view, files and weight. Copies look the same. Materials: ${Object.keys(MATERIALS).join(', ')}. Colours: ${Object.keys(COLOURS).join(', ')}.`, args: [a('body', 'body', 'the part', '!p'), a('material', 'petg | ...', 'what it is made of'), a('color', 'red | "#ea7f2e"', 'a name, or "#rrggbb"'), a('bought', '"text"', 'not made: what to buy, such as the phone in a stand')], example: 'look(lid, material: petg, color: orange)' },
  { name: 'drawing_size', group: 'other', doc: 'A size added to the drawing of a part. Places are in the view, from its lower left corner. The text above or below the two points measures across, beside them it measures up, and else straight from one to the other. The build does not use it.', args: [a('body', 'body', 'the part', '!p'), a('view', 'front | top | right', 'the view it is in', '!'), a('from', '(x, y)', 'the first point', '!'), a('to', '(x, y)', 'the second point', '!'), a('at', '(x, y)', 'where the number stands', '!')], example: 'drawing_size(plate, view: top, from: (10, 5), to: (50, 5), at: (30, -8))' },
  { name: 'drawing_note', group: 'other', doc: 'Words added to the drawing of a part, with a line to what they are about.', args: [a('body', 'body', 'the part', '!p'), a('view', 'front | top | right', 'the view it is in', '!'), a('to', '(x, y)', 'what it points at, from the lower left corner of the view', '!'), a('at', '(x, y)', 'where the words stand', '!'), a('text', '"text"', 'the words', '!')], example: 'drawing_note(plate, view: front, to: (20, 10), at: (30, 25), text: "Sand this face")' },
  { name: 'rollback', group: 'other', doc: 'Steps after this line are not built.', args: [] },
  { name: 'variant', group: 'other', doc: 'A named set of other parameter values. In its block: name = value, or suppress(step).', args: [a('active', 'true', 'the one shown now')], example: 'small = variant {\n  width = 30 mm\n}' },
  { name: 'suppress', group: 'other', doc: 'In a variant: a step it leaves out.', args: [a('step', 'step', 'the step', '!p'), a('off', 'true | false', 'false builds a step the model leaves out')] },
  { name: 'raw', group: 'other', doc: 'Written by the app for a step it cannot say any other way. Leave it alone, or delete it.', args: [a('data', '"json"', 'its stored form', '!p')] },
];

/** Settings every feature takes. */
export const COMMON_ARGS: readonly ArgSpec[] = [a('suppressed', 'true', 'leave this step out for now'), a('note', '"text"', 'a remark')];

export const OP_BY_NAME: ReadonlyMap<string, OpSpec> = new Map(OPS.map((o) => [o.name, o]));

/** Other words for the same step with the same settings. They compile; the app writes the step's own name. */
export const SAME_STEP: Readonly<Record<string, string>> = { join: 'union', fuse: 'union', combine: 'union', difference: 'subtract', cut: 'subtract', intersection: 'common', intersect: 'common', round: 'fillet' };

/** Names models often write, and what this language calls them. */
export const OTHER_NAMES: Readonly<Record<string, string>> = {
  box: 'a sketch with rect, then extrude',
  cube: 'a sketch with rect, then extrude',
  cylinder: 'a sketch with circle, then extrude',
  sphere: 'a sketch with a half circle, then revolve',
  rectangle: 'rect',
  cut: 'extrude(..., cut: body)',
  join: 'union(body, other), or join: body in the extrude',
  difference: 'subtract',
  intersect: 'common',
  intersection: 'common',
  combine: 'union',
  fuse: 'union',
  round: 'fillet',
  translate: 'move',
  mate: 'place',
  wire: 'cable',
  groove: 'channel',
  align: 'place',
  polyline: 'path',
  hexagon: 'polygon(sides: 6, ...)',
  pattern: 'linear_pattern or circular_pattern',
  polar_pattern: 'circular_pattern',
  project: 'use_edge',
  helical_sweep: 'helix, then sweep',
};

export function closest(word: string, options: Iterable<string>): string | undefined {
  let best: string | undefined;
  let score = Math.max(1, Math.floor(word.length / 3)) + 1;
  for (const o of options) {
    const d = editDistance(word.toLowerCase(), o.toLowerCase());
    if (d < score) {
      score = d;
      best = o;
    }
  }
  return best;
}

/** Edits to turn one word into another. Two swapped letters count as one edit. */
export function editDistance(x: string, y: string): number {
  const d = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const swap = i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1] ? d[i - 2]![j - 2]! + 1 : Infinity;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1), swap);
    }
  }
  return d[x.length]![y.length]!;
}
