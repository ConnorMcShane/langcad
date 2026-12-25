// Turns the page's messages into the shared Message type (packages/ai) for one request. This is where the privacy rule
// (sharing.ts) and the model's abilities are enforced, so the store cannot send what this file leaves out. The newest
// messages are kept; older ones are dropped when the budget is spent. Failed replies are not sent back to the model.

import type { ContentPart, Message } from '@cad/ai';
import type { ChatMessage } from './model';
import type { ProviderChoice } from '../protocol/responses';
import { HISTORY_LIMITS } from './config';
import { mayBeSentTo } from './sharing-rule';
import { isCloud } from './config';

export interface HistoryLimits {
  maxMessages: number;
  maxTextChars: number;
  maxImageChars: number;
}

export interface HistoryScope {
  /** The provider the request goes to. A cloud provider receives only messages that may be sent to it. */
  provider: ProviderChoice;
  /** Whether the model reads images. false leaves every image out of the request. undefined means the backend decides. */
  imageInput: boolean | undefined;
}

export interface History {
  messages: Message[];
  /** Images in messages that may be sent, which were left out because the model cannot read them. */
  droppedImages: number;
  /** Why images were left out. 'unknown' means a cloud model whose image support is not listed yet. */
  droppedReason: 'cannot-read' | 'unknown' | undefined;
  /** The messages in this request, and how many of their images it carries. Share counts are computed from this. */
  sent: { id: string; images: number }[];
}

interface Item {
  id: string;
  role: 'user' | 'assistant';
  parts: ContentPart[];
  textChars: number;
  imageChars: number;
  images: number;
}

export function buildHistory(messages: readonly ChatMessage[], scope: HistoryScope, limits: HistoryLimits = HISTORY_LIMITS): History {
  const items: Item[] = [];
  let droppedImages = 0;
  // A cloud model whose list has not loaded has unknown image support, so its images are withheld, not guessed at.
  const withholdReason = scope.imageInput === false ? 'cannot-read' : scope.imageInput === undefined && isCloud(scope.provider) ? 'unknown' : undefined;
  // A reply that did not change the model is followed by that fact, else the model goes on as if its words were true.
  let unchanged: string | undefined;
  for (const m of messages) {
    if (m.role === 'assistant') unchanged = m.outcome?.startsWith('The model was not changed') ? m.outcome : undefined;
    if (m.role === 'assistant' && (m.status === 'failed' || m.status === 'streaming')) continue;
    if (!mayBeSentTo(scope.provider, m)) continue;
    const parts: ContentPart[] = [];
    let imageChars = 0;
    let images = 0;
    if (m.role === 'user') {
      if (withholdReason !== undefined) {
        droppedImages += m.images.length;
      } else {
        for (const img of m.images) {
          parts.push({ type: 'image', source: { kind: 'base64', mediaType: img.mediaType, data: img.base64 } });
          imageChars += img.base64.length;
          images += 1;
        }
      }
    }
    const said = m.text.trim();
    const text = m.role === 'user' && unchanged !== undefined && said !== '' ? `(From the app, about your last reply: ${unchanged})\n\n${said}` : said;
    if (m.role === 'user') unchanged = undefined;
    if (text !== '') parts.push({ type: 'text', text });
    if (parts.length === 0) continue;
    items.push({ id: m.id, role: m.role, parts, textChars: text.length, imageChars, images });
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
  const sent = kept.map((it) => ({ id: it.id, images: it.images }));
  const out: Message[] = [];
  for (const it of kept) {
    const last = out[out.length - 1];
    if (last && last.role === it.role) {
      (last.content as ContentPart[]).push(...it.parts);
    } else {
      out.push({ role: it.role, content: [...it.parts] } as Message);
    }
  }
  return { messages: out, droppedImages, droppedReason: droppedImages > 0 ? withholdReason : undefined, sent };
}
