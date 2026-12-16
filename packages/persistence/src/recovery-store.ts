// Recovery storage: autosaved versions and damaged copies. This is the persistence layer's own
// database, separate from the document package's project database.
//
// Rules every implementation keeps:
//   - A version is identified by its session. A revision orders versions only within one session:
//     addVersion refuses a revision not above the session's own newest stored revision ('stale').
//     Revisions of different sessions are never compared.
//   - A version whose checksum is already stored for the project is not stored again ('duplicate'):
//     the same content is then stored elsewhere already.
//   - addVersion adds and prunes in ONE transaction, by versionsToPrune. The kept set depends only on
//     the stored content and the writer's session, never on the order the versions were inserted.
//     A failure rolls back and every version stays.
//   - Damaged copies are never deleted by this package.

import type { StorageErrorCode } from './result';

/** Own autosaves kept after a reclaim: the new one plus the one before it. */
export const RECLAIM_KEEP = 2;

export interface VersionRecord {
  readonly projectId: string;
  /** The writer session that stored it. */
  readonly sessionId: string;
  /** Revision within that session. */
  readonly revision: number;
  /** Checksum of the document. Identical content has identical checksums. */
  readonly checksum: string;
  readonly savedAt: string;
  readonly text: string;
  /**
   * 'autosave' (or absent): unsaved work from a writer session, offered on open while it differs from the saved file.
   * 'file': the content of a saved file that a save replaced, or the creation content. It is kept so that no
   * stored content is lost, but it is history: it is never offered as an unsaved copy, and it is not stale-checked.
   */
  readonly origin?: 'autosave' | 'file';
}

export interface StoredVersion extends VersionRecord {
  /** Store order, oldest first. Assigned by the store. */
  readonly seq: number;
}

/** A version of another session that a store removed while making room. */
export interface RemovedCopy {
  readonly sessionId: string;
  readonly revision: number;
  readonly savedAt: string;
  readonly checksum: string;
}

export type AddResult =
  | {
      readonly stored: true;
      /** Versions removed by this add, of any session. */
      readonly pruned: number;
      /** The removed versions of sessions other than the writer's. Reported to the user. */
      readonly removedOthers: readonly RemovedCopy[];
      /** Why other sessions' copies were removed: over the per-project limit, or quota reclaim. Null when none were. */
      readonly removedOthersReason: 'cap' | 'reclaim' | null;
    }
  | { readonly stored: false; readonly reason: 'stale' | 'duplicate' };

/** Who is adding, and how much to keep. `writerSession` is the live session; its own autosaves are pruned by `keep`. */
export interface PrunePolicy {
  readonly writerSession: string;
  readonly keep: number;
  readonly reclaim: boolean;
  /**
   * The limit on other sessions' copies. Unset in production, which uses OTHER_SESSION_COPIES_LIMIT. Only the
   * test harness sets it, so the cap can be reached by a short random sequence.
   */
  readonly othersLimit?: number;
}

/** The result of a prune on its own (a writer opening a project), with the same reporting as an add. */
export interface PruneResult {
  readonly pruned: number;
  readonly removedOthers: readonly RemovedCopy[];
  readonly removedOthersReason: 'cap' | 'reclaim' | null;
}

export interface DamagedRecord {
  readonly projectId: string;
  /** 'project' is the saved record; 'version' is an autosaved version; 'journal' is a journal slot. */
  readonly origin: 'project' | 'version' | 'journal';
  readonly revision: number | null;
  readonly savedAt: string;
  readonly text: string;
  /** SHA-256 of the text. Identical copies are kept once. */
  readonly digest: string;
  readonly code: StorageErrorCode;
  readonly message: string;
  readonly capturedAt: string;
}

