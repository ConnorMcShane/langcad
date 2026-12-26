# The CAD language

You design solid parts by writing a program, built from top to bottom.

## Rules

- One step per line: `name = step(value, setting: value)`. Later steps use the name, and a name is used once. Lines inside brackets may wrap.
- Name things for what they are: `mounting_holes`, not `s4`.
- Lengths are millimetres, angles are degrees. `12`, `12 mm` and `width / 2 - 3 mm` are all lengths. Do not add a bare number to a length: `width - 3 mm`, not `width - 3`.
- Put every size that matters in a `param` at the top, and write other sizes from them.
- No loops or functions: use ring, grid and the pattern steps.

## Planes and directions

- `XY` is the ground: x right, y back, normal +Z (up). `XZ` is the front: x right, y up, normal -Y (towards you). `YZ` is the side: x runs along +Y, y up, normal +X.
- Draw an outline on the plane where you see its full shape; the `distance` of the extrude is then the thickness. Flat on the ground: XY. A plate that is thin from front to back: XZ. A plate that is thin from left to right: YZ.
- `extrude` goes along the normal of the sketch plane. `flip: true` turns it round. Away from the middle, make a plane first: `right_side = plane(YZ, offset: gap / 2)`, then `sketch(on: right_side)`.
- `on: plate.top` puts a sketch on a face. Its origin is the model's origin dropped onto that face, not the middle of the face. On a front, back, left or right wall, seen from outside the part, x runs to the right and y is the height above the ground. A cut from a sketch on a face goes into the body without flip.
- On a top face you see the part from above: a wall there is a thin rect, and `distance` is its height above that face. A height from the ground includes what is below it.
- `step.top` is the end of an extrude further along its normal, `step.bottom` is the end at the sketch. `step.side(curve)` is the face made by that curve of the sketch. `top` looks up only when the sketch was on XY.
- `front`, `back`, `left`, `right`, `up` and `down` name a flat face of an extrude by the way it looks, as you see the part from the front: `wall.front`, `base.up`.
- An upright plate from XZ has its broad faces at `wall.front` and `wall.back`: a hole through it starts there.
- For a printed part, Z is up and the lowest face belongs at z = 0.

## Sketches

A sketch holds closed outlines. A shape inside another is a hole already: do not cut it again. A step takes the whole sketch, never one shape of it. Shapes must not cross or touch each other: draw one outline with `path`, or use two extrudes with `join`.

A plate with round corners is `rect(..., corner_radius: r)`. A plate with one round end (an ear, a tab) is `arch(foot: (0, 0), center: (0, height), width: w)`: flat at the foot, round about the center. A `path` runs from point to point and closes itself:

```
profile = sketch(on: XZ) {
  outline = path((0, 0), (length, 0), (length, t), (t, t), (t, height), (0, height))
}
```

Inside a path, `arc(to: (x, y), center: (cx, cy))` goes round to a point; the center is equally far from both its ends. It turns anticlockwise unless you write `turn: cw`. The curves of a path are NAME_1, NAME_2 ... in order; the closing side is the last.
A row or grid of copies is centred on its `center`: `grid(slot(size: (20, 3)), center: (0, 0), count: (1, 5), spacing: (0, 7))` is five slots side by side along y. `linear_pattern` goes one way from the shape that was drawn.
Only when a place follows from constraints and not from a formula, write `p = point(guess: (10, 5))` and add constraints until nothing can move.

## Bodies

The first extrude makes a body with the step's name. Add to it with `join: body`, remove from it with `cut: body`. A joined shape must overlap or touch the body. `join` and `cut` change the body they name: `post = extrude(s, distance: 9 mm, join: plate)` makes no second body.

A part with the same outline all along its length (a channel, a rail, a hook) is one `path` on XZ or YZ, extruded by that length. On YZ the extrude runs along X, on XZ it runs towards you, so the body lies at y from minus the length to 0.

A round part (a wheel, a stepped shaft) is one half outline, turned: sketch on XZ, x is the distance from the middle and y the height, with `axis = line((0, 0), (0, 10), construction: true)` beside the outline, then `wheel = revolve(wheel_sketch, axis: wheel_sketch.axis)`. Grooves, rims and hubs are corners of that outline, not later cuts.

## Shape

Most parts are 3D printed, so curves cost nothing: do not build from flat plates. A round housing or foot is a `revolve`, an arm a `hull` with a `waist`, thick enough to hide its motor, and `loft` blends one outline into another. Round the outer edges, `fillet(edges(arm), radius: 4 mm)` before its holes, and bevel the edge on the print bed by 0.8 mm. But add nothing to a part whose drawing or exact sizes are given.

## Several parts, and parts that move

Every extrude without `join` or `cut` is a part of its own. Draw each part in its assembled place. Or draw it where its numbers are easy, and `place` it by how it fits; `copy: true` makes one more of it:

```
wheel_place = place(wheel, face: wheel.bottom, on: frame.right, gap: 1 mm, axis: wheel.side(bore), around: axle.side(rod))
```

Where parts go into each other, add a fit to the size of the hole: `diameter: rod + sliding`. `tight` holds (0.1 mm), `sliding` moves (0.3), `loose` has room (0.5). Then say how the parts move:

```
lid_hinge = hinge(lid, on: base, axis: X, at: (0, 28, 26), from: -110 deg, to: 0 deg)
drawer_slide = slider(drawer, on: cabinet, along: -Y, to: 80 mm)
drive = gears(pinion, wheel)  # or a rack, pulleys, a worm, planets in a ring
lift = rests(fish, on: cam)  # a cam pushes it
knob_fit = attach(knob, to: shaft)
```

A round face is an axis too: `axis: bore.side(circle)`. A joint makes no shape: the pin, the bore and the rail are steps of their own. Do not turn the parts for printing. The build moves every joint and names parts that collide: fix those.

## Parts that are bought

`at` is a place on the face the part sits on, `facing` the way it stands out of it. The shaft of a screw goes the other way. Or `at` names a shape of a sketch, also on a slope: it faces out of that.

