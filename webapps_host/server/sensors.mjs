// Explicit unit conversions: an unknown or missing unit_of_measurement is invalid, never guessed.
export const UNITS = {
  W: { W: 1, kW: 1000 },
  kWh: { kWh: 1, Wh: 0.001 },
  '%': { '%': 1 },
  '°C': { '°C': 1 },
  'km/h': { 'km/h': 1, 'm/s': 3.6, mph: 1.609344 },
  mm: { mm: 1, cm: 10, in: 25.4 },
  'mm/h': { 'mm/h': 1, 'in/h': 25.4 },
  hPa: { hPa: 1, mbar: 1, Pa: 0.01, kPa: 10, inHg: 33.8639 },
  '°': { '°': 1 },
  lx: { lx: 1 },
  'W/m²': { 'W/m²': 1 },
  UV: { '': 1, UV: 1, 'UV index': 1, UVI: 1 },
  COP: { '': 1, COP: 1 },
  Kurve: { '': 1 },
  // On/off sources such as window contacts and low-battery flags: on is 1, off is 0.
  bool: { '': 1 },
};
/** Read-only sources: sensors, number helpers, binary sensors and climate entities (attributes only). */
export const ENTITY_ID = /^(?:sensor|input_number|binary_sensor|climate)\.[a-z0-9_]+$/;
export const DEFAULT_DOMAINS = ['sensor', 'input_number'];
export const domainOf = entityId => String(entityId).split('.')[0];
/** Domains a metric may use; a dataset widens this per metric (`domains`). */
export const domainsOf = spec => spec.domains ?? DEFAULT_DOMAINS;
const RANGES = { '%': [0, 100], '°': [0, 360] };
/** Several sensors are summed, which only makes sense for power and energy. */
export const SUMMABLE = new Set(['W', 'kWh']);
export const maxEntities = unit => SUMMABLE.has(unit) ? 6 : 1;
export const STATUSES = new Set(['ok', 'missing', 'unavailable', 'unknown', 'invalid', 'stale']);

/** Validate a mapping against the dataset's metric contract: allowed keys, fixed units, required keys.
 * An empty entity list means "not mapped": the metric is left out and visuals hide its card. */
export function validateMetrics(mapping, dataset) {
  if (mapping?.schemaVersion !== 1 || mapping.id !== dataset.id || !mapping.metrics || typeof mapping.metrics !== 'object') throw new Error(`Ungültige Konfiguration: ${dataset.id}`);
  for (const [key, value] of Object.entries(mapping.metrics)) {
    const spec = dataset.metrics[key];
    if (!spec) throw new Error(`Unbekannter Messwert: ${key}`);
    if (value?.unit !== spec.unit || !UNITS[value.unit] || !Array.isArray(value.entityIds) || value.entityIds.some(id => !ENTITY_ID.test(id) || !domainsOf(spec).includes(domainOf(id)))) throw new Error(`Ungültiger Messwert: ${key}`);
    if (value.attribute !== spec.attribute) throw new Error(`Ungültiges Attribut: ${key}`);
    if (!value.entityIds.length && spec.required) throw new Error(`Pflichtzuordnung fehlt: ${key}`);
    if (value.entityIds.length > maxEntities(spec.unit)) throw new Error(`Nur ${maxEntities(spec.unit)} Sensor erlaubt: ${key}`);
    if (value.staleAfterSeconds !== undefined && (!Number.isFinite(value.staleAfterSeconds) || value.staleAfterSeconds < 30 || value.staleAfterSeconds > 604_800)) throw new Error('Ungültige Aktualitätsgrenze');
  }
  for (const [key, spec] of Object.entries(dataset.metrics)) {
    if (spec.required && !mapping.metrics[key]) throw new Error(`Pflichtzuordnung fehlt: ${key}`);
  }
  return mapping;
}

export function readSensor(entityId, definition, states, now = Date.now(), connected = true) {
  const entity = states[entityId];
  // A JSON fragment's last_reported can be frozen since the last value change.
  // Only the live metadata subscription may certify it as a true HA report.
  const reportedAt = entity?.reported_time_cached ? null : entity?.last_reported ?? null;
  const cachedReportedAt = entity?.reported_time_cached ? entity?.last_reported ?? null : null;
  const verifiedAt = entity?.verified_at ?? null, updatedAt = entity?.last_updated ?? null;
  const freshnessBasis = reportedAt ? 'reported' : verifiedAt ? 'verified' : 'updated';
  const base = { entityId, label: entity?.attributes?.friendly_name ?? entityId, value: null, unit: definition.unit, status: 'missing', reportedAt, cachedReportedAt, verifiedAt, updatedAt, freshnessBasis };
  if (!entity) return base;
  if (entity.state === 'unavailable' || entity.state === 'unknown') return { ...base, status: entity.state };
  let value, factor;
  if (definition.unit === 'bool') {
    value = entity.state === 'on' ? 1 : entity.state === 'off' ? 0 : NaN;
    factor = 1;
  } else {
    // An attribute metric (e.g. a thermostat's target) reads that attribute and its own unit instead of the state.
    const state = String(definition.attribute ? entity.attributes?.[definition.attribute] ?? '' : entity.state ?? '').trim();
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(state)) return { ...base, status: 'invalid' };
    // HA reports climate attributes in the configured unit system and not every integration adds a unit attribute.
    factor = UNITS[definition.unit]?.[(definition.attribute ? entity.attributes?.temperature_unit ?? definition.unit : entity.attributes?.unit_of_measurement) ?? ''];
    value = Number(state) * factor;
  }
  const range = RANGES[definition.unit];
  if (factor === undefined || !Number.isFinite(value) || (range && (value < range[0] || value > range[1]))) return { ...base, status: 'invalid' };
  const timestamp = Date.parse(reportedAt ?? verifiedAt ?? updatedAt);
  const stale = !connected || !Number.isFinite(timestamp) || timestamp > now + 60_000 || now - timestamp > (definition.staleAfterSeconds ?? 300) * 1000;
  return { ...base, value, status: stale ? 'stale' : 'ok' };
}

/** One entry per mapped metric; unmapped metrics are absent, never zero. */
export function readMetrics(mapping, states, connection = 'connected', now = Date.now()) {
  const metrics = {};
  for (const [key, definition] of Object.entries(mapping.metrics)) {
    if (!definition.entityIds.length) continue;
    const sources = definition.entityIds.map(id => readSensor(id, definition, states, now, connection === 'connected'));
    const fault = sources.find(source => source.status !== 'ok');
    const available = sources.every(source => source.value !== null);
    metrics[key] = { key, label: definition.label, value: available ? sources.reduce((sum, source) => sum + source.value, 0) : null, unit: definition.unit, status: fault?.status ?? 'ok', sources, estimated: definition.estimated ?? false, detail: definition.detail ?? '' };
  }
  return metrics;
}

export function mappingEntities(mapping) { return [...new Set(Object.values(mapping.metrics).flatMap(m => m.entityIds))]; }
