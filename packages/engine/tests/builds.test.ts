// The programs in `builds` run on a real board. Their pins must be those that the design gives to its cables.
import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { compileProgram } from '@cad/language';

const at = (path: string): URL => new URL(`../../../${path}`, import.meta.url);
/** What the cables of a design join: the pins at the controller, by what is at the other end. */
function cables(example: string): Map<string, string> {
  const { document } = compileProgram(readFileSync(at(`packages/engine/examples/${example}.cad`), 'utf8'));
  return new Map(document!.features.flatMap((f) => (f.kind === 'cable' && f.pins ? [[f.pins[1], f.pins[0]] as const] : [])));
}
/** 'Pico GP6 to GP9, GND' as [6, 7, 8, 9]. */
function gpios(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/GP(?:IO)?(\d+)(?: to GP(?:IO)?(\d+))?/g)) for (let n = Number(m[1]); n <= Number(m[2] ?? m[1]); n++) out.push(n);
  return out;
}
const used = (code: string, name: string): number[] => gpios(new RegExp(`^.*\\b${name}\\b.* = .*$`, 'm').exec(code)?.[0] ?? '');

it('the program of the synth uses the pins of the design', () => {
  const code = readFileSync(at('builds/small-synth/code.py'), 'utf8');
  const wires = cables('small-synth');
  expect(used(code, 'KEY_PINS')).toEqual([...gpios(wires.get('keys 1 to 4')!), ...gpios(wires.get('keys 5 to 8')!)]);
  expect(used(code, 'PAD_PINS')).toEqual(gpios(wires.get('pads 1 to 4')!));
  expect(used(code, 'BUS_SDA')).toEqual(gpios(wires.get('knob converter SDA, SCL, VIN, GND')!));
  expect(used(code, 'SOUND_DIN')).toEqual(gpios(wires.get('sound board DIN, BCLK, WSEL, VIN, GND')!));
  // The sound output takes only pins that are neighbours for these two.
  const [, bit, word] = used(code, 'SOUND_DIN');
  expect(Math.abs(bit! - word!)).toBe(1);
});

it('the program of the console uses the pins of the design', () => {
  const code = readFileSync(at('builds/hue-console/hue_console.py'), 'utf8');
  const wires = cables('hue-console');
  const numbers = /^DIAL_A, DIAL_B, DIAL_PUSH = (.*)$/m.exec(code)![1]!.split(', ').map(Number);
  expect(numbers).toEqual(gpios(wires.get('dial A, B, switch, common')!));
  // GPIO2 and GPIO3 are the first I2C bus of a Pi.
  expect(gpios(wires.get('converter SDA, SCL, VIN, GND')!)).toEqual([2, 3]);
  expect(code).toContain('I2C_BUS, CONVERTER = 1, 0x48');
});

it('the program of the robot uses the pins of the design', () => {
  const code = readFileSync(at('builds/rusty-robot/code.py'), 'utf8');
  const { document } = compileProgram(readFileSync(at('packages/engine/examples/rusty-robot.cad'), 'utf8'));
  const pins = document!.features.flatMap((f) => (f.kind === 'cable' && f.pins ? [[f.pins[0], f.pins[1]] as const] : []));
  const from = (start: string): number[] => gpios(pins.find(([, to]) => to.startsWith(start))![0]);
  expect([...used(code, 'RIGHT_PWM'), ...used(code, 'LEFT_PWM')]).toEqual(from('motor driver PWMA, AIN1, AIN2, PWMB, BIN1, BIN2'));
  expect(used(code, 'BUS_SDA')).toEqual(from('servo board SDA, SCL'));
  expect(used(code, 'SOUND_BCLK')).toEqual(from('amplifier BCLK, LRC, DIN'));
  expect(used(code, 'LIGHTS')).toEqual(from('right ring of lights DIN'));
  // The places on the servo board, by the servo at the other end.
  const place = (name: string): number => Number(new RegExp(`"${name}": \\((\\d)`).exec(code)![1]);
  const wired = new Map(pins.flatMap(([a, b]) => {
    const [board, servo] = a.startsWith('servo board') ? [a, b] : [b, a];
    const places = /^servo board ([\d, ]+)$/.exec(board)?.[1]?.split(', ') ?? [];
    return places.map((n, i) => [servo.split(', ')[i]!, Number(n)] as const);
  }));
  expect(Object.fromEntries(wired)).toEqual({
    'neck servo': place('look'), 'nod servo': place('nod'), 'right eye servo': place('right_eye'), 'left eye servo': place('left_eye'),
    'right arm servo': place('right_arm'), 'left arm servo': place('left_arm'),
  });
});

const python = spawnSync('python3', ['--version']).status === 0;
it.skipIf(!python).each(['small-synth/test_code.py', 'hue-console/test_console.py', 'rusty-robot/test_code.py'])('%s passes, against stand-ins for the hardware', (test) => {
  const run = spawnSync('python3', ['-B', at(`builds/${test}`).pathname], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
});
