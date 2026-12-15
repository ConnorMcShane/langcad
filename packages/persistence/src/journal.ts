// The journal: a synchronous copy of unsaved edits, kept in localStorage, one slot per project.
//
// IndexedDB writes cannot finish once a page is being torn down, so the page writes the journal
// with a synchronous call when it is leaving (pagehide, beforeunload). On the next open by the
// writer, a journal newer than everything stored is moved into recovery, then cleared.
//
// Rules:
//   - A journal write never replaces a newer entry, and never replaces an unreadable slot. That slot
//     is kept as a damaged copy when the project is opened by its writer.
//   - An entry above JOURNAL_MAX_BYTES, or one that localStorage refuses, is reported as 'too-large',
//     so the UI can warn before the tab closes.

import { STORAGE_PREFIX } from '@cad/config';
import { utf8ByteLength } from './bytes';

export interface JournalEntry {
  readonly projectId: string;
  /** Effective revision, the same numbering as autosaves. */
  readonly revision: number;
  /** Checksum of the document, as recorded in the project envelope. */
  readonly checksum: string;
  readonly savedAt: string;
  /** A complete project envelope, as the repository would store it. */
  readonly text: string;
}

export type JournalSlot = { readonly kind: 'none' } | { readonly kind: 'entry'; readonly entry: JournalEntry } | { readonly kind: 'unreadable'; readonly raw: string };

/** 'written' and 'kept' both leave a journal entry at least as new as the edits. Others do not. */
export type JournalWrite = 'written' | 'kept' | 'too-large' | 'refused' | 'unsupported' | 'nothing';

export interface JournalStore {
  read(projectId: string): JournalSlot;
  /** Never replaces a newer entry, and never replaces an unreadable slot. */
  write(entry: JournalEntry): 'written' | 'kept' | 'too-large' | 'refused';
  clear(projectId: string): void;
}

/** Largest journal entry, in UTF-8 bytes. Leaves room in localStorage's roughly 5 MB for other slots. */
export const JOURNAL_MAX_BYTES = 1024 * 1024;

export interface SlotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const FORMAT = 'sketch-studio.journal';

function parseSlot(projectId: string, raw: string): JournalSlot {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (
      v.format === FORMAT &&
      v.projectId === projectId &&
      typeof v.revision === 'number' &&
      typeof v.checksum === 'string' &&
      typeof v.savedAt === 'string' &&
      typeof v.text === 'string'
    ) {
      return { kind: 'entry', entry: { projectId, revision: v.revision, checksum: v.checksum, savedAt: v.savedAt, text: v.text } };
    }
  } catch {
    // fall through: an unreadable slot is reported, not treated as empty
  }
  return { kind: 'unreadable', raw };
}

/** Journal over any key-value storage with the localStorage interface. */
export class StorageJournal implements JournalStore {
  constructor(
    private readonly storage: SlotStorage,
    private readonly keyOf: (projectId: string) => string,
    private readonly maxBytes: number = JOURNAL_MAX_BYTES,
  ) {}

  read(projectId: string): JournalSlot {
    const raw = this.storage.getItem(this.keyOf(projectId));
    return raw === null ? { kind: 'none' } : parseSlot(projectId, raw);
  }

  write(entry: JournalEntry): 'written' | 'kept' | 'too-large' | 'refused' {
    const current = this.read(entry.projectId);
    if (current.kind === 'unreadable') return 'refused';
    if (current.kind === 'entry' && current.entry.revision >= entry.revision) return 'kept';
    const raw = JSON.stringify({ format: FORMAT, projectId: entry.projectId, revision: entry.revision, checksum: entry.checksum, savedAt: entry.savedAt, text: entry.text });
    if (utf8ByteLength(raw) > this.maxBytes) return 'too-large';
    try {
      this.storage.setItem(this.keyOf(entry.projectId), raw);
      return 'written';
    } catch {
      return 'too-large';
    }
  }

  clear(projectId: string): void {
    this.storage.removeItem(this.keyOf(projectId));
  }
}

/** The journal in localStorage, or null when the browser has none (or it throws on access). */
export function localStorageJournal(storage?: SlotStorage): JournalStore | null {
  const target = storage ?? safeLocalStorage();
  if (!target) return null;
  return new StorageJournal(target, (id) => `${STORAGE_PREFIX}.journal.${id}`);
}

function safeLocalStorage(): SlotStorage | null {
  try {
    const ls = (globalThis as { localStorage?: SlotStorage }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

/** An in-memory journal with the same rules. For tests and for browsers that have no localStorage. */
export class MemoryJournal extends StorageJournal {
  private readonly cells: Map<string, string>;

  constructor(opts: { maxBytes?: number } = {}) {
    const cells = new Map<string, string>();
    super(
      {
        getItem: (k) => cells.get(k) ?? null,
        setItem: (k, v) => void cells.set(k, v),
        removeItem: (k) => void cells.delete(k),
      },
      (id) => `memory.journal.${id}`,
      opts.maxBytes,
    );
    this.cells = cells;
  }

  /** Test hook: writes a raw, possibly corrupt, slot. */
  writeRaw(projectId: string, raw: string): void {
    this.cells.set(`memory.journal.${projectId}`, raw);
  }
}
