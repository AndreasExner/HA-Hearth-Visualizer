import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readSensor } from '../server/sensors.mjs';
import { validateMapping as validate, buildSnapshot as build, demoStates as demo } from '../server/datasets/index.mjs';
const validateMapping = mapping => validate('energy', mapping), buildSnapshot = (...args) => build('energy', ...args), demoStates = mapping => demo('energy', mapping);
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

test('unmapped optional metrics disappear instead of showing zero, required ones are enforced', () => {
  const partial = structuredClone(config);
  partial.metrics.wallboxAnbau.entityIds = [];
  delete partial.metrics.batterySoc; delete partial.metrics.batteryPower;
  validateMapping(partial);
  const data = buildSnapshot(partial, demoStates(partial));
  for (const key of ['wallboxAnbau', 'batterySoc', 'batteryPower']) assert.equal(key in data.metrics, false);
  assert.equal(data.metrics.houseOther.value, 3650 - 1350 - 1100);
  assert.ok(!data.notes.some(note => /EV9|Batterie-Vorzeichen/.test(note)));
  for (const key of ['heatPump', 'wallboxCarport']) delete partial.metrics[key];
  assert.equal('houseOther' in buildSnapshot(partial, demoStates(partial)).metrics, false);
  for (const key of ['pv', 'inverter', 'grid']) { const broken = structuredClone(config); delete broken.metrics[key]; assert.throws(() => validateMapping(broken), /Pflichtzuordnung/); broken.metrics[key] = { ...config.metrics[key], entityIds: [] }; assert.throws(() => validateMapping(broken), /Pflichtzuordnung/); }
  const unknown = structuredClone(config); unknown.metrics.extra = { ...config.metrics.pv }; assert.throws(() => validateMapping(unknown), /Unbekannt/);
  const unit = structuredClone(config); unit.metrics.pv.unit = 'kWh'; assert.throws(() => validateMapping(unit), /Ungültiger Messwert/);
});

test('weather-style units convert explicitly and reject out-of-range values', () => {
  const at = new Date().toISOString(), state = (value, unit) => ({ x: { state: value, attributes: unit === undefined ? {} : { unit_of_measurement: unit }, last_updated: at } });
  assert.equal(readSensor('x', { unit: 'km/h' }, state('10', 'm/s')).value, 36);
  assert.equal(readSensor('x', { unit: 'hPa' }, state('101325', 'Pa')).value, 1013.25);
  assert.equal(readSensor('x', { unit: '°C' }, state('50', '°F')).status, 'invalid');
  assert.equal(readSensor('x', { unit: '°' }, state('361', '°')).status, 'invalid');
  assert.equal(readSensor('x', { unit: '°' }, state('0', '°')).value, 0);
  assert.equal(readSensor('x', { unit: 'UV' }, state('4.2')).value, 4.2);
  assert.equal(readSensor('x', { unit: 'W' }, state('4.2')).status, 'invalid');
});

test('weather dataset: bundled mapping is valid, demo is complete, unmapped metrics are absent', async () => {
  const mapping = JSON.parse(await readFile(new URL('../config/weather.json', import.meta.url), 'utf8'));
  validate('weather', mapping);
  const data = build('weather', mapping, demo('weather', mapping));
  assert.equal(data.appId, 'weather');
  assert.equal(Object.keys(data.metrics).length, 15);
  for (const metric of Object.values(data.metrics)) assert.equal(metric.status, 'ok', metric.key);
  assert.equal(data.metrics.windDirection.value, 225);
  assert.equal(data.metrics.uvIndex.value, 2.4);
  const partial = structuredClone(mapping);
  partial.metrics.terraceTemperature.entityIds = []; delete partial.metrics.rainRate;
  validate('weather', partial);
  const reduced = build('weather', partial, demo('weather', partial));
  assert.equal('terraceTemperature' in reduced.metrics || 'rainRate' in reduced.metrics, false);
  const wrongId = structuredClone(mapping); wrongId.id = 'energy'; assert.throws(() => validate('weather', wrongId));
});

test('ISO offsets represent equal instants; confirmed unchanged zero is current but old device report is stale', () => {
  const now=Date.parse('2026-11-28T19:40:01+01:00');
  const source={state:'0',attributes:{unit_of_measurement:'W'},last_updated:'2026-11-28T16:39:39Z',verified_at:'2026-11-28T18:39:59Z'};
  let result=readSensor('x',{unit:'W'},{x:source},now);
  assert.equal(result.status,'ok'); assert.equal(result.value,0); assert.equal(result.freshnessBasis,'verified');
  assert.equal(result.reportedAt,null); assert.equal(result.updatedAt,source.last_updated);
  result=readSensor('x',{unit:'W'},{x:{...source,verified_at:'2026-11-28T19:39:59+01:00'}},now);
  assert.equal(result.status,'ok');
  assert.equal(readSensor('x',{unit:'W'},{x:{...source,last_reported:'2026-11-28T16:39:39Z'}},now).status,'stale');
  assert.equal(readSensor('x',{unit:'W'},{x:source},now,false).status,'stale');
  assert.equal(readSensor('x',{unit:'W'},{x:{...source,verified_at:'2026-11-28T19:40:01Z'}},now).status,'stale');
});

