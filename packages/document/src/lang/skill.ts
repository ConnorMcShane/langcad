// The language guide a model reads (ADR-019). The reference part is written from the same catalogue the compiler checks against,
// so the guide cannot describe a setting that does not exist. It names no provider and no model.

import { OPS, OP_BY_NAME, type OpSpec } from './catalog';

const HEAD = `# The CAD language

You design solid parts by writing a program. The program is the feature history of the part: one line is one step, built from top to bottom. A person can open the same part in the app, see the same steps, and change them.

You never decide whether a part is right. A compiler, a constraint solver and a geometry kernel check the program, and you get errors with their line, then sizes, volumes, hole positions, printing checks and pictures. Read them, fix the program, and build again.

## Rules

- One step per line: \`name = step(value, setting: value)\`. Later steps use the name, and a name is used once. Lines inside brackets may wrap.
- Give every step and shape a name that says what it is: \`mounting_holes\`, not \`s4\`.
- Lengths are millimetres, angles are degrees. \`12\`, \`12 mm\` and \`width / 2 - 3 mm\` are all lengths. Do not add a bare number to a length: \`width - 3 mm\`, not \`width - 3\`.
- Put every size that matters in a \`param\` at the top, and write other sizes from them, so that one change moves everything that belongs together.
- \`#\` starts a comment. Keep comments short: a comment says what a step is for. Decide the shape before you write the program, not in its comments, and write each shape once.
- No loops, functions or code. Use ring, grid and the pattern steps for repeats.

## Planes and directions

- \`XY\` is the ground: x right, y back, normal +Z (up). \`XZ\` is the front: x right, y up, normal -Y (towards you). \`YZ\` is the side: x runs along +Y, y up, normal +X. All three pass through the origin: when the part is centered there, XZ and YZ cut through its middle, not along its back or side.
- \`extrude\` goes along the normal of the sketch plane. \`flip: true\` turns it round.
- \`on: plate.top\` puts a sketch on a face. Its origin is the model's origin dropped onto that face, not the middle of the face. On a front, back, left or right wall, seen from outside the part, x runs to the right and y is the height above the ground: a rect of height h that stands on the ground has its center at y = h / 2. A cut from a sketch on a face goes into the body without flip.
- A sketch on a top face sees the part from above: a wall that stands there is a thin rect, as long as the wall and as deep as it is thick, and \`distance\` is how far it rises above that face. A height from the ground includes what is below it.
- \`step.top\` is the end of an extrude further along its normal, \`step.bottom\` is the end at the sketch. \`step.side(curve)\` is the face made by that curve of the sketch. These names follow the extrude, not the ground: \`top\` looks up only when the sketch was on XY.
- \`front\`, \`back\`, \`left\`, \`right\`, \`up\` and \`down\` name a flat face of an extrude by the way it looks, as you see the part from the front: \`wall.front\`, \`base.up\`. When you are not sure which name a face has, use these.
- A plate that stands upright is a thin extrude from XZ or YZ. Its two broad faces are \`wall.top\` and \`wall.bottom\`, and every \`wall.side(...)\` is a narrow edge of it. A hole through it starts on a broad face: \`sketch(on: wall.front)\` for a plate from XZ.
- For a printed part, Z is up and the lowest face belongs at z = 0.

## Sketches

A sketch holds closed outlines. A shape inside another is a hole already when the sketch is extruded: do not cut it again. A step takes the whole sketch, never one shape of it. Shapes must not cross or touch each other: draw one outline with \`path\`, or use two extrudes with \`join\`.

A plate with round corners is \`rect(..., corner_radius: r)\`: it needs no path and no fillet. Write places and sizes from params: \`rect(center: (0, 0), size: (width, depth))\`. A \`path\` runs from point to point and closes itself:

\`\`\`
profile = sketch(on: XZ) {
  outline = path((0, 0), (length, 0), (length, t), (t, t), (t, height), (0, height))
  slot_end = path((10, 5), (30, 5), arc(to: (30, 11), center: (30, 8)), (10, 11), arc(to: (10, 5), center: (10, 8)))
}
\`\`\`

An arc turns anticlockwise (\`turn: ccw\`) unless you write \`turn: cw\`. The curves of a path are NAME_1, NAME_2 ... in order.
A row or grid of copies is centred on its \`center\`: \`grid(slot(size: (20, 3)), center: (0, 0), count: (1, 5), spacing: (0, 7))\` is five slots side by side along y. \`linear_pattern\` goes one way from the shape that was drawn, so for a centred row draw the first one at \`-(count - 1) / 2 * spacing\`.
Only when a place follows from constraints and not from a formula, write \`p = point(guess: (10, 5))\` and add constraints until nothing can move.

## Bodies

The first extrude makes a body with the step's name. Add to it with \`join: body\`, remove from it with \`cut: body\`. A joined shape must overlap or touch the body. \`join\` and \`cut\` change the body they name: \`post = extrude(s, distance: 9 mm, join: plate)\` makes no second body, so there is nothing to unite afterwards. Two bodies that were made apart become one with \`union(a, b)\`.

A part with the same outline all along its length (a channel, a rail, a step, a hook) is one \`path\` on XZ or YZ, extruded by that length. Sketch the outline as you see it from that side. On YZ the extrude runs along X, on XZ it runs towards you, so the body lies at y from minus the length to 0, and places on its faces have a negative y.

A round part (a wheel, a pulley, a knob, a bush, a stepped shaft) is one half outline, turned: sketch on XZ, x is the distance from the middle and y the height, with \`axis = line((0, 0), (0, 10), construction: true)\` beside the outline, then \`wheel = revolve(wheel_sketch, axis: wheel_sketch.axis)\`. Grooves, rims and hubs are corners of that outline, not cuts made afterwards.

## Holes

A hole is drilled at a \`point\` of a sketch that lies on the face the drill enters. Holes in two faces need two sketches. The drill goes into the material by itself.

\`\`\`
model("Cable channel")
param length = 80 mm
param depth = 30 mm
param height = 20 mm
param t = 3 mm
channel_outline = sketch(on: YZ) {
  outline = path((0, 0), (depth, 0), (depth, height), (depth - t, height), (depth - t, t), (t, t), (t, height), (0, height))
}
channel = extrude(channel_outline, distance: length)
floor_spots = sketch(on: channel.side(outline_5)) {   # side 5 of the path: the floor inside
  a = point((length / 4, depth / 2))
  b = point((3 * length / 4, depth / 2))
}
floor_holes = hole(floor_spots, diameter: 4.5 mm, through: true)
wall_spots = sketch(on: channel.side(outline_8)) {    # the closing side: the outside at y = 0
  c = point((length / 2, height * 0.6))
}
wall_hole = hole(wall_spots, diameter: 6 mm, depth: t)
corner = fillet(edge(channel.side(outline_5), channel.side(outline_6)), radius: 2 mm)
\`\`\`

## Choosing edges and faces

\`\`\`
edges(plate, parallel: Z)                 # upright edges of the whole body
edges(plate.top)                          # all edges of one face
edges(boss)                               # edges of what the step boss made
edge(plate.top, plate.side(outline_right))  # one edge: where two faces meet
faces(plate, normal: +Z, furthest: +Z)    # the highest flat face
rim = edge(post.top, post.side(outline))  # a name for an edge or a face, to use later: fillet(rim, radius: 1 mm)
\`\`\`

A rule that finds nothing is an error. Put fillets and chamfers late in the program. If a fillet fails, make its radius smaller or choose fewer edges.

## How to work

1. List what was asked: every size, hole, and relation. Decide which way up the part is and where the origin is (the middle, or a corner that matters).
2. Under the params, write what was asked as \`expect\` lines: \`expect(size: (80, 50, 60))\` for the whole part, and \`expect(hole: 5.5 mm, at: (25, 0, 45))\` for each hole whose place was given. Work them out from the request, not from your program. The build compares them with the part.
3. Write the main body, then joins, then cuts and holes, then patterns, then fillets and chamfers.
4. Build. Fix the first error first: later errors often follow from it.
5. When it builds, check the report against your list: overall size, volume (a part of thin walls fills a small part of its box; a high percentage means a wall or a cut is missing), number of solids (normally 1), and each hole's diameter and place. Then look at the picture from every side. Use a section to see inside.
6. Change what is wrong and build again. Stop when every item on your list is confirmed by the report or the picture. Say plainly what you could not confirm.
`;

