// The assistant's state and its rules: the conversation, the model choice, the draft, attachments, one turn at a time,
// stop, retry and clear. Plain Zustand, so React reads it and tests drive it with a fake client. History is kept in
// memory only, so reloading the page starts a new conversation.

import { createStore, type StoreApi } from 'zustand/vanilla';
import type { LLMModel, Message } from '@cad/ai';
import { chosenSizes, claimsChange, localTemperature, runDesignLoop, type CadWorkbench, type DesignCall, type DesignReply } from '@cad/engine';
import type { AssistantClient, TurnBody } from '../client/assistant-client';
import { AssistantError } from '../client/errors';
import type { TurnFrame, WireError } from '../protocol/events';
import type { Health, LlamaView, ProviderChoice, ProviderInfo } from '../protocol/responses';
import { DEFAULT_LOCAL_MODEL, DESIGN_OUTPUT_TOKENS, MAX_ROUNDS, designPrompt, HISTORY_LIMITS, LOCAL_PROVIDER, SYSTEM_PROMPT, TURN_OPTIONS, isCloud } from '../domain/config';
import { buildHistory } from '../domain/history';
import { heldDraft, isHeld, mayBeSentTo, type HeldDraft } from '../domain/sharing';
import { imageCapableFor, sendGate, type GateInput } from '../domain/gates';
import { IMAGE_LIMITS, PDF_LIMITS, bytesToBase64, formatMegabytes, isPdf, readImageFile, roomFor, type ImageSourceLike } from '../domain/attachments';
import type { PdfPages } from '../pdf/pdf-pages';
import type { AttachedImage, CadStep, ChatMessage } from '../domain/model';
import type { AssistantCad } from '../cad/assistant-cad';
import { stepLabel, stepResult } from '../cad/steps';

export type BackendPhase = 'checking' | 'up' | 'down';

export interface ActiveTurn {
  requestId: string;
  assistantId: string;
  phase: 'sending' | 'streaming' | 'stopping';
}

/** A finished program that was not put in the model at once, because the model changed or was in use meanwhile. */
export interface PendingCadAction {
  /** Some steps of this part failed. The person may still take it. */
  readonly unfinished?: boolean;
  source: string;
  label: string;
  summary: string;
  applying?: boolean;
  /** The reply it came with, which says what became of it. */
  messageId: string;
}

/** A send that needs the user's word first: some of the draft was written under a provider that may not share with this one. */
export interface PendingConfirm {
  provider: ProviderChoice;
  textFrom?: ProviderChoice;
  images: number;
  imageFrom: ProviderChoice[];
}

export interface ConversationState {
  online: boolean;
  backend: { phase: BackendPhase; message?: string };
  health: Health | undefined;
  providers: ProviderInfo[];
  local: LlamaView | undefined;
  modelsByProvider: Partial<Record<ProviderChoice, LLMModel[]>>;
  modelsError: Partial<Record<ProviderChoice, string>>;
  provider: ProviderChoice;
  model: string;
  messages: ChatMessage[];
  draft: string;
  /** The provider the draft text was written under. Cleared when the box is emptied. */
  draftOrigin: ProviderChoice | undefined;
  /** Set when a held draft is waiting for the user to confirm, or cancel, before it is sent. */
  confirm: PendingConfirm | undefined;
  pendingImages: AttachedImage[];
  /** An open PDF, while the person chooses pages from it. */
  pdf: { id: string; name: string; pages: number; busy: boolean } | undefined;
  /** Why the last attachment was refused, shown next to the composer. */
  attachmentNotice: string | undefined;
  /** Why the last action was refused or failed, shown above the composer. */
  notice: string | undefined;
  turn: ActiveTurn | undefined;
  /** What a screen reader should hear next. Set only when a reply finishes, never per token. */
  announcement: string;
  pendingCadAction: PendingCadAction | undefined;
}

export interface ConversationActions {
  setOnline(online: boolean): void;
  refresh(): Promise<void>;
  chooseModel(provider: ProviderChoice, model?: string): Promise<void>;
  /** Asks a cloud provider for its model list. Called only from a button the user presses. */
  loadModels(provider: ProviderChoice): Promise<void>;
  /** Includes the earlier messages that a cloud provider does not yet receive, after the user has seen the counts. */
  includeEarlier(): void;
  /** Takes the earlier messages back out of what every cloud company receives from now on. Works from any state. */
  stopIncluding(): void;
  /** Sends the held draft after the user has confirmed it. */
  confirmSend(): Promise<void>;
  cancelConfirm(): void;
  setDraft(text: string): void;
  addImages(files: readonly ImageSourceLike[]): Promise<void>;
  removeImage(id: string): void;
  /** How many more pictures the message can hold. */
  imageRoom(): number;
  /** A small picture of a page of the open PDF, as an address for an image. */
  pdfPreview(page: number): Promise<string>;
  /** Attaches these pages of the open PDF as pictures, and closes it. */
  attachPdfPages(pages: readonly number[]): Promise<void>;
  closePdf(): void;
  send(): Promise<void>;
  retry(): Promise<void>;
  stop(): void;
  clear(): void;
  startLocal(): Promise<void>;
  stopLocal(): Promise<void>;
  dismissNotice(): void;
  confirmCadAction(): Promise<void>;
  rejectCadAction(): void;
}

