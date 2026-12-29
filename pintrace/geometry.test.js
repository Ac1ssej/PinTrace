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

// A footprint may use arbitrary drawing coordinates. Moving its origin and
// every local vertex together must leave the placed copper unchanged.
function translated(layer, ox, oy, polygon=false) {
  const x=10+ox, y=5+oy;
  const defaultPad=polygon
    ? {padType:'POLYGON',path:[x-2,y-1,'L',x+2,y-1,x+2,y+1,x-2,y+1,x-2,y-1]}
    : {padType:'RECT',width:4,height:2};
  return example(layer).replace('{"num":"1","centerX":10,"centerY":5}',
    JSON.stringify({num:'1',centerX:x,centerY:y,defaultPad})+'|\n'+
    JSON.stringify({type:'CANVAS',id:'CANVAS'})+'||'+JSON.stringify({originX:ox,originY:oy}))
    .replace('{"docType":"PCB"}|','{"docType":"PCB"}|\n{"type":"CANVAS","id":"CANVAS"}||{"originX":900,"originY":15}|');
}
for(const layer of [1,2])for(const polygon of [false,true]){
  test('translated footprint preserves rotated '+(polygon?'polygon':'rectangle')+' on layer '+layer,()=>{
    const draft=prepare(translated(layer,0,0,polygon),translated(layer,21.25,-7.5,polygon));
    const [a,b]=draft.layouts.map(layout=>layout.points[0]);
    assert.deepEqual([b.x,b.y],[layer===1?95:105,210]);
    assert.deepEqual(b.shape,a.shape);
    assert.equal(draft().evidence[1].matchedCentres,1);
    assert.equal(b.copperNear[0].net,'RX');
    assert.equal(exitCode(draft()),0);
  });
}
test('wide foreign track intrudes into a pad even when its centreline stays outside',()=>{
  const raw=translated(1,21.25,-7.5);
  const addTrace=y=>raw+'\n'+JSON.stringify({type:'LINE',id:'edge'})+'||'+JSON.stringify({
    startX:90,startY:y,endX:100,endY:y,width:8,layerId:1,netName:'OTHER'
  })+'|';
  // Rotated 4x2 pad centred at (95,210), top edge at y=212.
  const clear=compare(raw,addTrace(217));
  assert.equal(clear.evidence[1].conflicts.length,0);
  assert.equal(exitCode(clear),0);
  const overlap=compare(raw,addTrace(215));
  assert.equal(exitCode(overlap),5);
  assert.equal(overlap.evidence[1].conflicts[0]?.pin,'J1-1');
  assert.equal(overlap.evidence[1].conflicts[0].copperHits[0].net,'OTHER');
});
test('foreign via rim overlapping a rotated pad retains the affected pin and layer',()=>{
  const raw=translated(2,21.25,-7.5);
  const via=JSON.stringify({type:'VIA',id:'v'})+'||'+JSON.stringify({
    centerX:105,centerY:215,viaDiameter:8,holeDiameter:3,netName:'OTHER'
  })+'|';
  const r=compare(raw,raw+'\n'+via);
  assert.equal(exitCode(r),5);
  const [pad]=r.evidence[1].conflicts;
  assert.equal(pad.pin,'J1-1');
  assert.equal(pad.copperHits[0].kind,'via');
  assert.equal(pad.copperHits[0].layer,2);
});
test('invalid footprint origin cannot silently place pads',()=>{
  const raw=translated(1,12,3).replace('"originX":12','"originX":"12"');
  assert.throws(()=>prepare(raw,raw),/原点/);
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
