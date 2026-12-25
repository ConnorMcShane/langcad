// The library of parts to buy that are looked up by name (ADR-032): its tables joined, the words that describe a part, and the search.
// The parts themselves are in parts/, one file for each kind of thing. Parts that have a step of their own are in standard-parts.ts.

import { BATTERIES } from './parts/batteries';
import { BOARDS } from './parts/boards';
import { BREAKOUTS } from './parts/breakouts';
import { BUTTONS } from './parts/buttons';
import { CONTROLLERS } from './parts/controllers';
import { CONTROLS } from './parts/controls';
import { COOLING } from './parts/cooling';
import { FEATHERS } from './parts/feathers';
import { HARDWARE } from './parts/hardware';
import { HATS } from './parts/hats';
import { LAMPS } from './parts/lamps';
import { LIGHTS } from './parts/lights';
import { LINEAR } from './parts/linear';
import { MOTION } from './parts/motion';
import { POLOLU } from './parts/pololu';
import { PROPELLERS } from './parts/propellers';
import { RAILS } from './parts/rails';
import { SCREENS } from './parts/screens';
import { PART_GROUPS, reachOf, type LibraryPart, type PartTable, type XY } from './parts/shape';
import { SOUND } from './parts/sound';
import { SWITCHES } from './parts/switches';
import { BALL_BEARINGS, METRIC_SETS, MOTORS, THREADED_INSERTS } from './standard-parts';

export { PART_GROUPS, reachOf, type Cut, type LibraryPart, type Lump, type Opening, type PartGroup, type Port } from './parts/shape';

/** The tables, apart from each other so that a test can see a name that is used twice. */
export const PART_TABLES: readonly PartTable[] = [CONTROLS, SCREENS, LIGHTS, BOARDS, BREAKOUTS, HATS, FEATHERS, POLOLU, MOTION, SWITCHES, BATTERIES, SOUND, BUTTONS, LAMPS, CONTROLLERS, COOLING, LINEAR, HARDWARE, RAILS, PROPELLERS];
export const PART_LIBRARY: PartTable = Object.assign({}, ...PART_TABLES) as PartTable;

const n = (x: number): string => String(Number(x.toFixed(2)) + 0);
const spot = ([x, y]: XY = [0, 0]): string => `(${n(x)}, ${n(y)})`;

const SEATS: Readonly<Record<Exclude<LibraryPart['sits'], 'on'>, string>> = {
  behind: 'at is on the back of the panel and it looks out through it, towards facing',
  into: 'at is on the front of the panel, it goes in from there',
  flat: 'at is on the face that it lies or stands on, and it stands out of that face towards facing',
};

/** What to know of a part to design round it, in words: from the same data that draws it. */
export function describePart(id: string): string {
  const p = PART_LIBRARY[id];
  return p ? describeShape(p) : '';
}

/** What fits a part, whether it is in the library or the user's own. */
export type PartShape = Pick<LibraryPart, 'label' | 'sits' | 'solids' | 'openings' | 'screws' | 'panel' | 'shaft' | 'bore' | 'ports' | 'note'>;

/** A part that the user saved (ADR-034). `solids` is the box round it; its real shape is the stored STEP file. */
export interface OwnPart extends PartShape {
  readonly id: string;
  readonly words: string;
  readonly file: { readonly sha256: string };
}

export function ownPartCall(p: OwnPart): string {
  return `part("${p.label}", sha256: "${p.file.sha256}")`;
}

