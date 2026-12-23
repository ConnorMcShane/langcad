// Everything the panel says about the backend, the local model and the cloud keys, in one place. Each state explains
// what it is and what the user can do next. No state starts a model or contacts a provider by itself.

import { DEFAULT_LOCAL_MODEL, DEFAULT_LOCAL_MODEL_NAME, LOCAL_PROVIDER, isCloud } from '../domain/config';
import { localModelRunning } from '../domain/gates';
import { useAssistant, getAssistantStore } from '../store';

const KEY_HELP: Record<'anthropic' | 'openai', { name: string; env: string; account: string }> = {
  anthropic: { name: 'Anthropic', env: 'ANTHROPIC_API_KEY', account: 'anthropic' },
  openai: { name: 'OpenAI', env: 'OPENAI_API_KEY', account: 'openai' },
};

export function displayNameFor(model: string, local: { models: { id: string; displayName: string }[] } | undefined): string {
  const known = local?.models.find((m) => m.id === model);
  if (known) return known.displayName.replace(/\s*\(.*\)\s*$/, '');
  return model === DEFAULT_LOCAL_MODEL ? DEFAULT_LOCAL_MODEL_NAME : model || 'the model';
}

export function BackendDown({ message }: { message?: string }) {
  const refresh = () => void getAssistantStore().getState().refresh();
  return (
    <section className="assistant-card is-warning" aria-labelledby="assistant-backend-title" data-testid="backend-down">
      <h3 id="assistant-backend-title">The assistant backend is not running</h3>
      <p>
        The assistant talks to a small program that runs on this Mac. The CAD app works without it. To start the assistant, open Terminal in the
        project folder, run <code>npm run dev:ai</code>, then choose Try again.
      </p>
      {message ? <p className="assistant-detail">{message}</p> : null}
      <div className="assistant-actions-row">
        <button type="button" className="btn" onClick={refresh} data-testid="backend-retry">
          Try again
        </button>
      </div>
    </section>
  );
}

export function NoKey({ provider }: { provider: 'anthropic' | 'openai' }) {
  const help = KEY_HELP[provider];
  return (
    <section className="assistant-card" aria-labelledby="assistant-key-title" data-testid="no-key">
      <h3 id="assistant-key-title">{help.name} is not set up</h3>
      <p>
        The backend found no API key for {help.name}. It reads <code>{help.env}</code> from the environment it was started in, or a macOS Keychain
        item with the service set in <code>apps/server/ai.config.json</code> and the account <code>{help.account}</code>.
      </p>
      <p>This page never asks for a key. After adding one, choose Check again.</p>
      <div className="assistant-actions-row">
        <button type="button" className="btn" onClick={() => void getAssistantStore().getState().refresh()}>
          Check again
        </button>
      </div>
    </section>
  );
}

export function KeychainLocked({ provider }: { provider: 'anthropic' | 'openai' }) {
  const help = KEY_HELP[provider];
  return (
    <section className="assistant-card is-warning" aria-labelledby="assistant-keychain-title" data-testid="keychain-locked">
      <h3 id="assistant-keychain-title">{help.name} key could not be read</h3>
      <p>
        The backend found that a key may be stored in the macOS Keychain, but the Keychain is locked or access to it was denied. This is not the
        same as having no key. Unlock the Keychain, or allow the backend access to the item, then choose Check again.
      </p>
      <div className="assistant-actions-row">
        <button type="button" className="btn" onClick={() => void getAssistantStore().getState().refresh()}>
          Check again
        </button>
      </div>
    </section>
  );
}

export function LocalModelStatus() {
  const provider = useAssistant((s) => s.provider);
  const model = useAssistant((s) => s.model);
  const local = useAssistant((s) => s.local);
  const backendUp = useAssistant((s) => s.backend.phase === 'up');
  const store = getAssistantStore();
  if (provider !== LOCAL_PROVIDER) return null;
  const name = displayNameFor(model, local);

  if (!local) return <p className="assistant-status-line">Checking the local model.</p>;
  const state = local.state;
  if (state.status === 'starting') {
    return (
      <section className="assistant-card is-busy" aria-busy="true" aria-live="off" data-testid="model-loading">
        <h3>Loading {name}</h3>
        <p>This can take a minute or two. The model uses a lot of memory on this Mac while it runs.</p>
        <div className="assistant-actions-row">
          <button type="button" className="btn" onClick={() => void store.getState().stopLocal()}>
            Cancel loading
          </button>
        </div>
      </section>
    );
  }
  if (state.status === 'stopping') {
    return <p className="assistant-status-line" data-testid="model-stopping">Stopping the local model.</p>;
  }
  if (localModelRunning(local, model)) {
    return (
      <div className="assistant-status-bar" data-testid="model-ready">
        <span className="assistant-dot" aria-hidden="true" />
        <span>{name} is running on this Mac.</span>
        <button type="button" className="btn btn-quiet" onClick={() => void store.getState().stopLocal()} data-testid="stop-model">
          Stop model
        </button>
      </div>
    );
  }

  const otherRunning = state.status === 'ready' ? displayNameFor(state.modelId, local) : undefined;
  if (state.status === 'failed') {
    return (
      <section className="assistant-card is-warning" data-testid="model-failed">
        <h3>{name} did not start</h3>
        <p className="assistant-detail">{state.reason}</p>
        <div className="assistant-actions-row">
          <button type="button" className="btn" disabled={!backendUp} onClick={() => void store.getState().startLocal()} data-testid="start-model">
            Try again
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="assistant-card" data-testid="model-stopped">
      <h3>{name} is not running</h3>
      <p>
        {otherRunning
          ? `${otherRunning} is running. Starting ${name} stops it. `
          : 'Nothing loads until you choose to start the model. '}
        Loading a model uses a lot of memory on this Mac.
      </p>
      <div className="assistant-actions-row">
        <button type="button" className="btn" disabled={!backendUp} onClick={() => void store.getState().startLocal()} data-testid="start-model">
          Start model
        </button>
      </div>
    </section>
  );
}

/** The one status block above the conversation: backend, connection, keys or the local model. */
export function StatusArea() {
  const backend = useAssistant((s) => s.backend);
  const online = useAssistant((s) => s.online);
  const provider = useAssistant((s) => s.provider);
  const providers = useAssistant((s) => s.providers);
  const modelsError = useAssistant((s) => s.modelsError);

  if (backend.phase === 'down') return <BackendDown message={backend.message} />;
  if (backend.phase === 'checking' && providers.length === 0) {
    return <p className="assistant-status-line">Checking the assistant backend.</p>;
  }
  if (isCloud(provider)) {
    if (!online) {
      return (
        <div className="assistant-status-bar is-warning" role="status">
          <span>You are offline. Cloud models are unavailable until the connection returns. Local models still work.</span>
        </div>
      );
    }
    const info = providers.find((p) => p.id === provider);
    if (info && !info.available && (provider === 'anthropic' || provider === 'openai')) {
      return info.reason?.startsWith('Keychain') ? <KeychainLocked provider={provider} /> : <NoKey provider={provider} />;
    }
  }
  const error = modelsError[provider];
  return (
    <>
      <LocalModelStatus />
      {error ? <p className="assistant-notice" role="status">Could not load the model list: {error}</p> : null}
    </>
  );
}
