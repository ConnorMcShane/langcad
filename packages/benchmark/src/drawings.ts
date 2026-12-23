// Draws the dimensioned drawings of the drawing tasks as SVG. `npm run bench -- --drawings` turns them into the PNG files that models
// get. The files are kept in the repository, so every run sends the same bytes.

type P = readonly [number, number];

const INK = '#111';
const THIN = 1.1;

/** One view, with its own scale and place on the sheet. y goes up, as on a drawing. */
class View {
  readonly out: string[] = [];
  constructor(private readonly ox: number, private readonly oy: number, private readonly s: number) {}
  p([x, y]: P): P {
    return [this.ox + x * this.s, this.oy - y * this.s];
  }
  private d(points: readonly P[]): string {
    return points.map((q, i) => `${i ? 'L' : 'M'}${this.p(q).map((v) => v.toFixed(1)).join(' ')}`).join('');
  }
  line(a: P, b: P, kind: 'edge' | 'hidden' | 'centre' = 'edge'): this {
    const style = { edge: 'stroke-width="2.4"', hidden: 'stroke-width="1.5" stroke-dasharray="8 5"', centre: `stroke-width="${THIN}" stroke-dasharray="18 4 4 4"` }[kind];
    this.out.push(`<path d="${this.d([a, b])}" ${style}/>`);
    return this;
  }
  poly(points: readonly P[], fill = 'none'): this {
    this.out.push(`<path d="${this.d(points)}Z" stroke-width="2.4" fill="${fill}"/>`);
    return this;
  }
  /** A path in view units: M, L, A r sweep x y, Z. Arcs give one radius. */
  path(parts: readonly (readonly ['M' | 'L', number, number] | readonly ['A', number, 0 | 1, 0 | 1, number, number] | readonly ['Z'])[], fill = 'none', width = 2.4): this {
    const d = parts.map((q) => (q[0] === 'Z' ? 'Z' : q[0] === 'A' ? `A${q[1] * this.s} ${q[1] * this.s} 0 ${q[2]} ${q[3]} ${this.p([q[4], q[5]]).map((v) => v.toFixed(1)).join(' ')}` : `${q[0]}${this.p([q[1], q[2]]).map((v) => v.toFixed(1)).join(' ')}`));
    this.out.push(`<path d="${d.join('')}" stroke-width="${width}" fill="${fill}"/>`);
    return this;
  }
  circle(c: P, r: number, kind: 'edge' | 'centre' | 'hidden' = 'edge'): this {
    const [x, y] = this.p(c);
    this.out.push(`<circle cx="${x}" cy="${y}" r="${r * this.s}" ${kind === 'edge' ? 'stroke-width="2.4"' : kind === 'hidden' ? 'stroke-width="1.5" stroke-dasharray="8 5"' : `stroke-width="${THIN}" stroke-dasharray="18 4 4 4"`}/>`);
    return this;
  }
  cross(c: P, r: number): this {
    return this.line([c[0] - r, c[1]], [c[0] + r, c[1]], 'centre').line([c[0], c[1] - r], [c[0], c[1] + r], 'centre');
  }
  rounded(x0: number, y0: number, x1: number, y1: number, r: number): this {
    return this.path([['M', x0 + r, y0], ['L', x1 - r, y0], ['A', r, 0, 0, x1, y0 + r], ['L', x1, y1 - r], ['A', r, 0, 0, x1 - r, y1], ['L', x0 + r, y1], ['A', r, 0, 0, x0, y1 - r], ['L', x0, y0 + r], ['A', r, 0, 0, x0 + r, y0], ['Z']]);
  }
  text(at: P, t: string, anchor: 'start' | 'middle' | 'end' = 'middle', size = 21): this {
    const [x, y] = this.p(at);
    this.out.push(label(x, y, t, anchor, size));
    return this;
  }
  /** A size along x, at height `y`, from the points where it is measured. */
  dimX(x0: number, x1: number, y: number, from: number | readonly [number, number], t: string): this {
    const [f0, f1] = typeof from === 'number' ? [from, from] : from;
    this.ext([x0, f0], [x0, y]).ext([x1, f1], [x1, y]);
    this.arrows([x0, y], [x1, y]);
    const [mx, my] = this.p([(x0 + x1) / 2, y]);
    this.out.push(label(mx, my - 6, t));
    return this;
  }
  dimY(y0: number, y1: number, x: number, from: number | readonly [number, number], t: string): this {
    const [f0, f1] = typeof from === 'number' ? [from, from] : from;
    this.ext([f0, y0], [x, y0]).ext([f1, y1], [x, y1]);
    this.arrows([x, y0], [x, y1]);
    const [mx, my] = this.p([x, (y0 + y1) / 2]);
    this.out.push(`<g transform="rotate(-90 ${mx} ${my})">${label(mx, my - 6, t)}</g>`);
    return this;
  }
  /** A note with an arrow: `tip` is on the part, `to` is where the text starts. */
  note(tip: P, to: P, t: string, anchor: 'start' | 'end' = 'start'): this {
    const a = this.p(tip);
    const b = this.p(to);
    const w = (t.length * 11 + 8) * (anchor === 'start' ? 1 : -1);
    this.out.push(`<path d="M${b[0]} ${b[1]}L${a[0]} ${a[1]}" stroke-width="${THIN}" marker-end="url(#a)"/><path d="M${b[0]} ${b[1]}h${w}" stroke-width="${THIN}"/>`, label(b[0] + (anchor === 'start' ? 4 : -4), b[1] - 6, t, anchor));
    return this;
  }
  private ext(a: P, b: P): this {
    const [x0, y0] = this.p(a);
    const [x1, y1] = this.p(b);
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
    this.out.push(`<path d="M${x0 + ux * 4} ${y0 + uy * 4}L${x1 + ux * 7} ${y1 + uy * 7}" stroke-width="${THIN}"/>`);
    return this;
  }
  private arrows(a: P, b: P): void {
    const [x0, y0] = this.p(a);
    const [x1, y1] = this.p(b);
    // A short size has its arrows outside.
    const short = Math.hypot(x1 - x0, y1 - y0) < 34;
    const l = Math.hypot(x1 - x0, y1 - y0);
    const [ux, uy] = [(x1 - x0) / l, (y1 - y0) / l];
    this.out.push(short ? `<path d="M${x0 - ux * 26} ${y0 - uy * 26}L${x0} ${y0}" stroke-width="${THIN}" marker-end="url(#a)"/><path d="M${x1 + ux * 26} ${y1 + uy * 26}L${x1} ${y1}" stroke-width="${THIN}" marker-end="url(#a)"/><path d="M${x0} ${y0}L${x1} ${y1}" stroke-width="${THIN}"/>` : `<path d="M${x0} ${y0}L${x1} ${y1}" stroke-width="${THIN}" marker-start="url(#a)" marker-end="url(#a)"/>`);
  }
}

