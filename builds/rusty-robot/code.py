# Rusty, a small tracked robot: two motors, six servos, two rings of light, a voice and a distance sensor on a Raspberry Pi Pico 2 W.
# For CircuitPython. Copy this file to the CIRCUITPY drive; README.md beside it says what else goes there.
# The pins are those of the design, packages/engine/examples/rusty-robot.cad.
import time

import board
import busio
import digitalio
import pwmio

# ---- wiring ----
BUS_SDA, BUS_SCL = board.GP4, board.GP5
RIGHT_PWM, RIGHT_1, RIGHT_2 = board.GP6, board.GP7, board.GP8
LEFT_PWM, LEFT_1, LEFT_2 = board.GP9, board.GP10, board.GP11
LIGHTS = board.GP15
SOUND_BCLK, SOUND_WSEL, SOUND_DIN = board.GP16, board.GP17, board.GP18
SERVO_BOARD = 0x40

# ---- things you may want to change ----
WIFI_NAME = "Rusty"
WIFI_PASSWORD = "hello-rusty"  # at least 8 characters; choose your own
TOP_SPEED = 0.8  # 1 is as fast as the motors go
RIGHT_TURNED, LEFT_TURNED = False, True  # change one if that track runs backwards
BRIGHTNESS = 0.25
STOP_AT = 18  # cm: closer than this, he does not drive forwards
# Each servo: its place on the servo board, which way is plus, a small correction in degrees, and how far it may go.
SERVOS = {
    "look": (0, 1, 0, -70, 70),  # plus is to his left
    "nod": (1, 1, 0, -22, 22),  # plus is up
    "right_eye": (2, 1, 0, -14, 14),  # plus lifts the outer side of the eye
    "left_eye": (3, -1, 0, -14, 14),
    "right_arm": (4, 1, 0, -22, 42),  # plus is up
    "left_arm": (5, -1, 0, -22, 42),
}
# If nothing was heard from the phone for this long while driving, he stops (seconds).
SILENCE = 0.7

missing = []


def attempt(name, build):
    """A part that does not answer is named and left out, so that you can add the parts one at a time."""
    try:
        return build()
    except Exception as e:  # noqa: any fault of one part must not stop the others
        missing.append(name)
        print("Not found:", name, "-", e)
        return None


def clamp(x, low, high):
    return max(low, min(high, x))


# ---- motors ----
class Track:
    def __init__(self, pwm, one, two, turned):
        self.pwm = pwmio.PWMOut(pwm, frequency=20000)
        self.one, self.two = digitalio.DigitalInOut(one), digitalio.DigitalInOut(two)
        for pin in (self.one, self.two):
            pin.direction = digitalio.Direction.OUTPUT
        self.turned, self.speed = turned, 0.0

    def run(self, speed):
        self.speed = speed = clamp(speed, -1, 1)
        ahead = (speed > 0) != self.turned
        self.one.value = bool(speed) and ahead
        self.two.value = bool(speed) and not ahead
        self.pwm.duty_cycle = int(65535 * abs(speed) * TOP_SPEED)


right = Track(RIGHT_PWM, RIGHT_1, RIGHT_2, RIGHT_TURNED)
left = Track(LEFT_PWM, LEFT_1, LEFT_2, LEFT_TURNED)


def drive(ahead, turn):
    """ahead and turn go from -1 to 1. A plus turn is to his left."""
    right.run(ahead + turn)
    left.run(ahead - turn)


# ---- servos: they glide to where they should be ----
def find_bus():
    return busio.I2C(BUS_SCL, BUS_SDA, frequency=400_000)


bus = attempt("I2C bus, GP4 and GP5", find_bus)


def find_servos():
    from adafruit_motor.servo import Servo
    from adafruit_pca9685 import PCA9685

    chip = PCA9685(bus, address=SERVO_BOARD)
    chip.frequency = 50
    return {name: Servo(chip.channels[s[0]], min_pulse=600, max_pulse=2400) for name, s in SERVOS.items()}


