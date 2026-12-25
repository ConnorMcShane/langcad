# Console for Hue lamps

The program for the desk console in `packages/engine/examples/hue-console.cad`: a Raspberry Pi 5 with a touch screen, three sliders and a dial. It speaks to Philips Hue lamps through its own Zigbee stick, so it needs no Hue Bridge and no account.

> **Not tried on real hardware yet.** It has been run against lamps that are not real, and its pins are checked against the design. Expect to change small things.

## What each control does

| Control | What it does |
|---|---|
| Touch a lamp | The dial and the sliders now change that lamp. Touch it again, or **All lamps**, for all |
| Touch the round light of a lamp | On or off |
| Dial | Brighter or darker. Press it for on or off |
| Slider 1 | Warm white to cool white |
| Slider 2 | Through the colours |
| Slider 3 | Pale to strong colour |
| Buttons below | Scenes: Evening, Read, Day, Sunset, Night. Change them at the top of `lamps.py` |

To see the screen on your own computer, without any parts: `python3 test_console.py --show`, then open <http://localhost:8099>.

**The microphone is not used yet.** The design has room for it, and the wiring below prepares it.

## Wire it

**Switch the Pi off and unplug it before you change a wire.** Use 3.3 V, never 5 V: more than 3.3 V on a pin damages the Pi.

| From the Pi | To |
|---|---|
| GPIO2, GPIO3, 3V3, GND | slider converter (ADS1115) SDA, SCL, VIN, GND. Its A0 to A2 go to the middle contacts of the sliders, their ends to GND and 3V3 |
| GPIO17, GPIO27, GPIO22, GND | dial A, B, push switch, and the common of both |
| GPIO18, GPIO19, GPIO20, 3V3, GND | microphone BCLK, LRCL, DOUT, 3V, GND, and SEL to GND |
| USB | the Zigbee stick, on an extension lead. Close to the Pi its radio is disturbed |

These are GPIO numbers, not the numbers of the places on the header: [pinout.xyz](https://pinout.xyz) shows both.

## Set it up

Start with Raspberry Pi OS (64-bit, with desktop), and do the steps in a terminal on the Pi.

1. **Switch on I2C**, for the sliders: `sudo raspi-config`, then *Interface Options*, *I2C*. Install what the program uses:

   ```sh
   sudo apt update
   sudo apt install -y mosquitto python3-paho-mqtt python3-gpiozero python3-lgpio python3-smbus2
   ```

2. **Install Zigbee2MQTT** with [its own guide](https://www.zigbee2mqtt.io/guide/installation/01_linux.html). At its first start it asks some questions at `http://localhost:8080`:
   - The port is the one that `ls -l /dev/serial/by-id` shows.
   - The adapter is `ember` for a SONOFF ZBDongle-**E**, and `zstack` for a ZBDongle-**P**.
   - Let it start by itself with the Pi, as the guide shows.

   Other people in your home network can open that page too, so set a password there if you do not want that.

3. **Copy this folder** to the Pi, and try it: `python3 hue_console.py`. Open <http://localhost:8099> on the Pi. The program says what it does not find.

4. **Start it with the Pi.** Write this to `~/.config/systemd/user/hue-console.service`, with the folder you used:

   ```ini
   [Unit]
   Description=Hue console

   [Service]
   WorkingDirectory=%h/hue-console
   ExecStart=/usr/bin/python3 hue_console.py
   Restart=always

   [Install]
   WantedBy=default.target
   ```

   Then `systemctl --user enable --now hue-console`.

5. **Show it on the whole screen.** Write this to `~/.config/autostart/hue-console.desktop`:

   ```ini
   [Desktop Entry]
   Type=Application
   Name=Hue console
   Exec=chromium --kiosk http://localhost:8099
   ```

   The screen lies on its side in the case: turn the picture in *Screen Configuration*.

## Add your lamps

A lamp belongs to one controller at a time. A new one is ready at once. One that was used with the Hue app has to forget that first. **Its settings in the Hue app are lost.**

1. Touch **Add a lamp** on the console. It looks for two minutes.
2. New lamp: switch it on, close to the console.
3. Used lamp, one of these:
   - Read the six characters of the **serial number** on the lamp, and let Zigbee2MQTT reset it: send `{"action":"philips_hue_factory_reset","params":{"serial_numbers":["3A745C"]}}` to `zigbee2mqtt/bridge/request/action`, with your number. From a terminal, after `sudo apt install mosquitto-clients`:

     ```sh
     mosquitto_pub -t zigbee2mqtt/bridge/request/action -m '{"action":"philips_hue_factory_reset","params":{"serial_numbers":["3A745C"]}}'
     ```
   - Or switch it off for 2 seconds and on for 8 seconds, five times.
4. Give it a name on the page of Zigbee2MQTT, `http://localhost:8080`. The console shows the same name.

Sources: the pages of Zigbee2MQTT on [Hue lamps](https://www.zigbee2mqtt.io/devices/9290012573A.html) and [resetting](https://www.zigbee2mqtt.io/guide/usage/touchlink.html).

## When something is wrong

- **"Waiting for Zigbee2MQTT":** look at `systemctl status zigbee2mqtt mosquitto`.
- **The dial works the wrong way round:** set `DIAL_TURNED = True` in `hue_console.py`, or `SLIDERS_TURNED` for the sliders.
- **"No sliders":** `sudo i2cdetect -y 1` shows `48` when the converter is wired right.
- **A lamp shows "No answer":** its wall switch is off, or it is too far from the next lamp. This needs *availability* switched on in the settings of Zigbee2MQTT.