```
bolts = screw("M5", length: 20 mm, at: [(-15, 0, 12), (15, 0, 12)])
bolt_nuts = nut("M5", at: [(-15, 0, 0), (15, 0, 0)], facing: -Z)
lid_inserts = insert("M3", at: (0, 0, 15))
drive = motor("NEMA17", at: (0, 0, 0))  # at: where its shaft comes out
```

They make no holes: cut the hole, and a `polygon` pocket for a nut, `sliding` wider. A screw is as long as what it passes through, plus its nut. To screw into plastic, use a brass `insert`. Other parts are in `find_part`. Show wires with `cable`, socket to socket, with `pins`.

## Holes

A hole is drilled at a `point` of a sketch on the face the drill enters. Holes in two faces need two sketches.

```
model("Cable channel")
param length = 80 mm
param depth = 30 mm
param height = 20 mm
param t = 3 mm
channel_outline = sketch(on: YZ) {
  outline = path((0, 0), (depth, 0), (depth, height), (depth - t, height), (depth - t, t), (t, t), (t, height), (0, height))
}
channel = extrude(channel_outline, distance: length)
floor_spots = sketch(on: channel.side(outline_5)) {  # the floor inside
  a = point((length / 4, depth / 2))
  b = point((3 * length / 4, depth / 2))
}
floor_holes = hole(floor_spots, diameter: 4.5 mm, through: true)
corner = fillet(edge(channel.side(outline_5), channel.side(outline_6)), radius: 2 mm)
```

## Choosing edges and faces

```
edges(plate, parallel: Z)  # its upright edges
edges(plate.top)  # all edges of one face
edges(boss)  # what the step boss made
edges(plate, parallel: X, near: (0, width / 2, t))  # the nearest edge
edge(plate.top, plate.side(outline_right))  # where two faces meet
faces(plate, normal: +Z, furthest: +Z)  # the highest flat face
rim = edge(post.top, post.side(outline))  # later: fillet(rim, radius: 1 mm)
```

## How to work

1. List what was asked: every size, hole and relation. Decide the origin, and for each piece the plane that shows its outline.
   Think of the part in use. What it holds could move in six directions: give each one a stop, such as a lip, a hook or a screw. Say how it goes in and out, what tightens each clamp and holds each adjustment. Make the usual sizes of what it fits on params.
2. Under the params, write `expect` lines: `expect(size: (80, 50, 60))` for the whole part, and `expect(hole: 5.5 mm, at: (25, 0, 45))` for each hole whose place was given. Take them from the request.
3. Write the main body, then joins, cuts and holes, patterns, fillets and chamfers.
4. Build. Fix the first error.
5. Check the report and the picture against your list.
6. Stop when every item is confirmed. Fix a weakness that you would have to mention.

## Example

```
model("Bearing bracket")

param width = 80 mm
param depth = 50 mm
param thickness = 8 mm
param bore = 22 mm

base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (width, depth), corner_radius: 6 mm)
  bolts = grid(circle(diameter: 5.5 mm), center: (0, 0), count: (2, 2), spacing: (width - 16 mm, depth - 16 mm))
}
base = extrude(base_sketch, distance: thickness)

boss_sketch = sketch(on: base.top) {
  ring = circle(center: (0, 0), diameter: bore + 12 mm)
}
boss = extrude(boss_sketch, distance: 20 mm, join: base)

bore_sketch = sketch(on: boss.top) {
  hole = circle(center: (0, 0), diameter: bore)
}
bore_cut = extrude(bore_sketch, through: true, cut: base)

foot = fillet(edge(base.top, boss.side(ring)), radius: 3 mm)
rim = chamfer(edges(boss.top), distance: 1 mm)
```

## Reference

### Sketch

**sketch** A flat drawing on a plane. Its closed outlines become profiles; a shape inside another is a hole.
  - on (no name needed) plane, required. XY, XZ, YZ, a plane step, or a flat face such as plate.top
  - x: X | Y | Z. on a face: the world axis the sketch x direction follows
  - imported: import(...). where a DXF or SVG sketch came from
  - Example: `base = sketch(on: XY) { outline = rect(center: (0, 0), size: (width, depth), corner_radius: 5 mm) bore = circle(center: (0, 0), diameter: 22 mm) }`

### Shapes in a sketch

**rect** A rectangle. Sides: NAME_bottom, NAME_right, NAME_top, NAME_left.
  - center: (x, y). its middle
  - corner: (x, y). or its lower left corner
  - size: (w, h), required. width along x, height along y
  - corner_radius: length. rounds the four corners
  - construction: true. a helper curve: it never bounds a profile
**circle** A circle.
  - center (no name needed) (x, y) | point, required. its middle
  - diameter: length. give this or radius
  - radius: length. give this or diameter
  - guess: number. a start radius for a circle sized by constraints
  - construction: true. a helper curve: it never bounds a profile
**arch** An outline that is flat at one end and round at the other, with straight sides between: an ear, a lug, a tab with a hole. Sides: NAME_foot, NAME_right, NAME_round, NAME_left.
  - foot: (x, y), required. the middle of the flat end
  - center: (x, y), required. the center of the round end, straight above, below or beside the foot
  - width: length, required. how wide; the round end has half of it as its radius
  - construction: true. a helper curve: it never bounds a profile
  - Example: `ear = arch(foot: (0, 10), center: (0, 55), width: 40 mm)`
**hull** The outline round two or more circles, as a band pulled tight about them: an arm, a link or a lever that is wide at one joint and narrow at the other. Sides: NAME_1, NAME_2 ..., anticlockwise: lines and arcs in turn, with waist only arcs.
  - circles ... (no name needed) circle(center: (x, y), diameter: d), ..., required. two or more
  - waist: length. with two circles: the sides curve in, to this width at the narrowest place
  - construction: true. a helper curve: it never bounds a profile
  - Example: `arm = hull(circle(center: (0, 0), diameter: 60 mm), circle(center: (130, 0), diameter: 40 mm), waist: 30 mm)`
