# The small synth: 8 keys, 4 pads, 4 knobs, 4 sliders, a screen and a sound board on a Raspberry Pi Pico 2.
# For CircuitPython. Copy this file to the CIRCUITPY drive; README.md beside it says what else goes there.
# The pins are those of the design, packages/engine/examples/small-synth.cad.
import sys
import time
from array import array
from math import pi, sin

import audiobusio
import audiomixer
import board
import busio
import displayio
import keypad
import synthio

# ---- wiring ----
KEY_PINS = (board.GP6, board.GP7, board.GP8, board.GP9, board.GP12, board.GP13, board.GP14, board.GP15)
PAD_PINS = (board.GP16, board.GP17, board.GP18, board.GP19)
BUS_SDA, BUS_SCL = board.GP4, board.GP5
SOUND_DIN, SOUND_BCLK, SOUND_WSEL = board.GP20, board.GP21, board.GP22
KNOBS_ADDRESS, SLIDERS_ADDRESS, SCREEN_ADDRESS = 0x48, 0x49, 0x3C

# ---- things you may want to change ----
FIRST_NOTE = 60  # the lowest key, as a MIDI number: 60 is middle C
SCALES = (
    ("Major", (0, 2, 4, 5, 7, 9, 11, 12)),
    ("Minor", (0, 2, 3, 5, 7, 8, 10, 12)),
    ("Pentatonic", (0, 2, 4, 7, 9, 12, 14, 16)),
    ("Blues", (0, 3, 5, 6, 7, 10, 12, 15)),
)
KNOBS_TURNED = False  # True if a knob gets lower when you turn it to the right
SLIDERS_TURNED = False  # True if a slider gets lower when you push it up
SCREEN_SHIFT = 2  # if the picture sits two dots to the side, make this 0
SAMPLE_RATE = 22050

