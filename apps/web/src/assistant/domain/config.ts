// Settings for the assistant page: where the backend is, what the model is told, and how much history a request may carry.

import { PRODUCT_NAME } from '@cad/config';
import { designInstructions } from '@cad/engine';
import type { ProviderChoice } from '../protocol/responses';

/** The local backend's address (apps/server/ai.config.json, server.port). It listens on loopback only. */
export const DEFAULT_BACKEND_URL = 'http://127.0.0.1:5174';

/** Local models run on this Mac. Chosen first, and the default for a new conversation. */
export const LOCAL_PROVIDER: ProviderChoice = 'llamacpp';
export const DEFAULT_LOCAL_MODEL = 'qwen4-35b';
export const DEFAULT_LOCAL_MODEL_NAME = 'Qwen4 35B';

export const CLOUD_PROVIDERS: readonly ProviderChoice[] = ['anthropic', 'openai'];

export function isCloud(provider: ProviderChoice): boolean {
  return provider !== LOCAL_PROVIDER;
}

const ABOUT = `You are the assistant in ${PRODUCT_NAME}, a parametric CAD app that runs in the user's browser.`;

/** For a model that cannot use tools. It can talk about CAD, and must not claim that it changed anything. */
export const SYSTEM_PROMPT = `${ABOUT} You can discuss CAD, design, dimensions and modelling plans, and read the text and images the user sends. This model cannot use the app's tools, so you cannot see or change the open model. Say so when the user asks for that, and suggest another model in the model list. Keep answers short, and say when you are not sure.`;

/** For a model with tools: the design guide with the CAD language (ADR-019). A local model has a small context, so it gets the short one,
 * with at most one recipe, chosen by what the user asked for. */
export function designPrompt(provider: ProviderChoice, request = ''): string {
  return `${ABOUT}\n\n${designInstructions(isCloud(provider) ? {} : { brief: true, request })}`;
}

export const TURN_OPTIONS = { maxOutputTokens: 1024, thinking: 'off' } as const;
/** The longest reply of a design turn: a whole program has to fit. A local model shares its context between the request and the reply. */
export const DESIGN_OUTPUT_TOKENS = { local: 4096, cloud: 8192 } as const;
/** The most model calls one message may use. The build limit of the workbench normally ends a task first. */
export const MAX_ROUNDS = 30;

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
