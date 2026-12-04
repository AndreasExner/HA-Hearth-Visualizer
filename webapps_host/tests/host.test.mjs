import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server/app.mjs';
import { validateRelease } from '../server/releases.mjs';
import { initializeData } from '../server/bootstrap.mjs';
import { openAccessStore } from '../server/access.mjs';

test('LAN API needs a device token cookie; revocation is immediate and ingress is trusted only by socket', async () => {
  const root=await mkdtemp(path.join(tmpdir(),'ha-auth-test-'));
  await makeRelease(root,'energy','v1');await makeRelease(root,'weather','v1','energy');await registry(root,{energy:'v1',weather:'v1'});
  const access=await openAccessStore(root);
  const created=await access.create({name:'Wandtablet',visuals:['energy']});
  const app = createApplication({dataDir:root,access,getSnapshot:()=>({}),subscribe:()=>()=>{}});
  const server = app.listen(0,'127.0.0.1'); await new Promise(r=>server.once('listening',r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base+'/api/apps/energy/snapshot')).status,401);
    assert.equal((await fetch(base+'/api/host')).status,401);
    assert.equal((await fetch(base+'/api/apps/energy/snapshot',{headers:{'X-Ingress-Path':'/fake','X-Remote-User-Id':'a'.repeat(32)}})).status,401);
    const wrong=await fetch(`${base}/apps/energy/?access=${'a'.repeat(12)}.${'b'.repeat(43)}`,{redirect:'manual'});
    assert.equal(wrong.status,302);assert.equal(wrong.headers.get('location'),'/apps/energy/');assert.equal(wrong.headers.get('set-cookie'),null);
    const wrongSecret=await fetch(`${base}/apps/energy/?access=${created.id}.${'b'.repeat(43)}`,{redirect:'manual'});
    assert.equal(wrongSecret.headers.get('set-cookie'),null);
    const redeemed=await fetch(`${base}/apps/energy/?access=${created.token}&view=embedded&floor=dg&other=ignored`,{redirect:'manual'});
    assert.equal(redeemed.status,302);assert.equal(redeemed.headers.get('location'),'/apps/energy/?view=embedded&floor=dg');
    assert.doesNotMatch(redeemed.headers.get('location'),/access|token/i);assert.equal(redeemed.headers.get('referrer-policy'),'no-referrer');
    const set=redeemed.headers.get('set-cookie');assert.match(set,/HttpOnly/i);assert.match(set,/SameSite=Lax/i);assert.match(set,/Max-Age=34560000/);
    const cookie=set.split(';')[0];
    assert.equal((await fetch(base+'/api/apps/energy/snapshot',{headers:{Cookie:cookie}})).status,200);
    assert.equal((await fetch(base+'/api/apps/weather/snapshot',{headers:{Cookie:cookie}})).status,403);
    assert.deepEqual((await (await fetch(base+'/api/apps',{headers:{Cookie:cookie}})).json()).map(item=>item.id),['energy']);
    assert.deepEqual((await (await fetch(base+'/api/host',{headers:{Cookie:cookie}})).json()).visuals.map(item=>item.id),['energy']);
    assert.equal((await fetch(`${base}/apps/weather/?access=${created.token}`,{redirect:'manual'})).status,403);
    assert.equal((await fetch(base+'/api/session',{headers:{Cookie:cookie}}).then(r=>r.json())).authenticated,true);
    assert.equal((await fetch(base+'/api/session',{method:'POST',headers:{'Content-Type':'application/json',Origin:base,Cookie:cookie},body:'{"password":"x"}'})).status,404);
    assert.equal((await fetch(base+'/api/call_service',{method:'POST',headers:{Origin:base,Cookie:cookie}})).status,404);
    assert.equal((await fetch(base+'/api/access',{headers:{Cookie:cookie}})).status,404);
    const redirectAttempt=await fetch(`${base}//evil.example/?access=${created.token}`,{redirect:'manual'});
    assert.equal(redirectAttempt.headers.get('location'),null);assert.equal(redirectAttempt.headers.get('set-cookie'),null);
    await access.revoke(created.id);
    assert.equal((await fetch(base+'/api/apps/energy/snapshot',{headers:{Cookie:cookie}})).status,401);
    assert.equal((await fetch(`${base}/apps/energy/?access=${created.token}`,{redirect:'manual'})).headers.get('set-cookie'),null);
  } finally { server.closeAllConnections(); await new Promise(r=>server.close(r)); await rm(root,{recursive:true,force:true}); }
  const restricted=createApplication({dataDir:tmpdir(),ingress:true,getSnapshot:()=>({}),subscribe:()=>()=>{}}).listen(0,'127.0.0.1');
  await new Promise(r=>restricted.once('listening',r));
  try { assert.equal((await fetch(`http://127.0.0.1:${restricted.address().port}/health`,{headers:{'X-Forwarded-For':'172.30.32.2'}})).status,403); } finally { restricted.closeAllConnections(); await new Promise(r=>restricted.close(r)); }
});
test('release validation restricts identifiers and executable backend files',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'ha-webapps-test-'));
  try {
    await writeFile(path.join(root,'manifest.json'),JSON.stringify({schemaVersion:1,id:'energy',version:'test1',name:'Test',entry:'index.html'}));
    await writeFile(path.join(root,'index.html'),'<h1>Test</h1>');
    assert.equal((await validateRelease(root,'energy','test1')).fileCount,2);
    await writeFile(path.join(root,'bad.sh'),'echo unsafe'); await assert.rejects(validateRelease(root,'energy','test1'));
    await assert.rejects(validateRelease(root,'../escape','test1'));
  } finally { await rm(root,{recursive:true,force:true}); }
});