export type ConversationStore = ConversationState & ConversationActions;
export type ConversationStoreApi = StoreApi<ConversationStore>;

export interface ConversationDeps {
  client: AssistantClient;
  /** Fresh ids for messages and attachments. */
  newId?: () => string;
  /** Fresh request ids. They must match the backend's pattern, 8 to 64 letters, digits, dashes or underscores. */
  newRequestId?: () => string;
  systemPrompt?: string;
  /** How often to ask the backend how a model start is going, in ms. */
  pollMs?: number;
  /** The open model, for a model that can use tools. Without it the assistant only talks. */
  cad?: AssistantCad;
  /** Reads a PDF. Loaded when the first one is attached. */
  openPdf?: (bytes: Uint8Array) => Promise<PdfPages>;
}

const DEFAULT_POLL_MS = 1500;
const NOTICE_LIMIT = 3;

function randomId(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}${uuid ?? Math.random().toString(36).slice(2) + Date.now().toString(36)}`.replace(/[^A-Za-z0-9_-]/g, '');
}

/** The words of the newest user message. */
function textOfLast(messages: readonly Message[]): string {
  return (messages.at(-1)?.content ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).at(-1) ?? '';
}

export function messageOf(e: unknown): string {
  if (e instanceof AssistantError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

function errorFromWire(e: WireError): ChatMessage['error'] {
  return { message: e.message, retryable: e.retryable, code: e.code };
}

/** The note shown when images earlier in the conversation cannot go to a model that cannot read them. */
export function droppedImagesNote(count: number, reason: 'cannot-read' | 'unknown' | undefined): string {
  const noun = count === 1 ? '1 earlier image was' : `${count} earlier images were`;
  if (reason === 'unknown') return `${noun} not sent, because this cloud model's image support is not known. Load its model list to include images.`;
  return `${noun} not sent, because this model cannot read images.`;
}

export function defaultModelFor(provider: ProviderChoice, models: readonly LLMModel[] | undefined): string {
  if (provider === LOCAL_PROVIDER) {
    return models?.find((m) => m.id === DEFAULT_LOCAL_MODEL)?.id ?? models?.[0]?.id ?? DEFAULT_LOCAL_MODEL;
  }
  return models?.[0]?.id ?? '';
}

