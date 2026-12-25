import fontData from './fonts/helvetiker_regular.typeface.json' with { type: 'json' };
type Vec2 = { x: number; y: number };

type Glyph = { ha: number; o?: string };
const font = fontData as { glyphs: Record<string, Glyph> };

/** The height of a capital letter in the font's own units: the top of its H. */
const CAPITAL = 1013;
/** Straight steps an arc is drawn with on the screen. */
const STEPS = 6;

/** One side of a letter: straight, or an arc. */
export type TextPiece = { readonly kind: 'line'; readonly a: Vec2; readonly b: Vec2 } | { readonly kind: 'arc'; readonly center: Vec2; readonly radius: number; readonly startAngle: number; readonly sweep: number };

/**
 * The arc from `a` to `b` through `m`, or a line when the three are as good as in a row. The font's curves are short, so an arc
 * through the middle of one is within a hundredth of the letter's height of it, and a kernel measures round faces many times faster
 * than free-form ones: a line of text has hundreds.
 */
function arcThrough(a: Vec2, m: Vec2, b: Vec2): TextPiece {
  const [px, py, qx, qy] = [m.x - a.x, m.y - a.y, b.x - a.x, b.y - a.y];
  const cross = 2 * (px * qy - py * qx);
  const chord = Math.hypot(qx, qy);
  if (Math.abs(cross) < 0.01 * chord * chord) return { kind: 'line', a, b };
  const [p2, q2] = [px * px + py * py, qx * qx + qy * qy];
  const center = { x: a.x + (qy * p2 - py * q2) / cross, y: a.y + (px * q2 - qx * p2) / cross };
  const startAngle = Math.atan2(a.y - center.y, a.x - center.x);
  const turn = Math.atan2(b.y - center.y, b.x - center.x) - startAngle;
  const full = 2 * Math.PI;
  const ccw = ((turn % full) + full) % full;
  return { kind: 'arc', center, radius: Math.hypot(a.x - center.x, a.y - center.y), startAngle, sweep: cross > 0 ? ccw : ccw - full };
}

/** Points along a piece, without its last one. */
function pointsOf(p: TextPiece): Vec2[] {
  if (p.kind === 'line') return [p.a];
  return Array.from({ length: STEPS }, (_, k) => {
    const t = p.startAngle + (p.sweep * k) / STEPS;
    return { x: p.center.x + p.radius * Math.cos(t), y: p.center.y + p.radius * Math.sin(t) };
  });
}

/** A line of text as it is drawn. `align` is the part of it that lies at its place: its start when it is left out. */
export interface TextShape {
  readonly value: string;
  readonly height: number;
  readonly font: string;
  readonly rotation: number;
  readonly align?: 'center' | 'right';
}

/** Where the ink of a line starts and ends, in font units: what looks centred is the ink, not the room round the letters. */
function inkOf(value: string): readonly [number, number] {
  let pen = 0, from = Infinity, to = -Infinity;
  for (const char of value) {
    const glyph = font.glyphs[char] ?? font.glyphs['?'];
    if (!glyph) continue;
    const tokens = (glyph.o ?? '').trim().split(/\s+/);
    for (let i = 0; i < tokens.length; ) {
      const cmd = tokens[i++];
      if (cmd !== 'm' && cmd !== 'l' && cmd !== 'q') break;
      const x = pen + Number(tokens[i]);
      [from, to] = [Math.min(from, x), Math.max(to, x)];
      i += cmd === 'q' ? 4 : 2;
    }
    pen += glyph.ha;
  }
  return from <= to ? [from, to] : [0, 0];
}

/**
 * The closed outlines of a line of text, in sketch millimetres. Each outline is a chain of pieces: corners stay sharp, because no
 * curve runs through them. `height` is the height of a capital letter.
 */
export function textOutlines({ value, height, font: fontName, rotation, align }: TextShape, anchor: Vec2): TextPiece[][] {
  if (fontName.toLowerCase() !== 'helvetiker') throw new Error(`Font "${fontName}" is not available. Choose Helvetiker.`);
  const scale = height / CAPITAL;
  const c = Math.cos(rotation) * scale, s = Math.sin(rotation) * scale;
  const result: TextPiece[][] = [];
  /** How far along the line this letter starts, in font units. */
  const [from, to] = align ? inkOf(value) : [0, 0];
  let pen = align === 'center' ? -(from + to) / 2 : align === 'right' ? -to : 0;
  for (const char of value) {
    const glyph = font.glyphs[char] ?? font.glyphs['?'];
    if (!glyph) continue;
    const place = (p: Vec2): Vec2 => ({ x: anchor.x + (pen + p.x) * c - p.y * s, y: anchor.y + (pen + p.x) * s + p.y * c });
    const tokens = (glyph.o ?? '').trim().split(/\s+/);
    let i = 0;
    const next = (): Vec2 => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) });
    let at: Vec2 = { x: 0, y: 0 }, start = at;
    let pieces: TextPiece[] = [];
    const line = (to: Vec2): void => {
      if (to.x !== at.x || to.y !== at.y) pieces.push({ kind: 'line', a: place(at), b: place(to) });
      at = to;
    };
    const close = (): void => {
      line(start);
      if (pieces.length > 1) result.push(pieces);
      pieces = [];
    };
    while (i < tokens.length) {
      const cmd = tokens[i++]!;
      if (cmd === 'm') {
        close();
        at = start = next();
      } else if (cmd === 'l') line(next());
      else if (cmd === 'q') {
        // The font format gives the end of the curve first, then the point that pulls it.
        const from = at, to = next(), pull = next();
        const middle = { x: (from.x + 2 * pull.x + to.x) / 4, y: (from.y + 2 * pull.y + to.y) / 4 };
        if (from.x !== to.x || from.y !== to.y) pieces.push(arcThrough(place(from), place(middle), place(to)));
        at = to;
      } else break;
    }
    close();
    pen += glyph.ha;
  }
  return result;
}

/** The same outlines as closed chains of points, for drawing and picking. */
export function textContours(text: TextShape, anchor: Vec2): Vec2[][] {
  return textOutlines(text, anchor).map((pieces) => {
    const points = pieces.flatMap(pointsOf);
    return [...points, points[0]!];
  });
}

/** Whether a loop's piece is one side of a letter (see textCurves). */
export const isTextPiece = (id: string): boolean => /:outline:\d+\.\d+/.test(id);

/** The curves of a text in a sketch, as profile detection takes them: every arc runs counter-clockwise. */
export function textCurves(e: TextShape & { readonly id: string }, anchor: Vec2): { id: string; shape: TextPiece }[] {
  return textOutlines(e, anchor).flatMap((pieces, i) => pieces.map((p, k) => ({ id: `${e.id}:outline:${i}.${k}`, shape: p.kind === 'arc' && p.sweep < 0 ? { ...p, startAngle: p.startAngle + p.sweep, sweep: -p.sweep } : p })));
}
