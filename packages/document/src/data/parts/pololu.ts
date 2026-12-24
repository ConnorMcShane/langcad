// Small boards by Pololu, each from the dimension drawing that Pololu gives with it: drivers, regulators, relays, controllers and sensors.
import type { LibraryPart, Lump, PartGroup, PartTable, Port, XY } from './shape';

const FILES = 'https://www.pololu.com/file/';
/** The places of holes, measured in the drawing from the left and the front edge of the board. */
const from = (size: XY, holes: readonly XY[]): XY[] => holes.map(([x, y]) => [Number((x - size[0] / 2).toFixed(2)), Number((y - size[1] / 2).toFixed(2))]);

interface Carrier {
  readonly label: string;
  readonly group: PartGroup;
  readonly words: string;
  readonly size: XY;
  readonly thick: number;
  /** How high the pieces on it stand above the board, and how far they reach below it. */
  readonly up: number;
  readonly below?: number;
  /** From the left and the front edge. */
  readonly holes?: readonly XY[];
  readonly screw?: { readonly size: string; readonly across: number };
  readonly more?: readonly Lump[];
  /** A USB socket on the back edge: its middle, how wide, how far it goes in and how far it stands over the edge. */
  readonly usb?: { readonly name: string; readonly at: number; readonly wide: number; readonly deep: number; readonly out: number; readonly high: number };
  readonly file: string;
  readonly note?: string;
  readonly guessed?: string;
}

function carrier(c: Carrier): LibraryPart {
  const holes = from(c.size, c.holes ?? []);
  const screw = c.screw ?? { size: 'M2', across: 2.18 };
  const [w, h] = c.size;
  const ports: Port[] = c.usb ? [{ name: c.usb.name, edge: 'back', at: c.usb.at, wide: c.usb.wide, high: c.usb.high }] : [];
  return {
    label: c.label,
    group: c.group,
    words: `Pololu carrier board module ${c.words}`,
    sits: 'on',
    solids: [
      { from: 0, to: c.thick, box: c.size },
      { from: c.thick - 0.1, to: c.thick + c.up, box: [w * 0.5, h * 0.4] },
      ...(c.below ? [{ from: -c.below, to: 0.1, box: [w * 0.4, h * 0.4] as const }] : []),
      ...(c.usb ? [{ from: c.thick - 0.1, to: c.thick + c.usb.high, box: [c.usb.wide, c.usb.deep + c.usb.out] as const, at: [c.usb.at, h / 2 + (c.usb.out - c.usb.deep) / 2] as const }] : []),
      ...(c.more ?? []),
    ],
    ...(holes.length > 0 && { cuts: holes.map((at) => ({ from: -1, to: c.thick + 1, round: screw.across, at })), screws: { size: screw.size, at: holes } }),
    ...(ports.length > 0 && { ports }),
    note: [c.note, holes.length === 0 && 'it has no screw holes: it is held by its pins or in a pocket of its own size'].filter((x) => x).join('; ') || undefined,
    source: FILES + c.file,
    guessed: ['where the pieces on it lie and how wide they are', c.guessed].filter((x) => x).join(', '),
  };
}

const DC = 'DC motor driver H-bridge';
const STEP = 'stepper motor driver StepStick';
const DOWN = 'step-down buck voltage regulator DC-DC converter power';
const UP = 'step-up boost voltage regulator DC-DC converter power';
/** The two rows of pins under a board that is pushed into sockets. */
const legs = (row: number, long: number, deep: number): Lump[] => [-1, 1].map((k): Lump => ({ from: -deep, to: 0.1, box: [2.5, long], at: [k * row, 0] }));

