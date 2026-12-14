export interface Disposable {
  dispose(): void;
}

/**
 * Collects every GPU-backed object a viewport allocates (geometries, materials,
 * textures, render targets) so that one call releases them all. Disposing an
 * object twice is harmless, so callers do not need to track ownership precisely.
 */
export class ResourceTracker {
  private items = new Set<Disposable>();

  track<T extends Disposable>(item: T): T {
    this.items.add(item);
    return item;
  }

  get size(): number {
    return this.items.size;
  }

  disposeAll(): void {
    for (const item of this.items) {
      item.dispose();
    }
    this.items.clear();
  }
}
