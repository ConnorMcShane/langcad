// In-memory RecoveryStore with the same rules as the IndexedDB one. Used by unit tests and by the
// testing entry point.
import { RECLAIM_KEEP, type AddResult, type DamagedRecord, type RecoveryStore, type VersionRecord } from './recovery-store';

export class MemoryRecoveryStore implements RecoveryStore {
  private versions: VersionRecord[] = [];
  private damagedCopies: DamagedRecord[] = [];

  async addVersion(rec: VersionRecord, keep: number, reclaim: boolean): Promise<AddResult> {
    // One synchronous step: check, add and prune cannot interleave with another call.
    const highest = await this.highestVersionRevision(rec.projectId);
    if (highest !== null && rec.revision <= highest) return { stored: false, pruned: 0 };
    const next = [...this.versions, { ...rec }];
    const mine = next.filter((v) => v.projectId === rec.projectId);
    const limit = reclaim ? RECLAIM_KEEP : keep;
    const drop = new Set(mine.slice(0, Math.max(0, mine.length - limit)));
    this.versions = next.filter((v) => !drop.has(v));
    return { stored: true, pruned: drop.size };
  }

  async versionsNewestFirst(projectId: string): Promise<VersionRecord[]> {
    return this.versions.filter((v) => v.projectId === projectId).reverse().map((v) => ({ ...v }));
  }

  async highestVersionRevision(projectId: string): Promise<number | null> {
    const list = this.versions.filter((v) => v.projectId === projectId);
    return list.length === 0 ? null : Math.max(...list.map((v) => v.revision));
  }

  async versionProjectIds(): Promise<string[]> {
    return [...new Set(this.versions.map((v) => v.projectId))];
  }

  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    if (this.damagedCopies.some((d) => d.projectId === rec.projectId && d.digest === rec.digest)) return false;
    this.damagedCopies.push({ ...rec });
    return true;
  }

  async damaged(projectId?: string): Promise<DamagedRecord[]> {
    return this.damagedCopies.filter((d) => projectId === undefined || d.projectId === projectId).map((d) => ({ ...d }));
  }

  async deleteVersions(projectId: string): Promise<void> {
    this.versions = this.versions.filter((v) => v.projectId !== projectId);
  }

  async close(): Promise<void> {}

  /** Test hook: changes the stored text of one version, as bit rot would. */
  tamper(projectId: string, revision: number, change: (text: string) => string): void {
    const hit = this.versions.find((v) => v.projectId === projectId && v.revision === revision);
    if (!hit) throw new Error(`no version ${revision} for ${projectId}`);
    const index = this.versions.indexOf(hit);
    this.versions[index] = { ...hit, text: change(hit.text) };
  }
}
