import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { connectHomeAssistant } from '../server/ha.mjs';

test('HA client only reads and filters states, buffers initial updates', async () => {
  const server = new WebSocketServer({port:0,host:'127.0.0.1'});
  await new Promise(resolve=>server.once('listening',resolve));
  const commands = [], status = [];
  const older = {entity_id:'sensor.pv',state:'1',last_updated:'2026-01-01T00:00:00Z'};
  const newer = {...older,state:'2',last_updated:'2026-01-01T00:00:01Z'};
  server.on('connection',socket=>{
    socket.send(JSON.stringify({type:'auth_required'}));
    socket.on('message',raw=>{
      const m = JSON.parse(raw); commands.push(m.type);
      if (m.type==='auth') socket.send(JSON.stringify({type:'auth_ok'}));
      else if (m.type==='subscribe_events') socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
      else if (m.type==='get_states') {
        socket.send(JSON.stringify({type:'event',event:{data:{entity_id:'sensor.pv',new_state:newer}}}));
        socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:[older,{entity_id:'sensor.secret',state:'private'}]}));
      }
    });
  });
  let stop;
  try {
    const states=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('HA test timeout')),3000);
      stop=connectHomeAssistant({url:`ws://127.0.0.1:${server.address().port}`,token:'fake-test-only',entityIds:['sensor.pv'],onStatus:s=>status.push(s),onStates:s=>{clearTimeout(timeout);resolve(s);}});
    });
    assert.equal(states['sensor.pv'].state,'2');
    assert.deepEqual(Object.keys(states),['sensor.pv']);
    assert.deepEqual(commands,['auth','subscribe_events','get_states']);
    assert.ok(status.includes('connected'));
  } finally { stop?.(); for(const s of server.clients)s.terminate(); await new Promise(resolve=>server.close(resolve)); }
});