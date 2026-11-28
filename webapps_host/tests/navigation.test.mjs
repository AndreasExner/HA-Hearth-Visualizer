import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApplication } from '../server/app.mjs';

test('remembered release entry follows active visual for LAN and Ingress; assets and explicit preview stay immutable', async () => {
  for (const ingress of [false, true]) {
    const root=await mkdtemp(path.join(tmpdir(),'ha-navigation-test-'));
    let server;
    try {
      for (const version of ['old','new','custom']) {
        const folder=path.join(root,'apps/energy/releases',version);
        await mkdir(path.join(folder,'assets'),{recursive:true});
        await writeFile(path.join(folder,'manifest.json'),JSON.stringify({schemaVersion:1,id:'energy',name:'Energy',version,entry:'index.html'}));
        await writeFile(path.join(folder,'index.html'),`<html>${version}</html>`);
        await writeFile(path.join(folder,'assets/main.js'),`console.log('${version}')`);
      }
      const active=version=>writeFile(path.join(root,'active.json'),JSON.stringify({schemaVersion:1,apps:{energy:version}}));
      await active('new');
      server=createApplication({dataDir:root,demo:true,ingress,ingressProxy:'127.0.0.1',hostVersion:'0.1.3',getSnapshot:()=>({}),subscribe:()=>()=>{}}).listen(0,'127.0.0.1');
      await new Promise(r=>server.once('listening',r));
      const base=`http://127.0.0.1:${server.address().port}`;
      const old=base+'/apps/energy/r/old/index.html';
      let response=await fetch(old+'?view=embedded&unrelated=ignore',{redirect:'manual'});
      assert.equal(response.status,302);
      assert.equal(response.headers.get('location'),'../new/index.html?view=embedded');
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(response.headers.get('x-visual-version'),'new');
      response=await fetch(old);
      assert.equal(await response.text(),'<html>new</html>');
      assert.equal(response.headers.get('x-webapps-version'),'0.1.3');
      assert.equal(await (await fetch(old+'?pin=1')).text(),'<html>old</html>');
      response=await fetch(base+'/apps/energy/r/old/assets/main.js');
      assert.equal(await response.text(),"console.log('old')");
      assert.match(response.headers.get('cache-control'),/immutable/);
      await active('custom');
      assert.equal(await (await fetch(old)).text(),'<html>custom</html>');
      await active('old'); // Rollback follows the active pointer, not highest version.
      assert.equal(await (await fetch(base+'/apps/energy/r/new/index.html')).text(),'<html>old</html>');
      const info=await (await fetch(base+'/api/host')).json();
      assert.equal(info.hostVersion,'0.1.3');assert.equal(info.visuals[0].version,'old');
      // Relative redirection remains inside the original Ingress prefix.
      assert.equal(new URL('../new/index.html?view=embedded','http://ha.local/api/hassio_ingress/prefix/apps/energy/r/old/index.html').pathname,'/api/hassio_ingress/prefix/apps/energy/r/new/index.html');
    } finally {if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await rm(root,{recursive:true,force:true});}
  }
});