# Rusty

The program for the small tracked robot in `packages/engine/examples/rusty-robot.cad`. He drives, looks round, waves, sings, and shows with his eyes how he feels. You steer him with your phone.

![Rusty](../../docs/images/rusty.jpg)

> **Not built yet.** Nothing here has been printed, soldered or driven. The app finds no parts that touch and a way in for each of them, the program has been run against stand-ins for the parts, and its pins are checked against the design. Expect to change small things.

For the shopping list and the steps with pictures, open the design in the app and choose **Guide**.

## What to know before you buy

- Buy a **Raspberry Pi Pico 2 W**. It has the size of the Pico 2 in the design, and the WiFi that the phone needs.
- He runs on **8 rechargeable AA cells (NiMH)** in two holders, one after the other: about 9.6 V. The regulator makes 5 V of it.
- The horns in the list come with the servos. You do not print them.
- Print the two tracks in TPU, the wheels in PETG and the rest in PLA.

## What he does

| On the phone | What happens |
|---|---|
| Left pad | Drives and turns. He stops when you let go, when the phone is silent, and before he runs into something |
| Right pad | Turns and nods his head |
| hello, happy, sad, curious, dance | A colour, a few tones and a movement |
| arms up, arms down | |
| wander | Drives about by himself and turns away from what is in front of him. Press it again to end it |
| stop | Stands still |

The sensor looks forwards only. **He does not see the edge of a table, or what is behind him.** Let him drive on the floor.

## Put it on the Pico

1. Download **CircuitPython** for the Raspberry Pi Pico 2 W from [circuitpython.org](https://circuitpython.org/board/raspberry_pi_pico2_w/).
2. Hold the BOOTSEL button of the Pico while you plug it in. A drive appears. Copy the `.uf2` file to it. The Pico starts again as a drive called `CIRCUITPY`.
3. Download the **library bundle** of the same main version from [circuitpython.org/libraries](https://circuitpython.org/libraries). Copy these from its `lib` folder to `lib` on `CIRCUITPY`: `adafruit_bus_device`, `adafruit_httpserver`, `adafruit_motor`, `adafruit_register`, `adafruit_pca9685.mpy`, `adafruit_vl53l0x.mpy`, `neopixel.mpy`.
4. Choose your own `WIFI_PASSWORD` at the top of `code.py`, and copy the file to `CIRCUITPY`.
5. Join the WiFi called **Rusty** with your phone and open `http://192.168.4.1`. If the address is another one, the serial console names it.

## Wire it step by step

Try each step before the next. The program runs without the parts that are not there yet, and the serial console names what is missing.

**Switch the robot off and unplug the USB lead before you change a wire.**

Put a **Schottky diode, 1N5817**, in the wire to VSYS of the Pico, with its stripe towards the Pico. Without it the USB lead and the regulator feed each other, and the servos draw their current through the Pico.

| Step | From | To |
|---|---|---|
| 1. Batteries | red of holder 1 | black of holder 2 |
| | red of holder 2, through the switch | regulator VIN |
| | black of holder 1 | regulator GND |
| **Measure now** | regulator VOUT and GND | It must be 5 V, before anything else is joined to it |
| 2. Pico | regulator VOUT, GND | VSYS through the diode, GND |
| 3. Motors | regulator VOUT, GND | motor driver VM, GND |
| | GP6, GP7, GP8 | PWMA, AIN1, AIN2. The right motor goes to AO1 and AO2 |
| | GP9, GP10, GP11 | PWMB, BIN1, BIN2. The left motor goes to BO1 and BO2 |
| | 3V3, GND | VCC **and STBY**, GND |
| 4. Servos | regulator VOUT, GND | V+ and GND of the servo board, the terminal block |
| | GP4, GP5, 3V3, GND | SDA, SCL, VCC, GND of the servo board |
| | servo board 0, 1, 2, 3, 4, 5 | neck, nod, right eye, left eye, right arm, left arm |
| 5. Distance | servo board SDA, SCL, VCC, GND | distance sensor SDA, SCL, VIN, GND |
| 6. Voice | GP16, GP17, GP18 | amplifier BCLK, LRC, DIN. Its VIN and GND go to 5 V, + and - to the speaker |
| 7. Eyes | GP15 | DIN of the right ring. Its DOUT goes to DIN of the left ring. Both get 5 V and GND |

Left and right are his own as you see him from the front in the app: the right motor is on the right side of the picture.

**Bring each servo to its middle before its horn goes on.** Join it to the servo board and switch on: it goes there when the first greeting is over. Then switch off, and push the horn on with the arm, eye or head pointing as in the picture.

## When something is wrong

- **A track runs backwards:** change `RIGHT_TURNED` or `LEFT_TURNED`.
- **A servo moves the wrong way:** change the `1` or `-1` in its line of `SERVOS`. The number after it corrects a horn that sits a few degrees off.
- **He starts again when he moves:** the batteries are nearly empty.
- **The eyes flicker or show wrong colours:** the rings get 3.3 V data at 5 V, which mostly works. A 74AHCT125 between GP15 and the ring makes it safe.
- Anything else: open the serial console, as [Adafruit explains](https://learn.adafruit.com/welcome-to-circuitpython/kattni-connecting-to-the-serial-console).
