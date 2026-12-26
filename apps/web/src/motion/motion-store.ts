// Where the moving parts stand in the view: the setting of each joint, and the one that plays. It changes only the picture. The model
// and its file always hold the parts as they are drawn.

import type { Contact } from '@cad/engine/resting';
import { createStore } from 'zustand/vanilla';
import { arranged, spread, type FitStep } from '@cad/engine/exploded';
import { bentCables, followed, NOTHING_MOVES, posesOf, put, type Drive, type Mechanism, type Pose } from '@cad/engine/moving';

export interface MotionState {
  readonly mechanism: Mechanism;
  /** Drive id to its setting, in radians or mm. Not listed: as drawn. */
  readonly values: Readonly<Record<string, number>>;
  readonly playing: string | null;
  /** How far the parts are drawn apart, 0 to 1. */
  readonly apart: number;
  /** The way each part comes out. Null until it is asked for. */
  readonly steps: readonly FitStep[] | null;
  /** The parts that have a place of their own in the exploded view, given by hand: how far from where they are drawn (mm). */
  readonly byHand: ReadonlyMap<string, readonly [number, number, number]>;
  /** The guide was asked for on the part bar. */
  /** The mechanism as it was built, before the places of what rests on a cam were measured. */
  readonly built: Mechanism;
  readonly guideAsked: boolean;
  /** The bar is folded away, for a free view. */
  readonly folded: boolean;
}

export const askGuide = (): void => motionStore.setState({ guideAsked: true });

export const motionStore = createStore<MotionState>()(() => ({ mechanism: NOTHING_MOVES, built: NOTHING_MOVES, values: {}, playing: null, apart: 0, steps: null, byHand: new Map(), guideAsked: false, folded: false }));

/** A new build: the parts stand as drawn again. */
export function setMechanism(mechanism: Mechanism): void {
  if (mechanism !== motionStore.getState().built) motionStore.setState({ mechanism, built: mechanism, values: {}, playing: null, byHand: mechanism.byHand ?? new Map() });
}

/** Where the parts lie that rest on others: this comes a moment after the build it belongs to. */
export function setContacts(of: Mechanism, contacts: readonly Contact[]): void {
  motionStore.setState((s) => (s.built === of ? { mechanism: { ...of, contacts } } : s));
}

export function setApart(apart: number): void {
  motionStore.setState({ apart });
}

/** One part at another place in the exploded view. It is only shown: the program is what keeps it. */
export function placeByHand(body: string, by: readonly [number, number, number]): void {
  motionStore.setState((s) => ({ byHand: new Map([...s.byHand, [body, by]]) }));
}

/** Back to the places the program gives, after a change of it was refused. */
export function forgetByHand(): void {
  motionStore.setState((s) => ({ byHand: s.mechanism.byHand ?? new Map() }));
}

/** The parts are other parts now: what was known of taking them apart is out of date. */
export function forgetSteps(): void {
  motionStore.setState({ apart: 0, steps: null });
}

export function setDrive(id: string, value: number): void {
  motionStore.setState((s) => ({ values: { ...s.values, [id]: value }, playing: null }));
}

export function resetMotion(): void {
  motionStore.setState({ values: {}, playing: null, apart: 0 });
}

export function togglePlay(id: string): void {
  motionStore.setState((s) => ({ playing: s.playing === id ? null : id }));
}

const FULL_TURN = 2 * Math.PI;
export const turnsRound = (d: Drive): boolean => d.unit === 'angle' && !d.ends && d.to - d.from >= FULL_TURN - 1e-9;

/** Seconds from one end to the other, or once round. */
const TRAVEL_S = 3;

/** Where a playing drive stands after `t` seconds: round and round, or to and fro, from the setting it began at. */
export function playedValue(d: Drive, began: number, t: number): number {
  const range = d.to - d.from;
  const start = (began - d.from) / range;
  const way = start + t / TRAVEL_S;
  if (turnsRound(d)) return d.from + (way % 1) * range;
  const k = way % 2;
  return d.from + (k <= 1 ? k : 2 - k) * range;
}

/** One frame of the playing drive. */
export function playTo(value: number): void {
  motionStore.setState((s) => (s.playing === null ? s : { values: { ...s.values, [s.playing]: value } }));
}

export function posesNow(s: MotionState): ReadonlyMap<string, Pose> {
  const moved: ReadonlyMap<string, Pose> = Object.values(s.values).every((v) => v === 0) ? new Map() : posesOf(s.mechanism, new Map(Object.entries(s.values)));
  if (s.apart === 0 || !s.steps) return moved;
  // First each part goes to its setting, then away from the others.
  const away = spread(arranged(s.steps, s.byHand), s.apart);
  return new Map([...new Set([...moved.keys(), ...away.keys()])].map((id) => {
    const [m, a] = [moved.get(id), away.get(id)];
    return [id, m && a ? followed(m, a) : (m ?? a)!];
  }));
}

/** The cables that a joint bends, as places along each. Drawn apart, they go up with their own part. */
export function bendsNow(s: MotionState): ReturnType<typeof bentCables> {
  if (!s.mechanism.cables || Object.values(s.values).every((v) => v === 0)) return new Map();
  const bent = bentCables(s.mechanism, posesOf(s.mechanism, new Map(Object.entries(s.values))));
  if (s.apart === 0 || !s.steps) return bent;
  const away = spread(arranged(s.steps, s.byHand), s.apart);
  return new Map([...bent].map(([id, c]) => {
    const a = away.get(id);
    return [id, a ? { ...c, way: c.way.map((p) => put(a, p)) } : c];
  }));
}

export function settingText(d: Drive, value: number): string {
  return d.unit === 'angle' ? `${Math.round((value * 180) / Math.PI) + 0}°` : `${Number(value.toFixed(1)) + 0} mm`;
}
