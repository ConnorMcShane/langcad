// A part that rests on another one and is pushed by it: a fish on a cam, a lever on a drum with pins. The part slides or turns on a joint
// of its own, and lies where it first touches the other. That place is measured on the built shapes, once for every small step of the
// joint that moves the other part. The view then only looks it up.

import { acrossOf } from './exploded';
import { back, followed, posesOf, put, AT_REST, type Drive, type Line, type Mechanism, type Pose } from './moving';
import { Solid, type V3 } from './solid';
import { together } from './stays-on';

/** What rests, as the program says it. `drive` is the joint of its own that it goes along. */
export interface Resting {
  readonly id: string;
  readonly body: string;
  readonly on: string;
  readonly drive: Drive;
}

/** Where it lies, for even steps of the joint that leads. */
export interface Contact {
  readonly drive: Drive;
  readonly body: string;
  readonly on: string;
  readonly lead: string;
  readonly from: number;
  readonly step: number;
  readonly values: readonly number[];
  /** Its own joint ends before the other part lets go of it: the two run into each other. */
  readonly stopped?: true;
  /** Its own joint ends before it is down on the other part: for which share of the way it hangs in the air, and the range that would follow all the way. */
  readonly hangs?: { readonly share: number; readonly from: number; readonly to: number };
  /** The setting where it is lifted so fast that the other part jams, and how far it would have to jump (mm). */
  readonly jams?: { readonly at: number; readonly by: number };
}

const LINES = 40;
const DEGREE = Math.PI / 180;
/** A lift of more than this in one step of two degrees is a wall and no slope (mm). */
const JUMP = 2;
/** A bent shape is drawn with straight pieces no longer than this (mm). */
const PIECE = 2;

/** Where a contact puts its part when the joint that leads stands at a value. */
export function restingAt(c: Contact, lead: number): number {
  const at = Math.min(c.values.length - 1, Math.max(0, (lead - c.from) / c.step));
  const i = Math.min(c.values.length - 2, Math.floor(at));
  return c.values[i]! + (c.values[i + 1]! - c.values[i]!) * (at - i);
}

/** Turns places so that the third number is how far they are along the joint: mm for a slider, and the angle for a hinge. */
function along(line: Line, turns: boolean, middle: V3): (p: V3) => V3 {
  const [u, v] = acrossOf(line.dir);
  const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (!turns) return (p) => [dot(u, p), dot(v, p), dot(line.dir, p)];
  const less = (p: V3): V3 => [p[0] - line.point[0], p[1] - line.point[1], p[2] - line.point[2]];
  const hand = dot([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], line.dir) < 0 ? -1 : 1;
  const angle = (p: V3): number => hand * Math.atan2(dot(v, less(p)), dot(u, less(p)));
  const start = angle(middle);
  // The part itself is in the middle, and the cut is on the other side of the axis.
  const round = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  return (p) => { const w = less(p); return [Math.hypot(dot(u, w), dot(v, w)), dot(line.dir, w), round(angle(p) - start)]; };
}

