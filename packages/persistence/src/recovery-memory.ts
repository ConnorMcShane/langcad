// In-memory RecoveryStore with the same rules as the IndexedDB one. Used by unit tests and by the
// testing entry point.
import { decideAdd, RECLAIM_KEEP, seqsToPrune, type AddResult, type DamagedRecord, type RecoveryStore, type StoredVersion, type VersionRecord } from './recovery-store';

export class MemoryRecoveryStore implements RecoveryStore {
  private all: StoredVersion[] = [];
  private nextSeq = 1;
  private damagedCopies: DamagedRecord[] = [];

  async addVersion(rec: VersionRecord, keep: number, reclaim: boolean): Promise<AddResult> {
    // One synchronous step: check, add and prune cannot interleave with another call.
    const mine = this.all.filter((v) => v.projectId === rec.projectId);
    const decision = decideAdd(mine, rec);
    if (decision !== 'add') return { stored: false, reason: decision };
    this.all.push({ ...rec, seq: this.nextSeq++ });
    const drop = new Set(seqsToPrune(this.all.filter((v) => v.projectId === rec.projectId), reclaim ? RECLAIM_KEEP : keep));
    this.all = this.all.filter((v) => !drop.has(v.seq));
    return { stored: true, pruned: drop.size };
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
    this.all = this.all.filter((v) => !(v.projectId === projectId && v.sessionId === sessionId));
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
