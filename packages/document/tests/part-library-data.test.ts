// The data of the parts library, checked without the kernel: names, sources, sizes that make sense, and holes and openings that fit the shape.
// The shapes themselves are built in packages/engine/tests/part-library*.test.ts.
import { describe, expect, it } from 'vitest';
import { describePart, isoMetricHole, MOTORS, PART_GROUPS, PART_LIBRARY, PART_TABLES, partNamed, reachOf, searchParts, type LibraryPart, type Lump, type Opening } from '../src/index';

const all = Object.entries(PART_LIBRARY);
/** What is wrong with each part, so that one run names them all. */
const faults = (check: (p: LibraryPart, id: string) => readonly (string | false | undefined)[]): string[] => all.flatMap(([id, p]) => check(p, id).filter((x) => x).map((x) => `${id}: ${x}`));
const wide = (l: Lump | Opening, k: 0 | 1): number => ('round' in l ? Math.max(l.round, ('top' in l && l.top) || 0) : l.box[k]);

/** Whether a piece goes through an opening, with nothing left over. */
function passes(l: Lump, o: Opening): boolean {
  const [dx, dy] = [(l.at?.[0] ?? 0) - (o.at?.[0] ?? 0), (l.at?.[1] ?? 0) - (o.at?.[1] ?? 0)];
  const [a, b] = [wide(l, 0) / 2, wide(l, 1) / 2];
  if ('box' in o) return Math.abs(dx) + a <= o.box[0] / 2 + 1e-6 && Math.abs(dy) + b <= o.box[1] / 2 + 1e-6;
  if ('round' in l) return Math.hypot(dx, dy) + a <= o.round / 2 + 1e-6;
  const cut = (l.corner ?? 0) * (2 - Math.SQRT2);
  return Math.hypot(Math.abs(dx) + a, Math.abs(dy) + b) - cut <= o.round / 2 + 1e-6;
}

describe('the data of the parts library', () => {
  it('has every name and every label once', () => {
    const ids = PART_TABLES.flatMap((t) => Object.keys(t));
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
    const flat = [...all.flatMap(([id, p]) => [...new Set([id, p.label].map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '')))]), ...Object.values(MOTORS).map((m) => m.label.toLowerCase())];
    expect(flat.filter((x, i) => flat.indexOf(x) !== i)).toEqual([]);
    expect(faults((p, id) => [!/^[a-z0-9]+([-.][a-z0-9]+)*$/.test(id) && 'its name', !PART_GROUPS.includes(p.group) && 'its group', !p.source.startsWith('https://') && 'its source', p.words.trim() === '' && 'no words'])).toEqual([]);
  });

  it('has sizes that make sense', () => {
    expect(faults((p) => {
      const { min, max } = reachOf(p);
      return [
        ...p.solids.map((l, i) => {
          if (!(l.to > l.from) || !(wide(l, 0) > 0) || !(wide(l, 1) > 0)) return `solid ${i} has no size`;
          if ('box' in l && l.corner !== undefined && 2 * l.corner >= Math.min(...l.box)) return `solid ${i} is all corner`;
          if ('box' in l && l.lying && Math.abs(l.to - l.from - l.box[l.lying === 'x' ? 1 : 0]) > 1e-6) return `solid ${i} lies, but is not as high as it is wide`;
          if ('box' in l && l.hex && Math.abs(l.box[0] * Math.cos(Math.PI / 6) - l.box[1]) > 0.02) return `solid ${i} is no regular hexagon`;
          return false;
        }),
        max.some((x, k) => x - min[k]! > 700) && 'longer than 700 mm',
        max.some((x, k) => x - min[k]! < 0.5) && 'thinner than 0.5 mm',
        (p.sits === 'on' || p.sits === 'flat') && max[2] <= 0 && 'it does not stand on its face',
        p.panel !== undefined && !(p.panel > 0 && p.panel < 60) && 'its panel',
        p.shaft && Math.abs(max[2] - p.shaft.high) > 1e-6 && 'its shaft does not end where the part does',
      ];
    })).toEqual([]);
  });

  it('has its screw holes in the part, as wide as the screw or wider', () => {
    expect(faults((p) => {
      const { min, max } = reachOf(p);
      const size = p.screws && isoMetricHole(p.screws.size);
      if (!p.screws) return [];
      if (!size) return [`no hole sizes for ${p.screws.size}`];
      const d = Number(p.screws.size.slice(1));
      return p.screws.at.map(([x, y]) => {
        if (x < min[0] || x > max[0] || y < min[1] || y > max[1]) return `a screw at ${x}, ${y} is beside the part`;
        const hole = (p.cuts ?? []).find((c) => Math.abs(c.at[0] - x) < 1e-6 && Math.abs(c.at[1] - y) < 1e-6);
        if (!hole) return `no hole at ${x}, ${y}`;
        const across = Math.min(wide(hole, 0), wide(hole, 1));
        return across < d - 1e-6 && `the hole at ${x}, ${y} is ${across} wide, for ${p.screws!.size}`;
      });
    })).toEqual([]);
  });

  it('gets through the openings it asks for', () => {
    expect(faults((p) => {
      if (p.sits !== 'behind' && p.sits !== 'into') return [];
      // Up to 0.15 through the face: pieces are drawn a little into each other.
      const through = p.solids.filter((l) => (p.sits === 'behind' ? l.to > 0.15 : l.from < -0.15));
      return through.map((l) => !(p.openings ?? []).some((o) => passes(l, o)) && `what is at ${l.at?.join() ?? '0,0'} from ${l.from} to ${l.to} does not get through`);
    })).toEqual([]);
  });

  it('is found by its own name and its own label', () => {
    expect(faults((p, id) => [partNamed(id) !== id && 'by its name', partNamed(p.label) !== id && 'by its label', searchParts(p.label)[0]?.call !== `part("${id}")` && `its label finds ${searchParts(p.label)[0]?.call}`])).toEqual([]);
  });

  it('says in words what the data says', () => {
    expect(faults((_p, id) => [describePart(id).length > 1400 && `${describePart(id).length} characters is long`, / undefined|NaN/.test(describePart(id)) && 'a hole in its words'])).toEqual([]);
  });
});

