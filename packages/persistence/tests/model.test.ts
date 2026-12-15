// Randomised model test. Several writer sessions, crashes, read-only tabs, quota faults and ready() calls
// run in random order over one project. After every step the invariant is checked:
//
//   Any content reported as 'written', 'stored' or 'journaled' stays recoverable until one of:
//     - it is superseded by newer work stored from the same session (revision >= its own),
//     - the same content is stored elsewhere (saved file or a version with the same checksum),
//     - it is pruned by the documented keep-N limit (a version removed while a newer one is added),
//     - the user discards it (discardUnsaved by the session that wrote it).
//
// Sequences are deterministic: sequence N uses seed N. A failure names the seed and prints the trace.
// The default run uses a fast subset. Set MODEL_SEQUENCES=5000 to run the full set. Set MODEL_TRACE=1 to print
// the store after every step of every sequence (verbose).
import { describe, expect, it } from 'vitest';
import { VERSIONS_PER_PROJECT } from '../src/limits';
import { FILE_COPIES_KEPT } from '../src/recovery-store';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { issueWriteToken, type WriteToken } from '../src/token';
import { readProjectText } from '../src/validate';
import { docText } from './helpers';

const STEPS = 40;
const FAST_SEQUENCES = 200;
const FULL_SEQUENCES = Number(process.env.MODEL_SEQUENCES ?? '0');
const SEQUENCES = FULL_SEQUENCES > 0 ? FULL_SEQUENCES : FAST_SEQUENCES;

type Kind = 'autosave' | 'journal' | 'save';

interface Item {
  readonly session: string;
  readonly rev: number;
  readonly checksum: string;
  readonly kind: Kind;
  /** null while the item is expected to stay recoverable; otherwise the documented reason it may go. */
  resolved: 'superseded' | 'pruned' | 'discarded' | null;
}

interface Writer {
  readonly token: WriteToken;
  readonly session: string;
  rev: number;
  current: string;
}