export interface RecoveryStore {
  addVersion(rec: VersionRecord, policy: PrunePolicy): Promise<AddResult>;
  /** Applies the prune rules to a project without adding anything. A writer runs it when it opens. */
  prune(projectId: string, policy: PrunePolicy): Promise<PruneResult>;
  /** Removes one version by its store sequence number, if it belongs to the project. Returns whether it was removed. */
  deleteVersion(projectId: string, seq: number): Promise<boolean>;
  /** Every version of a project, oldest first. */
  versions(projectId: string): Promise<StoredVersion[]>;
  /** Every project id that has at least one stored version. */
  versionProjectIds(): Promise<string[]>;
  /** Removes one session's versions of a project. Damaged copies stay. Returns how many were removed. */
  deleteSessionVersions(projectId: string, sessionId: string): Promise<number>;
  /** Removes every version of a project (explicit delete). Damaged copies stay. */
  deleteVersions(projectId: string): Promise<void>;
  /** Keeps a damaged copy. Returns false when an identical copy is already kept for the project. */
  addDamaged(rec: DamagedRecord): Promise<boolean>;
  damaged(projectId?: string): Promise<DamagedRecord[]>;
  close(): Promise<void>;
}

/**
 * The shared rule for a new version against the stored ones of its project. Used by both stores.
 * A session's autosave is a duplicate only of its own copy with the same content: each session's copies are
 * pruned by that session's own rules, so another session's copy can never be the thing that goes. File copies
 * (history of the saved file) are a duplicate of any file copy with the same content.
 */
export function duplicateOf(existing: readonly StoredVersion[], rec: VersionRecord): StoredVersion | undefined {
  const sameScope = (v: StoredVersion) =>
    rec.origin === 'file' ? v.origin === 'file' : v.origin !== 'file' && v.sessionId === rec.sessionId;
  return existing.find((v) => sameScope(v) && v.checksum === rec.checksum);
}

/**
 * A duplicate autosave that is newer than the stored copy (same session, same content) moves that copy's revision
 * up, so the copy is not hidden as older than the session's own later save. Returns the row's new revision, if any.
 */
export function revisionAfterDuplicate(dup: StoredVersion, rec: VersionRecord): { revision: number; savedAt: string } | null {
  if (rec.origin === 'file' || rec.revision <= dup.revision) return null;
  return { revision: rec.revision, savedAt: rec.savedAt };
}

export function decideAdd(existing: readonly StoredVersion[], rec: VersionRecord): 'duplicate' | 'stale' | 'add' {
  if (duplicateOf(existing, rec)) return 'duplicate';
  // Only autosaves are ordered by revision. A file copy is not new work of its session.
  if (rec.origin !== 'file' && existing.some((v) => v.sessionId === rec.sessionId && v.revision >= rec.revision)) return 'stale';
  return 'add';
}

/** Other sessions' autosaves kept per project, counting each session's newest copy. */
export const OTHER_SESSION_COPIES_LIMIT = 10;

/** File copies kept per project: the newest replaced file. */
export const FILE_COPIES_KEPT = 1;

export interface PruneDecision {
  /** Store sequence numbers to delete. */
  readonly seqs: readonly number[];
  readonly removedOthers: readonly StoredVersion[];
  readonly removedOthersReason: 'cap' | 'reclaim' | null;
}

/**
 * The removal rule, applied after an add. It depends only on the stored content and the policy: ranks use
 * savedAt, revision and checksum, never insertion order. Checksums are unique within a project (a duplicate is
 * never stored), so the order is total.
 *   1. File copies: all but the newest FILE_COPIES_KEPT.
 *   2. The writer's own autosaves: all but the newest `keep` (RECLAIM_KEEP on reclaim), oldest revision first.
 *   3. Other sessions' autosaves. On reclaim, every one that is not its session's newest copy goes. Then, while more
 *      than OTHER_SESSION_COPIES_LIMIT remain, the least recently stored non-newest go first, then the least recently
 *      stored newest copies. Store order, never a clock: times only order what is shown.
 */
