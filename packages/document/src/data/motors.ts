// More motors for the step `motor` (ADR-023), as data. Sizes in millimetres, read on 2026-12-24 from the drawing named with each one.
// Seen from the shaft: z = 0 is the face it is screwed with, or for a servo the underside of its tabs.
import type { Motor } from './standard-parts';

type XY = readonly [number, number];
const n = (x: number): string => String(Number(x.toFixed(2)) + 0);
const places = (at: readonly XY[]): string => at.map(([x, y]) => `(${n(x)}, ${n(y)})`).join(', ');
const pair = (d: number): XY[] => [[0, d / 2], [0, -d / 2]];
const square = (d: number): XY[] => [[d / 2, d / 2], [-d / 2, d / 2], [-d / 2, -d / 2], [d / 2, -d / 2]];

interface DcMotor {
  readonly label: string;
  readonly words: string;
  /** Its case: round, or round with two flats, and how long. */
  readonly body: number | XY;
  readonly long: number;
  /** A wider ring round the case: across, from and to behind the face. */
  readonly ring?: readonly [number, number, number];
  /** A narrower front of the case: across, and how long. */
  readonly nose?: readonly [number, number];
  /** The boss round the shaft: across and high. */
  readonly boss: XY;
  /** Across, how far it stands out of the face, and how deep its flat is. */
  readonly shaft: readonly [number, number, number?];
  /** Where the part behind the case ends, and how wide that is. */
  readonly end: XY;
  readonly holes?: { readonly thread: string; readonly across: number; readonly deep: number; readonly screws: number; readonly at: readonly XY[] };
}

/** A motor with a case, whose shaft goes through the wall it is screwed to. */
function dc(m: DcMotor): Motor {
  const wide = typeof m.body === 'number' ? m.body : m.body[0];
  const nose = m.nose?.[1] ?? 0;
  return {
    label: m.label,
    words: m.words,
    shaft: { across: m.shaft[0], high: m.shaft[1], flat: m.shaft[2] ?? 0 },
    holes: { across: m.holes?.across ?? 1, deep: m.holes?.deep ?? 1, at: m.holes?.at ?? [] },
    solids: [
      typeof m.body === 'number' ? { from: -m.long, to: -nose, round: m.body } : { from: -m.long, to: 0, box: m.body, corner: (m.body[0] - Math.sqrt(m.body[0] ** 2 - m.body[1] ** 2)) / 2 + 0.1 },
      ...(m.nose ? [{ from: -nose - 1, to: 0, round: m.nose[0] }] : []),
      ...(m.ring ? [{ from: -m.ring[2], to: -m.ring[1], round: m.ring[0] }] : []),
      { from: -1, to: m.boss[1], round: m.boss[0] },
      { from: -m.end[0], to: 0.5 - m.long, round: m.end[1] },
    ],
    room: `body ${typeof m.body === 'number' ? `${n(m.ring?.[0] ?? m.body)} across` : `${n(wide)} x ${n(m.body[1])}`} and ${n(m.long)} long, ${n(m.end[0])} with its back end, ${m.holes ? `${m.holes.at.length} holes ${m.holes.thread} at ${places(m.holes.at)}, ${n(m.holes.deep)} deep` : 'no screw holes: hold it by its body'}, boss ${n(m.boss[0])} x ${n(m.boss[1])}, shaft ${n(m.shaft[0])} x ${n(m.shaft[1])}`,
    mount: { shaft: 'through', round: m.boss[0] + 0.4, screws: m.holes?.screws ?? 1 },
  };
}

