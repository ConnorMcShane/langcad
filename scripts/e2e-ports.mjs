// Per-run ports and Vite cache directories for the Playwright and browser-test configs.
//
// Several checkouts or agents can run `npm run check` at the same time. Fixed ports made them block
// each other, so each e2e run picks its own free ports instead.
//
// How it works:
// - The first config load in a process tree picks the ports (random, from 20000-32767, probed for
//   being free on every interface) and stores them in the CAD_E2E_RUN environment variable.
// - Later config loads (Playwright loads its config in every worker) and every webServer child
//   inherit that variable, so the config and the servers always agree on one port.
// - Reserved ports (the user's live app and its server, Ollama) are never chosen, and an explicit
//   override that names a reserved or busy port is an error, not a silent reuse.
// - Each run gets its own Vite cache directory under node_modules/.e2e-cache/<run>. Directories of
//   runs whose process has exited are removed on the next run.
//
// Plain Node, no dependencies. Configs use it with top-level await (see playwright.config.ts).

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Ports this helper never chooses: the live app (5173), the AI backend (5174), the local model (8181), Ollama (11434), and the preview default (4173). */
export const RESERVED_PORTS = Object.freeze([4173, 5173, 5174, 8181, 11434]);

/** Name of the environment variable that carries the run (run id and ports) to every config load and child process. */
export const RUN_ENV = 'CAD_E2E_RUN';

const PICK_MIN = 20000;
const PICK_MAX = 32767; // below the Linux ephemeral range (32768 and up), and far from macOS's 49152 and up
const PICK_ATTEMPTS = 500;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheRoot = path.join(repoRoot, 'node_modules', '.e2e-cache');

/**
 * @typedef {{ name: string, override?: string }} Service
 *   name: key in the returned ports, e.g. 'web'. override: an existing environment variable that, when set, fixes this port.
 * @typedef {{ runId: string, ports: Record<string, number> }} E2ERun
 */

/** @returns {boolean} true when `port` is a valid TCP port outside the reserved list. */
function isUsablePort(port) {
  return Number.isInteger(port) && port > 0 && port < 65536 && !RESERVED_PORTS.includes(port);
}

/**
 * True when nothing listens on `port` on loopback (IPv4 and IPv6) or on either wildcard address. Vite binds
 * localhost, and a listener on one address does not show up in a probe of another (checked on macOS), so every
 * address is probed. Address families the host does not have are skipped.
 * @param {number} port
 * @returns {Promise<boolean>}
 */
async function isFree(port) {
  for (const host of ['127.0.0.1', '::1', '0.0.0.0', undefined]) {
    const result = await probeOnce(port, host);
    if (result === 'busy') return false;
  }
  return true;
}

/** @returns {Promise<'free' | 'busy' | 'unavailable'>} */
function probeOnce(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err) => {
      if (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT') resolve('unavailable');
      else resolve('busy');
    });
    const options = host === undefined ? { port, exclusive: true } : { port, host, exclusive: true };
    server.listen(options, () => server.close(() => resolve('free')));
  });
}

/** Removes cache directories of runs whose owning process has exited. */
function removeStaleCaches() {
  let entries;
  try {
    entries = fs.readdirSync(cacheRoot);
  } catch {
    return; // no cache directory yet
  }
  for (const entry of entries) {
    const match = /^(\d+)-[0-9a-f]+$/.exec(entry);
    if (!match) continue;
    const pid = Number(match[1]);
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (err) {
      alive = err.code === 'EPERM'; // exists but belongs to someone else
    }
    if (!alive) fs.rmSync(path.join(cacheRoot, entry), { recursive: true, force: true });
  }
}

/**
 * Returns the ports of this e2e run, choosing them on the first call in the process tree.
 * Call once per config with the same services in the same order. Top-level await is needed.
 *
 * @param {Service[]} services
 * @returns {Promise<E2ERun>}
 */
export async function e2eRun(services) {
  const existing = process.env[RUN_ENV];
  if (existing) {
    /** @type {E2ERun} */
    const run = JSON.parse(existing);
    for (const s of services) {
      if (!isUsablePort(run.ports[s.name])) throw new Error(`${RUN_ENV} has no valid port for "${s.name}"`);
    }
    return run;
  }

  const runId = `${process.pid}-${randomBytes(3).toString('hex')}`;
  /** @type {Record<string, number>} */
  const ports = {};
  const taken = new Set();

  for (const s of services) {
    let port;
    const raw = s.override ? process.env[s.override] : undefined;
    if (raw !== undefined && raw !== '') {
      port = Number(raw);
      if (!isUsablePort(port)) throw new Error(`${s.override}=${raw} is not allowed (reserved or not a port)`);
      if (!(await isFree(port))) throw new Error(`${s.override}=${raw} is already in use; stop that process or unset ${s.override}`);
    } else {
      for (let i = 0; i < PICK_ATTEMPTS && port === undefined; i++) {
        const candidate = PICK_MIN + Math.floor(Math.random() * (PICK_MAX - PICK_MIN + 1));
        if (!isUsablePort(candidate) || taken.has(candidate)) continue;
        if (await isFree(candidate)) port = candidate;
      }
      if (port === undefined) throw new Error(`no free port found for "${s.name}"`);
    }
    if (taken.has(port)) throw new Error(`port ${port} is requested for two services`);
    taken.add(port);
    ports[s.name] = port;
  }

  removeStaleCaches();
  process.env[RUN_ENV] = JSON.stringify({ runId, ports });
  // Remove this run's caches when the main process exits. Only the process that allocated the run does this.
  process.once('exit', () => {
    fs.rmSync(path.join(cacheRoot, runId), { recursive: true, force: true });
  });
  return { runId, ports };
}

/**
 * Vite cache directory for one service of the current run, or `fallback` outside an e2e run.
 * Absolute path; creates nothing.
 * @param {string} service
 * @param {string} fallback
 * @returns {string}
 */
export function e2eCacheDir(service, fallback) {
  const existing = process.env[RUN_ENV];
  if (!existing) return fallback;
  const { runId } = JSON.parse(existing);
  return path.join(cacheRoot, runId, service);
}