**slot** A slot with round ends, along x when it is wider than high, otherwise along y.
  - center: (x, y), required. its middle
  - size: (w, h), required. overall width and height, round ends included
  - construction: true. a helper curve: it never bounds a profile
**gear** A gear wheel with real (involute) teeth, as one outline. Two gears run together when they have the same module. With meets, the second gear gets its place and the turn of its teeth from the first; draw both on planes that look the same way. With meets and the name of a worm it is the wheel of that worm: draw it on a plane at a right angle to the sketch of the worm, half its thickness below the axis of the worm, and below the extrude of the worm. With inside it is the hole of a ring gear: put a larger circle round it in the same sketch. A ring round a sun and its planets has the teeth of the sun and twice those of a planet, and the teeth of sun and ring together can be divided by the number of planets.
  - teeth: number, required. how many
  - module: length. the size of the teeth: the gear measures module * teeth across, halfway up the teeth. With meets it is taken from the other gear
  - center: (x, y). its middle; give this or meets
  - meets: sketch.gear. the gear it runs with
  - toward: angle. with meets: which way it lies from the other gear, 0 deg is to the right (default)
  - play: length. free room between the teeth (default 0.2 mm, for printing)
  - pressure: angle. the slope of the teeth (default 20 deg)
  - helix: angle. with center: slanted teeth, which run quieter (default 0 deg); the gear that meets it slants the other way
  - start: angle. with center: where the first tooth points
  - inside: true | false. the teeth of a ring, pointing in (default false)
  - Example: `pinion = gear(center: (0, 0), teeth: 20, module: 2 mm) wheel = gear(teeth: 40, meets: small_sketch.pinion)`
**worm** A worm: a screw that turns a wheel slowly, its axis at a right angle to that of the wheel. Its extrude makes the thread, and is as long as the worm. One turn moves the wheel by one tooth, and the wheel cannot turn it back.
  - center: (x, y), required. its axis
  - module: length, required. the size of the teeth, as for a gear
  - diameter: length. across, halfway up the thread (default 10 * module)
  - starts: number. threads side by side: 2 turns the wheel twice as fast (default 1, 4 at most)
  - play: length. free room between the teeth (default 0.2 mm, for printing)
  - Example: `screw = worm(center: (0, 20 mm), module: 1.5 mm) wheel = gear(teeth: 30, meets: worm_sketch.screw)`
**pulley** A pulley with teeth for a GT2 belt (2 mm from tooth to tooth), as one outline. It measures 0.6366 * teeth across, less 0.5 mm. The second pulley gets its place from the first and the length of the belt. The name of a pulley or a gear is also a place, for its bore or its shaft: circle(center: wheel_sketch.large, ...).
  - teeth: number, required. how many: 16 or 20 on a motor is usual
  - center: (x, y). its middle; give this or meets
  - meets: sketch.pulley. the pulley it shares a belt with
  - belt: length. with meets: how long the closed belt is, such as 200, 280 or 400 mm
  - toward: angle. with meets: which way it lies from the other pulley, 0 deg is to the right (default)
  - Example: `small = pulley(center: (0, 0), teeth: 20) large = pulley(teeth: 60, meets: motor_sketch.small, belt: 200 mm)`
**belt** A closed GT2 belt round two pulleys, as a flat band. Extrude it 6 mm: the usual width. It is a part of its own and needs no joint: gears(...) makes its pulleys turn together.
  - from: sketch.pulley, required. one pulley
  - to: sketch.pulley, required. the other
  - Example: `loop = belt(from: motor_sketch.small, to: wheel_sketch.large)`
**rack** A straight bar with teeth that a gear pushes along: a turn becomes a slide. It gets its place and the size of its teeth from the gear. Sides: NAME_back, NAME_start, NAME_end.
  - teeth: number, required. how many; each takes 3.14 * module of the length
  - meets: sketch.gear, required. the gear it runs with
  - toward: angle. which way it lies from the gear: 0 deg is to the right (default), -90 deg is below
  - base: length. the solid bar behind the teeth (default 2 * module)
  - play: length. free room between the teeth (default 0.2 mm, for printing)
  - Example: `bar = rack(teeth: 16, meets: small_sketch.pinion, toward: -90 deg)`
**polygon** A regular polygon. Give across (flat to flat) or diameter (corner to corner). Sides: NAME_1, NAME_2 ...
  - center: (x, y), required. its middle
  - sides: number, required. three or more
  - across: length. distance between opposite flats
  - diameter: length. circle through the corners
  - rotation: angle. turns it; 0 puts a corner on +x
  - construction: true. a helper curve: it never bounds a profile
**path** An outline from point to point. Each item is a point (x, y) for a straight side, or arc(...). Closed unless closed: false. Sides: NAME_1, NAME_2 ... in order.
  - points ... (no name needed) (x, y) or arc(to: (x, y), ...), required. two or more, in order; the first is the start
  - closed: true | false. false leaves it open, for a sweep path or a rib
  - construction: true. a helper curve: it never bounds a profile
  - Example: `profile = path((0, 0), (40, 0), (40, 10), arc(to: (30, 20), center: (30, 10), turn: ccw), (0, 20))`
**arc** An arc. In a path: arc(to:, center: | through:, turn:). On its own: arc(center, start, end), counter-clockwise.
  - center (no name needed) (x, y) | point. its middle
  - start (no name needed) (x, y) | point. on its own only
  - end (no name needed) (x, y) | point. on its own only
  - to: (x, y). in a path: where it ends
  - through: (x, y). in a path: a point it passes, in place of center
  - turn: ccw | cw. in a path with center: the way it turns (default ccw)
  - construction: true. a helper curve: it never bounds a profile
**line** One straight line.
  - from (no name needed) (x, y) | point, required. its start
  - to (no name needed) (x, y) | point, required. its end
  - construction: true. a helper curve: it never bounds a profile
