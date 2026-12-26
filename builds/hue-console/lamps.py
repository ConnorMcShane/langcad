"""What the console knows about the lamps and does with them. No hardware and no network in here, so it can be tested anywhere."""
import json
import threading

BASE = "zigbee2mqtt/"
STEP = 0.05  # one click of the dial: 5% brighter or darker
PAUSE = 0.12  # a lamp gets at most eight messages a second: more would fill the radio
SCENES = {
    "Evening": {"level": 0.35, "cool": 0.0},
    "Read": {"level": 1.0, "cool": 0.45},
    "Day": {"level": 1.0, "cool": 1.0},
    "Sunset": {"level": 0.5, "hue": 18, "strength": 0.9},
    "Night": {"level": 0.02, "cool": 0.0},
}


def limit(x, low=0.0, high=1.0):
    return max(low, min(high, x))


class Lamps:
    def __init__(self, publish):
        self.publish = publish  # publish(topic, text)
        self.lock = threading.RLock()
        self.lamps = {}
        self.chosen = None  # the name of one lamp, or None for all
        self.waiting = {}  # what still has to be sent, by lamp
        self.sent_at = {}
        self.radio = False
        self.joining = False
        self.listening = None  # None without a microphone
        self.heard = ""
        self.times = 0  # how often something was heard: the same words can come twice
        self.version = 0

    # ---- what comes in from Zigbee2MQTT ----
    def message(self, topic, text):
        if not topic.startswith(BASE):
            return
        try:
            data = json.loads(text)
        except ValueError:
            return
        name = topic[len(BASE):]
        with self.lock:
            if name == "bridge/devices" and isinstance(data, list):
                self._devices(data)
            elif name == "bridge/state" and isinstance(data, dict):
                self.radio = data.get("state") == "online"
            elif name == "bridge/info" and isinstance(data, dict):
                self.joining = bool(data.get("permit_join"))
            elif name.endswith("/availability") and name[:-13] in self.lamps and isinstance(data, dict):
                self.lamps[name[:-13]]["reachable"] = data.get("state") == "online"
            elif name in self.lamps and isinstance(data, dict):
                self._state(self.lamps[name], data)
            else:
                return
            self.version += 1

    def _devices(self, devices):
        found = {}
        for device in devices:
            light = next((e for e in (device.get("definition") or {}).get("exposes", []) if e.get("type") == "light"), None)
            if not light:
                continue
            features = {f.get("name"): f for f in light.get("features", [])}
            name = device["friendly_name"]
            white = features.get("color_temp")
            lamp = self.lamps.get(name) or {"name": name, "on": False, "level": 1.0, "cool": None, "hue": None, "strength": 1.0, "reachable": True}
            lamp["white"] = [white.get("value_min", 153), white.get("value_max", 500)] if white else None
            lamp["colour"] = "color_xy" in features or "color_hs" in features
            lamp["dims"] = "brightness" in features
            found[name] = lamp
        self.lamps = dict(sorted(found.items()))
        self.waiting = {n: w for n, w in self.waiting.items() if n in found}
        if self.chosen not in self.lamps:
            self.chosen = None

    def _state(self, lamp, data):
        # What was just asked for counts, not an older answer that comes in late.
        busy = self.waiting.get(lamp["name"], {})
        if "state" in data and "state" not in busy:
            lamp["on"] = data["state"] == "ON"
        if isinstance(data.get("brightness"), (int, float)) and "brightness" not in busy:
            lamp["level"] = limit(data["brightness"] / 254)
        if "color" in busy or "color_temp" in busy:
            return
        colour = data.get("color")
        if data.get("color_mode") == "color_temp" and lamp["white"] and isinstance(data.get("color_temp"), (int, float)):
            low, high = lamp["white"]
            lamp["cool"], lamp["hue"] = limit((high - data["color_temp"]) / (high - low)), None
        elif data.get("color_mode") in ("xy", "hs") and isinstance(colour, dict) and "hue" in colour:
            lamp["hue"], lamp["strength"], lamp["cool"] = colour["hue"], limit(colour.get("saturation", 100) / 100), None

    # ---- what the hand does ----
    def targets(self):
        return [self.lamps[self.chosen]] if self.chosen else list(self.lamps.values())

    def choose(self, name):
        with self.lock:
            self.chosen = name if name in self.lamps else None
            self.version += 1

    def turn(self, clicks):
        with self.lock:
            for lamp in self.targets():
                if not lamp["on"] and clicks < 0:
                    continue
                start = lamp["level"] if lamp["on"] else 0.0
                self._want(lamp, on=True, level=limit(start + clicks * STEP, 0.01))

    def press(self):
        with self.lock:
            on = not any(lamp["on"] for lamp in self.targets())
            for lamp in self.targets():
                self._want(lamp, on=on)

    def switch(self, name):
        with self.lock:
            if name in self.lamps:
                self._want(self.lamps[name], on=not self.lamps[name]["on"])

    def slide(self, slider, x):
        """Slider 0 goes from warm to cool white, 1 through the colours, 2 from pale to strong colour."""
        with self.lock:
            for lamp in self.targets():
                if slider == 0:
                    self._want(lamp, on=True, cool=x)
                elif slider == 1:
                    self._want(lamp, on=True, hue=round(x * 359))
                elif lamp["hue"] is not None:
                    self._want(lamp, on=True, hue=lamp["hue"], strength=x)

    def scene(self, name):
        with self.lock:
            for lamp in self.targets():
                self._want(lamp, on=True, **SCENES[name])

    def ask(self, names, on=True, by=0.0, level=None, **colour):
        """What a voice asks for: `names` are the lamps, or None for those that the dial changes."""
        with self.lock:
            for lamp in self.targets() if names is None else [self.lamps[n] for n in names if n in self.lamps]:
                if by < 0 and not lamp["on"]:
                    continue
                if by:
                    level = limit((lamp["level"] if lamp["on"] else 0.0) + by, 0.01)
                self._want(lamp, on=on, level=level, **colour)

    def say(self, text):
        with self.lock:
            self.heard = text
            self.times += 1
            self.version += 1

    def listen(self, on):
        with self.lock:
            self.listening, self.heard = on, ""
            self.version += 1

    def join(self, seconds):
        self.publish(BASE + "bridge/request/permit_join", json.dumps({"time": seconds}))

    def _want(self, lamp, on, level=None, cool=None, hue=None, strength=None):
        ask = self.waiting.setdefault(lamp["name"], {})
        lamp["on"] = on
        ask["state"] = "ON" if on else "OFF"
        if not on:
            ask.pop("brightness", None)
        if level is not None and lamp["dims"]:
            lamp["level"] = level
            ask["brightness"] = max(1, round(level * 254))
        if hue is not None and lamp["colour"]:
            lamp["hue"], lamp["cool"] = hue, None
            lamp["strength"] = lamp["strength"] if strength is None else strength
            ask.pop("color_temp", None)
            ask["color"] = {"hue": hue, "saturation": round(lamp["strength"] * 100)}
        elif (cool is not None or hue is not None) and lamp["white"]:
            cool = 0.0 if cool is None else cool  # a lamp without colours shows warm white instead
            low, high = lamp["white"]
            lamp["cool"], lamp["hue"] = cool, None
            ask.pop("color", None)
            ask["color_temp"] = round(high - cool * (high - low))
        self.version += 1

    # ---- what goes out ----
    def flush(self, now):
        """Sends what is waiting. Fast turns of the dial become one message with the last value."""
        with self.lock:
            ready = [n for n in self.waiting if now - self.sent_at.get(n, -1) >= PAUSE]
            out = [(n, self.waiting.pop(n)) for n in ready]
            for name, _ in out:
                self.sent_at[name] = now
        for name, ask in out:
            self.publish(BASE + name + "/set", json.dumps({**ask, "transition": 0.2}))

    def picture(self):
        """Everything the screen shows."""
        with self.lock:
            return {"radio": self.radio, "joining": self.joining, "listening": self.listening, "heard": self.heard, "times": self.times, "chosen": self.chosen, "scenes": list(SCENES), "lamps": [dict(lamp) for lamp in self.lamps.values()]}
