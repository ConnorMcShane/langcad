// Sketches as people make them: a shaky ballpoint on squared or plain paper, photographed at a slight angle, and not to scale.

type P = readonly [number, number];

class Pen {
  private readonly out: string[] = [];
  private seed: number;
  constructor(seed: number) {
    this.seed = seed;
  }
  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647 - 0.5;
  }
  /** Straight lines as a hand draws them: a little bent, a little too long. */
  line(points: readonly P[], width = 3, color = '#22356e'): this {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [dx, dy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
      const over = Math.min(6, long / 12);
      const at = (t: number, off: number): string => `${(a[0] + dx * t - dy * off).toFixed(1)} ${(a[1] + dy * t + dx * off).toFixed(1)}`;
      const bend = Math.min(5, long / 40);
      this.out.push(`<path d="M${at(-over * (0.5 + this.rand()), this.rand() * 3)} C${at(long * 0.3, this.rand() * 2 * bend)} ${at(long * 0.7, this.rand() * 2 * bend)} ${at(long + over * (0.5 + this.rand()), this.rand() * 3)}" stroke="${color}" stroke-width="${width}"/>`);
    }
    return this;
  }
  circle(x: number, y: number, r: number, width = 3): this {
    const pts = Array.from({ length: 15 }, (_, i) => {
      const t = (i / 12.6) * 2 * Math.PI - 1;
      const q = r * (1 + this.rand() * 0.09) + i * 0.12;
      return `${(x + q * Math.cos(t)).toFixed(1)} ${(y + q * Math.sin(t) * 0.97).toFixed(1)}`;
    });
    this.out.push(`<path d="M${pts[0]} ${pts.slice(1).map((p) => `L${p}`).join(' ')}" stroke="#22356e" stroke-width="${width}" stroke-linejoin="round"/>`);
    return this;
  }
  text(x: number, y: number, words: string, size = 34, turn = 0): this {
    this.out.push(`<text x="${x}" y="${y}" font-size="${size}" transform="rotate(${(turn + this.rand() * 5).toFixed(1)} ${x} ${y})" fill="#22356e" stroke="none">${words}</text>`);
    return this;
  }
  arrow(a: P, b: P, both = false): this {
    this.line([a, b], 2.2);
    const head = (p: P, q: P): void => {
      const t = Math.atan2(q[1] - p[1], q[0] - p[0]);
      this.line([[q[0] - 15 * Math.cos(t - 0.45), q[1] - 15 * Math.sin(t - 0.45)], q, [q[0] - 15 * Math.cos(t + 0.45), q[1] - 15 * Math.sin(t + 0.45)]], 2.2);
    };
    head(a, b);
    if (both) head(b, a);
    return this;
  }
  hatch(x: number, y: number, w: number, h: number, step = 24): this {
    for (let s = step; s < w + h; s += step) this.line([[x + Math.min(s, w), y + Math.max(0, s - w)], [x + Math.max(0, s - h), y + Math.min(s, h)]], 1.4, '#5a6794');
    return this;
  }
  page(paper: 'squared' | 'plain'): string {
    const squares = paper === 'squared' ? '<pattern id="sq" width="37" height="37" patternUnits="userSpaceOnUse"><path d="M37 0H0V37" fill="none" stroke="#a9c1d6" stroke-width="1.2"/></pattern>' : '';
    return `<svg width="1200" height="900" viewBox="0 0 1200 900" style="display:block" font-family="Bradley Hand" font-weight="bold" fill="none" stroke-linecap="round"><defs>${squares}
<filter id="ink" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="7"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="3" seed="2"/><feColorMatrix values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.22  0 0 0 0.16 0"/></filter>
<linearGradient id="light" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.25"/><stop offset="0.5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#3a2c18" stop-opacity="0.32"/></linearGradient></defs>
<g transform="rotate(-1.6 600 450)"><rect x="22" y="16" width="1160" height="872" fill="#2a2118" opacity="0.35" transform="translate(9 11)"/><rect x="22" y="16" width="1160" height="872" fill="#f4f0e4"/>${paper === 'squared' ? '<rect x="22" y="16" width="1160" height="872" fill="url(#sq)"/>' : ''}
<g filter="url(#ink)">${this.out.join('\n')}</g></g>
<rect width="1200" height="900" filter="url(#grain)"/><rect width="1200" height="900" fill="url(#light)"/></svg>`;
  }
}

