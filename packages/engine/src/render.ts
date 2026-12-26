// A small software renderer (ADR-019): the pictures a language model looks at to check its own part. It draws the kernel's meshes
// with a depth buffer, flat colours and dark edges, several views on one sheet, with names and overall sizes. No GPU and no
// browser, so the same program gives the same picture in the app, in a test and on the command line.

import type { TessellatedBody } from '@cad/document';
import { encodePng } from './png';

export type V3 = readonly [number, number, number];
export type ViewName = 'iso' | 'back' | 'below' | 'front' | 'right' | 'left' | 'top' | 'bottom';

export interface RenderOptions {
  readonly views?: readonly ViewName[];
  /** Cuts the part open: everything beyond `at` along the axis is left out, and the cut is painted flat. */
  readonly section?: { readonly axis: 'X' | 'Y' | 'Z'; readonly at: number };
  /** One view's width and height, pixels. */
  readonly tile?: readonly [number, number];
  /** Flat faces to write their names on, in the straight views. */
  readonly names?: readonly { readonly name: string; readonly looks: string; readonly at: number; readonly middle?: V3 }[];
  /** The colour of each body, by its place in the list. One without a colour gets one from PART_COLOURS. */
  readonly colours?: readonly (V3 | undefined)[];
}

export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

export const DEFAULT_VIEWS: readonly ViewName[] = ['iso', 'front', 'right', 'below', 'top', 'back'];

const S = Math.SQRT1_2;
const T = 1 / Math.sqrt(3);
/** For each view: right and up on the picture, in model axes. The eye looks along -(right x up). */
const VIEWS: Readonly<Record<ViewName, { right: V3; up: V3; label: string; across: string }>> = {
  iso: { right: [S, S, 0], up: [0, 0, 1], label: 'ISO FROM +X -Y +Z', across: '' },
  back: { right: [-S, -S, 0], up: [0, 0, 1], label: 'ISO FROM -X +Y +Z', across: '' },
  below: { right: [S, S, 0], up: [0, 0, 1], label: 'ISO FROM BELOW +X -Y -Z', across: '' },
  front: { right: [1, 0, 0], up: [0, 0, 1], label: 'FRONT', across: 'XZ' },
  right: { right: [0, 1, 0], up: [0, 0, 1], label: 'RIGHT', across: 'YZ' },
  left: { right: [0, -1, 0], up: [0, 0, 1], label: 'LEFT', across: 'YZ' },
  top: { right: [1, 0, 0], up: [0, 1, 0], label: 'TOP', across: 'XY' },
  bottom: { right: [1, 0, 0], up: [0, -1, 0], label: 'BOTTOM', across: 'XY' },
};
// Three slanted views: the eye direction, from which "up" follows.
const EYES: Partial<Record<ViewName, V3>> = { iso: [T, -T, T], back: [-T, T, T], below: [T, -T, -T] };

export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function basis(v: ViewName): { right: V3; up: V3; eye: V3 } {
  const { right, up } = VIEWS[v];
  const eye = EYES[v];
  if (!eye) return { right, up, eye: cross(right, up) };
  return { right, up: cross(eye, right), eye };
}

/** One colour for each part, in turn. The app and the assembly guide use the same ones. */
export const PART_COLOURS: readonly V3[] = [[142, 170, 204], [214, 170, 120], [150, 192, 150], [204, 150, 160], [178, 160, 206], [190, 190, 140]];
const CUT: V3 = [226, 96, 72];
const PAPER: V3 = [250, 250, 248];
const INK: V3 = [28, 32, 40];

