// Per-run ports, Vite cache directories and server identity for the Playwright and browser-test configs.
//
// Several checkouts or agents can run `npm run check` at the same time. Fixed ports made them block each other, so
// each e2e run picks its own free ports instead. Picking and binding are separate steps, so another run can take a
// picked port in between. Each server therefore proves who it is: its readiness URL carries this run's id, and only
// this run's server answers it. A foreign server (another checkout's dev server, or any other process) does not.
//
// How it works:
// - The first config load in a process tree picks the ports (random, from 20000-32767, probed for being free on
//   loopback and wildcard addresses) and stores them in the CAD_E2E_RUN environment variable.
// - Later config loads (Playwright loads its config in every worker) and every webServer child inherit that variable,
//   so the config and the servers always agree on one port and one run id.
// - Each server has e2eIdentityPlugin(service) in its Vite config. It answers
//   /__e2e/<runId>.json with its run id and service name. Vite serves no file with that name, so a foreign Vite server
//   answers 404, and Playwright does not treat it as ready.
// - Each config's globalSetup calls verifyE2EIdentity(), which checks every service of the run answers as this run. This
//   catches a foreign server that answers 200 to any URL.
// - Reserved ports (the user's live app and its server, Ollama) are never chosen, and an explicit override that names a
//   reserved, busy or privileged port is an error, not a silent reuse.
// - Each run gets its own Vite cache directory under node_modules/.e2e-cache/<run>. Directories of runs whose process
//   has exited are removed on the next run.
//
// Plain Node, no dependencies. Configs use it with top-level await (see playwright.config.ts).
//
// Adopting it in a config (for example a new server or a preview):
//   1. const { ports } = await e2eRun([{ name: 'persistence' }]);   // every config in one process lists all its names together
//   2. Vite config: plugins: [..., e2eIdentityPlugin('persistence')], cacheDir: e2eCacheDir('persistence', <old default>)
//   3. Playwright config: webServer url: e2eReadyUrl('persistence'); globalSetup: '<relative>/scripts/e2e-global-setup.mjs'
//   4. Use ports.persistence for the server port and for baseURL. Never hard-code a port.
//   Relative paths are from the file that imports the helper.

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
/** Ports below this need root on Unix. A request for one is refused with a permission message. */
const PRIVILEGED_BELOW = 1024;
/** How long the identity check waits for one server. */
const IDENTITY_TIMEOUT_MS = 5000;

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
 * Probes one address. 'free': the bind worked. 'busy': something holds the port. 'denied': the system refuses this
 * user the port (EACCES). 'unavailable': the host has no such address family.
 * @returns {Promise<'free' | 'busy' | 'denied' | 'unavailable'>}
 */
function probeOnce(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') resolve('busy');
      else if (err.code === 'EACCES' || err.code === 'EPERM') resolve('denied');
      else resolve('unavailable'); // EADDRNOTAVAIL, EAFNOSUPPORT: this host has no such address
    });
    const options = host === undefined ? { port, exclusive: true } : { port, host, exclusive: true };
    server.listen(options, () => server.close(() => resolve('free')));
  });
}

/**
 * Whether `port` is free for a new server. Vite binds localhost, and a listener on one address does not show up in a
 * probe of another (checked on macOS), so loopback IPv4, loopback IPv6 and both wildcards are all probed.
 * @returns {Promise<'free' | 'busy' | 'denied'>}
 */
