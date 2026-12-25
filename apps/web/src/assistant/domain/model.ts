// Types the conversation store and its views share. Plain data only, so the store can be tested without React.

import type { ChosenSize } from '@cad/engine';
import type { ProviderChoice } from '../protocol/responses';

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface AttachedImage {
  id: string;
  /** The file name as the user chose it. It is shown in the composer and never sent to a model. */
  name: string;
  mediaType: ImageMediaType;
  /** Size of the file in bytes. */
  bytes: number;
  /** The image as standard base64, without a data-URL prefix. This is what a model request carries. */
  base64: string;
  /** A data URL for the thumbnail. */
  previewUrl: string;
  /** The provider selected when the image was attached. A held image needs the user's word before it is sent. */
  origin: ProviderChoice;
}

export type MessageStatus = 'complete' | 'streaming' | 'stopped' | 'failed';

export interface MessageError {
  message: string;
  retryable: boolean;
  code?: string;
}

/** One thing the assistant did to the model while it worked on a reply: what it was, how it went, and the picture it saw. */
export interface CadStep {
  id: string;
  label: string;
  state: 'running' | 'ok' | 'problem';
  detail?: string;
  /** A data URL. */
  picture?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  images: AttachedImage[];
  status: MessageStatus;
  /** Short notes from the model or the page, such as a length cut-off or a tool request this version cannot run. */
  notices: string[];
  /** What became of the open model after this reply. It is one of the notices, and the app says it, not the assistant. */
  outcome?: string;
  /** What the assistant did in the CAD model for this reply, in order. */
  steps?: CadStep[];
  /** Sizes of the design that were not in the request, to check. */
  sizes?: readonly ChosenSize[];
  error?: MessageError;
  /** The provider this message was written for: the one selected when it was sent, or the one that answered it. */
  origin: ProviderChoice;
  /** Set when the user chose to include this earlier message in requests to this cloud provider. */
  sharedWith?: ProviderChoice;
}
