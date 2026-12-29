'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepare,compare,exitCode}=require('./engine');
function example(layer=1,trace='RX',traceLayer=layer,off=0){
  const rows=[],row=(type,id,obj)=>rows.push(JSON.stringify({type,id})+'||'+JSON.stringify(obj)+'|');
  row('DOCHEAD','',{docType:'FOOTPRINT',uuid:'F'});
  row('PAD','pad',{num:'1',centerX:10,centerY:5});
  row('DOCHEAD','',{docType:'DEVICE',uuid:'D'});
  row('META','',{attributes:{Footprint:'F'}});
  row('DOCHEAD','',{docType:'PCB'});
  row('COMPONENT','c',{layerId:layer,x:100,y:200,angle:90});
  row('ATTR','ref',{key:'Designator',value:'J1',parentId:'c'});
  row('ATTR','dev',{key:'Device',value:'D',parentId:'c'});
  row('PAD_NET',JSON.stringify(['PAD_NET','c','1','pad']),{padNet:'RX'});
  row('LINE','e1',{layerId:traceLayer,startX:(layer===1?95:105)+off,startY:210,endX:150,endY:210,netName:trace,width:6});
  return rows.join('\n');
}
for(const layer of [1,2])test('device footprint fallback and rotation on layer '+layer,()=>{
  const draft=prepare(example(),example(layer));
  const [pt]=draft.layouts[1].points;
  assert.deepEqual([pt.x,pt.y,pt.line],[layer===1?95:105,210,9]);
  assert.equal(draft().evidence[1].matchedCentres,1);
  assert.equal(exitCode(draft()),0);
});
test('unchanged logical connectivity does not hide an endpoint conflict',()=>{
  const r=compare(example(),example(1,'TX'),{protect:'J1'});
  assert.equal(r.status,'same');
  assert.equal(r.guard.passed,true);
  assert.equal(r.evidence[1].conflicts[0].near[0].line,10);
  assert.equal(exitCode(r),5);
});
test('other layer and out-of-tolerance endpoints are not evidence',()=>{
  for(const t of [example(1,'TX',2),example(1,'TX',1,0.021)]){
    const r=compare(example(),t);
    assert.equal(r.evidence[1].matchedCentres,0);
    assert.equal(exitCode(r),0);
  }
  assert.equal(exitCode(compare(example(),example(1,'TX',1,-0.019))),5);
});
test('missing footprint is explicitly reported as unlocated',()=>{
  const r=compare(example(),example().replace('"Footprint":"F"','"Footprint":"bad"'));
  assert.equal(r.evidence[1].located,0);
  assert.equal(r.evidence[1].total,1);
});