const DRIVERS: PartTable = {
  'pololu-drv8838': carrier({ label: 'DRV8838 motor driver, one motor (Pololu 2990)', group: 'Motor drivers', words: DC, size: [10.16, 12.7], thick: 1.02, up: 1.1, file: '0J818/drv8838-motor-driver-carrier-dimensions.pdf' }),
  'pololu-max14870': carrier({ label: 'MAX14870 motor driver, one motor (Pololu 2961)', group: 'Motor drivers', words: DC, size: [15.2, 12.7], thick: 1.02, up: 1.8, file: '0J1337/max14870-single-brushed-dc-motor-driver-carrier-dimensions.pdf' }),
  'pololu-drv8835': carrier({ label: 'DRV8835 motor driver, two motors (Pololu 2135)', group: 'Motor drivers', words: `${DC} dual`, size: [10.2, 17.8], thick: 1.02, up: 1.8, file: '0J1536/drv8835-dual-motor-driver-carrier-dimensions.pdf' }),
  'pololu-drv8833': carrier({ label: 'DRV8833 motor driver, two motors (Pololu 2130)', group: 'Motor drivers', words: `${DC} dual`, size: [12.7, 20.3], thick: 1.57, up: 1.8, file: '0J1615/drv8833-dual-motor-driver-carrier-dimensions.pdf' }),
  'pololu-tb6612': carrier({ label: 'TB6612FNG motor driver, two motors (Pololu 713)', group: 'Motor drivers', words: `${DC} dual`, size: [15.2, 20.3], thick: 1.02, up: 1.8, file: '0J1724/tb6612fng-dual-motor-driver-carrier-dimensions.pdf' }),
  'pololu-a4988': carrier({ label: 'A4988 stepper driver (Pololu 1182)', group: 'Motor drivers', words: `${STEP} 3D printer CNC`, size: [15.2, 20.3], thick: 1.57, up: 1.8, more: legs(6.35, 20.3, 8.5), file: '0J1082/a4988-stepper-motor-driver-carrier-dimension-diagram.pdf', note: 'drawn with its pins, 8.5 below the board in two rows 12.7 apart; a heat sink on it comes on top' }),
  'pololu-drv8825': carrier({ label: 'DRV8825 stepper driver (Pololu 2133)', group: 'Motor drivers', words: `${STEP} 3D printer CNC`, size: [15.2, 20.3], thick: 1.57, up: 1.8, more: legs(6.35, 20.3, 8.5), file: '0J1075/drv8825-stepper-motor-driver-carrier-high-current-dimension-diagram.pdf', note: 'drawn with its pins, 8.5 below the board in two rows 12.7 apart; a heat sink on it comes on top' }),
  'pololu-vnh5019': carrier({ label: 'VNH5019 motor driver, 12 A (Pololu 1451)', group: 'Motor drivers', words: `${DC} high power`, size: [27.9, 38.1], thick: 1.57, up: 6.1, holes: [[2.5, 2.5], [25.4, 33]], file: '0J1076/vnh5019-motor-driver-carrier-dimension-diagram.pdf' }),
  'pololu-g2-18v25': carrier({ label: 'G2 high-power motor driver 18v25 (Pololu 2994)', group: 'Motor drivers', words: `${DC} 25 A 24v21`, size: [20.3, 33], thick: 1.57, up: 8, below: 1, holes: [[2.3, 24.7], [18, 8.9]], file: '0J1117/pololu-g2-high-power-motor-driver-18v25-24v21-dimension-diagram.pdf', note: 'the 24v21 (2995) has the same sizes' }),
  'pololu-stepper-36v4': carrier({ label: 'High-power stepper driver 36v4 (Pololu 3730)', group: 'Motor drivers', words: 'stepper motor driver NEMA 23 DRV8711', size: [33, 30.5], thick: 1.57, up: 6.1, holes: [[30.5, 28], [30.5, 2.5]], file: '0J2088/pololu-high-power-stepper-motor-driver-dimensions.pdf' }),
  'pololu-tic-t825': carrier({ label: 'Tic T825 USB stepper controller (Pololu 3131)', group: 'Motor drivers', words: 'stepper motor controller USB I2C serial', size: [38.1, 26.7], thick: 1.57, up: 8, below: 1.4, holes: [[35.6, 24.2], [5.1, 2.5]], usb: { name: 'micro USB', at: -11.45, wide: 8, deep: 5, out: 1.4, high: 2.8 }, file: '0J1747/tic-stepper-motor-controller-dimensions.pdf', note: 'with its terminal blocks and pins soldered on (3130) it stands 8.5 above the board', guessed: 'how high its USB socket is' }),
  'pololu-jrk-21v3': carrier({ label: 'Jrk G2 21v3 USB motor controller with feedback (Pololu 3142)', group: 'Motor drivers', words: 'DC motor servo position speed controller', size: [25.4, 30.5], thick: 1.57, up: 6.1, below: 1.8, holes: [[22.85, 27.95], [2.55, 2.55], [22.85, 2.55]], usb: { name: 'micro USB', at: -5.1, wide: 8, deep: 5, out: 1.4, high: 2.8 }, file: '0J1547/jrk-g2-21v3-dimensions.pdf', note: 'with its terminal blocks and pins soldered on (3143) it stands 8.5 above the board', guessed: 'how high its USB socket is' }),
  'pololu-micro-maestro': carrier({ label: 'Micro Maestro USB servo controller, 6 servos (Pololu 1350)', group: 'Motor drivers', words: 'RC servo driver PWM robot', size: [21.6, 30.5], thick: 1.57, up: 1.5, below: 1.4, holes: [[2.5, 28], [19.1, 13.3]], more: [{ from: 1.5, to: 10.07, box: [15.2, 7.6], at: [0, -11.2] }], usb: { name: 'mini USB', at: 4.55, wide: 7.9, deep: 8.5, out: 0.7, high: 4.2 }, file: '0J1172/micro-maestro-6-channel-usb-servo-controller-dimensions.pdf', note: 'with the plugs of servos on its pins, leave 25 above it' }),
  'pololu-mini-maestro-12': carrier({ label: 'Mini Maestro USB servo controller, 12 servos (Pololu 1352)', group: 'Motor drivers', words: 'RC servo driver PWM robot', size: [27.9, 36.1], thick: 1.57, up: 1.5, below: 1.4, holes: [[2.5, 2.5], [15.2, 33.1]], more: [{ from: 1.5, to: 10.07, box: [7.6, 33], at: [9.9, 0] }], usb: { name: 'mini USB', at: -7.8, wide: 7.9, deep: 8.5, out: 0.7, high: 4.2 }, file: '0J1173/mini-maestro-12-channel-usb-servo-controller-dimensions.pdf', note: 'with the plugs of servos on its pins, leave 25 above it' }),
  'pololu-mini-maestro-24': carrier({ label: 'Mini Maestro USB servo controller, 24 servos (Pololu 1356)', group: 'Motor drivers', words: 'RC servo driver PWM robot', size: [27.9, 58.4], thick: 1.57, up: 1.5, below: 1.4, holes: [[2.5, 17.3], [15.2, 55.4]], more: [{ from: 1.5, to: 10.07, box: [7.6, 55], at: [9.9, 0] }], usb: { name: 'mini USB', at: -7.8, wide: 7.9, deep: 8.4, out: 0.8, high: 4.2 }, file: '0J1175/mini-maestro-24-channel-usb-servo-controller-dimensions.pdf', note: 'with the plugs of servos on its pins, leave 25 above it' }),
};

