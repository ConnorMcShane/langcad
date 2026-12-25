#!/usr/bin/env node
// Lists every package the app ships (the web build and the server) and the parts that are not npm packages, with their
// versions, licences and licence texts. Writes two generated files:
//   THIRD_PARTY_NOTICES.md                         the notices, for the repository and the distribution
//   apps/web/src/legal/third-party.generated.json  the same data, read by the Licences page in the app
//
// Run: npm run notices. Inputs: the installed packages (npm ls, production only), scripts/third-party/policy.json (which
// licences are allowed and which exceptions were decided) and scripts/third-party/components.json (parts outside npm).
// apps/web/src/legal/third-party.test.ts fails when a shipped package is missing, when the files are out of date, or when a
// licence is neither allowed nor an explicit exception.
//
// Plain Node, no dependencies. Exported functions are used by the test; the files are written only when run directly.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NOTICE_FILE = join(ROOT, 'THIRD_PARTY_NOTICES.md');
export const DATA_FILE = join(ROOT, 'apps/web/src/legal/third-party.generated.json');
const POLICY_FILE = join(ROOT, 'scripts/third-party/policy.json');
const COMPONENTS_FILE = join(ROOT, 'scripts/third-party/components.json');
const CONFIG_FILE = join(ROOT, 'packages/config/src/index.ts');
/** The workspaces whose production dependencies make up the shipped app. */
export const SHIPPED_WORKSPACES = ['@cad/web', '@cad/server'];
/** Installed with a package, but never in the web build or used by the server. Each has its reason. */
export const NOT_IN_THE_APP = {
  '@napi-rs/canvas': 'Optional, for pdfjs-dist under Node. The web app draws on the canvas of the browser (ADR-040).',
};
/** Licence files at the top of a package folder. */
const LICENCE_FILE = /^(LICEN[CS]E|COPYING|NOTICE)([-._].*)?$/i;

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readPolicy() {
  return readJson(POLICY_FILE);
}

export function readComponents() {
  return readJson(COMPONENTS_FILE);
}

/** The product name, from the central config. Read as text, so this script needs no TypeScript loader. */
export function productName() {
  const m = /export const PRODUCT_NAME = '([^']+)'/.exec(readFileSync(CONFIG_FILE, 'utf8'));
  if (!m) throw new Error(`PRODUCT_NAME not found in ${CONFIG_FILE}`);
  return m[1];
}

/** The folder of an installed package, searched upwards from fromDir the way Node searches. Throws when it is not installed. */
export function findPackageDir(name, fromDir) {
  let d = fromDir;
  for (;;) {
    const candidate = join(d, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  throw new Error(`the installed package ${name} was not found from ${fromDir}`);
}

/**
 * Every npm package the shipped workspaces need at run time, from npm's own tree (production only, all depths).
 * Returns { name, version, dir } sorted by name and version. Workspace packages (@cad/*) are not third-party.
 */
export function shippedPackages() {
  const args = ['ls', '--omit=dev', '--all', '--json'];
  for (const w of SHIPPED_WORKSPACES) args.push('-w', w);
  let out;
  try {
    out = execFileSync('npm', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    // npm exits non-zero for tree problems, such as an optional peer that is not installed, but still prints the tree.
    if (!err.stdout) throw err;
    out = err.stdout;
  }
  const tree = JSON.parse(out);
  const found = new Map();
  // npm's JSON does not give folders, so each one is found the way Node finds it: up from the parent's folder.
  const walk = (node, fromDir) => {
    for (const [name, dep] of Object.entries(node.dependencies ?? {})) {
      // A dependency with no version is not installed (an optional peer), so it ships nothing.
      if (!dep.version || Object.hasOwn(NOT_IN_THE_APP, name)) continue;
      const isWorkspace = String(dep.resolved ?? '').startsWith('file:');
      // npm writes a workspace's path relative to its parent, so the link in node_modules is followed instead.
      const dir = isWorkspace ? realpathSync(findPackageDir(name, fromDir)) : findPackageDir(name, fromDir);
      if (!name.startsWith('@cad/')) {
        const key = `${name}@${dep.version}`;
        if (!found.has(key)) found.set(key, { name, version: dep.version, dir });
      }
      walk(dep, dir);
    }
  };
  walk(tree, ROOT);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The licence a package.json declares, as text. Empty when it declares none. */
export function declaredLicence(pkg) {
  if (typeof pkg.license === 'string') return pkg.license.trim();
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type.trim();
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) return pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).join(' OR ');
  return '';
}

function repositoryUrl(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url;
  return url ? String(url).replace(/^git\+/, '').replace(/\.git$/, '') : null;
}

/** One installed package: its licence and every licence or notice file at the top of its folder, with the text. */
export function describePackage({ name, version, dir }) {
  const pkg = readJson(join(dir, 'package.json'));
  const files = readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f) && statSync(join(dir, f)).isFile())
    .sort();
  return {
    name,
    version,
    licence: declaredLicence(pkg),
    homepage: pkg.homepage ?? null,
    repository: repositoryUrl(pkg.repository),
    files: files.map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') })),
  };
}

