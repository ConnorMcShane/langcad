// The printer of the person, as the assistant hears of it: its name, its largest part and the filament that is in it. The report of a
// build names each part to print that is too large for it, whichever way it is laid. Without a printer nothing is said.

import { MATERIALS, type TessellatedBody } from '@cad/document';
import type { Built } from './build';
import { looksOf } from './looks';

export interface Printer {
  readonly name: string;
  /** The largest part it prints (mm). */
  readonly bed: { readonly x: number; readonly y: number; readonly z: number };
  /** A material of the language, such as pla. */
  readonly filament: string;
}

const size = (p: Printer): string => `${p.bed.x} x ${p.bed.y} x ${p.bed.z} mm`;

/** For the instructions of a model: what to design for when the request says nothing else. */
export function aboutPrinter(p: Printer): string {
  return `The person prints on: ${p.name}, parts up to ${size(p)}, with ${MATERIALS[p.filament]?.label ?? p.filament}. Unless the request says otherwise, print in that (\`look(part, material: ${p.filament})\`), and split a part that is larger than that into parts that are screwed or pinned together.`;
}

/** True when a part fits on the plate with one of its axes up, turned flat on the plate as it needs. */
export function fitsPrinter(meshes: TessellatedBody, bed: Printer['bed']): boolean {
  const points: [number, number, number][] = [];
  for (const f of meshes.faces) for (let i = 0; i + 2 < f.positions.length; i += 3) points.push([f.positions[i]!, f.positions[i + 1]!, f.positions[i + 2]!]);
  if (points.length === 0) return true;
  const across = (of: (p: readonly number[]) => number): number => {
    let [low, high] = [Infinity, -Infinity];
    for (const p of points) {
      const x = of(p);
      if (x < low) low = x;
      if (x > high) high = x;
    }
    return high - low;
  };
  return [2, 0, 1].some((up) => {
    if (across((p) => p[up]!) > bed.z + CLOSE) return false;
    const [a, b] = [0, 1, 2].filter((k) => k !== up) as [number, number];
    for (let deg = 0; deg < 180; deg += 1) {
      const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      if (across((p) => c * p[a]! - s * p[b]!) <= bed.x + CLOSE && across((p) => s * p[a]! + c * p[b]!) <= bed.y + CLOSE) return true;
    }
    return false;
  });
}
const CLOSE = 1e-3;

/** The parts to print that are too large for the printer, in one line for the report; empty when all fit. */
export function tooLarge({ compiled, report, meshes }: Pick<Built, 'compiled' | 'report' | 'meshes'>, printer: Printer): string {
  const bought = new Set([
    ...report.parts.filter((p) => p.get === 'buy').flatMap((p) => p.bodies.map((b) => b.id)),
    ...compiled.document.features.filter((f) => f.kind === 'standardPart' || f.kind === 'cable').map((f) => f.id),
  ]);
  const looks = looksOf(compiled);
  // Plywood and steel are not printed.
  const printed = (id: string): boolean => MATERIALS[looks.get(id)?.material ?? printer.filament]?.printed === true;
  const large = report.bodies.filter((b) => b.visible && !bought.has(b.id) && printed(b.id) && meshes.has(b.id) && !fitsPrinter(meshes.get(b.id)!, printer.bed));
  if (large.length === 0) return '';
  const names = large.map((b) => `'${b.id}' (${[0, 1, 2].map((k) => Number((b.max[k]! - b.min[k]!).toFixed(1))).join(' x ')} mm)`);
  return `TOO LARGE TO PRINT: ${names.join(', ')} ${large.length === 1 ? 'does' : 'do'} not fit on the ${printer.name}, ${size(printer)}, in any direction. If the size was asked for, split the part and join the pieces with screws or pins, or tell the person. Else make it smaller.`;
}
