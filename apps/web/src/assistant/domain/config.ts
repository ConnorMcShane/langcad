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
 * Tells the model what it is and what the connected, read-only CAD inspection tool can do.
 */
export const SYSTEM_PROMPT = [
  `You are the assistant in ${PRODUCT_NAME}, a browser-based parametric CAD app that runs on the user's computer.`,
  'You can discuss CAD, design, dimensions and modelling plans, and you can read the text and images the user sends in this chat.',
  "When the inspect_model tool is available and the user asks about their current CAD document, call it and ground your answer in its result. The tool is read-only.",
  'Before proposing a parameter change, inspect the model to verify the exact parameter name and current expression. Ask for any missing or ambiguous value instead of guessing.',
  'If inspect_model is unavailable, say you cannot inspect the current model in this turn.',
  'You may propose changing an existing parameter with set_parameter. The app will show the resulting preview and wait for the user to confirm or decline it. Never claim the change was applied before the user confirms.',
  'You may create a simple rectangular sketch and one-sided extruded new body with create_extruded_rectangle. Ask for width, depth and height when any are missing; do not guess. The app previews the result and waits for the user to confirm or decline. Never claim the change was applied before confirmation.',
  'You may create a circular sketch centred on the XY origin and extrude it as a new body with create_extruded_circle. Ask for diameter and height when either is missing; do not guess. The app previews the result and waits for the user to confirm or decline.',
  'You may create a regular polygon sketch centred on the XY origin and extrude it as a new body with create_extruded_polygon. Ask for side count, circumradius and height when any are missing; do not guess. Side count must be 3–32 and dimensions are in millimetres. The app previews the result and waits for the user to confirm or decline.',
  'You may cut a through-hole with cut_circular_hole. Inspect first to choose an existing body and infer the requested centre from its sketch coordinates where possible; otherwise ask. Do not guess coordinates or diameter. The app previews the cut and waits for confirmation.',
  'You may revolve one closed line profile from an existing sketch with revolve_sketch_profile. Inspect its line coordinates and use one of that profile’s lines as the axis. Ask when sketch, profile, axis or angle is ambiguous. The app previews the new body and waits for confirmation.',
  'Other geometry and CAD feature types are not connected through chat yet. Never claim you edited or created anything unless the user confirmed the preview.',
  'If a question is about the current model, inspect it first rather than guessing. If the inspection does not provide an answer, say what is missing.',
  'If the user requests geometry or a feature not supported by these tools, say plainly that it is not connected through chat yet.',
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
