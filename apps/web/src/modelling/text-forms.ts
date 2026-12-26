// Words on a flat face that is clicked (the Text dialog). The window makes two steps at once: a sketch on the face with the words in
// its middle, and an extrude that raises the letters or cuts them in. Both are ordinary steps, to be changed later like any other.

import { ANGLE, LENGTH, frameOnFace, materialRegions, regionsOf, textContours, type ExtrudeFeature, type Feature, type Id, type SketchFeature, type TextShape, type TopoRef } from '@cad/document';
import { checkScalar, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors, type Pick } from './feature-forms';
import { pointsOf } from './standard-part-forms';

type FaceMesh = Parameters<typeof pointsOf>[1];

export interface TextDraft {
  readonly kind: 'text';
  readonly name: string;
  readonly words: string;
  readonly how: 'join' | 'cut';
  /** Of a capital. Empty: as large as looks well on the face. */
  readonly height: string;
  readonly depth: string;
  /** From the middle of the face, as you read it. */
  readonly right: string;
  readonly up: string;
  readonly turn: string;
}

export function defaultTextDraft(name: string): TextDraft {
  return { kind: 'text', name, words: '', how: 'join', height: '', depth: '1 mm', right: '0 mm', up: '0 mm', turn: '0 deg' };
}

/** A flat face as its sketch sees it: the middle of its outline, and its size. */
export interface Flat {
  readonly body: Id;
  readonly face: TopoRef;
  readonly middle: { readonly x: number; readonly y: number };
  readonly wide: number;
  readonly high: number;
}

const MAX_WORDS = 200;
const FONT = 'Helvetiker';
const clean = (x: number): number => Number(x.toFixed(4)) + 0;

export function flatOfPick(pick: Pick, ctx: BuildContext, mesh: FaceMesh): Flat | null {
  const face = ctx.refOf(pick, 'face');
  const f = face?.fingerprint;
  const points = pointsOf(pick, mesh);
  if (!face || f?.geom !== 'plane' || !f.axis || points.length === 0) return null;
  const { origin, xDir: x, normal: n } = frameOnFace(f.centroid, f.axis);
  const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  const along = (way: readonly number[]): readonly [number, number] => {
    const all = points.map((p) => [0, 1, 2].reduce((sum, i) => sum + (p[i]! - origin[i]!) * way[i]!, 0));
    return [Math.min(...all), Math.max(...all)];
  };
  const [[left, right], [low, high]] = [along(x), along(y)];
  return { body: pick.bodyId, face, middle: { x: (left + right) / 2, y: (low + high) / 2 }, wide: right - left, high: high - low };
}

const shape = (value: string, height: number, rotation = 0): TextShape => ({ value, height, font: FONT, rotation, align: 'center' });

/** The ink of a line of text that has its middle at 0, on its baseline. */
function inkOf(value: string, height: number): { readonly wide: number; readonly low: number; readonly high: number } {
  const all = textContours(shape(value, height), { x: 0, y: 0 }).flat();
  if (all.length === 0) return { wide: 0, low: 0, high: 0 };
  const [xs, ys] = [all.map((p) => p.x), all.map((p) => p.y)];
  return { wide: Math.max(...xs) - Math.min(...xs), low: Math.min(...ys), high: Math.max(...ys) };
}

/** The numbers of the fields, or what is wrong with them. */
function read(d: TextDraft, env: BuildContext['env']) {
  const errors: FieldErrors = {};
  const value = (text: string, dim: typeof LENGTH, field: 'depth' | 'size' | 'offset' | 'distance2' | 'angle', positive: boolean) => {
    const c = checkScalar(text, dim, env);
    if (!c.ok) errors[field] = c.message;
    else if (positive && c.value <= 0) errors[field] = 'This must be more than 0 mm.';
    return c.ok ? c : { value: 0, expr: '0 mm' };
  };
  return {
    errors,
    depth: value(d.depth, LENGTH, 'depth', true),
    height: d.height.trim() === '' ? undefined : value(d.height, LENGTH, 'size', true).value,
    right: value(d.right, LENGTH, 'offset', false).value,
    up: value(d.up, LENGTH, 'distance2', false).value,
    turn: value(d.turn, ANGLE, 'angle', false).value,
  };
}

