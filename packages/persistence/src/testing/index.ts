// Test doubles for @cad/persistence. Not part of the application bundle.
export { FakeClock } from './fake-clock';
export { MemoryWriterLocks, FaultyRecoveryStore, createMemoryRepository, type MemoryRepositoryHandle } from './memory';
export { MemoryRecoveryStore } from '../recovery-memory';
export { MemoryJournal } from '../journal';
