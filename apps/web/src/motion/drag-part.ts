// Dragging a part in the view. Apart, it gets another place in the exploded view. Together, the joint that moves it is set so that the place that was gripped stays under the pointer.

import { arranged } from '@cad/engine/exploded';
import { AT_REST, put, type Drive, type Mechanism } from '@cad/engine/moving';
import { motionStore, placeByHand, posesNow, setDrive, turnsRound, type MotionState } from './motion-store';

type P3 = readonly [number, number, number];
type Project = (p: P3) => { readonly x: number; readonly y: number };

/** The joint to set when this part is pulled: its own, or the one of the part or gear that carries it. */
export function driveOf(m: Mechanism, body: string): Drive | null {
  let at: string | undefined = body;
  for (let left = m.joints.length + 1; at !== undefined && left > 0; left--) {
    const here: string = at;
    // What goes along in a loop, or lies on a cam, is moved by the joint that leads it.
    const leads = m.loops?.follow.find((f) => f.body === here)?.by ?? m.contacts?.find((c) => c.drive.body === here)?.lead;
    const own = m.drives.find((d) => (leads === undefined ? d.body === here : d.id === leads));
    if (own) return own;
    const gears: Mechanism['joints'][number] | undefined = m.joints.find((j) => j.kind === 'gears' && j.body === here);
    const holds: Mechanism['joints'][number] | undefined = m.joints.find((j) => j.kind !== 'gears' && j.body === here);
    at = gears?.kind === 'gears' ? gears.by : holds && 'on' in holds ? holds.on : undefined;
  }
  return null;
}

function within(d: Drive, value: number): number {
  const span = d.to - d.from;
  return turnsRound(d) ? d.from + ((((value - d.from) % span) + span) % span) : Math.min(d.to, Math.max(d.from, value));
}

/** The setting of a joint that brings a place of a body closest to a spot on the screen, found in small steps from where it stands. */
export function settingFor(s: MotionState, d: Drive, body: string, grip: P3, spot: { readonly x: number; readonly y: number }, project: Project): number {
  const at = (value: number): { readonly x: number; readonly y: number } => project(put(posesNow({ ...s, values: { ...s.values, [d.id]: value } }).get(body) ?? AT_REST, grip));
  const [small, most] = d.unit === 'angle' ? [0.005, 0.35] : [0.05, Math.max(5, (d.to - d.from) / 4)];
  let value = s.values[d.id] ?? 0;
  if (s.mechanism.loops?.leads.some((l) => l.id === d.id) || s.mechanism.contacts?.some((c) => c.lead === d.id)) {
    // At the end of its stroke a slide hardly moves with its crank, so there is no slope to go down: look a little further to both sides.
    const off = (v: number): number => { const p = at(v); return Math.hypot(p.x - spot.x, p.y - spot.y); };
    for (const by of [-0.8, -0.4, -0.2, -0.1, 0.1, 0.2, 0.4, 0.8].map((k) => within(d, value + k * (d.unit === 'angle' ? 1 : most)))) if (off(by) < off(value) - 0.5) value = by;
  }
  for (let i = 0; i < 16; i++) {
    const here = at(value);
    const next = at(value + small);
    const way = [(next.x - here.x) / small, (next.y - here.y) / small] as const;
    const steep = way[0] ** 2 + way[1] ** 2;
    // Seen end on, the part does not move on the screen: leave it.
    if (steep < 1e-6) break;
    const step = ((spot.x - here.x) * way[0] + (spot.y - here.y) * way[1]) / steep;
    const to = within(d, value + Math.min(most, Math.max(-most, step)));
    if (Math.abs(to - value) < small / 20) break;
    value = to;
  }
  return value;
}

const AXES: readonly P3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** The pointer has to go this far (px) before the direction of a pull is settled. */
const SETTLED_PX = 14;

/**
 * Pulls a part of the exploded view along X, Y or Z: the one that points the way the pointer goes. A mouse has two directions and a
 * place has three, so a pull along one line is the only one that cannot be misread.
 */
export function pullApart(s: MotionState, body: string, grip: P3, project: Project): ((x: number, y: number) => P3) | null {
  const step = arranged(s.steps ?? [], s.byHand).find((x) => x.body === body);
  if (!step || s.apart <= 0) return null;
  const shown = put(posesNow(s).get(body) ?? AT_REST, grip);
  const start = project(shown);
  const from = step.offset;
  const along = (k: number, far: number): { readonly x: number; readonly y: number } => project(shown.map((c, i) => c + AXES[k]![i]! * far) as unknown as P3);
  let settled: number | null = null;
  const best = (x: number, y: number): number => {
    const [dx, dy] = [x - start.x, y - start.y];
    const pull = Math.hypot(dx, dy) || 1;
    const seen = AXES.map((_, k) => {
      const [p, q] = [along(k, 0), along(k, 1)];
      return { ax: q.x - p.x, ay: q.y - p.y, long: Math.hypot(q.x - p.x, q.y - p.y) };
    });
    const longest = Math.max(...seen.map((a) => a.long));
    // An axis that is seen nearly end on would send the part far away for a small pull. Of two that look alike, the longer one is meant.
    const fit = seen.map((a) => (a.long < 0.2 * longest ? -1 : Math.abs(dx * a.ax + dy * a.ay) / (a.long * pull) + (0.1 * a.long) / longest));
    return fit.indexOf(Math.max(...fit));
  };
  return (x, y) => {
    const k = settled ?? best(x, y);
    if (settled === null && Math.hypot(x - start.x, y - start.y) >= SETTLED_PX) settled = k;
    let far = 0;
    for (let i = 0; i < 8; i++) {
      const [p, q] = [along(k, far), along(k, far + 0.5)];
      const [ax, ay] = [(q.x - p.x) * 2, (q.y - p.y) * 2];
      far += ((x - p.x) * ax + (y - p.y) * ay) / (ax * ax + ay * ay);
    }
    // The view may be only part of the way apart; the place is kept for all the way.
    return from.map((c, i) => (i === k ? Math.round(c + far / s.apart) : Math.round(c))) as unknown as P3;
  };
}

/**
 * Takes hold of a part. Gives back what follows the pointer, or null for a part that cannot move. `keep` gets the new place of a part
 * in the exploded view when it is let go.
 */
export function gripPart(body: string, grip: P3, project: Project, keep: (body: string, by: P3) => void = () => undefined): ((x: number, y: number, done?: boolean) => void) | null {
  const now = motionStore.getState();
  if (now.apart > 0) {
    const pull = pullApart(now, body, grip, project);
    return pull && ((x, y, done) => {
      const by = pull(x, y);
      placeByHand(body, by);
      if (done) keep(body, by);
    });
  }
  const drive = driveOf(motionStore.getState().mechanism, body);
  if (!drive) return null;
  return (x, y) => setDrive(drive.id, settingFor(motionStore.getState(), drive, body, grip, { x, y }, project));
}
