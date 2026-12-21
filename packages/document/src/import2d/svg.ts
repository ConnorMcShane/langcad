// Reads the drawing of an SVG file into sketch curves (P8-05). Pure: text in, curves and a report out.
//
// What is read: line, polyline, polygon, rect (rounded corners too), circle, and path data (M, L, H, V, Z, and the
// relative forms; C, S, Q, T and A are approximated by straight segments). Groups and a transform attribute (translate,
// scale, rotate, matrix) are followed. A circle under a stretch is an ellipse, which is not read.
//
// What is not read, and is reported as skipped: ellipse, text, image, use, and any other element that draws.
// Elements that never draw (defs, clipPath, mask, pattern, marker, symbol, style, title, desc, metadata, gradients,
// filter) are passed over without a report, because they are not part of the drawing.
//
// Units: one user unit is one millimetre. The width, height and viewBox of the root element are not used, and the
// result says so. A path that cannot be read past some point is kept up to that point and reported.

import { parseXml, type XmlElement, XmlError } from './xml';
import type { Curve2D, Pt } from './curves';

export interface SvgReading {
  readonly curves: readonly Curve2D[];
  /** Elements that draw but are not read, counted by kind, in plain words. */
  readonly skipped: ReadonlyMap<string, number>;
  /** Plain sentences about how the file was read (approximations, cut paths). */
  readonly notes: readonly string[];
}

export class SvgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SvgError';
  }
}

/** An affine transform [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
type Matrix = readonly [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** p after q: applying the result is the same as applying q, then p. */
function multiply(p: Matrix, q: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = p;
  const [a2, b2, c2, d2, e2, f2] = q;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

function apply(m: Matrix, p: Pt): Pt {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/**
 * The factor a transform applies to lengths, when it keeps circles circular (the same stretch on both axes, no shear).
 * Undefined for any other transform, under which a circle becomes an ellipse.
 */
function similarityScale(m: Matrix): number | undefined {
  const s1 = Math.hypot(m[0], m[1]);
  const s2 = Math.hypot(m[2], m[3]);
  const orthogonal = Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * Math.max(1, s1 * s2);
  return Math.abs(s1 - s2) <= 1e-9 * Math.max(1, s1) && orthogonal ? s1 : undefined;
}

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

/** The numbers in a list (points, transform arguments). Stops at the first token that is not a number. */
function numbersOf(text: string): number[] {
  const out: number[] = [];
  const re = new RegExp(NUMBER.source, 'gy');
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i]!)) i++;
    if (i >= text.length) break;
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) break;
    out.push(Number(m[0]));
    i = re.lastIndex;
  }
  return out;
}

/** A number attribute, read from its leading number (a unit suffix such as "mm" or "px" is ignored). Undefined when absent or not a number. */
function lengthAttr(el: XmlElement, name: string): number | undefined {
  const raw = el.attrs[name];
  if (raw === undefined) return undefined;
  const m = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(raw);
  return m ? Number(m[0]) : undefined;
}

/** The transform attribute as one matrix, or undefined when it holds a form this reader does not follow (skew). */
export function parseTransform(text: string | undefined): Matrix | undefined {
  if (text === undefined || text.trim() === '') return IDENTITY;
  let m: Matrix = IDENTITY;
  // Each function is `name(numbers)`. Only whitespace and commas may sit between them.
  const re = /([A-Za-z]+)\s*\(([^)]*)\)/g;
  let consumed = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (text.slice(consumed, match.index).replace(/[\s,]/g, '') !== '') return undefined;
    consumed = match.index + match[0].length;
    const local = transformFunction(match[1]!, numbersOf(match[2]!));
    if (local === undefined) return undefined;
    m = multiply(m, local);
  }
  if (text.slice(consumed).replace(/[\s,]/g, '') !== '') return undefined;
  return m;
}

/** One transform function as a matrix. Undefined for a name or argument count this reader does not follow (skew, for one). */
function transformFunction(name: string, args: readonly number[]): Matrix | undefined {
  if (name === 'translate' && (args.length === 1 || args.length === 2)) return [1, 0, 0, 1, args[0]!, args[1] ?? 0];
  if (name === 'scale' && (args.length === 1 || args.length === 2)) return [args[0]!, 0, 0, args[1] ?? args[0]!, 0, 0];
  if (name === 'matrix' && args.length === 6) return [args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, args[5]!];
  if (name === 'rotate' && (args.length === 1 || args.length === 3)) {
    const a = (args[0]! * Math.PI) / 180;
    const rot: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
    if (args.length === 1) return rot;
    const cx = args[1]!;
    const cy = args[2]!;
    // About (cx, cy): translate there, rotate, translate back.
    return multiply([1, 0, 0, 1, cx, cy], multiply(rot, [1, 0, 0, 1, -cx, -cy]));
  }
  return undefined;
}

