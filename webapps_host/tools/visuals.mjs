import { readdir, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { SAFE_ID } from '../server/releases.mjs';

/** One independently built frontend per folder; dataSource names a server
 * contract, not an entity or arbitrary HA proxy. No per-visual credentials. */
export async function discoverVisuals(root) {
  const directory = path.join(root, 'visuals');
  const visuals = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() || !SAFE_ID.test(entry.name)) throw new Error('Ungültiger Visual-Ordner');
    const definition = JSON.parse(await readFile(path.join(directory, entry.name, 'visual.json'), 'utf8'));
    if (definition.schemaVersion !== 1 || definition.id !== entry.name || typeof definition.name !== 'string' || !definition.name.trim()
      || (definition.dataSource !== undefined && !SAFE_ID.test(definition.dataSource))) throw new Error(`Ungültige Visual-Definition: ${entry.name}`);
    await access(path.join(directory, entry.name, 'client/index.html'));
    visuals.push(definition);
  }
  if (!visuals.length) throw new Error('Keine Visuals vorhanden');
  return visuals;
}