**point** A point, for hole centres or for lines to share.
  - at (no name needed) (x, y). held exactly here
  - guess: (x, y). starts here; constraints place it
  - construction: true. a helper curve: it never bounds a profile
**spline** A smooth curve through points.
  - points ... (no name needed) (x, y) | point, required. two or more
  - construction: true. a helper curve: it never bounds a profile
**ellipse** An ellipse. It must not touch other curves or lie inside them. Sizes are fixed numbers.
  - center (no name needed) (x, y) | point, required. its middle
  - radii: (major, minor), required. half its length and width
  - rotation: angle. turns the long axis
  - construction: true. a helper curve: it never bounds a profile
**text** Letters as outlines, to raise or engrave.
  - value (no name needed) "text", required. what it says
  - at: (x, y) | point, required. where the baseline starts
  - height: length, required. capital letter height
  - align: center | right. puts the middle or the end of the text there: center for a name under a knob
  - font: "name". only "Helvetiker" for now
  - rotation: angle. turns it
**ring** Copies of a shape evenly around a circle. Items: NAME_1, NAME_2 ...
  - shape (no name needed) circle(diameter: d) | point() | rect(size: ...), required. the shape, without its center
  - center: (x, y), required. the middle of the circle
  - diameter: length, required. of the circle the copies sit on
  - count: number, required. how many
  - start: angle. where the first one is; 0 is +x
  - Example: `bolts = ring(circle(diameter: 3.4 mm), center: (0, 0), diameter: 31 mm, count: 4, start: 45 deg)`
**grid** Copies of a shape in rows, centred on a point. Items: NAME_1, NAME_2 ...
  - shape (no name needed) circle(diameter: d) | point() | rect(size: ...), required. the shape, without its center
  - center: (x, y), required. the middle of the grid
  - count: (nx, ny), required. how many along x and y
  - spacing: (dx, dy), required. centre to centre; 0 across a single row
**use_edge** A body edge copied into the sketch; it follows the body.
  - edge (no name needed) edge(...), required. the edge
  - start: (x, y) | point, required. its start in the sketch
  - end: (x, y) | point, required. its end in the sketch
  - range: (from, to). the part of the edge kept by a trim
  - construction: true. a helper curve: it never bounds a profile

### Constraints in a sketch

**horizontal** The line is horizontal.
  - line (no name needed) line, required. the line
**vertical** The line is vertical.
  - line (no name needed) line, required. the line
**parallel** Two lines keep the same direction.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**perpendicular** Two lines at a right angle.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**tangent** Two curves touch smoothly.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**equal** Two lines of one length, or two circles or arcs of one radius.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**concentric** Two circles or arcs share a centre.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**collinear** Two lines on one line.
  - a (no name needed) curve, required. the first
  - b (no name needed) curve, required. the second
**coincident** Two points in one place.
  - a (no name needed) point, required. the first
  - b (no name needed) point, required. the second
**midpoint** A point in the middle of a line.
  - point (no name needed) point, required. the point
  - line (no name needed) line, required. the line
**symmetric** Two points mirrored about a line or a point.
  - a (no name needed) point, required. the first
  - b (no name needed) point, required. the second
  - about (no name needed) line | point, required. the mirror
**on_curve** A point on a line, circle or arc.
  - point (no name needed) point, required. the point
  - curve (no name needed) curve, required. the curve
**fixed** A point that does not move.
  - point (no name needed) point, required. the point
  - at: (x, y). held here; without it, held where it is
**distance** The distance between two points, a point and a line, or two parallel lines.
  - a (no name needed) point | line, required. from
  - b (no name needed) point | line, required. to
  - value (no name needed) length, required. the size
**distance_x** The distance along x from the first point to the second.
  - a (no name needed) point | line, required. from
  - b (no name needed) point | line, required. to
  - value (no name needed) length, required. the size
**distance_y** The distance along y from the first point to the second.
  - a (no name needed) point | line, required. from
  - b (no name needed) point | line, required. to
  - value (no name needed) length, required. the size
**angle** The angle between two lines.
  - a (no name needed) line, required. the first
  - b (no name needed) line, required. the second
  - value (no name needed) angle, required. the size
**radius** The radius of a circle or arc.
  - curve (no name needed) curve, required. the curve
  - value (no name needed) length, required. the size
**diameter** The diameter of a circle or arc.
  - curve (no name needed) curve, required. the curve
  - value (no name needed) length, required. the size
**offset** Copies of curves kept at one distance. Each pair is [original, copy, side], side 1 or -1.
  - pairs ... (no name needed) [original, copy, side], required. one or more
  - distance: length, required. the size

### Steps that make shape

**extrude** Pushes a profile straight out of its sketch plane. Alone it makes a new body.
  - profile (no name needed) profile, required. a sketch (all of it), or sketch.region(outline)
  - distance: length. how far
  - through: true. with cut: all the way through the body, on both sides of the sketch plane; flip: true or false cuts one side only
  - to: plane | face. up to a plane or a flat face
  - extra: length. with to: go this much further
  - symmetric: true. half of distance on each side of the plane
  - back: length. also this far on the other side
  - flip: true. go the other way
  - cut: body. remove the shape from this body
  - join: body. add the shape to this body
  - intersect: body. keep only what the shape and this body share
  - Example: `plate = extrude(base, distance: 6 mm) pocket = extrude(recess, distance: 2 mm, cut: plate)`
**revolve** Turns a profile about a line of the same sketch. The profile must not cross the line.
  - profile (no name needed) profile, required. the profile
  - axis: sketch.line, required. a line in that sketch; make it construction: true
  - angle: angle. how far (default 360 deg)
  - cut: body. remove the shape from this body
  - join: body. add the shape to this body
  - intersect: body. keep only what the shape and this body share