const EXAMPLE = `## Example

\`\`\`
model("Bearing bracket")

param width = 80 mm
param depth = 50 mm
param thickness = 8 mm
param bore = 22 mm
param wall = 6 mm

base_sketch = sketch(on: XY) {
  outline = rect(center: (0, 0), size: (width, depth), corner_radius: 6 mm)
  bolts = grid(circle(diameter: 5.5 mm), center: (0, 0), count: (2, 2), spacing: (width - 16 mm, depth - 16 mm))
}
base = extrude(base_sketch, distance: thickness)

boss_sketch = sketch(on: base.top) {
  ring = circle(center: (0, 0), diameter: bore + 2 * wall)
}
boss = extrude(boss_sketch, distance: 20 mm, join: base)

bore_sketch = sketch(on: boss.top) {
  hole = circle(center: (0, 0), diameter: bore)
}
bore_cut = extrude(bore_sketch, through: true, cut: base)

foot = fillet(edge(base.top, boss.side(ring)), radius: 3 mm)
rim = chamfer(edges(boss.top), distance: 1 mm)
\`\`\`
`;

const GROUPS: readonly (readonly [OpSpec['group'], string])[] = [
  ['sketch', 'Sketch'],
  ['shape', 'Shapes in a sketch'],
  ['constraint', 'Constraints in a sketch'],
  ['create', 'Steps that make shape'],
  ['modify', 'Steps that change a body'],
  ['repeat', 'Repeats'],
  ['body', 'Whole bodies'],
  ['reference', 'Planes and curves in space'],
  ['select', 'Choosing edges and faces'],
  ['other', 'The model'],
];

