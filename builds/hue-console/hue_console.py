"""The desk console for Hue lamps, on a Raspberry Pi 5. README.md beside it says how to set it up.
The pins are those of the design, packages/engine/examples/hue-console.cad."""
import json
import pathlib
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import voice
from lamps import BASE, Lamps

# ---- wiring ----
DIAL_A, DIAL_B, DIAL_PUSH = 17, 27, 22
I2C_BUS, CONVERTER = 1, 0x48
SLIDERS_TURNED = False  # True if a slider gets lower when you push it to the right
DIAL_TURNED = False  # True if the lamps get darker when you turn the dial to the right

PORT = 8099
PAGE = pathlib.Path(__file__).with_name("page.html")


def start_mqtt():
    import paho.mqtt.client as mqtt

    # Version 2 of the library wants to be told which way of calling back; version 1 does not know the question.
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2) if hasattr(mqtt, "CallbackAPIVersion") else mqtt.Client()
    lamps = Lamps(lambda topic, text: client.publish(topic, text))
    client.on_connect = lambda c, *_: c.subscribe(BASE + "#")
    client.on_message = lambda c, _, m: lamps.message(m.topic, m.payload.decode("utf-8", "replace"))
    client.connect_async("localhost", 1883)
    client.loop_start()
    return lamps


def start_dial(lamps):
    from gpiozero import Button, RotaryEncoder

    way = -1 if DIAL_TURNED else 1
    dial = RotaryEncoder(DIAL_A, DIAL_B, max_steps=0)
    dial.when_rotated_clockwise = lambda: lamps.turn(way)
    dial.when_rotated_counter_clockwise = lambda: lamps.turn(-way)
    push = Button(DIAL_PUSH, bounce_time=0.02)
    push.when_pressed = lamps.press
    return dial, push


def watch_sliders(lamps):
    from smbus2 import SMBus

    def read(bus, pin):
        # One reading of one input against ground, up to 4.096 V, at the fastest rate of the ADS1115.
        config = 0x8000 | (4 + pin) << 12 | 0x0200 | 0x0100 | 0x00E0 | 0x0003
        bus.write_i2c_block_data(CONVERTER, 1, [config >> 8, config & 0xFF])
        time.sleep(0.002)
        high, low = bus.read_i2c_block_data(CONVERTER, 0, 2)
        value = high << 8 | low
        volts = (value - 65536 if value > 32767 else value) * 4.096 / 32768
        x = max(0.0, min(1.0, volts / 3.3))
        return 1 - x if SLIDERS_TURNED else x

    was = [None] * 3
    with SMBus(I2C_BUS) as bus:
        while True:
            for pin in range(3):
                try:
                    x = read(bus, pin)
                except OSError:
                    time.sleep(1)
                    continue
                # Only a slider that moves counts, so nothing changes when the console starts.
                if was[pin] is None:
                    was[pin] = x
                elif abs(x - was[pin]) > 0.012:
                    was[pin] = x
                    lamps.slide(pin, x)
            time.sleep(0.02)


def optional(what, start):
    """The console also works while a part is not wired yet."""
    try:
        return start()
    except Exception as problem:  # each library has its own errors for a part that is not there
        print(f"No {what}: {problem}")
        return None


def handler(lamps):
    actions = {
        "choose": lambda d: lamps.choose(d.get("name")),
        "switch": lambda d: lamps.switch(d.get("name")),
        "press": lambda d: lamps.press(),
        "turn": lambda d: lamps.turn(int(d["clicks"])),
        "slide": lambda d: lamps.slide(int(d["slider"]), max(0.0, min(1.0, float(d["x"])))),
        "scene": lambda d: lamps.scene(d["name"]),
        "listen": lambda d: lamps.listen(d.get("on") is True) if lamps.listening is not None else None,
        "join": lambda d: lamps.join(120 if d.get("on") else 0),
    }

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def answer(self, code, kind="text/plain", body=b""):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/":
                self.answer(200, "text/html; charset=utf-8", PAGE.read_bytes())
            elif self.path == "/events":
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                seen, quiet = None, 0.0
                try:
                    while True:
                        if lamps.version != seen:
                            seen, quiet = lamps.version, 0.0
                            self.wfile.write(f"data: {json.dumps(lamps.picture())}\n\n".encode())
                        elif quiet > 10:
                            quiet = 0.0
                            self.wfile.write(b": still here\n\n")
                        time.sleep(0.05)
                        quiet += 0.05
                except OSError:
                    pass  # the page was closed
            else:
                self.answer(404)

        def do_POST(self):
            # Another web page cannot send this type without asking first, and it gets no answer to that.
            if self.path != "/do" or self.headers.get("Content-Type") != "application/json":
                return self.answer(404)
            try:
                data = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 4096)))
                actions[data["do"]](data)
            except (KeyError, TypeError, ValueError):
                return self.answer(400)
            self.answer(204)

    return Handler


def serve(lamps, port=PORT):
    server = ThreadingHTTPServer(("127.0.0.1", port), handler(lamps))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def main():
    lamps = start_mqtt()
    controls = optional("dial", lambda: start_dial(lamps))  # kept, or the dial stops working
    threading.Thread(target=lambda: optional("sliders", lambda: watch_sliders(lamps)), daemon=True).start()
    threading.Thread(target=lambda: optional("microphone", lambda: voice.listen(lamps)), daemon=True).start()
    serve(lamps)
    print(f"The console is on http://localhost:{PORT}", "" if controls else "(without the dial)")
    while True:
        lamps.flush(time.monotonic())
        time.sleep(0.02)


if __name__ == "__main__":
    main()