servos = attempt("servo board", find_servos) if bus else None
now_at = {name: 0.0 for name in SERVOS}
goal = {name: 0.0 for name in SERVOS}


def pose(**angles):
    for name, angle in angles.items():
        low, high = SERVOS[name][3:]
        goal[name] = clamp(angle, low, high)


def glide(seconds, speed=150):
    """Moves each servo a little towards its goal, at most `speed` degrees a second, slower near the end."""
    for name, (_, way, trim, _, _) in SERVOS.items():
        gap = goal[name] - now_at[name]
        step = clamp(gap * min(1, 9 * seconds), -speed * seconds, speed * seconds)
        now_at[name] += gap if abs(gap) < 0.2 else step
        if servos:
            servos[name].angle = clamp(90 + way * (now_at[name] + trim), 0, 180)


# ---- lights ----
def find_lights():
    from neopixel import NeoPixel

    return NeoPixel(LIGHTS, 24, brightness=BRIGHTNESS, auto_write=False)


lights = attempt("lights", find_lights)
colour = [255, 190, 90]
next_blink = 3.0


def glow(t):
    """A warm light that breathes, and a blink now and then: the light runs out from the top and the bottom."""
    global next_blink
    if t > next_blink + 0.22:
        next_blink = t + 2 + (t * 7.3) % 4
    shut = t >= next_blink
    level = 0.75 + 0.25 * abs(1 - (t % 3) / 1.5)
    if not lights:
        return
    for i in range(24):
        # In each ring lamp 0 is at the top. While he blinks only the lamps at the two sides stay lit.
        side = i % 12 in (3, 9)
        lights[i] = tuple(int(c * level) for c in colour) if side or not shut else (0, 0, 0)
    lights.show()


# ---- voice ----
def find_voice():
    import audiobusio
    import synthio

    out = audiobusio.I2SOut(SOUND_BCLK, SOUND_WSEL, SOUND_DIN)
    synth = synthio.Synthesizer(sample_rate=22050)
    synth.envelope = synthio.Envelope(attack_time=0.02, release_time=0.08, sustain_level=0.35)
    out.play(synth)
    return out, synth, synthio


voice = attempt("voice", find_voice)
saying = []  # what is still to come: (from Hz, to Hz, seconds)
sounding = None  # (note, from, to, start, seconds)


def say(*slides):
    saying[:] = slides


def talk(t):
    """Sings what is to be said: each piece slides from one tone to another."""
    global sounding
    if sounding:
        note, a, b, start, long = sounding
        if t - start < long:
            note.frequency = a + (b - a) * (t - start) / long
            return
        if voice:
            voice[1].release(note)
        sounding = None
    if saying:
        a, b, long = saying.pop(0)
        if voice:
            note = voice[2].Note(frequency=a)
            voice[1].press(note)
            sounding = (note, a, b, t, long)


# ---- distance ----
def find_eyesight():
    from adafruit_vl53l0x import VL53L0X

    sensor = VL53L0X(bus)
    sensor.measurement_timing_budget = 33000
    sensor.start_continuous()
    return sensor


eyesight = attempt("distance sensor", find_eyesight) if bus else None
distance = 200.0  # cm


def measure():
    global distance
    if not eyesight:
        return
    try:
        seen = eyesight.range / 10
        # It gives a very small or a very large number when nothing comes back.
        distance = 200.0 if seen < 2 or seen > 200 else seen
    except (OSError, RuntimeError):
        distance = 200.0


