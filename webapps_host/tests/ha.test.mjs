import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { connectHomeAssistant } from '../server/ha.mjs';
import { readSensor } from '../server/telemetry.mjs';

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
      else if (m.type==='render_template') socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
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
    assert.deepEqual(commands,['auth','subscribe_events','render_template','get_states']);
    assert.ok(status.includes('connected'));
  } finally { stop?.(); for(const s of server.clients)s.terminate(); await new Promise(resolve=>server.close(resolve)); }
});

test('periodic HA reads confirm unchanged states and remove vanished entities; refresh race keeps newer events', async () => {
  const server=new WebSocketServer({port:0,host:'127.0.0.1'});await new Promise(r=>server.once('listening',r));
  const commands=[];let reads=0,stop,firstConfirmation;
  const older={entity_id:'sensor.zero',state:'0',attributes:{unit_of_measurement:'W'},last_updated:'2026-11-28T16:39:39Z'};
  server.on('connection',socket=>{
    socket.send(JSON.stringify({type:'auth_required'}));
    socket.on('message',raw=>{
      const m=JSON.parse(raw);commands.push(m.type);
      if(m.type==='auth')socket.send(JSON.stringify({type:'auth_ok'}));
      else if(m.type==='subscribe_events')socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
      else if(m.type==='render_template')socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
      else if(m.type==='get_states') {
        reads++;
        const items=reads===1?[older,{...older,entity_id:'sensor.gone'}]:[older];
        if(reads===3)socket.send(JSON.stringify({type:'event',event:{data:{entity_id:'sensor.zero',new_state:{...older,state:'2',last_updated:'2026-11-28T18:40:01Z'}}}}));
        socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:items}));
      }
    });
  });
  try {
    const final=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error('Refresh timeout')),3000);
      stop=connectHomeAssistant({url:`ws://127.0.0.1:${server.address().port}`,token:'fake-test',entityIds:['sensor.zero','sensor.gone'],refreshIntervalMs:40,onStatus:()=>{},onStates:s=>{
        if(reads===1)firstConfirmation=s['sensor.zero'].verified_at;
        if(reads===2){assert.ok(s['sensor.zero'].verified_at>firstConfirmation);assert.equal(s['sensor.gone'],undefined);}
        if(reads===3&&s['sensor.zero'].state==='2'){clearTimeout(timeout);resolve(s);}
      }});
    });
    assert.equal(final['sensor.zero'].state,'2');assert.equal(final['sensor.zero'].last_reported,undefined);
    assert.ok(commands.filter(c=>c==='get_states').length>=3);
    assert.ok(commands.every(c=>['auth','subscribe_events','get_states','render_template'].includes(c)));
  } finally {stop?.();for(const client of server.clients)client.terminate();await new Promise(r=>server.close(r));}
});

test('live report subscription repairs cached last_reported and periodic reads do not overwrite it', async () => {
  const server=new WebSocketServer({port:0,host:'127.0.0.1'});await new Promise(r=>server.once('listening',r));
  let stop,reads=0,reportingId;
  const now=Date.now(),old=new Date(now-2*3600_000).toISOString(),reported=new Date(now).toISOString();
  const cached={entity_id:'sensor.zero',state:'0',attributes:{unit_of_measurement:'W'},last_updated:old,last_reported:old};
  server.on('connection',socket=>{
    socket.send(JSON.stringify({type:'auth_required'}));
    socket.on('message',raw=>{
      const m=JSON.parse(raw);
      if(m.type==='auth')socket.send(JSON.stringify({type:'auth_ok'}));
      else if(m.type==='subscribe_events')socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
      else if(m.type==='render_template') {
        reportingId=m.id; assert.match(m.template,/now\(\)/); assert.match(m.template,/sensor.zero/);
        socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:null}));
        socket.send(JSON.stringify({id:m.id,type:'event',event:{result:{schemaVersion:1,reports:[{entityId:'sensor.zero',state:'0',updatedAt:old,reportedAt:reported}]}}}));
      } else if(m.type==='get_states') {
        reads++;socket.send(JSON.stringify({id:m.id,type:'result',success:true,result:[cached]}));
      }
    });
  });
  try {
    const final=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Metadata test timeout')),3000);
      stop=connectHomeAssistant({url:`ws://127.0.0.1:${server.address().port}`,token:'fake-test',entityIds:['sensor.zero'],refreshIntervalMs:40,onStatus:()=>{},onStates:states=>{
        if(reads>=2&&states['sensor.zero']?.reported_time_cached===false){clearTimeout(timer);resolve(states);}
      }});
    });
    assert.ok(reportingId);assert.equal(final['sensor.zero'].last_reported,reported);
    const metric=readSensor('sensor.zero',{unit:'W'},final,now);
    assert.equal(metric.value,0);assert.equal(metric.status,'ok');assert.equal(metric.freshnessBasis,'reported');
  } finally {stop?.();for(const client of server.clients)client.terminate();await new Promise(r=>server.close(r));}
});