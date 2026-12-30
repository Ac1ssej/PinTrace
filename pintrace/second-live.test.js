'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {checkNative,expectedPins,stagePlan,STAGE_NAMES}=require('./second-live');
const record=require('./evidence/I2C-loop.json');
const {freezeContract,verifyContract,verificationExitCode}=require('./chain');
const {parse}=require('./engine');

test('I2C native evidence cannot be green if truncated or missing a DRC result',()=>{
  const base=record.stages[0];
  checkNative(base);
  for(const override of [{hasMore:true},{ratlines:1},{drc:null},
    {drc:{...base.drc,state:'pending'}},{drc:{...base.drc,totalCount:1}}])
    assert.throws(()=>checkNative({...base,...override}));
});

// Reconstruct just the designed pin groups. Geometry and the recorded DRC
// require a separate real project run. This test exercises logical paths only.
test('I2C planned pin groups preserve the test point and change only downstream endpoints',()=>{
  function netlist(key){
    const nets=new Map();
    for(const [pin,name] of Object.entries(expectedPins(key))){
      if(!nets.has(name))nets.set(name,[]);
      nets.get(name).push(pin);
    }
    return parse([...nets].map(([n,pins])=>['(',n,...pins,')'].join('\n')).join('\n'),key);
  }
  const contract=freezeContract(netlist('baseline'),{protect:'P1-1,P1-2',allow:{addPins:[{pin:'TP1-1',net:'SDA_EXT'}]}});
  assert.deepEqual(record.stages.map(s=>s.key),STAGE_NAMES);
  assert.deepEqual(STAGE_NAMES.map(k=>stagePlan(k).previous),[null,'baseline','planned','fault']);
  for(const s of record.stages){
    checkNative(s);
    const result=verifyContract(contract,netlist(s.key));
    assert.equal(verificationExitCode(result),s.jointExit);
    assert.deepEqual(result.accepted,s.accepted);
    assert.deepEqual(result.violations.map(v=>[v.pin,v.broken[0].to,v.retargeted[0].pin]).sort(),
      s.key==='fault'?[['P1-1','P2-1','P2-2'],['P1-2','P2-2','P2-1']]:[]);
  }
});
