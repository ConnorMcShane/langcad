// What a cloud request would carry, and what the user is asked about before it leaves. Every count is computed from
// buildHistory, the same function that builds the request, so the number shown is the number sent.

import type { ProviderChoice } from '../protocol/responses';
import { CLOUD_PROVIDERS, HISTORY_LIMITS, isCloud } from './config';
import { buildHistory } from './history';
import type { ChatMessage } from './model';
import { mayBeSentTo } from './sharing-rule';

export { mayBeSentTo };

export interface ShareCount {
  messages: number;
  images: number;
}

export interface ShareView {
  /** Earlier messages that a request to this provider would carry if the user included them, and are not carried now. */
  held: ShareCount;
  /** Earlier messages the user included for this provider, which the request carries now. */
  included: ShareCount;
}

const NONE: ShareView = { held: { messages: 0, images: 0 }, included: { messages: 0, images: 0 } };

/**
 * The counts shown next to the cloud note. imageInput is the model's image support: true, false, or undefined when the
 * model list has not loaded (undefined images are withheld for a cloud model).
 */
export function shareView(provider: ProviderChoice, messages: readonly ChatMessage[], imageInput: boolean | undefined): ShareView {
  if (!isCloud(provider)) return NONE;
  const scope = { provider, imageInput };
  const now = buildHistory(messages, scope, HISTORY_LIMITS);
  const withAll = messages.map((m) => (m.origin === provider ? m : { ...m, sharedWith: provider }));
  const later = buildHistory(withAll, scope, HISTORY_LIMITS);

  const nowIds = new Set(now.sent.map((s) => s.id));
  const byId = new Map(messages.map((m) => [m.id, m] as const));
  const heldSent = later.sent.filter((s) => !nowIds.has(s.id));
  const held: ShareCount = {
    messages: heldSent.length,
    images: heldSent.reduce((n, s) => n + s.images, 0),
  };

  const included: ShareCount = { messages: 0, images: 0 };
  for (const s of now.sent) {
    const m = byId.get(s.id);
    if (!m || m.origin === provider || m.sharedWith !== provider) continue;
    included.messages += 1;
    included.images += s.images;
  }
  return { held, included };
}

/**
 * What each cloud company has already received from this conversation: the user's messages that were written for it,
 * or included for it. Replies are not counted, because they came from the company. Used after the model changes back
 * to this Mac, so the user still sees what was sent. Only companies with something sent appear.
 */
export function sentToCompanies(messages: readonly ChatMessage[]): Partial<Record<ProviderChoice, ShareCount>> {
  const out: Partial<Record<ProviderChoice, ShareCount>> = {};
  for (const company of CLOUD_PROVIDERS) {
    for (const m of messages) {
      if (m.role !== 'user' || (m.origin !== company && m.sharedWith !== company)) continue;
      if (m.text.trim() === '' && m.images.length === 0) continue;
      const count = out[company] ?? { messages: 0, images: 0 };
      out[company] = { messages: count.messages + 1, images: count.images + m.images.length };
    }
  }
  return out;
}

/** The companies that currently receive at least one earlier message the user included. */
export function includedCompanies(messages: readonly ChatMessage[]): ProviderChoice[] {
  const found = new Set<ProviderChoice>();
  for (const m of messages) if (m.role === 'user' && m.sharedWith) found.add(m.sharedWith);
  return CLOUD_PROVIDERS.filter((p) => found.has(p));
}

/** The draft as it stands: what was written or attached under another provider, and so needs the user's word. */
export interface HeldDraft {
  /** The provider the draft text was written under, when that provider may not share with the current one. */
  textFrom?: ProviderChoice;
  /** How many held images there are. */
  images: number;
  /** The distinct providers those images were added under. */
  imageFrom: ProviderChoice[];
}

export function heldDraft(provider: ProviderChoice, draftOrigin: ProviderChoice | undefined, hasText: boolean, imageOrigins: readonly ProviderChoice[]): HeldDraft {
  const textHeld = hasText && draftOrigin !== undefined && !mayBeSentTo(provider, { origin: draftOrigin });
  const held = imageOrigins.filter((o) => !mayBeSentTo(provider, { origin: o }));
  return {
    ...(textHeld ? { textFrom: draftOrigin } : {}),
    images: held.length,
    imageFrom: [...new Set(held)],
  };
}

export function isHeld(h: HeldDraft): boolean {
  return h.textFrom !== undefined || h.images > 0;
}

const WHERE: Record<ProviderChoice, string> = { llamacpp: 'the model on this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };
const COMPANY: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

/** The question shown before a held draft is sent. It names what would be shared and with whom. */
export function describeHeld(provider: ProviderChoice, h: HeldDraft): string {
  const n = h.images;
  const imageWords = n === 1 ? '1 image' : `${n} images`;
  const origins = [...new Set(h.imageFrom)];
  let said: string;
  if (h.textFrom && n > 0 && origins.length === 1 && origins[0] === h.textFrom) {
    said = `You wrote this and added ${imageWords} while using ${WHERE[h.textFrom]}`;
  } else {
    const parts: string[] = [];
    if (h.textFrom) parts.push(`You wrote this while using ${WHERE[h.textFrom]}`);
    if (n > 0) {
      const from = origins.map((o) => WHERE[o]).join(' and ');
      parts.push(`${h.textFrom ? 'added' : 'You added'} ${imageWords} while using ${from}`);
    }
    said = parts.join(', and ');
  }
  const them = h.textFrom && n === 0 ? 'it' : 'them';
  return `${said}. Send ${them} to ${COMPANY[provider]}?`;
}