/** The mechanism with the places of all parts that rest on others. What never touches is told as a joint that does nothing. */
export function withContacts(m: Mechanism, solids: ReadonlyMap<string, Solid>): Mechanism {
  let out = m;
  for (const r of m.rests ?? []) {
    const lost = (why: string): void => { out = { ...out, lost: [...out.lost, { id: r.id, span: r.span, why }] }; };
    const joint = m.joints.find((j) => j.id === r.drive.id);
    const [own, other] = [[...together(m, r.body, '')], [...together(m, r.on, '')]].map((ids) => ids.flatMap((id) => solids.get(id) ?? []));
    if ((joint?.kind !== 'hinge' && joint?.kind !== 'slider') || own!.length === 0 || other!.length === 0) continue;
    /** The other part as it is seen from what carries this one. */
    const seen = (lead: Drive, value: number): Pose => {
      const poses = posesOf(out, new Map([[lead.id, value]]));
      return followed(poses.get(r.on) ?? AT_REST, back((joint.on === undefined ? undefined : poses.get(joint.on)) ?? AT_REST));
    };
    const rest = AT_REST;
    const lead = m.drives.find((d) => [0.13, 0.37].some((k) => seen(d, d.from + k * (d.to - d.from)).some((x, i) => Math.abs(x - rest[i]!) > 1e-6)));
    if (!lead) {
      lost(`nothing moves '${r.on}', so '${r.body}' only lies on it. Give '${r.on}' a hinge or a slider`);
      continue;
    }
    const turns = joint.kind === 'hinge';
    const middle = [0, 1, 2].map((k) => (Math.min(...own!.map((s) => s.min[k]!)) + Math.max(...own!.map((s) => s.max[k]!))) / 2) as unknown as V3;
    const flat = along(joint.line, turns, middle);
    const shape = (s: Solid, to: (p: V3) => V3): Solid => (turns ? s.moved(to).narrow(Math.PI) : s.moved(to));
    const mine = own!.map((s) => shape(turns ? s.split(PIECE) : s, flat));
    const theirs = turns ? other!.map((s) => s.split(PIECE)) : other!;
    /** How far it is up to the other part and down to it: how far this part must go so that they touch, from below and from above. */
    const reach = (pose: Pose): { readonly up: number; readonly down: number } => {
      let [up, down] = [-Infinity, Infinity];
      for (const s of theirs) {
        const b = shape(s, (p) => flat(put(pose, p)));
        for (const a of mine) {
          const [lo, hi] = [[0, 1].map((k) => Math.max(a.min[k]!, b.min[k]!)), [0, 1].map((k) => Math.min(a.max[k]!, b.max[k]!))];
          if (lo.some((x, k) => hi[k]! - x < 0.05)) continue;
          const near = b.over(lo, hi, 0.1);
          for (let i = 0; i < LINES; i++) for (let j = 0; j < LINES; j++) {
            const [x, y] = [lo[0]! + ((i + 0.5) / LINES) * (hi[0]! - lo[0]!), lo[1]! + ((j + 0.5) / LINES) * (hi[1]! - lo[1]!)];
            const p = a.crossings(x, y);
            const q = p.length > 0 ? near.crossings(x, y) : p;
            if (q.length === 0) continue;
            up = Math.max(up, q.at(-1)! - p[0]!);
            down = Math.min(down, q[0]! - p.at(-1)!);
          }
        }
      }
      return { up, down };
    };
    const n = lead.unit === 'angle' ? Math.min(360, Math.max(8, Math.ceil((lead.to - lead.from) / (2 * DEGREE)))) : 160;
    const step = (lead.to - lead.from) / n;
    const all = Array.from({ length: n + 1 }, (_, i) => reach(seen(lead, lead.from + i * step)));
    if (all.every((x) => x.up === -Infinity)) {
      lost(`'${r.body}' and '${r.on}' never touch: '${r.body}' does not reach over '${r.on}' in the direction of '${r.drive.id}'`);
      continue;
    }
    // It lies on the side where it is drawn.
    const drawn = reach(seen(lead, 0));
    const above = drawn.up === -Infinity ? all.reduce((s, x) => s + (x.up === -Infinity ? 0 : -x.up - x.down), 0) >= 0 : -drawn.up >= drawn.down;
    const { from, to } = r.drive;
    const want = all.map((x) => (above ? (x.up === -Infinity ? from : x.up) : x.down === Infinity ? to : x.down));
    const play = turns ? 0.02 : 0.3;
    const stopped = want.some((x) => (above ? x > to + play : x < from - play));
    const meets = want.filter((_, i) => all[i]!.up !== -Infinity);
    const hanging = meets.filter((x) => (above ? x < from - play : x > to + play)).length / all.length;
    const values = want.map((x) => Math.min(to, Math.max(from, x)));
    const lifts = values.slice(1).map((x, i) => (above ? x - values[i]! : values[i]! - x));
    const most = Math.max(...lifts);
    const jams = !turns && lead.unit === 'angle' && most > (JUMP * step) / (2 * DEGREE);
    const contact: Contact = { drive: r.drive, body: r.body, on: r.on, lead: lead.id, from: lead.from, step, values, ...(stopped ? { stopped: true as const } : {}), ...(hanging > 0.02 ? { hangs: { share: hanging, from: Math.min(...meets), to: Math.max(...meets) } } : {}), ...(jams ? { jams: { at: lead.from + lifts.indexOf(most) * step, by: most } } : {}) };
    out = { ...out, contacts: [...(out.contacts ?? []), contact] };
  }
  return out;
}
