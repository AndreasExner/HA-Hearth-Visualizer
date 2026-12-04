import { readFile, writeFile, rename, rm, mkdir, readdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { maxEntities } from './sensors.mjs';

export class MappingError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const HISTORY_KEEP = 10;
const SNAPSHOT_NAME = /^\d{13}\.json$/;

async function atomicWrite(file, contents) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try { await writeFile(temp, contents); await rename(temp, file); } finally { await rm(temp, { force: true }); }
}

/** Mapping per dataset, editable at runtime. Every change is validated against the dataset contract,
 * written atomically, and the previous version stays available for restore. */
export async function openMappingStore(dataDir, datasets, { onChange = () => {} } = {}) {
  const current = {};
  for (const [id, dataset] of Object.entries(datasets)) current[id] = dataset.validate(JSON.parse(await readFile(path.join(dataDir, `${id}.json`), 'utf8')));
  let queue = Promise.resolve(), lastStamp = 0;
  const serialized = task => (queue = queue.then(task, task));
  const dataset = id => { if (!Object.hasOwn(datasets, id)) throw new MappingError('Unbekannter Datendienst.', 404); return datasets[id]; };
  const historyDir = id => path.join(dataDir, 'mapping-history', id);

  async function persist(id, next, by) {
    const spec = dataset(id);
    try { spec.validate(next); } catch (error) { throw new MappingError(error.message); }
    if (JSON.stringify(next) === JSON.stringify(current[id])) return false;
    await mkdir(historyDir(id), { recursive: true });
    lastStamp = Math.max(Date.now(), lastStamp + 1); // two saves in one millisecond must not share a file
    await atomicWrite(path.join(historyDir(id), `${lastStamp}.json`), JSON.stringify({ by: by ?? null, mapping: current[id] }));
    const files = (await readdir(historyDir(id))).filter(name => SNAPSHOT_NAME.test(name)).sort();
    for (const name of files.slice(0, Math.max(0, files.length - HISTORY_KEEP))) await rm(path.join(historyDir(id), name), { force: true });
    await atomicWrite(path.join(dataDir, `${id}.json`), JSON.stringify(next, null, 2));
    current[id] = next;
    onChange(id);
    return true;
  }

  function merge(id, payload) {
    const spec = dataset(id);
    const next = structuredClone(current[id]);
    for (const [key, value] of Object.entries(payload?.metrics ?? {})) {
      const metricSpec = spec.metrics[key];
      if (!metricSpec) throw new MappingError(`Unbekannter Messwert: ${key}`);
      if (!Array.isArray(value?.entityIds) || value.entityIds.some(entity => typeof entity !== 'string')) throw new MappingError(`Ung\u00fcltige Sensorliste: ${metricSpec.label}`);
      const entityIds = [...new Set(value.entityIds.map(entity => entity.trim()))];
      if (entityIds.length > maxEntities(metricSpec.unit)) throw new MappingError(`Höchstens ${maxEntities(metricSpec.unit)} Sensor${maxEntities(metricSpec.unit) > 1 ? 'en' : ''} je Messwert: ${metricSpec.label}`);
      const definition = next.metrics[key] ?? { label: metricSpec.label, unit: metricSpec.unit, ...(metricSpec.attribute ? { attribute: metricSpec.attribute } : {}) };
      definition.entityIds = entityIds;
      if (value.staleAfterSeconds === null || value.staleAfterSeconds === undefined) delete definition.staleAfterSeconds;
      else definition.staleAfterSeconds = value.staleAfterSeconds;
      next.metrics[key] = definition;
    }
    for (const [key, value] of Object.entries(payload?.settings ?? {})) {
      const setting = spec.settings?.[key];
      if (!setting || !Object.hasOwn(setting.options, value)) throw new MappingError(`Ung\u00fcltige Einstellung: ${key}`);
      next[key] = value;
    }
    return next;
  }

  return {
    ids: () => Object.keys(datasets),
    get: id => current[id],
    all: () => ({ ...current }),
    edit: (id, payload, by) => serialized(() => persist(id, merge(id, payload), by)),
    async history(id) {
      dataset(id);
      let names = [];
      try { names = (await readdir(historyDir(id))).filter(name => SNAPSHOT_NAME.test(name)).sort().reverse(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      return names.map(name => ({ name, savedAt: new Date(Number(name.slice(0, 13))).toISOString() }));
    },
    restore: (id, name, by) => serialized(async () => {
      dataset(id);
      if (!SNAPSHOT_NAME.test(String(name))) throw new MappingError('Ung\u00fcltiger Verlaufseintrag.');
      let saved;
      try { saved = JSON.parse(await readFile(path.join(historyDir(id), name), 'utf8')).mapping; } catch { throw new MappingError('Verlaufseintrag nicht gefunden.', 404); }
      return persist(id, saved, by);
    }),
  };
}
