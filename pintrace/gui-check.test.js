'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {extension,selection,checkReport}=require('./gui-check');
const record=require('./evidence/UART-loop');
const config=require('./extension/extension.json');
const {buildDemoScenario}=require('./joint-ui');
const {locations}=require('./editor');

test('GUI evidence requires exactly one enabled registration of the packaged version',()=>{
  const row={uuid:config.uuid,config,isEnable:true,isShowAtHeaderMenu:false};
  assert.deepEqual(extension([row]),{version:config.version,enabled:true,topMenu:false});
  for(const entries of [[],[row,row],[{...row,isEnable:false}],
    [{...row,config:{version:'old'}}],[{...row,uuid:'unrelated'}]]){
    assert.throws(()=>extension(entries));
  }
});

test('GUI exports must match the intended stage, including swapped endpoints and the approved change',()=>{
  const reports=['baseline','planned','swapped','repaired'].map(key=>buildDemoScenario(record,key).report);
  for(const r of reports){
    const copy=JSON.parse(JSON.stringify(r));
    for(const i of copy.issues)if(i.line)i.line+=100;
    assert.equal(checkReport(copy,r).exitCode,r.exitCode);
    for(const change of [
      c=>c.contractFingerprint='edited',c=>c.summary.issues++,
      c=>c.pcb.copper.summary.openNets++,c=>c.schematic.accepted.push({code:'EXTRA'}),
      c=>c.pcb.inspectExitCode=5,c=>c.pcb.copper.unsupported.push({line:7}),
      c=>c.schematic.passed=!c.schematic.passed
    ]){
      const wrong=structuredClone(copy);
      change(wrong);
      assert.throws(()=>checkReport(wrong,r));
    }
  }
  assert.throws(()=>checkReport(reports[0],reports[1]));
  assert.throws(()=>checkReport(reports[2],reports[3]));
  const changed=structuredClone(reports[2]);
  changed.issues[0].pin='U1-4';
  assert.throws(()=>checkReport(changed,reports[2]));
});

test('GUI selection proof rejects wrong layer at the same midpoint, extra selection, or an empty result',()=>{
  const {pcbText,report}=buildDemoScenario(record,'swapped');
  const targets=locations({board:{text:pcbText}},report);
  const routes=targets.filter(t=>t.kind==='trace');
  assert.equal(routes.length,2);
  const [a,b]=routes;
  assert.deepEqual([a.x,a.y],[b.x,b.y]);
  assert.notEqual(a.layer,b.layer);
  for(const t of targets){
    assert.equal(selection([t.id],targets,t.kind,t.pin).layer,t.layer);
  }
  for(const ids of [[],[b.id],[a.id,b.id]]){
    assert.throws(()=>selection(ids,targets,'trace',a.pin));
  }
});
