import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function moduleFromSource(url) {
  const { outputText } = ts.transpileModule(await readFile(url, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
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
  parsed.metrics.inverter.status='stale'; assert.equal(currentWatts(parsed,'inverter'),null);
});