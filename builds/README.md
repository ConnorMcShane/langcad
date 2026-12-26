# Programs for the things you build

Three of the example designs hold a small computer. Here is what runs on it, with the wiring and the steps.

| Folder | What it is | Runs on |
|---|---|---|
| [`small-synth`](small-synth/README.md) | A synth with 8 keys, 4 pads, 4 knobs, 4 sliders and a screen | Raspberry Pi Pico 2, CircuitPython |
| [`hue-console`](hue-console/README.md) | A desk console for Hue lamps, without a Hue Bridge | Raspberry Pi 5, Python |
| [`rusty-robot`](rusty-robot/README.md) | A robot on tracks with a face, a voice and moving arms, steered by phone | Raspberry Pi Pico 2 W, CircuitPython |

None has been tried on real hardware yet. Each folder has a test that runs on any computer with Python 3, and `packages/engine/tests/builds.test.ts` checks that the pins are the same as in the design.
