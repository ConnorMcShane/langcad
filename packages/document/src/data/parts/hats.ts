// Boards that go on top of a Raspberry Pi, on its two rows of pins.
import { corners, type LibraryPart, type Lump, type PartTable, type Port, type XY } from './shape';

const THICK = 1.6;
/** The socket for the pins of the Pi, on the underside: its middle is 3.5 from the back edge. */
const UNDER = 5.5;

function hat(label: string, words: string, size: XY, holes: readonly XY[], guide: string, more: readonly Lump[], extra: { readonly ports?: readonly Port[]; readonly guessed?: string; readonly note?: string } = {}): LibraryPart {
  return {
    label,
    group: 'Add-on boards',
    words: `Raspberry Pi HAT bonnet add-on Adafruit ${words}`,
    sits: 'on',
    solids: [{ from: 0, to: THICK, box: size, corner: 3 }, { from: -UNDER, to: 0.1, box: [51, 5], at: [0, size[1] / 2 - 3.5] }, ...more],
    cuts: holes.map((at) => ({ from: -1, to: THICK + 1, round: 2.75, at })),
    screws: { size: 'M2.5', at: holes },
    ...(extra.ports && { ports: extra.ports }),
    note: [extra.note, `its holes lie above those of the Raspberry Pi; on a Pi 3, 4 or 5 its middle is at x = -10${size[1] < 40 ? ` and y = ${(28 - size[1] / 2).toFixed(1)}` : ''} from the middle of the Pi`].filter((x) => x).join('; '),
    source: `https://learn.adafruit.com/${guide}`,
    guessed: ['the thickness of the board, how wide its holes are (2.75, as the Pi asks), and the size of the pieces on it and of the socket under it', extra.guessed].filter((x) => x).join(', '),
  };
}

/** How far a hat of that height stands out above the underside of its board. */
const top = (high: number): number => high - UNDER;

export const HATS: PartTable = {
  'pi-motor-bonnet': hat('Motor bonnet for Raspberry Pi, 4 motors (Adafruit)', 'DC motor stepper driver TB6612 robot', [64.9, 30.48], corners(28.95, 11.55), 'adafruit-dc-and-stepper-motor-hat-for-raspberry-pi', [{ from: 1.5, to: top(14), box: [51, 7.5], at: [3, -11.4] }]),
  'pi-speaker-bonnet': hat('Speaker bonnet for Raspberry Pi, 2 x 3 W (Adafruit)', 'I2S amplifier stereo audio sound', [65, 30], corners(29, 11.5), 'adafruit-speaker-bonnet-for-raspberry-pi', [{ from: 1.5, to: 2.6, box: [20, 10], at: [-1, -3] }], { note: 'its terminal blocks for the speakers are loose and about 10 high' }),
  'pi-servo-bonnet': hat('Servo bonnet for Raspberry Pi, 16 servos (Adafruit)', 'PWM PCA9685 servo driver robot', [65, 30.6], corners(29, 11.5), 'adafruit-16-channel-pwm-servo-hat-for-raspberry-pi', [{ from: 1.5, to: top(15.6), box: [48, 7.6], at: [0, -8.2] }], { note: 'with the plugs of servos on it, leave 25 above it', guessed: 'how high its pins are' }),
  'pi-oled-bonnet': hat('OLED bonnet for Raspberry Pi, 1.3 inch with joystick and 2 buttons (Adafruit)', 'SSD1306 128x64 screen display', [65, 30.7], corners(29, 11.5), 'adafruit-128x64-oled-bonnet-for-raspberry-pi', [{ from: 1.5, to: 5, box: [35.4, 23], at: [0, -3.5] }, { from: 1.5, to: 6, box: [7, 7], at: [-24, -2] }, { from: 5.9, to: top(15.5), round: 3.2, at: [-24, -2] }, { from: 1.5, to: 5, round: 4.6, at: [21.25, -6.1] }, { from: 1.5, to: 5, round: 4.6, at: [28.59, 0.4] }]),
  'pi-braincraft-hat': hat('BrainCraft HAT for Raspberry Pi, 1.54 inch screen, sound and joystick (Adafruit)', 'machine learning voice microphone display speaker headphones', [65, 56.5], corners(29, 24.5), 'adafruit-braincraft-hat-easy-machine-learning-for-raspberry-pi', [{ from: 1.5, to: 5.5, box: [31.5, 33.6], at: [-6.25, 0] }], { guessed: 'how high it is, and the place of its screen' }),
  'pi-rgb-matrix-hat': hat('RGB matrix HAT for Raspberry Pi, with clock (Adafruit)', 'HUB75 LED panel driver RTC', [65.02, 56.52], corners(29.02, 24.45), 'adafruit-rgb-matrix-plus-real-time-clock-hat-for-raspberry-pi', [{ from: 1.5, to: top(16), box: [9, 21], at: [2.5, -4] }], { guessed: 'how high it is' }),
};