# ---- moods: a colour, something to say, and poses in time ----
REST = dict(look=0, nod=0, right_eye=0, left_eye=0, right_arm=0, left_arm=0)
MOODS = {
    "hello": ((255, 190, 90), ((500, 900, 0.18), (900, 700, 0.3)), (
        (0.0, dict(nod=10, right_eye=8, left_eye=8, right_arm=40)), (0.5, dict(right_arm=15)), (0.8, dict(right_arm=40)),
        (1.1, dict(right_arm=15)), (1.4, dict(right_arm=40)), (1.9, REST))),
    "happy": ((255, 170, 40), ((600, 1200, 0.12), (700, 1400, 0.12), (900, 1700, 0.25)), (
        (0.0, dict(nod=18, right_eye=12, left_eye=12, right_arm=40, left_arm=40)), (0.4, dict(right_arm=10, left_arm=10)),
        (0.7, dict(right_arm=40, left_arm=40)), (1.2, REST))),
    "sad": ((60, 90, 255), ((600, 330, 0.5), (420, 220, 0.8)), (
        (0.0, dict(nod=-20, right_eye=-14, left_eye=-14, right_arm=-20, left_arm=-20)), (2.6, REST))),
    "curious": ((90, 255, 190), ((500, 620, 0.12), (620, 1000, 0.3)), (
        (0.0, dict(look=30, nod=8, right_eye=12, left_eye=-8)), (0.9, dict(look=-30, right_eye=-8, left_eye=12)), (1.9, REST))),
    "startled": ((255, 40, 30), ((1500, 700, 0.15), (1500, 700, 0.15)), (
        (0.0, dict(nod=20, right_eye=14, left_eye=14, right_arm=40, left_arm=40)), (0.8, REST))),
    "dance": ((255, 60, 200), ((523, 523, 0.16), (659, 659, 0.16), (784, 784, 0.16), (1047, 1047, 0.3), (784, 784, 0.16), (1047, 1047, 0.4)), (
        (0.0, dict(look=25, right_arm=40, left_arm=-15, turn=0.6)), (0.45, dict(look=-25, right_arm=-15, left_arm=40, turn=-0.6)),
        (0.9, dict(look=25, right_arm=40, left_arm=-15, turn=0.6)), (1.35, dict(look=-25, right_arm=-15, left_arm=40, turn=-0.6)),
        (1.8, dict(REST, turn=0)))),
}
mood = None  # (poses still to come, when it began)


def feel(name, t):
    global mood
    if name not in MOODS:
        return
    lamp, words, poses = MOODS[name]
    colour[:] = lamp
    say(*words)
    mood = (list(poses), t)


def act(t):
    """Plays the poses of the mood when their time comes."""
    global mood
    while mood and t - mood[1] >= mood[0][0][0]:
        step = dict(mood[0].pop(0)[1])
        turn = step.pop("turn", None)
        if turn is not None:
            drive(0, turn)
        pose(**step)
        if not mood[0]:
            mood = None


# ---- what he does ----
wander = False
heard = -10.0  # when the phone last asked him to drive
turning_until = 0.0
turn_way = 1


def ask(what, t, x=0.0, y=0.0):
    """One order, from the page on the phone."""
    global wander, heard
    if what == "drive":
        wander, heard = False, t
        drive(clamp(y, -1, 1) if y < 0 or distance > STOP_AT else 0, clamp(-x, -1, 1) * 0.7)
    elif what == "look":
        pose(look=-70 * clamp(x, -1, 1), nod=22 * clamp(y, -1, 1))
    elif what == "arms":
        pose(right_arm=40 * clamp(y, -1, 1), left_arm=40 * clamp(y, -1, 1))
    elif what == "wander":
        wander = not wander
        drive(0, 0)
        feel("curious" if wander else "hello", t)
    elif what == "stop":
        wander = False
        drive(0, 0)
    else:
        feel(what, t)


def roam(t):
    """Drives about by himself, and turns away from what stands in front of him."""
    global turning_until, turn_way
    if t < turning_until:
        return
    if distance < STOP_AT + 7:
        turn_way = -turn_way
        turning_until = t + 0.9
        feel("startled" if distance < 10 else "curious", t)
        drive(-0.3, 0.5 * turn_way)
    else:
        drive(0.5, 0)


def step(t, seconds):
    """One pass: everything that goes on by itself."""
    act(t)
    if wander:
        roam(t)
    elif not mood:
        # No word from the phone, or something in front of him: stand still.
        if right.speed or left.speed:
            if t - heard > SILENCE or (right.speed + left.speed > 0 and distance < STOP_AT):
                drive(0, 0)
    glide(seconds)
    talk(t)


