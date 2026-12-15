// Write tokens. Every write to a project needs one, and only a writer ProjectSession is issued one.
// A token belongs to one writer session: it carries the session id that every version and journal
// entry from that session is stored under. A read-only tab has no token, so it cannot write.
// Tokens are revoked when the session closes.
import { PersistenceError } from './result';

const ISSUE = Symbol('write-token-issue');

/** A random id for one writer session. Revisions order work only within one session. */
export function newSessionId(): string {
  const c = globalThis.crypto;
  const bytes = c.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class WriteToken {
  readonly projectId: string;
  readonly sessionId: string;
  private live = true;

  /** Only issueWriteToken creates one; a hand-made object is not an instance of this class. */
  constructor(projectId: string, sessionId: string, issue: symbol) {
    if (issue !== ISSUE) throw new Error('write tokens are issued by a writer ProjectSession only');
    this.projectId = projectId;
    this.sessionId = sessionId;
  }

  get valid(): boolean {
    return this.live;
  }

  /** Called by the session on close. A revoked token is refused everywhere. */
  revoke(): void {
    this.live = false;
  }
}

/** Issues a token for one project and writer session. Internal: called by ProjectSession after the writer lock is taken. */
export function issueWriteToken(projectId: string, sessionId: string = newSessionId()): WriteToken {
  return new WriteToken(projectId, sessionId, ISSUE);
}

/**
 * The refusal for a write without a live token, or null when the write may proceed. With `projectId`,
 * the token must also be for that project. A null or foreign token is refused, never dereferenced.
 */
export function writeRefusal(token: unknown, projectId?: string): PersistenceError | null {
  const ok = token instanceof WriteToken && token.valid && (projectId === undefined || token.projectId === projectId);
  return ok ? null : new PersistenceError('READ_ONLY', 'this write needs the writer session of this project; this tab does not hold it');
}
