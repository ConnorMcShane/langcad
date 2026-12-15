// Randomised model test. Several writer sessions, crashes, read-only tabs, quota faults and ready() calls
// run in random order over one project. After every step the invariant is checked:
//
//   Any content reported as 'written', 'stored' or 'journaled' stays recoverable until one of:
//     - it is superseded by newer work stored from the same session (revision >= its own),
//     - the same content is stored elsewhere (saved file or a version with the same checksum),
//     - it is a replaced saved file beyond the newest one (history, pruned by the file-copy limit),
//     - it is another session's newest copy removed by the per-project limit, reported through onNotice,
//     - the user discards it (discardUnsaved by the session that wrote it, or discardCopy by id).
// Pruning of another session's copies is otherwise not allowed: the live session prunes only its own versions.
//
// Sequences are deterministic: sequence N uses seed N. A failure names the seed and prints the trace.
// The default run uses a fast subset. Set MODEL_SEQUENCES=5000 to run the full set. Set MODEL_TRACE=1 to print
// the store after every step of every sequence (verbose).
import { describe, expect, it } from 'vitest';
import { FILE_COPIES_KEPT, OTHER_SESSION_COPIES_LIMIT, RECLAIM_KEEP, type PrunePolicy } from '../src/recovery-store';
import type { RecoveryNotice } from '../src/repository';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { issueWriteToken, type WriteToken } from '../src/token';
import { readProjectText } from '../src/validate';
import { docText } from './helpers';

const STEPS = 40;
/** The test-only lower limit on other sessions' copies. Production uses OTHER_SESSION_COPIES_LIMIT. */
const LOW_OTHERS_LIMIT = 3;
const FAST_SEQUENCES = 200;
const FULL_SEQUENCES = Number(process.env.MODEL_SEQUENCES ?? '0');
const SEQUENCES = FULL_SEQUENCES > 0 ? FULL_SEQUENCES : FAST_SEQUENCES;
/** First seed. MODEL_SEED_START=5001 runs a fresh range; seeds N..N+SEQUENCES-1 are used. */
const FIRST_SEED = Number(process.env.MODEL_SEED_START ?? '1');

type Kind = 'autosave' | 'journal' | 'save';

interface Item {
  readonly session: string;
  readonly rev: number;
  readonly checksum: string;
  readonly kind: Kind;
  /** null while the item is expected to stay recoverable; otherwise the documented reason it may go. */
  resolved: 'superseded' | 'file' | 'capped' | 'discarded' | 'replaced' | null;
}

interface Writer {
  readonly token: WriteToken;
  readonly session: string;
  rev: number;
  current: string;
}

interface VersionRow {
  readonly origin: 'autosave' | 'file';
  readonly seq: number;
  readonly sessionId: string;
  readonly revision: number;
  readonly checksum: string;
}

interface StoreState {
  readonly versions: VersionRow[];
  readonly journal: { readonly sessionId: string; readonly checksum: string | null; readonly kind: string }[];
  readonly record: string | null;
  readonly savedChecksum: string | null;
  readonly savedSessionId: string | null;
  readonly savedRevision: number | null;
}

const STEP_WEIGHTS: [string, number][] = [
  ['edit', 18],
  ['autosave', 14],
  ['journal', 10],
  ['save', 6],
  ['crash', 4],
  ['reopen', 6],
  ['readonly', 4],
  ['ready', 4],
  ['discard', 3],
  ['recover', 3],
  ['quota', 4],
  ['journalFault', 3],
  ['reclaimOnly', 2],
  ['discardCopy', 3],
  ['recoveryDown', 3],
];
const NEEDS_WRITER = new Set(['edit', 'autosave', 'journal', 'save', 'crash', 'discard', 'recover', 'discardCopy']);

