import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportingTemplate, parseReports, confirmState } from '../server/reporting.mjs';
import { readSensor } from '../server/sensors.mjs';
import { buildSnapshot as build, demoStates as demo } from '../server/datasets/index.mjs';
const buildSnapshot=(...args)=>build('energy',...args), demoStates=mapping=>demo('energy',mapping);
import { readFile } from 'node:fs/promises';

test('metadata template is fixed, scoped to sensor IDs and updates unchanged values each minute', () => {
  const template=reportingTemplate(['sensor.zero','sensor.zero','sensor.grid']);
  assert.match(template,/now\(\)/);assert.match(template,/s.last_reported.isoformat\(\)/);
  assert.equal((template.match(/sensor.zero/g)??[]).length,1);
  assert.throws(()=>reportingTemplate(['script.start']));
  assert.throws(()=>reportingTemplate(["sensor.x' }} injected"]));
});

test('cached JSON report time is not certified; live old reports remain stale and mismatched state metadata is ignored', () => {
  const now=Date.parse('2026-11-28T19:40:00Z'),old='2026-11-28T16:39:39Z';
  const cached={entity_id:'sensor.zero',state:'0',attributes:{unit_of_measurement:'W'},last_updated:old,last_reported:old};
  const allowed=new Set(['sensor.zero']);
  let entity=confirmState(cached,new Map(),now);
  let metric=readSensor('sensor.zero',{unit:'W'},{'sensor.zero':entity},now);
  assert.equal(metric.status,'ok');assert.equal(metric.freshnessBasis,'verified');assert.equal(metric.reportedAt,null);assert.equal(metric.cachedReportedAt,old);
  const reports=time=>parseReports(JSON.stringify({schemaVersion:1,reports:[{entityId:'sensor.zero',state:'0',updatedAt:old,reportedAt:time}]}),allowed);
  entity=confirmState(cached,reports('2026-11-28T19:39:59Z'),now);
  metric=readSensor('sensor.zero',{unit:'W'},{'sensor.zero':entity},now);
  assert.equal(metric.status,'ok');assert.equal(metric.reportedAt,'2026-11-28T19:39:59Z');
  entity=confirmState(cached,reports(old),now);
  assert.equal(readSensor('sensor.zero',{unit:'W'},{'sensor.zero':entity},now).status,'stale');
  entity=confirmState({...cached,state:'2',last_updated:'2026-11-28T19:39:59Z'},reports(old),now);
  assert.equal(entity.reported_time_cached,true);assert.equal(entity.state,'2');
  assert.equal(parseReports('not json',allowed),null);
  assert.equal(parseReports(null,allowed),null);
  assert.equal(parseReports({schemaVersion:1,reports:[{entityId:'sensor.zero',state:'0',updatedAt:old,reportedAt:old}]},allowed).size,1);
  assert.equal(parseReports(JSON.stringify({schemaVersion:1,reports:[{entityId:'sensor.private',state:'0',updatedAt:old,reportedAt:old}]}),allowed).size,0);
});

test('live metadata restores energy and residual values despite frozen JSON report timestamps', async () => {
  const mapping=JSON.parse(await readFile(new URL('../config/energy.json',import.meta.url),'utf8'));
  const states=demoStates(mapping),now=Date.now(),old=new Date(now-3*3600_000).toISOString();
  const reports=new Map();
  for(const [id,entity] of Object.entries(states)) {
    entity.entity_id=id;entity.last_updated=old;entity.last_reported=old;
    reports.set(id,{entityId:id,state:entity.state,updatedAt:old,reportedAt:new Date(now).toISOString()});
    states[id]=confirmState(entity,reports,now);
  }
  const data=buildSnapshot(mapping,states,'connected','live',now);
  assert.equal(data.metrics.houseOther.status,'ok');assert.equal(data.metrics.houseOther.value,1200);
  reports.set('sensor.inverter_wirkleistung',{...reports.get('sensor.inverter_wirkleistung'),reportedAt:old});
  states['sensor.inverter_wirkleistung']=confirmState(states['sensor.inverter_wirkleistung'],reports,now);
  const stale=buildSnapshot(mapping,states,'connected','live',now);
  assert.equal(stale.metrics.inverter.status,'stale');assert.equal(stale.metrics.houseOther.value,null);
});