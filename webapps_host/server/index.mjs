import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from './app.mjs';
import { datasetIds, validateMapping, buildSnapshot, demoStates, allEntities } from './datasets/index.mjs';
import { connectHomeAssistant } from './ha.mjs';
import { initializeData, seedMappings } from './bootstrap.mjs';
import { openAccessStore } from './access.mjs';
import { createAdminCheck } from './admin.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version: hostVersion } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const options = process.env.HA_OPTIONS_PATH ? JSON.parse(await readFile(process.env.HA_OPTIONS_PATH, 'utf8')) : {};
const demo = process.argv.includes('--demo');
if (demo && process.env.SUPERVISOR_TOKEN) throw new Error('Demo-Modus auf HA ist gesperrt');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
await initializeData(dataDir, process.env.SEED_DIR ?? path.join(root, 'bundled'));
const mappingFiles = await seedMappings(dataDir, path.join(root, 'config'), datasetIds);
const mappings = {};
for (const id of datasetIds) mappings[id] = validateMapping(id, JSON.parse(await readFile(mappingFiles[id], 'utf8')));
if (options.battery_positive) { mappings.energy.batteryPositive = options.battery_positive; validateMapping('energy', mappings.energy); }
let states = {}, connection = demo ? 'connected' : 'connecting';
const listeners = new Set();
const snapshot = id => buildSnapshot(id, mappings[id], demo ? demoStates(id, mappings[id]) : states, connection, demo ? 'demo' : 'live');
const notify = () => { for (const send of listeners) send(); };
const broadcast = setInterval(notify, 2000);
const access = await openAccessStore(dataDir);
const allowedFrameOrigins = options.allowed_frame_origins ?? ['http://192.168.66.20:8099', 'http://192.168.66.20:8123'];
const common = { dataDir, getSnapshot: snapshot, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }, access, demo, allowedFrameOrigins, hostVersion };
const servers = [];
if (process.env.SUPERVISOR_TOKEN) {
  const isAdmin = createAdminCheck({ url: 'ws://supervisor/core/websocket', token: process.env.SUPERVISOR_TOKEN });
  servers.push(createApplication({ ...common, ingress: true, isAdmin }).listen(8099, '0.0.0.0'));
  servers.push(createApplication(common).listen(8100, '0.0.0.0'));
} else servers.push(createApplication(common).listen(Number(process.env.PORT ?? 8100), process.env.HOST ?? '127.0.0.1'));
const token = process.env.SUPERVISOR_TOKEN ?? process.env.HA_TOKEN;
let stopHa = () => {};
if (!demo) {
  if (!token) throw new Error('HA-Zugang fehlt. Für lokale Vorschau npm run dev verwenden.');
  const url = process.env.SUPERVISOR_TOKEN ? 'ws://supervisor/core/websocket' : process.env.HA_WS_URL;
  if (!url) throw new Error('HA_WS_URL fehlt');
  stopHa = connectHomeAssistant({ url, token, entityIds: allEntities(mappings), onStates: data => { states = data; }, onStatus: status => { connection = status; notify(); } });
}
console.log(`Webapps Host ${hostVersion} läuft (${demo ? 'DEMO – keine HA-Verbindung' : 'Live – nur lesend'}).`);
let stopping = false;
function shutdown() { if (stopping) return; stopping = true; clearInterval(broadcast); stopHa(); for (const server of servers) { server.close(); server.closeAllConnections(); } }
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);