function describeShape(p: PartShape): string {
  const { min, max } = reachOf(p);
  const said = [
    `x ${n(min[0])} to ${n(max[0])}, y ${n(min[1])} to ${n(max[1])}, ${n(-min[2])} behind at and ${n(max[2])} in front`,
    p.sits === 'on' ? `at is the middle of its underside, which lies on posts of ${Math.max(4, Math.ceil(1 - min[2]))} or higher` : SEATS[p.sits],
    p.openings && `cut in the ${p.sits === 'flat' ? 'face' : 'panel'}: ${p.openings.map((o) => `${'round' in o ? `round ${n(o.round)}` : `${n(o.box[0])} x ${n(o.box[1])}`} at ${spot(o.at)}`).join(', ')}`,
    p.panel && `panel up to ${p.panel} thick`,
    p.screws && `${p.screws.size} screws${p.screws.back ? ' from behind' : ''}${p.screws.into ? ', into threads of the part,' : ''} at ${p.screws.at.map((x) => spot(x)).join(', ')}`,
    p.shaft && `shaft ${p.shaft.across}, its end ${p.shaft.high} in front of at${p.shaft.flat > 0 ? `, with a flat ${p.shaft.flat} deep on its +y side` : ''}`,
    p.bore && `it takes a shaft of ${n(p.bore.across)}, ${n(p.bore.deep)} deep from at${p.bore.flat === undefined ? '' : `, ${n(p.bore.flat)} over the flat`}`,
    p.ports && `sockets, each with its middle along that edge: ${p.ports.map((s) => `${s.name} ${s.edge} ${s.edge === 'left' || s.edge === 'right' ? 'y' : 'x'} = ${n(s.at)}, ${s.wide} wide, ${s.high} high`).join('; ')}`,
    p.note,
  ];
  return `${p.label}. In mm, with facing: Z: ${said.filter((x) => x).join('. ')}.`;
}

export interface FoundPart {
  /** The words that put it in a program. */
  readonly call: string;
  readonly label: string;
  readonly about: string;
}

interface Listed {
  readonly call: string;
  readonly label: string;
  readonly about: () => string;
  readonly names: ReadonlySet<string>;
  readonly others: ReadonlySet<string>;
}

