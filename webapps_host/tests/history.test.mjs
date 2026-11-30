import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { buildSeries, combineSeries, createHistoryReader, createHistoryService, demoSeries } from '../server/history.mjs';
import { DATASETS } from '../server/datasets/index.mjs';
import { createApplication } from '../server/app.mjs';

const HOUR = 3_600_000;

test('history is converted to the metric unit, bucketed and carries the last state forward', () => {
  const end = Date.parse('2026-11-30T12:00:00Z'), start = end - 2 * HOUR, bucket = 30 * 60_000;
  const at = offsetMinutes => (start + offsetMinutes * 60_000) / 1000;
  const states = [
    { s: '1013', a: { unit_of_measurement: 'hPa' }, lu: at(-5) }, // start state before the window
    { s: '1014', lu: at(40) }, { s: '1016', lu: at(50) }, { s: 'unavailable', lu: at(70) }, { s: '1018', lc: at(100) },
  ];
  const series = buildSeries(states, 'hPa', start, end, bucket);
  assert.deepEqual(series.map(([, value]) => value), [1013, 1015, 1016, 1018]);
  assert.equal(series.at(-1)[0], end);
  assert.equal(buildSeries([{ s: '101300', a: { unit_of_measurement: 'Pa' }, lu: at(1) }], 'hPa', start, end, bucket)[0][1], 1013);
  assert.deepEqual(buildSeries(states, 'W', start, end, bucket), [], 'a unit that cannot be converted yields no curve');
  assert.deepEqual(buildSeries([], 'hPa', start, end, bucket), []);
  assert.deepEqual(buildSeries([{ s: 'x', a: { unit_of_measurement: 'hPa' }, lu: at(1) }], 'hPa', start, end, bucket), [], 'non-numeric states are skipped');
});

test('history reader sends only auth and one history query, caches briefly and does not cache failures', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(resolve => server.once('listening', resolve));
  const requests = [];
  let connections = 0, fail = false, clock = Date.parse('2026-11-30T12:00:00Z');
  server.on('connection', socket => {
    connections++;
    socket.send(JSON.stringify({ type: 'auth_required' }));
    socket.on('message', raw => {
      const message = JSON.parse(raw); requests.push(message);
      if (message.type === 'auth') socket.send(JSON.stringify({ type: 'auth_ok' }));
      else socket.send(JSON.stringify(fail ? { id: message.id, type: 'result', success: false } : {
        id: message.id, type: 'result', success: true,
        result: { 'sensor.temp': [{ s: '14.5', a: { unit_of_measurement: '°C' }, lu: (clock - 24 * HOUR) / 1000 }, { s: '15.5', lu: (clock - HOUR) / 1000 }] },
      }));
    });
  });
  try {
    const read = createHistoryReader({ url: `ws://127.0.0.1:${server.address().port}`, token: 'fake-test-only', timeoutMs: 2000, now: () => clock });
    const first = await read('sensor.temp', '°C');
    assert.equal(first.length, 96);
    assert.equal(first.at(-1)[1], 15.5);
    const query = requests.find(item => item.type === 'history/history_during_period');
    assert.deepEqual(query.entity_ids, ['sensor.temp']);
    assert.equal(query.minimal_response, true);
    assert.equal(Date.parse(query.end_time) - Date.parse(query.start_time), 24 * HOUR);
    assert.ok(requests.every(item => ['auth', 'history/history_during_period'].includes(item.type)));
    await read('sensor.temp', '°C');
    assert.equal(connections, 1, 'cache hit');
    clock += 6 * 60_000;
    await read('sensor.temp', '°C');
    assert.equal(connections, 2, 'cache expired');
    assert.deepEqual(await read('script.run', '°C'), [], 'only sensor ids are queried');
    assert.equal(connections, 2);
    fail = true; clock += 10 * 60_000;
    await assert.rejects(read('sensor.temp', '°C'));
    fail = false;
    assert.equal((await read('sensor.temp', '°C')).length, 96, 'failure was not cached');
  } finally { for (const client of server.clients) client.terminate(); await new Promise(resolve => server.close(resolve)); }
});

test('demo curve ends exactly at the demo value', () => {
  const at = Date.parse('2026-11-30T12:00:00Z');
  const points = demoSeries(14.2, 1.6, { at });
  assert.equal(points.length, 96);
  assert.equal(points.at(-1)[1], 14.2);
  assert.notEqual(points[0][1], points.at(-1)[1]);
});

test('bearings are averaged on the circle and series combine only on shared timestamps', () => {
  const start = Date.parse('2026-11-30T10:00:00Z'), at = minutes => (start + minutes * 60_000) / 1000;
  const [[, bearing]] = buildSeries([{ s: '350', a: { unit_of_measurement: '°' }, lu: at(1) }, { s: '10', lu: at(2) }], '°', start, start + 30 * 60_000, 30 * 60_000);
  assert.ok(bearing === 0 || bearing === 360, `mean of 350 and 10 degrees was ${bearing}`);
  assert.deepEqual(combineSeries([[[1, 2], [2, 3]], [[2, 10], [3, 11]]], ([a, b]) => a + b), [[2, 13]]);
  assert.deepEqual(combineSeries([[], [[1, 1]]], ([a, b]) => a + b), []);
  assert.deepEqual(combineSeries([[[1, 2], [2, 3]]], ([a]) => a > 2 ? null : a), [[1, 2]], 'a combiner may drop points');
});

