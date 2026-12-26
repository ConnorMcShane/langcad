// Writes a gear pair, a gear and a rack, a belt drive or a worm drive as lines of the program, and finds the wheels that are in it
// already. A window that draws gears changes the text (ADR-030). The text is what a person would write: sizes on params, the second
// wheel placed by the first with `meets:`, and one gears(...) line that turns them together.
import type { Id } from '../schema/types';
import { parseProgram, quoteName, type Statement } from './syntax';

export type GearKind = 'gears' | 'rack' | 'belt' | 'worm' | 'planets';

/** A gear or a pulley that the program draws, and the part that is made of it. */
export interface DrawnWheel {
  readonly shape: 'gear' | 'pulley';
  /** How another sketch names it: small_sketch.pinion. */
  readonly ref: string;
  readonly body: Id;
  /** As written: the plane of its sketch, how thick it is, and whether it goes the other way. */
  readonly on: string;
  readonly thick: string;
  readonly flip?: string;
}

/** Every length and number is an expression of the language. A bore that is left out is not cut. */
export interface GearChoice {
  readonly kind: GearKind;
  /** The first wheel: one that is there, or a new one that turns about a line along X, Y or Z. */
  readonly first: DrawnWheel | {
    readonly axis: 'X' | 'Y' | 'Z';
    /** Where that line is: its two other coordinates, in the order of X, Y, Z. */
    readonly at: readonly [string, string];
    /** Where the wheel begins along the line. It is `thick` long from there, a worm `long`. */
    readonly start: string;
    readonly teeth: string;
    readonly bore?: string;
    readonly thick: string;
    readonly module: string;
    readonly long: string;
  };
  /** Of the second wheel or the rack. */
  readonly teeth: string;
  readonly bore?: string;
  readonly toward?: string;
  /** How long the belt is. */
  readonly belt?: string;
}

export function drawnWheels(source: string): DrawnWheel[] {
  const steps = parseProgram(source).statements;
  const textOf = (s: { readonly start: number; readonly end: number }): string => source.slice(s.start, s.end);
  const arg = (st: Statement, name: string): string | undefined => {
    const v = st.value.t === 'call' ? st.value.args.find((x) => x.name?.name === name)?.value : undefined;
    return v && textOf(v.span);
  };
  return steps.flatMap((sk): DrawnWheel[] => {
    if (sk.value.t !== 'call' || sk.value.path[0]?.name !== 'sketch' || !sk.name) return [];
    const wheels = (sk.value.block ?? []).flatMap((s) => {
      const shape = s.value.t === 'call' ? s.value.path[0]?.name : undefined;
      return s.name && (shape === 'gear' || shape === 'pulley') ? [{ name: s.name.name, shape } as const] : [];
    });
    const made = steps.find((s) => s.name && s.value.t === 'call' && s.value.path[0]?.name === 'extrude' && !['join', 'cut', 'intersect'].some((x) => arg(s, x)) && s.value.args[0] && !s.value.args[0].name && textOf(s.value.args[0].value.span) === quoteName(sk.name!.name));
    const [on, thick] = [arg(sk, 'on'), made && arg(made, 'distance')];
    // A body turns with one wheel.
    if (wheels.length !== 1 || !made?.name || !on || !thick) return [];
    const flip = arg(made, 'flip');
    return [{ shape: wheels[0]!.shape, ref: `${quoteName(sk.name.name)}.${quoteName(wheels[0]!.name)}`, body: made.name.name, on, thick, ...(flip ? { flip } : {}) }];
  });
}

const WORDS = {
  gears: { first: 'drive_gear', second: 'driven_gear', set: 'gear', teeth: ['drive', 'driven'], joint: 'gear_drive' },
  rack: { first: 'pinion', second: 'rack', set: 'rack', teeth: ['pinion', 'rack'], joint: 'rack_drive' },
  belt: { first: 'drive_pulley', second: 'driven_pulley', set: 'pulley', teeth: ['drive', 'driven'], joint: 'belt_drive' },
  planets: { first: 'sun', second: 'carrier', set: 'planet', teeth: ['sun', 'planet'], joint: 'sun_turn' },
  worm: { first: 'worm', second: 'worm_wheel', set: 'worm', teeth: ['worm', 'wheel'], joint: 'worm_drive' },
} as const;

/** GT2 belts are 6 mm wide. */
export const BELT_WIDE = 6;

const PLANE = { X: 'YZ', Y: 'XZ', Z: 'XY' } as const;
const isZero = (x: string): boolean => /^\(?\s*-?0+(\.0+)?\s*(mm)?\s*\)?$/.test(x);
const whole = (x: string): string => (/^[\w.]+(\s+mm)?$/.test(x.trim()) ? x.trim() : `(${x.trim()})`);