// A 5x7 dot font for the captions. Each letter is seven rows of five dots.
const FONT: Readonly<Record<string, string>> = {
  A: '0E11111F111111', B: '1E11111E11111E', C: '0E11101010110E', D: '1E11111111111E', E: '1F10101E10101F', F: '1F10101E101010', G: '0E11101711110F', H: '1111111F111111', I: '0E04040404040E', J: '0702020202120C', K: '11121418141211', L: '1010101010101F', M: '111B1515111111', N: '11111915131111', O: '0E11111111110E', P: '1E11111E101010', Q: '0E11111115120D', R: '1E11111E141211', S: '0F10100E01011E', T: '1F040404040404', U: '1111111111110E', V: '11111111110A04', W: '11111115151B11', X: '11110A040A1111', Y: '1111110A040404', Z: '1F01020408101F',
  0: '0E11131519110E', 1: '040C040404040E', 2: '0E11010204081F', 3: '1F02040201110E', 4: '02060A121F0202', 5: '1F101E0101110E', 6: '0608101E11110E', 7: '1F010204080808', 8: '0E11110E11110E', 9: '0E11110F01020C',
  '.': '00000000000C0C', '-': '0000001F000000', '+': '0004041F040400', '=': '00001F001F0000', _: '0000000000001F', '(': '02040808080402', ')': '08040202020408', ',': '000000000C0408', ' ': '00000000000000',
};

class Canvas {
  readonly rgb: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < this.rgb.length; i++) this.rgb[i] = PAPER[(i % 3) as 0 | 1 | 2];
  }
  set(x: number, y: number, c: V3): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (Math.floor(y) * this.width + Math.floor(x)) * 3;
    this.rgb[i] = c[0];
    this.rgb[i + 1] = c[1];
    this.rgb[i + 2] = c[2];
  }
  text(x: number, y: number, s: string, scale: number, c: V3): void {
    [...s.toUpperCase()].forEach((ch, k) => {
      const g = FONT[ch] ?? FONT['-']!;
      for (let r = 0; r < 7; r++) {
        const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16);
        for (let b = 0; b < 5; b++) if (bits & (16 >> b)) for (let i = 0; i < scale; i++) for (let j = 0; j < scale; j++) this.set(x + (k * 6 + b) * scale + i, y + r * scale + j, c);
      }
    });
  }
}

/** Fine pixels for each pixel, both ways. */
export const AA = 2;

/** A picture in the making: its size in fine pixels, the way it is looked at, and where the model lands on it. */
export interface Eye {
  readonly W: number;
  readonly H: number;
  readonly right: V3;
  readonly up: V3;
  readonly eye: V3;
  readonly scale: number;
  readonly cx: number;
  readonly cy: number;
  /** How deep the model is along the eye (mm). */
  readonly reach: number;
}

export interface Painted {
  readonly colour: Uint8Array;
  readonly depth: Float32Array;
  /** Which body is seen at each pixel, by its place in the list; -1 for none. */
  readonly owner: Int16Array;
  readonly slack: number;
}

