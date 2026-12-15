import { serializeProject, type ModelDocument } from '@cad/document';
import type { DocumentSource } from '../src/autosave';
import type { RecoveryStore, StoredVersion } from '../src/recovery-store';
import { emptyDocument } from '../src/repository';

/** Lets pending promise continuations run. Real timers, so it never depends on the fake clock. */
export async function settle(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A DocumentSource whose content is a string, with the same revision rules as DocumentStore. */
export class FakeSource implements DocumentSource {
  revision = 0;
  content = 'v0';
  private readonly listeners = new Set<() => void>();

  change(content: string): void {
    this.content = content;
    this.revision++;
    for (const l of [...this.listeners]) l();
  }

  serialize(savedAt: string): string {
    return JSON.stringify({ savedAt, content: this.content, revision: this.revision });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/**
 * A DocumentSource that serialises a real project envelope: the model's name is the content. Use it
 * wherever the text goes to the repository, because the repository only accepts valid projects.
 */
export class ProjectSource extends FakeSource {
  /** When set, serialize returns this instead, to simulate a document that cannot be written. */
  raw: string | null = null;

  constructor(private readonly projectId: string) {
    super();
  }

  override serialize(savedAt: string): string {
    if (this.raw !== null) return this.raw;
    return serializeProject({ ...emptyDocument(this.projectId, this.content), name: this.content }, savedAt);
  }
}

/** A project envelope text for an empty model with the given id and name. */
export function docText(id: string, name: string, savedAt = '2026-01-01T00:00:00.000Z'): string {
  return serializeProject(emptyDocument(id, name), savedAt);
}

/** The same document with a different name, as a user edit would produce. */
export function docWith(doc: ModelDocument, name: string): ModelDocument {
  return { ...doc, name };
}

import type { ProjectSession } from '../src/session';
import { ProjectSession as Session } from '../src/session';
import { MemoryWriterLocks, type MemoryRepositoryHandle } from '../src/testing';
import type { WriteToken } from '../src/token';

/** Opens a writer session on a project in a fresh lock space, and returns its write token. */
export async function writerFor(h: MemoryRepositoryHandle, projectId: string, clock?: import('../src/clock').Clock): Promise<{ session: ProjectSession; token: WriteToken }> {
  const { FakeClock } = await import('../src/testing');
  const s = await Session.open({ repository: h.repository, projectId, locks: new MemoryWriterLocks(), clock: clock ?? new FakeClock() });
  if (!s.ok || s.value.writeToken === null) throw new Error('expected a writer session');
  return { session: s.value, token: s.value.writeToken };
}

/** The autosaved versions of a project, oldest first. File copies (replaced saved content) are left out. */
export async function autosaves(h: { recovery: RecoveryStore }, projectId: string): Promise<StoredVersion[]> {
  return (await h.recovery.versions(projectId)).filter((v) => v.origin !== 'file');
}