**sweep** Moves a profile along a path. The profile sketch must sit at the start of the path, across it. A path of edges is a run of edges that join end to end on one body.
  - profile (no name needed) profile, required. the profile
  - path: sketch | [sketch.curve, ...] | [edge(...), ...] | helix, required. the route
  - corners: mitre | round. at sharp corners (default round)
  - orientation: follow | upright | fixed. how the profile turns (default follow)
  - twist: angle. total twist; needs orientation: fixed and a straight path
  - cut: body. remove the shape from this body
  - join: body. add the shape to this body
  - intersect: body. keep only what the shape and this body share
**loft** Blends through two or more profiles, each on its own plane, with no holes in them. One profile and an end give a cone or a pyramid.
  - profiles ... (no name needed) profile, required. in order
  - end: sketch.point. close to a tip
  - ruled: true. straight sides
  - cut: body. remove the shape from this body
  - join: body. add the shape to this body
  - intersect: body. keep only what the shape and this body share
**rib** A wall along open curves, joined to a body.
  - curves (no name needed) sketch | [sketch.curve, ...], required. the line of the wall
  - join: body, required. the body it supports
  - thickness: length, required. wall thickness
  - depth: length, required. how far along the sketch normal
  - side: centred | one | other. where the thickness goes
  - flip: true. go the other way
**surface** A sheet with no thickness, for thicken.
  - curves (no name needed) sketch | [sketch.curve, ...], required. the line of the sheet
  - depth: length, required. how far
  - flip: true. go the other way
**import** A body from a STEP, STL or 3MF file. It has no history, but later steps can cut, join and round it (STEP).
  - file (no name needed) "name", required. the file name
  - format: step | stl | 3mf, required. the format
  - units: mm | cm | m | in, required. the units
  - sha256: "hash", required. identifies the stored file
  - bytes: number, required. its size

### Steps that change a body

**hole** Drilled holes at sketch points, into the body. Prefer it to a circle and a cut for screws.
  - at (no name needed) sketch | sketch.point | [ ... ], required. the centres; a sketch means all its points
  - diameter: length, required. the hole
  - depth: length. how deep; give this or through
  - through: true. all the way
  - counterbore: (diameter, depth). a flat recess for a screw head
  - countersink: (diameter, angle). a cone for a screw head, usually 90 deg
  - tip: angle. drill point angle; without it the bottom is flat
  - flip: true. drill the other way
  - body: body. the body to change; needed only when it is not clear from the other settings
  - Example: `screws = hole(marks, diameter: 3.4 mm, through: true, counterbore: (6.5 mm, 3 mm), body: plate)`
**fillet** Rounds edges. Do this late: after cuts and joins.
  - edges (no name needed) edges, required. which edges
  - radius: length, required. the size
  - body: body. the body to change; needed only when it is not clear from the other settings
  - Example: `soft = fillet(edges(plate, parallel: Z), radius: 3 mm)`
**chamfer** Bevels edges.
  - edges (no name needed) edges, required. which edges
  - distance: length, required. the size
  - body: body. the body to change; needed only when it is not clear from the other settings
**shell** Hollows a body, leaving walls inside its surface. Shell before filleting the open rim.
  - body (no name needed) body, required. the body
  - open: faces, required. the faces to remove
  - thickness: length, required. wall thickness
  - direction: inward | outward. only inward builds today
**thread** A screw thread on a round face or a hole.
  - on (no name needed) face | hole, required. the round face, or a hole step
  - point: sketch.point. which hole of the hole step
  - size: "M6", required. the designation
  - pitch: length, required. the pitch
  - length: length. how long, from the end of the rod; needed on a rod. In a hole, without it the whole hole
  - type: external | internal. default external; internal in a hole
  - clearance: length. gap for printing, 0.2 mm is usual (default 0 mm)
  - hand: right | left. default right
  - real: true. cut the thread; otherwise it is only drawn
  - standard: word. default ISO-metric
  - body: body. the body to change; needed only when it is not clear from the other settings
**draft** Tilts faces, for moulding or to print without supports.
  - faces (no name needed) faces, required. which faces
  - angle: angle, required. the tilt
  - pull: axis. the direction (default Z)
  - neutral: plane, required. where the faces stay put
  - body: body. the body to change; needed only when it is not clear from the other settings
**thicken** Moves faces outward or inward, or gives a sheet a thickness.
  - faces (no name needed) faces, required. which faces
  - thickness: length, required. how much
  - direction: outward | inward. default outward
  - body: body. the body to change; needed only when it is not clear from the other settings
**channel** Room for a cable in a part, along the whole cable. With open it is a groove in which the cable is laid from that side; without, a round hole through the part.
  - body (no name needed) body, required. the part to cut
  - cable: cable step, required. the cable it is for
  - open: Z. the open side: X, -X, Y, -Y, Z or -Z.
  - play: length. room on each side of the cable (default 0.3 mm)
  - Example: `power_groove = channel(base, cable: power, open: Z)`

### Repeats

**linear_pattern** Repeats steps, or a whole body, along a direction. count includes the original.
  - of (no name needed) step | [step, ...] | body, required. what to repeat
  - along: axis, required. X, Y, Z, an edge or a sketch line
  - count: number, required. how many in all
  - spacing: length, required. from one to the next
  - body: body. the body to change; needed only when it is not clear from the other settings
**circular_pattern** Repeats steps, or a whole body, about an axis. count includes the original.
  - of (no name needed) step | [step, ...] | body, required. what to repeat
  - about: axis, required. X, Y, Z, an edge, a round face or a sketch line
  - count: number, required. how many in all
  - angle: angle. the whole spread (default 360 deg)
  - body: body. the body to change; needed only when it is not clear from the other settings
**mirror** Mirrors steps, or a whole body, in a plane.
  - of (no name needed) step | [step, ...] | body, required. what to mirror
  - plane: plane, required. the mirror
  - join: true | false. false makes the mirror a new body (default true)
  - body: body. the body to change; needed only when it is not clear from the other settings

### Whole bodies

**union** Joins bodies into the first.
  - bodies ... (no name needed) body, required. the first stays; the others join it
  - keep: true. keep the others too
