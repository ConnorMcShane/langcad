// Settings to try for local models (benchmarks/local-ai/profiles.json). A profile is a model of the app's config with a few changes, so
// the app's own config stays as it is until a profile has won.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseConfig, DEFAULT_CONFIG_PATH, type AiConfig } from '@cad/server';
import { ROOT } from './store';

export interface Profile {
  /** A model of the app's config. */
  readonly base: string;
  readonly env?: Readonly<Record<string, string>>;
  /** Anything else replaces the same field of the model. */
  readonly [field: string]: unknown;
}

export const PROFILES = join(ROOT, 'benchmarks/local-ai/profiles.json');
export const LOCAL_RESULTS = join(ROOT, 'benchmarks/local-ai/results');

export function profiles(path = PROFILES): Readonly<Record<string, Profile>> {
  return (JSON.parse(readFileSync(path, 'utf8')) as { profiles: Record<string, Profile> }).profiles;
}

/** The app's config with this one model in it, under the name of the profile. */
export function configFor(name: string, profile: Profile, raw: unknown = JSON.parse(readFileSync(process.env.CAD_AI_CONFIG ?? DEFAULT_CONFIG_PATH, 'utf8'))): AiConfig {
  const app = raw as { llama: { models: { id: string; displayName: string }[] } };
  const model = app.llama.models.find((m) => m.id === profile.base);
  if (!model) throw new Error(`The profile '${name}' builds on '${profile.base}', which is not in the app's config.`);
  const { base: _base, env: _env, ...changes } = profile;
  return parseConfig({ ...app, llama: { ...app.llama, startupTimeoutSec: 600, models: [{ ...model, displayName: `${model.displayName.replace(/ \(.*\)$/, '')}, ${name}`, ...changes, id: name }] } });
}

