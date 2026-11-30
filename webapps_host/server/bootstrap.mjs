import { mkdir, cp, access, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { loadRegistry, validateRelease, SAFE_ID, SAFE_VERSION } from './releases.mjs';

async function atomicWrite(file, contents) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temp, contents);
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}

async function readBaseline(file) {
  let value;
  try { value = JSON.parse(await readFile(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (value.schemaVersion !== 1 || !value.apps || typeof value.apps !== 'object' || Array.isArray(value.apps)
    || Object.entries(value.apps).some(([id, version]) => !SAFE_ID.test(id) || typeof version !== 'string' || !SAFE_VERSION.test(version))) {
    throw new Error('Ungültige mitgelieferte Release-Baseline');
  }
  return value;
}

/** Copy complete immutable releases before publishing pointers. On app updates,
 * follow bundled releases only where the user has not selected a custom release. */
export async function initializeData(dataDir, seedDir, mappingFile) {
  await mkdir(dataDir, { recursive: true });
  const activePath = path.join(dataDir, 'active.json');
  const baselinePath = path.join(dataDir, 'bundled-baseline.json');
  let initialized = true;
  try { await access(activePath); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    initialized = false;
  }
  const seedApps = await loadRegistry(seedDir);
  const current = initialized ? await loadRegistry(dataDir) : [];
  const baseline = await readBaseline(baselinePath);
  const active = { schemaVersion: 1, apps: Object.fromEntries(current.map(app => [app.id, app.version])) };
  const nextBaseline = { schemaVersion: 1, apps: {} };
  let changed = !initialized;
  for (const app of seedApps) {
    const parent = path.join(dataDir, 'apps', app.id, 'releases');
    const destination = path.join(parent, app.version);
    await mkdir(parent, { recursive: true });
    let exists = true;
    try { await access(destination); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      exists = false;
    }
    if (exists) await validateRelease(destination, app.id, app.version);
    else {
      const staging = path.join(parent, `staging-${randomBytes(6).toString('hex')}`);
      try {
        await cp(app.directory, staging, { recursive: true });
        await validateRelease(staging, app.id, app.version);
        await rename(staging, destination);
      } finally { await rm(staging, { recursive: true, force: true }); }
    }
    const followsBundle = !initialized || (baseline && (
      active.apps[app.id] === baseline.apps[app.id]
      || (!(app.id in active.apps) && !(app.id in baseline.apps))
    ));
    if (followsBundle && active.apps[app.id] !== app.version) {
      active.apps[app.id] = app.version;
      changed = true;
    }
    nextBaseline.apps[app.id] = app.version;
  }
  if (changed) {
    if (initialized) await atomicWrite(`${activePath}.previous`, await readFile(activePath));
    await atomicWrite(activePath, JSON.stringify(active, null, 2));
  }
  // Legacy installations without a baseline keep their selected frontends.
  await atomicWrite(baselinePath, JSON.stringify(nextBaseline, null, 2));
  const configFile = path.join(dataDir, 'energy.json');
  if (mappingFile) await seedFile(configFile, mappingFile);
  return configFile;
}

async function seedFile(target, source) {
  try { await access(target); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await atomicWrite(target, await readFile(source));
  }
}

/** Each dataset keeps its mapping as `<dataDir>/<id>.json`, seeded once; user edits are never overwritten. */
export async function seedMappings(dataDir, configDir, datasetIds) {
  const files = {};
  for (const id of datasetIds) {
    files[id] = path.join(dataDir, `${id}.json`);
    await seedFile(files[id], path.join(configDir, `${id}.json`));
  }
  return files;
}