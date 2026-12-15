// In-memory RecoveryStore with the same rules as the IndexedDB one. Used by unit tests and by the
// testing entry point.
import type { DamagedRecord, ProjectMeta, RecoveryStore, VersionRecord } from './recovery-store';

export class MemoryRecoveryStore implements RecoveryStore {
  private versions: VersionRecord[] = [];
  private damagedCopies: DamagedRecord[] = [];
  private metas = new Map<string, ProjectMeta>();

  async addVersion(rec: VersionRecord, keep: number): Promise<boolean> {
    const highest = await this.highestVersionRevision(rec.projectId);
    if (highest !== null && rec.revision <= highest) return false;
    this.versions.push({ ...rec });
    await this.pruneVersions(rec.projectId, keep);
    return true;
  }

  async versionsNewestFirst(projectId: string): Promise<VersionRecord[]> {
    return this.versions.filter((v) => v.projectId === projectId).reverse().map((v) => ({ ...v }));
  }

  async highestVersionRevision(projectId: string): Promise<number | null> {
    const list = this.versions.filter((v) => v.projectId === projectId);
    return list.length === 0 ? null : Math.max(...list.map((v) => v.revision));
  }

  async pruneVersions(projectId: string, keep: number): Promise<number> {
    const mine = this.versions.filter((v) => v.projectId === projectId);
    const drop = new Set(mine.slice(0, Math.max(0, mine.length - keep)));
    this.versions = this.versions.filter((v) => !drop.has(v));
    return drop.size;
  }

  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    if (this.damagedCopies.some((d) => d.projectId === rec.projectId && d.digest === rec.digest)) return false;
    this.damagedCopies.push({ ...rec });
    return true;
  }

  async damaged(projectId?: string): Promise<DamagedRecord[]> {
    return this.damagedCopies.filter((d) => projectId === undefined || d.projectId === projectId).map((d) => ({ ...d }));
  }

  async getMeta(projectId: string): Promise<ProjectMeta | undefined> {
    const m = this.metas.get(projectId);
    return m ? { ...m } : undefined;
  }

  async setMeta(meta: ProjectMeta): Promise<void> {
    this.metas.set(meta.projectId, { ...meta });
  }

  async deleteProject(projectId: string): Promise<void> {
    this.versions = this.versions.filter((v) => v.projectId !== projectId);
    this.metas.delete(projectId);
  }

  async close(): Promise<void> {}
}