/** Points along an elliptical arc from angle `a0` for `sweep` radians (both in the ellipse's own frame, rotated by `phi`). */
function sampleArc(cx: number, cy: number, rx: number, ry: number, phi: number, a0: number, sweep: number): Pt[] {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 90)));
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const out: Pt[] = [];
  for (let k = 1; k <= n; k++) {
    const t = a0 + (sweep * k) / n;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    out.push([cx + x * cp - y * sp, cy + x * sp + y * cp]);
  }
  return out;
}

/** An SVG arc in its centre form: centre, radii, rotation, start angle and signed sweep (in the ellipse's own frame). */
interface ArcCentre {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly phi: number;
  readonly a0: number;
  readonly sweep: number;
}

/** The centre form of an SVG elliptical arc (endpoint form, F.6.5). `null` when the arc is only a point or a straight line. */
function arcCentre(x1: number, y1: number, rxIn: number, ryIn: number, phiDeg: number, fa: boolean, fs: boolean, x2: number, y2: number): ArcCentre | null {
  if (x1 === x2 && y1 === y2) return null;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return null;
  const phi = (phiDeg * Math.PI) / 180;
  const cp = Math.cos(phi);
  const sp = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cp * dx + sp * dy;
  const y1p = -sp * dx + cp * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, den === 0 ? 0 : num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cp * cxp - sp * cyp + (x1 + x2) / 2;
  const cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const a0 = Math.atan2(uy, ux);
  let sweep = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (!fs && sweep > 0) sweep -= 2 * Math.PI;
  else if (fs && sweep < 0) sweep += 2 * Math.PI;
  return { cx, cy, rx, ry, phi, a0, sweep };
}

/** The points of an SVG elliptical arc, without its start point. Empty when the arc is only a point; a straight run when a radius is zero. */
function arcSegment(x1: number, y1: number, rxIn: number, ryIn: number, phiDeg: number, fa: boolean, fs: boolean, x2: number, y2: number): { pts: Pt[]; straight: boolean } {
  if (x1 === x2 && y1 === y2) return { pts: [], straight: true };
  if (Math.abs(rxIn) === 0 || Math.abs(ryIn) === 0) return { pts: [[x2, y2]], straight: true };
  const g = arcCentre(x1, y1, rxIn, ryIn, phiDeg, fa, fs, x2, y2);
  if (g === null) return { pts: [[x2, y2]], straight: true };
  const pts = sampleArc(g.cx, g.cy, g.rx, g.ry, g.phi, g.a0, g.sweep);
  pts[pts.length - 1] = [x2, y2];
  return { pts, straight: false };
}

/**
 * A circular arc kept as an arc: centre, radius, start angle and signed sweep, in the path's own coordinates. The
 * transform is applied later, where an arc under a similarity stays an arc and any other transform samples it.
 */
export interface PathArc {
  readonly center: Pt;
  readonly radius: number;
  readonly a0: number;
  readonly sweep: number;
}

/** One open or closed run of straight pieces, in the path's own coordinates. */
interface Polyline {
  readonly pts: Pt[];
  closed: boolean;
}

interface PathReading {
  readonly lines: Polyline[];
  /** Circular arcs, kept apart from the runs. Each run ends where an arc starts and begins where it ends. */
  readonly arcs: PathArc[];
  /** Arc and curve commands that were approximated by straight pieces. */
  readonly approximated: number;
  /** True when the data could not be read to its end. */
  readonly cut: boolean;
}

const PATH_CHAR = /[MmLlHhVvCcSsQqTtAaZz]/;
const SEGMENTS_PER_CURVE = 24;

