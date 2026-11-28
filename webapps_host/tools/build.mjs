import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverVisuals } from './visuals.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const visual of await discoverVisuals(root)) {
  console.log(`Visual bauen: ${visual.id}`);
  // Isolate Vite/Rollup plugin caches between roots and frameworks.
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./build-visual.mjs', import.meta.url)), visual.id], { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Visual-Build fehlgeschlagen: ${visual.id}`)));
  });
}