async function portState(port) {
  for (const host of ['127.0.0.1', '::1', '0.0.0.0', undefined]) {
    const result = await probeOnce(port, host);
    if (result === 'busy' || result === 'denied') return result;
  }
  return 'free';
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

/** @returns {E2ERun | undefined} the run of this process tree, when one has been chosen. */
function currentRun() {
  const existing = process.env[RUN_ENV];
  return existing ? /** @type {E2ERun} */ (JSON.parse(existing)) : undefined;
}

/** The readiness and identity path of a run. Vite serves no file with a .json name, so foreign servers answer 404. */
function identityPath(runId) {
  return `/__e2e/${runId}.json`;
}

/**
 * Returns the ports of this e2e run, choosing them on the first call in the process tree.
 * Call once per config with the same services in the same order. Top-level await is needed.
 *
 * @param {Service[]} services
 * @returns {Promise<E2ERun>}
 */
export async function e2eRun(services) {
  const existing = currentRun();
  if (existing) {
    for (const s of services) {
      if (!isUsablePort(existing.ports[s.name])) throw new Error(`${RUN_ENV} has no valid port for "${s.name}"`);
    }
    return existing;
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
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${s.override}=${raw} is not a port number`);
      if (RESERVED_PORTS.includes(port)) throw new Error(`${s.override}=${raw} is reserved for the live app or another service; choose another port`);
      if (port < PRIVILEGED_BELOW) {
        throw new Error(`${s.override}=${raw} is below ${PRIVILEGED_BELOW}, which needs administrator permission on Unix; choose a port of ${PRIVILEGED_BELOW} or more`);
      }
      const state = await portState(port);
      if (state === 'busy') throw new Error(`${s.override}=${raw} is already in use; stop that process or unset ${s.override}`);
      if (state === 'denied') throw new Error(`${s.override}=${raw} cannot be used: the system denies this user that port (EACCES); choose another`);
    } else {
      for (let i = 0; i < PICK_ATTEMPTS && port === undefined; i++) {
        const candidate = PICK_MIN + Math.floor(Math.random() * (PICK_MAX - PICK_MIN + 1));
        if (!isUsablePort(candidate) || taken.has(candidate)) continue;
        if ((await portState(candidate)) === 'free') port = candidate;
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
  const run = currentRun();
  if (!run) return fallback;
  return path.join(cacheRoot, run.runId, service);
}

/** The URL Playwright waits for before it treats a server as this run's: it carries the run id. */
export function e2eReadyUrl(service) {
  const run = currentRun();
  if (!run) throw new Error('e2eReadyUrl: no e2e run; call e2eRun first');
  return `http://localhost:${run.ports[service]}${identityPath(run.runId)}`;
}

/**
 * Vite plugin for the server of one service (dev server or preview). Only inside an e2e run; outside one it does
 * nothing, so `npm run dev` is unchanged. Works for `configureServer` and `configurePreviewServer`.
 * @param {string} service
 * @returns {{ name: string, configureServer(server: any): void, configurePreviewServer(server: any): void }}
 */
export function e2eIdentityPlugin(service) {
  const identity = (server) => {
    const run = currentRun();
    if (!run) return;
    const expected = identityPath(run.runId);
    // Added before Vite's own middleware, so this answers before the SPA fallback can.
    server.middlewares.use((req, res, next) => {
      if (req.url !== expected) return next();
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify({ runId: run.runId, service, port: run.ports[service] }));
    });
  };
  return {
    name: `e2e-identity-${service}`,
    configureServer: identity,
    configurePreviewServer: identity,
  };
}

/**
 * Checks, for every service of this run, that the port answers with this run's identity. Called from globalSetup,
 * after the servers have started. Throws with the reason, so a run never tests a server it did not start.
 */
export async function verifyE2EIdentity() {
  const run = currentRun();
  if (!run) throw new Error('verifyE2EIdentity: no e2e run; call e2eRun first');
  for (const [service, port] of Object.entries(run.ports)) {
    const url = `http://localhost:${port}${identityPath(run.runId)}`;
    let res;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS) });
    } catch (err) {
      throw new Error(`e2e identity: nothing answered for "${service}" on port ${port} (${err.cause?.code ?? err.message})`);
    }
    const body = res.ok ? await res.json().catch(() => undefined) : undefined;
    if (body && body.runId === run.runId && body.service === service) continue;
    // A server that is not this run's answers without this run's identity (a dev server usually answers 200 with its
    // page for any URL, so the status alone does not tell them apart).
    const who = body ? `run ${body.runId} for "${body.service}"` : `no e2e identity (HTTP ${res.status})`;
    throw new Error(
      `e2e identity: port ${port} is held by another server, which answers with ${who}. This run (${run.runId}) needed ` +
        `"${service}" on that port. Stop the other server or run again so the run picks new ports.`,
    );
  }
}