const REGULATORS: PartTable = {
  'pololu-s7v7f5': carrier({ label: 'S7V7F5 regulator, 5 V up or down (Pololu 2119)', group: 'Power', words: `${UP} ${DOWN}`, size: [8.9, 12.1], thick: 1.02, up: 1.3, file: '0J1730/pololu-s7v7f5-dimensions.pdf' }),
  'pololu-s7v8': carrier({ label: 'S7V8 regulator, up or down (Pololu 2122)', group: 'Power', words: `${UP} ${DOWN} 3.3V 5V`, size: [11.4, 16.5], thick: 1.02, up: 1.8, file: '0J1442/s7v8x-step-up-step-down-voltage-regulator-dimensions.pdf' }),
  'pololu-u1v11': carrier({ label: 'U1V11 regulator, step-up (Pololu 2562)', group: 'Power', words: `${UP} 3.3V 5V`, size: [11.4, 15.2], thick: 1.02, up: 1.8, file: '0J1674/step-up-voltage-regulator-u1v11x-dimensions.pdf' }),
  'pololu-u3v50': carrier({ label: 'U3V50 regulator, strong step-up (Pololu 2570)', group: 'Power', words: `${UP} 5V 6V 9V 12V 24V`, size: [15.2, 48.3], thick: 2.36, up: 8, holes: [[2.5, 45.8], [12.7, 2.5]], file: '0J1450/u3v50x-step-up-voltage-regulator-dimensions.pdf' }),
  'pololu-d24v10': carrier({ label: 'D24V10 regulator, step-down 1 A (Pololu 2831)', group: 'Power', words: `${DOWN} 3.3V 5V 9V 12V`, size: [12.7, 17.8], thick: 1.02, up: 2.8, file: '0J1662/d24v10fx-step-down-voltage-regulator-dimensions.pdf' }),
  'pololu-d24v22': carrier({ label: 'D24V22 regulator, step-down 2.5 A (Pololu 2858)', group: 'Power', words: `${DOWN} 3.3V 5V 6V 9V 12V`, size: [17.8, 17.8], thick: 1.02, up: 6, below: 1.1, holes: [[2.3, 15.5], [15.5, 2.3]], file: '0J1031/d24v22fx-step-down-voltage-regulator-dimension-diagram.pdf' }),
  'pololu-d24v50': carrier({ label: 'D24V50F5 regulator, step-down 5 V 5 A (Pololu 2851)', group: 'Power', words: DOWN, size: [17.8, 20.3], thick: 1.57, up: 6.1, below: 1.1, holes: [[2.2, 2.2], [15.7, 18.2]], file: '0J1436/d24v50f5-step-down-voltage-regulator-dimensions.pdf' }),
  'pololu-d30v30': carrier({ label: 'D30V30 regulator, step-down 3 A (Pololu 4892)', group: 'Power', words: `${DOWN} 3.3V 5V 6V 9V 12V`, size: [17.8, 20.3], thick: 1.57, up: 6.1, below: 1.4, holes: [[2.2, 2.2], [15.6, 18.1]], file: '0J2002/d30v30fx-step-down-voltage-regulators-dimensions.pdf' }),
  'pololu-d36v50': carrier({ label: 'D36V50 regulator, step-down 5 A (Pololu 4091)', group: 'Power', words: `${DOWN} 3.3V 5V 6V 9V 12V Raspberry Pi robot`, size: [25.4, 25.4], thick: 1.57, up: 6.1, below: 1.8, holes: [[2.15, 2.15], [23.25, 2.15], [23.25, 23.25]], file: '0J1732/d36v50fx-step-down-voltage-regulator-dimensions.pdf' }),
  'pololu-d24v90': carrier({ label: 'D24V90F5 regulator, step-down 5 V 9 A (Pololu 2866)', group: 'Power', words: `${DOWN} LED strip Raspberry Pi robot`, size: [20.3, 40.6], thick: 1.57, up: 6.1, holes: [[2.55, 2.5], [17.75, 2.5], [17.75, 38.1], [2.55, 38.1]], file: '0J1581/step-down-voltage-regulator-d24vxf5-dimensions.pdf' }),
};

