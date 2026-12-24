// Computers and microcontrollers.
import { board, corners, type Lump, type PartTable, type XY } from './shape';

/** The four holes of a full-size Raspberry Pi, from its middle. */
const PI_HOLES: readonly XY[] = [[-39, -24.5], [19, -24.5], [19, 24.5], [-39, 24.5]];
const PI_PINS: Lump = { from: 1.4, to: 10, box: [50.8, 5], at: [-10, 24.5] };

export const BOARDS: PartTable = {
  'raspberry-pi-5': {
    label: 'Raspberry Pi 5',
    group: 'Boards',
    words: 'computer single board RPi Pi5',
    ...board([85, 56], 1.5, 3, { size: 'M2.5', across: 2.7, at: PI_HOLES }, [
      { name: 'USB-C power', edge: 'front', at: -31.3, wide: 9, high: 3.2, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -16.7, wide: 7, high: 3.4, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -3.3, wide: 7, high: 3.4, deep: 6, out: 1.2 },
      { name: 'Ethernet', edge: 'right', at: -17.8, wide: 16, high: 13.5, deep: 18, out: 3 },
      { name: 'USB', edge: 'right', at: 1.1, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'USB', edge: 'right', at: 19, wide: 15, high: 16, deep: 15, out: 3 },
    ], [PI_PINS]),
    note: 'its pins stand 8.5 high along the back; its power button is on the left edge at y = -9.6; it gets hot: leave air above it, and more for a cooler',
    source: 'https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf',
    guessed: 'how wide and how deep the sockets are, how high USB and Ethernet are (as on the Pi 4), and how thick the board is',
  },
  'raspberry-pi-4': {
    label: 'Raspberry Pi 4 Model B',
    group: 'Boards',
    words: 'computer single board RPi Pi4',
    ...board([85, 56], 1.5, 3, { size: 'M2.5', across: 2.7, at: PI_HOLES }, [
      { name: 'USB-C power', edge: 'front', at: -31.3, wide: 9, high: 3.2, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -16.5, wide: 7, high: 3, deep: 6, out: 1.2 },
      { name: 'micro HDMI', edge: 'front', at: -3, wide: 7, high: 3, deep: 6, out: 1.2 },
      { name: 'audio jack', edge: 'front', at: 11.5, wide: 7, high: 6, deep: 12, out: 2.5 },
      { name: 'USB', edge: 'right', at: -19, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'USB', edge: 'right', at: -1, wide: 15, high: 16, deep: 15, out: 3 },
      { name: 'Ethernet', edge: 'right', at: 17.75, wide: 16, high: 13.5, deep: 18, out: 3 },
    ], [PI_PINS]),
    note: 'its pins stand 8.5 high along the back',
    source: 'https://datasheets.raspberrypi.com/rpi4/raspberry-pi-4-mechanical-drawing.pdf',
    guessed: 'how wide and how deep the sockets are, how far they stand over the edge, and how thick the board is',
  },
  'raspberry-pi-pico': {
    label: 'Raspberry Pi Pico',
    group: 'Boards',
    words: 'microcontroller micro controller RP2040 RPi',
    ...board([21, 51], 1, 0, { size: 'M2', across: 2.1, at: corners(5.7, 23.5) }, [{ name: 'micro USB', edge: 'back', at: 0, wide: 8, high: 2.8, deep: 4.3, out: 1.3 }]),
    note: 'pins that are soldered on stand below it',
    source: 'https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008308-DS-1-pico-product-brief.pdf',
    guessed: 'how high the socket is, how thick the board is, and the holes at the far end, taken as 2 from the edge like the near ones',
  },
  'arduino-uno': {
    label: 'Arduino Uno R3',
    group: 'Boards',
    words: 'microcontroller micro controller ATmega328',
    ...board([68.6, 53.4], 1.6, 0, { size: 'M3', across: 3.2, at: [[-19.06, 24.13], [31.74, 8.89], [31.74, -19.05], [-20.33, -24.13]] }, [
      { name: 'USB-B', edge: 'left', at: 11.4, wide: 12, high: 10.9, deep: 9.9, out: 6.2 },
      { name: 'power jack', edge: 'left', at: -19.1, wide: 9, high: 11, deep: 12, out: 1.8 },
    ], [{ from: 1.5, to: 10.1, box: [45, 2.5], at: [7.5, 24.1] }, { from: 1.5, to: 10.1, box: [36, 2.5], at: [11.7, -24.1] }]),
    note: 'its rows of pins stand 8.5 high',
    source: 'https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf',
    guessed: 'its outline (from shops), the place and size of its sockets and pin rows, and the hole at the front left, whose place along x is not in the drawing',
  },
};
