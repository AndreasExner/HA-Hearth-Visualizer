import { createHash } from 'node:crypto';
import { readFile, readdir, mkdir, cp, writeFile, rename, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRelease, SAFE_ID } from '../server/releases.mjs';
import { discoverVisuals } from './visuals.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const notices = (await readFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8')).replace(/\r\n/g, '\n');
// Vite preserves source HTML line endings. Normalize generated text so Windows
// and Linux create the same content-addressed release, without trimming shaders.
async function normalizeText(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await normalizeText(file);
    else if (/\.(html|css|js|json)$/.test(entry.name)) {
      const original = await readFile(file, 'utf8');
      const normalized = original.replace(/\r\n/g, '\n');
      if (original !== normalized) await writeFile(file, normalized);
    }
  }
}
async function digest(dir) {
  const hash = createHash('sha256');
  async function scan(current) { for (const name of (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { const file = path.join(current, name.name); if (name.isDirectory()) await scan(file); else { hash.update(path.relative(dir, file).split(path.sep).join('/')); hash.update(await readFile(file)); } } }
  await scan(dir); return hash.digest('hex').slice(0, 12);
}
const { version: packageVersion } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const bundled = path.join(root, 'bundled');
const next = { schemaVersion: 1, apps: {} };
for (const visual of await discoverVisuals(root)) {
  const source = path.join(root, 'build', visual.id);
  await writeFile(path.join(source, 'licenses.json'), JSON.stringify({ notices }, null, 2));
  await normalizeText(source);
  const metadata = JSON.stringify({ ...visual, apiVersion: 1 });
  const hash = createHash('sha256').update(await digest(source)).update(metadata).digest('hex').slice(0, 12);
  const version = `${packageVersion}-${hash}`;
  const release = path.join(bundled, 'apps', visual.id, 'releases', version);
  try { await access(release); } catch { await mkdir(path.dirname(release), { recursive: true }); await cp(source, release, { recursive: true, errorOnExist: true, force: false }); }
  await writeFile(path.join(release, 'manifest.json'), JSON.stringify({ ...visual, version, entry: 'index.html', apiVersion: 1 }, null, 2));
  await validateRelease(release, visual.id, version);
  next.apps[visual.id] = version;
  console.log(`Visual-Release erstellt: ${visual.id} ${version}`);
}
// Publish only after every visual's release is complete and validated.
const pointer = path.join(bundled, 'active.json.new');
await writeFile(pointer, JSON.stringify(next, null, 2)); await rename(pointer, path.join(bundled, 'active.json'));

// --activate-local updates the local demo only, never remote HA.
if (process.argv.includes('--activate-local')) {
  const data = path.join(root, 'data'); await mkdir(data, { recursive: true });
  await cp(path.join(bundled, 'apps'), path.join(data, 'apps'), { recursive: true });
  let active = { schemaVersion: 1, apps: {} };
  try { active = JSON.parse(await readFile(path.join(data, 'active.json'), 'utf8')); } catch { /* first demo */ }
  if (Object.keys(active.apps).some(id => !SAFE_ID.test(id))) throw new Error('Lokale Registry ungültig');
  Object.assign(active.apps, next.apps);
  const temp = path.join(data, 'active.json.new'); await writeFile(temp, JSON.stringify(active, null, 2)); await rename(temp, path.join(data, 'active.json'));
  console.log('Lokale Demo-Version aktiviert.');
}