/** The lines, with names that are still free, and the names of what they make. */
export function gearLines(source: string, c: GearChoice): { readonly lines: string; readonly first: Id; readonly second: Id; readonly joint: Id; readonly belt?: Id } {
  const taken = new Set(parseProgram(source).statements.flatMap((s) => (s.name ? [s.name.name] : [])));
  const w = WORDS[c.kind];
  const all = (n: string): string[] => [...(c.kind === 'planets' ? ['ring', 'ring%_sketch', 'ring%_teeth', 'planet%_mesh', 'carrier%_pins', 'carrier%_pins_sketch', 'carrier%_turn', ...[1, 2, 3].flatMap((i) => [`planet%_${i}`, `planet%_${i}_sketch`, `planet%_${i}_turn`, `planet%_${i}_mesh`])].map((x) => (x === 'ring' ? `ring${n}` : x.replace('%', n))) : []), `${w.joint}${n}`, `${w.first}${n}`, `${w.first}${n}_sketch`, `${w.teeth[0]}${n}_teeth`, `${w.second}${n}`, `${w.second}${n}_sketch`, `${w.teeth[1]}${n}_teeth`, `${w.second}${n}_plane`, `${w.set}${n}_plane`, `${w.set}${n}_thick`, `${w.set}${n}_tooth`, `worm${n}_length`, `belt${n}`, `belt${n}_plane`, `belt${n}_sketch`, `belt${n}_length`, `${w.joint}${n}`];
  let k = 1;
  while (all(k === 1 ? '' : `_${k}`).some((x) => taken.has(x))) k++;
  const n = k === 1 ? '' : `_${k}`;
  const [first, second, set] = [`${w.first}${n}`, `${w.second}${n}`, `${w.set}${n}`];
  const [teeth1, teeth2] = w.teeth.map((x) => `${x}${n}_teeth`);
  const params: string[] = [];
  const steps: string[] = [];
  const bore = (shape: string, d: string | undefined): string[] => (d === undefined ? [] : [`  bore = circle(center: ${shape}, diameter: ${d})`]);
  const sketch = (id: string, on: string, inside: readonly string[]): string => `${id}_sketch = sketch(on: ${on}) {\n${inside.join('\n')}\n}`;
  const [one, two] = [c.kind === 'belt' ? 'pulley' : 'gear', c.kind === 'belt' ? 'pulley' : c.kind === 'rack' ? 'rack' : 'gear'];
  let wheel: DrawnWheel;
  if ('body' in c.first) wheel = c.first;
  else {
    const f = c.first;
    const thick = `${set}_thick`;
    const isWorm = c.kind === 'worm';
    if (c.kind !== 'belt') params.push(`param ${set}_tooth = ${f.module}`);
    params.push(`param ${thick} = ${f.thick}`);
    if (isWorm) params.push(`param worm${n}_length = ${f.long}`);
    else params.push(`param ${teeth1} = ${f.teeth}`);
    const long = isWorm ? `worm${n}_length` : thick;
    // The normal of XZ is -Y: there the wheel is drawn at its far end and goes back to where it begins.
    const offset = f.axis === 'Y' ? (isZero(f.start) ? `-${long}` : `-(${f.start}) - ${long}`) : f.start;
    const flat = isZero(offset);
    const on = flat ? PLANE[f.axis] : `${set}_plane`;
    if (!flat) steps.push(`${set}_plane = plane(${PLANE[f.axis]}, offset: ${offset})`);
    const at = `center: (${f.at[0]}, ${f.at[1]})`;
    steps.push(sketch(first, on, [isWorm ? `  screw = worm(${at}, module: ${set}_tooth)` : `  ${one} = ${one}(${at}, teeth: ${teeth1}${c.kind === 'belt' ? '' : `, module: ${set}_tooth`})`, ...bore(isWorm ? 'screw' : one, f.bore)]));
    steps.push(`${first} = extrude(${first}_sketch, distance: ${long})`);
    wheel = { shape: c.kind === 'belt' ? 'pulley' : 'gear', ref: `${first}_sketch.${isWorm ? 'screw' : one}`, body: first, on, thick };
    if (isWorm) {
      // The wheel lies across the worm, with the middle of its thickness on the axis of the worm.
      const [plane, high] = f.axis === 'Z' ? (['XZ', isZero(f.at[1]) ? '' : `-(${f.at[1]}) `] as const) : (['XY', isZero(f.at[1]) ? '' : `${f.at[1]} `] as const);
      steps.push(`${second}_plane = plane(${plane}, offset: ${high ? `${high}- ` : '-'}${thick} / 2)`);
      wheel = { ...wheel, on: `${second}_plane` };
    }
  }
  params.push(`param ${teeth2} = ${c.teeth}`);
  if (c.kind === 'planets') return planetLines(c, n, wheel, params, steps, sketch);
  if (c.kind === 'belt') params.push(`param belt${n}_length = ${c.belt}`);
  const toward = c.toward === undefined || c.kind === 'worm' || /^\s*-?0+(\.0+)?(\s*deg)?\s*$/.test(c.toward) ? '' : `, toward: ${c.toward}`;
  steps.push(sketch(second, wheel.on, [`  ${two} = ${two}(teeth: ${teeth2}, meets: ${wheel.ref}${c.kind === 'belt' ? `, belt: belt${n}_length` : ''}${toward})`, ...(two === 'rack' ? [] : bore(two, c.bore))]));
  const flip = wheel.flip ? `, flip: ${wheel.flip}` : '';
  steps.push(`${second} = extrude(${second}_sketch, distance: ${wheel.thick}${flip})`);
  if (c.kind === 'belt') {
    const [a, b] = wheel.flip && wheel.flip !== 'false' ? [`${BELT_WIDE} mm`, whole(wheel.thick)] : [whole(wheel.thick), `${BELT_WIDE} mm`];
    steps.push(`belt${n}_plane = plane(${wheel.on}, offset: (${a} - ${b}) / 2)`, `belt${n}_sketch = sketch(on: belt${n}_plane) {\n  loop = belt(from: ${wheel.ref}, to: ${second}_sketch.${two})\n}`, `belt${n} = extrude(belt${n}_sketch, distance: ${BELT_WIDE} mm${flip})`);
  }
  const joint = `${w.joint}${n}`;
  steps.push(`${joint} = gears(${quoteName(wheel.body)}, ${second})`);
  return { lines: [...params, ...steps].join('\n'), first: wheel.body, second, joint, ...(c.kind === 'belt' ? { belt: `belt${n}` } : {}) };
}