describe('the data of the motors', () => {
  it('has holes in the body, a shaft that comes out of its wall, and words for the search', () => {
    const wrong = Object.entries(MOTORS).flatMap(([id, m]) => {
      const reach = (k: 0 | 1): number[] => m.solids.flatMap((s) => { const half = ('round' in s ? s.round : s.box[k]) / 2; const at = s.at?.[k] ?? 0; return [at - half, at + half]; });
      const inside = m.holes.at.every((at) => ([0, 1] as const).every((k) => at[k] > Math.min(...reach(k)) && at[k] < Math.max(...reach(k))));
      // What stands out of the mounting face goes through the opening of the wall.
      const out = m.mount.shaft === 'through' ? m.solids.filter((s) => s.to > 0.2 && 'round' in s && 'round' in m.mount && s.round > m.mount.round) : [];
      const over = m.mount.shaft === 'through' && (m.holes.deep ?? 5) > Math.max(...m.solids.map((s) => (s.from === 'back' ? m.length! : -s.from)));
      return [!inside && `${id}: a hole beside it`, out.length > 0 && `${id}: does not come out of its wall`, over && `${id}: its holes are deeper than it is`, m.shaft.high <= 0 && `${id}: no shaft`, (m.length === undefined) === m.solids.some((s) => s.from === 'back') && `${id}: its length`].filter((x) => x);
    });
    expect(wrong).toEqual([]);
  });
});

