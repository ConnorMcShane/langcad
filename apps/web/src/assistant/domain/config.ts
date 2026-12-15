// Settings for the assistant page: where the backend is, what the model is told, and how much history a request may carry.

import { PRODUCT_NAME } from '@cad/config';
import type { ProviderChoice } from '../protocol/responses';

/** The local backend's address (apps/server/ai.config.json, server.port). It listens on loopback only. */
export const DEFAULT_BACKEND_URL = 'http://127.0.0.1:5174';

/** Local models run on this Mac. Chosen first, and the default for a new conversation. */
export const LOCAL_PROVIDER: ProviderChoice = 'llamacpp';
export const DEFAULT_LOCAL_MODEL = 'gemma-4-e4b';

export const CLOUD_PROVIDERS: readonly ProviderChoice[] = ['anthropic', 'openai'];

export function isCloud(provider: ProviderChoice): boolean {
  return provider !== LOCAL_PROVIDER;
}

/**
 * Tells the model what it is and what it cannot do yet. It must not pretend to see or change the model, because no
 * tools are connected in this version.
 */
export const SYSTEM_PROMPT = [
  `You are the assistant in ${PRODUCT_NAME}, a browser-based parametric CAD app that runs on the user's computer.`,
  'You can discuss CAD, design, dimensions and modelling plans, and you can read the text and images the user sends in this chat.',
  "You cannot see the user's model, sketches, features or parameters, and you cannot change them: no tools are connected in this version.",
  'Never say or imply that you have looked at, measured, edited or created anything in the model.',
  'The app can do only these things today: load the sample part into an empty document; set the sample part depth in mm; choose which kinds to select (body, face, edge, vertex) and clear the selection; undo and redo.',
  'The app has no fillet, chamfer or other edge-modifying tool yet. The sample part already contains a fillet, but the user cannot add one.',
  'If a question is about anything outside that list, say that you do not know how the app does it, or that it cannot do it yet. Do not describe menus, buttons, shortcuts or steps that you have not been given.',
  'If the user asks you to change the model, say plainly that this version cannot do that yet.',
  'Keep answers short, and say when you are not sure.',
].join(' ');

export const TURN_OPTIONS = { maxOutputTokens: 1024, thinking: 'off' } as const;

/**
 * Development and end-to-end tests only. A message or a draft containing this marker makes the view throw, so the error
 * boundaries can be exercised in a real browser. Both checks sit behind import.meta.env.DEV, so production never has them.
 */
export const DEV_FAULT_MARKER = '[[assistant-test-fault]]';

/** Limits on the history sent with each request. The backend refuses bodies above 16 MiB. */
export const HISTORY_LIMITS = {
  maxMessages: 60,
  maxTextChars: 24_000,
  /** Base64 characters of image data. Conversation attachments are capped lower, so this rarely applies. */
  maxImageChars: 11 * 1024 * 1024,
} as const;

/** Reads the backend address. A page may point at another loopback port in development only, for end-to-end tests. */
export function backendBaseUrl(): string {
  const override = import.meta.env.DEV && typeof window !== 'undefined' ? (window as unknown as { __CAD_ASSISTANT_BACKEND__?: unknown }).__CAD_ASSISTANT_BACKEND__ : undefined;
  if (typeof override === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(override)) return override;
  return DEFAULT_BACKEND_URL;
}
