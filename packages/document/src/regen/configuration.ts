// Configurations are overlays on the base document: parameter expressions and suppression
// states that replace the base values. The base document is never modified.

import type { Configuration, Feature, Id, ModelDocument } from '../schema/types';

export function findConfiguration(doc: ModelDocument, configurationId?: Id): Configuration | undefined {
  const id = configurationId ?? doc.activeConfigurationId;
  return doc.configurations.find((c) => c.id === id);
}

/** Returns the document with the configuration's overrides applied. Unknown ids leave it as is. */
export function applyConfiguration(doc: ModelDocument, configurationId?: Id): ModelDocument {
  const cfg = findConfiguration(doc, configurationId);
  if (!cfg) return doc;
  return {
    ...doc,
    parameters: doc.parameters.map((p) => {
      const override = cfg.parameterOverrides[p.id];
      return override !== undefined ? { ...p, expr: override } : p;
    }),
    features: doc.features.map((f): Feature => {
      const override = cfg.suppressionOverrides[f.id];
      return override !== undefined ? ({ ...f, suppressed: override } as Feature) : f;
    }),
  };
}
