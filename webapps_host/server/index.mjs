import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from './app.mjs';
import { DATASETS, datasetIds, buildSnapshot, demoStates, allEntities } from './datasets/index.mjs';
import { connectHomeAssistant } from './ha.mjs';
import { initializeData, seedMappings } from './bootstrap.mjs';
import { openMappingStore } from './mappings.mjs';
import { createEntityLister } from './entities.mjs';
import { createHistoryReader, demoSeries } from './history.mjs';
import { openAccessStore } from './access.mjs';
import { createAdminCheck } from './admin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version: hostVersion } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const options = process.env.HA_OPTIONS_PATH ? JSON.parse(await readFile(process.env.HA_OPTIONS_PATH, 'utf8')) : {};
const demo = process.argv.includes('--demo');
if (demo && process.env.SUPERVISOR_TOKEN) throw new Error('Demo-Modus auf HA ist gesperrt');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
await initializeData(dataDir, process.env.SEED_DIR ?? path.join(root, 'bundled'));
await seedMappings(dataDir, path.join(root, 'config'), datasetIds);
let states = {}, connection = demo ? 'connected' : 'connecting';
let restartHa = () => {};
const mappings = await openMappingStore(dataDir, DATASETS, { onChange: () => restartHa() });
const listeners = new Set();
const snapshot = id => buildSnapshot(id, mappings.get(id), demo ? demoStates(id, mappings.get(id)) : states, connection, demo ? 'demo' : 'live');
const notify = () => { for (const send of listeners) send(); };
const broadcast = setInterval(notify, 2000);
const access = await openAccessStore(dataDir);
const allowedFrameOrigins = options.allowed_frame_origins ?? ['http://192.168.66.20:8099', 'http://192.168.66.20:8123'];
const haUrl = process.env.SUPERVISOR_TOKEN ? 'ws://supervisor/core/websocket' : process.env.HA_WS_URL;
const token = process.env.SUPERVISOR_TOKEN ?? process.env.HA_TOKEN;
const demoExtras = [{ entityId: 'sensor.demo_beispiel_leistung', name: 'Beispiel Leistung', unit: 'W', state: '420' }, { entityId: 'sensor.demo_beispiel_temperatur', name: 'Beispiel Temperatur', unit: '°C', state: '18.5' }];
const listEntities = demo
  ? async () => [...Object.keys(DATASETS).flatMap(id => Object.values(demoStates(id, mappings.get(id))).map(state => ({ entityId: state.entity_id, name: state.attributes.friendly_name, unit: state.attributes.unit_of_measurement, state: state.state }))), ...demoExtras]
  : createEntityLister({ url: haUrl, token });
const readHistory = demo ? null : createHistoryReader({ url: haUrl, token });
const getHistory = async (dataset, metric) => {
  const definition = mappings.get(dataset).metrics[metric];
  const entityId = definition?.entityIds[0];
  if (!entityId) return { metric, unit: definition?.unit ?? '', points: [] };
  const points = demo ? demoSeries(DATASETS[dataset].demo[metric], DATASETS[dataset].history[metric]) : await readHistory(entityId, definition.unit);
  return { metric, unit: definition.unit, points };
};
const common = { dataDir, getSnapshot: snapshot, getHistory, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, access, mappings, listEntities, demo, allowedFrameOrigins, hostVersion };
const servers = [];
if (process.env.SUPERVISOR_TOKEN) {
  const isAdmin = createAdminCheck({ url: 'ws://supervisor/core/websocket', token: process.env.SUPERVISOR_TOKEN });
  servers.push(createApplication({ ...common, ingress: true, isAdmin }).listen(8099, '0.0.0.0'));
  servers.push(createApplication(common).listen(8100, '0.0.0.0'));
} else servers.push(createApplication(common).listen(Number(process.env.PORT ?? 8100), process.env.HOST ?? '127.0.0.1'));
let stopHa = () => {}, generation = 0;
if (!demo) {
  if (!token) throw new Error('HA-Zugang fehlt. Für lokale Vorschau npm run dev verwenden.');
  if (!haUrl) throw new Error('HA_WS_URL fehlt');
  // A changed mapping needs a new subscription for its entity list; stale callbacks are ignored.
  restartHa = () => {
    stopHa();
    const mine = ++generation;
    states = {}; connection = 'connecting'; notify();
    stopHa = connectHomeAssistant({ url: haUrl, token, entityIds: allEntities(mappings.all()), onStates: data => { if (mine === generation) states = data; }, onStatus: status => { if (mine === generation) { connection = status; notify(); } } });
  };
  restartHa();
}
console.log(`Webapps Host ${hostVersion} läuft (${demo ? 'DEMO – keine HA-Verbindung' : 'Live – nur lesend'}).`);
let stopping = false;
function shutdown() { if (stopping) return; stopping = true; clearInterval(broadcast); stopHa(); for (const server of servers) { server.close(); server.closeAllConnections(); } }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);