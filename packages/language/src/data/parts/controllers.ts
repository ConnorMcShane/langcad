// More computers and microcontrollers: Raspberry Pi, Arduino, ESP32 and Teensy, and the big Raspberry Pi camera.
import { board, corners, type LibraryPart, type Lump, type PartTable, type XY } from './shape';

const PI = 'https://pip-assets.raspberrypi.com/categories/';
const ARDUINO = 'https://docs.arduino.cc/resources/datasheets/';

type Usb = { readonly name: string; readonly edge: 'left' | 'right' | 'front' | 'back'; readonly at: number; readonly wide: number; readonly high: number; readonly deep: number; readonly out: number };

/** A narrow board. Its holes are too small for the screws that people have, so they are drawn and named, but no screws are asked for. */
const slim = (p: { readonly label: string; readonly words: string; readonly size: XY; readonly thick: number; readonly usb: Usb; readonly holes?: number; readonly more?: readonly Lump[]; readonly note: string; readonly source: string; readonly guessed: string }): LibraryPart => ({
  label: p.label, group: 'Boards', words: `microcontroller micro controller ${p.words}`, sits: 'on',
  ...(({ solids, ports }) => ({ solids, ports }))(board(p.size, p.thick, 0, { size: 'M2', across: 2, at: [] }, [p.usb], p.more)),
  ...(p.holes && { cuts: corners(20.32, 7.62).map((at) => ({ from: -1, to: p.thick + 1, round: p.holes!, at })) }),
  note: p.note, source: p.source, guessed: p.guessed,
});

const nano = (label: string, words: string, long: number, usb: Usb, file: string, guessed: string): LibraryPart => slim({
  label, words, size: [long, 17.78], thick: 1.6, usb, holes: 1.65,
  note: 'its four holes of 1.65 at (20.32, 7.62) and round the middle are for M1.6 or for pegs of 1.4; a slot along its long edges holds it as well; pins that are soldered on stand below it',
  source: `${ARDUINO}${file}`, guessed: `how thick the board is, ${guessed}`,
});

const unoR4 = (label: string, words: string, file: string): LibraryPart => ({
  label, group: 'Boards', words: `microcontroller micro controller Renesas ${words}`,
  ...board([68.58, 53.34], 1, 0, { size: 'M3', across: 3.2, at: [[-19.05, 24.13], [31.75, 8.89], [31.75, -19.05], [-20.32, -24.13]] }, [
    { name: 'USB-C', edge: 'left', at: 11.2, wide: 9, high: 3.2, deep: 7.5, out: 0.8 },
    { name: 'power jack', edge: 'left', at: -19.1, wide: 9, high: 11, deep: 12, out: 1.8 },
  ], [{ from: 0.9, to: 9.5, box: [47.7, 2.5], at: [6.87, 24.1] }, { from: 0.9, to: 9.5, box: [38.6, 2.5], at: [11.43, -24.1] }]),
  note: 'its rows of pins stand 8.5 high; it has the size and the holes of the Uno R3',
  source: `${ARDUINO}${file}`, guessed: 'how wide its USB-C socket is, and its power jack, which its drawing leaves out: taken as on the Uno R3',
});

const teensy = (label: string, words: string, long: number, drawing: string): LibraryPart => slim({
  label, words: `Teensy PJRC synth audio MIDI ${words}`, size: [long, 17.78], thick: 1.57, usb: { name: 'micro USB', edge: 'left', at: 0, wide: 7.5, high: 2.5, deep: 4.3, out: 0.7 },
  more: [{ from: 1.5, to: 4.07, box: [3, 3], at: [-long / 2 + 1.27 + (long > 50 ? 41.66 : 29.21), 0] }],
  note: 'it has no holes for screws: hold it by its long edges in two slots, or by its pins; the button on it must stay in reach', source: `https://www.pjrc.com/teensy/${drawing}`, guessed: 'how wide its button is',
});

/** Camera Module 3: its lens is at (0, 2.5), and the socket for its cable is behind the back edge. */
const camera = (label: string, words: string, lens: number, high: number, housing: number, file: string): LibraryPart => {
  const at: XY[] = [[-10.5, -9.93], [10.5, -9.93], [10.5, 2.57], [-10.5, 2.57]];
  return {
    label, group: 'Sensors', words: `camera photo video ${words}`, sits: 'on',
    solids: [{ from: 0, to: 1.12, box: [25, 23.86], corner: 2 }, { from: 1, to: 1.12 + housing, box: [10.8, 10.8], at: [0, 2.47] }, { from: 1, to: 1.12 + high, round: lens, at: [0, 2.47] }, { from: 1, to: 3, box: [8.9, 7.3], at: [1, -6.5] }, { from: -2.75, to: 0.1, box: [19.61, 5.71], at: [0, 9.07] }],
    cuts: at.map((a) => ({ from: -1, to: 2, round: 2.2, at: a })),
    screws: { size: 'M2', at },
    note: 'its lens is at (0, 2.47) and looks along facing: give it a round hole in the wall that gets wider outwards; its flat cable leaves behind the back edge',
    source: `https://pip-assets.raspberrypi.com/categories/1207-design-files/documents/${file}`, guessed: 'how high the flat cable on its front is',
  };
};