// Mabuchi, from its own sheets as collected at https://mikrocontroller.net/attachment/641472/Mabuchi_Motors_Complete.pdf. Other makers sell
// motors of the same sizes. `deep` is the longest screw that Mabuchi allows behind the face. Which way the holes lie to the tags differs.
// The step at the front of the RE-260 has no length in its drawing: 4 as on the RE-140.
const M3 = { thread: 'M3', across: 3, screws: 3.4 } as const;
const M26 = { thread: 'M2.6', across: 2.6, screws: 3 } as const;
const M2 = { thread: 'M2', across: 2, screws: 2.4 } as const;
const MABUCHI: Readonly<Record<string, Motor>> = {
  'RS-775': dc({ label: '775 DC motor (Mabuchi RS-775)', words: 'brushed DC drill spindle 12V 24V', body: 42.1, long: 67, ring: [47, 7.2, 41.2], boss: [15, 4.4], shaft: [5, 18.2], end: [71.8, 15], holes: { thread: 'M4', across: 4, screws: 4.5, deep: 5, at: pair(29) } }),
  'RS-555': dc({ label: '555 DC motor (Mabuchi RS-555)', words: 'brushed DC 12V', body: 35.8, long: 57, ring: [38.5, 3.3, 41.3], boss: [13, 4.5], shaft: [3.17, 23.2], end: [61.8, 10.2], holes: { ...M3, deep: 4, at: pair(25) } }),
  'RS-550': dc({ label: '550 DC motor (Mabuchi RS-550)', words: 'brushed DC toy car drill', body: 35.8, long: 57, ring: [38.5, 3.3, 41.3], boss: [13, 4.5], shaft: [3.17, 13.2], end: [61.8, 10.2], holes: { ...M3, deep: 4, at: pair(25) } }),
  'RS-540': dc({ label: '540 DC motor (Mabuchi RS-540)', words: 'brushed DC RC car', body: 35.8, long: 50, boss: [13, 4.5], shaft: [3.17, 13], end: [54, 10.2], holes: { ...M3, deep: 5, at: pair(25) } }),
  'RS-385': dc({ label: '385 DC motor (Mabuchi RS-385)', words: 'brushed DC pump 12V', body: 27.7, long: 37.8, boss: [10, 2.6], shaft: [2.3, 16.4], end: [40.6, 10], holes: { ...M26, deep: 3, at: pair(16) } }),
  'RS-380': dc({ label: '380 DC motor (Mabuchi RS-380)', words: 'brushed DC RC car', body: 27.7, long: 37.8, ring: [29.2, 4.9, 37.7], boss: [10, 2.6], shaft: [2.3, 16.4], end: [40.6, 10], holes: { ...M26, deep: 4, at: pair(16) } }),
  'RK-370': dc({ label: '370 DC motor (Mabuchi RK-370)', words: 'brushed DC', body: 24.4, long: 30.8, boss: [6.45, 1.7], shaft: [2, 12], end: [33, 6.45], holes: { ...M3, deep: 2, at: pair(17) } }),
  'RE-260': dc({ label: '260 DC motor (Mabuchi RE-260)', words: 'brushed DC toy hobby', body: 23.8, long: 26.9, nose: [19, 4], boss: [6.15, 1.7], shaft: [2, 8.6], end: [29.4, 8.5], holes: { thread: 'of 2.3 without a thread', across: 2.3, screws: 2.4, deep: 2, at: [[5.75, 0], [-5.75, 0]] } }),
  'RE-140': dc({ label: '140 DC motor (Mabuchi RE-140)', words: 'brushed DC toy hobby', body: 21, long: 25, nose: [16, 4], boss: [6.15, 1.7], shaft: [2, 10], end: [28, 6.25], holes: { thread: 'of 2 without a thread', across: 2, screws: 2.4, deep: 2, at: [[5, 0], [-5, 0]] } }),
  'RF-300': dc({ label: '300 flat DC motor (Mabuchi RF-300)', words: 'brushed DC CD player solar', body: 24.4, long: 12.3, boss: [6.45, 1], shaft: [2, 7], end: [12.8, 6.1], holes: { thread: 'M1.7', across: 1.7, screws: 2, deep: 1.1, at: [90, 150, 210, 270, 330, 30].map((a): XY => [8.25 * Math.cos((a * Math.PI) / 180), 8.25 * Math.sin((a * Math.PI) / 180)]) } }),
  'FF-180': dc({ label: '180 DC motor (Mabuchi FF-180)', words: 'brushed DC toothbrush shaver', body: [20.4, 15.4], long: 32.1, boss: [6.15, 1.6], shaft: [2, 8.55], end: [34.2, 6.15], holes: { ...M2, deep: 2, at: [[6.2, 0], [-6.2, 0]] } }),
  'FF-050': dc({ label: '050 DC motor (Mabuchi FF-050)', words: 'brushed DC small', body: [15.5, 12], long: 26.9, boss: [4.7, 1.4], shaft: [1.5, 11], end: [28.8, 4.7], holes: { ...M2, deep: 2.5, at: [[-4.33, 2.5], [4.33, -2.5]] } }),
  'FA-130': dc({ label: '130 DC motor (Mabuchi FA-130)', words: 'brushed DC toy hobby small', body: [20.1, 15.1], long: 25, boss: [6.15, 1.7], shaft: [2, 9.4], end: [28.6, 10] }),
};

