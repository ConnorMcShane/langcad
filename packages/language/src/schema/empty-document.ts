import { DOCUMENT_FORMAT, SCHEMA_VERSION, type ModelDocument } from './types';

/** A model without parameters or steps. */
export function emptyDocument(id = 'doc-untitled', name = 'Untitled part'): ModelDocument {
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    displayLengthUnit: 'mm',
    parameters: [],
    features: [],
    rollbackFeatureId: null,
    bodies: [],
    configurations: [{ id: 'default', name: 'Default', parameterOverrides: {}, suppressionOverrides: {} }],
    activeConfigurationId: 'default',
    components: [],
  };
}
