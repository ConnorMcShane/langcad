// Gears whose axes go round: the planets of a gearbox, which sit on a carrier and roll inside a ring. Teeth only know how the two gears turn
// as seen from the carrier, so its own turn has to be added. When the ring stands still, the carrier is not free: it follows the sun.

import type { Placed } from './moving';

type Gears = Extract<Placed, { kind: 'gears' }>;
type Hinge = Extract<Placed, { kind: 'hinge' | 'slider' }>;

export function withPlanets(placed: readonly Placed[], sameLine: (a: Hinge['line'], b: Hinge['line']) => boolean): { readonly placed: Placed[]; readonly lost: readonly { readonly id: string; readonly why: string }[] } {
  const holds = new Map(placed.flatMap((j) => (j.kind === 'gears' ? [] : [[j.body, j] as const])));
  const root = (body: string, seen: readonly string[] = []): string => {
    const h = holds.get(body);
    return h?.kind === 'fixed' && !seen.includes(body) ? root(h.on, [...seen, body]) : body;
  };
  const hinge = (body: string): Hinge | undefined => {
    const h = holds.get(root(body));
    return h?.kind === 'hinge' ? h : undefined;
  };
  /** What a gear sits on, when that turns about the axis of the gear it runs with. */
  const carrier = (gear: string, about: Hinge['line']): Hinge | undefined => {
    const on = hinge(gear)?.on;
    const c = on === undefined ? undefined : hinge(on);
    return c && sameLine(c.line, about) ? c : undefined;
  };
  const gears = placed.filter((j): j is Gears => j.kind === 'gears' && j.teeth !== undefined);
  const lost: { id: string; why: string }[] = [];
  /** What stands in the place of a joint. */
  const now = new Map<Gears, Gears | null>();
  const led = new Set<string>();
  for (const j of gears) {
    if (!j.ring) continue;
    const first = j.ring === 'by';
    const [ring, planet, line, own] = first ? [j.by, j.body, j.byLine, j.line] : [j.body, j.by, j.line, j.byLine];
    const [ringTeeth, planetTeeth] = first ? j.teeth! : [j.teeth![1], j.teeth![0]];
    if (hinge(ring)) continue;
    const c = carrier(planet, line);
    if (!c) {
      // A ring that carries something is a housing, and does not turn about its middle by itself.
      const still = holds.has(ring) || placed.some((x) => 'on' in x && x.on !== undefined && root(x.on) === root(ring));
      if (still && !first) {
        now.set(j, null);
        lost.push({ id: j.id, why: `'${ring}' stands still, so '${planet}' can only roll round in it, and for that it has to sit on a carrier that turns: hinge(carrier, on: ${ring}, ...) about the middle of the ring, and hinge(${planet}, on: carrier, ...)` });
      }
      continue;
    }
    const sun = gears.find((s) => !s.ring && root(s.by) !== c.body && !carrier(s.by, s.line) && carrier(s.body, s.byLine)?.body === c.body);
    const rolls = gears.some((s) => !s.ring && s.body === planet && carrier(planet, s.byLine)?.body === c.body);
    if (sun && !led.has(c.body)) {
      led.add(c.body);
      now.set(j, { id: j.id, kind: 'gears', body: c.body, by: sun.by, ratio: -sun.teeth![0] / (sun.teeth![0] + ringTeeth), line: c.line, byLine: sun.byLine, meshes: [planet, ring] });
    } else if (rolls) now.set(j, null);
    // Nothing else turns this planet: it rolls in the ring as its carrier goes round.
    else now.set(j, { id: j.id, kind: 'gears', body: planet, by: c.body, ratio: ringTeeth / planetTeeth, line: own, byLine: c.line, meshes: [planet, ring] });
  }
  const driven = new Set<string>();
  const out = placed.flatMap((j): Placed[] => {
    if (j.kind !== 'gears' || !j.teeth) return [j];
    const other = now.get(j);
    if (other === null) return [];
    if (other) return [other];
    if (driven.has(j.body)) return [];
    driven.add(j.body);
    const [mine, its] = [carrier(j.body, j.byLine), carrier(j.by, j.line)];
    if (mine && !(its && its.body === mine.body) && root(j.by) !== mine.body) return [{ ...j, carry: { by: mine.body, ratio: j.ratio } }];
    if (its && !mine && root(j.body) !== its.body) return [{ ...j, carry: { by: its.body, ratio: 1 } }];
    return [j];
  });
  return { placed: out, lost };
}
