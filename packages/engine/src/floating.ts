// A bought part that hangs in the air: it touches no other part, and it does not stand on the table. It builds, and from outside, or in a closed
// room, nobody sees it. A board that is meant to lie on posts looks like this when the posts were forgotten.

import type { Compiled, Diag } from '@cad/document';
import { touches, type PartHint } from './exploded';
import type { Solid } from './solid';

/** This close to the lowest point of all, it stands on the table (mm). */
const STANDS = 1;
/** A screen may lie on the back of its panel with a rim of a few tenths of a mm. This fine it is seen. */
const FINE = 128;

/**
 * `solids` are all the parts. Named are only boards, controls and other parts of the library: a lid may be drawn above its box on purpose, a
 * hinge may wait for a pin that is bought, and motors and screws have remarks of their own. A cable holds nothing.
 */
export function floating(compiled: Compiled, solids: ReadonlyMap<string, Solid>, hints: ReadonlyMap<string, PartHint>): Diag[] {
  const parts = [...solids].filter(([id]) => !hints.get(id)?.bends);
  if (parts.length < 2) return [];
  const table = Math.min(...parts.map(([, s]) => s.min[2]));
  const named = new Set(compiled.document.features.flatMap((f) => (f.kind === 'standardPart' && f.part === 'part' ? [f.id] : [])));
  return parts.flatMap(([id, s]): Diag[] => {
    if (!named.has(id) || s.min[2] - table <= STANDS) return [];
    const others = parts.filter(([other]) => other !== id).map(([, o]) => o);
    if (others.some((o) => touches(s, o)) || others.some((o) => touches(s, o, FINE))) return [];
    return [{
      severity: 'warning', code: 'IN_THE_AIR', span: compiled.steps.get(id)?.span ?? { start: 0, end: 0 },
      message: `'${id}' hangs in the air: no other part lies against it (it goes from z ${Number(s.min[2].toFixed(2)) + 0} to ${Number(s.max[2].toFixed(2)) + 0})`,
      hint: 'Move it onto the part that carries it, or draw what is missing between them: posts under a board, a shelf, a bracket.',
    }];
  });
}
