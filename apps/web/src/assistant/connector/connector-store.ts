// The connection to an outside assistant such as Claude Code: off until the user turns it on. While it is on, the app listens to the
// backend on this computer, runs the calls that arrive on the open model, and answers them.

import { create } from 'zustand';
import type { JsonValue } from '@cad/ai';
import { stepLabel } from '../cad/steps';
import { backendBaseUrl } from '../domain/config';
import { buildDraft, modelling } from '../../modelling/runtime';
import { createAssistantCad } from '../cad/assistant-cad';
import { createConnectorSession, type ConnectorSession } from './connector-session';

const KEY = 'outside-assistant';
const RETRY_MS = 4000;

export interface ConnectorState {
  readonly on: boolean;
  /** off; trying to reach the backend; listening for calls. */
  readonly link: 'off' | 'connecting' | 'listening';
  /** The name the outside assistant gave, once it has been in touch. */
  readonly client: string;
  /** What it did last, in a few words. */
  readonly last: string;
  readonly working: boolean;
  /** Another window took over. */
  readonly replaced: boolean;
  setOn(on: boolean): void;
}

/** "claude-code" is what the program calls itself; people know it as Claude Code. */
export function clientName(raw: string): string {
  if (raw === '') return '';
  return raw === 'claude-code' ? 'Claude Code' : raw;
}

let source: EventSource | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let session: ConnectorSession | null = null;

function remembered(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export const useConnector = create<ConnectorState>()((set, get) => {
  const url = (path: string) => `${backendBaseUrl()}/api/connector/${path}`;

  function stop(): void {
    clearTimeout(retry);
    source?.close();
    source = null;
  }

  async function answer(call: { id: string; name: string; input: JsonValue }): Promise<void> {
    session ??= createConnectorSession(createAssistantCad(modelling, buildDraft), () => get().client || 'Assistant');
    set({ working: true, last: stepLabel(call.name) });
    let body: { id: string; content: unknown[]; isError?: boolean };
    try {
      // A program with errors is a normal answer; its text says what is wrong.
      const a = await session.run(call.name, call.input);
      body = { id: call.id, content: a.content };
      set({ last: a.applied ? `${stepLabel(call.name)}. Undo takes it back` : a.ok ? stepLabel(call.name) : `${stepLabel(call.name)}, with something to correct` });
    } catch (e) {
      body = { id: call.id, isError: true, content: [{ type: 'text', text: `The app could not do this: ${e instanceof Error ? e.message : 'an unexpected error'}` }] };
      set({ last: `${stepLabel(call.name)} did not work` });
    } finally {
      set({ working: false });
    }
    await fetch(url('answer'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
  }

  function start(): void {
    stop();
    set({ link: 'connecting', replaced: false });
    const es = new EventSource(url('stream'));
    source = es;
    const named = (e: Event) => {
      const raw = JSON.parse((e as MessageEvent<string>).data) as { client?: string; name?: string };
      const name = clientName(raw.name ?? raw.client ?? '');
      if (name) set({ client: name });
    };
    es.addEventListener('ready', (e) => {
      set({ link: 'listening' });
      named(e);
    });
    es.addEventListener('client', named);
    es.addEventListener('call', (e) => void answer(JSON.parse((e as MessageEvent<string>).data)));
    es.addEventListener('replaced', () => {
      stop();
      set({ on: false, link: 'off', replaced: true });
    });
    es.onerror = () => {
      // The browser retries a dropped stream by itself, but not one the backend refused or that never opened.
      if (source !== es) return;
      es.close();
      set({ link: 'connecting' });
      retry = setTimeout(start, RETRY_MS);
    };
  }

  return {
    on: false,
    link: 'off',
    client: '',
    last: '',
    working: false,
    replaced: false,
    setOn(on) {
      try {
        if (on) localStorage.setItem(KEY, 'on');
        else localStorage.removeItem(KEY);
      } catch {
        // Not remembered, but it works for now.
      }
      set({ on, last: '', replaced: false });
      if (on) start();
      else {
        stop();
        set({ link: 'off', working: false });
      }
    },
  };
});

/** Turns the connection on again after a reload, when it was on. */
export function resumeConnector(): void {
  if (remembered() && !useConnector.getState().on) useConnector.getState().setOn(true);
}