/** A small, fixed PRNG (mulberry32), so every sequence is reproducible from its seed. */
function rngFor(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickStep(rng: () => number): string {
  const total = STEP_WEIGHTS.reduce((n, [, w]) => n + w, 0);
  let roll = rng() * total;
  for (const [name, w] of STEP_WEIGHTS) {
    if ((roll -= w) < 0) return name;
  }
  return 'edit';
}

function checksumOf(text: string): string {
  const parsed = readProjectText(text);
  if (!parsed.ok) throw new Error('model fixture is not a valid project');
  return parsed.value.checksum;
}

class ModelFailure extends Error {}

class Sequence {
  /** Notices the repository gave during the current step. */
  notices: RecoveryNotice[] = [];
  readonly h: MemoryRepositoryHandle;
  readonly items: Item[] = [];
  /** Checksums of content that has been the saved file at some point. That content is history, not an unsaved copy. */
  readonly everSaved = new Set<string>();
  readonly trace: string[] = [];
  writer: Writer | null = null;
  offers: { id: string; sessionId: string; checksum: string; text: string }[] = [];
  private names = 0;
  /** Session ids come from a seeded generator, so the settle order (sorted by session id) reproduces from the seed. */
  private readonly sessionRng: () => number;
  private id = '';
  stats = { steps: 0, offered: 0, resolved: { superseded: 0, file: 0, capped: 0, discarded: 0, replaced: 0 }, quota: 0 };

  constructor(
    readonly seed: number,
    /** The limit on other sessions' copies for this sequence. Production's value, or a lower test-only one. */
    readonly othersLimit: number = OTHER_SESSION_COPIES_LIMIT,
  ) {
    this.sessionRng = rngFor(seed + 1_000_003);
    this.h = createMemoryRepository({ onNotice: (n) => this.notices.push(n), otherCopiesLimit: othersLimit });
  }

  private mintSession(): string {
    let hex = '';
    for (let i = 0; i < 12; i++) hex += Math.floor(this.sessionRng() * 256).toString(16).padStart(2, '0');
    return hex;
  }

  /** Every version removal the store reports during the current step, with the operation that caused it. */
  removals: { seq: number; checksum: string; sessionId: string; by: 'add' | 'discard'; kind: 'own' | 'file' | 'other' | 'discard' }[] = [];
  /** Problems seen at the store boundary (a removal the store did not document). Reported by check(). */
  anomalies: string[] = [];

  async setup(): Promise<void> {
    const created = await this.h.repository.create('Model');
    if (!created.ok) throw new Error('setup failed');
    this.id = created.value.id;
    this.everSaved.add(checksumOf(docText(this.id, 'Model')));
    this.observeStore();
  }

  /**
   * Watches every add and delete at the store boundary. A version can be stored and pruned inside one step
   * (reclaim keeps only the newest few), so before/after snapshots alone would miss it.
   */
  private observeStore(): void {
    const store = this.h.faulty;
    const add = store.addVersion.bind(store);
    store.addVersion = async (rec, policy: PrunePolicy) => {
      const before = await this.h.recovery.versions(this.id);
      const result = await add(rec, policy);
      const after = await this.h.recovery.versions(this.id);
      const kept = new Set(after.map((v) => v.seq));
      const removed = before.filter((v) => !kept.has(v.seq));
      const isOwn = (v: { origin?: string; sessionId: string }) => v.origin !== 'file' && v.sessionId === policy.writerSession;
      const reported = result.stored ? result.removedOthers : [];
      for (const v of removed) {
        const kind = v.origin === 'file' ? 'file' : isOwn(v) ? 'own' : 'other';
        this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'add', kind });
        if (kind === 'other' && !reported.some((r) => r.checksum === v.checksum)) this.anomalies.push("another session's copy was removed without being reported");
      }
      if (removed.length > 0) {
        const maxBefore = before.reduce((m, v) => Math.max(m, v.seq), 0);
        if (!after.some((v) => v.seq > maxBefore)) this.anomalies.push(`${removed.length} version(s) removed by an add that stored nothing`);
        // The writer's own pruning removes its oldest autosaves.
        const ownBefore = before.filter(isOwn).sort((a, b) => a.revision - b.revision);
        const ownGone = removed.filter(isOwn).sort((a, b) => a.revision - b.revision);
        if (JSON.stringify(ownBefore.slice(0, ownGone.length).map((v) => v.seq)) !== JSON.stringify(ownGone.map((v) => v.seq))) {
          this.anomalies.push("the writer's own pruning removed a newer version than one it kept");
        }
      }
      const ownCount = after.filter(isOwn).length;
      const ownLimit = policy.reclaim ? RECLAIM_KEEP : policy.keep;
      if (ownCount > ownLimit) this.anomalies.push(`${ownCount} of the writer's autosaves kept, over the limit of ${ownLimit}`);
      const otherCount = after.filter((v) => v.origin !== 'file' && !isOwn(v)).length;
      if (otherCount > this.othersLimit) this.anomalies.push(`${otherCount} other sessions' copies kept, over the limit of ${this.othersLimit}`);
      const files = after.filter((v) => v.origin === 'file').length;
      if (files > FILE_COPIES_KEPT) this.anomalies.push(`${files} file copies kept, over the limit of ${FILE_COPIES_KEPT}`);
      return result;
    };
    // A writer's open applies the same limits. Its removals are checked the same way as an add's.
    const prune = store.prune.bind(store);
    store.prune = async (projectId, policy: PrunePolicy) => {
      const before = await this.h.recovery.versions(projectId);
      const result = await prune(projectId, policy);
      const after = await this.h.recovery.versions(projectId);
      const kept = new Set(after.map((v) => v.seq));
      for (const v of before) {
        if (kept.has(v.seq)) continue;
        const kind = v.origin === 'file' ? 'file' : v.sessionId === policy.writerSession ? 'own' : 'other';
        this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'add', kind });
        if (kind === 'other' && !result.removedOthers.some((r) => r.checksum === v.checksum)) this.anomalies.push("another session's copy was removed at open without being reported");
      }
      const otherCount = after.filter((v) => v.origin !== 'file' && v.sessionId !== policy.writerSession).length;
      if (otherCount > this.othersLimit) this.anomalies.push(`${otherCount} other sessions' copies kept at open, over the limit of ${this.othersLimit}`);
      return result;
    };
    const deleteSession = store.deleteSessionVersions.bind(store);
    store.deleteSessionVersions = async (projectId, sessionId) => {
      const before = await this.h.recovery.versions(projectId);
      const count = await deleteSession(projectId, sessionId);
      const after = await this.h.recovery.versions(projectId);
      const kept = new Set(after.map((v) => v.seq));
      for (const v of before) if (!kept.has(v.seq)) this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'discard', kind: 'discard' });
      return count;
    };
    const deleteOne = store.deleteVersion.bind(store);
    store.deleteVersion = async (projectId, seq) => {
      const before = await this.h.recovery.versions(projectId);
      const ok = await deleteOne(projectId, seq);
      const after = await this.h.recovery.versions(projectId);
      const kept = new Set(after.map((v) => v.seq));
      for (const v of before) if (!kept.has(v.seq)) this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'discard', kind: 'discard' });
      return ok;
    };
  }

  /** Each edit gets a later savedAt, as a real clock would give: equal times would tie-break on checksum. */
  /** The user discarded this copy: it is resolved and counted once, when the discard succeeds. */
  private markDiscarded(item: Item): void {
    if (item.resolved !== null) return;
    item.resolved = 'discarded';
    this.stats.resolved.discarded += 1;
  }

  private nextText(): string {
    this.names += 1;
    const savedAt = new Date(Date.UTC(2026, 0, 1) + this.names * 1000).toISOString();
    return docText(this.id, `c${this.names}`, savedAt);
  }

  async state(): Promise<StoreState> {
    const versions = (await this.h.recovery.versions(this.id)).map((v) => ({
      origin: v.origin === 'file' ? ('file' as const) : ('autosave' as const),
      seq: v.seq,
      sessionId: v.sessionId,
      revision: v.revision,
      checksum: v.checksum,
    }));
    const journal = this.h.journal.list().filter((x) => x.projectId === this.id).map((x) => ({
      sessionId: x.sessionId,
      kind: x.slot.kind,
      checksum: x.slot.kind === 'entry' ? x.slot.entry.checksum : null,
    }));
    const rec = await this.h.projects.loadProject(this.id);
    const meta = rec as { savedChecksum?: string; savedSessionId?: string; savedRevision?: number } | null;
    return {
      versions,
      journal,
      record: rec?.text ?? null,
      savedChecksum: meta?.savedChecksum ?? (rec ? checksumOf(rec.text) : null),
      savedSessionId: meta?.savedSessionId ?? null,
      savedRevision: meta?.savedRevision ?? null,
    };
  }

  /** True when the content with this checksum is in the saved file, a version or a journal entry. */
  private recoverable(checksum: string, st: StoreState): boolean {
    if (st.savedChecksum === checksum) return true;
    if (st.versions.some((v) => v.checksum === checksum)) return true;
    return st.journal.some((j) => j.checksum === checksum);
  }

  private lastBefore: StoreState | null = null;
  private lastAfter: StoreState | null = null;

  private fail(step: number, message: string): never {
    const describe = (st: StoreState | null) =>
      st
        ? [
            `    versions: ${st.versions.map((v) => `${v.seq}:${v.origin === 'file' ? 'FILE ' : ''}${v.sessionId.slice(0, 4)}@${v.revision}=${v.checksum.slice(0, 6)}`).join(' ') || '(none)'}`,
            `    journal: ${st.journal.map((j) => `${j.sessionId.slice(0, 4)}:${j.kind}=${j.checksum?.slice(0, 6) ?? '-'}`).join(' ') || '(none)'}`,
            `    saved: ${st.savedChecksum?.slice(0, 6) ?? '-'} by ${st.savedSessionId?.slice(0, 4) ?? '-'}@${st.savedRevision ?? '-'}`,
          ].join('\n')
        : '    (none)';
    const lines = [
      `model sequence seed=${this.seed} step=${step}: ${message}`,
      ...this.trace.map((t, i) => `  ${String(i).padStart(2, '0')} ${t}`),
      '  store before the step:',
      describe(this.lastBefore),
      '  store after the step:',
      describe(this.lastAfter),
    ];
    throw new ModelFailure(lines.join('\n'));
  }

  async run(steps: number): Promise<void> {
    const rng = rngFor(this.seed);
    await this.setup();
    for (let i = 0; i < steps; i++) {
      let step = pickStep(rng);
      if (NEEDS_WRITER.has(step) && this.writer === null) step = 'reopen';
      this.stats.steps += 1;
      const before = await this.state();
      await this.perform(step, rng, i);
      const after = await this.state();
      if (process.env.MODEL_TRACE === '1') console.log(`[seed ${this.seed}] step ${i} ${step}: versions ${after.versions.map((v) => `${v.seq}:${v.origin === 'file' ? 'FILE ' : ''}${v.sessionId.slice(0, 4)}@${v.revision}=${v.checksum.slice(0, 6)}`).join(' ') || '-'} | journal ${after.journal.map((j) => `${j.sessionId.slice(0, 4)}=${j.checksum?.slice(0, 6) ?? '-'}`).join(' ') || '-'} | saved ${after.savedChecksum?.slice(0, 6) ?? '-'}@${after.savedSessionId?.slice(0, 4) ?? '-'}`);
      await this.check(step, i, before, after);
    }
  }

  private async perform(step: string, rng: () => number, i: number): Promise<void> {
    this.removals = [];
    this.anomalies = [];
    this.notices = [];
    const h = this.h;
    const repo = h.repository;
    const w = this.writer;
    switch (step) {
      case 'edit': {
        if (!w) return;
        w.current = this.nextText();
        w.rev += 1;
        this.trace.push(`edit rev=${w.rev} by ${w.session.slice(0, 4)}`);
        return;
      }
      case 'autosave': {
        if (!w) return;
        const r = await repo.autosave(w.token, w.rev, w.current);
        this.trace.push(`autosave rev=${w.rev} ${r.ok ? 'stored' : `failed ${r.error.code}`}`);
        if (r.ok) this.items.push({ session: w.session, rev: w.rev, checksum: checksumOf(w.current), kind: 'autosave', resolved: null });
        return;
      }
      case 'journal': {
        if (!w) return;
        const r = repo.writeJournal(w.token, w.rev, w.current);
        this.trace.push(`journal rev=${w.rev} ${r}`);
        if (r === 'written') this.items.push({ session: w.session, rev: w.rev, checksum: checksumOf(w.current), kind: 'journal', resolved: null });
        return;
      }
      case 'save': {
        if (!w) return;
        const before = await this.state();
        const withoutHistory = rng() < 0.3;
        const r = await repo.save(w.token, w.current, w.rev, withoutHistory ? { replaceWithoutHistory: true } : {});
        this.trace.push(`save rev=${w.rev}${withoutHistory ? ' replaceWithoutHistory' : ''} ${r.ok ? `written, previous ${r.value.previousVersion}` : `failed ${r.error.code}`}`);
        if (r.ok) {
          const checksum = checksumOf(w.current);
          this.everSaved.add(checksum);
          this.items.push({ session: w.session, rev: w.rev, checksum, kind: 'save', resolved: null });
          // The user chose to replace content that could not be kept: it loses its protection, as the user chose.
          if (r.value.previousVersion === 'not-kept' && before.savedChecksum !== null) {
            for (const item of this.items) {
              if (item.resolved === null && item.checksum === before.savedChecksum) {
                item.resolved = 'replaced';
                this.stats.resolved.replaced += 1;
              }
            }
          }
          return;
        }
        // Only a refusal for lack of history is expected here. It must write nothing, and it must not refuse when
        // the replaced content is already stored as a copy.
        if (r.error.code === 'HISTORY_UNAVAILABLE') {
          const after = await this.state();
          // With the recovery database unavailable, the save cannot see the stored copy, so refusing is correct there.
          const readable = !h.faulty.unavailable;
          if (readable && before.savedChecksum !== null && before.versions.some((v) => v.origin === 'file' && v.checksum === before.savedChecksum)) {
            this.anomalies.push('a save was refused although the replaced content is already kept as a history copy');
          }
          const same =
            after.savedChecksum === before.savedChecksum &&
            after.savedRevision === before.savedRevision &&
            after.savedSessionId === before.savedSessionId &&
            after.versions.length === before.versions.length;
          if (!same) this.anomalies.push('a refused save changed the store');
        }
        return;
      }
      case 'recoveryDown': {
        h.faulty.unavailable = !h.faulty.unavailable;
        this.trace.push(`recovery database ${h.faulty.unavailable ? 'unavailable' : 'back'}`);
        return;
      }
      case 'crash': {
        if (!w) return;
        this.trace.push(`crash session ${w.session.slice(0, 4)} at rev=${w.rev}`);
        this.writer = null;
        return;
      }
      case 'reopen': {
        const session = this.mintSession();
        const token = issueWriteToken(this.id, session);
        const opened = await repo.open(this.id, token);
        if (!opened.ok) throw new Error(`reopen failed: ${opened.error.code}`);
        if (opened.value.saved.status !== 'ok') throw new Error('the saved file is unreadable, which the model never writes');
        this.writer = { token, session, rev: 0, current: opened.value.saved.text };
        this.offers = opened.value.copies.map((c) => ({ id: c.id, sessionId: c.sessionId, checksum: c.checksum, text: c.text }));
        this.everSaved.add(checksumOf(opened.value.saved.text));
        this.trace.push(`reopen as ${session.slice(0, 4)}, offers ${this.offers.length}`);
        this.lastOpenCopies = h.faulty.unavailable ? null : opened.value.copies.map((c) => ({ checksum: c.checksum, savedAt: c.savedAt, sessionId: c.sessionId, revision: c.revision }));
        this.lastOpenStep = i;
        return;
      }
      case 'readonly': {
        const opened = await repo.open(this.id);
        if (!opened.ok) throw new Error(`read-only open failed: ${opened.error.code}`);
        this.trace.push(`read-only open, offers ${opened.value.copies.length}`);
        this.lastOpenCopies = h.faulty.unavailable ? null : opened.value.copies.map((c) => ({ checksum: c.checksum, savedAt: c.savedAt, sessionId: c.sessionId, revision: c.revision }));
        this.lastOpenStep = i;
        return;
      }
      case 'ready': {
        const r = await repo.ready();
        this.trace.push(`ready ${r.ok ? 'ok' : `failed ${r.error.code}`}`);
        return;
      }
      case 'discard': {
        if (!w) return;
        const r = await repo.discardUnsaved(w.token);
        this.trace.push(`discard by ${w.session.slice(0, 4)} ${r.ok ? 'ok' : `failed ${r.error.code}`}`);
        if (!r.ok) return;
        for (const item of this.items) {
          if (item.session === w.session && item.kind !== 'save') this.markDiscarded(item);
        }
        const rec = await h.projects.loadProject(this.id);
        w.current = rec?.text ?? w.current;
        return;
      }
      case 'discardCopy': {
        if (!w || this.offers.length === 0) return;
        const pick = this.offers[Math.floor(rng() * this.offers.length)];
        if (!pick) return;
        const r = await repo.discardCopy(w.token, pick.id);
        this.trace.push(`discard copy ${pick.id} of session ${pick.sessionId.slice(0, 4)} ${r.ok ? 'ok' : `failed ${r.error.code}`}`);
        if (!r.ok) return;
        for (const item of this.items) {
          if (item.session === pick.sessionId && item.checksum === pick.checksum && item.kind !== 'save') this.markDiscarded(item);
        }
        this.offers = this.offers.filter((o) => o !== pick);
        return;
      }
      case 'recover': {
        if (!w || this.offers.length === 0) return;
        const pick = this.offers[Math.floor(rng() * this.offers.length)];
        if (!pick) return;
        w.current = pick.text;
        w.rev += 1;
        this.trace.push(`recover a copy into rev=${w.rev}`);
        return;
      }
      case 'quota': {
        h.faulty.failWith = h.faulty.failWith === null ? 'QUOTA_EXCEEDED' : null;
        h.faulty.onlyWhenReclaimFalse = false;
        this.trace.push(`recovery store quota ${h.faulty.failWith === null ? 'off' : 'on'}`);
        return;
      }
      case 'reclaimOnly': {
        const on = h.faulty.failWith === null;
        h.faulty.failWith = on ? 'QUOTA_EXCEEDED' : null;
        h.faulty.onlyWhenReclaimFalse = on;
        this.trace.push(`recovery ordinary writes ${on ? 'fail (reclaim allowed)' : 'ok'}`);
        return;
      }
      case 'journalFault': {
        h.journalFault.failWrites = !h.journalFault.failWrites;
        this.trace.push(`journal writes ${h.journalFault.failWrites ? 'fail' : 'ok'}`);
        return;
      }
      default:
        throw new Error(`unknown step ${step}`);
    }
  }

  private lastOpenCopies: { checksum: string; savedAt: string; sessionId: string; revision: number }[] | null = null;
  private lastOpenStep = -1;

  private async check(step: string, i: number, before: StoreState, after: StoreState): Promise<void> {
    this.lastBefore = before;
    this.lastAfter = after;
    // 1. Read-only steps change nothing at all.
    if (step === 'readonly' && JSON.stringify(before) !== JSON.stringify(after)) {
      this.fail(i, 'a read-only open changed the stored state');
    }

    // 2. Versions only disappear by pruning (oldest first, while a newer version is added) or by the
    //    user's discard of that session's versions. The store reported every removal during the step.
    if (this.anomalies.length > 0) this.fail(i, this.anomalies[0] ?? 'store anomaly');
    const keptSeqs = new Set(after.versions.map((v) => v.seq));
    const removedSeqs = new Set(this.removals.map((r) => r.seq));
    const unexplained = before.versions.filter((v) => !keptSeqs.has(v.seq) && !removedSeqs.has(v.seq));
    if (unexplained.length > 0) this.fail(i, `${unexplained.length} version(s) vanished in '${step}' with no recorded add or discard`);
    for (const r of this.removals) {
      if (step === 'discard' && r.by === 'discard' && r.sessionId !== (this.writer?.session ?? '')) this.fail(i, 'discard removed a version of another session');
    }

    // 3. The saved file is what the model last wrote.
    if (step === 'save' && after.savedChecksum === null) this.fail(i, 'the saved record has no checksum');

    // 4a. Once-saved content loses its history protection when its file copy is pruned by the file-copy limit.
    // From then on it is protected only by unsaved copies of it, which follow their own session's rules.
    for (const r of this.removals) {
      if (r.kind !== 'file') continue;
      for (const item of this.items) {
        if (item.resolved === null && item.checksum === r.checksum) {
          item.resolved = 'file';
          this.stats.resolved.file += 1;
        }
      }
    }

    // 4. Every stored item stays recoverable, unless it has a documented reason to be gone.
    for (const item of this.items) {
      if (item.resolved !== null) continue;
      if (this.recoverable(item.checksum, after)) continue;
      // The per-project limit on other sessions' copies: removed only when reported through onNotice. The store's
      // notice is its own statement of the reason, so this is checked before the newer-work rule.
      // Identical content is one copy: the notice may name another session's copy of the same content, which was the last one.
      if (item.kind !== 'save' && this.notices.some((n) => n.removed.some((r) => r.checksum === item.checksum))) {
        item.resolved = 'capped';
        this.stats.resolved.capped += 1;
        continue;
      }
      // Newer work of the same session that is still stored: this copy was superseded by it.
      const superseded = this.items.some((j) => j !== item && j.session === item.session && j.rev >= item.rev && this.recoverable(j.checksum, after));
      if (superseded) {
        item.resolved = 'superseded';
        this.stats.resolved.superseded += 1;
        continue;
      }
      // Content that was once the saved file is history. A replaced file beyond the newest one is pruned by the
      // documented file-copy limit, whichever item (save, or an unsaved copy cleared as already saved) held it.
      if (this.everSaved.has(item.checksum) && this.removals.some((r) => r.kind === 'file' && r.checksum === item.checksum)) {
        item.resolved = 'file';
        this.stats.resolved.file += 1;
        continue;
      }
      // The user discarded a stored copy of this content, in this step. Once-saved content has no other protection
      // after its file history is pruned, so any copy the user discards counts; other content needs its own session's.
      if (this.removals.some((r) => r.by === 'discard' && r.checksum === item.checksum && (r.sessionId === item.session || this.everSaved.has(item.checksum)))) {
        item.resolved = 'discarded';
        this.stats.resolved.discarded += 1;
        continue;
      }
      this.fail(i, `content of ${item.kind} rev=${item.rev} (session ${item.session.slice(0, 4)}) is no longer recoverable after '${step}'`);
    }

    // 5. Opening offers every unsaved copy (autosave or journal) that differs from the saved file, newest first.
    //    Copies that the saved file supersedes are not offered. Content that has been the saved file is history:
    //    it stays recoverable (invariant 4) but is not an unsaved copy to offer.
    if (this.lastOpenStep === i && this.lastOpenCopies) {
      const offered = new Set(this.lastOpenCopies.map((c) => c.checksum));
      for (const item of this.items) {
        if (item.resolved !== null || item.kind === 'save' || this.everSaved.has(item.checksum)) continue;
        if (item.checksum === after.savedChecksum) continue;
        if (after.savedSessionId === item.session && after.savedRevision !== null && item.rev <= after.savedRevision) continue;
        if (!this.recoverable(item.checksum, after)) continue;
        this.stats.offered += 1;
        if (!offered.has(item.checksum)) this.fail(i, `open did not offer the ${item.kind} rev=${item.rev} copy of session ${item.session.slice(0, 4)}`);
      }
      const listed = this.lastOpenCopies;
      for (let k = 1; k < listed.length; k++) {
        const newer = listed[k - 1];
        const older = listed[k];
        if (newer && older && older.savedAt > newer.savedAt) this.fail(i, 'open listed the copies out of newest-first order');
      }
      this.lastOpenCopies = null;
    }
  }
}

