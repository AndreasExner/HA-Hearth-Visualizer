import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('frontend releases normalize Windows line endings and include license notices', async () => {
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const root = await mkdtemp(path.join(tmpdir(), 'ha-release-test-'));
  const run = promisify(execFile);
  try {
    for (const dir of ['tools', 'server', 'build/energy', 'build/energy-table', 'visuals/energy/client', 'visuals/energy-table/client']) await mkdir(path.join(root, dir), { recursive: true });
    await cp(path.join(source, 'tools/release.mjs'), path.join(root, 'tools/release.mjs'));
    await cp(path.join(source, 'tools/visuals.mjs'), path.join(root, 'tools/visuals.mjs'));
    await cp(path.join(source, 'server/releases.mjs'), path.join(root, 'server/releases.mjs'));
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
    for (const id of ['energy','energy-table']) {
      await writeFile(path.join(root, 'visuals', id, 'visual.json'),JSON.stringify({schemaVersion:1,id,name:id,dataSource:'energy'}));
      await writeFile(path.join(root,'visuals',id,'client/index.html'),'<html>Source</html>');
    }
    await writeFile(path.join(root,'build/energy-table/index.html'),'<html>Table</html>');
    await writeFile(path.join(root, 'build/energy/index.html'), '<html>Energy\r\n</html>\r\n');
    await writeFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'Copyright\r\nPermission\r\n');
    await run(process.execPath, [path.join(root, 'tools/release.mjs')]);
    const first = JSON.parse(await readFile(path.join(root, 'bundled/active.json'))).apps.energy;
    await writeFile(path.join(root, 'build/energy/index.html'), '<html>Energy\n</html>\n');
    await writeFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'Copyright\nPermission\n');
    await run(process.execPath, [path.join(root, 'tools/release.mjs')]);
    const second = JSON.parse(await readFile(path.join(root, 'bundled/active.json'))).apps.energy;
    assert.equal(second, first);
    assert.match(first, /^1\.2\.3-[a-f0-9]{12}$/);
    const release = path.join(root, 'bundled/apps/energy/releases', first);
    assert.doesNotMatch(await readFile(path.join(release, 'index.html'), 'utf8'), /\r/);
    assert.equal(JSON.parse(await readFile(path.join(release, 'licenses.json'))).notices, 'Copyright\nPermission\n');
    const active=JSON.parse(await readFile(path.join(root,'bundled/active.json')));
    const table=path.join(root,'bundled/apps/energy-table/releases',active.apps['energy-table']);
    assert.equal(JSON.parse(await readFile(path.join(table,'manifest.json'))).dataSource,'energy');
    assert.deepEqual(Object.keys(active.apps),['energy','energy-table']);
  } finally { await rm(root, { recursive: true, force: true }); }
});