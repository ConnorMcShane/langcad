// Dragging a part in the view: the joint that moves it is set so that the place that was gripped stays under the pointer.

import { AT_REST, put, type Drive, type Mechanism } from '@cad/engine/moving';
import { motionStore, posesNow, setDrive, turnsRound, type MotionState } from './motion-store';

type P3 = readonly [number, number, number];
type Project = (p: P3) => { readonly x: number; readonly y: number };

/** The joint to set when this part is pulled: its own, or the one of the part or gear that carries it. */
export function driveOf(m: Mechanism, body: string): Drive | null {
  let at: string | undefined = body;
  for (let left = m.joints.length + 1; at !== undefined && left > 0; left--) {
    const here: string = at;
    const own = m.drives.find((d) => d.body === here);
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

/** Takes hold of a part. Gives back what follows the pointer, or null for a part that cannot move. */
export function gripPart(body: string, grip: P3, project: Project): ((x: number, y: number) => void) | null {
  const drive = driveOf(motionStore.getState().mechanism, body);
  if (!drive) return null;
  return (x, y) => setDrive(drive.id, settingFor(motionStore.getState(), drive, body, grip, { x, y }, project));
}
