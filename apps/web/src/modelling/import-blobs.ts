// The file store as the modelling layer sees it (P7-04): bytes in, a SHA-256 out, and the bytes back by hash. The
// project layer supplies it, backed by the repository's store (which needs the writer's token). Headless.

/** One file to import: its name, its format, the units its coordinates are in (STL only asks), and its bytes. */
export interface ImportInput {
  readonly fileName: string;
  readonly format: 'step' | 'stl' | '3mf';
  readonly units: 'mm' | 'cm' | 'm' | 'in';
  readonly bytes: Uint8Array;
}

/** One DXF or SVG file to import as a sketch (P8-05): its name, and its bytes. The format is read from the name. */
export interface SketchFileInput {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export interface ImportBlobStore {
  /** Keeps the bytes once and returns their SHA-256. Throws, with a message in words, when they cannot be kept. */
  store(bytes: Uint8Array): Promise<string>;
  /** The bytes stored under this hash, or undefined. */
  read(sha256: string): Promise<Uint8Array | undefined>;
}
