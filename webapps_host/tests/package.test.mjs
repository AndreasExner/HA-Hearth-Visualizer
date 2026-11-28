import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('HA app, npm package and lockfile versions remain synchronized', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let config = path.join(root, 'ha-app/config.yaml');
  try { await access(config); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    config = path.join(root, 'config.yaml');
  }
  const yaml = await readFile(config, 'utf8');
  const appVersion = yaml.match(/^version:\s*"([^"]+)"\s*$/m)?.[1];
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(appVersion, pkg.version, 'HA updates need the same version as the frontend package');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(yaml, /^slug: webapps_host$/m);
  assert.doesNotMatch(yaml, /^image:/m, 'Supervisor builds this repository app without a registry login');
});