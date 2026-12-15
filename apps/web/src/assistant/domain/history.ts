// Turns the page's messages into the shared Message type (packages/ai) for one request. The newest messages are kept;
// older ones are dropped when the budget is spent. Failed replies are not sent back to the model.

import type { ContentPart, Message } from '@cad/ai';
import type { ChatMessage } from './model';
import { HISTORY_LIMITS } from './config';

export interface HistoryLimits {
  maxMessages: number;
  maxTextChars: number;
  maxImageChars: number;
}

interface Item {
  role: 'user' | 'assistant';
  parts: ContentPart[];
  textChars: number;
  imageChars: number;
}

export function buildHistory(messages: readonly ChatMessage[], limits: HistoryLimits = HISTORY_LIMITS): Message[] {
  const items: Item[] = [];
  for (const m of messages) {
    if (m.role === 'assistant' && (m.status === 'failed' || m.status === 'streaming')) continue;
    const parts: ContentPart[] = [];
    let imageChars = 0;
    if (m.role === 'user') {
      for (const img of m.images) {
        parts.push({ type: 'image', source: { kind: 'base64', mediaType: img.mediaType, data: img.base64 } });
        imageChars += img.base64.length;
      }
    }
    const text = m.text.trim();
    if (text !== '') parts.push({ type: 'text', text });
    if (parts.length === 0) continue;
    items.push({ role: m.role, parts, textChars: text.length, imageChars });
  }

  // Walk back from the newest message and keep what fits. The newest message is always kept.
  let start = items.length;
  let textChars = 0;
  let imageChars = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    const kept = items.length - i;
    if (kept > limits.maxMessages) break;
    if (kept > 1 && (textChars + it.textChars > limits.maxTextChars || imageChars + it.imageChars > limits.maxImageChars)) break;
    textChars += it.textChars;
    imageChars += it.imageChars;
    start = i;
  }

  // A conversation sent to a model opens with the user, and consecutive turns of one role are merged.
  const kept = items.slice(start);
  while (kept.length > 0 && kept[0]?.role !== 'user') kept.shift();
  const out: Message[] = [];
  for (const it of kept) {
    const last = out[out.length - 1];
    if (last && last.role === it.role) {
      (last.content as ContentPart[]).push(...it.parts);
    } else {
      out.push({ role: it.role, content: [...it.parts] } as Message);
    }
  }
  return out;
}
