// The page's one assistant store, created on first use with the real client. Nothing touches the network until
// a component asks for the state, and then only the local backend's health and status routes are read.

import { useStore } from 'zustand';
import { createAssistantClient } from '../client/assistant-client';
import { modelling } from '../../modelling/runtime';
import { backendBaseUrl } from '../domain/config';
import { CadToolBridge } from '../cad/tool-bridge';
import { registerInspectModel } from '../cad/inspect-model';
import { registerSetParameter } from '../cad/set-parameter';
import { registerCreateExtrudedRectangle } from '../cad/create-extruded-rectangle';
import { registerCreateExtrudedCircle } from '../cad/create-extruded-circle';
import { registerCreateExtrudedPolygon } from '../cad/create-extruded-polygon';
import { registerCutCircularHole } from '../cad/cut-circular-hole';
import { registerRevolveSketchProfile } from '../cad/revolve-sketch-profile';
import { createConversationStore, type ConversationStore, type ConversationStoreApi } from './conversation-store';

let instance: ConversationStoreApi | undefined;
/** The app-side execution boundary shared by the assistant and modelling controller. */
export const assistantCadBridge = new CadToolBridge(modelling);
registerInspectModel(assistantCadBridge);
// The tools below are DEPRECATED (2026-12-21) in favour of the intermediate representation language. They still run
// until the IR path covers them; see docs/architecture/AI_CAD_INSTRUCTION_SYSTEM.md. Do not register new ones.
registerSetParameter(assistantCadBridge);
registerCreateExtrudedRectangle(assistantCadBridge);
registerCreateExtrudedCircle(assistantCadBridge);
registerCreateExtrudedPolygon(assistantCadBridge);
registerCutCircularHole(assistantCadBridge);
registerRevolveSketchProfile(assistantCadBridge);

export function getAssistantStore(): ConversationStoreApi {
  instance ??= createConversationStore({ client: createAssistantClient({ baseUrl: backendBaseUrl() }), toolBridge: assistantCadBridge });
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
