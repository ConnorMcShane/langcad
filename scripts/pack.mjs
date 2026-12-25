// Packs the language and the engine as npm packages that work without this repository: plain JavaScript, types and licences.
//   npm run pack [-- folder]      into dist/packages by default
// It publishes nothing. The packages are marked private, so `npm publish` refuses them, until somebody decides otherwise.

import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** What is packed. `entries` are the files a user can import or run; `outside` are npm packages that stay packages of their own. */
export const PACKED = {
  language: { from: 'packages/language', entries: { index: 'src/index.ts' }, outside: [], extra: ['CHANGELOG.md'] },
  // The two LGPL libraries stay packages of their own, so that their user can replace them, as the licence asks.
  engine: { from: 'packages/engine', entries: { index: 'src/cad.ts', cli: 'src/cli.ts' }, bin: { cad: 'cli' }, outside: ['occt-wasm', '@salusoft89/planegcs', 'immer'], extra: ['examples'] },
};

const walk = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));

/** The declaration files of an entry, with the packages of this repository folded in and file endings Node's rules ask for. */
function types(entry, out) {
  // As sources and not as installed packages, or no declarations are made for them.
  const paths = Object.fromEntries(readdirSync(join(ROOT, 'packages')).flatMap((pkg) => Object.entries(json(join(ROOT, 'packages', pkg, 'package.json')).exports ?? {}).filter(([, file]) => typeof file === 'string').map(([sub, file]) => [`@cad/${pkg}${sub.slice(1)}`, [join(ROOT, 'packages', pkg, file)]])));
  const work = mkdtempSync(join(ROOT, 'node_modules/.pack-'));
  try {
    const config = { extends: join(ROOT, 'tsconfig.base.json'), compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: ROOT, outDir: join(work, 'out'), paths, types: ['node'], typeRoots: [join(ROOT, 'node_modules/@types')] }, files: [entry] };
    writeFileSync(join(work, 'tsconfig.json'), JSON.stringify(config));
    execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', join(work, 'tsconfig.json')], { stdio: ['ignore', 'inherit', 'inherit'] });
    const made = join(work, 'out/packages');
    // '@cad/x/sub' is the file that package's exports name.
    const home = (name) => {
      const [, pkg, sub] = /^@cad\/([^/]+)(?:\/(.+))?$/.exec(name);
      return join(made, pkg, json(join(ROOT, 'packages', pkg, 'package.json')).exports[sub ? `./${sub}` : '.'].replace(/^\.\//, '').replace(/\.ts$/, ''));
    };
    for (const file of walk(made)) {
      const text = readFileSync(file, 'utf8').replace(/((?:from|import)\s*\(?\s*)(['"])(\.[^'"]*|@cad\/[^'"]*)\2/g, (_all, before, quote, name) => {
        let to = name.startsWith('@cad/') ? home(name) : join(dirname(file), name.replace(/\.js$/, ''));
        if (!existsSync(`${to}.d.ts`)) to = join(to, 'index');
        const path = relative(dirname(file), to);
        return `${before}${quote}${path.startsWith('.') ? path : `./${path}`}.js${quote}`;
      });
      writeFileSync(file, text);
    }
    cpSync(made, join(out, 'types'), { recursive: true });
  } finally {
    rmSync(work, { recursive: true });
  }
}

export async function pack(name, folder) {
  const { from, entries, bin, outside, extra } = PACKED[name];
  const source = join(ROOT, from);
  const own = json(join(source, 'package.json'));
  const out = join(folder, name);
  // Only what an earlier run of this script made is cleared.
  if (existsSync(out)) {
    if (!existsSync(join(out, 'package.json')) || json(join(out, 'package.json')).name !== own.name) throw new Error(`${out} holds something else.`);
    rmSync(out, { recursive: true });
  }
  mkdirSync(out, { recursive: true });

  // First, so that a pack that stops half way can be cleared by the next one.
  const version = (dep) => json(join(ROOT, 'node_modules', dep, 'package.json')).version;
  writeFileSync(join(out, 'package.json'), `${JSON.stringify({
    name: own.name,
    version: own.version,
    private: true,
    type: 'module',
    license: 'MIT',
    description: own.description,
    engines: { node: '>=22' },
    exports: { '.': { types: `./types/${relative('packages', from)}/${entries.index.replace(/\.ts$/, '.d.ts')}`, default: './index.js' } },
    ...(bin ? { bin: Object.fromEntries(Object.entries(bin).map(([k, e]) => [k, `./${e}.js`])) } : {}),
    ...(outside.length > 0 ? { dependencies: Object.fromEntries(outside.map((o) => [o, version(o)])) } : {}),
  }, null, 2)}\n`);

  const bundle = await rolldown({ input: Object.fromEntries(Object.entries(entries).map(([k, f]) => [k, join(source, f)])), platform: name === 'language' ? 'neutral' : 'node', external: (id) => outside.some((o) => id === o || id.startsWith(`${o}/`)) });
  const { output } = await bundle.write({ dir: out, format: 'esm', chunkFileNames: '[name].js' });
  await bundle.close();
  const left = new Set(output.flatMap((o) => (o.type === 'chunk' ? [...o.imports, ...o.dynamicImports] : [])).filter((i) => !i.startsWith('node:') && !output.some((o) => o.fileName === i)));
  const unknown = [...left].filter((i) => !outside.some((o) => i === o || i.startsWith(`${o}/`)));
  if (unknown.length > 0) throw new Error(`${name} would need ${unknown.join(', ')}, which is not named as a package it uses.`);

  // Code of somebody else in the bundle would need its licence beside it.
  const foreign = output.flatMap((o) => (o.type === 'chunk' ? Object.keys(o.modules) : [])).filter((m) => m.includes('/node_modules/'));
  if (foreign.length > 0) throw new Error(`${name} would contain code of others: ${foreign.slice(0, 5).join(', ')}.`);

  types(join(source, entries.index), out);
  for (const e of Object.values(bin ?? {})) {
    const file = join(out, `${e}.js`);
    writeFileSync(file, `#!/usr/bin/env node\n${readFileSync(file, 'utf8')}`);
    chmodSync(file, 0o755);
  }
  copyFileSync(join(source, 'README.md'), join(out, 'README.md'));
  copyFileSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
  copyFileSync(join(ROOT, 'packages/language/src/sketch/fonts/LICENSE'), join(out, 'LICENSE-FONT'));
  for (const e of extra) cpSync(join(source, e), join(out, e), { recursive: true });
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = resolve(process.argv[2] ?? join(ROOT, 'dist/packages'));
  for (const name of Object.keys(PACKED)) {
    const out = await pack(name, folder);
    const size = walk(out).reduce((n, f) => n + statSync(f).size, 0);
    console.log(`${out}: ${(size / 1e6).toFixed(1)} MB`);
  }
}