export const SKETCHES: Record<string, () => string> = {
  'sketch-bracket': () =>
    new Pen(11)
      // From the front. The short arm is drawn too tall.
      .line([[170, 610], [690, 610], [690, 572], [212, 572], [212, 130], [170, 130], [170, 610]])
      .line([[212, 420], [372, 572]])
      .text(236, 520, 'rib', 30)
      .arrow([170, 665], [690, 665], true).text(410, 708, '90')
      .arrow([112, 130], [112, 610], true).text(56, 380, '65')
      .arrow([735, 540], [735, 572]).arrow([735, 645], [735, 610]).text(752, 604, '5')
      .text(236, 180, '5 thick as well', 28)
      .arrow([212, 392], [372, 392], true).text(270, 380, '25', 30)
      .arrow([400, 420], [400, 572], true).text(414, 505, '25', 30)
      .text(452, 508, 'rib is 4 thick,', 28).text(452, 540, 'in the middle', 26)
      .text(330, 90, 'shelf bracket', 42)
      // The long arm from below.
      .line([[640, 760], [1090, 760], [1090, 845], [640, 845], [640, 760]])
      .circle(865, 802, 15).circle(1015, 802, 15)
      .arrow([640, 738], [865, 738], true).text(735, 730, '45', 30)
      .arrow([640, 700], [1015, 700], true).text(880, 692, '75', 30)
      .text(415, 790, 'long arm', 30).text(415, 822, 'from below', 28)
      .text(1030, 690, 'holes 5', 30)
      .arrow([1118, 760], [1118, 845], true).text(1128, 815, '24', 30)
      // The short arm from outside.
      .line([[880, 130], [970, 130], [970, 520], [880, 520], [880, 130]])
      .circle(925, 235, 15)
      .arrow([1005, 235], [1005, 520], true).text(1018, 390, '50')
      .text(985, 190, 'hole 5', 30)
      .arrow([880, 555], [970, 555], true).text(906, 590, '24', 30)
      .text(850, 92, 'short arm', 30).text(1000, 550, '(corner)', 24)
      .page('squared'),
  'sketch-hook': () =>
    new Pen(23)
      // The desk.
      .line([[90, 262], [520, 262]], 2.4).line([[90, 372], [520, 372]], 2.4).line([[520, 262], [520, 372]], 2.4)
      .hatch(92, 264, 200, 106)
      .text(108, 240, 'my desk', 36)
      // The hook.
      .line([[318, 226], [566, 226], [566, 640], [810, 640], [810, 545], [852, 545], [852, 684], [522, 684], [522, 412], [318, 412], [318, 376]])
      .line([[318, 226], [318, 258]])
      .arrow([318, 178], [520, 178], true).text(396, 166, '40')
      .arrow([262, 264], [262, 370], true)
      .line([[262, 318], [180, 455]], 2).text(118, 492, '25 (desk)', 34)
      .text(880, 580, 'tip so they', 32).text(880, 614, 'don&#39;t slide off', 32)
      .arrow([690, 480], [690, 622]).text(590, 462, 'headphones hang here', 32)
      .text(640, 250, 'hook for headphones', 42)
      .text(640, 306, '30 wide', 36).text(640, 350, 'no screws!', 34)
      .text(330, 780, 'seen from the front', 32)
      .page('plain'),
  'sketch-pens': () =>
    new Pen(37)
      .text(120, 100, 'pen block', 44)
      // From the front: the slope shows as a line.
      .line([[180, 200], [760, 200], [760, 420], [180, 420], [180, 200]]).line([[180, 246], [760, 246]], 2)
      .text(330, 350, 'front', 32)
      .arrow([180, 160], [760, 160], true).text(450, 148, '90')
      .arrow([806, 200], [806, 420], true).text(822, 325, '45')
      .text(880, 215, 'front edge sloped', 30).text(880, 250, '8 x 8', 34).arrow([872, 226], [768, 224])
      // From above.
      .line([[180, 540], [760, 540], [760, 790], [180, 790], [180, 540]]).line([[180, 744], [760, 744]], 2)
      .circle(300, 650, 40).circle(470, 650, 40).circle(640, 650, 40)
      .arrow([300, 575], [470, 575], true).text(366, 568, '28', 30)
      .arrow([470, 575], [640, 575], true).text(536, 568, '28', 30)
      .text(212, 780, 'from above', 28)
      .arrow([806, 540], [806, 790], true).text(822, 680, '40')
      .arrow([905, 610], [686, 644]).text(912, 590, '3 holes 14,', 32).text(912, 626, '35 deep,', 32).text(912, 662, 'in the middle', 32)
      .page('squared'),
};
