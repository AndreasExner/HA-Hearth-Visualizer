import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateMapping, readSensor, buildSnapshot } from '../server/telemetry.mjs';
import { demoStates } from '../server/demo.mjs';
const config = validateMapping(JSON.parse(await readFile(new URL('../config/energy.json', import.meta.url))));
test('strict power units, zero remains zero and unavailable is never zero', () => {
  const d = { unit: 'W' }, time = new Date().toISOString();
  assert.equal(readSensor('x', d, { x: {state:'1.4',attributes:{unit_of_measurement:'kW'},last_updated:time} }).value, 1400);
  assert.equal(readSensor('x', d, { x: {state:'0',attributes:{unit_of_measurement:'W'},last_updated:time} }).value, 0);
  for (const state of ['unknown','unavailable','12abc','Infinity','']) assert.equal(readSensor('x', d, {x:{state, attributes:{unit_of_measurement:'W'}}}).value, null);
  assert.equal(readSensor('x', d, {x:{state:'12',attributes:{unit_of_measurement:'kWh'},last_updated:time}}).status,'invalid');
});
test('AC-grid house total includes subloads without battery/DC double count', () => {
  const data = buildSnapshot(config, demoStates(config));
  assert.equal(data.metrics.houseTotal.value, 3650);
  assert.equal(data.metrics.heatPump.value, 1350);
  assert.equal(data.metrics.houseOther.value, 1200);
  assert.equal(data.batteryDirectionConfirmed, false);
  assert.equal(buildSnapshot(config, demoStates(config), 'disconnected').metrics.houseTotal.value, null);
});
test('EV9 kW conversion, missing phase invalidates sum and residual', () => {
  const states = demoStates(config);
  states.sensor = undefined;
  states['sensor.ev9_ev_charging_power'].state = '2.3'; states['sensor.ev9_ev_charging_power'].attributes.unit_of_measurement = 'kW';
  let data = buildSnapshot(config, states);
  assert.equal(data.metrics.wallboxAnbau.value, 2300);
  assert.equal(data.metrics.houseOther.value, null); // impossible residual, not clamped to plausible fake reading
  delete states['sensor.shelly_warmepumpe_channel_b_power'];
  data = buildSnapshot(config, states);
  assert.equal(data.metrics.heatPump.value, null); assert.equal(data.metrics.houseOther.value, null);
});
test('mapping rejects command entities and invalid conventions', () => {
  const c = structuredClone(config); c.metrics.pv.entityIds = ['script.any']; assert.throws(() => validateMapping(c));
  c.metrics.pv.entityIds = ['sensor.pv']; c.batteryPositive = 'guess'; assert.throws(() => validateMapping(c));
});