const STEPPER = 'stepper stepping bipolar step';
/** A stepper motor on a square flange, with a pilot round its shaft. */
function stepper(label: string, words: string, side: number, corner: number, length: number, pilot: XY, shaft: readonly [number, number, number], holes: { readonly thread: string; readonly across: number; readonly deep: number; readonly screws: number; readonly at: readonly XY[] }, more = ''): Motor {
  return {
    label, words: `${STEPPER} ${words}`,
    shaft: { across: shaft[0], high: shaft[1], flat: shaft[2] },
    holes: { across: holes.across, deep: holes.deep, at: holes.at },
    length,
    solids: [{ from: 'back', to: 0, box: [side, side], corner }, { from: -1, to: pilot[1], round: pilot[0] }],
    room: `${side} square, ${n(length)} long, ${holes.at.length} holes ${holes.thread} at ${places(holes.at)}, ${holes.deep} deep, pilot ${pilot[0]} x ${pilot[1]}, shaft ${shaft[0]} x ${shaft[1]}${more}`,
    mount: { shaft: 'through', round: pilot[0] + 0.4, screws: holes.screws },
  };
}

// Steppers: the drawings that Pololu gives with items 1204 (SY20STH30), 1205 (SY28STH32), 1209 (SY35ST36), 2294 (Sanyo Denki SH2141) and
// 2298 (Sanyo Denki SS2421). Not in the last one in a way that can be read: how high its pilot is, taken as 2.
const STEPPERS: Readonly<Record<string, Motor>> = {
  NEMA8: stepper('NEMA 8 stepper motor', 'SY20STH30 20 mm small', 20.2, 1, 30, [15, 1.5], [4, 15, 0.5], { ...M2, deep: 3.5, at: square(16) }, '; also sold 42 long'),
  NEMA11: stepper('NEMA 11 stepper motor', 'SY28STH32 28 mm small', 28.2, 2, 32, [22, 2], [5, 20, 0.5], { thread: 'M2.5', across: 2.5, screws: 2.9, deep: 4.5, at: square(23) }, '; also sold 45 long'),
  NEMA14: stepper('NEMA 14 stepper motor', 'SY35ST36 35 mm', 35.2, 3, 36, [22, 2], [5, 21, 0], { ...M3, deep: 3.5, at: square(26) }, '; also sold 26 and 28 long'),
  'NEMA17-FLAT': stepper('NEMA 17 pancake stepper motor (Sanyo Denki SS2421)', 'flat thin slim 42 mm SS242', 42, 4, 11.6, [22, 2], [5, 7, 0], { ...M3, deep: 3, at: [[15.5, 15.5], [-15.5, -15.5]] }, '; also sold 18.6 and 25.6 long'),
  SH2141: stepper('14 mm stepper motor (Sanyo Denki SH2141)', 'NEMA 6 tiny miniature', 14, 1, 30, [11, 1.5], [4, 15, 0], { ...M2, deep: 3.2, at: [[5.75, 5.75], [-5.75, -5.75]] }),
};

/** A motor with a round gearbox in front. `length` is that of both. */
function geared(label: string, words: string, gear: number, gearLong: number, motor: { readonly from: 'back'; readonly to: number } & ({ readonly round: number } | { readonly box: XY; readonly corner: number }), length: number, off: number, boss: XY, shaft: readonly [number, number, number], holes: { readonly thread: string; readonly across: number; readonly deep: number; readonly screws: number; readonly at: readonly XY[] }, more: string): Motor {
  return {
    label, words: `gearmotor geared gearbox DC brushed Pololu metal ${words}`,
    shaft: { across: shaft[0], high: shaft[1], flat: shaft[2] },
    holes: { across: holes.across, deep: holes.deep, at: holes.at },
    length,
    solids: [{ from: -gearLong, to: 0, round: gear, at: [0, off] }, { ...motor, at: [0, off] } as Motor['solids'][number], { from: -1, to: boss[1], round: boss[0] }],
    room: `body ${gear} across${off === 0 ? '' : ` with its middle at (0, ${off})`} and ${n(length)} long, ${holes.at.length} holes ${holes.thread} at ${places(holes.at)}, ${holes.deep} deep, boss ${boss[0]} x ${boss[1]}, shaft ${shaft[0]} x ${shaft[1]}; ${more}`,
    mount: { shaft: 'through', round: boss[0] + 0.4, screws: holes.screws },
  };
}