/** Room between the gears and the carrier under them, and how thick that is (mm). */
const CARRIER = { room: 0.5, thick: 4 };

/** Three planets round a sun that is there, the ring they roll in, and a carrier with a pin for each. The ring stands still. */
function planetLines(c: GearChoice, n: string, sun: DrawnWheel, params: readonly string[], steps: string[], sketch: (id: string, on: string, inside: readonly string[]) => string): ReturnType<typeof gearLines> {
  const [f, tooth, thick] = [c.first as Exclude<GearChoice['first'], DrawnWheel>, `planet${n}_tooth`, `planet${n}_thick`];
  const [zs, zp, ring, carrier] = [`sun${n}_teeth`, `planet${n}_teeth`, `ring${n}`, `carrier${n}`];
  const at = `center: (${f.at[0]}, ${f.at[1]})`;
  const ids = [1, 2, 3].map((i) => `planet${n}_${i}`);
  ids.forEach((id, i) => steps.push(sketch(id, sun.on, [`  gear = gear(teeth: ${zp}, meets: ${sun.ref}, toward: ${i * 120} deg)`, `  bore = circle(center: gear, diameter: ${c.bore})`]), `${id} = extrude(${id}_sketch, distance: ${thick})`));
  steps.push(
    sketch(ring, sun.on, [`  rim = circle(${at}, diameter: ${tooth} * (${zs} + 2 * ${zp} + 10))`, `  gear = gear(teeth: ${zs} + 2 * ${zp}, inside: true, meets: ${ids[0]}_sketch.gear, toward: 180 deg)`]),
    `${ring} = extrude(${ring}_sketch, distance: ${thick})`,
    `${carrier}_plane = plane(${sun.on}, offset: -${CARRIER.room + CARRIER.thick} mm)`,
    sketch(carrier, `${carrier}_plane`, [`  outline = circle(${at}, diameter: ${tooth} * (${zs} + ${zp}) + ${c.bore} + 8 mm)`, ...(f.bore === undefined ? [] : [`  bore = circle(${at}, diameter: ${f.bore} + 0.5 mm)`])]),
    `${carrier} = extrude(${carrier}_sketch, distance: ${CARRIER.thick} mm)`,
    sketch(`${carrier}_pins`, `${carrier}_plane`, [`  pins = ring(circle(diameter: ${c.bore} - 0.3 mm), ${at}, diameter: ${tooth} * (${zs} + ${zp}), count: 3)`]),
    `${carrier}_pins = extrude(${carrier}_pins_sketch, distance: ${thick} + ${CARRIER.room + CARRIER.thick} mm, join: ${carrier})`,
  );
  const spot = f.axis === 'X' ? `(0, ${f.at[0]}, ${f.at[1]})` : f.axis === 'Y' ? `(${f.at[0]}, 0, ${f.at[1]})` : `(${f.at[0]}, ${f.at[1]}, 0)`;
  const joint = `sun${n}_turn`;
  steps.push(
    `${joint} = hinge(${sun.body}, axis: ${f.axis}, at: ${spot})`,
    `${carrier}_turn = hinge(${carrier}, axis: ${f.axis}, at: ${spot})`,
    ...ids.flatMap((id) => [`${id}_turn = hinge(${id}, on: ${carrier}, axis: ${id}.side(bore))`, `${id}_mesh = gears(${sun.body}, ${id})`]),
    `planet${n}_mesh = gears(${ids[0]}, ${ring})  # the ring stands still, so the carrier goes round`,
  );
  return { lines: [...params, ...steps].join('\n'), first: sun.body, second: carrier, joint };
}

/** The program with the lines at its end. */
export const withGears = (source: string, c: GearChoice): string => `${source.trimEnd()}\n${gearLines(source, c).lines}\n`;
