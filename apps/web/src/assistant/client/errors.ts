// Typed errors for every call to the local backend. `message` is safe to show to the user. The backend already
// scrubs keys from its messages, and this page never sees a key.

export type AssistantErrorKind =
  /** Nothing answered on the backend address: the backend is not running, or the network is down. */
  | 'unreachable'
  /** The backend answered with an error status. `code` and `status` say which. */
  | 'http'
  /** The backend answered with something this page cannot read. */
  | 'protocol'
  /** The reply stream ended before the backend's closing event. */
  | 'dropped'
  /** The user stopped the call. */
  | 'aborted'
  /** The backend stayed silent for longer than the page waits. */
  | 'timeout';

export interface AssistantErrorInit {
  kind: AssistantErrorKind;
  message: string;
  code?: string;
  status?: number;
  retryable?: boolean;
}

export class AssistantError extends Error {
  override readonly name = 'AssistantError';
  readonly kind: AssistantErrorKind;
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(init: AssistantErrorInit) {
    super(init.message);
    this.kind = init.kind;
    this.code = init.code;
    this.status = init.status;
    this.retryable = init.retryable ?? defaultRetryable(init.kind);
  }
}

function defaultRetryable(kind: AssistantErrorKind): boolean {
  return kind === 'unreachable' || kind === 'dropped' || kind === 'timeout';
}

export const BACKEND_START_COMMAND = 'npm run dev:ai';

export function unreachableError(baseUrl: string): AssistantError {
  return new AssistantError({
    kind: 'unreachable',
    message: `The assistant backend is not answering at ${baseUrl}. Start it with ${BACKEND_START_COMMAND} from the project folder.`,
  });
}

/** Builds the error for a non-2xx answer. The backend's own message is kept, shortened. */
export function httpError(status: number, code: string | undefined, backendMessage: string | undefined): AssistantError {
  const retryable = status === 429 || status === 503 || status === 502 || status === 504;
  const detail = backendMessage ? ` ${backendMessage.slice(0, 300)}` : '';
  return new AssistantError({
    kind: 'http',
    status,
    code,
    retryable,
    message: `The backend returned HTTP ${status}.${detail}`,
  });
}

export function abortedError(): AssistantError {
  return new AssistantError({ kind: 'aborted', message: 'Stopped.', retryable: false });
}

export function timeoutError(): AssistantError {
  return new AssistantError({ kind: 'timeout', message: 'The backend did not answer in time.' });
}
