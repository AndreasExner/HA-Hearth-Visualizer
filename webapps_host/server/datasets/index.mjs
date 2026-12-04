import { energy } from './energy.mjs';
import { weather } from './weather.mjs';
import { heatpump } from './heatpump.mjs';
import { mappingEntities } from '../sensors.mjs';

/** Server-side data contracts. A visual names one in its manifest (`dataSource`); it never names entities. */
export const DATASETS = { energy, weather, heatpump };
export const datasetIds = Object.keys(DATASETS);
export const hasDataset = id => Object.hasOwn(DATASETS, id);

export const validateMapping = (id, mapping) => DATASETS[id].validate(mapping);
export const buildSnapshot = (id, mapping, states, connection, mode, now) => DATASETS[id].build(mapping, states, connection, mode, now);

/** Entity ids of every mapped dataset, for the single Home Assistant subscription. */
export const allEntities = mappings => [...new Set(Object.values(mappings).flatMap(mappingEntities))];

export function demoStates(id, mapping, now = Date.now()) {
  const values = DATASETS[id].demo;
  return Object.fromEntries(Object.entries(mapping.metrics).flatMap(([key, definition]) => definition.entityIds.map(entityId => [entityId, { entity_id: entityId, state: String((values[key] ?? 0) / definition.entityIds.length), last_updated: new Date(now).toISOString(), attributes: { unit_of_measurement: ['UV', 'COP', 'Kurve'].includes(definition.unit) ? '' : definition.unit, friendly_name: definition.label } }])));
}