const NUCLEO = board([70, 82.5], 1.6, 2, { size: 'M3', across: 3.2, at: [[-24.13, 13.32], [24.13, 12.05], [8.89, -38.75]] }, [{ name: 'mini USB', edge: 'back', at: 12.1, wide: 7.7, high: 4, deep: 7.7, out: 1.5 }]);

export const CONTROLLERS: PartTable = {
  'raspberry-pi-3b-plus': {
    label: 'Raspberry Pi 3 Model B+', group: 'Boards', words: 'computer single board RPi Pi3',
    ...board([85, 56], 1.5, 3, { size: 'M2.5', across: 2.75, at: [[-39, -24.5], [19, -24.5], [19, 24.5], [-39, 24.5]] }, [
      { name: 'micro USB power', edge: 'front', at: -31.9, wide: 8, high: 3, deep: 5, out: 1.2 },
      { name: 'HDMI', edge: 'front', at: -10.5, wide: 15, high: 6.5, deep: 11, out: 1.5 },
      { name: 'audio jack', edge: 'front', at: 11, wide: 7, high: 6, deep: 12, out: 2.5 },
      { name: 'Ethernet', edge: 'right', at: -17.75, wide: 16, high: 13.5, deep: 19, out: 2 },
      { name: 'USB', edge: 'right', at: 1, wide: 15, high: 16, deep: 15, out: 2 },
      { name: 'USB', edge: 'right', at: 19, wide: 15, high: 16, deep: 15, out: 2 },
    ], [{ from: 1.4, to: 10, box: [50.8, 5], at: [-10, 24.5] }]),
    note: 'its pins stand 8.5 high along the back',
    source: `${PI}532-raspberry-pi-3-model-b/documents/RP-008337-DS-2-raspberry-pi-3-b-plus-mechanical-drawing.pdf`,
    guessed: 'how wide and how deep the sockets are, how far they stand over the edge, and how thick the board is',
  },
  'raspberry-pi-zero-2w': {
    label: 'Raspberry Pi Zero 2 W', group: 'Boards', words: 'computer single board RPi Pi0 small wifi',
    ...board([65, 30], 1.4, 3, { size: 'M2.5', across: 2.75, at: corners(29, 11.5) }, [
      { name: 'mini HDMI', edge: 'front', at: -20.1, wide: 11.5, high: 3.4, deep: 7, out: 0.6 },
      { name: 'micro USB', edge: 'front', at: 8.9, wide: 8, high: 2.8, deep: 5, out: 1 },
      { name: 'micro USB power', edge: 'front', at: 21.5, wide: 8, high: 2.8, deep: 5, out: 1 },
    ]),
    note: 'pins along the back, when soldered on, stand 8.5 high; its card goes in on the left and its camera cable on the right',
    source: `${PI}584-raspberry-pi-zero-2-w/documents/RP-008358-DS-1-raspberry-pi-zero-2-w-mechanical-drawing.pdf`,
    guessed: 'how wide its holes are (as on the other models), how big the sockets are, and how thick the board is',
  },
  'raspberry-pi-pico-2': {
    label: 'Raspberry Pi Pico 2', group: 'Boards', words: 'microcontroller micro controller RP2350 RPi Pico 2 W',
    ...board([21, 51], 1, 0, { size: 'M2', across: 2.1, at: corners(5.7, 23.5) }, [{ name: 'micro USB', edge: 'back', at: 0, wide: 8, high: 2.8, deep: 4.3, out: 1.3 }]),
    note: 'pins that are soldered on stand below it, in two rows 17.78 apart',
    source: `${PI}1005-raspberry-pi-pico-2/documents/RP-008299-DS-3-pico-2-datasheet.pdf`, guessed: 'how high the socket is',
  },
  'raspberry-pi-camera-3': camera('Raspberry Pi Camera Module 3', 'autofocus module 2 same board', 5.75, 6.98, 3.88, 'RP-008153-DS-1-camera-module-3-standard-mechanical-drawing.pdf'),
  'raspberry-pi-camera-3-wide': camera('Raspberry Pi Camera Module 3 Wide', 'autofocus wide angle', 6.95, 8.3, 4.07, 'RP-008155-DS-1-camera-module-3-wide-mechanical-drawing.pdf'),
  'raspberry-pi-hq-camera': {
    label: 'Raspberry Pi High Quality Camera, CS mount', group: 'Sensors', words: 'camera photo video lens C mount HQ', sits: 'on',
    solids: [{ from: 0, to: 1.4, box: [38, 38], corner: 1.5 }, { from: 1.3, to: 11.75, round: 30.75 }, { from: 11.7, to: 13, round: 36 }, { from: 12.9, to: 18.75, round: 30.75 }, { from: 0, to: 11.75, box: [13.97, 12.3], at: [0, -25.05] }, { from: -2.75, to: 0.1, box: [21, 5.7], at: [0, -16.1] }],
    cuts: corners(15, 15).map((at) => ({ from: -1, to: 1.5, round: 2.5, at })),
    screws: { size: 'M2.5', at: corners(15, 15) },
    note: 'its lens is bought apart, screws into the ring and comes on top of this; the foot at the front takes a tripod screw and can be taken off; its cable leaves below the foot',
    source: `${PI}659-raspberry-pi-high-quality-camera/documents/RP-008200-DS-1-hq-camera-cs-mechanical-drawing.pdf`,
    guessed: 'how wide the socket for the cable is, how far the foot sticks out (from the M12 version), and the width of its housing, which has some ribs',
  },
  'raspberry-pi-hq-camera-m12': {
    label: 'Raspberry Pi High Quality Camera, M12 mount', group: 'Sensors', words: 'camera photo video lens HQ', sits: 'on',
    solids: [{ from: 0, to: 1.4, box: [38, 38], corner: 1.5 }, { from: 1.3, to: 11.53, round: 34.8 }, { from: 11.5, to: 16.43, round: 15.95 }, { from: 0, to: 11.5, box: [13.97, 12.3], at: [0, -25.05] }, { from: -2.75, to: 0.1, box: [21, 5.7], at: [0, -16.1] }],
    cuts: corners(15, 15).map((at) => ({ from: -1, to: 12, round: 2.75, at })),
    screws: { size: 'M2.5', at: corners(15, 15) },
    note: 'its lens is bought apart and comes on top of this; the foot at the front takes a tripod screw and can be taken off; its cable leaves below the foot',
    source: `${PI}659-raspberry-pi-high-quality-camera/documents/RP-008201-DS-1-hq-camera-m12-mechanical-drawing.pdf`,
    guessed: 'how wide the socket for the cable is, and how thick the board is (as on the CS version)',
  },
  'arduino-uno-r4-minima': unoR4('Arduino Uno R4 Minima', 'RA4M1', 'ABX00080-datasheet.pdf'),
  'arduino-uno-r4-wifi': unoR4('Arduino Uno R4 WiFi', 'RA4M1 ESP32 wireless bluetooth LED matrix', 'ABX00087-datasheet.pdf'),
  'arduino-nano': slim({
    label: 'Arduino Nano', words: 'ATmega328 small', size: [43.2, 18], thick: 1.6, holes: 1.8, usb: { name: 'mini USB', edge: 'right', at: 0, wide: 7.7, high: 4, deep: 7.5, out: 1.7 },
    more: [{ from: 1.5, to: 10, box: [5, 7.62], at: [-18.6, 0] }, ...[-7.62, 7.62].map((y) => ({ from: -11, to: 0.1, box: [37.6, 2.5] as const, at: [0, y] as const }))],
    note: 'drawn with its pins, which stand 11 below it in two rows 15.24 apart; its four holes of 1.8 at (20.32, 7.62) and round the middle are for M1.6; copies differ a little, and many have USB-C',
    source: `${ARDUINO}A000005-datasheet.pdf`, guessed: 'how big its USB socket is and how far it stands out, and how long its pins are',
  }),
  'arduino-nano-33-iot': nano('Arduino Nano 33 IoT', 'SAMD21 wifi bluetooth', 43.16, { name: 'micro USB', edge: 'left', at: 0, wide: 7.5, high: 2.8, deep: 4.2, out: 1.4 }, 'ABX00027-datasheet.pdf', 'and how big its USB socket is'),
  'arduino-nano-esp32': nano('Arduino Nano ESP32', 'ESP32-S3 wifi bluetooth', 43.18, { name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2, deep: 6.5, out: 1.2 }, 'ABX00083-datasheet.pdf', 'and where its USB-C socket is and how big, taken as in the middle of the short edge'),
  'esp32-devkitc': slim({
    label: 'ESP32-DevKitC V4 (Espressif)', words: 'ESP32 WROOM wifi bluetooth devkit NodeMCU', size: [27.94, 48.26], thick: 1.6, usb: { name: 'micro USB', edge: 'front', at: 0, wide: 7.5, high: 2.8, deep: 5, out: 0.8 },
    more: [{ from: 1.5, to: 4.8, box: [18, 25.5], at: [0, 17.42] }, ...[-12.7, 12.7].map((x) => ({ from: -11, to: 0.1, box: [2.5, 48.2] as const, at: [x, 0] as const }))],
    note: 'it has no holes for screws: hold it by its edges or by its pins, drawn 11 long below it in two rows 25.4 apart; its antenna stands 6 over the back edge: keep metal away from it. Boards of other makers called ESP32 DevKit differ in width and some have holes: measure yours',
    source: 'https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.pdf', guessed: 'all heights, how long its pins are, how thick the board is and how big the USB socket is',
  }),
  'teensy-4.1': teensy('Teensy 4.1', 'ethernet SD', 60.96, 'dimensions_teensy41.png'),
  'teensy-4.0': teensy('Teensy 4.0', 'small', 35.56, 'dimensions_teensy40.png'),
  'nucleo-64': {
    label: 'STM32 Nucleo-64 board (ST MB1136)', group: 'Boards', words: 'microcontroller micro controller STM32 F401RE F411RE F446RE F103RB L476RG ST-Link development board Arduino',
    ...(({ sits, cuts, screws, ports }) => ({ sits, cuts, screws, ports }))(NUCLEO),
    solids: [
      { from: 0, to: 1.6, box: [70, 80.5], corner: 2, at: [0, 1] }, { from: 0, to: 1.6, box: [33, 3], at: [-4.95, -39.75] }, ...NUCLEO.solids.slice(1),
      ...[-30.48, 30.48].map((x) => ({ from: -8, to: 10, box: [5.1, 48.3] as const, at: [x, -13.35] as const })),
      ...[-24.13, 24.13].map((x) => ({ from: 1.5, to: 10.1, box: [2.5, x < 0 ? 38 : 47] as const, at: [x, x < 0 ? -18.5 : -14] as const })),
    ],
    note: 'its two double rows of pins stand out on both sides: use posts of 9 or higher; its upper part, with the USB socket, can be broken off; one of its three holes is close to a row of pins: a screw with a small head goes there',
    source: 'https://mikrocontroller.ti.bfh.ch/_static/datasheets/nucleoF446re/um1724.pdf', guessed: 'how wide its holes are (3.2, as on an Arduino), how thick the board is, how high its rows of pins are on both sides, and how big its USB socket is; its place is measured off the drawing',
  },
  'nucleo-32': slim({
    label: 'STM32 Nucleo-32 board (ST MB1180)', words: 'STM32 G431KB L432KC F303K8 ST-Link development board Arduino Nano', size: [18.54, 50.29], thick: 1.6, usb: { name: 'micro USB', edge: 'back', at: 0, wide: 7.5, high: 2.6, deep: 5, out: 1.1 },
    note: 'it has no holes for screws: hold it by its long edges in two slots, or by its two rows of 15 pins, 15.24 apart, which stand out below it', source: 'https://www.st.com/resource/en/user_manual/um1956-stm32-nucleo32-boards-mb1180-stmicroelectronics.pdf', guessed: 'how thick the board is and how big its USB socket is',
  }),
  'sparkfun-pro-micro': slim({
    label: 'Pro Micro RP2350 (SparkFun)', words: 'SparkFun RP2040 ESP32-C3 small USB-C keyboard Qwiic', size: [33.02, 17.78], thick: 1, usb: { name: 'USB-C', edge: 'right', at: 0, wide: 9, high: 3.2, deep: 6, out: 1.27 },
    note: 'it has no holes for screws: hold it by its edges in a pocket, or by its pins; older ones with micro USB have the same outline', source: 'https://docs.sparkfun.com/SparkFun_Pro_Micro_RP2350/hardware_overview/', guessed: 'how thick the board is and how big its USB socket is',
  }),
  'sparkfun-thing-plus-esp32': {
    label: 'Thing Plus ESP32 WROOM, USB-C (SparkFun)', group: 'Boards', words: 'microcontroller micro controller SparkFun wifi bluetooth battery Qwiic Feather size',
    ...board([59.7, 22.86], 1.6, 2.5, { size: 'M2.5', across: 3, at: [[-27.31, -8.89], [-27.31, 8.89]] }, [
      { name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2, deep: 6, out: 1 },
      { name: 'Qwiic', edge: 'back', at: -20.96, wide: 6, high: 3, deep: 4.5, out: 0 },
      { name: 'battery', edge: 'back', at: -12.07, wide: 8, high: 6, deep: 7, out: 0 },
    ], [{ from: 1.5, to: 4.8, box: [25.5, 18], at: [15.85, 0] }]),
    note: 'its two holes are beside the USB socket: hold its other end, with the antenna, in a slot without metal near it', source: 'https://docs.sparkfun.com/SparkFun_Thing_Plus_ESP32_WROOM_C/hardware_overview/', guessed: 'how wide its holes are (its maker says they take a screw 4-40, which is 2.8), how thick the board is, and how big its sockets are',
  },
};
