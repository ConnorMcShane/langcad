// Write tokens. Every write to a project needs one, and only a writer ProjectSession is issued one.
// A read-only tab therefore cannot write by accident: it has no token, and the repository refuses
// any caller without a live token for that project. Tokens are revoked when the session closes.
import { PersistenceError } from './result';

const ISSUE = Symbol('write-token-issue');

export class WriteToken {
  readonly projectId: string;
  private live = true;

  /** Only issueWriteToken creates one; a hand-made object is not an instance of this class. */
  constructor(projectId: string, issue: symbol) {
    if (issue !== ISSUE) throw new Error('write tokens are issued by a writer ProjectSession only');
    this.projectId = projectId;
  }

  get valid(): boolean {
    return this.live;
  }

  /** Called by the session on close. A revoked token is refused everywhere. */
  revoke(): void {
    this.live = false;
  }
}

/** Issues a token for one project. Internal: called by ProjectSession after the writer lock is taken. */
export function issueWriteToken(projectId: string): WriteToken {
  return new WriteToken(projectId, ISSUE);
}

/**
 * The refusal for a write without a live token, or null when the write may proceed. With `projectId`,
 * the token must also be for that project. A null or foreign token is refused, never dereferenced.
 */
export function writeRefusal(token: unknown, projectId?: string): PersistenceError | null {
  const ok = token instanceof WriteToken && token.valid && (projectId === undefined || token.projectId === projectId);
  return ok ? null : new PersistenceError('READ_ONLY', 'this write needs the writer session of this project; this tab does not hold it');
}