// Gearmotors. Pololu: https://www.pololu.com/file/0J1704 (37D), 0J1829 (25D), 0J1242 (20D) and 0J1487 (micro metal, also sold as N20). Not in
// them: how deep the holes of the 20D are, and those of the N20, which go through its front plate. TT motor: the drawing of Adafruit 3777, in which
// the two long holes are 17.6 apart; that these are the ones that go through was not said, and the place of its shaft was measured off it.
const GEARED: Readonly<Record<string, Motor>> = {
  'POLOLU-37D': geared('37 mm metal gearmotor (Pololu 37D)', '37 mm 12V robot JGB37', 36.8, 24, { from: 'back', to: -23, round: 34.8 }, 54.7, 7, [12, 6], [6, 22, 0.6], { ...M3, deep: 3, at: [0, 60, 120, 180, 240, 300].map((a): XY => [15.5 * Math.cos((a * Math.PI) / 180), 7 + 15.5 * Math.sin((a * Math.PI) / 180)]) }, 'length: 52.2 for 19:1 and 30:1, 54.7 for 50:1 and 70:1, 57.2 for 100:1 to 150:1; its tags are 5 longer, an encoder 15.4'),
  'POLOLU-25D': geared('25 mm metal gearmotor (Pololu 25D)', '25 mm 12V 6V robot JGA25', 25, 21, { from: 'back', to: -20, round: 24.4 }, 51.8, 0, [7, 2.5], [4, 12.5, 0.5], { ...M3, deep: 6, at: pair(17) }, 'length: 47.8 for 4.4:1 to 57.8 for 499:1; its tags are 4.2 longer, an encoder 14.7'),
  'POLOLU-20D': geared('20 mm metal gearmotor (Pololu 20D)', '20 mm 12V 6V robot', 20, 19, { from: 'back', to: -18, box: [20.4, 15.4], corner: 3.6 }, 44.1, 0, [7, 3], [4, 18, 0.5], { thread: 'M2.5', across: 2.5, screws: 2.9, deep: 3, at: [[7.5, 0], [-7.5, 0]] }, 'length: 41.1 for 25:1 to 45.6 for 488:1; its tags are 3.6 longer'),
  N20: {
    label: 'N20 micro metal gearmotor (Pololu)', words: 'gearmotor geared gearbox DC brushed small robot GA12',
    shaft: { across: 3, high: 10, flat: 0.5 },
    holes: { across: 1.6, deep: 1, at: [[4.5, 0], [-4.5, 0]] },
    length: 24,
    solids: [{ from: 'back', to: 0, box: [12, 10], corner: 1 }, { from: -0.5, to: 0.7, round: 4 }],
    room: '12 x 10 and 24 long, 27.5 for 1000:1, 2 holes M1.6 through its front plate at (4.5, 0), (-4.5, 0), boss 4 x 0.7, shaft 3 x 10 with a flat of 2.5 across; an encoder makes it 8 longer and 13 high. Without screws it is held by a clamp round its gearbox',
    mount: { shaft: 'through', round: 4.4, screws: 1.9 },
  },
  TT: {
    label: 'TT gearmotor, yellow plastic', words: 'gearmotor geared gearbox DC brushed robot car wheel hobby Adafruit 3777 plastic',
    shaft: { across: 5.4, high: 9.3, flat: 0.85 },
    holes: { across: 3, deep: 19, at: [[-19.85, 8.8], [-19.85, -8.8]] },
    solids: [
      { from: -18.6, to: 0, box: [37, 22.44], at: [-6.9, 0], corner: 2 }, { from: -18.6, to: 0, box: [12, 22.44], at: [-30.6, 0], corner: 1 }, { from: -18.8, to: 0.2, box: [17.4, 20.38], at: [-44.9, 0], corner: 5 },
      { from: -20.5, to: 1.9, box: [19, 5], at: [-41, 0] }, { from: -10.7, to: -7.9, box: [5.8, 5], at: [13.5, 0] }, { from: -27.3, to: -18, round: 5.4 }, { from: -20.5, to: -18, round: 4, at: [-11.25, 0] },
    ],
    room: 'gearbox x -25.4 to 11.6, y -11.22 to 11.22, 18.6 thick, its motor reaches to x = -53.6, 2 long holes of 3 at (-19.85, 8.8), (-19.85, -8.8), a tab with a hole of 3 at (14, 0) halfway its thickness, shaft 5.4 with two flats 3.7 apart, 9.3 out on this side and 8.7 on the other; a strap round the motor stands 1.9 out at x = -50 to -31: keep the wall away there',
    mount: { shaft: 'through', round: 6, screws: 3.2 },
  },
};

