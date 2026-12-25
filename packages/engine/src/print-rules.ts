// How to design a part that prints well on a home printer with filament. One rule book: the assistant reads it with a tool, by topic,
// and the user guide has a page made from it. A number says where it comes from, or that it is this app's own starting value.

const PRUSA = { name: 'Prusa', url: 'https://help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135' } as const;
const HUBS = { name: 'Protolabs Network', url: 'https://www.hubs.com/knowledge-base/how-design-parts-fdm-3d-printing/' } as const;
const MARKFORGED = { name: 'Markforged', url: 'https://markforged.com/blog/3d-printed-part-warping' } as const;
const DUET = { name: 'a printer forum', url: 'https://forum.duet3d.com/post/88939' } as const;

export interface PrintRule {
  readonly say: string;
  readonly from?: { readonly name: string; readonly url: string };
}
export interface PrintTopic {
  readonly id: string;
  readonly title: string;
  readonly rules: readonly PrintRule[];
}

export const PRINT_TOPICS: readonly PrintTopic[] = [
  {
    id: 'fits', title: 'Parts that go into each other',
    rules: [
      { say: `Two parts of exactly the same size do not go together. Make the hole wider than what goes in: 0.1 mm (\`tight\`) to press in, 0.3 (\`sliding\`) to move, 0.5 (\`loose\`) to drop in. These are across the whole hole, and are starting values of this app.` },
      { say: 'Parts that move need 0.3 mm or more between them.', from: PRUSA },
      { say: 'No value is right for every printer and filament. Before a large part, print a small piece with the hole and the pin alone.', from: PRUSA },
      { say: 'Give the end of a pin and the mouth of a hole a small chamfer, so that they find each other.', from: PRUSA },
      { say: 'A press fit pulls the layers apart when it is too tight. Leave 1.6 mm or more of wall round it, and use glue or a screw when it must hold for good.' },
    ],
  },
  {
    id: 'holes', title: 'Holes and pins',
    rules: [
      { say: 'Upright holes come out a little too narrow. Where the size matters much, print the hole narrower and drill it.', from: HUBS },
      { say: 'For a screw that passes through, use the clearance size: 3.4 mm for M3, 4.5 mm for M4, 5.5 mm for M5.' },
      { say: 'A round hole that lies on its side sags at the top. Small ones are fine. Give a large one a pointed top, like a drop, or turn the part so that the hole stands upright.' },
      { say: 'A printed pin under 5 mm is weak. Use a screw or a metal pin, or give its foot a small fillet.', from: HUBS },
    ],
  },
  {
    id: 'walls', title: 'Walls',
    rules: [
      { say: 'A 0.4 mm nozzle lays lines of about 0.45 mm. Make walls a whole number of lines: 0.9 mm for two, 1.35 for three, 1.8 for four.', from: PRUSA },
      { say: 'A wall thinner than one line is not printed at all.', from: PRUSA },
      { say: 'Use two lines for a cover, and three or four for a part that carries something. More wall helps more than more infill.' },
    ],
  },
  {
    id: 'overhangs', title: 'Overhangs and bridges',
    rules: [
      { say: 'A face may lean out up to 45 degrees without support.', from: HUBS },
      { say: 'Put a 45 degree chamfer or a rib under a ledge, in place of a flat underside.' },
      { say: 'A flat ceiling between two walls prints cleanly up to about 5 mm. Longer ones sag a little.', from: HUBS },
      { say: 'Faces that lie on support come out rough. Do not put a face there that shows or that must fit.', from: PRUSA },
    ],
  },
  {
    id: 'way-up', title: 'Which way up, and strength',
    rules: [
      { say: 'Lay the largest flat face on the plate, with the open side of a box up.' },
      { say: 'A print is weakest between its layers. Lay the part so that a pull or a bend runs along the layers: a hook or a clip lies on its side, it does not stand.', from: PRUSA },
      { say: 'A thin rod that stands breaks between two layers. Print it lying down with a narrow flat along it, or buy a metal one.' },
      { say: 'When no way up is good, split the part in two flat halves, with pegs or screws to join them.', from: PRUSA },
      { say: 'In an assembly every part is drawn in its place, not as it is printed. The build says for each part which way up it prints best.' },
    ],
  },
  {
    id: 'plate', title: 'On the print plate',
    rules: [
      { say: 'The first layer spreads a little. Give edges on the plate a 45 degree chamfer of about 0.5 mm, or that edge does not fit into anything.', from: HUBS },
      { say: 'On an edge that lies on the plate use a chamfer, not a fillet: a fillet starts as a steep overhang.', from: PRUSA },
      { say: 'Sharp corners of large flat parts lift off the plate. Round the corners seen from above, and use a brim for long or tall thin parts.', from: MARKFORGED },
      { say: 'A long part may fit when it is turned 45 degrees, from corner to corner of the plate. The print check tries this.' },
      { say: 'Some people turn every part 45 degrees for smoother walls. It depends on the printer, and there is no good proof for it. Try it on yours.', from: DUET },
    ],
  },
  {
    id: 'joining', title: 'Screws, inserts and clips',
    rules: [
      { say: 'For a screw that comes out again, melt a brass insert in. Its hole has a table: M3 takes 4 mm. Leave 1.6 mm of wall round it.' },
      { say: 'Do not rely on a nut alone in a thin wall. Give it a six-sided pocket, and a washer on the other side.' },
      { say: 'A clip bends along its length. Print it lying down, make it long and thin, and round its foot. PLA is brittle: PETG bends better.' },
    ],
  },
];

/** The rules of the topics that are asked for, or all of them. */
export function printingRules(asked: readonly string[] = []): string {
  const some = PRINT_TOPICS.filter((t) => asked.includes(t.id));
  return (some.length > 0 ? some : PRINT_TOPICS).map((t) => `${t.title.toUpperCase()}\n${t.rules.map((r) => `- ${r.say}`).join('\n')}`).join('\n\n');
}

/** The page of the user guide. A test holds the file against it. */
export function printingPage(order: number): string {
  const topics = PRINT_TOPICS.map((t) => `**${t.title}**\n\n${t.rules.map((r) => `- ${r.say}${r.from ? ` (${r.from.name})` : ''}`).join('\n')}`);
  const from = [...new Map(PRINT_TOPICS.flatMap((t) => t.rules.flatMap((r) => (r.from ? [[r.from.url, r.from.name] as const] : []))))];
  return `---
order: ${order}
---
# Designing for 3D printing

Rules of thumb for home printers with filament and a 0.4 mm nozzle. The assistant uses the same list. **Print check**, on the part bar, measures your part against several of them.

${topics.join('\n\n')}

**Where this comes from**

${from.map(([url, name]) => `- ${name}: \`${url.replace('https://', '')}\``).join('\n')}

Rules without a name are common practice or starting values of this app. They are not measured on your printer.
`;
}
