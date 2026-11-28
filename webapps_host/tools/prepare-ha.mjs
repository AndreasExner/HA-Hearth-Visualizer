import { mkdir, cp, readFile, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let metadata = path.join(root, 'ha-app');
try { await access(path.join(metadata, 'config.yaml')); } catch (error) {
	if (error.code !== 'ENOENT') throw error;
	metadata = root; // The published app folder is also a complete development project.
}
const out = path.join(root, 'ha-package/webapps_host');
await rm(out, { recursive: true, force: true }); await mkdir(out, { recursive: true });
for (const name of ['server', 'tools', 'config', 'bundled', 'package.json', 'package-lock.json', 'THIRD_PARTY_NOTICES.md']) await cp(path.join(root, name), path.join(out, name), { recursive: true });
for (const name of ['config.yaml', 'Dockerfile', '.dockerignore', 'CHANGELOG.md']) await cp(path.join(metadata, name), path.join(out, name));
await writeFile(path.join(out, 'DOCS.md'), await readFile(path.join(root, 'README.md')));
await writeFile(path.join(root, 'DOCS.md'), await readFile(path.join(root, 'README.md')));
console.log('HA-App-Paket vorbereitet: ha-package/webapps_host');