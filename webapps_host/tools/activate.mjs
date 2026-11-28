import { mkdir, cp, readFile, writeFile, rename, access, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { validateRelease, loadRegistry } from '../server/releases.mjs';

/** Run inside the trusted host/container, NOT a public upload endpoint. */
const [data, source] = process.argv.slice(2);
if (!data || !source) throw new Error('Nutzung: node tools/activate.mjs <Datenverzeichnis> <Release-Verzeichnis>');
const manifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
await validateRelease(source, manifest.id, manifest.version);
const releases = path.join(data, 'apps', manifest.id, 'releases');
await mkdir(releases, { recursive: true });
const destination = path.join(releases, manifest.version);
try { await access(destination); throw new Error('Release existiert bereits. Für Rollback nur active.json auf die frühere Version setzen.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const staging = path.join(releases, `staging-${randomBytes(6).toString('hex')}`);
try { await cp(source, staging, { recursive: true, dereference: false }); await validateRelease(staging, manifest.id, manifest.version); await rename(staging, destination); } finally { await rm(staging, { recursive: true, force: true }); }
const activePath = path.join(data, 'active.json');
const active = JSON.parse(await readFile(activePath, 'utf8'));
await loadRegistry(data);
active.apps[manifest.id] = manifest.version;
const temp = `${activePath}.${randomBytes(6).toString('hex')}.tmp`;
await writeFile(temp, JSON.stringify(active, null, 2));
await cp(activePath, `${activePath}.previous`);
await rename(temp, activePath);
console.log(`Aktiviert: ${manifest.id}/${manifest.version}. Browserseite neu laden.`);