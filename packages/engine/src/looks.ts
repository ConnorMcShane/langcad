// The colour and the material each body is seen in: what the program says of it, or of the body it is a copy of.
import { compileProgram, createsBody, MATERIALS, rgbOf, type Compiled } from '@cad/document';
import type { V3 } from './solid';

export interface SeenAs {
  readonly material?: string;
  /** As '#rrggbb': the colour that was given, or the one the material has by itself. */
  readonly color?: string;
  /** What it is, for a part that is drawn and not made. */
  readonly bought?: string;
}

/** What the small bought parts are made of. In a program that gives looks, they have the colour of their metal. */
export const FASTENERS: Readonly<Record<string, string>> = { screw: 'steel', nut: 'steel', washer: 'steel', insert: 'brass' };

export function looksOf(compiled: Pick<Compiled, 'document' | 'looks'>): ReadonlyMap<string, SeenAs> {
  const out = new Map<string, SeenAs>();
  if (compiled.looks.size === 0) return out;
  // In the order of the program, so a copy of a copy finds the look of the first.
  for (const f of compiled.document.features) {
    const metal = f.kind === 'standardPart' ? FASTENERS[f.part] : undefined;
    if (metal) out.set(f.id, { material: metal, color: MATERIALS[metal]!.color! });
    if (!createsBody(f)) continue;
    const own = compiled.looks.get(f.id);
    const from = 'target' in f && typeof f.target === 'string' ? out.get(f.target) : out.get(f.id);
    const material = own?.material ?? from?.material;
    const color = own?.color ?? (own?.material ? MATERIALS[own.material]?.color : undefined) ?? from?.color;
    const bought = own?.bought ?? from?.bought;
    if (material !== undefined || color !== undefined || bought !== undefined) out.set(f.id, { ...(bought ? { bought } : {}), ...(material ? { material } : {}), ...(color ? { color } : {}) });
  }
  return out;
}

/** The looks of a program text. Nothing when it has none, or cannot be read. */
export function looksIn(source: string): ReadonlyMap<string, SeenAs> {
  try {
    return /\blook\(/.test(source) ? looksOf(compileProgram(source)) : new Map();
  } catch {
    return new Map();
  }
}

/** The colours for the renderer, by body. */
export const paintOf = (looks: ReadonlyMap<string, SeenAs>): ReadonlyMap<string, V3> =>
  new Map([...looks].flatMap(([id, l]) => (l.color ? [[id, rgbOf(l.color)] as const] : [])));

/** The colours the program gives, in the order the bodies are drawn. */
export function coloursOf(built: { readonly compiled: Pick<Compiled, 'document' | 'looks'>; readonly meshes: ReadonlyMap<string, unknown> }): readonly (V3 | undefined)[] {
  const paint = paintOf(looksOf(built.compiled));
  return [...built.meshes.keys()].map((id) => paint.get(id));
}
