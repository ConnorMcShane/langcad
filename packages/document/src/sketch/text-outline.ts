import fontData from './fonts/helvetiker_regular.typeface.json' with { type: 'json' };
type Vec2 = { x: number; y: number };

type Glyph = { ha: number; o?: string };
const font = fontData as { resolution: number; glyphs: Record<string, Glyph> };

/** Build closed, sampled Helvetiker glyph contours in sketch millimetres. */
export function textContours(value: string, height: number, fontName: string, rotation: number, anchor: { x: number; y: number }): Vec2[][] {
  if (fontName.toLowerCase() !== 'helvetiker') throw new Error(`Font "${fontName}" is not available. Choose Helvetiker.`);
  const scale = height / font.resolution;
  const c = Math.cos(rotation), s = Math.sin(rotation);
  let pen = 0;
  const result: Vec2[][] = [];
  const add = (x: number, y: number, contour: Vec2[]) => contour.push({ x: anchor.x + (pen + x * scale) * c - y * scale * s, y: anchor.y + (pen + x * scale) * s + y * scale * c });
  for (const char of value) {
    const glyph = font.glyphs[char] ?? font.glyphs['?'];
    if (!glyph) continue;
    const tokens = (glyph.o ?? '').trim().split(/\s+/);
    let i = 0, current: Vec2[] | null = null, x = 0, y = 0;
    const close = () => { if (current && current.length >= 3) { current.push(current[0]!); result.push(current); } current = null; };
    while (i < tokens.length) {
      const cmd = tokens[i++]!;
      if (cmd === 'm') { close(); x = Number(tokens[i++]); y = Number(tokens[i++]); current = []; add(x, y, current); }
      else if (cmd === 'l' && current) { x = Number(tokens[i++]); y = Number(tokens[i++]); add(x, y, current); }
      else if (cmd === 'q' && current) {
        const cx = Number(tokens[i++]), cy = Number(tokens[i++]), ex = Number(tokens[i++]), ey = Number(tokens[i++]);
        const sx = x, sy = y;
        for (let k = 1; k <= 8; k++) { const t = k / 8, u = 1 - t; add(u*u*sx + 2*u*t*cx + t*t*ex, u*u*sy + 2*u*t*cy + t*t*ey, current); }
        x = ex; y = ey;
      } else break;
    }
    close();
    pen += glyph.ha;
  }
  return result;
}
