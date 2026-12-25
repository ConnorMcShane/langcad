// Image attachments: checked by their first bytes, not by the file name or the browser's guess at the type.
// Limits keep one request well inside the backend's body limit.

import type { AttachedImage, ImageMediaType } from './model';

export const IMAGE_LIMITS = {
  maxBytes: 4 * 1024 * 1024,
  maxPerMessage: 4,
  maxBytesPerConversation: 8 * 1024 * 1024,
} as const;

/** The file types the backend accepts (ImageMediaType in packages/ai). SVG is refused: it is code, not a picture. */
export function sniffImageType(head: Uint8Array): ImageMediaType | undefined {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return undefined;
}

/** A PDF is not sent: chosen pages of it go along as pictures. */
export const PDF_LIMITS = {
  maxBytes: 60 * 1024 * 1024,
  /** Pixels along the longer side of a page: enough to read the small figures on a drawing. */
  pagePixels: 2000,
  previewPixels: 260,
} as const;

export function isPdf(file: { name: string; type?: string }): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

const CHUNK = 0x8000;

/** Standard base64. Works on large arrays without exceeding the argument limit of String.fromCharCode. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The part of a File this module reads. A browser File, or a test double, both fit. */
export interface ImageSourceLike {
  name: string;
  size: number;
  type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** A read image. The store adds the provider it was attached under. */
export type ImageReadResult = { ok: true; image: Omit<AttachedImage, 'origin'> } | { ok: false; reason: string };

export async function readImageFile(file: ImageSourceLike, id: string): Promise<ImageReadResult> {
  if (file.size > IMAGE_LIMITS.maxBytes) {
    return { ok: false, reason: `${file.name} is ${formatMegabytes(file.size)}. Images must be ${formatMegabytes(IMAGE_LIMITS.maxBytes)} or smaller.` };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > IMAGE_LIMITS.maxBytes) {
    return { ok: false, reason: `${file.name} is larger than ${formatMegabytes(IMAGE_LIMITS.maxBytes)}.` };
  }
  const mediaType = sniffImageType(bytes);
  if (!mediaType) return { ok: false, reason: `${file.name} is not a PNG, JPEG, WebP or GIF image, or a PDF.` };
  const base64 = bytesToBase64(bytes);
  return {
    ok: true,
    image: {
      id,
      name: file.name,
      mediaType,
      bytes: bytes.length,
      base64,
      previewUrl: `data:${mediaType};base64,${base64}`,
    },
  };
}

/** Returns the reason a new image does not fit, or undefined when it does. */
export function roomFor(current: { count: number; conversationBytes: number }, incomingBytes: number): string | undefined {
  if (current.count >= IMAGE_LIMITS.maxPerMessage) {
    return `A message can hold up to ${IMAGE_LIMITS.maxPerMessage} images.`;
  }
  if (current.conversationBytes + incomingBytes > IMAGE_LIMITS.maxBytesPerConversation) {
    return `Images in one conversation are limited to ${formatMegabytes(IMAGE_LIMITS.maxBytesPerConversation)}. Clear the conversation to attach more.`;
  }
  return undefined;
}