function label(x: number, y: number, t: string, anchor: 'start' | 'middle' | 'end' = 'middle', size = 21): string {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" text-anchor="${anchor}" fill="${INK}" stroke="#fff" stroke-width="5" paint-order="stroke">${t}</text>`;
}

function sheet(w: number, h: number, title: string, views: readonly View[]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Helvetica, Arial, sans-serif"><defs><marker id="a" viewBox="0 0 12 8" refX="12" refY="4" markerWidth="12" markerHeight="8" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0.8L12 4L0 7.2Z" fill="${INK}" stroke="none"/></marker><pattern id="h" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V9" stroke="${INK}" stroke-width="1"/></pattern></defs><rect width="${w}" height="${h}" fill="#fff"/><rect x="12" y="12" width="${w - 24}" height="${h - 24}" fill="none" stroke="${INK}" stroke-width="1.5"/><g fill="none" stroke="${INK}">${views.flatMap((v) => v.out).join('')}</g><g>${label(w - 28, h - 28, `${title}   ·   all sizes in mm`, 'end', 19)}</g></svg>`;
}

function mountingPlate(): string {
  const v = new View(160, 600, 6.6);
  v.rounded(0, 0, 120, 70, 10);
  for (const c of [[10, 10], [110, 10], [10, 60], [110, 60]] as const) v.circle(c, 3.5).cross(c, 6);
  v.circle([38, 35], 13).cross([38, 35], 17);
  v.path([['M', 80, 23], ['A', 6, 0, 0, 92, 23], ['L', 92, 47], ['A', 6, 0, 0, 80, 47], ['Z']]).cross([86, 35], 9);
  v.line([86, 14], [86, 56], 'centre');
  v.dimX(0, 120, -20, 0, '120').dimX(0, 38, -11, [0, 20], '38').dimX(38, 86, -11, [20, 15], '48');
  v.dimY(0, 70, -14, 0, '70').dimY(0, 35, -6.5, [0, 22], '35');
  v.dimX(10, 110, 77, 64, '100').dimY(10, 60, 128, 114, '50');
  v.dimY(17, 53, 101, [87, 87], '36').dimX(80, 92, 60, 47, '12');
  v.note([38 + 9.2, 35 + 9.2], [56, 53], '⌀26').note([12.5, 62.5], [22, 84], '4x ⌀7').note([117.1, 67.1], [126, 78], '4x R10');
  v.text([60, -30], 'THICKNESS 6', 'middle', 23);
  return sheet(1140, 850, 'MOUNTING PLATE', [v]);
}

