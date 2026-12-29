'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {review}=require('./uart-model');
const data=require('./evidence/UART-loop');
const {stagePlan,checkNative}=require('./uart-live');
const {standalone}=require('./make-uart');

test('UART: one frozen contract detects a coordinated swap with both networks routed',()=>{
  assert.deepEqual(data.stages.map(s=>s.key),['baseline','planned','swapped','repaired']);
  for(const [i,s] of data.stages.entries()){
    checkNative(s);
    assert.equal(s.previous,stagePlan(s.key).previous);
    assert.equal(s.wireCount,i?5:4);
    for(const key of ['boardSHA256','netSHA256','sheetSHA256'])assert.match(s[key],/^[a-f0-9]{64}$/);
    const r=review(data,i);
    assert.equal(r.exit,i===2?4:0);
    assert.equal(r.logical,'same');
    assert.equal(r.diff.evidence[1].copper.summary.connectedNets,2);
    assert.deepEqual(r.diff.verification.swaps,s.swaps);
    assert.deepEqual(r.diff.verification.accepted,s.accepted);
    if(i)assert.equal(s.schematic['TP1-1'],'TX');
  }
  assert.deepEqual(data.stages[2].swaps[0].pins,['J1-3','J1-4']);
  assert.deepEqual(data.stages[3].schematic,data.stages[1].schematic);
});
test('UART: cutting TX is a simulation and invalidates native counts for all four versions',()=>{
  for(const i of [0,1,2,3]){
    const r=review(data,i,true);
    assert.equal(r.exit,5);
    assert.equal(r.native,null);
    assert.deepEqual(r.diff.evidence[1].copper.opens.map(o=>o.net),['TX']);
    assert.equal(review(data,i).native.drc.totalCount,0);
  }
});
test('UART: reject stale contracts, inconsistent pins, incomplete native results and incorrect verdicts',()=>{
  for(const edit of [d=>d.contractFingerprint='other',d=>d.stages[2].schematic['J1-3']='TX',
    d=>d.stages[2].ratlines=1,d=>d.stages[2].connected=1,d=>d.stages[2].exit=0,d=>d.stages[2].routes.pop()]){
    const copy=structuredClone(data);
    edit(copy);
    assert.throws(()=>review(copy,2));
  }
  const s=data.stages[0];
  for(const change of [{ratlines:1},{hasMore:true},{drc:{...s.drc,failedItems:1}},
    {drc:{...s.drc,state:'failed'}},{drc:{...s.drc,types:['Netlist Error']}}])
    assert.throws(()=>checkNative({...s,...change}));
});
test('UART: standalone offline file embeds only hash-allowed scripts and derived evidence',()=>{
  const page=standalone();
  assert.doesNotMatch(page,/<script src=|unsafe-eval|RA6E2\.eprj3|[a-z]:\\Users\\/i);
  assert.equal((page.match(/'sha256-/g)||[]).length,8);
  assert.ok(page.includes(data.contractFingerprint));
});


test('UART: CLI and MCP reproduce the same complete reports on the public compact boards',()=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {board}=require('./uart-model'),{parse}=require('./engine');
  const {freezeContract}=require('./chain'),{contractOptions}=require('./intent');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pintrace-uart-'));
  try{
    const contract=freezeContract(parse(board(data.stages[0]),'baseline'),contractOptions({intent:data.intent}));
    fs.writeFileSync(path.join(root,'contract.json'),JSON.stringify(contract));
    for(const s of data.stages){
      const dir=path.join(root,s.key,'pcb');
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,'PCB2.epcb2'),board(s));
    }
    const rows=require('./uart-check').compareReports(root,data);
    assert.deepEqual(rows.map(r=>r.cli),[0,0,4,0]);
  }finally{
    fs.rmSync(root,{recursive:true,force:true});
  }
});