/** How high the capitals are when no height is given: the words keep a tenth of the face free on every side, and stay under 20 mm. */
export function sizeOnFace(d: TextDraft, flat: Flat | null | undefined, env: BuildContext['env']): number | undefined {
  const value = d.words.trim();
  if (!flat || value === '') return undefined;
  const { turn } = read(d, env);
  const ink = inkOf(value, 1);
  const [w, h] = [ink.wide, ink.high - ink.low];
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  if (w * c + h * s <= 0) return undefined;
  const most = Math.min((0.8 * flat.wide) / (w * c + h * s), (0.8 * flat.high) / (w * s + h * c), 20);
  const step = most >= 2 ? 0.5 : 0.1;
  return clean(Math.max(Math.floor(most / step + 1e-9) * step, 0.1));
}

/** The sketch with the words, on the face. */
function sketchOf(d: TextDraft, flat: Flat, ctx: BuildContext): SketchFeature | null {
  const { errors, height, right, up, turn } = read(d, ctx.env);
  const value = d.words.trim();
  const size = height ?? sizeOnFace(d, flat, ctx.env);
  if (Object.keys(errors).length > 0 || value === '' || size === undefined) return null;
  // The middle of the letters lies in the middle of the face, not their baseline.
  const ink = inkOf(value, size);
  const sink = (ink.low + ink.high) / 2;
  const [x, y] = [clean(flat.middle.x + right + Math.sin(turn) * sink), clean(flat.middle.y + up - Math.cos(turn) * sink)];
  return {
    id: `${ctx.featureId}_words`, name: `${d.name.trim()} words`, suppressed: false, kind: 'sketch',
    plane: { kind: 'face', target: flat.body, face: flat.face },
    entities: [{ id: 'at', kind: 'point', x, y }],
    constraints: [{ id: 'k1', enabled: true, constraint: { kind: 'fixed', point: { entity: 'at', point: 'self' }, at: { x: { expr: `${x} mm` }, y: { expr: `${y} mm` } } } }],
    extraEntities: [{ id: 'words', kind: 'text', anchor: 'at', ...shape(value, size, turn), align: 'center' }],
  };
}

/** The step that goes in before the letters. */
export function wordsFor(d: TextDraft, flat: Flat | null | undefined, ctx: BuildContext): Feature[] {
  const sketch = flat ? sketchOf(d, flat, ctx) : null;
  return sketch ? [sketch] : [];
}

export function buildText(d: TextDraft, flat: Flat | null | undefined, ctx: BuildContext): BuildResult<ExtrudeFeature> {
  const { errors, depth } = read(d, ctx.env);
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  if (flat === undefined) errors.faces = 'Click the flat face that the words go on.';
  else if (flat === null) errors.faces = 'That face is not flat. Click a flat one.';
  if (d.words.trim() === '') errors.subject = 'Type the words.';
  else if (d.words.trim().length > MAX_WORDS) errors.subject = `This is too long: ${MAX_WORDS} letters at most.`;
  if (Object.keys(errors).length > 0 || !flat) return fail(errors);
  const sketch = sketchOf(d, flat, ctx);
  const regions = sketch ? materialRegions(regionsOf(sketch)?.regions ?? []) : [];
  if (!sketch || regions.length === 0) return fail({ subject: 'There is nothing to draw in these words.' });
  return {
    ok: true,
    feature: {
      id: ctx.featureId, name: d.name.trim(), kind: 'extrude', suppressed: false,
      profiles: regions.map((r) => ({ sketchId: sketch.id, outer: [...r.outer.entities], holes: r.holes.map((h) => [...h.entities]) })),
      // The face looks out of the part: letters stand on it, or go the other way, into it.
      direction: { kind: 'oneSide', flip: d.how === 'cut' }, extent: { kind: 'blind', distance: { expr: depth.expr } }, operation: d.how, target: flat.body,
    },
  };
}
