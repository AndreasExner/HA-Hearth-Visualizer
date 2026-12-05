import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Transpiles a TypeScript file and, recursively, the relative modules it imports.
async function moduleSource(url) {
  let { outputText } = ts.transpileModule(await readFile(url, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  for (const [, specifier] of [...outputText.matchAll(/(?:from|import)\s+'(\.[^']+)'/g)]) {
    const dependency = await moduleSource(new URL(`${specifier}.ts`, url));
    outputText = outputText.replace(specifier, `data:text/javascript;base64,${Buffer.from(dependency).toString('base64')}`);
  }
  return outputText;
}
async function moduleFromSource(url) {
  return import(`data:text/javascript;base64,${Buffer.from(await moduleSource(url)).toString('base64')}`);
}

test('shared visual URLs retain ingress and stream freshness ignores different wall clocks', async () => {
  const { hostUrls, streamIsOld } = await moduleFromSource(new URL('../shared/client/host.ts', import.meta.url));
  const urls = hostUrls('http://ha.local/api/hassio_ingress/prefix/apps/energy-table/r/v1/index.html');
  assert.equal(urls.visualId, 'energy-table');
  assert.equal(urls.api('apps/energy-table/events').href, 'http://ha.local/api/hassio_ingress/prefix/api/apps/energy-table/events');
  assert.equal(streamIsOld(0, 89_000), false);
  assert.equal(streamIsOld(0, 91_000), true);
  assert.equal(streamIsOld(null, 100_000), false);
});

test('client preserves distinct HA timestamps and never animates stale or unavailable inputs', async () => {
  const { parseSnapshot, currentWatts } = await moduleFromSource(new URL('../visuals/energy/client/types.ts', import.meta.url));
  const source={entityId:'sensor.inverter',label:'Inverter',value:0,unit:'W',status:'ok',reportedAt:null,verifiedAt:'2026-11-28T18:40:00Z',updatedAt:'2026-11-28T16:39:39Z',freshnessBasis:'verified'};
  const parsed=parseSnapshot({schemaVersion:1,appId:'energy',mode:'live',connection:'connected',generatedAt:'2026-11-28T19:40:01+01:00',notes:[],metrics:{inverter:{key:'inverter',label:'Inverter',value:0,unit:'W',status:'ok',sources:[source]}}});
  assert.equal(parsed.metrics.inverter.sources[0].verifiedAt,source.verifiedAt);
  assert.equal(parsed.metrics.inverter.sources[0].reportedAt,null);
  assert.equal(currentWatts(parsed,'inverter'),0);
  assert.equal(parsed.batteryDirectionConfirmed,false);
  assert.equal(parseSnapshot({schemaVersion:1,appId:'energy',mode:'live',connection:'connected',generatedAt:'2026-11-28T19:40:01Z',notes:[],batteryDirectionConfirmed:true,metrics:{pv:{value:5,unit:'W',status:'ok',estimated:true}}}).batteryDirectionConfirmed,true);
  assert.equal(parseSnapshot({schemaVersion:1,appId:'weather',mode:'live',connection:'connected',generatedAt:'2026-11-28T19:40:01Z',notes:[],metrics:{}}),null);
  parsed.metrics.inverter.status='stale'; assert.equal(currentWatts(parsed,'inverter'),null);
});
test('shared snapshot parser keeps only mapped metrics and turns bad readings into invalid, never zero', async () => {
  const { parseSnapshot } = await moduleFromSource(new URL('../shared/client/snapshot.ts', import.meta.url));
  const base = { schemaVersion: 1, appId: 'weather', mode: 'live', connection: 'connected', generatedAt: '2026-11-28T19:40:01+01:00', notes: ['x', 7] };
  const parsed = parseSnapshot({ ...base, metrics: { temperature: { label: 'T', value: 14.2, unit: '°C', status: 'ok', sources: [] }, humidity: { value: 'NaN', unit: '%', status: 'ok' }, broken: 5 } }, 'weather');
  assert.deepEqual(Object.keys(parsed.metrics), ['temperature', 'humidity']);
  assert.equal(parsed.metrics.temperature.value, 14.2);
  assert.equal(parsed.metrics.humidity.value, null); assert.equal(parsed.metrics.humidity.status, 'invalid');
  assert.deepEqual(parsed.notes, ['x']);
  assert.equal(parseSnapshot({ ...base, metrics: {} }, 'energy'), null);
  assert.equal(parseSnapshot({ ...base, schemaVersion: 2, metrics: {} }, 'weather'), null);
});

test('chart cursor picks the point closest in time and clamps outside the plot', async () => {
  const { nearestIndex } = await moduleFromSource(new URL('../shared/client/chart.ts', import.meta.url));
  const points = [[0, 1], [900, 2], [1800, 3], [5400, 4]];
  assert.equal(nearestIndex(points, 0), 0);
  assert.equal(nearestIndex(points, 0.18), 1);
  assert.equal(nearestIndex(points, 0.5), 2);
  assert.equal(nearestIndex(points, 0.9), 3);
  assert.equal(nearestIndex(points, -1), 0);
  assert.equal(nearestIndex(points, 7), 3);
});

test('house rules: comfort ranges, notable batteries, stale values never alarm', async () => {
  const { roomState, hints } = await moduleFromSource(new URL('../visuals/house/client/rules.ts', import.meta.url));
  const metric = (key, value, unit = '', status = 'ok') => [key, { key, label: key, value, unit, status, sources: [] }];
  const level = (temp, hum) => { const state = roomState('x', Object.fromEntries([metric('xTemp', temp, '°C'), metric('xHumidity', hum, '%')])); return [state.temperatureLevel, state.humidityLevel]; };
  assert.deepEqual(level(17.9, 39), ['low', 'low']);
  assert.deepEqual(level(18, 40), [null, null]);
  assert.deepEqual(level(28, 65), [null, null]);
  assert.deepEqual(level(28.1, 65.1), ['high', 'high']);
  const stale = roomState('x', Object.fromEntries([metric('xTemp', 10, '°C', 'stale')]));
  assert.equal(stale.temperature, 10); assert.equal(stale.temperatureLevel, null); assert.equal(stale.stale, true);
  assert.equal(roomState('x', Object.fromEntries([metric('xTemp', null, '°C', 'unavailable')])).temperature, null);

  const windowOf = value => roomState('x', Object.fromEntries([metric('xWindow', value, 'bool')])).windowOpen;
  assert.equal(windowOf(1), true); assert.equal(windowOf(0), false); assert.equal(roomState('x', {}).windowOpen, null);

  const batteries = Object.fromEntries([metric('xBatteryThermo', 20, '%'), metric('xBatteryValve', 21, '%'), metric('xBatteryValve2', 5, '%'), metric('xBatteryContact', 1, 'bool')]);
  assert.deepEqual(roomState('x', batteries).batteries.map(note => [note.device, note.text]), [['Thermometer', '20 %'], ['Ventil 2', '5 %'], ['Fensterkontakt', 'schwach']]);
  assert.deepEqual(roomState('x', Object.fromEntries([metric('xBatteryThermo', 0, 'bool'), metric('xBatteryValve', null, '%', 'unavailable')])).batteries, []);

  // Valve temperature is not part of the contract: only the target counts.
  const targets = roomState('x', Object.fromEntries([metric('xSetpoint', 18, '°C'), metric('xSetpoint2', 20, '°C'), metric('xCurrent', 30, '°C')]));
  assert.deepEqual(targets.setpoints, [18, 20]); assert.equal(targets.hasThermometer, false);

  const found = hints(['x', 'y'], Object.fromEntries([metric('xWindow', 1, 'bool'), metric('xTemp', 30, '°C'), metric('yHumidity', 30, '%'), metric('yTemp', 21, '°C')]));
  assert.deepEqual(found.map(hint => `${hint.room}:${hint.kind}:${hint.level}`), ['x:window:null', 'x:temperature:high', 'y:humidity:low']);
});

test('house plan matches the data service, drawings are complete and contain no broken numbers', async () => {
  const { ROOMS } = await import('../server/datasets/house.mjs');
  const plan = await moduleFromSource(new URL('../visuals/house/client/plan.ts', import.meta.url));
  const drawing = await moduleFromSource(new URL('../visuals/house/client/drawing.ts', import.meta.url));
  const iso = await moduleFromSource(new URL('../visuals/house/client/iso.ts', import.meta.url));
  assert.deepEqual(plan.ROOM_SPACES.map(space => [space.room, space.name, space.floor]).sort(), ROOMS.map(room => [room.id, room.label, room.floor]).sort());
  assert.deepEqual(ROOMS.map(room => room.plan).sort(), plan.ROOM_SPACES.map(space => space.plan).sort());
  for (const floor of ['eg', 'dg']) for (const space of plan.spacesOf(floor)) {
    const [e0, s0, e1, s1] = space.rect;
    assert.ok(e1 > e0 && s1 > s0, space.id);
    assert.ok(plan.SPACES.filter(other => other.floor === floor && other !== space).every(other => e1 <= other.rect[0] || other.rect[2] <= e0 || s1 <= other.rect[1] || other.rect[3] <= s0), `Räume überlappen: ${space.id}`);
  }
  const house = drawing.houseDrawing();
  for (const text of [house.markup, house.viewBox, house.zones.eg, house.zones.dg]) assert.doesNotMatch(text, /NaN|undefined|Infinity/);
  for (const floor of ['eg', 'dg']) {
    const view = space => space.room ? { state: 'ok', lines: [{ text: `<${space.name}>`, tone: 'name' }] } : null;
    const result = drawing.floorDrawing(floor, view);
    assert.doesNotMatch(result.markup + result.viewBox, /NaN|undefined|Infinity/);
    assert.equal((result.markup.match(/data-room="/g) ?? []).length, plan.spacesOf(floor).filter(space => space.room).length);
    assert.doesNotMatch(result.markup, /<Büro|<Bad>/); // names are escaped
  }
  assert.match(drawing.hintMarkup(0, 0, 'window', 'A <b> & C', 'eg'), /A &lt;b&gt; &amp; C/);
  assert.equal(iso.hull([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 2, y: 2 }]).length, 4);
  assert.ok(iso.iso(1, 0).x > 0 && iso.iso(0, 1).x < 0 && iso.iso(0, 0, 1).y < iso.iso(0, 0).y);
});

test('house 3D model: every room floor in the GLB is known, every room of the data service has a floor', async () => {
  const { MODEL_ROOMS } = await moduleFromSource(new URL('../visuals/house/client/model.ts', import.meta.url));
  const { ROOMS } = await import('../server/datasets/house.mjs');
  const bytes = await readFile(new URL('../visuals/house/client/assets/house.glb', import.meta.url));
  assert.equal(bytes.readUInt32LE(0), 0x46546c67); // "glTF"
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
  const floors = json.nodes.filter(node => node.name?.startsWith('Room_')).map(node => node.extras?.roomId);
  assert.ok(floors.length > 0);
  for (const id of floors) assert.ok(id in MODEL_ROOMS, `Unbekannter Raum im Modell: ${id}`);
  for (const id of Object.keys(MODEL_ROOMS)) assert.ok(floors.includes(id), `Raum fehlt im Modell: ${id}`);
  const modelled = Object.values(MODEL_ROOMS).filter(entry => entry.room).map(entry => entry.room).sort();
  assert.deepEqual(modelled, ROOMS.map(room => room.id).sort());
  for (const entry of Object.values(MODEL_ROOMS)) if (entry.room) assert.equal(entry.floor, ROOMS.find(room => room.id === entry.room).floor);
});