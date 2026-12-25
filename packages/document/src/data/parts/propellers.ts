// Propellers, each as its hub and the round room that its blades sweep. From the pages of HQProp and APC, which give the hub and its hole.
import type { LibraryPart, PartTable } from './shape';

interface Propeller {
  readonly inch: number;
  /** What the maker calls it. */
  readonly named: string;
  readonly blades: 2 | 3;
  readonly hub: number;
  readonly high: number;
  readonly hole: number;
  readonly source: string;
  readonly note?: string;
  readonly guessed?: string;
}

/** Its underside is at z = 0. The room of the blades leaves 0.5 of the hub free at both ends, so that a nut and a motor touch only the hub. */
const propeller = (p: Propeller): LibraryPart => ({
  label: `Propeller ${p.inch} inch, ${p.blades} blades (${p.named})`, group: 'Motion', words: `prop airscrew rotor drone quadcopter multirotor FPV plane ${Math.round(p.inch * 25.4)} mm`, sits: 'flat',
  solids: [{ from: 0, to: p.high, round: p.hub }, { from: 0.5, to: p.high - 0.5, round: Number((p.inch * 25.4).toFixed(1)) }],
  cuts: [{ from: -1, to: p.high + 1, round: p.hole, at: [0, 0] }],
  bore: { across: p.hole, deep: p.high },
  note: `at is the underside of its hub, which goes on the case of the motor; the wide disc is the room that its blades sweep, not a solid thing: keep 3 or more free round it, and more over and under it, as the blades bend; ${p.note ?? 'a nut M5 on the shaft of the motor holds it'}; one that turns the other way has the same size`,
  source: p.source, guessed: ['how high the room of the blades is', p.guessed].filter((x) => x).join(', '),
});
const HQ = 'https://www.hqprop.com/';

export const PROPELLERS: PartTable = {
  'propeller-3x3x3': propeller({ inch: 3, named: 'HQProp 3x3x3', blades: 3, hub: 11, high: 5, hole: 5, source: `${HQ}hq-durable-prop-3x3x3-2cw2ccw-poly-carbonate-p0087.html` }),
  'propeller-5x4.3x3': propeller({ inch: 5, named: 'HQProp 5x4.3x3 V2S', blades: 3, hub: 12.8, high: 6.5, hole: 5, source: `${HQ}hq-freestyle-prop-5x43x3v2s-2cw2ccw-poly-carbonate-p0233.html` }),
  'propeller-6x3x3': propeller({ inch: 6, named: 'HQProp 6x3x3', blades: 3, hub: 13.2, high: 6.3, hole: 5, source: `${HQ}hqprop-6x3x3-2cw2ccw-poly-carbonate--p0374.html` }),
  'propeller-7x3.5x3': propeller({ inch: 7, named: 'HQProp 7x3.5x3', blades: 3, hub: 13.5, high: 7, hole: 5, source: `${HQ}https-hqprop-7x35x3-light-grey-2cw2ccw-poly-carbonate-p0320.html` }),
  'propeller-10x5': propeller({ inch: 10, named: 'HQProp MacroQuad 10x5', blades: 2, hub: 15, high: 9, hole: 5, source: `${HQ}hq-macroquad-prop-10x52cw2ccw-black-glass-fiber-reinforced-nylon-p0449.html` }),
  'propeller-10x4.5': propeller({
    inch: 10, named: 'APC 10x4.5MR', blades: 2, hub: 16.5, high: 8.9, hole: 6.35, source: 'https://www.apcprop.com/product/10x4-5mr/',
    note: 'its hole of 6.35 needs one of the rings that APC sells for it (LPAR06E) on a thinner shaft', guessed: 'how many blades it has, which a shop says',
  }),
};
