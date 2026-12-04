import { energy } from './energy.mjs';
import { weather } from './weather.mjs';
import { heatpump } from './heatpump.mjs';
import { house } from './house.mjs';
import { mappingEntities } from '../sensors.mjs';

/** Server-side data contracts. A visual names one in its manifest (`dataSource`); it never names entities. */
export const DATASETS = { energy, weather, heatpump, house };
export const datasetIds = Object.keys(DATASETS);
export const hasDataset = id => Object.hasOwn(DATASETS, id);

export const validateMapping = (id, mapping) => DATASETS[id].validate(mapping);
export const buildSnapshot = (id, mapping, states, connection, mode, now) => DATASETS[id].build(mapping, states, connection, mode, now);

/** Entity ids of every mapped dataset, for the single Home Assistant subscription. */
export const allEntities = mappings => [...new Set(Object.values(mappings).flatMap(mappingEntities))];

export function demoStates(id, mapping, now = Date.now()) {
  const values = DATASETS[id].demo;
  return Object.fromEntries(Object.entries(mapping.metrics).flatMap(([key, definition]) => definition.entityIds.map(entityId => {
    const value = (values[key] ?? 0) / definition.entityIds.length;
    const attributes = { unit_of_measurement: ['UV', 'COP', 'Kurve', 'bool'].includes(definition.unit) ? '' : definition.unit, friendly_name: definition.label, ...(definition.attribute ? { [definition.attribute]: value, temperature_unit: definition.unit } : {}) };
    const state = definition.unit === 'bool' ? (value > 0 ? 'on' : 'off') : definition.attribute ? 'heat' : String(value);
    return [entityId, { entity_id: entityId, state, last_updated: new Date(now).toISOString(), attributes }];
  })));
}