export function versionsToPrune(existing: readonly StoredVersion[], policy: PrunePolicy, justStored?: number): PruneDecision {
  const byTime = (a: StoredVersion, b: StoredVersion) =>
    a.savedAt !== b.savedAt
      ? a.savedAt < b.savedAt ? -1 : 1
      : a.checksum !== b.checksum
        ? a.checksum < b.checksum ? -1 : 1
        : a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
  const byStoreOrder = (a: StoredVersion, b: StoredVersion) => a.seq - b.seq;
  const byRevision = (a: StoredVersion, b: StoredVersion) => a.revision - b.revision || (a.checksum < b.checksum ? -1 : a.checksum > b.checksum ? 1 : 0);
  // The version this add just stored is never removed by that add. It still counts toward each limit, so the
  // older copies it displaces are the ones that go. A replaced file's savedAt can be older than a copy it
  // displaces, so ranking alone would otherwise remove it at once.
  const pinned = existing.find((v) => v.seq === justStored);
  const dropped = new Set<StoredVersion>();
  /** Keeps the newest `keep` of the candidates; the rest are dropped. The pinned version is never a candidate. */
  const dropBeyond = (candidates: readonly StoredVersion[], keep: number, rank: (a: StoredVersion, b: StoredVersion) => number, into: StoredVersion[]) => {
    const ranked = candidates.filter((v) => v !== pinned).sort(rank);
    const count = Math.max(0, keep - (pinned && candidates.includes(pinned) ? 1 : 0));
    for (const v of ranked.slice(0, Math.max(0, ranked.length - count))) into.push(v);
  };

  const files = existing.filter((v) => v.origin === 'file');
  const autosaves = existing.filter((v) => v.origin !== 'file');
  const own = autosaves.filter((v) => v.sessionId === policy.writerSession);
  const others = autosaves.filter((v) => v.sessionId !== policy.writerSession);
  const fileDrops: StoredVersion[] = [];
  dropBeyond(files, FILE_COPIES_KEPT, byTime, fileDrops);
  const ownDrops: StoredVersion[] = [];
  dropBeyond(own, policy.reclaim ? RECLAIM_KEEP : policy.keep, byRevision, ownDrops);
  for (const v of [...fileDrops, ...ownDrops]) dropped.add(v);

  // The newest copy of each other session: the one never removed while an older one of that session can go.
  const newest = new Set<StoredVersion>();
  const bySession = new Map<string, StoredVersion>();
  for (const v of others) {
    const current = bySession.get(v.sessionId);
    if (!current || byRevision(current, v) < 0) bySession.set(v.sessionId, v);
  }
  for (const v of bySession.values()) newest.add(v);
  const older = others.filter((v) => !newest.has(v) && v !== pinned);
  const removedOthers: StoredVersion[] = [];
  let reason: 'cap' | 'reclaim' | null = null;
  if (policy.reclaim && older.length > 0) {
    reason = 'reclaim';
    for (const v of older) {
      dropped.add(v);
      removedOthers.push(v);
    }
  }
  const remaining = others.filter((v) => !dropped.has(v));
  const excess = remaining.length - (policy.othersLimit ?? OTHER_SESSION_COPIES_LIMIT);
  if (excess > 0) {
    // ADR-011: times affect the order shown, never what is kept. The copies beyond the limit go in store order
    // (the least recently stored first), so the choice never depends on a clock.
    const candidates = [
      ...remaining.filter((v) => !newest.has(v) && v !== pinned).sort(byStoreOrder),
      ...remaining.filter((v) => newest.has(v) && v !== pinned).sort(byStoreOrder),
    ];
    for (const v of candidates.slice(0, excess)) {
      dropped.add(v);
      removedOthers.push(v);
    }
    if (reason === null) reason = 'cap';
  }
  const seqs = [...dropped].map((v) => v.seq).sort((a, b) => a - b);
  return { seqs, removedOthers: removedOthers.sort(byTime), removedOthersReason: reason };
}

/** The copy of a removed version as it is reported to the user. */
export function removedCopy(v: StoredVersion): RemovedCopy {
  return { sessionId: v.sessionId, revision: v.revision, savedAt: v.savedAt, checksum: v.checksum };
}
