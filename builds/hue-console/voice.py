"""Listens for the commands of the console, on the Pi itself: no sound leaves it, and nothing is kept.
It knows a short list of sentences and nothing else. `Ears` needs no hardware, so it can be tested anywhere."""
import json
import re
import subprocess
import time
from array import array

WAKE = "computer"  # each command starts with this word
LISTENS = 5.0  # after this word alone, the seconds in which the command may follow
RATE = 16000
TENS = {"ten": 10, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90, "a hundred": 100}
COLOURS = {"red": 0, "orange": 28, "yellow": 52, "green": 120, "blue": 230, "purple": 275, "pink": 325}
MORE = 0.2  # how much "brighter" and "darker" change


def plain(name):
    """A name as it is said: without signs, numbers or capitals."""
    return " ".join(re.sub(r"[^a-z' ]", " ", name.lower()).split())


def sentences(lamps):
    """Every command, with what it does. `None` as the lamp stands for those that the dial changes now."""
    what = {"on": {"on": True}, "off": {"on": False}, "brighter": {"by": MORE}, "darker": {"by": -MORE}, "warm white": {"cool": 0.0}, "cool white": {"cool": 1.0}}
    what |= {f"{word} percent": {"level": n / 100} for word, n in TENS.items()}
    what |= {colour: {"hue": hue, "strength": 1.0} for colour, hue in COLOURS.items()}
    who = {"all lamps": list(lamps.lamps), "lights": None, "lamps": None}
    # Two lamps that sound the same, such as Desk 1 and Desk 2, are changed together.
    for name in lamps.lamps:
        if plain(name) and plain(name) not in who:
            who[plain(name)] = [n for n in lamps.lamps if plain(n) == plain(name)]
    out = {}
    for said, names in who.items():
        for word, want in what.items():
            out[f"{said} {word}"] = lambda names=names, want=want: lamps.ask(names, **want)
        for word in ("on", "off"):
            out[f"turn {word} {said}"] = out[f"turn {said} {word}"] = out[f"{said} {word}"]
    for scene in lamps.picture()["scenes"]:
        out[plain(scene)] = lambda scene=scene: lamps.scene(scene)
    return out


class Ears:
    """Turns sound into commands. `recognizer(sentences)` gives something that works like a KaldiRecognizer."""

    def __init__(self, lamps, recognizer):
        self.lamps, self.recognizer = lamps, recognizer
        self.names = None
        self.until = 0.0

    def hear(self, sound, now):
        names = tuple(self.lamps.lamps)
        if names != self.names:
            self.names, self.commands = names, sentences(self.lamps)
            # "Turn off the sofa" is as good as "turn off sofa".
            spoken = [*self.commands, *(re.sub(r"^turn (on|off) ", r"turn \1 the ", s) for s in self.commands if re.match(r"turn (on|off) ", s))]
            self.ears = self.recognizer([WAKE, *spoken, *(f"{WAKE} {s}" for s in spoken), "[unk]"])
        if self.ears.AcceptWaveform(sound):
            self.said(json.loads(self.ears.Result()).get("text", ""), now)

    def said(self, text, now):
        words = [w for w in text.split() if w != "the"]
        called = words[:1] == [WAKE]
        command = " ".join(words[1:] if called else words)
        if called and not command:
            self.until = now + LISTENS
            self.lamps.say("Yes?")
        # Only a whole sentence counts. Talk that has other words in it comes with [unk], and is no command.
        elif command in self.commands and (called or now < self.until):
            self.until = 0.0
            self.commands[command]()
            self.lamps.say(command[0].upper() + command[1:])
        elif called:
            self.lamps.say("I did not understand that")


def left(sound, state):
    """The left of two channels at 32 bits, as 16 bits. The microphone is on the left, quiet, and does not rest at zero."""
    samples = array("i", sound)[::2]
    if not samples:
        return b""
    rest = sum(samples) / len(samples)
    state["rest"] = rest if "rest" not in state else state["rest"] * 0.9 + rest * 0.1
    # Sixteen times louder than the plain upper 16 bits.
    return array("h", (max(-32768, min(32767, int((s - state["rest"]) / 4096))) for s in samples)).tobytes()


def card():
    """The microphone among the sound cards, as `arecord` names it."""
    cards = subprocess.run(["arecord", "-l"], capture_output=True, text=True, check=False).stdout
    found = re.search(r"^card \d+: (\S+) .*google", cards, re.M | re.I)
    if not found:
        raise RuntimeError("arecord -l shows no microphone")
    return f"plughw:CARD={found[1]}"


def listen(lamps):
    """Runs for good. While listening is switched off, the microphone is not open."""
    from vosk import KaldiRecognizer, Model, SetLogLevel

    SetLogLevel(-1)
    model = Model(lang="en-us")
    device = card()
    lamps.listen(True)

    def recognizer(all):
        strange = sorted({w for s in all for w in s.split() if w != "[unk]" and model.vosk_model_find_word(w) < 0})
        if strange:
            print("Words that the microphone does not know, so give those lamps another name:", ", ".join(strange))
        return KaldiRecognizer(model, RATE, json.dumps(all))

    size = RATE // 5 * 8  # a fifth of a second
    while True:
        if not lamps.picture()["listening"]:
            time.sleep(0.2)
            continue
        ears, state = Ears(lamps, recognizer), {}
        with subprocess.Popen(["arecord", "-q", "-D", device, "-f", "S32_LE", "-c", "2", "-r", str(RATE), "-t", "raw"], stdout=subprocess.PIPE) as recorder:
            while lamps.picture()["listening"] and len(sound := recorder.stdout.read(size)) == size:
                ears.hear(left(sound, state), time.monotonic())
            recorder.terminate()
        time.sleep(1)  # also when the recorder stopped by itself: then it is started again
