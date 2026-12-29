'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compare}=require('./engine');
const record=(type,id,v)=>JSON.stringify({type,id})+'||'+JSON.stringify(v)+'|';
const pad=(id,n,net)=>record('PAD_NET',JSON.stringify(['PAD_NET','c1',n,id]),{padNet:net});
const board=[
  record('DOCHEAD','',{docType:'FOOTPRINT'}),pad('a','1','ignored'),
  record('DOCHEAD','',{docType:'PCB'}),
  record('COMPONENT','c1',{}),
  pad('a','1','GND'),pad('b','1','GND'),pad('c','2',''),pad('d','3','D+'),
  record('ATTR','e1',{parentId:'c1',key:'Designator',value:'J1'})
].join('\r\n');
const net='(\nD+\nJ1-3\n)\n(\nGND\nJ1-1\n)';
test('mixed inputs, NC, embedded library and duplicate physical pads',()=>{
  const r=compare('\uFEFF'+board.slice(0,-1),net);
  assert.equal(r.status,'same');
  assert.deepEqual(r.inputs[0],{format:'epcb2',components:1,padRecords:4,duplicatePads:1,unconnected:['J1-2']});
});
test('detect a change from NC to a named net',()=>{
  const r=compare(board,board.replace('"padNet":""','"padNet":"D+"'));
  assert.deepEqual(r.added,[{pin:'J1-2',net:'D+'}]);
  const g=compare(board,board.replace('"padNet":""','"padNet":"D+"'),{protect:'J1-2'}).guard;
  assert.deepEqual(g.violations,[{anchors:['J1-2'],net:null,now:'D+'}]);
});
test('reject duplicate logical pin with contradictory mappings',()=>{
  assert.throws(()=>compare(board+'\n'+pad('e','1','VCC'),net),/不同网络/);
});
test('reject a board without a matching component',()=>{
  assert.throws(()=>compare(board.replace('"id":"c1"','"id":"xx"'),net),/无法关联/);
});
test('reject empty historical record',()=>{
  assert.throws(()=>compare(board+'\n{"type":"PAD_NET"}|||',net),/空记录/);
});
test('reject multiple PCB documents and index-only JSON',()=>{
  assert.throws(()=>compare(board+'\n'+board,net),/一个 PCB/);
  assert.throws(()=>compare('{"format":"folder"}',net),/epcb2/);
});