describe('the search', () => {
  const first = (q: string): string => searchParts(q)[0]?.call ?? '';
  it.each([
    ['Raspberry Pi 5', 'part("raspberry-pi-5")'],
    ['raspberrypi 5', 'part("raspberry-pi-5")'],
    ['60 mm slider', 'part("fader-60mm")'],
    ['nema 17', 'motor("NEMA17")'],
    ['775 motor', 'motor("RS-775")'],
    ['n20 gearmotor', 'motor("N20")'],
    ['nema 11', 'motor("NEMA11")'],
    ['6804', 'bearing("6804")'],
    ['TT motor', 'motor("TT")'],
    ['608 bearing', 'bearing("608")'],
    ['heat set insert M3', 'insert("M3")'],
    ['screws', 'screw("M3", length: 10 mm)'],
    ['volume knob', 'part("potentiometer-16mm")'],
    ['magnet 10 x 3', 'part("magnet-10x3")'],
    ['M3 standoff 20 mm', 'part("standoff-m3x20")'],
    ['linear actuator 50 mm', 'part("linear-actuator-l12-50mm")'],
    ['M3 spacer 10 mm', 'part("spacer-m3x10")'],
    ['MGN12H', 'part("linear-carriage-mgn12h")'],
    ['linear rail MGN12 300 mm', 'part("linear-rail-mgn12-300mm")'],
    ['2020 extrusion 300 mm', 'part("profile-2020-300mm")'],
    ['usb-c panel socket', 'part("usb-c-panel-socket")'],
    ['light bulb E27', 'part("bulb-e27-a60")'],
    ['GU10 spot', 'part("bulb-gu10")'],
    ['CR2032', 'part("coin-cell-cr2032")'],
    ['heatsink', 'part("heat-sink-14x14")'],
    ['2212 brushless motor', 'motor("MN2212")'],
    ['stm32 nucleo', 'part("nucleo-64")'],
    ['nucleo 32', 'part("nucleo-32")'],
    ['waveshare 2 inch lcd', 'part("waveshare-lcd-2")'],
    ['sparkfun thing plus', 'part("sparkfun-thing-plus-esp32")'],
    ['hinge 40 mm', 'part("hinge-40x40")'],
    ['3030 extrusion 200 mm', 'part("profile-3030-200mm")'],
    ['5 inch propeller', 'part("propeller-5x4.3x3")'],
    ['7 inch prop', 'part("propeller-7x3.5x3")'],
    ['M2.5 standoff 10 mm', 'part("standoff-m2.5x10")'],
    ['M3 standoff 40 mm', 'part("standoff-m3x40")'],
    ['compression spring 12 x 36', 'part("spring-12x36")'],
    ['F608ZZ', 'bearing("F608")'],
    ['flanged bearing 625', 'bearing("F625")'],
    ['2040 extrusion 200 mm', 'part("profile-2040-200mm")'],
    ['keypad', 'part("keypad-3x4")'],
    ['membrane keypad 4x4', 'part("keypad-4x4-membrane")'],
    ['small potentiometer 9 mm', 'part("potentiometer-9mm-15mm")'],
    ['keycap', 'part("keycap-1u")'],
    ['mx switch', 'part("key-switch-mx")'],
    ['choc switch', 'part("key-switch-choc")'],
    ['pendant lamp holder E14', 'part("lamp-holder-e14")'],
    ['table lamp holder E14', 'part("lamp-holder-e14-flat-base")'],
    ['shade ring E14', 'part("shade-ring-e14-43mm")'],
    ['skirted knob 29 mm', 'part("knob-skirt-29mm")'],
    ['speaker 8 cm', 'part("speaker-visaton-frs8")'],
    ['xiao esp32c3', 'part("seeed-xiao")'],
    ['lead screw nut', 'part("lead-screw-nut-t8")'],
    ['40 mm fan', 'part("fan-40x10")'],
    ['120 mm fan', 'part("fan-120x25")'],
    ['LM8UU', 'part("linear-bearing-lm8uu")'],
    ['AA battery', 'part("battery-aa")'],
    ['18650 holder', 'part("battery-holder-18650")'],
    ['barrel jack', 'part("dc-jack-panel")'],
    ['pi camera', 'part("raspberry-pi-camera-3")'],
    ['pi zero', 'part("raspberry-pi-zero-2w")'],
    ['pico', 'part("raspberry-pi-pico")'],
    ['arduino nano', 'part("arduino-nano")'],
    ['arduino uno', 'part("arduino-uno")'],
    ['esp32 devkit', 'part("esp32-devkitc")'],
    ['tactile button 13 mm high', 'part("tactile-button-6x6x13")'],
    ['electret microphone', 'part("microphone-electret")'],
    ['guitar jack stereo', 'part("jack-6.35mm-stereo")'],
    ['arcade button 30 mm', 'part("arcade-button-30mm")'],
    ['pendant lamp holder', 'part("lamp-holder-e27")'],
  ])('%s gives %s', (q, call) => expect(first(q)).toBe(call));

  it('gives nothing for what there is not', () => expect(searchParts('toaster')).toEqual([]));
});