/** Reads SVG path data into polylines. A malformed command ends the reading; what came before it is kept. */
export function readPath(d: string): PathReading {
  const lines: Polyline[] = [];
  const arcs: PathArc[] = [];
  let approximated = 0;
  let i = 0;
  const n = d.length;
  const re = new RegExp(NUMBER.source, 'y');
  let cut = false;

  const skipSeparators = (): void => {
    while (i < n && /[\s,]/.test(d[i]!)) i++;
  };
  const readNumber = (): number => {
    skipSeparators();
    re.lastIndex = i;
    const m = re.exec(d);
    if (!m) throw new SvgError('number');
    i = re.lastIndex;
    return Number(m[0]);
  };
  const readFlag = (): boolean => {
    skipSeparators();
    const c = d[i];
    if (c !== '0' && c !== '1') throw new SvgError('flag');
    i++;
    return c === '1';
  };

  let current: Polyline | null = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl: Pt | null = null;
  let lastCmd = '';
  let cmd = '';

  const begin = (x: number, y: number): void => {
    current = { pts: [[x, y]], closed: false };
    lines.push(current);
  };
  const addPoint = (x: number, y: number): void => {
    if (current === null) begin(cx, cy);
    current!.pts.push([x, y]);
    cx = x;
    cy = y;
  };

  try {
    for (;;) {
      skipSeparators();
      if (i >= n) break;
      const ch = d[i]!;
      if (PATH_CHAR.test(ch)) {
        cmd = ch;
        i++;
      } else if (cmd === '' || cmd === 'Z' || cmd === 'z') {
        throw new SvgError('command');
      } else if (!/[-+.\d]/.test(ch)) {
        throw new SvgError('command');
      }
      const rel = cmd !== cmd.toUpperCase();
      const up = cmd.toUpperCase();
      const ox = rel ? cx : 0;
      const oy = rel ? cy : 0;
      if (up === 'Z') {
        if (current !== null) {
          (current as Polyline).closed = true;
        }
        cx = sx;
        cy = sy;
        current = null;
        lastCtrl = null;
        lastCmd = 'Z';
        cmd = '';
        continue;
      }
      if (up === 'M') {
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        sx = x;
        sy = y;
        cx = x;
        cy = y;
        begin(x, y);
        cmd = rel ? 'l' : 'L';
        lastCtrl = null;
      } else if (up === 'L') {
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        addPoint(x, y);
        lastCtrl = null;
      } else if (up === 'H') {
        const x = readNumber() + ox;
        addPoint(x, cy);
        lastCtrl = null;
      } else if (up === 'V') {
        const y = readNumber() + oy;
        addPoint(cx, y);
        lastCtrl = null;
      } else if (up === 'C' || up === 'S') {
        let x1: number;
        let y1: number;
        if (up === 'C') {
          x1 = readNumber() + ox;
          y1 = readNumber() + oy;
        } else {
          x1 = lastCmd === 'C' || lastCmd === 'S' ? 2 * cx - (lastCtrl?.[0] ?? cx) : cx;
          y1 = lastCmd === 'C' || lastCmd === 'S' ? 2 * cy - (lastCtrl?.[1] ?? cy) : cy;
        }
        const x2 = readNumber() + ox;
        const y2 = readNumber() + oy;
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        const [x0, y0] = [cx, cy];
        for (let k = 1; k <= SEGMENTS_PER_CURVE; k++) {
          const t = k / SEGMENTS_PER_CURVE;
          const u = 1 - t;
          addPoint(
            u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
          );
        }
        approximated++;
        lastCtrl = [x2, y2];
      } else if (up === 'Q' || up === 'T') {
        let x1: number;
        let y1: number;
        if (up === 'Q') {
          x1 = readNumber() + ox;
          y1 = readNumber() + oy;
        } else {
          x1 = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cx - (lastCtrl?.[0] ?? cx) : cx;
          y1 = lastCmd === 'Q' || lastCmd === 'T' ? 2 * cy - (lastCtrl?.[1] ?? cy) : cy;
        }
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        const [x0, y0] = [cx, cy];
        for (let k = 1; k <= SEGMENTS_PER_CURVE; k++) {
          const t = k / SEGMENTS_PER_CURVE;
          const u = 1 - t;
          addPoint(u * u * x0 + 2 * u * t * x1 + t * t * x, u * u * y0 + 2 * u * t * y1 + t * t * y);
        }
        approximated++;
        lastCtrl = [x1, y1];
      } else if (up === 'A') {
        const rx = readNumber();
        const ry = readNumber();
        const rot = readNumber();
        const fa = readFlag();
        const fs = readFlag();
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        const g = arcCentre(cx, cy, rx, ry, rot, fa, fs, x, y);
        if (g !== null && Math.abs(g.rx - g.ry) <= 1e-9 * Math.max(g.rx, g.ry) ) {
          // A circular arc is kept as an arc; the next run begins at its end point.
          arcs.push({ center: [g.cx, g.cy], radius: g.rx, a0: g.a0, sweep: g.sweep });
          current = null;
          cx = x;
          cy = y;
          lastCtrl = null;
          lastCmd = up;
          continue;
        }
        const seg = arcSegment(cx, cy, rx, ry, rot, fa, fs, x, y);
        if (seg.pts.length === 0) {
          // A zero-length arc draws nothing.
        } else {
          if (current === null) begin(cx, cy);
          for (const p of seg.pts) addPoint(p[0], p[1]);
        }
        if (!seg.straight) approximated++;
        lastCtrl = null;
      }
      lastCmd = up;
    }
  } catch (err) {
    if (!(err instanceof SvgError)) throw err;
    cut = true;
  }
  // A subpath that is one point, or that never moved, draws nothing; drop it.
  const kept = lines.filter((l) => l.pts.length > 1 || l.closed);
  return { lines: kept, arcs, approximated, cut };
}