# ---- the page for your phone ----
PAGE = """<!doctype html><meta name=viewport content="width=device-width,user-scalable=no"><title>Rusty</title>
<style>body{margin:0;background:#2b2118;color:#fff;font:18px system-ui;text-align:center;touch-action:none;user-select:none}
.pad{width:42vw;height:42vw;max-width:260px;max-height:260px;border-radius:50%;background:#f0a51f;display:inline-block;margin:3vw;position:relative}
.pad i{position:absolute;left:35%;top:35%;width:30%;height:30%;border-radius:50%;background:#fff}
button{font:inherit;border:0;border-radius:14px;padding:14px 18px;margin:5px;background:#ffcb52;color:#2b2118}</style>
<h2>Rusty</h2><div class=pad id=drive><i></i></div><div class=pad id=look><i></i></div><p>drive &nbsp; &nbsp; &nbsp; look</p>
<div id=b></div><script>
const go=(q)=>fetch('/do?'+q).catch(()=>{});
for(const n of ['hello','happy','sad','curious','dance','wander','stop']){const e=document.createElement('button');e.textContent=n;e.onclick=()=>go('w='+n);b.append(e)}
for(const [n,y] of [['arms up',1],['arms down',-.5]]){const e=document.createElement('button');e.textContent=n;e.onclick=()=>go('w=arms&y='+y);b.append(e)}
for(const p of document.querySelectorAll('.pad')){let on=0,x=0,y=0,busy=0;const dot=p.firstChild;
const at=(e)=>{const r=p.getBoundingClientRect();x=Math.max(-1,Math.min(1,(e.clientX-r.left)/r.width*2-1));y=Math.max(-1,Math.min(1,1-(e.clientY-r.top)/r.height*2));dot.style.left=35+x*35+'%';dot.style.top=35-y*35+'%'};
const send=async()=>{if(busy)return;busy=1;await go('w='+p.id+'&x='+x.toFixed(2)+'&y='+y.toFixed(2));busy=0};
p.onpointerdown=(e)=>{p.setPointerCapture(e.pointerId);on=1;at(e);send()};p.onpointermove=(e)=>{if(on)at(e)};
p.onpointerup=p.onpointercancel=()=>{on=0;x=y=0;dot.style.left=dot.style.top='35%';if(p.id=='drive')go('w=stop')};
setInterval(()=>{if(on)send()},150)}
</script>"""


def number(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return 0.0


def find_phone():
    import socketpool
    import wifi
    from adafruit_httpserver import GET, Response, Server

    wifi.radio.start_ap(WIFI_NAME, WIFI_PASSWORD)
    server = Server(socketpool.SocketPool(wifi.radio))

    @server.route("/", GET)
    def page(request):
        return Response(request, PAGE, content_type="text/html")

    @server.route("/do", GET)
    def order(request):
        q = request.query_params
        ask(q.get("w", ""), time.monotonic(), number(q.get("x")), number(q.get("y")))
        return Response(request, "ok")

    server.start(str(wifi.radio.ipv4_address_ap), 80)
    print("Join the WiFi", WIFI_NAME, "and open http://" + str(wifi.radio.ipv4_address_ap))
    return server


phone = attempt("WiFi", find_phone)


def main():
    last = time.monotonic()
    seen = shown = 0.0
    feel("sad" if missing else "hello", last)
    while True:
        t = time.monotonic()
        step(t, min(0.1, t - last))
        last = t
        if t - seen > 0.1:
            seen = t
            measure()
        if t - shown > 0.04:
            shown = t
            glow(t)
        if phone:
            try:
                phone.poll()
            except OSError as e:
                print("WiFi:", e)
        time.sleep(0.005)


if __name__ == "__main__":
    try:
        main()
    finally:
        # Whatever goes wrong, the tracks stand still.
        drive(0, 0)
