// Request checks for the loopback backend. The server stops three attacks:
// - DNS rebinding: a foreign hostname that resolves to 127.0.0.1 is rejected by the Host header check.
// - Cross-site requests from other web pages: any Origin not on the allow list is rejected.
// - Oversized or non-JSON bodies: rejected before parsing.

import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

export interface Policy {
  port: number;
  allowedOrigins: readonly string[];
  maxBodyBytes: number;
}

export type Check = { ok: true } | { ok: false; status: number; reason: string };

export function checkHost(headers: IncomingHttpHeaders, port: number): Check {
  const host = headers.host;
  if (typeof host !== 'string') return { ok: false, status: 400, reason: 'missing Host header' };
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowed.includes(host.toLowerCase())) return { ok: false, status: 403, reason: 'host not allowed' };
  return { ok: true };
}

export function checkOrigin(headers: IncomingHttpHeaders, policy: Policy): Check {
  const origin = headers.origin;
  if (origin === undefined) return { ok: true }; // non-browser clients such as curl send no Origin
  if (typeof origin !== 'string' || !policy.allowedOrigins.includes(origin)) {
    return { ok: false, status: 403, reason: 'origin not allowed' };
  }
  return { ok: true };
}

// Applies the Host and Origin checks, and sets CORS headers for an allowed origin only.
export function guard(req: IncomingMessage, res: ServerResponse, policy: Policy): boolean {
  const host = checkHost(req.headers, policy.port);
  if (!host.ok) {
    send(res, host.status, { error: { code: 'forbidden', message: host.reason } });
    return false;
  }
  const origin = checkOrigin(req.headers, policy);
  if (!origin.ok) {
    send(res, origin.status, { error: { code: 'forbidden', message: origin.reason } });
    return false;
  }
  const o = req.headers.origin;
  if (typeof o === 'string') {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  return true;
}

export function send(res: ServerResponse, status: number, body?: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.statusCode = status;
  // An oversized upload may be unread, so the connection is not reused.
  if (status === 413) res.setHeader("Connection", "close");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (body === undefined) {
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; status: number; reason: string };

// Reads a JSON body with a byte limit. Requires an application/json content type, which also keeps
// cross-site form posts (text/plain or form-encoded) out.
export async function readJson(req: IncomingMessage, maxBytes: number): Promise<BodyResult> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(;|$)/i.test(type)) return { ok: false, status: 415, reason: 'content-type must be application/json' };
  const declared = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, status: 413, reason: 'body too large' };
  // Past the limit the rest of the body is read and discarded, so the 413 reaches the client intact.
  // A body far beyond the limit is abandoned instead of drained.
  const chunks: Buffer[] = [];
  let total = 0;
  let overflow = false;
  try {
    for await (const chunk of req) {
      const b = chunk as Buffer;
      total += b.length;
      if (total > maxBytes) overflow = true;
      if (total > maxBytes * 4) {
        req.destroy();
        return { ok: false, status: 413, reason: 'body too large' };
      }
      if (!overflow) chunks.push(b);
    }
  } catch {
    return { ok: false, status: 400, reason: 'could not read body' };
  }
  if (overflow) return { ok: false, status: 413, reason: 'body too large' };
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown };
  } catch {
    return { ok: false, status: 400, reason: 'body is not valid JSON' };
  }
}