// Servos, from the drawings that Pololu gives with items 2818 (FEETECH FS90) and 3425 (FEETECH FS5106B). Measured off the drawing: where the shaft
// of the FS90 lies between its holes and how far it stands out. Not in the drawing: how wide the shaft of the FS5106B is. The MG996R and others of
// the standard size are about as large, but no drawing of the MG996R with its holes was found.
const SERVOS: Readonly<Record<string, Motor>> = {
  FS90: {
    label: 'FS90 micro servo (FEETECH)', words: 'servo RC 9g micro',
    shaft: { across: 4.8, high: 14.6, flat: 0.3 },
    holes: { across: 2, at: [[18.8, 0], [-8.2, 0]] },
    solids: [{ from: -16.4, to: 6.6, box: [23.2, 12.5], at: [5.3, 0] }, { from: 0, to: 2.4, box: [32.6, 11.8], at: [5.3, 0] }, { from: 6, to: 10.9, round: 11.8 }],
    room: 'it sits on its tabs, its body goes through a hole of 23.6 x 12.9 with its middle at (5.3, 0) and 16.4 deep, 2 screw holes of 2 at (18.8, 0) and (-8.2, 0), shaft 4.8, its end 14.6 above',
    mount: { shaft: 'away', box: [23.6, 12.9], at: [5.3, 0], screws: 1.6 },
  },
  FS5106B: {
    label: 'Standard servo (FEETECH FS5106B)', words: 'servo RC large 40 mm MG995 Futaba Hitec size',
    shaft: { across: 5.9, high: 16.3, flat: 0.3 },
    holes: { across: 4.5, at: [[34.8, 5], [34.8, -5], [-14.7, 5], [-14.7, -5]] },
    solids: [{ from: -25.9, to: 11.3, box: [40.8, 20.15], at: [10.05, 0], corner: 1 }, { from: 0, to: 2.65, box: [54, 18.8], at: [10.05, 0], corner: 1 }, { from: 11, to: 12, round: 13 }],
    room: 'it sits on its tabs, its body goes through a hole of 41.2 x 20.6 with its middle at (10.05, 0) and 25.9 deep, 4 screw holes of 4.5 at (34.8, 5), (34.8, -5), (-14.7, 5), (-14.7, -5), shaft 5.9 with 25 teeth, its end 16.3 above; other standard servos such as the MG996R differ by up to a millimetre: measure yours',
    mount: { shaft: 'away', box: [41.2, 20.6], at: [10.05, 0], screws: 3.3 },
  },
};

