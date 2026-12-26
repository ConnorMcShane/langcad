"""Tests the console on a computer, without a Pi, lamps or Zigbee: python3 test_console.py
With --show it stays open on http://localhost:8099 with four lamps that are not real."""
import json
import sys
import time
import urllib.error
import urllib.request
from array import array

import hue_console
import voice
from lamps import BASE, Lamps


def light(name, *extra):
    features = [{"name": "state"}, {"name": "brightness"}, *extra]
    return {"friendly_name": name, "definition": {"exposes": [{"type": "light", "features": features}, {"type": "enum", "name": "effect"}]}}


WHITE = {"name": "color_temp", "value_min": 153, "value_max": 500}
HOME = [
    {"friendly_name": "Coordinator", "definition": None},
    {"friendly_name": "Button", "definition": {"exposes": [{"type": "enum", "name": "action"}]}},
    light("Desk", WHITE, {"name": "color_xy"}), light("Hall"), light("Kitchen/table", WHITE), light("Sofa", WHITE, {"name": "color_xy"}),
]


def home():
    sent = []
    lamps = Lamps(lambda topic, text: sent.append((topic, json.loads(text))))
    say = lambda name, data: lamps.message(BASE + name, json.dumps(data))
    say("bridge/state", {"state": "online"})
    say("bridge/devices", HOME)
    say("Desk", {"state": "ON", "brightness": 127, "color_mode": "color_temp", "color_temp": 500})
    return lamps, sent, say


def check(what, ok):
    if not ok:
        raise SystemExit("FAILED: " + what)
    print("ok:", what)


lamps, sent, say = home()
check("only the lamps are listed", list(lamps.lamps) == ["Desk", "Hall", "Kitchen/table", "Sofa"])
check("nothing is sent before a hand moves", (lamps.flush(0), sent == [])[1])

lamps.choose("Desk")
for _ in range(6):
    lamps.turn(1)
lamps.flush(1.0)
check("a fast turn is one message with the last value", sent == [("zigbee2mqtt/Desk/set", {"state": "ON", "brightness": 203, "transition": 0.2})])
lamps.turn(1)
lamps.flush(1.05)
check("the radio gets a pause", len(sent) == 1)
say("Desk", {"state": "ON", "brightness": 40})
check("an old answer does not undo a new wish", round(lamps.lamps["Desk"]["level"], 2) == 0.85)
lamps.flush(1.2)
check("and the last value still goes out", sent[-1][1]["brightness"] == 216)

lamps.turn(-40)
lamps.flush(2)
check("the dial does not switch a lamp off", sent[-1][1]["state"] == "ON" and sent[-1][1]["brightness"] >= 1)
lamps.press()
lamps.flush(3)
check("a press switches off", sent[-1][1] == {"state": "OFF", "transition": 0.2})
lamps.turn(-1)
lamps.flush(4)
check("a lamp that is off stays off when it is turned down", sent[-1][1]["state"] == "OFF")

lamps, sent, say = home()
lamps.slide(1, 0.5)
lamps.flush(1)
by = dict(sent)
check("a lamp with colours takes the colour", by["zigbee2mqtt/Sofa/set"]["color"] == {"hue": 180, "saturation": 100} and "color_temp" not in by["zigbee2mqtt/Sofa/set"])
check("a lamp without colours turns warm white", by["zigbee2mqtt/Kitchen/table/set"]["color_temp"] == 500)
check("a plain lamp is only switched on", by["zigbee2mqtt/Hall/set"] == {"state": "ON", "transition": 0.2})
lamps.slide(1, 0.2)
lamps.slide(0, 1.0)
lamps.flush(2)
check("white after colour sends only the white", "color" not in dict(sent)["zigbee2mqtt/Sofa/set"] and dict(sent)["zigbee2mqtt/Sofa/set"]["color_temp"] == 153)
for scene in lamps.picture()["scenes"]:
    lamps.scene(scene)
lamps.flush(3)
check("every scene works on every lamp", all(1 <= data.get("brightness", 1) <= 254 for _, data in sent))
say("bridge/devices", [d for d in HOME if d["friendly_name"] != "Sofa"])
check("a lamp that was removed goes away", "Sofa" not in lamps.lamps)
lamps.message(BASE + "Desk", "not json")
lamps.message(BASE + "Desk", "[1]")
check("a strange message does no harm", True)

