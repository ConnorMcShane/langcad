"""Runs code.py on a computer, against stand-ins for the board: python3 test_code.py"""
import pathlib
import sys
import types

CODE = (pathlib.Path(__file__).parent / "code.py").read_text()


class Thing:
    def __init__(self, *args, **more):
        self.args = args
        self.__dict__.update(more)


class End(Exception):
    pass


class Synth(Thing):
    def __init__(self, **more):
        super().__init__(**more)
        self.log, self.now = [], []

    def press(self, note):
        self.now.append(note)
        self.log.append(note)

    def release(self, note):
        self.now.remove(note)


def run(script, volts, absent=(), bus=True):
    """script: for each pass of the loop, (key, pressed), a function to call, or None. Returns the names of the program."""
    made = {}
    clock = [0.0]

    def module(name, **what):
        m = types.ModuleType(name)
        m.__dict__.update(what)
        sys.modules[name] = m

    def make(name, cls=Thing):
        def build(*args, **more):
            made[name] = cls(*args, **more)
            return made[name]
        return build

    def i2c(scl, sda, frequency):
        if not bus:
            raise RuntimeError("No pull up found on SDA or SCL; check your wiring")
        return "i2c"

    def adc(_, address, data_rate):
        if address in absent:
            raise ValueError("No I2C device at address")
        return address

    class Input:
        def __init__(self, chip, pin):
            self.where = (chip, pin)

        @property
        def voltage(self):
            return volts[self.where]

    def display_bus(_, device_address):
        if device_address in absent:
            raise ValueError("Unable to find I2C Display")
        return "bus"

    steps = iter(script)

    def get():
        clock[0] += 0.01
        try:
            step = next(steps)
        except StopIteration:
            raise End from None
        if callable(step):
            step(names)
            return None
        return Thing(key_number=step[0], pressed=step[1]) if step else None

    module("board", __getattr__=lambda name: name)
    module("busio", I2C=i2c)
    module("audiobusio", I2SOut=lambda *pins: Thing(pins=pins, play=lambda x: None))
    module("audiomixer", Mixer=lambda **m: Thing(voice=[Thing(level=1, play=lambda x: None)]))
    module("displayio", Group=type("Group", (list,), {}), release_displays=lambda: None)
    module("keypad", Keys=lambda pins, **m: Thing(pins=pins, events=Thing(get=get)))
    module("synthio", Synthesizer=make("synth", Synth), Biquad=lambda mode, f, q: Thing(frequency=f, Q=q), FilterMode=Thing(LOW_PASS=0), LFO=lambda **m: Thing(**m),
           Envelope=lambda **m: Thing(**m), Note=lambda hz, **m: Thing(hz=hz, **m), midi_to_hz=lambda n: 440 * 2 ** ((n - 69) / 12))
    module("adafruit_ads1x15", ADS1115=adc, AnalogIn=Input)
    module("adafruit_displayio_sh1106", SH1106=lambda *a, **m: Thing(refresh=lambda: None, **m))
    module("terminalio", FONT=None)
    module("adafruit_display_text", label=Thing(Label=lambda font, **m: Thing(**m)))
    module("i2cdisplaybus", I2CDisplayBus=display_bus)
    module("time", monotonic=lambda: clock[0])
    names = {"__name__": "__main__"}
    try:
        exec(compile(CODE, "code.py", "exec"), names)
    except End:
        pass
    return names


def middle():
    return {(chip, pin): 1.65 for chip in (0x48, 0x49) for pin in range(4)}


def check(what, ok):
    if not ok:
        raise SystemExit("FAILED: " + what)
    print("ok:", what)


n = run([(0, True), (7, True), (0, False)], middle())
check("key 1 is middle C, key 8 an octave higher", [round(x.hz, 1) for x in n["synth"].log] == [261.6, 523.3])
check("a key that is let go stops only its own note", [round(x.hz, 1) for x in n["synth"].now] == [523.3])

n = run([(2, True), (9, True), (2, False), (2, True)], middle())
check("a held note stops also after a change of octave", len(n["synth"].now) == 1 and round(n["synth"].now[0].hz / n["synth"].log[0].hz, 3) == 2)

n = run([(8, True)] * 9 + [(0, True)], middle())
check("the octave stops at three lower", round(n["synth"].log[0].hz * 8, 1) == 261.6)

n = run([(10, True), (11, True), (2, True)], middle())
check("pads 3 and 4 choose the next sound and scale", n["synth"].log[0].waveform is n["WAVES"][3][1] and round(n["synth"].log[0].hz, 1) == 311.1)

v = middle()
v[(0x48, 3)] = 0.0
v[(0x48, 0)] = 3.3
v[(0x49, 3)] = 3.3
n = run([(0, True)] + [None] * 30, v)
check("knob 4 at zero is silent", n["mixer"].voice[0].level == 0)
check("knob 1 at the top opens the filter of a note that sounds", n["synth"].now[0].filter.frequency == 8000)
check("slider 4 at the top gives three seconds", round(n["synth"].envelope.release_time) == 3)
check("the filter stays under half the sample rate", 8000 < n["SAMPLE_RATE"] / 2)
check("the screen names the control that moved last", "%" in n["lines"][2].text and n["lines"][3].text == " ")

n = run([(0, True)] + [None] * 30, middle(), absent=(0x49, 0x3C))
check("it plays without the slider converter and the screen", len(n["synth"].now) == 1 and n["missing"] == ["sliders"] and n["screen"] is None)
n = run([(0, True)] + [None] * 30, middle(), absent=(0x49,))
check("the screen says what is missing", n["lines"][3].text == "No sliders")
n = run([(0, True)] + [None] * 5, middle(), bus=False)
check("it plays with only the sound board", len(n["synth"].now) == 1)

check("every wave fits in 16 bits and has 256 steps", all(len(w) == 256 and max(w) <= 32767 and min(w) >= -32768 for _, w in n["WAVES"]))
