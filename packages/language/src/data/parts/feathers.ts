// Small controller boards by Adafruit: the Feather family, which stacks, and the smaller ones. Sizes in inches, as they are drawn.
import type { LibraryPart, Lump, PartTable, Port } from './shape';
import { back, four, mm, small } from './small';

const C: Port = { name: 'USB-C', edge: 'left', at: 0, wide: 9, high: 3.2 };
const MICRO: Port = { name: 'micro USB', edge: 'left', at: 0, wide: 8, high: 2.8 };
/** A USB socket at the left edge of a board so many inches long. */
const plug = (p: Port, long: number): Lump => ({ from: 1.5, to: 1.6 + p.high, box: p === C ? [7.3, 9] : [5.5, 7.6], at: [-mm(long / 2) + (p === C ? 2.35 : 2), 0] });

/** A Feather: 2.0 x 0.9 inch, two holes of 2.5 by the USB socket and two of 2.3 at the other end, `far` apart. */
function feather(name: string, words: string, usb: Port, far: number, high: number, guide: string, module: readonly Lump[] = []): LibraryPart {
  const near = [[-mm(0.9), -mm(0.35)], [-mm(0.9), mm(0.35)]] as const;
  const end = [[mm(0.9), -mm(far / 2)], [mm(0.9), mm(far / 2)]] as const;
  const p = small({ label: `Feather ${name} (Adafruit)`, group: 'Boards', words, size: [2, 0.9], holes: [], qt: false, high, guide, more: [plug(usb, 2), { from: 1.5, to: Number(high.toFixed(2)), box: [8, 7.5], at: [-mm(0.57), 7.2] }, ...module] });
  return {
    ...p,
    words: `Adafruit microcontroller micro controller ${words}`,
    cuts: [...near.map((at) => ({ from: -1, to: 3, round: 2.54, at })), ...end.map((at) => ({ from: -1, to: 3, round: 2.29, at }))],
    screws: { size: 'M2', at: [...near, ...end] },
    ports: [usb, { name: 'battery', edge: 'back', at: -mm(0.57), wide: 8, high: 5.6 }],
    note: 'its battery plug goes in from the back edge; the two holes by the USB socket also take M2.5; pins that are soldered on stand below it, and its add-on boards (FeatherWings) have the same size',
    guessed: 'the thickness of the board (1.6), and the size of its sockets and of the pieces on it',
  };
}

const RADIO: Lump = { from: 1.5, to: 4.7, box: [25.5, 18], at: [mm(1) - 11.5, 0] };

/** One without screw holes. `long` along the USB socket. */
const bare = (label: string, words: string, long: number, wide: number, usb: Port, high: number, guide: string): LibraryPart => ({
  ...small({ label: `${label} (Adafruit)`, group: 'Boards', words, size: [long, wide], holes: [], qt: false, high, more: [plug(usb, long)], ports: [usb], guide, guessed: 'the size of its socket' }),
  words: `Adafruit microcontroller micro controller ${words}`,
  note: 'it has no screw holes: it is held by its pins, or by walls or clips round it',
});

export const FEATHERS: PartTable = {
  'feather-huzzah32': feather('HUZZAH32, ESP32', 'ESP32 WiFi Bluetooth IoT', MICRO, 0.75, 7.3, 'adafruit-huzzah32-esp32-feather', [RADIO]),
  'feather-esp32-v2': feather('ESP32 V2', 'ESP32 WiFi Bluetooth IoT STEMMA QT', C, 0.75, 7.2, 'adafruit-esp32-feather-v2'),
  'feather-esp32-s3': feather('ESP32-S3', 'ESP32 WiFi Bluetooth IoT STEMMA QT', C, 0.75, 7.2, 'adafruit-esp32-s3-feather', [RADIO]),
  'feather-esp32-s2': feather('ESP32-S2', 'ESP32 WiFi IoT STEMMA QT', C, 0.75, 7.2, 'adafruit-esp32-s2-feather', [RADIO]),
  'feather-huzzah-esp8266': feather('HUZZAH, ESP8266', 'ESP8266 WiFi IoT', MICRO, 0.75, 7.2, 'adafruit-feather-huzzah-esp8266', [RADIO]),
  'feather-rp2040': feather('RP2040', 'RP2040 Pico STEMMA QT', C, 0.7, 7.5, 'adafruit-feather-rp2040-pico'),
  'feather-nrf52840': feather('nRF52840 Express', 'nRF52840 Bluetooth BLE', MICRO, 0.7, 7.2, 'introducing-the-adafruit-nrf52840-feather'),
  'feather-stm32f405': feather('STM32F405 Express', 'STM32 F405 ARM STEMMA QT microSD', C, 0.7, 7.2, 'adafruit-stm32f405-feather-express'),
  'qt-py-samd21': bare('QT Py SAMD21', 'SAMD21 tiny small Seeed XIAO STEMMA QT', 0.81, 0.7, C, 5.8, 'adafruit-qt-py'),
  'qt-py-rp2040': bare('QT Py RP2040', 'RP2040 tiny small STEMMA QT', 0.82, 0.7, C, 5.8, 'adafruit-qt-py-2040'),
  'qt-py-esp32-s3': bare('QT Py ESP32-S3', 'ESP32 WiFi Bluetooth tiny small STEMMA QT', 0.82, 0.7, C, 5.7, 'adafruit-qt-py-esp32-s3'),
  'qt-py-esp32-c3': bare('QT Py ESP32-C3', 'ESP32 WiFi Bluetooth tiny small STEMMA QT', 0.82, 0.7, C, 5.7, 'adafruit-qt-py-esp32-c3-wifi-dev-board'),
  'itsybitsy-m4': bare('ItsyBitsy M4', 'SAMD51 small', 1.4, 0.7, MICRO, 4.2, 'introducing-adafruit-itsybitsy-m4'),
  'itsybitsy-rp2040': bare('ItsyBitsy RP2040', 'RP2040 small', 1.4, 0.7, MICRO, 4.2, 'adafruit-itsybitsy-rp2040'),
  'huzzah-esp8266-breakout': small({ label: 'HUZZAH ESP8266 breakout (Adafruit)', group: 'Boards', words: 'microcontroller WiFi IoT ESP-12', size: [1, 1.5], holes: four(0.8, 1.3), qt: false, high: 4.8, more: [{ from: 1.5, to: 4.8, box: [16, 24], at: [0, 7] }], guide: 'adafruit-huzzah-esp8266-breakout', guessed: 'how high its radio module is', note: 'it has no USB socket' }),
  'motor-featherwing': small({ label: 'Motor FeatherWing, 4 DC or 2 stepper motors (Adafruit)', group: 'Motor drivers', words: 'TB6612 H-bridge Feather shield robot', size: [2, 0.9], holes: four(1.8, 0.7), qt: false, high: 3, guide: 'adafruit-stepper-dc-motor-featherwing', guessed: 'how high it is', note: 'it goes on a Feather board; its terminal blocks are loose and about 10 high' }),
  'neopixel-featherwing': small({ label: 'NeoPixel FeatherWing, 4 x 8 LEDs (Adafruit)', group: 'Lights', words: 'RGB LED matrix grid Feather shield', size: [2, 0.9], holes: [...back(1.8, 0.35), ...back(1.8, -0.35)], qt: false, high: 2.7, more: [{ from: 1.5, to: 2.7, box: [40, 19] }], guide: 'adafruit-neopixel-featherwing', note: 'it goes on a Feather board' }),
};