**subtract** Removes bodies from the first.
  - bodies ... (no name needed) body, required. the first stays; the others are removed from it
  - keep: true. keep the others too
**common** Keeps only what the bodies share.
  - bodies ... (no name needed) body, required. the first stays
  - keep: true. keep the others too
**split** Cuts a body in two at a plane. The new half takes this name.
  - body (no name needed) body, required. the body
  - plane: plane, required. where
  - keep: both | one. default both
  - flip: true. swap the halves
**delete** Removes whole bodies.
  - bodies ... (no name needed) body, required. which
**move** Moves a body.
  - body (no name needed) body, required. the body
  - by: (x, y, z), required. how far
  - copy: true. leave the original and make a new body
**rotate** Turns a body about an axis.
  - body (no name needed) body, required. the body
  - about: axis, required. X, Y, Z, an edge, a round face or a sketch line
  - angle: angle, required. how far
  - copy: true. leave the original and make a new body
**place** Puts a part where it belongs by how it fits: its face on a face, its axis on an axis. What you leave out stays as it was drawn. A face of the part turns to look at the other one.
  - body (no name needed) body, required. the part
  - face: face. a flat face of the part
  - on: face | plane. with face: what it goes against
  - gap: length. with face: room between the two (default 0)
  - axis: axis. a round face or an edge of the part
  - around: axis. with axis: the line it goes to, a round face, an edge, X, Y, Z or a sketch line
  - turn: angle. turned this far, about that axis or on that face
  - copy: true. leave the original and make a new body
  - Example: `wheel_place = place(wheel, face: wheel.bottom, on: frame.right, axis: wheel.side(bore), around: axle.side(rod), gap: 0.5 mm)`
**scale** Scales a body about the origin.
  - body (no name needed) body, required. the body
  - factor: number, required. above zero
  - copy: true. leave the original and make a new body

### Planes and curves in space

**plane** A flat plane to sketch on: moved from another by offset, turned about an axis, or midway between two.
  - from (no name needed) plane. the plane it is measured from
  - offset: length. moved along its normal; may be negative
  - angle: angle. with about: turned this far
  - about: axis. with angle: an axis parallel to the plane
  - between: [plane, plane]. midway
  - Example: `top_plane = plane(XY, offset: 20 mm)`
**helix** A spiral path for a sweep.
  - radius: length. its radius
  - about: axis. its axis (default Z)
  - edge: edge(...). or the round edge it starts on
  - pitch: length, required. rise in one turn
  - turns: number. give this or height
  - height: length. give this or turns
  - end_radius: length. makes it conical
  - hand: right | left. default right

### Choosing edges and faces

**edges** Every edge that fits all the rules.
  - of (no name needed) body | step | face | [face, ...], required. a body: all its edges; a later step: the edges it made; a face: its border
  - parallel: X | Y | Z. straight edges in this direction
  - kind: line | circle | .... the kind of curve
  - radius: length. round edges of this radius
  - furthest: +Z | -X | .... the ones furthest this way
  - near: (x, y, z). the one nearest this point
  - on: face | [face, ...]. only edges on these faces
  - Example: `edges(plate, parallel: Z)   edges(plate.top)   edges(boss, kind: circle, furthest: +Z)`
**faces** Every face that fits all the rules.
  - of (no name needed) body | step | face | [face, ...], required. a body, or a step: the faces it made
  - normal: +Z | -X | .... flat faces that look this way
  - parallel: X | Y | Z. flat faces that contain this direction
  - kind: plane | cylinder | .... the kind of surface
  - radius: length. round faces of this radius
  - furthest: +Z | -X | .... the ones furthest this way
  - near: (x, y, z). the one nearest this point
**edge** The edge between two faces.
  - a (no name needed) face, required. one face
  - b (no name needed) face. the other
  - of: step. the step that made it
  - many: true. every piece of it
  - near: (x, y, z). if there are several: the nearest
**face** A face by its full name, as the report prints it.
  - key (no name needed) "name", required. the name
  - of: step. the step that made it
  - many: true. every piece of it
**middle** The middle between points of a sketch, for at: of a part that is bought.
  - points ... (no name needed) sketch.point, ..., required. two points or more
**vertex** A corner by its full name.
  - key (no name needed) "name", required. the name
  - of: step. the step that made it

### Parts that are bought

**screw** A screw with its real head. It makes no hole: cut that first. In mm: M2: hole 2.4, head 3.8 x 2, countersunk 4.7, nut 4 x 1.6; M2.5: hole 2.9, head 4.5 x 2.5, countersunk 5.88, nut 5 x 2; M3: hole 3.4, head 5.5 x 3, countersunk 6.72, nut 5.5 x 2.4; M4: hole 4.5, head 7 x 4, countersunk 8.96, nut 7 x 3.2; M5: hole 5.5, head 8.5 x 5, countersunk 11.2, nut 8 x 4.7; M6: hole 6.6, head 10 x 6, countersunk 13.44, nut 10 x 5.2; M8: hole 9, head 13 x 8, countersunk 17.92, nut 13 x 6.8; M10: hole 11, head 16 x 10, countersunk 22.4, nut 16 x 8.4; M12: hole 13.5, head 18 x 12, countersunk 26.88, nut 18 x 10.8.
  - size (no name needed) "M5", required. M2, M2.5, M3, M4, M5, M6, M8, M10 or M12
  - length: length, required. without the head; a countersunk screw is measured with it. Shops have 4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50 mm
  - head: socket | hex | countersunk. default socket
  - at: (x, y, z) | sketch.a, required. the middle of the face it sits on, for each one, or a list; or a point, circle, rect or slot of a sketch, or a list of them: then it sits in the middle of that, facing out of the sketch, also on a slope. For a countersunk screw: the middle of the top of its head
  - facing: -Z. the way it stands out of that face: X, -X, Y, -Y, Z or -Z (default Z). The shaft of a screw goes the other way, into the part
  - flip: true. with at: a sketch, it faces the other way
  - turn: angle. turns its six sides; 0 puts a corner where polygon(...) puts one
  - Example: `bolts = screw("M5", length: 20 mm, at: [(-15, 0, 8), (15, 0, 8)])`