export function createConversationStore(deps: ConversationDeps): ConversationStoreApi {
  const client = deps.client;
  const newId = deps.newId ?? (() => randomId('m-'));
  const newRequestId = deps.newRequestId ?? (() => randomId('turn-'));
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
  const openPdf = deps.openPdf ?? (async (bytes: Uint8Array) => (await import('../pdf/pdf-pages')).openPdf(bytes));
  /** The open PDF itself. Not data, so not in the state. */
  let pdfPages: PdfPages | undefined;

  /** The one turn in flight. Kept outside the state, because an AbortController is not data. */
  let active: { requestId: string; assistantId: string; controller: AbortController; userStopped: boolean } | undefined;
  /** Incremented to end an earlier start-progress poll. */
  let pollGeneration = 0;

  const store: StoreApi<ConversationStore> = createStore<ConversationStore>()((set, get) => {
    const updateMessage = (id: string, patch: (m: ChatMessage) => ChatMessage) => {
      set((s) => ({ messages: s.messages.map((m) => (m.id === id ? patch(m) : m)) }));
    };

    const isActive = (requestId: string) => active?.requestId === requestId;

    /** Puts a picture on the message, or says why there is no room for it. Reads the state anew: another may have been added meanwhile. */
    function keepImage(image: AttachedImage): boolean {
      const now = get();
      const conversationBytes = [...now.messages.flatMap((m) => m.images), ...now.pendingImages].reduce((n, img) => n + img.bytes, 0);
      const room = roomFor({ count: now.pendingImages.length, conversationBytes }, image.bytes);
      if (room) {
        set({ attachmentNotice: room });
        return false;
      }
      set({ pendingImages: [...now.pendingImages, image], attachmentNotice: undefined, confirm: undefined });
      return true;
    }

    /** Draws the pages and attaches them. Gives back why one could not be drawn. */
    async function attachPages(from: PdfPages, name: string, pages: readonly number[], origin: ProviderChoice): Promise<string | undefined> {
      for (const page of pages) {
        try {
          const { bytes, type } = await from.picture(page, PDF_LIMITS.pagePixels);
          const base64 = bytesToBase64(bytes);
          const label = from.count > 1 ? `${name}, page ${page}` : name;
          if (!keepImage({ id: newId(), name: label, mediaType: type, bytes: bytes.length, base64, previewUrl: `data:${type};base64,${base64}`, origin })) return undefined;
        } catch {
          return `Page ${page} of ${name} could not be drawn.`;
        }
      }
      return undefined;
    }

    /** A PDF whose pages all fit is attached at once. From a longer one the person chooses. False stops the files after it. */
    async function addPdf(file: ImageSourceLike): Promise<boolean> {
      const refuse = (why: string): boolean => {
        set({ attachmentNotice: why });
        return true;
      };
      if (file.size > PDF_LIMITS.maxBytes) return refuse(`${file.name} is ${formatMegabytes(file.size)}. A PDF must be ${formatMegabytes(PDF_LIMITS.maxBytes)} or smaller.`);
      const room = get().imageRoom();
      if (room <= 0) {
        set({ attachmentNotice: roomFor({ count: IMAGE_LIMITS.maxPerMessage, conversationBytes: 0 }, 0) });
        return false;
      }
      const origin = get().provider;
      let opened: PdfPages;
      try {
        opened = await openPdf(new Uint8Array(await file.arrayBuffer()));
      } catch (e) {
        return refuse(`${file.name} ${e instanceof Error && /^(is|cannot) /.test(e.message) ? e.message : 'could not be opened'}.`);
      }
      if (opened.count <= room) {
        const failed = await attachPages(opened, file.name, Array.from({ length: opened.count }, (_, i) => i + 1), origin);
        opened.close();
        return failed ? refuse(failed) : true;
      }
      get().closePdf();
      pdfPages = opened;
      set({ pdf: { id: newId(), name: file.name, pages: opened.count, busy: false }, attachmentNotice: undefined });
      return true;
    }

    const addNotice = (m: ChatMessage, note: string): ChatMessage => {
      if (m.notices.includes(note) || m.notices.length >= NOTICE_LIMIT) return m;
      return { ...m, notices: [...m.notices, note] };
    };

    /** Says what became of the open model, in place of what was said before. It always fits: it matters more than other notices. */
    const settle = (id: string, outcome: string): void =>
      updateMessage(id, (m) => ({ ...m, outcome, notices: [...m.notices.filter((n) => n !== m.outcome), outcome] }));

    /** Puts the assistant's last good program in the open model, or asks first when that would overwrite newer work. */
    async function deliver(assistantId: string, bench: CadWorkbench, revision: number, request: string, asked: string): Promise<void> {
      const cad = deps.cad;
      const source = bench.lastGood;
      if (!cad || source === null) {
        const part = cad ? bench.partial : null;
        if (bench.draft) settle(assistantId, 'The model was not changed: no version built without errors.');
        // Most of the part may be right. The person decides: the steps that failed are in the list, marked, and can be mended by hand.
        if (part) {
          const one = part.failed.length === 1;
          set({ pendingCadAction: { messageId: assistantId, source: part.source, label: `Assistant: ${request.replace(/\s+/g, ' ').slice(0, 60) || 'design'} (unfinished)`, unfinished: true, summary: `${one ? 'One step does' : `${part.failed.length} steps do`} not work yet: ${part.failed.slice(0, 5).join(', ')}${part.failed.length > 5 ? ', ...' : ''}. You can take the part as it is and correct ${one ? 'that step' : 'those steps'} yourself.` } });
        }
        if (!bench.draft && bench.refused) settle(assistantId, 'The model was not changed: the assistant did not find the place to change.');
        return;
      }
      const label = `Assistant: ${request.replace(/\s+/g, ' ').slice(0, 60) || 'design'}`;
      const reason = cad.revision() !== revision ? 'The model changed while the assistant was working. Applying replaces it with the version of the assistant.' : null;
      const old = cad.open().program;
      const result = reason ? null : await cad.apply(source, label);
      if (result?.ok) {
        const partial = bench.draft?.source !== source ? ' The last try had errors, so the version before it was used.' : bench.incomplete ? ' The last change could not be made in full, so look whether something is missing.' : '';
        const sizes = chosenSizes(source, old, asked);
        settle(assistantId, `The model was updated. Undo takes it back.${partial}`);
        if (sizes.length > 0) updateMessage(assistantId, (m) => ({ ...m, sizes }));
      } else {
        settle(assistantId, 'The model was not changed yet: the new version waits for your answer.');
        set({ pendingCadAction: { messageId: assistantId, source, label, summary: reason ?? result?.message ?? '' } });
      }
    }

    function apply(assistantId: string, frame: TurnFrame): void {
      switch (frame.type) {
        case 'start':
          set((s) => (s.turn ? { turn: { ...s.turn, phase: 'streaming' } } : {}));
          return;
        case 'text_delta':
          updateMessage(assistantId, (m) => (m.status === 'streaming' ? { ...m, text: m.text + frame.text } : m));
          return;
        case 'tool_call_start':
          if (!deps.cad) return;
          updateMessage(assistantId, (m) => ({ ...m, steps: [...(m.steps ?? []), { id: frame.callId, label: stepLabel(frame.name), state: 'running' }] }));
          return;
        case 'finish':
          if (frame.reason === 'length') {
            updateMessage(assistantId, (m) => addNotice(m, 'The reply reached its length limit and was cut off.'));
          } else if (frame.reason === 'refusal') {
            updateMessage(assistantId, (m) => addNotice(m, 'The model declined to answer this request.'));
          }
          return;
        case 'notice':
          updateMessage(assistantId, (m) => addNotice(m, frame.message));
          return;
        case 'error':
          updateMessage(assistantId, (m) =>
            m.status === 'streaming' ? { ...m, status: 'failed', error: errorFromWire(frame.error) } : m,
          );
          return;
        default:
          // usage, reasoning and tool argument frames need no display in this version.
          return;
      }
    }

    /** Sends one request for an empty reply message and settles that message when the turn ends. */
    async function runTurn(assistantId: string): Promise<void> {
      const before = get();
      const index = before.messages.findIndex((m) => m.id === assistantId);
      const history = buildHistory(
        before.messages.slice(0, Math.max(0, index)),
        { provider: before.provider, imageInput: imageCapable(before) },
        HISTORY_LIMITS,
      );
      const last = history.messages[history.messages.length - 1];
      if (!last || last.role !== 'user') {
        // The message was written for another company, so the privacy rule left it out of this request.
        const withheld = before.messages.slice(0, Math.max(0, index)).some((m) => m.role === 'user' && !mayBeSentTo(before.provider, m));
        const message = withheld && isCloud(before.provider)
          ? `This message was written for another company, so it is not sent to ${before.provider === 'openai' ? 'OpenAI' : 'Anthropic'}. Include the earlier messages to send it, or write a new message.`
          : 'There is no message to answer.';
        updateMessage(assistantId, (m) => ({ ...m, status: 'failed', error: { message, retryable: false } }));
        return;
      }

      const requestId = newRequestId();
      const controller = new AbortController();
      active = { requestId, assistantId, controller, userStopped: false };
      set({ turn: { requestId, assistantId, phase: 'sending' }, announcement: '', notice: undefined });
      if (history.droppedImages > 0) {
        const note = droppedImagesNote(history.droppedImages, history.droppedReason);
        updateMessage(assistantId, (m) => addNotice(m, note));
      }

      let outcome: 'complete' | 'stopped' | 'failed' = 'failed';
      try {
        const ends: Awaited<ReturnType<AssistantClient['streamTurn']>>[] = [];
        const caps = before.modelsByProvider[before.provider]?.find((m) => m.id === before.model)?.capabilities;
        const cad = caps?.tools ? deps.cad : undefined;
        const local = !isCloud(before.provider);
        const tools = cad?.tools({ images: imageCapable(before) !== false, recipes: false }) ?? [];
        // All of the user's words, so that the guide stays the same when they go on about the same part.
        const asked = before.messages.slice(0, index).flatMap((m) => (m.role === 'user' ? [m.text] : [])).join('\n');
        const revision = cad?.revision() ?? 0;
        let bench: CadWorkbench | undefined;
        let textBefore = '';
        /** One call of the model. What it streams goes on the page at once. */
        const send = async (messages: Message[], round: number, repeated = 0): Promise<DesignReply> => {
          const calls = new Map<string, DesignCall>();
          const names = new Map<string, string>();
          const text: string[] = [];
          textBefore = get().messages.find((m) => m.id === assistantId)?.text ?? '';
          const body: TurnBody = {
            requestId,
            provider: before.provider,
            model: before.model,
            system: deps.systemPrompt ?? (cad ? designPrompt(asked, cad.workshop?.()) : SYSTEM_PROMPT),
            messages,
            ...(tools.length ? { tools: [...tools] } : {}),
            maxOutputTokens: cad ? DESIGN_OUTPUT_TOKENS[local ? 'local' : 'cloud'] : TURN_OPTIONS.maxOutputTokens,
            thinking: TURN_OPTIONS.thinking,
            // A program needs the likeliest words. A question without tools keeps the setting of the model.
            ...(local && cad ? { temperature: localTemperature(repeated) } : {}),
          };
          const end = await client.streamTurn(body, {
            signal: controller.signal,
            onFrame: (frame) => {
              if (frame.type === 'tool_call_start') names.set(frame.callId, frame.name);
              if (frame.type === 'tool_call_end') {
                const name = names.get(frame.callId) ?? '';
                calls.set(frame.callId, frame.args.ok ? { name, input: frame.args.input } : { name, input: {}, error: frame.args.reason });
              }
              if (frame.type === 'text_delta') {
                // Text of a later call starts its own paragraph.
                if (text.length === 0 && round > 0 && isActive(requestId)) updateMessage(assistantId, (m) => (m.text === '' ? m : { ...m, text: `${m.text.trimEnd()}\n\n` }));
                text.push(frame.text);
              }
              if (isActive(requestId)) apply(assistantId, frame);
            },
          });
          ends.push(end);
          return { ok: end.status === 'ok', text: text.join(''), calls };
        };
        try {
          if (!cad) {
            const reply = await send(history.messages, 0);
            if (reply.calls.size > 0) updateMessage(assistantId, (m) => addNotice(m, 'This model asked for a tool it does not have. Nothing was run.'));
          } else {
            const { end, answer } = await runDesignLoop({
              messages: history.messages,
              send,
              open: () => (bench = cad.open()),
              images: imageCapable(before) === true,
              // A cloud model asks for the program when it needs it, so nothing is sent out without a reason.
              ...(local ? { current: cad.open().program } : {}),
              keep: local ? 1 : 2,
              picturesOfFailed: !local,
              maxRounds: MAX_ROUNDS,
              halted: () => !isActive(requestId) || controller.signal.aborted,
              onWithdrawn: () => updateMessage(assistantId, (m) => ({ ...m, text: textBefore })),
              onWritten: (callId) => apply(assistantId, { type: 'tool_call_start', index: 0, callId, name: 'write_model' }),
              onAnswer: (callId, call, answer) => {
                const done = stepResult(answer, call);
                updateMessage(assistantId, (m) => ({ ...m, steps: m.steps?.map((s): CadStep => (s.id === callId ? { ...s, ...done } : s)) }));
              },
            });
            if (end === 'answered' && !bench?.draft && !bench?.refused && claimsChange(answer)) settle(assistantId, 'The model was not changed: the assistant made no change.');
            if (end === 'stopped' || end === 'rounds') updateMessage(assistantId, (m) => addNotice(m, `The assistant stopped: ${bench?.stopped ?? 'it reached the limit of steps for one message'}.`));
          }
        } finally {
          const running = (m: ChatMessage) => m.steps?.some((s) => s.state === 'running');
          updateMessage(assistantId, (m) => (running(m) ? { ...m, steps: m.steps?.map((s): CadStep => (s.state === 'running' ? { ...s, state: 'problem', detail: 'Not finished' } : s)) } : m));
          // Work that built is delivered even when the connection fails later. A stop by the user keeps the model as it was.
          if (bench && isActive(requestId) && !controller.signal.aborted) await deliver(assistantId, bench, revision, textOfLast(history.messages), asked);
          else if (bench?.draft) settle(assistantId, 'The model was not changed: the assistant was stopped.');
        }
        const last = ends.at(-1);
        const end = last && controller.signal.aborted ? { ...last, status: 'cancelled' as const } : last;
        if (!end) throw new Error('The assistant did not return a reply.');
        if (!isActive(requestId)) return;
        if (end.status === 'cancelled') outcome = 'stopped';
        else if (end.status === 'ok') outcome = 'complete';
        updateMessage(assistantId, (m) => {
          if (m.status !== 'streaming') return m;
          if (outcome === 'complete') return { ...m, status: 'complete' };
          if (outcome === 'stopped') return { ...m, status: 'stopped' };
          return { ...m, status: 'failed', error: { message: `The reply ended with an error (${end.status}).`, retryable: true, code: end.status } };
        });
      } catch (e) {
        if (!isActive(requestId)) return;
        const userStopped = active?.userStopped === true;
        const aborted = userStopped || (e instanceof AssistantError && e.kind === 'aborted');
        if (aborted) {
          outcome = 'stopped';
          updateMessage(assistantId, (m) => (m.status === 'streaming' ? { ...m, status: 'stopped' } : m));
        } else {
          outcome = 'failed';
          const err = e instanceof AssistantError ? e : undefined;
          const message = messageOf(e);
          // A dropped connection may mean the backend has stopped. Ask it once, and show the backend state if it is gone.
          if (err?.kind === 'dropped' || err?.kind === 'timeout') {
            try {
              await client.health();
            } catch (probe) {
              set({ backend: { phase: 'down', message: messageOf(probe) } });
            }
          }
          updateMessage(assistantId, (m) =>
            m.status === 'streaming'
              ? { ...m, status: 'failed', error: { message, retryable: err?.retryable ?? true, ...(err?.code ? { code: err.code } : {}) } }
              : m,
          );
          if (err?.kind === 'unreachable') set({ backend: { phase: 'down', message } });
        }
      } finally {
        if (isActive(requestId)) {
          active = undefined;
          set({
            turn: undefined,
            announcement: outcome === 'complete' ? 'Reply ready.' : outcome === 'stopped' ? 'Reply stopped.' : 'Reply failed.',
          });
        }
      }
    }

    /**
     * The one way a draft leaves the page: the button, Enter and confirmSend all come here. It reads one snapshot, checks
     * the gate, and asks before sending anything written under a provider that may not share with the current one.
     */
    async function sendDraft(confirmedFor: ProviderChoice | undefined): Promise<void> {
      const s0 = get();
      const snap = { provider: s0.provider, model: s0.model, draft: s0.draft, images: s0.pendingImages };
      const text = snap.draft.trim();
      if (s0.turn || (text === '' && snap.images.length === 0)) return;
      if (!(await admit(text !== '', snap.images.length))) return;

      // Nothing may have changed while the gate waited on the backend. If it did, the draft is kept and nothing is sent.
      const now = get();
      if (now.provider !== snap.provider || now.model !== snap.model) {
        set({ notice: 'The model changed while the message was being checked, so nothing was sent. Check the model and send again.' });
        return;
      }
      if (now.draft !== snap.draft || now.pendingImages !== snap.images) {
        set({ notice: 'The message changed while it was being checked, so nothing was sent. Send again when it is ready.' });
        return;
      }

      const held: HeldDraft = heldDraft(snap.provider, now.draftOrigin, text !== '', snap.images.map((i) => i.origin));
      if (isHeld(held) && confirmedFor !== snap.provider) {
        set({
          confirm: {
            provider: snap.provider,
            ...(held.textFrom ? { textFrom: held.textFrom } : {}),
            images: held.images,
            imageFrom: held.imageFrom,
          },
          notice: undefined,
        });
        return;
      }

      const user: ChatMessage = { id: newId(), role: 'user', text, images: snap.images, status: 'complete', notices: [], origin: snap.provider };
      const reply: ChatMessage = { id: newId(), role: 'assistant', text: '', images: [], status: 'streaming', notices: [], origin: snap.provider };
      set((cur) => ({
        messages: [...cur.messages, user, reply],
        draft: '',
        draftOrigin: undefined,
        confirm: undefined,
        pendingImages: [],
        attachmentNotice: undefined,
        notice: undefined,
      }));
      await runTurn(reply.id);
    }

    /** Refuses the send when the gate says no. Otherwise returns true and the caller may start a turn. */
    async function admit(hasText: boolean, imageCount: number): Promise<boolean> {
      // A stale "down" must not block a retry: check the backend once before refusing.
      if (get().backend.phase !== 'up') await get().refresh();
      const s = get();
      const gate = sendGate(gateInput(s, hasText, imageCount));
      if (!gate.ok) {
        set({ notice: gate.reason });
        return false;
      }
      return true;
    }

    function gateInput(s: ConversationStore, hasText: boolean, imageCount: number): GateInput {
      return {
        online: s.online,
        backend: s.backend.phase,
        provider: s.provider,
        model: s.model,
        providers: s.providers,
        local: s.local,
        busy: s.turn !== undefined,
        hasText,
        imageCount,
        imageCapable: imageCapable(s),
      };
    }

    function imageCapable(s: ConversationStore): boolean | undefined {
      return imageCapableFor(s);
    }

    async function ensureModels(provider: ProviderChoice): Promise<void> {
      if (get().modelsByProvider[provider]) return;
      if (isCloud(provider) && !get().providers.find((p) => p.id === provider)?.available) return;
      try {
        const models = await client.models(provider);
        set((s) => {
          const modelsByProvider = { ...s.modelsByProvider, [provider]: models };
          const modelsError = { ...s.modelsError };
          delete modelsError[provider];
          const next: Partial<ConversationState> = { modelsByProvider, modelsError };
          if (s.provider === provider && s.model === '') next.model = defaultModelFor(provider, models);
          return next;
        });
      } catch (e) {
        set((s) => ({ modelsError: { ...s.modelsError, [provider]: messageOf(e) } }));
      }
    }

    function pollStart(modelId: string): void {
      const generation = ++pollGeneration;
      const tick = async (): Promise<void> => {
        await new Promise((r) => setTimeout(r, pollMs));
        if (generation !== pollGeneration) return;
        if (get().local?.state.status !== 'starting') return;
        try {
          const view = await client.localStatus();
          if (generation === pollGeneration && view.state.status === 'starting' && view.state.modelId === modelId) {
            set({ local: view });
          }
        } catch {
          // The start request reports the failure itself. Progress is only a nicety.
        }
        void tick();
      };
      void tick();
    }

    return {
      online: true,
      backend: { phase: 'checking' },
      health: undefined,
      providers: [],
      local: undefined,
      modelsByProvider: {},
      modelsError: {},
      provider: LOCAL_PROVIDER,
      model: DEFAULT_LOCAL_MODEL,
      messages: [],
      draft: '',
      draftOrigin: undefined,
      confirm: undefined,
      pendingImages: [],
      pdf: undefined,
      attachmentNotice: undefined,
      notice: undefined,
      turn: undefined,
      announcement: '',
      pendingCadAction: undefined,

      setOnline(online) {
        set({ online });
      },

      async refresh() {
        if (get().backend.phase !== 'up') set({ backend: { phase: 'checking' } });
        try {
          const [health, providers, local] = await Promise.all([client.health(), client.providers(), client.localStatus()]);
          set({ backend: { phase: 'up' }, health, providers, local });
          // A cloud provider is contacted only when the user asks for its model list.
          if (!isCloud(get().provider)) await ensureModels(get().provider);
        } catch (e) {
          set({ backend: { phase: 'down', message: messageOf(e) } });
        }
      },

      async chooseModel(provider, model) {
        // The provider decides what a request may contain, so it cannot change while a reply is in flight.
        if (get().turn) {
          set({ notice: 'Wait for the reply to finish before changing the model.' });
          return;
        }
        const known = get().modelsByProvider[provider];
        set({ provider, model: model ?? defaultModelFor(provider, known), notice: undefined, attachmentNotice: undefined, confirm: undefined });
        // Local models are listed from the backend. A cloud provider is not contacted until loadModels is called.
        if (!isCloud(provider)) await ensureModels(provider);
      },

      async loadModels(provider) {
        if (!isCloud(provider)) return;
        if (!get().providers.find((p) => p.id === provider)?.available) return;
        set((s) => {
          const modelsError = { ...s.modelsError };
          delete modelsError[provider];
          return { modelsError };
        });
        await ensureModels(provider);
        if (get().provider === provider && get().model === '') {
          set({ model: defaultModelFor(provider, get().modelsByProvider[provider]) });
        }
      },

      includeEarlier() {
        const provider = get().provider;
        if (!isCloud(provider)) return;
        set((cur) => ({
          messages: cur.messages.map((m) =>
            !mayBeSentTo(provider, m) && (m.text.trim() !== '' || m.images.length > 0) ? { ...m, sharedWith: provider } : m,
          ),
        }));
      },

      stopIncluding() {
        // Works from any state, including after the model has changed back to this Mac. It affects future messages
        // only: what a company has already received cannot be taken back.
        set((cur) => ({
          messages: cur.messages.map((m) => {
            if (!m.sharedWith) return m;
            const { sharedWith: _dropped, ...rest } = m;
            return rest as ChatMessage;
          }),
        }));
      },

      setDraft(text) {
        // Text keeps the provider it was first written under, until the box is emptied.
        const origin = text.trim() === '' ? undefined : (get().draftOrigin ?? get().provider);
        set({ draft: text, draftOrigin: origin, confirm: undefined });
      },

      cancelConfirm() {
        set({ confirm: undefined });
      },

      async addImages(files) {
        const attachedUnder = get().provider;
        for (const file of files) {
          const s = get();
          if (imageCapable(s) === false) {
            set({ attachmentNotice: 'The selected model cannot read images. Choose a model that can, or send text only.' });
            return;
          }
          if (isPdf(file)) {
            if (!(await addPdf(file))) return;
            continue;
          }
          // The file's own limits are checked first, inside readImageFile, before any bytes are kept.
          const result = await readImageFile(file, newId());
          if (!result.ok) {
            set({ attachmentNotice: result.reason });
            continue;
          }
          if (!keepImage({ ...result.image, origin: attachedUnder })) return;
        }
      },

      imageRoom: () => IMAGE_LIMITS.maxPerMessage - get().pendingImages.length,

      async pdfPreview(page) {
        if (!pdfPages) throw new Error('no PDF is open');
        const { bytes, type } = await pdfPages.picture(page, PDF_LIMITS.previewPixels);
        return `data:${type};base64,${bytesToBase64(bytes)}`;
      },

      async attachPdfPages(pages) {
        const { pdf, provider } = get();
        const from = pdfPages;
        if (!pdf || !from || pdf.busy) return;
        set({ pdf: { ...pdf, busy: true } });
        const failed = await attachPages(from, pdf.name, pages, provider);
        // Another PDF may have been opened, or this one closed, while the pages were drawn.
        if (get().pdf?.id === pdf.id) get().closePdf();
        if (failed) set({ attachmentNotice: failed });
      },

      closePdf() {
        pdfPages?.close();
        pdfPages = undefined;
        set({ pdf: undefined });
      },

      removeImage(id) {
        set((s) => ({ pendingImages: s.pendingImages.filter((img) => img.id !== id), attachmentNotice: undefined, confirm: undefined }));
      },

      send() {
        return sendDraft(undefined);
      },

      async confirmSend() {
        const c = get().confirm;
        if (!c || c.provider !== get().provider) return;
        await sendDraft(c.provider);
      },

      async retry() {
        if (get().turn) return;
        const failed = [...get().messages].reverse().find((m) => m.role === 'assistant' && m.status === 'failed');
        if (!failed) return;
        if (!(await admit(true, 0))) return;
        set((cur) => ({
          messages: cur.messages.map((m) => (m.id === failed.id ? { ...m, text: '', status: 'streaming', error: undefined, notices: [], outcome: undefined } : m)),
          notice: undefined,
        }));
        await runTurn(failed.id);
      },

      stop() {
        if (!active) return;
        active.userStopped = true;
        const requestId = active.requestId;
        active.controller.abort();
        set((s) => (s.turn ? { turn: { ...s.turn, phase: 'stopping' } } : {}));
        // Closing the connection already stops the backend. The explicit cancel is a belt and braces step.
        void client.cancelTurn(requestId);
      },

      clear() {
        if (active) {
          active.userStopped = true;
          active.controller.abort();
          void client.cancelTurn(active.requestId);
          active = undefined;
        }
        pollGeneration++;
        get().closePdf();
        set({ messages: [], pendingImages: [], attachmentNotice: undefined, notice: undefined, turn: undefined, announcement: '', pendingCadAction: undefined });
      },

      async startLocal() {
        const s = get();
        if (s.provider !== LOCAL_PROVIDER || s.backend.phase !== 'up') return;
        if (s.local?.state.status === 'starting' || s.local?.state.status === 'stopping') return;
        const modelId = s.model;
        set((cur) => ({
          notice: undefined,
          local: { state: { status: 'starting', modelId }, models: cur.local?.models ?? [] },
        }));
        pollStart(modelId);
        try {
          const view = await client.startLocalModel(modelId);
          pollGeneration++;
          set({ local: view, notice: view.error ? view.error.message : undefined });
        } catch (e) {
          pollGeneration++;
          set({ notice: messageOf(e) });
          if (e instanceof AssistantError && e.kind === 'unreachable') set({ backend: { phase: 'down', message: messageOf(e) } });
          // Read the real state back, so the screen never shows "loading" for a model that stopped.
          try {
            set({ local: await client.localStatus() });
          } catch {
            // The backend is unreachable; the backend notice already says so.
          }
        }
      },

      async stopLocal() {
        if (get().turn) get().stop();
        pollGeneration++;
        const current = get().local?.state;
        const modelId: string = (current && 'modelId' in current ? current.modelId : undefined) ?? get().model;
        set((cur) => (cur.local ? { local: { ...cur.local, state: { status: 'stopping', modelId } } } : {}));
        try {
          set({ local: await client.stopLocalModel() });
        } catch (e) {
          set({ notice: messageOf(e) });
          try {
            set({ local: await client.localStatus() });
          } catch {
            // Backend unreachable: the backend notice covers it.
          }
        }
      },

      dismissNotice() {
        set({ notice: undefined, attachmentNotice: undefined });
      },

      async confirmCadAction() {
        const pending = get().pendingCadAction;
        if (!pending || pending.applying || !deps.cad) return;
        set({ pendingCadAction: { ...pending, applying: true } });
        const result = await deps.cad.apply(pending.source, pending.label);
        if (result.ok) settle(pending.messageId, `The model was updated${pending.unfinished ? ', with the steps that do not work yet' : ''}. Undo takes it back.`);
        set({ pendingCadAction: result.ok ? undefined : { ...pending, summary: result.message } });
      },

      rejectCadAction() {
        const pending = get().pendingCadAction;
        if (pending) settle(pending.messageId, 'The model was not changed: you kept it as it was.');
        set({ pendingCadAction: undefined });
      },
    };
  });

  return store;
}
