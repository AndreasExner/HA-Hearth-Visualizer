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