/** Adds the curves of one drawing element. Counts what is skipped and what is approximated, and keeps notes. */
class Reader {
  readonly curves: Curve2D[] = [];
  readonly skipped = new Map<string, number>();
  approximated = 0;
  cutPaths = 0;
  skewed = 0;

  skip(what: string): void {
    this.skipped.set(what, (this.skipped.get(what) ?? 0) + 1);
  }

  line(a: Pt, b: Pt): void {
    if (a[0] === b[0] && a[1] === b[1]) return;
    this.curves.push({ kind: 'line', a, b });
  }

  polyline(pts: readonly Pt[], closed: boolean, m: Matrix): void {
    const world = pts.map((p) => apply(m, p));
    for (let i = 0; i + 1 < world.length; i++) this.line(world[i]!, world[i + 1]!);
    if (closed && world.length > 1) this.line(world[world.length - 1]!, world[0]!);
  }

  /**
   * Adds a circular arc. Under a similarity transform it stays an arc, counter-clockwise from its start to its end in
   * sketch coordinates (a reflection reverses the direction). Under any other transform it is sampled, and counted.
   */
  arc(a: PathArc, m: Matrix): void {
    if (!(a.radius > 0) || Math.abs(a.sweep) < 1e-12) return;
    const onCircle = (t: number): Pt => [a.center[0] + a.radius * Math.cos(t), a.center[1] + a.radius * Math.sin(t)];
    const s = similarityScale(m);
    if (s === undefined) {
      const pts = [onCircle(a.a0), ...sampleArc(a.center[0], a.center[1], a.radius, a.radius, 0, a.a0, a.sweep)];
      this.approximated++;
      this.polyline(pts, false, m);
      return;
    }
    const det = m[0] * m[3] - m[1] * m[2];
    const from = apply(m, onCircle(a.a0));
    const to = apply(m, onCircle(a.a0 + a.sweep));
    const ccw = (a.sweep > 0) === (det > 0);
    this.curves.push({ kind: 'arc', center: apply(m, a.center), radius: a.radius * s, start: ccw ? from : to, end: ccw ? to : from });
  }
}

const NON_DRAWN = new Set(['defs', 'clipPath', 'mask', 'pattern', 'marker', 'symbol', 'style', 'script', 'title', 'desc', 'metadata', 'linearGradient', 'radialGradient', 'filter', 'font', 'font-face', 'cursor', 'view', 'namedview', 'eps']);
const CONTAINERS = new Set(['svg', 'g', 'a', 'switch']);

/** The plain name a skipped element shows in the report. */
const SKIPPED_NAME: Readonly<Record<string, string>> = {
  ellipse: 'ellipse',
  text: 'text',
  tspan: 'text',
  image: 'image',
  use: 'copied symbol (use)',
  foreignObject: 'embedded object',
};

function readElement(el: XmlElement, parent: Matrix, r: Reader): void {
  if (NON_DRAWN.has(el.name)) return;
  const local = parseTransform(el.attrs.transform);
  if (local === undefined) {
    r.skip('element with a transform this reader does not follow (skew)');
    return;
  }
  const m = multiply(parent, local);
  if (CONTAINERS.has(el.name)) {
    for (const child of el.children) readElement(child, m, r);
    return;
  }
  switch (el.name) {
    case 'line': {
      const x1 = lengthAttr(el, 'x1') ?? 0;
      const y1 = lengthAttr(el, 'y1') ?? 0;
      const x2 = lengthAttr(el, 'x2') ?? 0;
      const y2 = lengthAttr(el, 'y2') ?? 0;
      r.line(apply(m, [x1, y1]), apply(m, [x2, y2]));
      return;
    }
    case 'polyline':
    case 'polygon': {
      const nums = numbersOf(el.attrs.points ?? '');
      if (nums.length % 2 === 1) {
        r.skip(`${el.name} with unreadable points`);
        return;
      }
      const pts: Pt[] = [];
      for (let k = 0; k < nums.length; k += 2) pts.push([nums[k]!, nums[k + 1]!]);
      r.polyline(pts, el.name === 'polygon', m);
      return;
    }
    case 'rect': {
      readRect(el, m, r);
      return;
    }
    case 'circle': {
      const cx = lengthAttr(el, 'cx') ?? 0;
      const cy = lengthAttr(el, 'cy') ?? 0;
      const radius = lengthAttr(el, 'r') ?? 0;
      if (!(radius > 0)) return;
      const s = similarityScale(m);
      if (s === undefined) {
        r.skip('ellipse (a circle under a stretch)');
        return;
      }
      r.curves.push({ kind: 'circle', center: apply(m, [cx, cy]), radius: radius * s });
      return;
    }
    case 'path': {
      const reading = readPath(el.attrs.d ?? '');
      r.approximated += reading.approximated;
      if (reading.cut) r.cutPaths++;
      for (const l of reading.lines) r.polyline(l.pts, l.closed, m);
      for (const a of reading.arcs) r.arc(a, m);
      return;
    }
    default: {
      const named = SKIPPED_NAME[el.name];
      r.skip(named ?? `${el.name} element`);
    }
  }
}