test('stale inverter and unchanged charging zero block residual until HA confirms current state', () => {
  const states=demoStates(config), now=Date.now();
  for (const id of ['sensor.inverter_wirkleistung','sensor.goe_059257_nrg_11','sensor.ev9_ev_charging_power']) {
    delete states[id].last_reported;
    states[id].last_updated=new Date(now-2*3600_000).toISOString();
  }
  let data=buildSnapshot(config,states,'connected','live',now);
  assert.equal(data.metrics.houseOther.value,null); assert.equal(data.metrics.houseOther.status,'stale');
  assert.match(data.metrics.houseOther.detail,/Berechnung wartet/);
  for(const entity of Object.values(states))entity.verified_at=new Date(now).toISOString();
  data=buildSnapshot(config,states,'connected','live',now);
  assert.equal(data.metrics.houseOther.value,1200); assert.equal(data.metrics.houseOther.status,'ok');
});
test('heat pump dataset: bundled mapping is valid, counters convert from Wh, number helpers are accepted', async () => {
  const mapping = JSON.parse(await readFile(new URL('../config/heatpump.json', import.meta.url), 'utf8'));
  validate('heatpump', mapping);
  const data = build('heatpump', mapping, demo('heatpump', mapping));
  assert.equal(data.appId, 'heatpump');
  assert.equal(Object.keys(data.metrics).length, 18);
  for (const metric of Object.values(data.metrics)) assert.equal(metric.status, 'ok', metric.key);
  assert.equal(data.metrics.power.value, 1350);
  assert.equal(data.metrics.power.sources.length, 3);
  assert.equal(data.metrics.brineFlow.sources[0].entityId.startsWith('input_number.'), true);
  const at = new Date().toISOString();
  const counter = { x: { state: '13000', attributes: { unit_of_measurement: 'Wh' }, last_updated: at } };
  assert.equal(readSensor('x', { unit: 'kWh' }, counter).value, 13);
  assert.equal(readSensor('x', { unit: 'COP' }, { x: { state: '4.0', attributes: {}, last_updated: at } }).value, 4);
  assert.equal(readSensor('x', { unit: 'Kurve' }, { x: { state: '0.7', attributes: {}, last_updated: at } }).value, 0.7);
  const foreign = structuredClone(mapping); foreign.metrics.flowActual.entityIds = ['climate.exnerhesel_zone_1_circuit_0_climate'];
  assert.throws(() => validate('heatpump', foreign), /Ungültiger Messwert/);
  const tooMany = structuredClone(mapping); tooMany.metrics.bufferTop.entityIds = ['sensor.a', 'sensor.b'];
  assert.throws(() => validate('heatpump', tooMany), /Nur 1 Sensor/);
});
test('house dataset: bundled mapping is valid, on/off and attribute values are read, wrong entity types are refused', async () => {
  const mapping = JSON.parse(await readFile(new URL('../config/house.json', import.meta.url), 'utf8'));
  validate('house', mapping);
  const data = build('house', mapping, demo('house', mapping));
  assert.equal(data.appId, 'house');
  assert.equal(Object.keys(data.metrics).length, 62);
  for (const metric of Object.values(data.metrics)) assert.equal(metric.status, 'ok', metric.key);
  assert.equal(data.metrics.gaestewcWindow.value, 1);
  assert.equal(data.metrics.badWindow.value, 0);
  assert.equal(data.metrics.bueroSetpoint2.value, 18);
  assert.equal(data.metrics.esszimmerSetpoint.sources[0].entityId, 'climate.esszimmer_heizkorper');
  // The valve's own measured temperature is not a metric at all.
  assert.equal(Object.keys(mapping.metrics).some(key => /current|valveTemp/i.test(key)), false);
  assert.equal('esszimmerTemp' in mapping.metrics, false);

  const at = new Date().toISOString();
  const contact = state => ({ x: { state, attributes: {}, last_updated: at } });
  assert.equal(readSensor('x', { unit: 'bool' }, contact('on')).value, 1);
  assert.equal(readSensor('x', { unit: 'bool' }, contact('off')).value, 0);
  assert.equal(readSensor('x', { unit: 'bool' }, contact('maybe')).status, 'invalid');
  assert.equal(readSensor('x', { unit: 'bool' }, contact('unavailable')).status, 'unavailable');
  const thermostat = { x: { state: 'heat', attributes: { temperature: 19.5, current_temperature: 25.4 }, last_updated: at } };
  assert.equal(readSensor('x', { unit: '°C', attribute: 'temperature' }, thermostat).value, 19.5);
  assert.equal(readSensor('x', { unit: '°C', attribute: 'temperature' }, { x: { ...thermostat.x, attributes: {} } }).status, 'invalid');

  const wrongType = structuredClone(mapping); wrongType.metrics.badTemp.entityIds = ['climate.bad_heizkorper'];
  assert.throws(() => validate('house', wrongType), /Ungültiger Messwert/);
  const sensorForThermostat = structuredClone(mapping); sensorForThermostat.metrics.badSetpoint.entityIds = ['sensor.bad_thermometer_temperatur'];
  assert.throws(() => validate('house', sensorForThermostat), /Ungültiger Messwert/);
  const noAttribute = structuredClone(mapping); delete noAttribute.metrics.badSetpoint.attribute;
  assert.throws(() => validate('house', noAttribute), /Attribut/);
  const switchAsWindow = structuredClone(mapping); switchAsWindow.metrics.badWindow.entityIds = ['switch.bad_kindersicherung'];
  assert.throws(() => validate('house', switchAsWindow), /Ungültiger Messwert/);
});