test('history service sums phases, follows sign settings and derives the house total like the snapshot', async () => {
  const data = { 'sensor.a': [[1, 100], [2, 200]], 'sensor.b': [[1, 10], [2, 20]], 'sensor.c': [[1, 1], [2, 2]], 'sensor.inv': [[1, 5000], [2, 3000]], 'sensor.grid': [[1, 1000], [2, -500]], 'sensor.bat': [[1, 300], [2, -300]] };
  const metric = (unit, entityIds) => ({ unit, entityIds });
  const mapping = {
    schemaVersion: 1, id: 'energy', batteryPositive: 'discharge', gridPositive: 'export',
    metrics: { inverter: metric('W', ['sensor.inv']), grid: metric('W', ['sensor.grid']), heatPump: metric('W', ['sensor.a', 'sensor.b', 'sensor.c']), batteryPower: metric('W', ['sensor.bat']) },
  };
  const history = createHistoryService({ datasets: DATASETS, mappings: { get: () => mapping }, read: async entityId => data[entityId] ?? [] });
  assert.deepEqual((await history('energy', 'heatPump')).points, [[1, 111], [2, 222]]);
  assert.deepEqual((await history('energy', 'batteryPower')).points, [[1, -300], [2, 300]], 'discharge-positive sensors are flipped like in the snapshot');
  assert.deepEqual((await history('energy', 'houseTotal')).points, [[1, 4000], [2, 3500]]);
  mapping.gridPositive = 'import';
  assert.deepEqual((await history('energy', 'grid')).points, [[1, -1000], [2, 500]]);
  assert.deepEqual((await history('energy', 'houseTotal')).points, [[1, 6000], [2, 2500]]);
  assert.deepEqual(await history('energy', 'wallboxAnbau'), { metric: 'wallboxAnbau', unit: '', points: [] }, 'unmapped metrics have no curve');
  delete mapping.metrics.grid;
  assert.deepEqual((await history('energy', 'houseTotal')).points, [], 'a derived value needs all its inputs');
});

test('demo history covers 24 h on the 15 minute grid and ends at the demo value', async () => {
  const { readFile } = await import('node:fs/promises');
  const mapping = JSON.parse(await readFile(new URL('../config/weather.json', import.meta.url), 'utf8'));
  const history = createHistoryService({ datasets: DATASETS, mappings: { get: () => mapping }, demo: true });
  for (const metric of Object.keys(DATASETS.weather.history)) {
    const { points } = await history('weather', metric);
    assert.equal(points.length, 96, metric);
    assert.equal(points.at(-1)[1], DATASETS.weather.demo[metric], metric);
  }
});

async function release(root, id, version, dataSource) {
  const folder = path.join(root, 'apps', id, 'releases', version);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'index.html'), `<html>${id}</html>`);
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id, name: id, version, entry: 'index.html', dataSource }));
}

test('history API exists only for visuals of a dataset that offers it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ha-history-api-'));
  let server, broken = false;
  try {
    await release(root, 'weather', 'v1', 'weather'); await release(root, 'energy', 'v1', 'energy'); await release(root, 'static', 'v1');
    await writeFile(path.join(root, 'active.json'), JSON.stringify({ schemaVersion: 1, apps: { weather: 'v1', energy: 'v1', static: 'v1' } }));
    const getHistory = async (dataset, metric) => { if (broken) throw new Error('down'); return { metric, unit: '°C', points: [[1, 2], [3, 4]], dataset }; };
    server = createApplication({ dataDir: root, demo: true, getSnapshot: () => ({}), subscribe: () => () => {}, getHistory }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.deepEqual(await (await fetch(`${base}/api/apps/weather/history?metric=temperature`)).json(), { metric: 'temperature', unit: '°C', points: [[1, 2], [3, 4]], dataset: 'weather' });
    for (const route of ['weather/history?metric=rainDaily', 'weather/history', 'energy/history?metric=dailyYield', 'energy/history?metric=peak', 'energy/history?metric=houseOther', 'static/history?metric=temperature', 'missing/history?metric=temperature']) assert.equal((await fetch(`${base}/api/apps/${route}`)).status, 404, route);
    for (const route of ['weather/history?metric=pressure', 'weather/history?metric=windDirection', 'energy/history?metric=pv', 'energy/history?metric=houseTotal']) assert.equal((await fetch(`${base}/api/apps/${route}`)).status, 200, route);
    broken = true;
    assert.equal((await fetch(`${base}/api/apps/weather/history?metric=temperature`)).status, 503);
    const plain = createApplication({ dataDir: root, demo: true, getSnapshot: () => ({}), subscribe: () => () => {} }).listen(0, '127.0.0.1');
    await new Promise(resolve => plain.once('listening', resolve));
    try { assert.equal((await fetch(`http://127.0.0.1:${plain.address().port}/api/apps/weather/history?metric=temperature`)).status, 404); } finally { plain.closeAllConnections(); await new Promise(resolve => plain.close(resolve)); }
  } finally { if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } await rm(root, { recursive: true, force: true }); }
});
