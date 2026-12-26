"""Runs code.py on a computer, against stand-ins for the board: python3 test_code.py"""
import pathlib
import sys
import types

CODE = (pathlib.Path(__file__).parent / "code.py").read_text()


class Thing:
    def __init__(self, *args, **more):
        self.args = args
        self.__dict__.update(more)


class Lamps(list):
    def __init__(self, pin, count, **more):
        super().__init__([(0, 0, 0)] * count)

    def show(self):
        pass


def load(absent=()):
    """The names of the program, with each part of the board standing in for the real one."""
    def module(name, **what):
        m = types.ModuleType(name)
        m.__dict__.update(what)
        sys.modules[name] = m

    def part(name, build):
        def make(*args, **more):
            if name in absent:
                raise ValueError("No I2C device at address")
            return build(*args, **more)
        return make

    routes = {}

    class Server:
        def __init__(self, pool):
            pass

        def route(self, path, method):
            return lambda f: routes.setdefault(path, f)

        def start(self, host, port):
            pass

        def poll(self):
            pass

    synth = Thing(on=[], press=lambda n: synth.on.append(n), release=lambda n: synth.on.remove(n))
    module("board", __getattr__=lambda name: name)
    module("busio", I2C=part("bus", lambda scl, sda, frequency: "i2c"))
    module("digitalio", DigitalInOut=lambda pin: Thing(value=False), Direction=Thing(OUTPUT=1))
    module("pwmio", PWMOut=lambda pin, frequency: Thing(duty_cycle=0))
    module("adafruit_pca9685", PCA9685=part("servo board", lambda bus, address: Thing(channels=list(range(16)))))
    module("adafruit_motor")
    module("adafruit_motor.servo", Servo=lambda channel, **m: Thing(channel, angle=90))
    module("neopixel", NeoPixel=Lamps)
    module("audiobusio", I2SOut=lambda *pins: Thing(play=lambda x: None))
    module("synthio", Synthesizer=lambda **m: synth, Envelope=lambda **m: None, Note=lambda frequency: Thing(frequency=frequency))
    module("adafruit_vl53l0x", VL53L0X=part("distance sensor", lambda bus: Thing(range=900, start_continuous=lambda: None)))
    module("socketpool", SocketPool=lambda radio: None)
    module("wifi", radio=Thing(start_ap=lambda *a: None, ipv4_address_ap="192.168.4.1"))
    module("adafruit_httpserver", GET="GET", Server=Server, Response=lambda request, body, **m: body)
    names = {"__name__": "rusty", "routes": routes, "synth": synth}
    exec(compile(CODE, "code.py", "exec"), names)
    return names


def live(n, start, seconds):
    """Lets time go by, in steps of 0.02 seconds."""
    for i in range(int(round(seconds / 0.02))):
        t = start + i * 0.02
        n["step"](t, 0.02)
        n["glow"](t)
        for name, s in n["SERVOS"].items():
            assert s[3] - 0.01 <= n["now_at"][name] <= s[4] + 0.01, name + " goes too far"
    return start + seconds


def check(what, ok):
    if not ok:
        raise SystemExit("FAILED: " + what)
    print("ok:", what)


def speeds(n):
    return n["right"].speed, n["left"].speed


n = load()
check("all parts are found", n["missing"] == [])

n["ask"]("drive", 0, 0, 1)
check("he drives straight on", speeds(n) == (1, 1))
check("the two motors, which face away from each other, get opposite signs", n["right"].one.value != n["left"].one.value)
check("he keeps under the top speed", n["right"].pwm.duty_cycle == int(65535 * n["TOP_SPEED"]))
live(n, 0.02, 0.4)
check("he still drives a moment later", speeds(n) == (1, 1))
live(n, 0.42, 0.6)
check("he stops when the phone is silent", speeds(n) == (0, 0) and n["right"].pwm.duty_cycle == 0)

n["ask"]("drive", 5, 1, 0)
check("he turns to his right: the left track goes on, the right one back", n["left"].speed > 0 > n["right"].speed)

n["distance"] = 10
n["ask"]("drive", 6, 0, 1)
check("he does not drive into a wall", speeds(n) == (0, 0))
n["ask"]("drive", 6, 0, -1)
live(n, 6, 0.3)
check("he does drive away from it", speeds(n) == (-1, -1))
n["distance"] = 200
n["ask"]("drive", 7, 0, 1)
n["distance"] = 10
live(n, 7, 0.1)
check("he stops when something comes in front of him", speeds(n) == (0, 0))
n["distance"] = 200

for name in n["MOODS"]:
    n["ask"](name, 10)
    end = live(n, 10, 4)
    check(f"after being {name} he is at rest again", all(abs(x) < 0.5 for x in n["now_at"].values()) and speeds(n) == (0, 0) and not n["synth"].on)

n["ask"]("look", 20, 1, 1)
live(n, 20, 2)
check("he looks to his right and up", n["now_at"]["look"] == -70 and n["now_at"]["nod"] == 22)
n["ask"]("arms", 22, 0, 1)
live(n, 22, 2)
check("both arms go up, their servos opposite ways", n["servos"]["right_arm"].angle > 90 > n["servos"]["left_arm"].angle)

n = load()
n["ask"]("wander", 0)
live(n, 0, 3)
check("he wanders ahead", n["right"].speed == n["left"].speed > 0)
n["distance"] = 15
live(n, 3, 0.3)
check("he turns away from a wall", n["right"].speed != n["left"].speed)
n["distance"] = 200
live(n, 3.3, 3)
check("and goes on", n["right"].speed == n["left"].speed > 0)
n["ask"]("stop", 7)
live(n, 7, 1)
check("stop stops him", speeds(n) == (0, 0))

page = n["routes"]["/"](None)
check("the page has his buttons", "dance" in page and "/do?" in page)
n["routes"]["/do"](Thing(query_params={"w": "look", "x": "not a number", "y": "0.5"}))
check("a wrong number from the phone does no harm", n["goal"]["nod"] == 11 and n["goal"]["look"] == 0)
n["routes"]["/do"](Thing(query_params={"w": "nonsense"}))

n = load(absent=("servo board", "distance sensor"))
check("he runs without parts that are not there yet, and names them", n["missing"] == ["servo board", "distance sensor"])
n["ask"]("dance", 0)
live(n, 0, 4)
check("and dances all the same", speeds(n) == (0, 0))
n = load(absent=("bus",))
live(n, 0, 1)
check("also without the bus", n["missing"] == ["I2C bus, GP4 and GP5"])
