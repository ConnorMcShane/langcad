// The journal: a synchronous copy of unsaved edits in localStorage, one slot per writer session and
// project. A page that is leaving writes its own slot synchronously (pagehide, beforeunload, or a
// failed close), because IndexedDB cannot finish in a page being torn down.
//
// Slots are keyed by (projectId, sessionId), so an entry left by a dead session never blocks or
// replaces the entry of a live one. A session replaces only its own slot, and only with its own
// newer entry (same session, higher revision). Nothing else writes to or clears another session's slot
// except the repository, which clears a slot only when its checksum is stored elsewhere, or when the
// user discards it, or when a newer entry of the same session supersedes it.

import { STORAGE_PREFIX } from '@cad/config';
import { utf8ByteLength } from './bytes';

export interface JournalEntry {
  readonly projectId: string;
  readonly sessionId: string;
  /** Revision within the session. Orders work only inside one session. */
  readonly revision: number;
  /** Checksum of the document, as recorded in the project envelope. */
  readonly checksum: string;
  readonly savedAt: string;
  /** A complete project envelope. */
  readonly text: string;
}

export type JournalSlot = { readonly kind: 'none' } | { readonly kind: 'entry'; readonly entry: JournalEntry } | { readonly kind: 'unreadable'; readonly raw: string };

/**
 * 'written' and 'kept' both leave an entry at least as new as the edits, for this session. The others do not:
 *   'too-large'    the entry is over the size limit (JOURNAL_MAX_BYTES). Storage has room; the document is too big.
 *   'storage-full' localStorage is full or refused the write (quota, or access denied).
 *   'refused'      the slot holds an unreadable entry, or the token or input is not valid.
 *   'unsupported'  the browser has no localStorage.
 *   'nothing'      there are no unsaved edits.
 */
export type JournalWrite = 'written' | 'kept' | 'too-large' | 'storage-full' | 'refused' | 'unsupported' | 'nothing';

export interface JournalListing {
  readonly projectId: string;
  readonly sessionId: string;
  readonly slot: JournalSlot;
  /** Size of the stored text, in UTF-8 bytes. */
  readonly bytes: number;
}

export interface JournalStore {
  read(projectId: string, sessionId: string): JournalSlot;
  /** Only replaces the same session's slot, and only with a newer entry. */
  write(entry: JournalEntry): 'written' | 'kept' | 'too-large' | 'storage-full' | 'refused';
  clear(projectId: string, sessionId: string): void;
  /** Every slot in the store, readable or not. */
  list(): JournalListing[];
}

/** Largest journal entry, in UTF-8 bytes. Leaves room in localStorage's roughly 5 MB for other slots. */
export const JOURNAL_MAX_BYTES = 1024 * 1024;

export interface SlotStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Every key in the storage, for listing slots. Storage without it lists nothing. */
  keys?(): string[];
}

const FORMAT = 'sketch-studio.journal';

function parseSlot(projectId: string, sessionId: string, raw: string): JournalSlot {
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (
      v.format === FORMAT &&
      v.projectId === projectId &&
      v.sessionId === sessionId &&
      typeof v.revision === 'number' &&
      typeof v.checksum === 'string' &&
      typeof v.savedAt === 'string' &&
      typeof v.text === 'string'
    ) {
      return { kind: 'entry', entry: { projectId, sessionId, revision: v.revision, checksum: v.checksum, savedAt: v.savedAt, text: v.text } };
    }
  } catch {
    // fall through: an unreadable slot is reported, not treated as empty
  }
  return { kind: 'unreadable', raw };
}

/** Journal over any key-value storage with the localStorage interface. `base` is the key prefix. */
export class StorageJournal implements JournalStore {
  constructor(
    private readonly storage: SlotStorage,
    private readonly base: string,
    private readonly maxBytes: number = JOURNAL_MAX_BYTES,
  ) {}

  private keyOf(projectId: string, sessionId: string): string {
    return `${this.base}${projectId}.${sessionId}`;
  }

  read(projectId: string, sessionId: string): JournalSlot {
    const raw = this.storage.getItem(this.keyOf(projectId, sessionId));
    return raw === null ? { kind: 'none' } : parseSlot(projectId, sessionId, raw);
  }

  write(entry: JournalEntry): 'written' | 'kept' | 'too-large' | 'storage-full' | 'refused' {
    const current = this.read(entry.projectId, entry.sessionId);
    if (current.kind === 'unreadable') return 'refused';
    if (current.kind === 'entry' && current.entry.revision >= entry.revision) return 'kept';
    const raw = JSON.stringify({
      format: FORMAT,
      projectId: entry.projectId,
      sessionId: entry.sessionId,
      revision: entry.revision,
      checksum: entry.checksum,
      savedAt: entry.savedAt,
      text: entry.text,
    });
    if (utf8ByteLength(raw) > this.maxBytes) return 'too-large';
    try {
      this.storage.setItem(this.keyOf(entry.projectId, entry.sessionId), raw);
      return 'written';
    } catch {
      // Quota or refusal. Nothing was written, so the older slot content is intact.
      return 'storage-full';
    }
  }

  clear(projectId: string, sessionId: string): void {
    this.storage.removeItem(this.keyOf(projectId, sessionId));
  }

  list(): JournalListing[] {
    const out: JournalListing[] = [];
    for (const key of this.storage.keys?.() ?? []) {
      if (!key.startsWith(this.base)) continue;
      const rest = key.slice(this.base.length);
      const cut = rest.lastIndexOf('.');
      if (cut <= 0) continue;
      const projectId = rest.slice(0, cut);
      const sessionId = rest.slice(cut + 1);
      const raw = this.storage.getItem(key);
      if (raw === null) continue;
      out.push({ projectId, sessionId, slot: parseSlot(projectId, sessionId, raw), bytes: utf8ByteLength(raw) });
    }
    return out;
  }

  /** Test hook: writes a raw slot, possibly corrupt. */
  writeRaw(projectId: string, sessionId: string, raw: string): void {
    this.storage.setItem(this.keyOf(projectId, sessionId), raw);
  }
}

/** The journal in localStorage, or null when the browser has none (or it throws on access). */
export function localStorageJournal(storage?: SlotStorage): JournalStore | null {
  const target = storage ?? safeLocalStorage();
  if (!target) return null;
  return new StorageJournal(target, `${STORAGE_PREFIX}.journal.`);
}

function safeLocalStorage(): SlotStorage | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (!ls) return null;
    return {
      getItem: (k) => ls.getItem(k),
      setItem: (k, v) => ls.setItem(k, v),
      removeItem: (k) => ls.removeItem(k),
      keys: () => Array.from({ length: ls.length }, (_, i) => ls.key(i)).filter((k): k is string => k !== null),
    };
  } catch {
    return null;
  }
}

/** An in-memory journal with the same rules. For tests and for browsers that have no localStorage. */
export class MemoryJournal extends StorageJournal {
  constructor(opts: { maxBytes?: number } = {}) {
    const cells = new Map<string, string>();
    super(
      {
        getItem: (k) => cells.get(k) ?? null,
        setItem: (k, v) => void cells.set(k, v),
        removeItem: (k) => void cells.delete(k),
        keys: () => [...cells.keys()],
      },
      'memory.journal.',
      opts.maxBytes,
    );
  }
}
