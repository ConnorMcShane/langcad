// The engine as a tool: the front door for programs, and the command line on top of it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { openCad } from '../src/cad';
import { modelText, objectsOf, readGlb, readObj, readZip, signedVolume, volumeOf } from '../src/files/testing';

const PLATE = `base = sketch(on: XY) { outline = rect(center: (0, 0), size: (30, 20)) }
plate = extrude(base, distance: 10)
bore = sketch(on: XY) { round = circle(center: (0, 0), diameter: 8) }
hole = extrude(bore, through: true, cut: plate)
look(plate, material: pla, color: orange)
`;
const TWO = `${PLATE}bolt = screw("M3", length: 10, at: (40, 0, 10), facing: Z)
`;
const VOLUME = 30 * 20 * 10 - Math.PI * 16 * 10;

const cad = openCad({ application: 'test' });
afterAll(() => cad.close());

describe('the engine as a tool', () => {
  it('a program goes in; words, a picture and every kind of file come out, with the volume worked out by hand', async () => {
    const part = await cad.build(PLATE);
    expect(part.words()).toContain('plate');
    expect(part.ok).toBe(true);
    expect([...(await part.picture())!.slice(1, 4)]).toEqual([...new TextEncoder().encode('PNG')]);
    const fine = { quality: 'fine' } as const;
    const [object, ...others] = objectsOf(modelText(readZip((await part.file('3mf', fine))!)));
    expect(others).toEqual([]);
    expect(object!.name).toBe('Plate');
    expect(Math.abs(signedVolume(object!.mesh) / VOLUME - 1)).toBeLessThan(1e-3);
    const glb = readGlb((await part.file('glb', fine))!).parts[0]!;
    expect(volumeOf(glb.positions, glb.indices) * 1e9).toBeCloseTo(signedVolume(object!.mesh), 0);
    expect(readObj((await part.file('obj'))!).parts.map((p) => p.name)).toEqual(['Plate']);
    expect(new TextDecoder().decode((await part.file('step'))!)).toMatch(/^ISO-10303-21/);
    const stl = (await part.file('stl'))!;
    expect(stl.byteLength).toBe(84 + 50 * new DataView(stl.buffer, stl.byteOffset).getUint32(80, true));
    expect(await part.guide()).toBeNull();
    expect(part.drawings()).toContain('<svg');
  });

  it('made: what is bought stays out of the file', async () => {
    const part = await cad.build(TWO);
    const names = async (made: boolean): Promise<string[]> => objectsOf(modelText(readZip((await part.file('3mf', { made }))!))).map((o) => o.name);
    expect((await names(false)).length).toBe(2);
    expect(await names(true)).toEqual(['Plate']);
    expect(await part.guide()).toContain('<html');
  });

  it('nothing built gives nothing to write, and says why', async () => {
    const part = await cad.build('plate = extrude(nothing, distance: 10)\n');
    expect(part.ok).toBe(false);
    expect(await part.file('3mf')).toBeNull();
    expect(part.words()).toContain('nothing');
  });
});

describe('the command line', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'cad-'));
  const cli = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(root, 'packages/engine/src/cli.ts'), ...args], { cwd: root, encoding: 'utf8' });
  const at = (name: string): string => join(dir, name);

  it('writes the files it is asked for, and the report as JSON alone', () => {
    writeFileSync(at('plate.cad'), PLATE);
    const run = cli(at('plate.cad'), '--export', `${at('plate.3mf')},${at('plate.step')}`, '--json');
    expect(run.stderr).toContain('plate.step');
    expect(run.status).toBe(0);
    const report = JSON.parse(run.stdout) as { ok: boolean; bodies: { name: string; volume: number }[] };
    expect(report.ok).toBe(true);
    expect(report.bodies[0]!.volume).toBeCloseTo(VOLUME, 0);
    expect(objectsOf(modelText(readZip(readFileSync(at('plate.3mf')))))[0]!.name).toBe('Plate');
    expect(readFileSync(at('plate.step'), 'utf8')).toMatch(/^ISO-10303-21/);
  });

  it('writes no file from a program with errors, and ends with 1', () => {
    writeFileSync(at('broken.cad'), `${PLATE}more = extrude(nothing, distance: 5)\n`);
    const run = cli(at('broken.cad'), '--export', at('broken.3mf'));
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('was not written: the program has errors');
    expect(existsSync(at('broken.3mf'))).toBe(false);
  });

  it('writes the line for a file to import, and builds with the file beside the program', async () => {
    const made = await cad.build(PLATE);
    writeFileSync(at('Old plate 2.step'), (await made.file('step'))!);
    const line = cli('--import', at('Old plate 2.step'));
    expect(line.status).toBe(0);
    expect(line.stdout).toMatch(/^old_plate_2 = import\("Old plate 2\.step", format: step, units: mm, sha256: "[0-9a-f]{64}", bytes: \d+\)\n$/);

    const cut = `${line.stdout}s = sketch(on: XY) { round = circle(center: (10, 0), diameter: 4) }\nh = extrude(s, through: true, cut: old_plate_2)\n`;
    writeFileSync(at('more.cad'), cut);
    // Another name is no matter: the file is known by what is in it.
    renameSync(at('Old plate 2.step'), at('renamed.stp'));
    const run = cli(at('more.cad'), '--json');
    expect(run.status, run.stdout).toBe(0);
    expect((JSON.parse(run.stdout) as { bodies: { volume: number }[] }).bodies[0]!.volume).toBeCloseTo(VOLUME - Math.PI * 4 * 10, 0);

    writeFileSync(at('renamed.stp'), 'something else');
    const gone = cli(at('more.cad'));
    expect(gone.status).toBe(1);
    expect(gone.stdout).toContain('--import FILE');
  });

  it('says what is wrong with a request before it builds', () => {
    for (const [args, words] of [
      [['--export', 'part.dwg'], '.3mf, .stl, .step, .glb, .obj'],
      [['--colour', 'red'], 'There is no option --colour'],
      [['--quality', 'best'], 'draft, normal, fine'],
      [['--render'], 'needs a value'],
      [['--import', 'part.dwg'], 'ends in .step, .stp, .stl or .3mf'],
      [['--import', 'nowhere.step'], 'nowhere.step cannot be read'],
    ] as const) {
      const run = cli(at('plate.cad'), ...args);
      expect(run.status).toBe(2);
      expect(run.stderr).toContain(words);
    }
  });
});