function ropeWheel(): string {
  const top = new View(400, 330, 5);
  top.circle([0, 0], 50).circle([0, 0], 38).circle([0, 0], 18).circle([0, 0], 6).circle([0, 0], 28, 'centre');
  for (let i = 0; i < 6; i++) top.circle([28 * Math.cos((i * Math.PI) / 3), 28 * Math.sin((i * Math.PI) / 3)], 7);
  top.line([-58, 0], [58, 0], 'centre').line([0, -55], [0, 55], 'centre');
  top.text([-60.5, -1.5], 'A', 'middle', 26).text([60.5, -1.5], 'A', 'middle', 26);
  top.note([28 * 0.5 + 4.9, 28 * 0.866 + 4.9], [34, 52], '6x ⌀14').note([-28 * Math.cos(0.45), -28 * Math.sin(0.45)], [-38, -52], '⌀56 bolt circle', 'end');
  const s = new View(400, 890, 5);
  const half = (m: 1 | -1): void => {
    const X = (x: number): number => m * x;
    const sweep = m === 1 ? 0 : 1;
    // Section A-A runs through two of the holes, so the web is cut away there.
    s.path([['M', X(6), 0], ['L', X(18), 0], ['L', X(18), 11], ['L', X(21), 11], ['L', X(21), 19], ['L', X(18), 19], ['L', X(18), 30], ['L', X(6), 30], ['Z']], 'url(#h)');
    s.path([['M', X(35), 11], ['L', X(38), 11], ['L', X(38), 3], ['L', X(50), 3], ['L', X(50), 10], ['A', 5, 0, sweep === 0 ? 1 : 0, X(50), 20], ['L', X(50), 27], ['L', X(38), 27], ['L', X(38), 19], ['L', X(35), 19], ['Z']], 'url(#h)');
    s.line([X(21), 11], [X(35), 11]).line([X(21), 19], [X(35), 19]).line([X(28), 7], [X(28), 23], 'centre');
  };
  half(1);
  half(-1);
  s.line([-6, 0], [6, 0]).line([-6, 30], [6, 30]).line([0, -6], [0, 36], 'centre');
  s.dimX(-50, 50, -29, 3, '⌀100').dimX(-38, 38, -21, 3, '⌀76').dimX(-18, 18, -13, 0, '⌀36').dimX(-6, 6, 38, 30, '⌀12');
  s.dimY(0, 30, 72, 18, '30').dimY(3, 27, 62, 50, '24').dimY(11, 19, -58, -38, '8');
  s.note([45.1, 15.9], [60, 38], 'R5 groove');
  s.text([0, 47], 'SECTION A-A', 'middle', 22);
  s.text([92, 0], 'Rim and web are in the', 'start', 19).text([92, -5], 'middle of the hub height.', 'start', 19);
  return sheet(1160, 1100, 'ROPE WHEEL', [top, s]);
}

