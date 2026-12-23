// The page's one assistant store, created on first use with the real client. Nothing touches the network until
// a component asks for the state, and then only the local backend's health and status routes are read.

import { useStore } from 'zustand';
import { createAssistantClient } from '../client/assistant-client';
import { buildDraft, modelling } from '../../modelling/runtime';
import { backendBaseUrl } from '../domain/config';
import { createAssistantCad } from '../cad/assistant-cad';
import { createConversationStore, type ConversationStore, type ConversationStoreApi } from './conversation-store';

let instance: ConversationStoreApi | undefined;

export function getAssistantStore(): ConversationStoreApi {
  instance ??= createConversationStore({ client: createAssistantClient({ baseUrl: backendBaseUrl() }), cad: createAssistantCad(modelling, buildDraft) });
  return instance;
}

export function useAssistant<T>(selector: (s: ConversationStore) => T): T {
  return useStore(getAssistantStore(), selector);
}

/** Keeps the store's online flag in step with the browser. Returns the disposer. */
export function followConnectivity(store: ConversationStoreApi, target: Window = window): () => void {
  const sync = () => store.getState().setOnline(target.navigator.onLine);
  const onOnline = () => {
    sync();
    void store.getState().refresh();
  };
  sync();
  target.addEventListener('online', onOnline);
  target.addEventListener('offline', sync);
  return () => {
    target.removeEventListener('online', onOnline);
    target.removeEventListener('offline', sync);
  };
}
