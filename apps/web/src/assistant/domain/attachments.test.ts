import { describe, expect, it } from 'vitest';
import { bytesToBase64, IMAGE_LIMITS, readImageFile, roomFor, sniffImageType } from './attachments';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function source(name: string, bytes: Uint8Array, size = bytes.length) {
  return { name, size, arrayBuffer: async () => bytes.slice().buffer };
}

describe('sniffImageType', () => {
  it('recognises the four accepted formats by their first bytes', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(JPG)).toBe('image/jpeg');
    expect(sniffImageType(GIF)).toBe('image/gif');
    expect(sniffImageType(WEBP)).toBe('image/webp');
  });

  it('refuses SVG, text and a RIFF file that is not WebP', () => {
    expect(sniffImageType(new TextEncoder().encode('<svg onload="x"></svg>'))).toBeUndefined();
    expect(sniffImageType(new TextEncoder().encode('plain text'))).toBeUndefined();
    expect(sniffImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBeUndefined();
    expect(sniffImageType(new Uint8Array(0))).toBeUndefined();
  });
});

describe('bytesToBase64', () => {
  it('matches the standard encoding, including for large arrays', () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 251);
    expect(bytesToBase64(new Uint8Array([72, 105]))).toBe('SGk=');
    expect(Buffer.from(bytesToBase64(big), 'base64')).toEqual(Buffer.from(big));
  });
});

describe('readImageFile', () => {
  it('returns an attached image with base64 data and a data-URL preview', async () => {
    const r = await readImageFile(source('part.png', PNG), 'img-1');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.image).toMatchObject({ id: 'img-1', name: 'part.png', mediaType: 'image/png', bytes: PNG.length });
    expect(r.image.previewUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(r.image.base64).toBe(bytesToBase64(PNG));
  });

  it('trusts the bytes, not the file name', async () => {
    const r = await readImageFile(source('photo.jpg', PNG), 'x');
    expect(r.ok && r.image.mediaType).toBe('image/png');
    const bad = await readImageFile(source('photo.png', new TextEncoder().encode('<html>')), 'x');
    expect(bad).toEqual({ ok: false, reason: 'photo.png is not a PNG, JPEG, WebP or GIF image, or a PDF.' });
  });

  it('refuses files over the size limit before reading them', async () => {
    let read = false;
    const big = { name: 'huge.png', size: IMAGE_LIMITS.maxBytes + 1, arrayBuffer: async () => ((read = true), new ArrayBuffer(0)) };
    const r = await readImageFile(big, 'x');
    expect(r.ok).toBe(false);
    expect(read).toBe(false);
    if (!r.ok) expect(r.reason).toContain('4.0 MB or smaller');
  });

  it('checks the real length too, in case the declared size lies', async () => {
    const lying = { name: 'lie.png', size: 10, arrayBuffer: async () => new Uint8Array(IMAGE_LIMITS.maxBytes + 1).buffer };
    const r = await readImageFile(lying, 'x');
    expect(r.ok).toBe(false);
  });
});

describe('roomFor', () => {
  it('allows images until the per-message count or the conversation total is reached', () => {
    expect(roomFor({ count: 0, conversationBytes: 0 }, 1000)).toBeUndefined();
    expect(roomFor({ count: IMAGE_LIMITS.maxPerMessage, conversationBytes: 0 }, 1)).toContain('up to 4 images');
    expect(roomFor({ count: 1, conversationBytes: IMAGE_LIMITS.maxBytesPerConversation - 10 }, 11)).toContain('8.0 MB');
    expect(roomFor({ count: 1, conversationBytes: IMAGE_LIMITS.maxBytesPerConversation - 10 }, 10)).toBeUndefined();
  });
});
