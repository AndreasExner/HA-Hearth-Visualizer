const UNITS = { W: { W: 1, kW: 1000 }, kWh: { kWh: 1, Wh: 0.001 }, '%': { '%': 1 } };
const STATUSES = new Set(['ok', 'missing', 'unavailable', 'unknown', 'invalid', 'stale']);

export function validateMapping(mapping) {
  if (mapping?.schemaVersion !== 1 || mapping.id !== 'energy' || !mapping.metrics) throw new Error('Ungültige Energie-Konfiguration');
  if (!['unknown', 'charge', 'discharge'].includes(mapping.batteryPositive) || !['export', 'import'].includes(mapping.gridPositive)) throw new Error('Ungültige Vorzeichenkonfiguration');
  for (const [key, value] of Object.entries(mapping.metrics)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || !UNITS[value.unit] || !Array.isArray(value.entityIds) || !value.entityIds.length || value.entityIds.some(id => !/^sensor\.[a-z0-9_]+$/.test(id))) throw new Error(`Ungültiger Messwert: ${key}`);
    if (value.staleAfterSeconds !== undefined && (!Number.isFinite(value.staleAfterSeconds) || value.staleAfterSeconds < 30)) throw new Error('Ungültige Aktualitätsgrenze');
  }
  for (const key of ['pv', 'inverter', 'grid', 'batterySoc', 'batteryPower', 'heatPump', 'wallboxCarport', 'wallboxAnbau']) {
    if (!mapping.metrics[key]) throw new Error(`Pflichtzuordnung fehlt: ${key}`);
  }
  return mapping;
}

export function readSensor(entityId, definition, states, now = Date.now(), connected = true) {
  const entity = states[entityId];
  const base = { entityId, label: entity?.attributes?.friendly_name ?? entityId, value: null, unit: definition.unit, status: 'missing', reportedAt: entity?.last_reported ?? entity?.last_updated ?? null };
  if (!entity) return base;
  if (entity.state === 'unavailable' || entity.state === 'unknown') return { ...base, status: entity.state };
  const state = String(entity.state ?? '').trim();
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(state)) return { ...base, status: 'invalid' };
  const factor = UNITS[definition.unit]?.[entity.attributes?.unit_of_measurement];
  const value = Number(state) * factor;
  if (factor === undefined || !Number.isFinite(value) || (definition.unit === '%' && (value < 0 || value > 100))) return { ...base, status: 'invalid' };
  const timestamp = Date.parse(base.reportedAt);
  const stale = !connected || !Number.isFinite(timestamp) || now - timestamp > (definition.staleAfterSeconds ?? 300) * 1000;
  return { ...base, value, status: stale ? 'stale' : 'ok' };
}

export function buildSnapshot(mapping, states, connection = 'connected', mode = 'live', now = Date.now()) {
  const metrics = {};
  for (const [key, definition] of Object.entries(mapping.metrics)) {
    const sources = definition.entityIds.map(id => readSensor(id, definition, states, now, connection === 'connected'));
    const fault = sources.find(source => source.status !== 'ok');
    const available = sources.every(source => source.value !== null);
    metrics[key] = { key, label: definition.label, value: available ? sources.reduce((sum, source) => sum + source.value, 0) : null, unit: definition.unit, status: fault?.status ?? 'ok', sources, estimated: definition.estimated ?? false, detail: definition.detail ?? '' };
  }
  if (mapping.gridPositive === 'import' && metrics.grid.value !== null) metrics.grid.value *= -1;
  if (mapping.batteryPositive === 'discharge' && metrics.batteryPower.value !== null) metrics.batteryPower.value *= -1;
  const inverter = metrics.inverter;
  const grid = metrics.grid;
  const totalValid = inverter.status === 'ok' && grid.status === 'ok';
  const total = totalValid ? inverter.value - grid.value : null;
  metrics.houseTotal = { key: 'houseTotal', label: 'Haus · Gesamt', value: total !== null && total >= -100 ? Math.max(0, total) : null, unit: 'W', status: totalValid && total >= -100 ? 'ok' : 'missing', sources: [...inverter.sources, ...grid.sources], estimated: true, detail: 'Bilanz aus Wechselrichter-AC minus Netzeinspeisung. Enthält Wärmepumpe und Wallboxen. Zeitversatz/weitere Erzeuger können die Bilanz verfälschen; PV-DC und Speicher nicht zusätzlich addiert.' };
  const consumers = [metrics.heatPump, metrics.wallboxCarport, metrics.wallboxAnbau];
  const residualValid = metrics.houseTotal.status === 'ok' && consumers.every(m => m.status === 'ok');
  const residual = residualValid ? metrics.houseTotal.value - consumers.reduce((sum, m) => sum + m.value, 0) : null;
  metrics.houseOther = { key: 'houseOther', label: 'Übriges Haus · Schätzung', value: residual !== null && residual >= -100 ? Math.max(0, residual) : null, unit: 'W', status: residual !== null && residual >= -100 ? 'ok' : 'missing', sources: [...metrics.houseTotal.sources, ...consumers.flatMap(m => m.sources)], estimated: true, detail: 'Restwert nach Abzug WP/Wallboxen. Wegen Fahrzeug-Telemetrie und Zeitversatz nur Schätzung; bei fehlenden oder widersprüchlichen Daten keine Zahl.' };
  return { schemaVersion: 1, appId: 'energy', mode, connection, generatedAt: new Date(now).toISOString(), batteryDirectionConfirmed: mapping.batteryPositive !== 'unknown', metrics, notes: ['PV ist DC; Haus-Gesamtverbrauch wird aus AC und Netzbilanz geschätzt.', 'WP und Wallboxen sind Teil des Hausgesamtverbrauchs, keine zusätzlichen Summanden.', 'EV9-Leistung stammt vom Fahrzeug und kann verzögert sein.', ...(mapping.batteryPositive === 'unknown' ? ['Batterie-Vorzeichen noch nicht bestätigt: keine Lade-/Entladerichtung.'] : [])] };
}

export function mappingEntities(mapping) { return [...new Set(Object.values(mapping.metrics).flatMap(m => m.entityIds))]; }
export { STATUSES };