**nut** A hex nut.
  - size (no name needed) "M5", required. as for a screw
  - at: (x, y, z) | sketch.a, required. the middle of the face it sits on, for each one, or a list; or a point, circle, rect or slot of a sketch, or a list of them: then it sits in the middle of that, facing out of the sketch, also on a slope. For a countersunk screw: the middle of the top of its head
  - facing: -Z. the way it stands out of that face: X, -X, Y, -Y, Z or -Z (default Z). The shaft of a screw goes the other way, into the part
  - flip: true. with at: a sketch, it faces the other way
  - turn: angle. turns its six sides; 0 puts a corner where polygon(...) puts one
  - Example: `bolt_nuts = nut("M5", at: [(-15, 0, 0), (15, 0, 0)], facing: -Z)`
**washer** A flat washer.
  - size (no name needed) "M5", required. as for a screw
  - at: (x, y, z) | sketch.a, required. the middle of the face it sits on, for each one, or a list; or a point, circle, rect or slot of a sketch, or a list of them: then it sits in the middle of that, facing out of the sketch, also on a slope. For a countersunk screw: the middle of the top of its head
  - facing: -Z. the way it stands out of that face: X, -X, Y, -Y, Z or -Z (default Z). The shaft of a screw goes the other way, into the part
  - flip: true. with at: a sketch, it faces the other way
**bearing** A ball bearing.
  - size (no name needed) "608", required. 608 (8 x 22 x 7), 623 (3 x 10 x 4), 624 (4 x 13 x 5), 625 (5 x 16 x 5), 626 (6 x 19 x 6), 688 (8 x 16 x 5), 6000 (10 x 26 x 8), 6001 (12 x 28 x 8), 6200 (10 x 30 x 9), 6201 (12 x 32 x 10), or another from find_part
  - at: (x, y, z) | sketch.a, required. the middle of the face it sits on, for each one, or a list; or a point, circle, rect or slot of a sketch, or a list of them: then it sits in the middle of that, facing out of the sketch, also on a slope. For a countersunk screw: the middle of the top of its head
  - facing: -Z. the way it stands out of that face: X, -X, Y, -Y, Z or -Z (default Z). The shaft of a screw goes the other way, into the part
  - flip: true. with at: a sketch, it faces the other way
  - Example: `wheel_bearing = bearing("608", at: (0, 0, 3))`
**insert** A brass threaded insert, melted into a printed part so that a screw holds in plastic. It lies in its hole, flush with the face. Cut the hole first, narrower than the insert on purpose, 1 mm deeper than it is long, with 1.6 mm or more of wall round it. In mm: M2: hole 3.2, 3 long, 3.6 outside; M3: hole 4, 5.7 long, 4.6 outside; M4: hole 5.7, 8.1 long, 6.3 outside; M5: hole 6.5, 9.5 long, 7.1 outside. The screw into it is a length from a shop, no longer than what it passes through plus the insert.
  - size (no name needed) "M3", required. M2, M3, M4, M5
  - at: (x, y, z) | sketch.a, required. the middle of the open end of its hole, or a list; or the points of the sketch the holes were drilled from
  - facing: -Z. the way the hole opens: X, -X, Y, -Y, Z or -Z (default Z)
  - flip: true. with at: a sketch, it faces the other way
  - Example: `lid_inserts = insert("M3", at: [(-20, 0, 15), (20, 0, 15)])`
**motor** A motor with its shaft and its screw holes. In mm, seen from the shaft: NEMA17: 42.3 square, 4 holes M3 at (+-15.5, +-15.5) and 4.5 deep, pilot 22 x 2, shaft 5 x 24; NEMA23: 56.4 square, 4 holes of 5 through its flange at (+-23.57, +-23.57), pilot 38.1 x 1.6, shaft 6.35 x 21; 28BYJ-48: body 28 x 19 with its middle at (0, -8), 2 holes of 4.2 at (+-17.5, -8), boss 9 x 1.5, shaft 5 x 10; SG90: it sits on its tabs, its body goes through a hole of 22.8 x 12.4 with its middle at (5.5, 0) and 15.6 deep, 2 screw holes at (19.5, 0) and (-8.5, 0), shaft 4.8, its end 11.1 above. Look others up with find_part. A part on its shaft gets hinge(part, on: motor).
  - size (no name needed) "NEMA17", required. NEMA17, NEMA23, 28BYJ-48, SG90, or another from find_part
  - at: (x, y, z) | sketch.a, required. where the middle of the shaft leaves the mounting face
  - facing: -Z. the way the shaft points: X, -X, Y, -Y, Z or -Z (default Z). The body goes the other way
  - flip: true. with at: a sketch, it faces the other way
  - length: length. of the body, for NEMA17 (default 38 mm) and NEMA23 (56 mm)
  - turn: angle. turns it about its shaft
  - Example: `drive = motor("NEMA17", at: (0, 0, 0))`
**part** A library part, bought or saved by the person: electronics, controls, power, motion, hardware. Look it up with find_part first. It makes no holes.
  - size (no name needed) "raspberry-pi-5", required. its name in the library
  - at: (x, y, z) | sketch.a, required. where it sits: a control or a screen on the back of its panel, anything else with the middle of its underside. In a sketch: the middle of a shape, facing out of the sketch, also on a slope
  - facing: -Z. the way it looks: X, -X, Y, -Y, Z or -Z (default Z)
  - flip: true. with at: a sketch, it faces the other way
  - turn: angle. turns it about that direction
  - sha256: "hash". for a saved part: its stored shape, from find_part
  - Example: `volume = part("potentiometer-16mm", at: (0, 0, 27))`
