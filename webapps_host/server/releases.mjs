import { readFile, readdir, realpath, lstat } from 'node:fs/promises';
import path from 'node:path';
export const SAFE_ID = /^[a-z][a-z0-9-]{0,47}$/;
export const SAFE_VERSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const ASSET = /\.(?:html|js|css|json|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|glb|gltf|bin)$/i;

export async function validateRelease(directory, expectedId, expectedVersion) {
  if (!SAFE_ID.test(expectedId) || !SAFE_VERSION.test(expectedVersion)) throw new Error('Ungültige App-/Release-ID');
  const root = await realpath(directory);
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.id !== expectedId || manifest.version !== expectedVersion || manifest.entry !== 'index.html' || typeof manifest.name !== 'string') throw new Error('Ungültiges App-Manifest');
  if (manifest.dataSource !== undefined && (typeof manifest.dataSource !== 'string' || !SAFE_ID.test(manifest.dataSource))) throw new Error('Ungültiger Datendienst im Visual-Manifest');
  let count = 0, bytes = 0;
  async function visit(dir) {
    for (const item of await readdir(dir)) {
      const name = path.join(dir, item), stat = await lstat(name);
      if (stat.isSymbolicLink() || item.startsWith('.') || (!stat.isDirectory() && !stat.isFile())) throw new Error('Links/versteckte Dateien sind nicht erlaubt');
      if (stat.isDirectory()) await visit(name);
      else {
        if (!ASSET.test(item)) throw new Error(`Nicht erlaubter Asset-Typ: ${item}`);
        bytes += stat.size; count++;
        if (count > 2000 || bytes > 64 * 1024 * 1024 || stat.size > 24 * 1024 * 1024) throw new Error('App-Paket zu groß');
      }
    }
  }
  await visit(root);
  await readFile(path.join(root, 'index.html'));
  return { ...manifest, directory: root, fileCount: count, bytes };
}

export async function loadRegistry(dataDir) {
  const file = JSON.parse(await readFile(path.join(dataDir, 'active.json'), 'utf8'));
  if (file.schemaVersion !== 1 || !file.apps || typeof file.apps !== 'object') throw new Error('Ungültiges Release-Verzeichnis');
  const apps = [];
  for (const [id, version] of Object.entries(file.apps)) {
    apps.push(await validateRelease(path.join(dataDir, 'apps', id, 'releases', version), id, version));
  }
  return apps;
}