# ---- sound ----
SIZE = 256
LOUD = 28000
WAVES = (
    ("Soft", array("h", [int(LOUD * sin(2 * pi * i / SIZE)) for i in range(SIZE)])),
    ("Hollow", array("h", [int(LOUD * (1 - 4 * abs(i / SIZE - 0.5))) for i in range(SIZE)])),
    ("Bright", array("h", [int(LOUD * (1 - 2 * i / SIZE)) for i in range(SIZE)])),
    ("Square", array("h", [LOUD if i < SIZE // 2 else -LOUD for i in range(SIZE)])),
)

audio = audiobusio.I2SOut(SOUND_BCLK, SOUND_WSEL, SOUND_DIN)
mixer = audiomixer.Mixer(voice_count=1, buffer_size=2048, channel_count=1, bits_per_sample=16, samples_signed=True, sample_rate=SAMPLE_RATE)
synth = synthio.Synthesizer(sample_rate=SAMPLE_RATE, channel_count=1)
# All notes share these two, so a knob also changes the notes that sound already.
tone = synthio.Biquad(synthio.FilterMode.LOW_PASS, 2500, 0.8)
wobble = synthio.LFO(rate=5.5, scale=0.0)
audio.play(mixer)
mixer.voice[0].level = 0.3
mixer.voice[0].play(synth)

# ---- knobs, sliders and screen: the synth also plays without them ----
# Where each one stands, from 0 to 1. These hold until a converter answers.
place = {
    "brightness": 0.75, "edge": 0.1, "wobble": 0.0, "volume": 0.55,  # knobs 1 to 4
    "attack": 0.05, "decay": 0.3, "sustain": 0.7, "release": 0.3,  # sliders 1 to 4
}
CONTROLS = (
    (KNOBS_ADDRESS, KNOBS_TURNED, ("brightness", "edge", "wobble", "volume")),
    (SLIDERS_ADDRESS, SLIDERS_TURNED, ("attack", "decay", "sustain", "release")),
)
inputs = []
missing = []

if sys.implementation.version[0] < 11:
    displayio.release_displays()
try:
    i2c = busio.I2C(BUS_SCL, BUS_SDA, frequency=400_000)
except (RuntimeError, ValueError) as problem:
    i2c = None
    missing.append("bus")
    print("Nothing answers on GP4 and GP5:", problem)

if i2c:
    from adafruit_ads1x15 import ADS1115, AnalogIn

    for address, turned, names in CONTROLS:
        try:
            chip = ADS1115(i2c, address=address, data_rate=860)
        except (OSError, ValueError) as problem:
            missing.append("knobs" if address == KNOBS_ADDRESS else "sliders")
            print("No converter at", hex(address), problem)
            continue
        for pin, name in enumerate(names):
            inputs.append((name, AnalogIn(chip, pin), turned))

screen = None
if i2c:
    try:
        import adafruit_displayio_sh1106
        import terminalio
        from adafruit_display_text import label
        from i2cdisplaybus import I2CDisplayBus

        screen = adafruit_displayio_sh1106.SH1106(I2CDisplayBus(i2c, device_address=SCREEN_ADDRESS), width=128, height=64, colstart=SCREEN_SHIFT, auto_refresh=False)
        lines = [label.Label(terminalio.FONT, text=" ", x=2, y=8 + 16 * i) for i in range(4)]
        page = displayio.Group()
        for line in lines:
            page.append(line)
        screen.root_group = page
    except (OSError, RuntimeError, ValueError) as problem:
        screen = None
        print("No screen:", problem)

# ---- playing ----
octave = 0
wave = 2
scale = 0
sounding = {}  # which note each key started, so that the same note stops, also after a change of octave
last_moved = "volume"
to_draw = True


def seconds(x):
    """Slider to time: fine steps near the bottom, three seconds at the top."""
    return 0.004 + 3 * x * x


def apply_place(name):
    """Makes one knob or slider heard."""
    x = place[name]
    if name == "brightness":
        tone.frequency = 80 * 100**x
    elif name == "edge":
        tone.Q = 0.7 + 4 * x
    elif name == "wobble":
        wobble.scale = 0.0 if x < 0.03 else x * 0.5 / 12  # at most half a semitone
    elif name == "volume":
        mixer.voice[0].level = 0.0 if x < 0.02 else x * x
    else:
        synth.envelope = synthio.Envelope(attack_time=seconds(place["attack"]), decay_time=seconds(place["decay"]), sustain_level=place["sustain"], release_time=seconds(place["release"]))


def key_down(key):
    midi = FIRST_NOTE + 12 * octave + SCALES[scale][1][key]
    note = synthio.Note(synthio.midi_to_hz(midi), waveform=WAVES[wave][1], filter=tone, bend=wobble, amplitude=0.4)
    sounding[key] = note
    synth.press(note)


def key_up(key):
    note = sounding.pop(key, None)
    if note:
        synth.release(note)


def pad_down(pad):
    global octave, wave, scale
    if pad == 0:
        octave = max(-3, octave - 1)
    elif pad == 1:
        octave = min(3, octave + 1)
    elif pad == 2:
        wave = (wave + 1) % len(WAVES)
    else:
        scale = (scale + 1) % len(SCALES)


def read_one(turn):
    """Reads one knob or slider, the next each time. Returns its name when it has moved."""
    name, pin, turned = inputs[turn % len(inputs)]
    x = min(1.0, max(0.0, pin.voltage / 3.3))
    if turned:
        x = 1 - x
    if abs(x - place[name]) < 0.012:  # smaller than this is noise
        return None
    place[name] = x
    apply_place(name)
    return name


def draw():
    lines[0].text = "{}  {}".format(WAVES[wave][0], SCALES[scale][0])
    lines[1].text = "Octave {:+d}".format(octave) if octave else "Octave 0"
    lines[2].text = "{} {}%".format(last_moved, round(100 * place[last_moved]))
    lines[3].text = "No " + ", ".join(missing) if missing else " "
    screen.refresh()


for each in place:
    apply_place(each)

buttons = keypad.Keys(KEY_PINS + PAD_PINS, value_when_pressed=False, pull=True)
turn = 0
drawn_at = 0.0

while True:
    # Keys first: everything else waits for them.
    event = buttons.events.get()
    if event:
        if event.key_number >= len(KEY_PINS):
            if event.pressed:
                pad_down(event.key_number - len(KEY_PINS))
                to_draw = True
        elif event.pressed:
            key_down(event.key_number)
        else:
            key_up(event.key_number)
        continue
    if inputs:
        moved = read_one(turn)
        turn += 1
        if moved:
            last_moved = moved
            to_draw = True
    # Drawing holds up the keys for a moment, so it is done at most eight times a second.
    if screen and to_draw and time.monotonic() - drawn_at > 0.12:
        to_draw = False
        draw()
        drawn_at = time.monotonic()