/** Draws bodies with a depth buffer, and then their edges where no face is in front of them. */
export function paint(bodies: readonly TessellatedBody[], v: Eye, colourOf: (body: number) => V3, section?: RenderOptions['section']): Painted {
  const { W, H, right, up, eye, scale, cx, cy } = v;
  const depth = new Float32Array(W * H).fill(-Infinity);
  const colour = new Uint8Array(W * H * 3);
  for (let i = 0; i < colour.length; i += 3) for (let q = 0; q < 3; q++) colour[i + q] = PAPER[q as 0 | 1 | 2];
  const owner = new Int16Array(W * H).fill(-1);
  const axis = section ? { X: 0, Y: 1, Z: 2 }[section.axis] : 0;
  const cutAt = section?.at ?? Infinity;
  const light: V3 = [eye[0] * 0.75 + up[0] * 0.5 - right[0] * 0.3, eye[1] * 0.75 + up[1] * 0.5 - right[1] * 0.3, eye[2] * 0.75 + up[2] * 0.5 - right[2] * 0.3];
  const lightLength = Math.hypot(...light);

  bodies.forEach((body, bi) => {
    const base = colourOf(bi);
    for (const f of body.faces) {
      const count = f.positions.length / 3;
      const X = new Float32Array(count);
      const Y = new Float32Array(count);
      const Z = new Float32Array(count);
      const C = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const [x, y, z] = [f.positions[i * 3]!, f.positions[i * 3 + 1]!, f.positions[i * 3 + 2]!];
        X[i] = cx + (x * right[0] + y * right[1] + z * right[2]) * scale;
        Y[i] = cy - (x * up[0] + y * up[1] + z * up[2]) * scale;
        Z[i] = x * eye[0] + y * eye[1] + z * eye[2];
        C[i] = f.positions[i * 3 + axis]!;
      }
      for (let t = 0; t + 2 < f.indices.length; t += 3) {
        const a = f.indices[t]!;
        const b = f.indices[t + 1]!;
        const c = f.indices[t + 2]!;
        const [xa, xb, xc, ya, yb, yc] = [X[a]!, X[b]!, X[c]!, Y[a]!, Y[b]!, Y[c]!];
        const area = (xb - xa) * (yc - ya) - (yb - ya) * (xc - xa);
        if (Math.abs(area) < 1e-9) continue;
        // The mesh turns anticlockwise seen from outside, and y runs down on the picture.
        const inside = area > 0;
        if (inside && !section) continue;
        // Only the pixels whose middle can lie in the triangle. Most triangles are smaller than a pixel and have none.
        const x0 = Math.max(0, Math.ceil(Math.min(xa, xb, xc) - 0.5 - 1e-4));
        const x1 = Math.min(W - 1, Math.floor(Math.max(xa, xb, xc) - 0.5 + 1e-4));
        const y0 = Math.max(0, Math.ceil(Math.min(ya, yb, yc) - 0.5 - 1e-4));
        const y1 = Math.min(H - 1, Math.floor(Math.max(ya, yb, yc) - 0.5 + 1e-4));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const px = x + 0.5;
            const py = y + 0.5;
            const wa = ((xb - px) * (yc - py) - (yb - py) * (xc - px)) / area;
            const wb = ((xc - px) * (ya - py) - (yc - py) * (xa - px)) / area;
            const wc = 1 - wa - wb;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            if (section && wa * C[a]! + wb * C[b]! + wc * C[c]! > cutAt) continue;
            const z = wa * Z[a]! + wb * Z[b]! + wc * Z[c]!;
            const i = y * W + x;
            if (z <= depth[i]!) continue;
            depth[i] = z;
            owner[i] = bi;
            let shade: V3 = CUT;
            let k = 1;
            if (!inside) {
              const nx = wa * f.normals[a * 3]! + wb * f.normals[b * 3]! + wc * f.normals[c * 3]!;
              const ny = wa * f.normals[a * 3 + 1]! + wb * f.normals[b * 3 + 1]! + wc * f.normals[c * 3 + 1]!;
              const nz = wa * f.normals[a * 3 + 2]! + wb * f.normals[b * 3 + 2]! + wc * f.normals[c * 3 + 2]!;
              k = 0.5 + 0.55 * Math.max(0, (nx * light[0] + ny * light[1] + nz * light[2]) / (lightLength * (Math.hypot(nx, ny, nz) || 1)));
              shade = base;
            }
            for (let q = 0; q < 3; q++) colour[i * 3 + q] = Math.min(255, shade[q as 0]! * k);
          }
        }
      }
    }
  });

  // Edges, where no face is in front of them.
  const slack = v.reach * 0.004 + 1.2 / scale;
  for (const body of bodies) {
    for (const e of body.edges) {
      for (let i = 0; i + 5 < e.points.length; i += 3) {
        const p: V3 = [e.points[i]!, e.points[i + 1]!, e.points[i + 2]!];
        const q: V3 = [e.points[i + 3]!, e.points[i + 4]!, e.points[i + 5]!];
        const xa = cx + dot(p, right) * scale;
        const ya = cy - dot(p, up) * scale;
        const xb = cx + dot(q, right) * scale;
        const yb = cy - dot(q, up) * scale;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(xb - xa), Math.abs(yb - ya))));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          if (p[axis]! + (q[axis]! - p[axis]!) * t > cutAt) continue;
          const z = dot(p, eye) * (1 - t) + dot(q, eye) * t;
          const x = Math.floor(xa + (xb - xa) * t);
          const y = Math.floor(ya + (yb - ya) * t);
          for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            const j = yy * W + xx;
            if (z < depth[j]! - slack) continue;
            colour[j * 3] = INK[0];
            colour[j * 3 + 1] = INK[1];
            colour[j * 3 + 2] = INK[2];
          }
        }
      }
    }
  }
  return { colour, depth, owner, slack };
}

