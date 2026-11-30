import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openMappingStore, MappingError } from '../server/mappings.mjs';
import { seedMappings } from '../server/bootstrap.mjs';
import { DATASETS, datasetIds } from '../server/datasets/index.mjs';
import { createApplication } from '../server/app.mjs';

const configDir = new URL('../config/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
async function prepare() {
  const dir = await mkdtemp(path.join(tmpdir(), 'ha-mapping-'));
  await seedMappings(dir, configDir, datasetIds);
  return dir;
}

test('mapping edits are validated, persisted atomically, versioned and restorable', async () => {
  const dir = await prepare();
  try {
    const changes = [];
    const store = await openMappingStore(dir, DATASETS, { onChange: id => changes.push(id) });
    assert.equal(await store.edit('energy', { metrics: {} }), false, 'no-op writes nothing');
    assert.deepEqual(await store.history('energy'), []);

    assert.equal(await store.edit('energy', { metrics: { wallboxAnbau: { entityIds: [] }, heatPump: { entityIds: ['sensor.wp_a', 'sensor.wp_a', 'sensor.wp_b'], staleAfterSeconds: 120 } }, settings: { batteryPositive: 'charge' } }, 'Andreas'), true);
    assert.deepEqual(changes, ['energy']);
    const saved = JSON.parse(await readFile(path.join(dir, 'energy.json'), 'utf8'));
    assert.deepEqual(saved.metrics.heatPump.entityIds, ['sensor.wp_a', 'sensor.wp_b']);
    assert.equal(saved.metrics.heatPump.staleAfterSeconds, 120);
    assert.equal(saved.metrics.heatPump.label, 'Wärmepumpe', 'labels and details stay');
    assert.deepEqual(saved.metrics.wallboxAnbau.entityIds, []);
    assert.equal(saved.batteryPositive, 'charge');
    assert.equal(store.get('energy').metrics.wallboxAnbau.entityIds.length, 0);

    // A metric that never had a definition gets the dataset's label and fixed unit.
    await store.edit('weather', { metrics: { dewPoint: { entityIds: ['sensor.dp'] } } });
    assert.equal(store.get('weather').metrics.dewPoint.unit, '°C');

    const [entry] = await store.history('energy');
    assert.match(entry.name, /^\d{13}\.json$/);
    assert.equal(JSON.parse(await readFile(path.join(dir, 'mapping-history/energy', entry.name), 'utf8')).by, 'Andreas');
    assert.equal(await store.restore('energy', entry.name, 'Andreas'), true);
    assert.equal(store.get('energy').batteryPositive, 'unknown');
    assert.deepEqual(store.get('energy').metrics.heatPump.entityIds.length, 3);
    assert.equal((await store.history('energy')).length, 2, 'the replaced state is kept too');

    const reopened = await openMappingStore(dir, DATASETS);
    assert.deepEqual(reopened.get('energy'), store.get('energy'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('mapping edits reject unsafe or contract-breaking input without touching files', async () => {
  const dir = await prepare();
  try {
    const store = await openMappingStore(dir, DATASETS);
    const before = await readFile(path.join(dir, 'energy.json'), 'utf8');
    const bad = [
      ['energy', { metrics: { nonsense: { entityIds: [] } } }],
      ['energy', { metrics: { pv: { entityIds: [] } } }],
      ['energy', { metrics: { pv: { entityIds: ['script.run'] } } }],
      ['energy', { metrics: { pv: { entityIds: ['sensor.Bad Name'] } } }],
      ['energy', { metrics: { pv: { entityIds: [5] } } }],
      ['energy', { metrics: { pv: 'sensor.pv' } }],
      ['energy', { metrics: { heatPump: { entityIds: Array.from({ length: 7 }, (_, index) => `sensor.x${index}`) } } }],
      ['energy', { metrics: { heatPump: { entityIds: ['sensor.x'], staleAfterSeconds: 5 } } }],
      ['energy', { metrics: { heatPump: { entityIds: ['sensor.x'], staleAfterSeconds: 'soon' } } }],
      ['energy', { metrics: { heatPump: { entityIds: ['sensor.x'], staleAfterSeconds: 10_000_000 } } }],
      ['energy', { settings: { batteryPositive: 'guess' } }],
      ['weather', { metrics: { temperature: { entityIds: ['sensor.a', 'sensor.b'] } } }],
      ['energy', { metrics: { batterySoc: { entityIds: ['sensor.a', 'sensor.b'] } } }],
      ['energy', { settings: { unitPrice: 'x' } }],
      ['nope', { metrics: {} }],
    ];
    for (const [id, payload] of bad) await assert.rejects(store.edit(id, payload), MappingError, JSON.stringify(payload));
    assert.equal(await readFile(path.join(dir, 'energy.json'), 'utf8'), before);
    await assert.rejects(store.restore('energy', '../../access.json'), MappingError);
    await assert.rejects(store.restore('energy', '1700000000000.json'), error => error.status === 404);
    assert.deepEqual(await store.history('energy'), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('only the last ten versions are kept and concurrent edits stay consistent', async () => {
  const dir = await prepare();
  try {
    const store = await openMappingStore(dir, DATASETS);
    await Promise.all(Array.from({ length: 14 }, (_, index) => store.edit('weather', { metrics: { temperature: { entityIds: [`sensor.t${index}`] } } })));
    assert.equal((await readdir(path.join(dir, 'mapping-history/weather'))).length, 10);
    assert.equal(JSON.parse(await readFile(path.join(dir, 'weather.json'), 'utf8')).metrics.temperature.entityIds[0], 'sensor.t13');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('mapping API is Ingress-only, administrator-only, CSRF-checked and drives the editor', async () => {
  const dir = await prepare();
  const admin = 'a'.repeat(32), regular = 'b'.repeat(32);
  let ingress, lan;
  try {
    const store = await openMappingStore(dir, DATASETS);
    const sensors = [
      { entityId: 'sensor.gw2000a_outdoor_temperature', name: 'Außentemperatur', unit: '°C', state: '14.2' },
      { entityId: 'sensor.some_power', name: 'Leistung', unit: 'W', state: '5' },
      { entityId: 'sensor.garten_gw2000a_uv_index', name: 'UV', unit: '', state: '2' },
    ];
    let hasHa = true;
    const listEntities = async () => { if (!hasHa) throw new Error('down'); return sensors; };
    const common = { dataDir: dir, getSnapshot: () => ({}), subscribe: () => () => {}, mappings: store, listEntities };
    ingress = createApplication({ ...common, ingress: true, ingressProxy: '127.0.0.1', isAdmin: async id => id === admin }).listen(0, '127.0.0.1');
    lan = createApplication(common).listen(0, '127.0.0.1');
    await Promise.all([ingress, lan].map(server => new Promise(resolve => server.once('listening', resolve))));
    const base = `http://127.0.0.1:${ingress.address().port}`;
    const headers = (id, extra = {}) => ({ 'X-Remote-User-Id': id, ...extra });
    const write = { Origin: 'http://ha.local:8123', 'X-Forwarded-Host': 'ha.local:8123', 'Content-Type': 'application/json' };

    for (const route of ['/api/mapping', '/api/mapping/weather/entities?metric=temperature', '/api/mapping/weather/history']) {
      assert.equal((await fetch(base + route)).status, 403);
      assert.equal((await fetch(base + route, { headers: headers(regular) })).status, 403);
    }
    assert.match((await fetch(base + '/admin/mapping/')).headers.get('content-type'), /html/);
    assert.match((await fetch(base + '/admin/mapping.js')).headers.get('content-type'), /javascript/);

    const overview = await (await fetch(base + '/api/mapping', { headers: headers(admin) })).json();
    assert.equal(overview.haAvailable, true);
    const weather = overview.datasets.find(item => item.id === 'weather');
    assert.equal(weather.metrics.find(item => item.key === 'temperature').entities[0].compatible, true);
    assert.equal(weather.metrics.find(item => item.key === 'humidity').entities[0].found, false);
    const energy = overview.datasets.find(item => item.id === 'energy');
    assert.equal(energy.metrics.find(item => item.key === 'pv').required, true);
    assert.equal(energy.metrics.find(item => item.key === 'heatPump').maxEntities, 6);
    assert.equal(weather.metrics.find(item => item.key === 'temperature').maxEntities, 1);
    assert.equal(energy.settings.find(item => item.key === 'gridPositive').value, 'export');
    hasHa = false;
    const offline = await (await fetch(base + '/api/mapping', { headers: headers(admin) })).json();
    assert.equal(offline.haAvailable, false);
    assert.equal(offline.datasets.find(item => item.id === 'weather').metrics[0].entities[0].found, null);
    assert.equal((await fetch(base + '/api/mapping/weather/entities?metric=temperature', { headers: headers(admin) })).status, 503);
    hasHa = true;

    const search = await (await fetch(base + '/api/mapping/weather/entities?metric=temperature&q=GW2000A', { headers: headers(admin) })).json();
    assert.deepEqual(search.map(item => [item.entityId, item.compatible]), [['sensor.garten_gw2000a_uv_index', false], ['sensor.gw2000a_outdoor_temperature', true]].sort((a, b) => Number(b[1]) - Number(a[1])));
    const uv = await (await fetch(base + '/api/mapping/weather/entities?metric=uvIndex', { headers: headers(admin) })).json();
    assert.equal(uv.find(item => item.entityId === 'sensor.garten_gw2000a_uv_index').compatible, true);
    assert.equal((await fetch(base + '/api/mapping/weather/entities?metric=unknown', { headers: headers(admin) })).status, 404);

    const body = JSON.stringify({ metrics: { temperature: { entityIds: ['sensor.gw2000a_outdoor_temperature'], staleAfterSeconds: 600 } } });
    assert.equal((await fetch(base + '/api/mapping/weather', { method: 'PUT', body, headers: headers(admin, { 'Content-Type': 'application/json' }) })).status, 403, 'no Origin');
    assert.equal((await fetch(base + '/api/mapping/weather', { method: 'PUT', body, headers: headers(admin, { ...write, Origin: 'http://evil.example' }) })).status, 403);
    assert.equal((await fetch(base + '/api/mapping/weather', { method: 'PUT', body, headers: headers(regular, write) })).status, 403);
    const saved = await fetch(base + '/api/mapping/weather', { method: 'PUT', body, headers: headers(admin, write) });
    assert.deepEqual(await saved.json(), { changed: true });
    assert.equal(store.get('weather').metrics.temperature.staleAfterSeconds, 600);
    const invalid = await fetch(base + '/api/mapping/weather', { method: 'PUT', body: JSON.stringify({ metrics: { pv: { entityIds: [] } } }), headers: headers(admin, write) });
    assert.equal(invalid.status, 400); assert.match((await invalid.json()).error, /Unbekannt/);
    assert.equal((await fetch(base + '/api/mapping/nope', { method: 'PUT', body, headers: headers(admin, write) })).status, 404);

    const [entry] = await (await fetch(base + '/api/mapping/weather/history', { headers: headers(admin) })).json();
    const restored = await fetch(base + '/api/mapping/weather/restore', { method: 'POST', body: JSON.stringify({ name: entry.name }), headers: headers(admin, write) });
    assert.deepEqual(await restored.json(), { changed: true });
    assert.equal(store.get('weather').metrics.temperature.staleAfterSeconds, undefined);
    assert.equal((await fetch(base + '/api/mapping/weather/restore', { method: 'POST', body: JSON.stringify({ name: '../x' }), headers: headers(admin, write) })).status, 400);

    const lanBase = `http://127.0.0.1:${lan.address().port}`;
    for (const route of ['/admin/mapping/', '/api/mapping']) assert.ok([401, 404].includes((await fetch(lanBase + route, { headers: headers(admin) })).status));
  } finally {
    for (const server of [ingress, lan]) if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await rm(dir, { recursive: true, force: true });
  }
});

test('bundled mappings load into the store unchanged', async () => {
  const dir = await prepare();
  try {
    const store = await openMappingStore(dir, DATASETS);
    for (const id of datasetIds) assert.deepEqual(store.get(id), JSON.parse(await readFile(path.join(configDir, `${id}.json`), 'utf8')));
    await writeFile(path.join(dir, 'weather.json'), '{"schemaVersion":1,"id":"weather","metrics":{"pv":{"unit":"W","entityIds":[]}}}');
    await assert.rejects(openMappingStore(dir, DATASETS), /Unbekannter Messwert/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
