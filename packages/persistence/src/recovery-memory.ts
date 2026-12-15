// In-memory RecoveryStore with the same rules as the IndexedDB one. Used by unit tests and by the
// testing entry point.
import { decideAdd, duplicateOf, removedCopy, revisionAfterDuplicate, versionsToPrune, type AddResult, type DamagedRecord, type PruneResult, type PrunePolicy, type RecoveryStore, type StoredVersion, type VersionRecord } from './recovery-store';

export class MemoryRecoveryStore implements RecoveryStore {
  private all: StoredVersion[] = [];
  private nextSeq = 1;
  private damagedCopies: DamagedRecord[] = [];

  async addVersion(rec: VersionRecord, policy: PrunePolicy): Promise<AddResult> {
    // One synchronous step: check, add and prune cannot interleave with another call.
    const mine = this.all.filter((v) => v.projectId === rec.projectId);
    const dup = duplicateOf(mine, rec);
    if (dup) {
      const bump = revisionAfterDuplicate(dup, rec);
      const row = this.all.find((v) => v.seq === dup.seq);
      if (bump && row) Object.assign(row, bump);
      return { stored: false, reason: 'duplicate' };
    }
    const decision = decideAdd(mine, rec);
    if (decision !== 'add') return { stored: false, reason: decision };
    const seq = this.nextSeq++;
    this.all.push({ ...rec, seq });
    const plan = versionsToPrune(
      this.all.filter((v) => v.projectId === rec.projectId),
      policy,
      seq,
    );
    const drop = new Set(plan.seqs);
    this.all = this.all.filter((v) => !drop.has(v.seq));
    return { stored: true, pruned: drop.size, removedOthers: plan.removedOthers.map(removedCopy), removedOthersReason: plan.removedOthersReason };
  }

  async prune(projectId: string, policy: PrunePolicy): Promise<PruneResult> {
    const plan = versionsToPrune(
      this.all.filter((v) => v.projectId === projectId),
      policy,
    );
    const drop = new Set(plan.seqs);
    this.all = this.all.filter((v) => !drop.has(v.seq));
    return { pruned: drop.size, removedOthers: plan.removedOthers.map(removedCopy), removedOthersReason: plan.removedOthersReason };
  }

  async deleteVersion(projectId: string, seq: number): Promise<boolean> {
    const before = this.all.length;
    this.all = this.all.filter((v) => !(v.projectId === projectId && v.seq === seq));
    return this.all.length < before;
  }

  async versions(projectId: string): Promise<StoredVersion[]> {
    return this.all
      .filter((v) => v.projectId === projectId)
      .sort((a, b) => a.seq - b.seq)
      .map((v) => ({ ...v }));
  }

  async versionProjectIds(): Promise<string[]> {
    return [...new Set(this.all.map((v) => v.projectId))];
  }

  async deleteSessionVersions(projectId: string, sessionId: string): Promise<number> {
    const before = this.all.length;
    // File copies are history of the saved file, not this session's unsaved work: they stay.
    this.all = this.all.filter((v) => !(v.projectId === projectId && v.sessionId === sessionId && v.origin !== 'file'));
    return before - this.all.length;
  }

  async deleteVersions(projectId: string): Promise<void> {
    this.all = this.all.filter((v) => v.projectId !== projectId);
  }

  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    if (this.damagedCopies.some((d) => d.projectId === rec.projectId && d.digest === rec.digest)) return false;
    this.damagedCopies.push({ ...rec });
    return true;
  }

  async damaged(projectId?: string): Promise<DamagedRecord[]> {
    return this.damagedCopies.filter((d) => projectId === undefined || d.projectId === projectId).map((d) => ({ ...d }));
  }

  async close(): Promise<void> {}

  /** Test hook: changes the stored text of one version, as bit rot would. Keeps its checksum. */
  tamper(projectId: string, seq: number, change: (text: string) => string): void {
    const hit = this.all.find((v) => v.projectId === projectId && v.seq === seq);
    if (!hit) throw new Error(`no version ${seq} for ${projectId}`);
    this.all = this.all.map((v) => (v === hit ? { ...v, text: change(v.text) } : v));
  }
}