lamps, sent, say = home()


class Heard:
    """Stands in for the recognizer: the sound is the sentence."""
    def __init__(self, known):
        self.known = known

    def AcceptWaveform(self, sound):
        self.text = sound.decode()
        return True

    def Result(self):
        return json.dumps({"text": self.text})


ears = voice.Ears(lamps, Heard)
state = lambda name: lamps.lamps[name]
ears.hear(b"computer turn on the sofa", 0)
check("a spoken command reaches its lamp, and no other", state("Sofa")["on"] and not state("Hall")["on"] and lamps.heard == "Turn on sofa")
check("the recognizer knows the lamps by name", "computer kitchen table brighter" in ears.ears.known and "[unk]" in ears.ears.known)
ears.hear(b"sofa off", 10)
check("without its word nothing happens", state("Sofa")["on"])
ears.hear(b"computer [unk] sofa off", 10)
check("nor with other words in it", state("Sofa")["on"] and lamps.heard == "I did not understand that")
ears.hear(b"computer", 20)
ears.hear(b"sofa blue", 23)
check("after its word alone, it waits for the command", state("Sofa")["hue"] == 230)
ears.hear(b"sofa red", 24)
check("for one command", state("Sofa")["hue"] == 230)
ears.hear(b"computer", 30)
ears.hear(b"sofa red", 36)
check("and not for long", state("Sofa")["hue"] == 230)
ears.hear(b"computer all lamps fifty percent", 40)
check("all lamps, however the dial is set", all(lamp["level"] == 0.5 for lamp in lamps.lamps.values() if lamp["dims"]))
ears.hear(b"computer night", 41)
check("scenes work by name", state("Desk")["level"] == 0.02)
say("bridge/devices", [*HOME, light("Shelf 1"), light("Shelf 2")])
ears.hear(b"computer shelf on", 50)
check("a new lamp can be called at once, and two with one name go together", state("Shelf 1")["on"] and state("Shelf 2")["on"])
loud = array("i", [4096 * 1000 - 60_000_000, 7, -4096 * 1000 - 60_000_000, 7] * 100).tobytes()
check("the microphone rests at zero and is loud enough", list(array("h", voice.left(loud, {})))[:2] == [1000, -1000])

lamps, sent, say = home()
server = hue_console.serve(lamps, 0)
url = f"http://127.0.0.1:{server.server_address[1]}"


def post(data, kind="application/json"):
    try:
        return urllib.request.urlopen(urllib.request.Request(url + "/do", json.dumps(data).encode(), {"Content-Type": kind})).status
    except urllib.error.HTTPError as problem:
        return problem.code


check("the page is served", b"All lamps" in urllib.request.urlopen(url + "/").read())
check("a touch reaches the lamp", post({"do": "switch", "name": "Hall"}) == 204 and lamps.lamps["Hall"]["on"])
check("another web page cannot switch lamps", post({"do": "press"}, "text/plain") == 404 and post({"do": "nonsense"}) == 400)
check("looking for new lamps ends by itself", post({"do": "join", "on": True}) == 204 and sent[-1] == ("zigbee2mqtt/bridge/request/permit_join", {"time": 120}))
with urllib.request.urlopen(url + "/events") as events:
    check("the screen hears what changes", len(json.loads(events.readline()[6:])["lamps"]) == 4)

check("without a microphone it cannot be switched on", post({"do": "listen", "on": True}) == 204 and lamps.listening is None)
lamps.listen(True)
check("listening can be switched off on the screen", post({"do": "listen", "on": False}) == 204 and lamps.listening is False)

if "--show" in sys.argv:
    lamps, sent, say = home()
    say("Sofa", {"state": "ON", "brightness": 200, "color_mode": "xy", "color": {"hue": 260, "saturation": 80}})
    say("Hall/availability", {"state": "offline"})
    lamps.listen(True)
    hue_console.serve(lamps)
    print("http://localhost:8099")
    while True:
        lamps.flush(time.monotonic())
        time.sleep(0.02)