/** From fine pixels to the pixels of the picture, each the middle of AA x AA. */
export function smaller(colour: Uint8Array, W: number, w: number, h: number, set: (x: number, y: number, c: V3) => void): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      for (let j = 0; j < AA; j++) for (let i = 0; i < AA; i++) for (let q = 0; q < 3; q++) sum[q]! += colour[((y * AA + j) * W + x * AA + i) * 3 + q]!;
      set(x, y, [sum[0]! / (AA * AA), sum[1]! / (AA * AA), sum[2]! / (AA * AA)]);
    }
  }
}

function drawView(canvas: Canvas, ox: number, oy: number, [w, h]: readonly [number, number], view: ViewName, bodies: readonly TessellatedBody[], lo: V3, hi: V3, section: RenderOptions['section'], names: NonNullable<RenderOptions['names']>, colours?: RenderOptions['colours']): void {
  const { right, up, eye } = basis(view);
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i): V3 => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  const span = (d: V3): [number, number] => {
    const v = corners.map((c) => dot(c, d));
    return [Math.min(...v), Math.max(...v)];
  };
  const [r0, r1] = span(right);
  const [u0, u1] = span(up);
  const [e0, e1] = span(eye);
  const top = 22;
  const bottom = 20;
  const W = w * AA;
  const H = (h - top - bottom) * AA;
  const scale = Math.min((W * 0.9) / Math.max(r1 - r0, 1e-6), (H * 0.92) / Math.max(u1 - u0, 1e-6));
  const cx = W / 2 - ((r0 + r1) / 2) * scale;
  const cy = H / 2 + ((u0 + u1) / 2) * scale;
  const { colour, depth, slack } = paint(bodies, { W, H, right, up, eye, scale, cx, cy, reach: e1 - e0 }, (bi) => colours?.[bi] ?? PART_COLOURS[bi % PART_COLOURS.length]!, section);
  smaller(colour, W, w, H / AA, (x, y, c) => canvas.set(ox + x, oy + top + y, c));
  const { label, across } = VIEWS[view];
  if (across && !section) writeNames(canvas, names, { ox, oy: oy + top, w, h: H / AA, eye, at: (p) => [(cx + dot(p, right) * scale) / AA, (cy - dot(p, up) * scale) / AA], depth: (x, y) => depth[Math.floor(y * AA) * W + Math.floor(x * AA)]!, near: slack });
  canvas.text(ox + 8, oy + 7, label, 1, INK);
  if (across) {
    const size = (l: string): string => `${l}=${Number((hi['XYZ'.indexOf(l) as 0]! - lo['XYZ'.indexOf(l) as 0]!).toFixed(2))}`;
    canvas.text(ox + 8, oy + h - 13, `${across[0]} RIGHT ${across[1]} UP   ${size(across[0]!)} ${size(across[1]!)} MM`, 1, INK);
  }
  for (let x = 0; x < w; x++) canvas.set(ox + x, oy + h - 1, [205, 205, 205]);
  for (let y = 0; y < h; y++) canvas.set(ox + w - 1, oy + y, [205, 205, 205]);
}

