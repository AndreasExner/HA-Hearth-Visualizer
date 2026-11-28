import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { discoverVisuals } from '../tools/visuals.mjs';

test('two visual folders produce isolated Vite builds and reject mismatched IDs', async () => {
  const root=await mkdtemp(path.join(tmpdir(),'ha-visual-build-'));
  try {
    for(const id of ['energy','second']) {
      const folder=path.join(root,'visuals',id);await mkdir(path.join(folder,'client'),{recursive:true});
      await writeFile(path.join(folder,'visual.json'),JSON.stringify({schemaVersion:1,id,name:id,dataSource:'energy'}));
      await writeFile(path.join(folder,'client/index.html'),`<html><body>${id}<script type="module" src="./main.js"></script></body></html>`);
      await writeFile(path.join(folder,'client/main.js'),`console.log(${JSON.stringify(id)})`);
    }
    for(const visual of await discoverVisuals(root)) {
      await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../tools/build-visual.mjs',import.meta.url)),visual.id,root]);
      const html=await readFile(path.join(root,'build',visual.id,'index.html'),'utf8');
      assert.match(html,new RegExp(`<body>${visual.id}`));assert.match(html,/src="\.\/assets\//);
    }
    await writeFile(path.join(root,'visuals/second/visual.json'),JSON.stringify({schemaVersion:1,id:'wrong',name:'Wrong'}));
    await assert.rejects(discoverVisuals(root));
  } finally {await rm(root,{recursive:true,force:true});}
});