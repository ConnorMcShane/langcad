// Bundle the probes with esbuild (browser, ESM, minified) and report raw/gzip/brotli bytes.
import { build } from 'esbuild';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, 'out');
mkdirSync(out, { recursive: true });

const sizes = (buf) => ({
  raw: buf.length,
  gzip: gzipSync(buf, { level: 9 }).length,
  brotli: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
});

const results = {};
for (const [name, entry, externalOcct] of [
  ['brepjs-subset (occt-wasm external)', 'entry-brepjs.mjs', true],
  ['brepjs-subset (occt-wasm bundled)', 'entry-brepjs.mjs', false],
  ['brepjs-all (occt-wasm external)', 'entry-brepjs-all.mjs', true],
]) {
  const r = await build({
    entryPoints: [resolve(here, entry)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    minify: true,
    write: false,
    treeShaking: true,
    external: externalOcct ? ['occt-wasm', 'occt-wasm/*'] : [],
    logLevel: 'silent',
    outfile: resolve(out, 'x.js'),
  });
  const js = r.outputFiles[0].contents;
  results[name] = sizes(js);
}
const wasm = resolve(here, '..', 'node_modules', 'occt-wasm', 'dist', 'occt-wasm.wasm');
const { readFileSync } = await import('node:fs');
results['occt-wasm.wasm (separate fetch)'] = sizes(readFileSync(wasm));
writeFileSync(resolve(out, 'sizes.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
