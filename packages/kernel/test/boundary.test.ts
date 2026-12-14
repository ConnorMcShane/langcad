/**
 * The library boundary (ADR-002). Only the adapter may import occt-wasm. The public entry and the
 * main-thread client must not reach the kernel, so the main bundle never loads the WASM library.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as publicApi from '../src/index.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

/** Module specifiers a file imports, from static import and export statements and dynamic imports. */
function specifiers(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const out: string[] = [];
  const re = /(?:import|export)\s[^'";]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm;
  for (const m of text.matchAll(re)) out.push((m[1] ?? m[2] ?? m[3])!);
  return out;
}

const rel = (p: string) => relative(SRC, p);

describe('library boundary', () => {
  it('only the adapter imports the occt-wasm library; the worker imports only its WASM asset URL', () => {
    // The scanner itself must see the one real import, or the rest of this test proves nothing.
    expect(specifiers(join(SRC, 'occt', 'adapter.ts'))).toContain('occt-wasm');
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const spec of specifiers(file)) {
        if (!spec.startsWith('occt-wasm')) continue;
        const allowed = rel(file) === join('occt', 'adapter.ts') || (rel(file) === 'worker.ts' && spec.endsWith('.wasm?url'));
        if (!allowed) offenders.push(`${rel(file)} imports ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the main-thread client and the public entry do not import the kernel, session or adapter', () => {
    const mainThread = ['index.ts', 'client.ts', 'errors.ts', 'contract.ts', 'types.ts', 'protocol.ts', 'validate.ts'];
    const forbidden = /(^|\/)(session|kernel|occt\/adapter|occt\/|dispatch|worker|history|tessellation)(\.js|\.ts)?$/;
    const bad: string[] = [];
    for (const name of mainThread) {
      for (const spec of specifiers(join(SRC, name))) {
        if (!spec.startsWith('.')) continue;
        if (forbidden.test(spec.replace(/^\.\//, '').replace(/^\.\.\//, ''))) bad.push(`${name} imports ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the public entry exposes no kernel internals at runtime', () => {
    const names = Object.keys(publicApi);
    for (const hidden of ['KernelSession', 'Kernel', 'OcctAdapter', 'createDispatcher', 'decodeHistory', 'assembleTessellation']) {
      expect(names).not.toContain(hidden);
    }
    expect(names).toEqual(expect.arrayContaining(['KernelClient', 'createKernelClient', 'KernelError', 'MIN_LENGTH', 'MAX_LENGTH']));
  });

  it('the public entry source names no library module', () => {
    const text = readFileSync(join(SRC, 'index.ts'), 'utf8');
    expect(text).not.toMatch(/from\s+['"]occt-wasm/);
    expect(text).not.toMatch(/from\s+['"]\.\/occt\//);
  });
});