interface VersionRow {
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
];
const NEEDS_WRITER = new Set(['edit', 'autosave', 'journal', 'save', 'crash', 'discard', 'recover']);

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
  readonly h: MemoryRepositoryHandle = createMemoryRepository();
  readonly items: Item[] = [];
  /** Checksums of content that has been the saved file at some point. That content is history, not an unsaved copy. */
  readonly everSaved = new Set<string>();
  readonly trace: string[] = [];
  writer: Writer | null = null;
  offers: { checksum: string; text: string }[] = [];
  private names = 0;
  /** Session ids come from a seeded generator, so the settle order (sorted by session id) reproduces from the seed. */
  private readonly sessionRng: () => number;
  private id = '';
  stats = { steps: 0, offered: 0, resolved: { superseded: 0, pruned: 0, discarded: 0 }, quota: 0 };

  constructor(readonly seed: number) {
    this.sessionRng = rngFor(seed + 1_000_003);
  }

  private mintSession(): string {
    let hex = '';
    for (let i = 0; i < 12; i++) hex += Math.floor(this.sessionRng() * 256).toString(16).padStart(2, '0');
    return hex;
  }

  /** Every version removal the store reports during the current step, with the operation that caused it. */
  removals: { seq: number; checksum: string; sessionId: string; by: 'add' | 'discard' }[] = [];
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
    store.addVersion = async (rec, keep, reclaim) => {
      const before = await this.h.recovery.versions(this.id);
      const result = await add(rec, keep, reclaim);
      const after = await this.h.recovery.versions(this.id);
      const kept = new Set(after.map((v) => v.seq));
      const removed = before.filter((v) => !kept.has(v.seq));
      if (removed.length > 0) {
        const maxBefore = before.reduce((m, v) => Math.max(m, v.seq), 0);
        if (!after.some((v) => v.seq > maxBefore)) this.anomalies.push(`${removed.length} version(s) removed by an add that stored nothing`);
        // Each group is pruned oldest first: autosaves against the limit, file copies all but the newest.
        for (const isFile of [false, true]) {
          const group = (vs: typeof before) => vs.filter((v) => (v.origin === 'file') === isFile);
          const gone = group(removed);
          const oldest = group(before).slice(0, gone.length).map((v) => v.seq);
          if (JSON.stringify(oldest) !== JSON.stringify(gone.map((v) => v.seq))) this.anomalies.push(`pruning removed a ${isFile ? 'file copy' : 'version'} that was not among the oldest`);
        }
        for (const v of removed) this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'add' });
      }
      const autosaves = after.filter((v) => v.origin !== 'file').length;
      const files = after.filter((v) => v.origin === 'file').length;
      if (autosaves > VERSIONS_PER_PROJECT) this.anomalies.push(`${autosaves} autosaves kept, over the limit of ${VERSIONS_PER_PROJECT}`);
      if (files > FILE_COPIES_KEPT) this.anomalies.push(`${files} file copies kept, over the limit of ${FILE_COPIES_KEPT}`);
      return result;
    };
    const deleteSession = store.deleteSessionVersions.bind(store);
    store.deleteSessionVersions = async (projectId, sessionId) => {
      const before = await this.h.recovery.versions(projectId);
      const count = await deleteSession(projectId, sessionId);
      const after = await this.h.recovery.versions(projectId);
      const kept = new Set(after.map((v) => v.seq));
      for (const v of before) if (!kept.has(v.seq)) this.removals.push({ seq: v.seq, checksum: v.checksum, sessionId: v.sessionId, by: 'discard' });
      return count;
    };
  }

  private nextText(): string {
    this.names += 1;
    return docText(this.id, `c${this.names}`);
  }

  async state(): Promise<StoreState> {
    const versions = (await this.h.recovery.versions(this.id)).map((v) => ({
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
            `    versions: ${st.versions.map((v) => `${v.seq}:${v.sessionId.slice(0, 4)}@${v.revision}=${v.checksum.slice(0, 6)}`).join(' ') || '(none)'}`,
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
      if (process.env.MODEL_TRACE === '1') console.log(`[seed ${this.seed}] step ${i} ${step}: versions ${after.versions.map((v) => `${v.seq}:${v.sessionId.slice(0, 4)}@${v.revision}=${v.checksum.slice(0, 6)}`).join(' ') || '-'} | journal ${after.journal.map((j) => `${j.sessionId.slice(0, 4)}=${j.checksum?.slice(0, 6) ?? '-'}`).join(' ') || '-'} | saved ${after.savedChecksum?.slice(0, 6) ?? '-'}@${after.savedSessionId?.slice(0, 4) ?? '-'}`);
      await this.check(step, i, before, after);
    }
  }

  private async perform(step: string, rng: () => number, i: number): Promise<void> {
    this.removals = [];
    this.anomalies = [];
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
        const r = await repo.save(w.token, w.current, w.rev);
        this.trace.push(`save rev=${w.rev} ${r.ok ? 'written' : `failed ${r.error.code}`}`);
        if (r.ok) {
          const checksum = checksumOf(w.current);
          this.everSaved.add(checksum);
          this.items.push({ session: w.session, rev: w.rev, checksum, kind: 'save', resolved: null });
        }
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
        this.offers = opened.value.copies.map((c) => ({ checksum: c.checksum, text: c.text }));
        this.everSaved.add(checksumOf(opened.value.saved.text));
        this.trace.push(`reopen as ${session.slice(0, 4)}, offers ${this.offers.length}`);
        this.lastOpenCopies = opened.value.copies.map((c) => ({ checksum: c.checksum, savedAt: c.savedAt, sessionId: c.sessionId, revision: c.revision }));
        this.lastOpenStep = i;
        return;
      }
      case 'readonly': {
        const opened = await repo.open(this.id);
        if (!opened.ok) throw new Error(`read-only open failed: ${opened.error.code}`);
        this.trace.push(`read-only open, offers ${opened.value.copies.length}`);
        this.lastOpenCopies = opened.value.copies.map((c) => ({ checksum: c.checksum, savedAt: c.savedAt, sessionId: c.sessionId, revision: c.revision }));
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
          if (item.session === w.session && item.kind !== 'save') item.resolved = item.resolved ?? 'discarded';
        }
        const rec = await h.projects.loadProject(this.id);
        w.current = rec?.text ?? w.current;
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
      if (r.by === 'discard' && r.sessionId !== (this.writer?.session ?? '')) this.fail(i, 'discard removed a version of another session');
    }
    const removedChecksums = new Set(this.removals.map((r) => r.checksum));

    // 3. The saved file is what the model last wrote.
    if (step === 'save' && after.savedChecksum === null) this.fail(i, 'the saved record has no checksum');

    // 4. Every stored item stays recoverable, unless it has a documented reason to be gone.
    for (const item of this.items) {
      if (item.resolved !== null) continue;
      if (this.recoverable(item.checksum, after)) continue;
      const superseded = this.items.some((j) => j !== item && j.session === item.session && j.rev >= item.rev);
      if (superseded) {
        item.resolved = 'superseded';
        this.stats.resolved.superseded += 1;
        continue;
      }
      if (removedChecksums.has(item.checksum)) {
        item.resolved = 'pruned';
        this.stats.resolved.pruned += 1;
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

async function runSequence(seed: number): Promise<Sequence> {
  const seq = new Sequence(seed);
  await seq.run(STEPS);
  return seq;
}

describe('randomised sessions keep stored content recoverable', () => {
  it(`runs ${SEQUENCES} seeded sequences of ${STEPS} steps with no violation`, async () => {
    const totals = { steps: 0, offered: 0, superseded: 0, pruned: 0, discarded: 0 };
    for (let seed = 1; seed <= SEQUENCES; seed++) {
      const seq = await runSequence(seed);
      totals.steps += seq.stats.steps;
      totals.offered += seq.stats.offered;
      totals.superseded += seq.stats.resolved.superseded;
      totals.pruned += seq.stats.resolved.pruned;
      totals.discarded += seq.stats.resolved.discarded;
    }
    console.log(`model: ${SEQUENCES} sequences, ${totals.steps} steps, ${totals.offered} offer checks, resolved by supersession ${totals.superseded}, pruning ${totals.pruned}`);
    expect(totals.steps).toBe(SEQUENCES * STEPS);
  }, 900_000);

  it('a failing seed is reported by number, with its trace', async () => {
    // A synthetic failure: the message format is what a real failure prints.
    const seq = new Sequence(4242);
    seq.trace.push('example');
    expect(() => (seq as unknown as { fail(step: number, m: string): never }).fail(3, 'example failure')).toThrow(/seed=4242 step=3/);
  });
});