const SWITCHES: PartTable = {
  'pololu-relay-1': carrier({ label: 'Relay board, one relay (Pololu 2480)', group: 'Power', words: 'relay module SPDT sugar cube 5V switch', size: [25.4, 29.2], thick: 1.57, up: 15.5, holes: [[2.55, 2.55], [22.85, 2.55], [22.85, 26.65], [2.55, 26.65]], file: '0J1889/pololu-spdt-relay-carrier-dimensions.pdf', note: 'for low voltage in a project of your own; the relay modules of other makers have other holes', guessed: 'how high it is with its relay (15.5 above the board)' }),
  'pololu-relay-2': carrier({ label: 'Relay board, two relays (Pololu 2485)', group: 'Power', words: 'relay module SPDT sugar cube 5V switch dual', size: [38.1, 45.7], thick: 1.57, up: 15.5, holes: [[3.8, 3.8], [34.3, 3.8], [34.3, 41.9], [3.8, 41.9]], screw: { size: 'M3', across: 3.18 }, file: '0J1863/pololu-2-channel-spdt-relay-carrier-dimensions.pdf', note: 'for low voltage in a project of your own; the relay modules of other makers have other holes', guessed: 'how high it is with its relays (15.5 above the board)' }),
  'pololu-solid-state-relay': carrier({ label: 'Solid state relay, 30 V 11 A (Pololu 5421)', group: 'Power', words: 'SSR MOSFET switch isolated', size: [8.1, 20.3], thick: 1.02, up: 2.3, file: '0J2157/pololu-isolated-solid-state-relay-switch-spst-dimensions.pdf' }),
  'pololu-power-button': carrier({ label: 'Power switch with a push button (Pololu 2808)', group: 'Power', words: 'on off soft latch pushbutton MOSFET', size: [15.2, 17.8], thick: 1.02, up: 1.9, file: '0J1101/mini-pushbutton-power-switch-with-reverse-voltage-protection-dimension-diagram.pdf' }),
  'pololu-power-slide-switch': carrier({ label: 'Power switch with a slide (Pololu 2810)', group: 'Power', words: 'on off slide switch MOSFET', size: [15.2, 15.2], thick: 1.02, up: 1.4, more: [{ from: 0.9, to: 2.42, box: [2, 2], at: [0, -7.5] }], file: '0J1103/mini-mosfet-slide-switch-with-reverse-voltage-protection-dimension-diagram.pdf', note: 'its slide stands 0.9 out of the front edge, in the middle', guessed: 'how wide its slide is' }),
};

