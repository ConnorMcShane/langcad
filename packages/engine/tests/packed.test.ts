// The language and the engine as packages of their own: packed as they would be published, and used by plain Node outside this repository.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { compileProgram, LANGUAGE_VERSION } from '@cad/language';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const programs = [...read('packages/language/README.md').matchAll(/^```cad\n([\s\S]*?)^```/gm)].map((m) => m[1]!);

describe('packed for others', () => {
  const user = realpathSync(mkdtempSync(join(tmpdir(), 'cad-user-')));
  const inUser = (...args: string[]) => spawnSync(process.execPath, args, { cwd: user, encoding: 'utf8' });

  beforeAll(() => {
    execFileSync(process.execPath, [join(root, 'scripts/pack.mjs'), join(user, 'packed')]);
    // A project of somebody else, with both installed beside the libraries the engine names.
    const modules = join(user, 'node_modules');
    mkdirSync(join(modules, '@cad'), { recursive: true });
    mkdirSync(join(modules, '@salusoft89'));
    for (const name of ['language', 'engine']) symlinkSync(join(user, 'packed', name), join(modules, '@cad', name));
    for (const name of ['occt-wasm', 'immer', '@salusoft89/planegcs', '@types', 'undici-types']) symlinkSync(join(root, 'node_modules', name), join(modules, name));
    writeFileSync(join(user, 'package.json'), '{"type":"module"}');
    writeFileSync(join(user, 'pot.cad'), programs[0]!);
  }, 120_000);

  it('the language compiles a program and writes a change back, with nothing else installed', () => {
    writeFileSync(join(user, 'a.js'), `import { readFileSync } from 'node:fs';
import { compileProgram, reconcile } from '@cad/language';
const text = readFileSync('pot.cad', 'utf8');
const { ok, document } = compileProgram(text);
const parameters = document.parameters.map((p) => (p.name === 'high' ? { ...p, expr: '100 mm' } : p));
console.log(ok, reconcile(text, { ...document, parameters }) === text.replace('high = 90 mm', 'high = 100 mm'));`);
    expect(inUser('a.js')).toMatchObject({ stderr: '', stdout: 'true true\n' });
    expect(JSON.parse(readFileSync(join(user, 'packed/language/package.json'), 'utf8'))).not.toHaveProperty('dependencies');
  });

  it('the command builds the program on the first page and writes its file', () => {
    const run = inUser('packed/engine/cli.js', 'pot.cad', '--export', 'pot.3mf', '--json');
    expect(run.status).toBe(0);
    // A pot by hand: the tube and its floor, less the bevel at the foot.
    const solid = Math.PI * (37.4 ** 2 * 90 - 35 ** 2 * 87.6);
    const volume = (JSON.parse(run.stdout) as { bodies: { volume: number }[] }).bodies[0]!.volume;
    expect(volume).toBeLessThan(solid);
    expect(volume / solid).toBeGreaterThan(0.99);
    expect(readFileSync(join(user, 'pot.3mf')).subarray(0, 2).toString()).toBe('PK');
  });

  it('its types hold under the strict rules of Node', () => {
    writeFileSync(join(user, 'b.ts'), `import { compileProgram, type ModelDocument } from '@cad/language';
import { openCad } from '@cad/engine';
const document: ModelDocument = compileProgram('').document;
const part = await openCad().build('');
// @ts-expect-error a volume is a number
const wrong: string = part.built.report.bodies[0]!.volume;
console.log(document, wrong);`);
    const run = inUser(join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck', 'false', '--module', 'nodenext', '--target', 'es2023', '--types', 'node', 'b.ts');
    expect(run.stdout).toBe('');
    expect(run.status).toBe(0);
  });

  it('cannot be published by accident', () => {
    for (const name of ['language', 'engine']) expect(JSON.parse(readFileSync(join(user, 'packed', name, 'package.json'), 'utf8'))).toMatchObject({ private: true, license: 'MIT' });
  });
});

describe('the pages for others', () => {
  it('every program on the first page compiles without a warning', () => {
    expect(programs.length).toBeGreaterThan(0);
    for (const text of programs) expect(compileProgram(text).diagnostics).toEqual([]);
  });

  it('the history begins with the version the language has now', () => {
    expect(/^\| (\d+\.\d+) \|/m.exec(read('packages/language/CHANGELOG.md'))?.[1]).toBe(LANGUAGE_VERSION);
  });
});