test('two frontend apps share host; activating a release is picked up without server restart',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'ha-registry-test-'));
  let server;
  async function release(id,version) {
    const dir=path.join(root,'apps',id,'releases',version);await mkdir(dir,{recursive:true});
    await writeFile(path.join(dir,'manifest.json'),JSON.stringify({schemaVersion:1,id,version,name:id,entry:'index.html'}));
    await writeFile(path.join(dir,'index.html'),`<h1>${id}-${version}</h1>`);
    return dir;
  }
  try {
    await release('energy','v1');await release('weather','v1');await release('energy','v2');
    await writeFile(path.join(root,'active.json'),JSON.stringify({schemaVersion:1,apps:{energy:'v1',weather:'v1'}}));
    server=createApplication({dataDir:root,demo:true,getSnapshot:()=>({}),subscribe:()=>()=>{}}).listen(0,'127.0.0.1');
    await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}`;
    assert.equal((await (await fetch(base+'/api/apps')).json()).length,2);
    assert.match(await (await fetch(base+'/apps/energy/')).text(),/energy-v1/);
    const embedded=await fetch(base+'/apps/energy/?view=embedded&floor=eg&floor=attic',{redirect:'manual'});
    assert.equal(embedded.headers.get('location'),'r/v1/index.html?view=embedded');
    const floor=await fetch(base+'/apps/energy/?view=embedded&floor=eg',{redirect:'manual'});
    assert.equal(floor.headers.get('location'),'r/v1/index.html?view=embedded&floor=eg');
    const unsupported=await fetch(base+'/apps/energy/?view=other&unrelated=value',{redirect:'manual'});
    assert.equal(unsupported.headers.get('location'),'r/v1/index.html');
    await writeFile(path.join(root,'active.json'),JSON.stringify({schemaVersion:1,apps:{energy:'v2',weather:'v1'}}));
    assert.match(await (await fetch(base+'/apps/energy/')).text(),/energy-v2/);
    assert.match(await (await fetch(base+'/apps/weather/')).text(),/weather-v1/);
    assert.equal((await fetch(base+'/apps/energy/r/v2/no-file.sh')).status,404);
  } finally { if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await rm(root,{recursive:true,force:true}); }
});

test('first start into existing data folder installs assets before registry; restart preserves user mapping',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'ha-bootstrap-test-'));
  const data=path.join(root,'data'), seed=path.join(root,'seed'), release=path.join(seed,'apps/energy/releases/v1');
  try {
    await mkdir(data,{recursive:true}); await mkdir(release,{recursive:true});
    await writeFile(path.join(release,'index.html'),'<h1>Energy</h1>');
    await writeFile(path.join(release,'manifest.json'),JSON.stringify({schemaVersion:1,id:'energy',name:'Energy',version:'v1',entry:'index.html'}));
    await writeFile(path.join(seed,'active.json'),JSON.stringify({schemaVersion:1,apps:{energy:'v1'}}));
    const mapping=path.join(root,'mapping.json');await writeFile(mapping,'{"user":false}');
    await initializeData(data,seed,mapping);
    await writeFile(path.join(data,'energy.json'),'{"user":true}');
    await initializeData(data,seed,mapping);
    assert.equal(await (await import('node:fs/promises')).readFile(path.join(data,'energy.json'),'utf8'),'{"user":true}');
  } finally { await rm(root,{recursive:true,force:true}); }
});

async function makeRelease(root, id, version, dataSource) {
  const dir = path.join(root, 'apps', id, 'releases', version);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), `<html>${id}-${version}</html>`);
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, id, name: id, version, entry: 'index.html', ...(dataSource ? {dataSource} : {}) }));
}
async function registry(root, apps) {
  await writeFile(path.join(root, 'active.json'), JSON.stringify({ schemaVersion: 1, apps }));
}

test('app upgrade and rollback update bundled frontend but retain mapping and old releases', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ha-upgrade-test-'));
  const data = path.join(root, 'data'), seed = path.join(root, 'seed'), mapping = path.join(root, 'mapping.json');
  try {
    await makeRelease(seed, 'energy', 'v1'); await registry(seed, { energy: 'v1' });
    await writeFile(mapping, '{"default":true}');
    await initializeData(data, seed, mapping);
    await writeFile(path.join(data, 'energy.json'), '{"custom":true}');
    await makeRelease(seed, 'energy', 'v2'); await registry(seed, { energy: 'v2' });
    await initializeData(data, seed, mapping);
    assert.equal(JSON.parse(await readFile(path.join(data, 'active.json'))).apps.energy, 'v2');
    assert.equal(JSON.parse(await readFile(path.join(data, 'active.json.previous'))).apps.energy, 'v1');
    assert.equal(await readFile(path.join(data, 'energy.json'), 'utf8'), '{"custom":true}');
    await access(path.join(data, 'apps/energy/releases/v1/index.html'));
    await makeRelease(seed, 'energy-table', 'v1', 'energy');
    await registry(seed, {energy:'v2','energy-table':'v1'}); await initializeData(data,seed,mapping);
    assert.equal(JSON.parse(await readFile(path.join(data,'active.json'))).apps['energy-table'],'v1');
    await registry(seed, { energy: 'v1' }); await initializeData(data, seed, mapping);
    assert.equal(JSON.parse(await readFile(path.join(data, 'active.json'))).apps.energy, 'v1');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('app upgrade preserves custom active frontend and unrelated apps', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ha-custom-upgrade-test-'));
  const data = path.join(root, 'data'), seed = path.join(root, 'seed'), mapping = path.join(root, 'mapping.json');
  try {
    await makeRelease(seed, 'energy', 'v1'); await registry(seed, { energy: 'v1' }); await writeFile(mapping, '{}');
    await initializeData(data, seed, mapping);
    await makeRelease(data, 'energy', 'custom1'); await makeRelease(data, 'weather', 'custom1');
    await registry(data, { energy: 'custom1', weather: 'custom1' });
    await makeRelease(seed, 'energy', 'v2'); await registry(seed, { energy: 'v2' });
    await initializeData(data, seed, mapping);
    assert.deepEqual(JSON.parse(await readFile(path.join(data, 'active.json'))).apps, { energy: 'custom1', weather: 'custom1' });
    await access(path.join(data, 'apps/energy/releases/v2/index.html'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('legacy baseline absence and invalid update do not overwrite active registry', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ha-legacy-upgrade-test-'));
  const data = path.join(root, 'data'), seed = path.join(root, 'seed'), mapping = path.join(root, 'mapping.json');
  try {
    await makeRelease(data, 'energy', 'legacy'); await registry(data, { energy: 'legacy' });
    await makeRelease(seed, 'energy', 'v1'); await registry(seed, { energy: 'v1' }); await writeFile(mapping, '{}');
    await initializeData(data, seed, mapping);
    assert.equal(JSON.parse(await readFile(path.join(data, 'active.json'))).apps.energy, 'legacy');
    const previous = await readFile(path.join(data, 'active.json'), 'utf8');
    const baseline = await readFile(path.join(data, 'bundled-baseline.json'), 'utf8');
    await registry(seed, { energy: 'missing-release' });
    await assert.rejects(initializeData(data, seed, mapping));
    assert.equal(await readFile(path.join(data, 'active.json'), 'utf8'), previous);
    assert.equal(await readFile(path.join(data, 'bundled-baseline.json'), 'utf8'), baseline);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('multiple visuals share an explicit dataset, static and unknown contracts have no data API', async () => {
  const root=await mkdtemp(path.join(tmpdir(),'ha-visual-api-test-'));
  let server;
  try {
    await makeRelease(root,'energy','v1','energy'); await makeRelease(root,'energy-table','v1','energy');
    await makeRelease(root,'static-visual','v1'); await makeRelease(root,'unknown-data','v1','forecast'); await makeRelease(root,'weather','v1','weather');
    await registry(root,{energy:'v1','energy-table':'v1','static-visual':'v1','unknown-data':'v1',weather:'v1'});
    server=createApplication({dataDir:root,demo:true,getSnapshot:id=>({appId:id}),subscribe:()=>()=>{}}).listen(0,'127.0.0.1');
    await new Promise(r=>server.once('listening',r));
    const base=`http://127.0.0.1:${server.address().port}`;
    assert.deepEqual(await (await fetch(base+'/api/apps/energy-table/snapshot')).json(),{appId:'energy'});
    assert.deepEqual(await (await fetch(base+'/api/apps/weather/snapshot')).json(),{appId:'weather'});
    for(const id of ['static-visual','unknown-data','missing']) assert.equal((await fetch(`${base}/api/apps/${id}/snapshot`)).status,404);
    const stream=await fetch(base+'/api/apps/energy-table/events');
    const reader=stream.body.getReader(); const chunk=await reader.read();
    assert.match(new TextDecoder().decode(chunk.value),/event: snapshot\ndata: {"appId":"energy"}/); await reader.cancel();
  } finally {if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await rm(root,{recursive:true,force:true});}
});