# Small synth

The program for the synth in `packages/engine/examples/small-synth.cad`.

> **Not tried on real hardware yet.** It has been run against stand-ins for the parts, and its pins are checked against the design. Expect to change small things.

## What each control does

| Control | What it does |
|---|---|
| 8 keys | Eight notes of the scale. Up to 8 sound at the same time |
| Pad 1, pad 2 | An octave lower, an octave higher |
| Pad 3 | The next sound: soft, hollow, bright, square |
| Pad 4 | The next scale: major, minor, pentatonic, blues |
| Knob 1, brightness | Dark to bright |
| Knob 2, edge | Makes the sound sharper round the place of knob 1 |
| Knob 3, wobble | Lets the pitch swing up and down |
| Knob 4, volume | |
| Slider 1, attack | How slowly a note starts |
| Slider 2, decay | How slowly it falls back from its first loudness |
| Slider 3, sustain | How loud it stays while you hold the key |
| Slider 4, release | How long it sounds after you let go |

Numbers run from left to right, and the pads from the front row to the back row.

## Put it on the Pico

1. Download **CircuitPython** for the Raspberry Pi Pico 2 from [circuitpython.org](https://circuitpython.org/board/raspberry_pi_pico2/).
2. Hold the BOOTSEL button of the Pico while you plug it in. A drive appears. Copy the `.uf2` file to it. The Pico starts again as a drive called `CIRCUITPY`.
3. Download the **library bundle** of the same main version from [circuitpython.org/libraries](https://circuitpython.org/libraries). Copy these from its `lib` folder to `lib` on `CIRCUITPY`: `adafruit_ads1x15`, `adafruit_bus_device`, `adafruit_display_text`, `adafruit_displayio_sh1106.mpy`.
4. Copy `code.py` to `CIRCUITPY`. It starts by itself, each time the power comes on.

## Wire it step by step

Try each step before the next. The program plays without the parts that are not there yet, and the screen names what is missing.

**Unplug the USB lead before you change a wire.**

| Step | From the Pico | To |
|---|---|---|
| 1. Sound | GP20, GP21, GP22, 3V3, GND | sound board DIN, BCLK, WSEL, VIN, GND |
| 2. Keys | GP6, GP7, GP8, GP9, GP12, GP13, GP14, GP15 | one leg of keys 1 to 8. The other legs go to GND |
| 3. Pads | GP16, GP17, GP18, GP19 | one leg of pads 1 to 4. The other legs go to GND |
| 4. Knobs | GP4, GP5, 3V3, GND | knob converter SDA, SCL, VIN, GND. Its A0 to A3 go to the middle legs of knobs 1 to 4, their outer legs to GND and 3V3 |
| 5. Sliders | through the knob converter | slider converter, with **ADDR joined to VDD**. Its A0 to A3 go to the sliders |
| 6. Screen | through the slider converter | screen SDA, SCL, VIN, GND. The order of the pins differs from maker to maker: read the names on yours |

Use **3V3 (pin 36)** for everything, never VBUS. The Pico is damaged by more than 3.3 V on its pins.

The socket of the sound board is a line output: connect it to an active speaker or an amplifier. **Turn the volume low first, above all with headphones.**

## When something is wrong

- **No sound:** check GP21 and GP22 first. They must not be swapped.
- **A knob works the wrong way round:** set `KNOBS_TURNED = True` in `code.py`, or `SLIDERS_TURNED` for the sliders.
- **The picture on the screen is shifted:** set `SCREEN_SHIFT = 0`.
- **The screen stays dark:** some of these screens answer at `0x3D`. Change `SCREEN_ADDRESS`.
- Anything else: open the serial console, as [Adafruit explains](https://learn.adafruit.com/welcome-to-circuitpython/kattni-connecting-to-the-serial-console). The program says there what it did not find.
