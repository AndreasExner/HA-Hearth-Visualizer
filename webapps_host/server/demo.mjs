export function demoStates(mapping, now = Date.now()) {
  const values = { pv: 5800, inverter: 3900, batterySoc: 64, batteryPower: 1700, grid: 250, heatPump: 1350, wallboxCarport: 1100, wallboxAnbau: 0, dailyYield: 18.7, peak: 6800 };
  return Object.fromEntries(Object.entries(mapping.metrics).flatMap(([key, definition]) => definition.entityIds.map(id => [id, { entity_id: id, state: String((values[key] ?? 0) / definition.entityIds.length), last_updated: new Date(now).toISOString(), attributes: { unit_of_measurement: definition.unit, friendly_name: definition.label } }])));
}