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
  // A JSON fragment's last_reported can be frozen since the last value change.
  // Only the live metadata subscription may certify it as a true HA report.
  const reportedAt = entity?.reported_time_cached ? null : entity?.last_reported ?? null;
  const cachedReportedAt = entity?.reported_time_cached ? entity?.last_reported ?? null : null;
  const verifiedAt = entity?.verified_at ?? null, updatedAt = entity?.last_updated ?? null;
  const freshnessBasis = reportedAt ? 'reported' : verifiedAt ? 'verified' : 'updated';
  const base = { entityId, label: entity?.attributes?.friendly_name ?? entityId, value: null, unit: definition.unit, status: 'missing', reportedAt, cachedReportedAt, verifiedAt, updatedAt, freshnessBasis };
  if (!entity) return base;
  if (entity.state === 'unavailable' || entity.state === 'unknown') return { ...base, status: entity.state };
  const state = String(entity.state ?? '').trim();
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(state)) return { ...base, status: 'invalid' };
  const factor = UNITS[definition.unit]?.[entity.attributes?.unit_of_measurement];
  const value = Number(state) * factor;
  if (factor === undefined || !Number.isFinite(value) || (definition.unit === '%' && (value < 0 || value > 100))) return { ...base, status: 'invalid' };
  const timestamp = Date.parse(reportedAt ?? verifiedAt ?? updatedAt);
  const stale = !connected || !Number.isFinite(timestamp) || timestamp > now + 60_000 || now - timestamp > (definition.staleAfterSeconds ?? 300) * 1000;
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
  const totalStatus = totalValid ? total >= -100 ? 'ok' : 'invalid' : [inverter, grid].find(m => m.status !== 'ok').status;
  const totalReason = totalValid ? total < -100 ? 'Widersprüchliche AC-/Netzbilanz.' : '' : `Berechnung wartet auf: ${[inverter, grid].filter(m => m.status !== 'ok').map(m => `${m.label} (${m.status})`).join(', ')}.`;
  metrics.houseTotal = { key: 'houseTotal', label: 'Haus · Gesamt', value: total !== null && total >= -100 ? Math.max(0, total) : null, unit: 'W', status: totalStatus, sources: [...inverter.sources, ...grid.sources], estimated: true, detail: `${totalReason} Bilanz aus Wechselrichter-AC minus Netzeinspeisung. Enthält Wärmepumpe und Wallboxen. Zeitversatz/weitere Erzeuger können die Bilanz verfälschen; PV-DC und Speicher nicht zusätzlich addiert.`.trim() };
  const consumers = [metrics.heatPump, metrics.wallboxCarport, metrics.wallboxAnbau];
  const residualValid = metrics.houseTotal.status === 'ok' && consumers.every(m => m.status === 'ok');
  const residual = residualValid ? metrics.houseTotal.value - consumers.reduce((sum, m) => sum + m.value, 0) : null;
  const residualInputs = [metrics.houseTotal, ...consumers];
  const residualStatus = residualValid ? residual >= -100 ? 'ok' : 'invalid' : residualInputs.find(m => m.status !== 'ok').status;
  const residualReason = residualValid ? residual < -100 ? 'Teilwerte überschreiten den Gesamtverbrauch.' : '' : `Berechnung wartet auf: ${residualInputs.filter(m => m.status !== 'ok').map(m => `${m.label} (${m.status})`).join(', ')}.`;
  metrics.houseOther = { key: 'houseOther', label: 'Übriges Haus · Schätzung', value: residual !== null && residual >= -100 ? Math.max(0, residual) : null, unit: 'W', status: residualStatus, sources: [...metrics.houseTotal.sources, ...consumers.flatMap(m => m.sources)], estimated: true, detail: `${residualReason} Restwert nach Abzug WP/Wallboxen. Wegen Fahrzeug-Telemetrie und Zeitversatz nur Schätzung; bei fehlenden oder widersprüchlichen Daten keine Zahl.`.trim() };
  return { schemaVersion: 1, appId: 'energy', mode, connection, generatedAt: new Date(now).toISOString(), batteryDirectionConfirmed: mapping.batteryPositive !== 'unknown', metrics, notes: ['PV ist DC; Haus-Gesamtverbrauch wird aus AC und Netzbilanz geschätzt.', 'WP und Wallboxen sind Teil des Hausgesamtverbrauchs, keine zusätzlichen Summanden.', 'EV9-Leistung stammt vom Fahrzeug und kann verzögert sein.', ...(mapping.batteryPositive === 'unknown' ? ['Batterie-Vorzeichen noch nicht bestätigt: keine Lade-/Entladerichtung.'] : [])] };
}

export function mappingEntities(mapping) { return [...new Set(Object.values(mapping.metrics).flatMap(m => m.entityIds))]; }
export { STATUSES };