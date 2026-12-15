// Decides whether a message may be sent now, and says why not in words the user can act on. Pure, so the same rule
// drives the send button, the composer hint and the store.

import type { ProviderInfo, LlamaView, ProviderChoice } from '../protocol/responses';
import { LOCAL_PROVIDER, isCloud } from './config';

export interface GateInput {
  online: boolean;
  backend: 'checking' | 'up' | 'down';
  provider: ProviderChoice;
  model: string;
  providers: readonly ProviderInfo[];
  local: LlamaView | undefined;
  busy: boolean;
  hasText: boolean;
  imageCount: number;
  /** undefined when the page does not know yet; the backend then decides. */
  imageCapable: boolean | undefined;
}

export type Gate = { ok: true } | { ok: false; reason: string };

const ok: Gate = { ok: true };
const NAME: Record<'anthropic' | 'openai', string> = { anthropic: 'Anthropic', openai: 'OpenAI' };
const no = (reason: string): Gate => ({ ok: false, reason });

/** Whether the chosen model reads images: true or false when known, undefined while the list has not loaded. */
export function imageCapableFor(i: {
  provider: ProviderChoice;
  model: string;
  modelsByProvider: Partial<Record<ProviderChoice, readonly { id: string; capabilities: { imageInput: boolean } }[]>>;
  local: LlamaView | undefined;
}): boolean | undefined {
  const listed = i.modelsByProvider[i.provider]?.find((m) => m.id === i.model);
  if (listed) return listed.capabilities.imageInput;
  const local = i.local?.models.find((m) => m.id === i.model);
  return local?.capabilities.imageInput;
}

export function localModelRunning(local: LlamaView | undefined, model: string): boolean {
  return local?.state.status === 'ready' && local.state.modelId === model;
}

export function sendGate(i: GateInput): Gate {
  // The most important blocker comes first: the backend, the connection, then the model. An empty draft is last.
  if (i.busy) return no('A reply is already in progress.');
  if (i.backend === 'checking') return no('Checking the assistant backend.');
  if (i.backend === 'down') return no('The assistant backend is not running.');
  if (isCloud(i.provider) && !i.online) return no('You are offline. Cloud models need an internet connection.');
  const provider = providerReady(i);
  if (!provider.ok) return provider;
  if (i.model === '') {
    return no(i.provider === 'anthropic' || i.provider === 'openai' ? `Load the model list for ${NAME[i.provider]} first.` : 'Choose a model.');
  }
  if (!i.hasText && i.imageCount === 0) return no('Type a message or attach an image.');
  if (i.imageCount > 0 && i.imageCapable === false) {
    return no('The selected model cannot read images. Remove the images or choose a model that can.');
  }
  // A cloud model whose list has not loaded has unknown image support. Images are not sent to it on a guess.
  if (i.imageCount > 0 && i.imageCapable === undefined && (i.provider === 'anthropic' || i.provider === 'openai')) {
    return no(`Image support for ${NAME[i.provider]} is not known until its model list is loaded. Load the model list to send images.`);
  }
  return ok;
}

/** Whether the chosen provider and model can take a request right now. */
export function providerReady(i: Pick<GateInput, 'provider' | 'model' | 'providers' | 'local' | 'online'>): Gate {
  if (i.provider === LOCAL_PROVIDER) {
    if (localModelRunning(i.local, i.model)) return ok;
    const state = i.local?.state.status;
    if (state === 'starting') return no('The local model is loading. Wait for it to finish.');
    if (state === 'stopping') return no('The local model is stopping.');
    return no('The local model is not running. Start it first.');
  }
  const info = i.providers.find((p) => p.id === i.provider);
  if (!info) return no('This provider is not known to the backend.');
  if (!info.available) {
    if (info.reason?.startsWith('Keychain')) {
      return no(`${info.displayName}'s key could not be read: the macOS Keychain is locked or access was denied.`);
    }
    return no(info.reason === 'no API key' ? `${info.displayName} has no API key on the backend.` : `${info.displayName} is not available.`);
  }
  return ok;
}