function readRect(el: XmlElement, m: Matrix, r: Reader): void {
  const x = lengthAttr(el, 'x') ?? 0;
  const y = lengthAttr(el, 'y') ?? 0;
  const w = lengthAttr(el, 'width') ?? 0;
  const h = lengthAttr(el, 'height') ?? 0;
  if (!(w > 0) || !(h > 0)) return;
  const rxRaw = lengthAttr(el, 'rx');
  const ryRaw = lengthAttr(el, 'ry');
  let rx = Math.max(0, rxRaw ?? ryRaw ?? 0);
  let ry = Math.max(0, ryRaw ?? rxRaw ?? 0);
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  if (rx <= 0 || ry <= 0) {
    const corners: Pt[] = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    r.polyline(corners, true, m);
    return;
  }
  const pi = Math.PI;
  if (rx === ry && similarityScale(m) !== undefined) {
    const corner = (cx: number, cy: number, a0: number): PathArc => ({ center: [cx, cy], radius: rx, a0, sweep: pi / 2 });
    r.line(apply(m, [x + rx, y]), apply(m, [x + w - rx, y]));
    r.line(apply(m, [x + w, y + ry]), apply(m, [x + w, y + h - ry]));
    r.line(apply(m, [x + w - rx, y + h]), apply(m, [x + rx, y + h]));
    r.line(apply(m, [x, y + h - ry]), apply(m, [x, y + ry]));
    r.arc(corner(x + w - rx, y + ry, -pi / 2), m);
    r.arc(corner(x + w - rx, y + h - ry, 0), m);
    r.arc(corner(x + rx, y + h - ry, pi / 2), m);
    r.arc(corner(x + rx, y + ry, pi), m);
    return;
  }
  const pts: Pt[] = [[x + rx, y]];
  pts.push([x + w - rx, y]);
  pts.push(...sampleArc(x + w - rx, y + ry, rx, ry, 0, -pi / 2, pi / 2));
  pts.push(...sampleArc(x + w - rx, y + h - ry, rx, ry, 0, 0, pi / 2));
  pts.push(...sampleArc(x + rx, y + h - ry, rx, ry, 0, pi / 2, pi / 2));
  pts.push(...sampleArc(x + rx, y + ry, rx, ry, 0, pi, pi / 2));
  r.approximated += 4;
  r.polyline(pts, true, m);
}

/** Reads an SVG file's text into curves. Throws XmlError when the text is not well-formed XML, and SvgError when the root is not svg. */
export function readSvg(text: string): SvgReading {
  let root: XmlElement;
  try {
    root = parseXml(text);
  } catch (err) {
    if (err instanceof XmlError) throw new SvgError(err.message);
    throw err;
  }
  if (root.name !== 'svg') throw new SvgError(`the root element is <${root.name}>, not <svg>`);
  const r = new Reader();
  for (const child of root.children) readElement(child, IDENTITY, r);
  const notes: string[] = [
    'SVG coordinates are read as millimetres: one user unit is one millimetre. The width, height and viewBox of the file are not used.',
  ];
  if (r.approximated > 0) notes.push(`Approximated by straight segments: ${r.approximated} arc, curve or rounded corner${r.approximated === 1 ? '' : 's'}.`);
  if (r.cutPaths > 0) notes.push(`${r.cutPaths} path${r.cutPaths === 1 ? '' : 's'} ${r.cutPaths === 1 ? 'was' : 'were'} cut short where the path data could not be read.`);
  return { curves: r.curves, skipped: r.skipped, notes };
}