interface NamedView {
  readonly ox: number;
  readonly oy: number;
  readonly w: number;
  readonly h: number;
  readonly eye: V3;
  readonly at: (p: V3) => [number, number];
  readonly depth: (x: number, y: number) => number;
  readonly near: number;
}

/** Writes the names of the flat faces that look at the eye, each where its face is seen and there is room. The rest is left out. */
function writeNames(canvas: Canvas, names: NonNullable<RenderOptions['names']>, v: NamedView): void {
  const taken: [number, number, number, number][] = [];
  let count = 0;
  for (const f of names) {
    if (count >= 6 || !f.middle || f.name.length > 40) continue;
    const k = 'XYZ'.indexOf(f.looks[1]!) as 0 | 1 | 2;
    const sign = f.looks[0] === '+' ? 1 : -1;
    if (v.eye[k] * sign < 0.99) continue;
    const [mx, my] = v.at(f.middle);
    const [tw, th] = [f.name.length * 6 + 2, 11];
    const free = (x: number, y: number): boolean => {
      if (x < 2 || y < 2 || x + tw > v.w - 2 || y + th > v.h - 2) return false;
      if (taken.some(([a, b, c, d]) => x < c && x + tw > a && y < d && y + th > b)) return false;
      for (let i = 0; i <= 8; i++) for (const j of [0, th / 2, th]) if (Math.abs(v.depth(x + (tw * i) / 8, y + j) - f.at * sign) > v.near) return false;
      return true;
    };
    // The middle first, then rings around it: a hole or a boss may be in the middle.
    let place: [number, number] | null = null;
    for (let r = 0; r <= 120 && !place; r += 8) for (let a = 0; a < (r === 0 ? 1 : 12) && !place; a++) {
      const [x, y] = [mx - tw / 2 + r * Math.cos((a * Math.PI) / 6), my - th / 2 + r * Math.sin((a * Math.PI) / 6)];
      if (free(x, y)) place = [Math.round(x), Math.round(y)];
    }
    if (!place) continue;
    count++;
    const [x, y] = place;
    taken.push([x, y, x + tw, y + th]);
    for (let i = 0; i < tw; i++) for (let j = 0; j < th; j++) canvas.set(v.ox + x + i, v.oy + y + j, PAPER);
    canvas.text(v.ox + x + 2, v.oy + y + 2, f.name, 1, INK);
  }
}

/** Draws the bodies from several sides on one sheet, at one scale per view. Null when there is nothing to draw. */
export function drawSheet(bodies: readonly TessellatedBody[], options: RenderOptions = {}): Picture | null {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies) {
    for (const f of b.faces) {
      for (let i = 0; i < f.positions.length; i++) {
        const k = (i % 3) as 0 | 1 | 2;
        lo[k] = Math.min(lo[k], f.positions[i]!);
        hi[k] = Math.max(hi[k], f.positions[i]!);
      }
    }
  }
  if (!Number.isFinite(lo[0])) return null;
  const views = options.views && options.views.length > 0 ? options.views : DEFAULT_VIEWS;
  const tile = options.tile ?? (views.length === 1 ? ([720, 600] as const) : ([420, 360] as const));
  const columns = Math.min(3, views.length === 4 ? 2 : views.length);
  const canvas = new Canvas(tile[0] * columns, tile[1] * Math.ceil(views.length / columns));
  views.forEach((v, i) => drawView(canvas, (i % columns) * tile[0], Math.floor(i / columns) * tile[1], tile, v, bodies, lo, hi, options.section, options.names ?? [], options.colours));
  return { width: canvas.width, height: canvas.height, rgb: canvas.rgb };
}

export async function renderPng(bodies: readonly TessellatedBody[], options: RenderOptions = {}): Promise<Uint8Array | null> {
  const p = drawSheet(bodies, options);
  return p && encodePng(p.width, p.height, p.rgb);
}
