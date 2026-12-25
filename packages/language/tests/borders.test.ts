// The borders between the packages. What each may use is the table in docs/ARCHITECTURE.md; the language uses nothing, so that it can be
// released by itself.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Each package's folder and the packages of this repository its source may import. */
const MAY_USE: Readonly<Record<string, readonly string[]>> = {
  'packages/language': [],
  'packages/config': [],
  'packages/ai': [],
  'packages/kernel': ['config'],
  'packages/solver': ['config'],
  'packages/document': ['language'],
  'packages/persistence': ['config', 'document', 'language'],
  'packages/engine': ['ai', 'document', 'kernel', 'language', 'solver'],
  'apps/server': ['ai', 'config', 'engine'],
};

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

/** Everything a file imports, exports again or loads. Types count: a type is a dependency too. */
const importsOf = (path: string): string[] => {
  const text = readFileSync(path, 'utf8');
  return [/^(?:import|export)\s[^;'"`]*?from\s+'([^']+)'/gm, /^import\s+'([^']+)'/gm, /\bimport\(\s*'([^']+)'/g].flatMap((re) => [...text.matchAll(re)].map((m) => m[1]!));
};

describe('the borders between the packages', () => {
  for (const [folder, allowed] of Object.entries(MAY_USE)) {
    it(`${folder} uses ${allowed.length ? allowed.join(', ') : 'no other package'}`, () => {
      const files = sources(join(ROOT, folder, 'src'));
      expect(files.length).toBeGreaterThan(0);
      const used = new Set(files.flatMap(importsOf).flatMap((i) => /^@cad\/([^/]+)/.exec(i)?.[1] ?? []));
      expect([...used].filter((name) => !allowed.includes(name))).toEqual([]);
    });
  }

  it('the language imports only its own files, and none outside its folder', () => {
    const src = join(ROOT, 'packages/language/src');
    const outside = sources(src).flatMap((file) =>
      importsOf(file)
        .filter((i) => !i.startsWith('.') || !join(file, '..', i).startsWith(src))
        .map((i) => `${file.slice(src.length + 1)}: ${i}`),
    );
    expect(outside).toEqual([]);
    // The reading itself works: the front door brings in the language, the steps and the sizes.
    expect(importsOf(join(src, 'index.ts'))).toEqual(expect.arrayContaining(['./lang', './schema/types', './expr']));
    const pkg = JSON.parse(readFileSync(join(ROOT, 'packages/language/package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});