async function runSequence(seed: number, othersLimit: number): Promise<Sequence> {
  const seq = new Sequence(seed, othersLimit);
  await seq.run(STEPS);
  return seq;
}

/** Runs the seeds of one range with one limit on other sessions' copies, and prints the totals. */
async function runRange(othersLimit: number, label: string) {
  const totals = { steps: 0, offered: 0, superseded: 0, file: 0, capped: 0, discarded: 0, replaced: 0 };
  for (let seed = FIRST_SEED; seed < FIRST_SEED + SEQUENCES; seed++) {
    const seq = await runSequence(seed, othersLimit);
    totals.steps += seq.stats.steps;
    totals.offered += seq.stats.offered;
    totals.superseded += seq.stats.resolved.superseded;
    totals.file += seq.stats.resolved.file;
    totals.capped += seq.stats.resolved.capped;
    totals.discarded += seq.stats.resolved.discarded;
    totals.replaced += seq.stats.resolved.replaced;
  }
  console.log(`model ${label}: seeds ${FIRST_SEED}..${FIRST_SEED + SEQUENCES - 1}, ${SEQUENCES} sequences, limit ${othersLimit}, ${totals.steps} steps, ${totals.offered} offer checks, resolved: superseded ${totals.superseded}, file history ${totals.file}, capped ${totals.capped}, discarded ${totals.discarded}, replaced ${totals.replaced}`);
  return totals;
}

describe('randomised sessions keep stored content recoverable', () => {
  it(`runs ${SEQUENCES} seeded sequences of ${STEPS} steps with no violation`, async () => {
    const totals = await runRange(OTHER_SESSION_COPIES_LIMIT, 'production limit');
    expect(totals.steps).toBe(SEQUENCES * STEPS);
  }, 900_000);

  it(`runs ${SEQUENCES} seeded sequences with a test-only limit of ${LOW_OTHERS_LIMIT}, so the cap is reached`, async () => {
    const totals = await runRange(LOW_OTHERS_LIMIT, 'low limit');
    expect(totals.steps).toBe(SEQUENCES * STEPS);
    // The cap must actually be exercised, or this run proves nothing about it.
    expect(totals.capped).toBeGreaterThan(0);
  }, 900_000);

  it('a failing seed is reported by number, with its trace', async () => {
    // A synthetic failure: the message format is what a real failure prints.
    const seq = new Sequence(4242);
    seq.trace.push('example');
    expect(() => (seq as unknown as { fail(step: number, m: string): never }).fail(3, 'example failure')).toThrow(/seed=4242 step=3/);
  });
});