**cable** A cable or a wire that you can see, with its length in the parts list. It runs straight from place to place and bends round at each via. It makes no room for itself: that is channel. It does not follow a joint.
  - from: (x, y, z), required. where it starts, such as the face of a socket
  - to: (x, y, z), required. where it ends
  - via: [(x, y, z), ...]. the places between, in order. Start and end with one straight out of each socket
  - diameter: length, required. over its sleeve: a single wire 1.5 mm, USB 4 mm
  - bend: length. the radius of its bends (default 3 x diameter)
  - pins: ("Pico GP5", "encoder A"). what its start and its end are joined to, for the wiring list in the guide
  - Example: `power = cable(from: (0, 0, 5), to: (80, 30, 5), via: [(20, 0, 5), (60, 30, 5)], diameter: 3 mm)`

### Joints between bodies

**hinge** The body turns about an axis. It is drawn at 0 deg. The build turns it all the way and says what it runs into. A rod between a crank and a slide has two, one at each end: the slide then follows the crank.
  - body (no name needed) body, required. the part that turns
  - on: body. the part that holds it; without it, it is held by the ground
  - axis: X | Y | Z | round face | edge | sketch.line. what it turns about; leave it out on a motor. Positive angles go anticlockwise when the axis points at you
  - at: (x, y, z). a place on the axis, with axis X, Y or Z
  - from: angle. how far it goes back (default 0 deg)
  - to: angle. how far it opens (default 360 deg: all the way round)
  - Example: `lid_hinge = hinge(lid, on: base, axis: X, at: (0, 30, 20), to: 110 deg)`
**slider** The body slides along a line. It is drawn in its place at 0.
  - body (no name needed) body, required. the part that slides
  - on: body. the part that holds it
  - along: X | -X | Y | -Y | Z | -Z | edge | sketch.line, required. the direction
  - from: length. how far it goes back (default 0)
  - to: length, required. how far it goes
  - Example: `drawer_slide = slider(drawer, on: cabinet, along: X, to: 80 mm)`
**rests** The body lies on another one and is pushed by it, such as a follower on a cam or a lever on a drum with pins. It moves along its own slider or hinge, and falls back until it touches again, or until that joint ends. Draw it where the two touch. The outline of the cam says how far it goes. The build measures it all the way round.
  - body (no name needed) body, required. the part that is pushed; it has a slider or a hinge
  - on: body, required. the part that pushes it: the cam, or its shaft
  - Example: `lift = rests(fish, on: cam)`
**gears** Two gears that drive each other, each about its own middle, two pulleys on one belt, a worm and its wheel, or a gear and the rack it slides. A gear with a hinge on a carriage, rolls along a rack that stands still where the carriage slides: gears(pinion, bar). Planets have a hinge on a carrier, and the carrier one about the middle: gears(sun, planet) for each planet, and gears(planet, ring) for one. A ring without a hinge stands still, and the carrier follows the sun. Both are extrudes of a sketch with a gear, a pulley or a rack, and the ratio follows from the teeth.
  - first (no name needed) body, required. the gear that is turned
  - second (no name needed) body, required. the gear, the pulley or the rack it drives
  - Example: `drive = gears(pinion, wheel)`
**attach** The body moves along with another one, such as a knob on a shaft. A body without a joint stands still.
  - body (no name needed) body, required. the part
  - to: body, required. the part it is fixed to
  - Example: `knob_fit = attach(knob, to: shaft)`

### The model

**model** Names the model. The first line.
  - name (no name needed) "text", required. the name
  - units: mm | cm | in. units the app shows (default mm)
**show** How a body is listed.
  - body (no name needed) body, required. the body
  - name: "text". its name
  - visible: true | false. false hides it
**expect** What the finished part must measure. It makes no shape; the build says when the part differs.
  - size: (x, y, z). the whole part: wide, deep, high
  - hole: length. the diameter of a round hole
  - at: (x, y, z). a place on the middle line of that hole, from the origin of the part
  - Example: `expect(hole: 5.5 mm, at: (25, 0, 45))`
**explode** Where the exploded view draws a part, instead of the place that is worked out. The model stays as it is.
  - body (no name needed) body, required. the part
  - by: (x, y, z), required. how far from its assembled place
  - Example: `explode(lid, by: (0, 0, 40 mm))`
**look** The material and the colour of a part, for the view, files and weight. Copies look the same. Materials: pla, petg, abs, asa, tpu, nylon, pc, acrylic, plywood, aluminium, steel, brass. Colours: white, silver, grey, black, red, orange, yellow, green, blue, purple, pink, brown.
  - body (no name needed) body, required. the part
  - material: petg | .... what it is made of
  - color: red | "#ea7f2e". a name, or "#rrggbb"
  - bought: "text". not made: what to buy, such as the phone in a stand
  - Example: `look(lid, material: petg, color: orange)`
**drawing_size** A size added to the drawing of a part. Places are in the view, from its lower left corner. The text above or below the two points measures across, beside them it measures up, and else straight from one to the other. The build does not use it.
  - body (no name needed) body, required. the part
  - view: front | top | right, required. the view it is in
  - from: (x, y), required. the first point
  - to: (x, y), required. the second point
  - at: (x, y), required. where the number stands
  - Example: `drawing_size(plate, view: top, from: (10, 5), to: (50, 5), at: (30, -8))`
**drawing_note** Words added to the drawing of a part, with a line to what they are about.
  - body (no name needed) body, required. the part
  - view: front | top | right, required. the view it is in
  - to: (x, y), required. what it points at, from the lower left corner of the view
  - at: (x, y), required. where the words stand
  - text: "text", required. the words
  - Example: `drawing_note(plate, view: front, to: (20, 10), at: (30, 25), text: "Sand this face")`
**rollback** Steps after this line are not built.

**variant** A named set of other parameter values. In its block: name = value, or suppress(step).
  - active: true. the one shown now
  - Example: `small = variant { width = 30 mm }`
**suppress** In a variant: a step it leaves out.
  - step (no name needed) step, required. the step
  - off: true | false. false builds a step the model leaves out