const SENSORS: PartTable = {
  'pololu-vl53l0x': carrier({ label: 'VL53L0X or VL53L1X distance sensor (Pololu 2490, 3415)', group: 'Sensors', words: 'time of flight laser ToF range', size: [12.7, 17.8], thick: 1.02, up: 1.2, holes: [[10.2, 15.3], [10.2, 2.5]], file: '0J1194/vl53l0x-vl53l1x-vl53l3cx-vl53l4cd-carrier-dimension-diagram.pdf', note: 'its sensor looks out at x = 0.6, y = 0; the VL53L3CX (3416) and VL53L4CD (3692) have the same board; boards of other makers have other holes' }),
  'pololu-qtr-1': carrier({ label: 'QTR line sensor, one (Pololu 4101)', group: 'Sensors', words: 'reflectance infrared IR line follower robot', size: [5.1, 20], thick: 1.02, up: 1.5, below: 1.1, holes: [[2.55, 17.5]], file: '0J1552/qtr-qtrx-dimensions.pdf', note: 'its sensor is at y = 2.2' }),
  'pololu-acs724': carrier({ label: 'ACS724 current sensor (Pololu 4040 to 4049)', group: 'Sensors', words: 'hall amp current', size: [17.8, 20.3], thick: 1.57, up: 1.9, holes: [[2.55, 2.5], [15.25, 2.5]], file: '0J1989/acs724-current-sensor-carrier-dimensions.pdf', note: 'two holes of 3.56 for the wires at (-5.1, 6.3) and (5.1, 6.3)' }),
};

const CONTROLLERS: PartTable = {
  'pololu-a-star-micro': carrier({ label: 'A-Star 32U4 Micro (Pololu 3101)', group: 'Boards', words: 'Arduino compatible ATmega32U4 small', size: [15.24, 25.4], thick: 1.02, up: 1.5, below: 0.9, usb: { name: 'micro USB', at: 0, wide: 8.1, deep: 4.3, out: 1.3, high: 2.8 }, file: '0J747/pololu-a-star-32u4-micro-dimension-diagram.pdf' }),
};

export const POLOLU: PartTable = { ...DRIVERS, ...REGULATORS, ...SWITCHES, ...SENSORS, ...CONTROLLERS };