// Motors for drones and model planes, whose case turns, by T-Motor. They stand on the wall with their wires end and are screwed from its other side.
// From the drawings at https://store.tmotor.com/images/202606/MN2212-draw-0603-v1.jpg, https://store.tmotor.com/images/202408/141723613971517487.jpg (AT2312)
// and https://en.tmotor.com/uploadfile/2026/0126/ 1769414066709002.jpg (2810), 1769414074127282.jpg (2812), 1769414098575290.jpg (3110), 1769414106463182.jpg (3115).
// Measured off the drawings: the foot of the last four, where their case starts, and where the case of the 3110 ends.
function outrunner(m: { readonly label: string; readonly words: string; readonly body: number; readonly from: number; readonly to: number; readonly shaft: XY; readonly tip: string; readonly foot?: XY; readonly stub?: number; readonly thread: string; readonly across: number; readonly screws: number; readonly at: readonly XY[] }): Motor {
  return {
    label: m.label,
    words: `brushless outrunner BLDC drone quadcopter multirotor FPV plane propeller T-Motor ${m.words}`,
    shaft: { across: m.shaft[0], high: m.shaft[1], flat: 0 },
    holes: { across: m.across, deep: 1, at: m.at },
    solids: [
      { from: m.from, to: m.to, round: m.body },
      ...(m.foot ? [{ from: 0, to: m.foot[1], box: [19.5, 19.5] as const, corner: 3 }, { from: 0, to: m.from + 0.1, round: m.foot[0] }] : []),
      ...(m.stub ? [{ from: -m.stub, to: 1, round: m.shaft[0] }] : []),
    ],
    room: `it stands on a wall and screws ${m.thread} from the other side hold it, at ${places(m.at)}: they may go ${m.foot ? `${n(m.foot[1])}, no more, or they touch the part that turns` : 'about 3 in, no more, or they touch its windings'}; a hole of 8 in the middle leaves room for the end of its shaft${m.stub ? `, which stands ${n(m.stub)} out there` : ''}; its case is ${n(m.body)} across, turns, and ends ${n(m.to)} above the wall: keep 1 or more free round it, and a way for three wires; ${m.tip}, its end ${n(m.shaft[1])} above the wall`,
    mount: { shaft: 'away', round: 8, screws: m.screws },
  };
}
const CROSS: readonly XY[] = [[8, 0], [-8, 0], [0, 9.5], [0, -9.5]];
const M3x19 = { thread: 'M3', across: 3, screws: 3.4, at: square(19 / Math.SQRT2) } as const;
const M5 = 'its shaft of 5 has a thread M5 for a propeller and a nut';
const OUTRUNNERS: Readonly<Record<string, Motor>> = {
  MN2212: outrunner({ label: 'Brushless motor 2212 (T-Motor MN2212)', words: '2212 920KV 780KV 10 inch', body: 27.5, from: 0, to: 26.5, shaft: [4, 30], stub: 2.6, tip: 'its shaft is 4 across, and a holder for a propeller is screwed on its case', thread: 'M2.5', across: 2.5, screws: 2.9, at: CROSS }),
  AT2312: outrunner({ label: 'Brushless motor 2312, long shaft (T-Motor AT2312)', words: '2312 1150KV 1400KV fixed wing', body: 28.8, from: 0, to: 28, shaft: [4, 42.5], stub: 2, tip: 'its shaft is 4 across and takes a holder for a propeller', thread: 'M3', across: 3, screws: 3.4, at: CROSS }),
  'BL-2810': outrunner({ label: 'Brushless motor 2810 for 7 inch propellers (T-Motor)', words: '2810 900KV long range', body: 32.9, from: 6.4, to: 22.55, shaft: [5, 36.55], tip: M5, foot: [15, 3], ...M3x19 }),
  'BL-2812': outrunner({ label: 'Brushless motor 2812 for 7 to 8 inch propellers (T-Motor)', words: '2812 900KV long range', body: 32.9, from: 6.4, to: 24.55, shaft: [5, 38.55], tip: M5, foot: [15, 3], ...M3x19 }),
  'BL-3110': outrunner({ label: 'Brushless motor 3110 for 9 to 10 inch propellers (T-Motor)', words: '3110 1580KV', body: 37.5, from: 7.9, to: 25.1, shaft: [5, 42.1], tip: M5, foot: [15, 3.5], ...M3x19 }),
  'BL-3115': outrunner({ label: 'Brushless motor 3115 for 10 inch propellers (T-Motor)', words: '3115 900KV long range', body: 37.5, from: 7, to: 29.6, shaft: [5, 45.5], tip: M5, foot: [15, 3], ...M3x19 }),
};

export const MORE_MOTORS: Readonly<Record<string, Motor>> = { ...STEPPERS, ...SERVOS, ...GEARED, ...MABUCHI, ...OUTRUNNERS };