function forkBracket(): string {
  const k = 4.6;
  const f = new View(345, 460, k);
  // Front view: x to the right, z up.
  f.path([['M', -45, 0], ['L', 45, 0], ['L', 45, 10], ['L', 29, 10], ['A', 4, 0, 1, 25, 14], ['L', 25, 75], ['L', 13, 75], ['L', 13, 10], ['L', -13, 10], ['L', -13, 75], ['L', -25, 75], ['L', -25, 14], ['A', 4, 0, 1, -29, 10], ['L', -45, 10], ['Z']]);
  for (const x of [-35, 35]) f.line([x - 4.5, 0], [x - 4.5, 10], 'hidden').line([x + 4.5, 0], [x + 4.5, 10], 'hidden').line([x, -3], [x, 14], 'centre');
  for (const [a, b] of [[13, 25], [-25, -13]] as const) f.line([a, 47], [b, 47], 'hidden').line([a, 63], [b, 63], 'hidden');
  f.line([-32, 55], [32, 55], 'centre').line([0, -4], [0, 80], 'centre');
  f.dimX(-13, 13, 82, 75, '26').dimX(13, 25, 82, 75, '12').dimX(-25, -13, 82, 75, '12');
  f.dimY(0, 10, -53, -45, '10').dimY(0, 55, 55, [45, 32], '55');
  f.note([26.2, 11.2], [30, 26], '2x R4');
  f.text([0, -12], 'FRONT', 'middle', 19);
  // Right side view: y to the right, z up.
  const r = new View(870, 460, k);
  r.poly([[-30, 0], [30, 0], [30, 10], [-30, 10]]);
  r.path([['M', -20, 10], ['L', -20, 55], ['A', 20, 0, 1, 20, 55], ['L', 20, 10]]);
  r.line([-20, 14], [20, 14]);
  r.circle([0, 55], 8).cross([0, 55], 12).line([0, -4], [0, 80], 'centre');
  for (const y of [-20, 20]) r.line([y - 4.5, 0], [y - 4.5, 10], 'hidden').line([y + 4.5, 0], [y + 4.5, 10], 'hidden');
  r.dimX(-20, 20, 24, 24, '40').note([14.1, 69.1], [24, 80], 'R20').note([5.7, 49.3], [28, 40], '⌀16 through both');
  r.text([0, -12], 'RIGHT SIDE', 'middle', 19);
  // Top view: x to the right, y up.
  const t = new View(345, 760, k);
  t.rounded(-45, -30, 45, 30, 6);
  for (const x of [-35, 35]) for (const y of [-20, 20]) t.circle([x, y], 4.5).cross([x, y], 7);
  t.poly([[13, -20], [25, -20], [25, 20], [13, 20]]).poly([[-25, -20], [-13, -20], [-13, 20], [-25, 20]]);
  t.line([29, -20], [29, 20]).line([-29, -20], [-29, 20]).line([25, -20], [29, -20]).line([25, 20], [29, 20]).line([-25, -20], [-29, -20]).line([-25, 20], [-29, 20]);
  t.line([-50, 0], [50, 0], 'centre').line([0, -34], [0, 34], 'centre');
  t.dimX(-45, 45, -48, -30, '90').dimX(-35, 35, -39, -27, '70').dimY(-30, 30, -62, -45, '60').dimY(-20, 20, -53, -42, '40');
  t.note([38.2, 23.2], [54, 36], '4x ⌀9 through').note([43.3, -28.3], [54, -36], '4x R6');
  t.text([68, 6], 'Fork in the middle of the base.', 'start', 19).text([68, 0], 'R4 on the outside of each ear only,', 'start', 19).text([68, -6], 'along the whole foot of the ear.', 'start', 19);
  t.text([0, 37], 'TOP', 'middle', 19);
  return sheet(1220, 1040, 'FORK BRACKET', [f, r, t]);
}

function lever(): string {
  const t = new View(250, 275, 6.4);
  t.path([['M', 0, -15], ['L', 90, -15], ['A', 15, 0, 0, 90, 15], ['L', 0, 15], ['A', 15, 0, 0, 0, -15], ['Z']]);
  t.circle([0, 0], 13).circle([0, 0], 11.5).circle([0, 0], 7).circle([90, 0], 5).cross([0, 0], 19).cross([90, 0], 19);
  t.path([['M', 32, -5], ['L', 58, -5], ['A', 5, 0, 0, 58, 5], ['L', 32, 5], ['A', 5, 0, 0, 32, -5], ['Z']]).cross([45, 0], 8);
  t.dimX(0, 90, -29, -19, '90').dimX(0, 45, -22, [-19, -8], '45').dimX(27, 63, 21, 5, '36').dimY(-5, 5, 72, 58, '10').dimY(-15, 15, 117, 90, '30');
  t.note([-9.2, 9.2], [-14, 26], '⌀26', 'end').note([4.9, 4.9], [9, 26], '⌀14').note([93.5, 3.5], [104, 26], '⌀10').note([-10.6, -10.6], [-16, -24], 'R15', 'end');
  const f = new View(250, 660, 6.4);
  f.poly([[-15, 0], [105, 0], [105, 8], [-15, 8]]);
  f.path([['M', -13, 8], ['L', -13, 16.5], ['L', -11.5, 18], ['L', 11.5, 18], ['L', 13, 16.5], ['L', 13, 8]]).line([-13, 16.5], [13, 16.5]);
  for (const [a, h] of [[-7, 18], [7, 18], [85, 8], [95, 8], [27, 8], [63, 8]] as const) f.line([a, 0], [a, h], 'hidden');
  f.line([0, -4], [0, 23], 'centre').line([90, -4], [90, 13], 'centre');
  f.dimY(0, 18, -24, [-15, -13], '18').dimY(0, 8, 113, 105, '8').note([12.2, 17.2], [22, 25], '1.5 x 45°');
  f.text([45, -10], 'FRONT', 'middle', 19);
  t.text([45, 34], 'TOP', 'middle', 19);
  return sheet(1100, 785, 'LEVER', [t, f]);
}

export const DRAWINGS: Readonly<Record<string, () => string>> = { 'mounting-plate': mountingPlate, 'rope-wheel': ropeWheel, 'fork-bracket': forkBracket, lever };
