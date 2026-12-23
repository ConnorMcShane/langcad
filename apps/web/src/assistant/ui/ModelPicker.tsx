// Chooses the provider and model. Local models are listed first, under "Runs on this Mac". Cloud providers are listed
// under "Sent to a company", so the difference is visible before anything is sent.

import { useId } from 'react';
import { CLOUD_PROVIDERS, DEFAULT_LOCAL_MODEL, DEFAULT_LOCAL_MODEL_NAME, LOCAL_PROVIDER, isCloud } from '../domain/config';
import type { ProviderChoice } from '../protocol/responses';
import { useAssistant, getAssistantStore } from '../store';

const GROUP_LABEL: Record<ProviderChoice, string> = {
  llamacpp: 'Runs on this Mac',
  anthropic: 'Sent to Anthropic, a company',
  openai: 'Sent to OpenAI, a company',
};

const GROUP_NAME: Record<ProviderChoice, string> = { llamacpp: 'this Mac', anthropic: 'Anthropic', openai: 'OpenAI' };

const SEP = '|';

interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

export function ModelPicker() {
  const id = useId();
  const provider = useAssistant((s) => s.provider);
  const model = useAssistant((s) => s.model);
  const providers = useAssistant((s) => s.providers);
  const modelsByProvider = useAssistant((s) => s.modelsByProvider);
  const local = useAssistant((s) => s.local);
  const busy = useAssistant((s) => s.turn !== undefined);
  const cloudListMissing = isCloud(provider) && (modelsByProvider[provider]?.length ?? 0) === 0 && providers.find((p) => p.id === provider)?.available === true;

  const groups: { provider: ProviderChoice; options: Option[] }[] = [];

  const localModels = modelsByProvider[LOCAL_PROVIDER] ?? [];
  const localOptions: Option[] = localModels.length > 0
    ? localModels.map((m) => ({ value: `${LOCAL_PROVIDER}${SEP}${m.id}`, label: m.displayName ?? m.id }))
    : (local?.models ?? []).map((m) => ({ value: `${LOCAL_PROVIDER}${SEP}${m.id}`, label: m.displayName }));
  if (localOptions.length === 0) localOptions.push({ value: `${LOCAL_PROVIDER}${SEP}${DEFAULT_LOCAL_MODEL}`, label: `${DEFAULT_LOCAL_MODEL_NAME} (local, default)` });
  groups.push({ provider: LOCAL_PROVIDER, options: localOptions });

  for (const p of CLOUD_PROVIDERS) {
    const info = providers.find((x) => x.id === p);
    const models = modelsByProvider[p] ?? [];
    const options: Option[] = models.map((m) => ({ value: `${p}${SEP}${m.id}`, label: m.displayName ?? m.id }));
    if (options.length === 0) {
      // A cloud provider's list is loaded only when the user asks (the button below), never when it is chosen.
      // Selectable, so the provider can be chosen and its status explained. Choosing it contacts nothing.
      if (info?.available) options.push({ value: `${p}${SEP}`, label: 'Model list not loaded' });
      else options.push({ value: `${p}${SEP}`, label: 'No key on the backend (see below)' });
    }
    groups.push({ provider: p, options });
  }

  const value = `${provider}${SEP}${model}`;
  const selectedInList = groups.some((g) => g.options.some((o) => o.value === value));

  return (
    <div className="assistant-picker">
      <label htmlFor={`${id}-model`} className="sr-only">
        Model
      </label>
      <select
        id={`${id}-model`}
        className="assistant-select"
        value={value}
        disabled={busy}
        aria-describedby={`${id}-note`}
        data-testid="model-picker"
        onChange={(e) => {
          const [next, nextModel] = e.target.value.split(SEP);
          if (next === undefined) return;
          void getAssistantStore().getState().chooseModel(next as ProviderChoice, nextModel || undefined);
        }}
      >
        {!selectedInList ? <option value={value}>{model || 'Choose a model'}</option> : null}
        {groups.map((g) => (
          <optgroup key={g.provider} label={GROUP_LABEL[g.provider]}>
            {g.options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {cloudListMissing ? (
        <div className="assistant-list-action">
          <button
            type="button"
            className="btn"
            data-testid="load-models"
            disabled={busy}
            onClick={() => void getAssistantStore().getState().loadModels(provider)}
          >
            Load models from {GROUP_NAME[provider]}
          </button>
          <p className="assistant-hint">Loading the list contacts {GROUP_NAME[provider]}, a company. No messages are sent to it.</p>
        </div>
      ) : null}
      {/* On this Mac the sharing note below already says so; it is kept for screen readers. */}
      <p id={`${id}-note`} className={isCloud(provider) ? 'assistant-hint' : 'sr-only'}>
        {isCloud(provider) ? 'Cloud model. Read the note below before sending.' : 'Runs on this Mac.'}
      </p>
    </div>
  );
}
