/**
 * Limits for imported files. They are the untrusted-input rules of P7-04: a file can be any size and hold anything, so
 * every read is bounded before work is done. Messages built from these are plain words for the user.
 */

/** Largest file that can be imported, in bytes. Matches the limit of one blob and of an exported project's blobs section. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/**
 * Largest mesh (STL or 3MF, all objects together) that is read into a solid. Sewing 100,000 triangles takes about 10 s on
 * the measured machine (docs/notes/RESEARCH/R6_SWEEP_LOFT_THREAD_IMPORT.md, section 6c), so a larger mesh is refused rather than
 * left to run for minutes in the worker.
 */
export const MAX_MESH_TRIANGLES = 100_000;

/** Largest ZIP entry that is read, after decompression. */
export const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

/** Largest total of decompressed bytes read from one ZIP package. */
export const MAX_ZIP_TOTAL_BYTES = 96 * 1024 * 1024;

/** Most entries (files) a ZIP package may list. */
export const MAX_ZIP_ENTRIES = 256;

/** Most decompressed bytes allowed per compressed byte. Real XML packages are around 10 to 1; a bomb is far beyond this. */
export const MAX_ZIP_RATIO = 200;

/** Deepest XML element nesting accepted. A 3MF model needs about 5. */
export const MAX_XML_DEPTH = 32;

/** Most XML elements read from one document. */
export const MAX_XML_ELEMENTS = 2_500_000;

/** Most components an object may refer to in one chain (an object made of objects made of objects). */
export const MAX_COMPONENT_DEPTH = 8;

export function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function triangleCountSentence(triangles: number): string {
  return `${triangles.toLocaleString('en-GB')} triangles`;
}