const plain = (x: string): string[] => x.toLowerCase().split(/[^a-z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w !== '');
/** The words, and each two that stand side by side as one: "esp32 s3" is also found as "esp32s3". */
const joined = (x: string): Set<string> => {
  const w = plain(x);
  return new Set([...w, ...w.slice(1).map((b, i) => w[i]! + b)]);
};

let list: readonly Listed[] | undefined;
/** Everything that is searched. It is made once: the tables do not change. */
function listed(): readonly Listed[] {
  const entry = (call: string, id: string, label: string, others: string, about: () => string): Listed => {
    let said: string | undefined;
    return { call, label, about: () => (said ??= about()), names: joined(`${id} ${label}`), others: joined(others) };
  };
  const threads = Object.keys(METRIC_SETS).join(', ');
  list ??= [
    ...Object.entries(PART_LIBRARY).map(([id, p]) => entry(`part("${id}")`, id, p.label, `${p.words} ${p.group}`, () => describePart(id))),
    ...Object.entries(MOTORS).map(([id, m]) => entry(`motor("${id}")`, id, m.label, `motor ${m.words ?? ''}`, () => `${m.label}. In mm: ${m.room}.`)),
    ...Object.entries(BALL_BEARINGS).map(([id, b]) => entry(`bearing("${id}")`, id, `${b.flange ? 'Flanged ball' : 'Ball'} bearing ${id}`, `${b.bore}x${b.outside}x${b.width} ${b.bore} ${b.outside} ${b.width}${b.flange ? ` flange rim ${id.replace(/^M?F/, '')} ${id}ZZ` : ''}`, () => `${b.flange ? 'Flanged ball' : 'Ball'} bearing ${id}. In mm: bore ${b.bore}, outside ${b.outside}, ${b.width} wide.${b.flange ? ` Its flange is ${b.flange.across} across and ${b.flange.high} thick, and is part of that width: at is on the face that the flange rests on, facing: points out of the hole, and the rest goes ${Number((b.width - b.flange.high).toFixed(2))} into it.` : ''}`)),
    ...Object.entries(THREADED_INSERTS).map(([id, s]) => entry(`insert("${id}")`, id, `Brass heat-set insert ${id}`, 'threaded thread melt', () => `Brass heat-set insert ${id}. In mm: hole ${s.hole}, ${s.length} long, ${s.outside} outside.`)),
    entry('screw("M3", length: 10 mm)', 'screw', 'Screw', 'bolt machine cap socket hex countersunk fastener', () => `A screw with a socket, a hex or a countersunk head. Sizes: ${threads}.`),
    entry('nut("M3")', 'nut', 'Hex nut', 'fastener', () => `A hex nut. Sizes: ${threads}.`),
    entry('washer("M3")', 'washer', 'Flat washer', 'fastener', () => `A flat washer. Sizes: ${threads}.`),
  ];
  return list;
}

const SMALL: ReadonlySet<string> = new Set(['a', 'an', 'the', 'for', 'with', 'and', 'or', 'of', 'mm', 'to', 'in', 'on', 'my']);
const single = (w: string): string => (w.length > 3 && !w.endsWith('ss') ? w.replace(/s$/, '') : w);

/** The parts that a few words mean, the best first. No words give all of them. What has a step of its own is found too, with that step. */
export function searchParts(query: string, own: readonly OwnPart[] = []): FoundPart[] {
  // The person wrote the words of their own part, so those count as much as its name.
  const mine = own.map((p): Listed => ({ call: ownPartCall(p), label: p.label, about: () => `The person's own part. ${describeShape(p)}`, names: joined(`${p.label} ${p.words}`), others: joined('own') }));
  const all = [...mine, ...listed()];
  const words = plain(query).filter((w) => !SMALL.has(w));
  const told = (p: Listed): FoundPart => ({ call: p.call, label: p.label, about: p.about() });
  if (words.length === 0) return all.map(told);
  const hit = (there: ReadonlySet<string>, w: string): number => {
    const one = single(w);
    if (there.has(w) || there.has(one)) return 1;
    if (w.length > 2) for (const x of there) if (x.startsWith(one)) return 0.7;
    return 0;
  };
  // Two words that are one in the library ("micro sd") count for both.
  const asks = words.map((w, i) => [w, ...(i > 0 ? [words[i - 1]! + w] : []), ...(i + 1 < words.length ? [w + words[i + 1]!] : [])]);
  const marks = asks.map((ways) => all.map((p) => Math.max(...ways.map((w, i) => (i > 0 && !p.names.has(w) && !p.others.has(w) ? 0 : Math.max(3 * hit(p.names, w), 2 * hit(p.others, w)))))));
  // A word that few parts have says more than one that many have.
  const weight = marks.map((m) => Math.log2(2 + all.length / Math.max(1, m.filter((x) => x > 0).length)));
  const found = all.map((p, k) => ({ p, mark: marks.reduce((sum, m, i) => sum + m[k]! * weight[i]!, 0) }));
  const best = Math.max(...found.map((m) => m.mark));
  // Of two that fit alike, the one with the shorter name is meant: "raspberry pi 5" is not a case for one.
  return found.filter((m) => m.mark > 0 && m.mark >= best / 2).sort((a, b) => b.mark - a.mark || a.p.label.length - b.p.label.length).map(({ p }) => told(p));
}

/** What there is, without naming it all: "Controls (7), Lights (1)". */
export function partGroups(): string {
  const count = new Map<string, number>();
  for (const p of Object.values(PART_LIBRARY)) count.set(p.group, (count.get(p.group) ?? 0) + 1);
  return PART_GROUPS.filter((g) => count.has(g)).map((g) => `${g} (${count.get(g)})`).join(', ');
}

/** The parts of a group, by its name. */
export function partsInGroup(name: string): string[] {
  return Object.entries(PART_LIBRARY).filter(([, p]) => p.group.toLowerCase() === name.trim().toLowerCase()).map(([id]) => id);
}

let byName: ReadonlyMap<string, string> | undefined;
/** The part a name means: "Raspberry Pi 5" and "raspberry_pi_5" are the same. */
export function partNamed(name: string): string | undefined {
  const flat = (x: string): string => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  byName ??= new Map(Object.entries(PART_LIBRARY).reverse().flatMap(([id, p]) => [[flat(p.label), id], [flat(id), id]]));
  return byName.get(flat(name));
}