/**
 * True when an SPDX-style licence expression is allowed. OR needs one side allowed, AND needs both sides, and WITH
 * keeps the base licence (an exception only adds permissions). Unparseable text is not allowed.
 */
export function licenceAllowed(expression, allowed) {
  const tokens = String(expression ?? '').match(/\(|\)|[A-Za-z0-9.+-]+/g);
  if (!tokens) return false;
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  const atom = () => {
    const t = take();
    if (t === '(') {
      const v = or();
      if (take() !== ')') throw new Error('unbalanced parentheses');
      return v;
    }
    if (t === undefined || t === ')' || t === 'AND' || t === 'OR' || t === 'WITH') throw new Error(`unexpected ${t}`);
    if (peek() === 'WITH') {
      take();
      take();
    }
    return allowed.includes(t);
  };
  const and = () => {
    let v = atom();
    while (peek() === 'AND') {
      take();
      const r = atom();
      v = v && r;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (peek() === 'OR') {
      take();
      const r = and();
      v = v || r;
    }
    return v;
  };
  try {
    const v = or();
    return i === tokens.length && v;
  } catch {
    return false;
  }
}

/** Problems with one package or component against the policy. An empty list means it passes. */
function verdict(item, key, policy, exceptions) {
  if (licenceAllowed(item.licence, policy.allowedLicences)) return [];
  const ex = exceptions.find((e) => key(e) && e.licence === item.licence);
  if (ex) return [];
  return [`${item.label}: licence "${item.licence || 'none declared'}" is not allowed and has no explicit exception`];
}

/** Every problem the policy finds in the data: licences not allowed or excepted, and packages with no licence text. */
export function policyProblems(data, policy) {
  const problems = [];
  for (const p of data.packages) {
    const label = `${p.name}@${p.version}`;
    problems.push(...verdict({ ...p, label }, (e) => e.name === p.name && e.version === p.version, policy, policy.packageExceptions));
  }
  for (const c of data.components) {
    problems.push(...verdict({ ...c, label: `component ${c.id}` }, (e) => e.id === c.id, policy, policy.componentExceptions));
  }
  return problems;
}

/** Reads one component's files. A file that is missing is an error, so a notice never goes out without its text. */
function componentFiles(component) {
  return (component.files ?? []).map((f) => {
    const path = join(ROOT, f.path);
    try {
      return { label: f.label, file: f.path, text: readFileSync(path, 'utf8') };
    } catch {
      throw new Error(`component ${component.id}: licence file not found: ${f.path}`);
    }
  });
}

/** The full data set: npm packages with their texts, and the components. Deterministic, so the test can compare it. */
export function buildData() {
  const packages = shippedPackages().map(describePackage);
  const components = readComponents().map((c) => {
    const { files: _files, ...rest } = c;
    return { ...rest, files: componentFiles(c) };
  });
  return { packages, components };
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|');

function textBlocks(files) {
  return files
    .map((f) => {
      const label = f.label ? `${f.label}` : f.file;
      return `**${label}**${f.label ? ` (${f.file})` : ''}\n\n\`\`\`\`text\n${f.text.replace(/\s+$/, '')}\n\`\`\`\``;
    })
    .join('\n\n');
}

/** The notices as Markdown. */
export function renderNotices(data, product = productName()) {
  const policy = readPolicy();
  const out = [];
  out.push('# Third-party notices', '');
  out.push('<!-- Generated by `npm run notices` (scripts/third-party-notices.mjs). Do not edit by hand. -->', '');
  out.push(
    `This file lists the third-party software that ${product} ships, with each licence text. It is made from the packages installed at the versions pinned in \`package-lock.json\` and from \`scripts/third-party/components.json\`. The plain-language duties for the LGPL parts are in \`docs/LICENCES.md\`.`,
    '',
  );
  out.push('## The app\'s own licence', '');
  out.push(
    `${product} is under the MIT licence (the file \`LICENSE\`). The software below is third-party. Each item keeps its own licence.`,
    '',
  );
  out.push(`## 1. npm packages in the web app and the server (${data.packages.length})`, '');
  out.push('| Package | Version | Licence |', '|---|---|---|');
  for (const p of data.packages) out.push(`| ${cell(p.name)} | ${cell(p.version)} | ${cell(p.licence)} |`);
  out.push('');
  for (const p of data.packages) {
    out.push(`### ${p.name} ${p.version}`, '');
    out.push(`Licence: ${p.licence || 'none declared'}.${p.homepage ? ` Homepage: ${p.homepage}.` : ''}${p.repository ? ` Source: ${p.repository}.` : ''}`, '');
    if (p.files.length === 0) out.push('No licence file is in the package. The licence declared in its package.json is the one above.', '');
    else out.push(textBlocks(p.files), '');
  }
  out.push('## 2. Parts that are not npm packages', '');
  out.push(
    'Some code is compiled into the WebAssembly files above, or is run by the user next to the app. These are listed with their versions, licences, sources and texts.',
    '',
  );
  for (const c of data.components) {
    out.push(`### ${c.name}`, '');
    out.push(`- Version: ${c.version}.`);
    out.push(`- Licence: ${c.licence}.`);
    out.push(`- Shipped with the app: ${c.shipped ? 'yes' : 'no'}. ${c.where}`);
    out.push(`- Notice: ${c.notice}`);
    if (c.sources.length) out.push(`- Source: ${c.sources.join('; ')}.`);
    if (c.note) out.push(`- Missing: ${c.note.replace(/^Missing: /, '')}`);
    out.push('');
    if (c.files.length) out.push(textBlocks(c.files), '');
  }
  out.push('## 3. Licence exceptions', '');
  out.push('An exception is a licence that is not on the allowed list. Each one is a decision, with its reason (`scripts/third-party/policy.json`).', '');
  out.push('| Item | Licence | Reason |', '|---|---|---|');
  for (const e of policy.packageExceptions) out.push(`| ${cell(`${e.name} ${e.version}`)} | ${cell(e.licence)} | ${cell(e.reason)} |`);
  for (const e of policy.componentExceptions) out.push(`| ${cell(`component ${e.id}`)} | ${cell(e.licence)} | ${cell(e.reason)} |`);
  out.push('');
  out.push('## 4. Regenerating', '');
  out.push(
    'Run `npm run notices` after changing dependencies, the policy or the components. `apps/web/src/legal/third-party.test.ts` fails when this file is out of date or when a licence is not allowed.',
    '',
  );
  return out.join('\n');
}

/** Builds the data, checks it against the policy, and writes both generated files. Throws if the policy is not met. */
export function writeFiles() {
  const data = buildData();
  const problems = policyProblems(data, readPolicy());
  if (problems.length > 0) throw new Error(`licence policy not met:\n  ${problems.join('\n  ')}`);
  writeFileSync(DATA_FILE, `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(NOTICE_FILE, renderNotices(data));
  return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const data = writeFiles();
  console.log(`Wrote ${NOTICE_FILE} and ${DATA_FILE}: ${data.packages.length} npm packages, ${data.components.length} other components.`);
}
