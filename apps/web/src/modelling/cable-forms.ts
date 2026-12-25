// A cable between two faces that are clicked (the Cable dialog, ADR-042). It leaves the middle of each face straight, and finds a way
// from the one to the other with room for its bends. It does not look at what is between them: the check after the build does.

import { cableRoute, EASY_BEND, LENGTH, type CableFeature, type ChannelFeature, type Id } from '@cad/document';
import { checkScalar, fail, nameCheck, type BuildContext, type BuildResult, type FieldErrors, type Pick } from './feature-forms';

type V3 = readonly [number, number, number];

export interface CableDraft {
  readonly kind: 'cable';
  readonly name: string;
  readonly diameter: string;
  /** Empty: three times the diameter. */
  readonly bend: string;
  /** The way of a stored cable. It stays until two faces are clicked. */
  readonly route?: CableFeature['route'];
  /** What its ends are joined to, for the wiring list. Both, or neither. */
  readonly startPin: string;
  readonly endPin: string;
  /** Only for a new cable: the part that gets room for it, and the side from which it is laid in. No side: a round hole. */
  readonly roomIn: Id | '';
  readonly open: NonNullable<ChannelFeature['open']> | '';
}

export function defaultCableDraft(name: string): CableDraft {
  return { kind: 'cable', name, diameter: '3 mm', bend: '', startPin: '', endPin: '', roomIn: '', open: 'Z' };
}

export function draftFromCable(f: CableFeature): CableDraft {
  return { kind: 'cable', name: f.name, diameter: f.diameter.expr, bend: f.bend?.expr ?? '', route: f.route, startPin: f.pins?.[0] ?? '', endPin: f.pins?.[1] ?? '', roomIn: '', open: 'Z' };
}

interface End {
  readonly at: V3;
  readonly out: V3;
}

const add = (p: V3, d: V3, by: number): V3 => [p[0] + d[0] * by, p[1] + d[1] * by, p[2] + d[2] * by];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The two flat faces that count: the last two that were clicked. `odd` when one of them is not flat. */
export function cableEnds(picks: readonly Pick[], refOf: BuildContext['refOf']): { readonly ends: readonly End[]; readonly odd: boolean } {
  const refs = picks.slice(-2).map((p) => refOf(p, 'face')?.fingerprint);
  const ends = refs.flatMap((r) => (r?.geom === 'plane' && r.axis ? [{ at: r.centroid, out: r.axis }] : []));
  return { ends, odd: ends.length < refs.length };
}

/** A way from one face to the other, or null when there is no room for the bends. */
export function wayBetween(a: End, b: End, bend: number): readonly V3[] | null {
  const between: V3 = [b.at[0] - a.at[0], b.at[1] - a.at[1], b.at[2] - a.at[2]];
  const far = Math.hypot(...between);
  if (far < 1e-6) return null;
  const tries: V3[][] = [];
  if (dot(between, a.out) > far * 0.9999 && dot(between, b.out) < -far * 0.9999) tries.push([a.at, b.at]);
  const leads = [1.2, 2, 3, 5].map((k) => k * bend);
  for (const lead of leads) tries.push([a.at, add(a.at, a.out, lead), add(b.at, b.out, lead), b.at]);
  // Faces that look away from each other, or stand too close: round the outside, upwards when that is possible.
  const sides: V3[] = [[0, 0, 1], [0, 1, 0], [1, 0, 0]];
  for (const side of sides.filter((s) => Math.abs(dot(s, a.out)) < 0.5 && Math.abs(dot(s, b.out)) < 0.5)) {
    for (const lead of leads) {
      const [p, q] = [add(a.at, a.out, lead), add(b.at, b.out, lead)];
      const high = Math.max(dot(p, side), dot(q, side)) + 2.5 * bend;
      tries.push([a.at, p, add(p, side, high - dot(p, side)), add(q, side, high - dot(q, side)), q, b.at]);
    }
  }
  return tries.find((way) => !('kind' in cableRoute(way, bend))) ?? null;
}

const mm = (x: number): string => `${Number(x.toFixed(2)) + 0} mm`;

export function buildCable(d: CableDraft, picks: readonly Pick[], ctx: BuildContext): BuildResult<CableFeature> {
  const errors: FieldErrors = {};
  const nm = nameCheck(d.name);
  if (nm) errors.name = nm;
  const diameter = checkScalar(d.diameter, LENGTH, ctx.env);
  if (!diameter.ok) errors.diameter = diameter.message;
  else if (diameter.value <= 0) errors.diameter = 'A cable is thicker than zero.';
  const own = d.bend.trim() !== '';
  const bend = own ? checkScalar(d.bend, LENGTH, ctx.env) : undefined;
  if (bend && !bend.ok) errors.radius = bend.message;
  else if (bend?.ok && diameter.ok && bend.value <= diameter.value / 2) errors.radius = 'The bend must be larger than half the thickness.';
  const pins = [d.startPin.trim(), d.endPin.trim()] as const;
  if (Boolean(pins[0]) !== Boolean(pins[1])) errors.subject = 'Name both ends, or leave both empty.';
  const { ends, odd } = cableEnds(picks, ctx.refOf);
  let route = d.route;
  if (odd) errors.faces = 'One of these faces is not flat. Take it out, and click a flat one.';
  else if (picks.length === 1) errors.faces = 'Now click the flat face where it ends.';
  else if (picks.length === 0 && !route) errors.faces = 'Click the flat face where the cable starts, such as the front of a socket. Then the one where it ends.';
  else if (ends.length === 2 && diameter.ok && !errors.diameter && !errors.radius) {
    const way = wayBetween(ends[0]!, ends[1]!, bend?.ok ? bend.value : diameter.value * EASY_BEND);
    if (way) route = way.map((p) => p.map((x) => ({ expr: mm(x) }))) as unknown as CableFeature['route'];
    else errors.faces = 'There is no room for the bends between these faces. Give a smaller bend, or a thinner cable.';
  }
  if (Object.keys(errors).length > 0 || !route || !diameter.ok) return fail(errors);
  return {
    ok: true,
    feature: {
      id: ctx.featureId, name: d.name.trim(), kind: 'cable', suppressed: ctx.doc.features.find((f) => f.id === ctx.featureId)?.suppressed ?? false,
      route, diameter: { expr: diameter.expr }, ...(bend?.ok ? { bend: { expr: bend.expr } } : {}), ...(pins[0] ? { pins } : {}),
    },
  };
}

/** The step that makes room for a new cable, when that was asked. */
export function roomFor(d: CableDraft, cable: CableFeature): ChannelFeature | undefined {
  if (d.roomIn === '') return undefined;
  return { id: `${cable.id}_room`, name: `${cable.name} room`, kind: 'channel', suppressed: false, target: d.roomIn, cable: { featureId: cable.id }, ...(d.open === '' ? {} : { open: d.open }) };
}