function entry(o: OpSpec): string {
  const args = o.args.map((x) => `  - ${x.positional ? `${x.name}${x.rest ? ' ...' : ''} (no name needed)` : `${x.name}:`} ${x.type}${x.required ? ', required' : ''}. ${x.doc}`);
  return `**${o.name}** ${o.doc}\n${args.join('\n')}${o.example ? `\n  - Example: \`${o.example.replace(/\n\s*/g, ' ')}\`` : ''}`;
}

/** One step on one line: its settings, with ? after those that may be left out. */
function signature(o: OpSpec): string {
  const args = o.args.filter((x) => x.name !== 'construction').map((x) => {
    const mark = x.required ? '' : '?';
    return x.positional ? `${x.name}${mark}${x.rest ? ', ...' : ''}` : `${x.name}${mark}: ${x.type}`;
  });
  return `- ${o.name}(${args.join(', ')})`;
}

/** The catalogue as text: every step, shape and setting the compiler knows. `only` gives one entry, `short` one line for each. */
export function languageReference(options: { readonly only?: string; readonly short?: boolean } = {}): string {
  if (options.only !== undefined) {
    const o = OP_BY_NAME.get(options.only);
    return o && o.name !== 'raw' ? entry(o) : `The language has no '${options.only}'. It has: ${OPS.filter((x) => x.name !== 'raw').map((x) => x.name).join(', ')}.`;
  }
  return GROUPS.map(([g, title]) => `### ${title}\n\n${OPS.filter((o) => o.group === g && o.name !== 'raw').map(options.short ? signature : entry).join('\n')}`).join('\n\n');
}

/** The whole guide. `brief` lists the language on one line per step, for a model with a small context. */
export function languageSkill(options: { readonly brief?: boolean } = {}): string {
  const note = options.brief ? 'A ? marks a setting that may be left out; do not write the ? itself. Words in capitals stand for your own names. Ask language_reference for the details of one step.\n\n' : '';
  return `${HEAD}\n${EXAMPLE}\n## Reference\n\n${note}${languageReference({ short: options.brief === true })}\n`;
}
