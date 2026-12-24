/**
 * Keeps what the user answers on the plan page, for the assistant that works on this project: one line of JSON for each answer in
 * .local/plan-answers.jsonl, which git leaves out. Only the development server has it, and only for pages that it serves itself.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';

export interface Answer {
  /** The ID of the decision, or "note" for a message that answers nothing. */
  readonly id: string;
  readonly choice?: string;
  readonly text?: string;
  readonly at: string;
}

const FILE = process.env.CAD_PLAN_ANSWERS ?? fileURLToPath(new URL('../../../.local/plan-answers.jsonl', import.meta.url));
const MOST = 8_000;

/** An answer from what a page sent, or undefined when it is none. */
export function readAnswer(body: string, at: string): Answer | undefined {
  if (body.length > MOST) return undefined;
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof v !== 'object' || v === null) return undefined;
  const { id, choice, text } = v as Record<string, unknown>;
  const said = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
  if (!said(id) || !/^[\w-]{1,20}$/.test(id) || (!said(choice) && !said(text))) return undefined;
  return { id, ...(said(choice) ? { choice: choice.trim() } : {}), ...(said(text) ? { text: text.trim() } : {}), at };
}

/** Another website must not be able to answer in the user's name. */
export function fromThisPage(headers: IncomingMessage['headers']): boolean {
  const host = headers.host ?? '';
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && headers.origin === `http://${host}` && (headers['content-type'] ?? '').startsWith('application/json');
}

function kept(): Answer[] {
  try {
    return readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Answer);
  } catch {
    return [];
  }
}

export function planAnswers(): Plugin {
  return {
    name: 'plan-answers',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/dev/answers', (req, res) => {
        const send = (status: number, body: unknown): void => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(body));
        };
        if (req.method === 'GET') return send(200, kept());
        if (req.method !== 'POST' || !fromThisPage(req.headers)) return send(403, { error: 'only the plan page may answer' });
        let body = '';
        req.on('data', (part: Buffer) => {
          if (body.length <= MOST) body += part.toString('utf8');
        });
        req.on('end', () => {
          const answer = readAnswer(body, new Date().toISOString());
          if (!answer) return send(400, { error: 'an answer needs a choice or some words' });
          try {
            mkdirSync(dirname(FILE), { recursive: true });
            appendFileSync(FILE, `${JSON.stringify(answer)}\n`);
          } catch {
            return send(500, { error: 'the answer could not be saved' });
          }
          send(200, answer);
        });
      });
    },
  };
}
