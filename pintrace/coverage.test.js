'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parse,compare,exitCode,inspectFile}=require('./engine');
const {board}=require('./uart-model');
const data=require('./evidence/UART-loop');
const base=board(data.stages[1]);
const intent='保护 J1，要求物理铜连通';
const record=(type,body,id='extra')=>'\n'+JSON.stringify({type,id})+'||'+(body?JSON.stringify(body):'')+'|';
function check(raw,code){
  const b=parse(raw,'candidate'),diff=compare(base,raw,{intent});
  assert.equal(exitCode(diff),code);
  assert.equal(inspectFile(b,'candidate').exitCode,code);
  assert.equal(exitCode(compare(base,raw)),code);
  return diff;
}
function split(plated){
  const version=structuredClone(data.stages[1]);
  version.routes=[['TX',1,400,400,1000,400,10],['TX',2,400,400,1600,400,10],
    ['RX',2,400,500,1600,500,10]];
  return board(version).split('\n').map(line=>{
    const i=line.indexOf('||'),h=JSON.parse(line.slice(0,i));
    if(h.type!=='PAD'||h.id!=='J1-3')return line;
    const b=JSON.parse(line.slice(i+2,-1));
    return record(h.type,{...b,plated,hole:{holeType:'ROUND',width:4,height:4}},h.id).trim();
  }).join('\n');
}
test('An explicit non-plated pad cannot bridge two separate copper layers',()=>{
  check(split(true),0);
  const v=check(split(false),3).verification;
  assert.ok(v.indeterminate.some(i=>i.reason==='non_plated_pad'&&i.pin==='J1-3'));
});
test('Unknown grid copper cannot silently clear a short check, including unnamed grids',()=>{
  for(const netName of ['TX','']){
    const fill={layerId:1,netName,fillStyle:'GRID',path:[[395,400,'L',405,400,405,500,395,500,395,400]]};
    const grid=base+record('FILL',fill);
    const v=check(grid,3).verification;
    assert.ok(v.indeterminate.some(i=>i.reason==='unsupported_fill'&&i.line>0));
    check(grid+record('FILL',null),0);
    check(grid+record('FILL',{...fill,layerId:3}),0);
    check(base+record('FILL',{...fill,fillStyle:'SOLID'}),5);
  }
});
test('Copper POLY strokes participate in shorts, stay open-ended and honor CRDT changes',()=>{
  const p={layerId:1,netName:'TX',width:10,path:[400,400,'L',400,500]};
  const bad=base+record('POLY',p);
  check(bad,5);
  check(bad+record('POLY',null),0);
  check(bad+record('POLY',{...p,layerId:3}),0);
  check(base+record('POLY',{...p,path:[400,400,'L',420,400,500,400]}),0);
  check(base+record('POLY',{...p,path:['CIRCLE',400,450,50]}),5);
  check(base+record('POLY',{...p,path:['CIRCLE',400,500,40]}),0);
  check(base+record('POLY',{...p,path:[400,400,'UNKNOWN',400,500]}),3);
});
test('Named pour without computed geometry stays uncertain even if traces route both nets',()=>{
  const p={layerId:1,netName:'RX',path:[[350,350,'L',1650,350,1650,550,350,550,350,350]]};
  const raw=base+record('POUR',p);
  check(raw,3);
  check(raw+record('POUR',null),0);
  const id=JSON.stringify(['POURED','extra']);
  const path=[[35,35,'L',165,35,165,55,35,55,35,35]];
  const poured=raw+record('POURED',{pourFill:[{fill:true,path}]},id);
  check(poured,5);
  check(poured+record('POURED',null,id),3);
  check(raw+record('POURED',{pourFill:[{fill:false,path}]},id),3);
});
test('Unreadable holes are not silently replaced with solid copper',()=>{
  const area=[395,400,'L',405,400,405,500,395,500,395,400];
  const hole=[397,450,'UNKNOWN',402,450,402,495,397,495,397,450];
  const result=check(base+record('FILL',{layerId:1,netName:'TX',path:[area,hole]}),3);
  assert.equal(result.verification.indeterminate[0].reason,'unsupported_fill');
});
test('Confirmed physical failures take precedence over an unsupported grid',()=>{
  const g=record('FILL',{layerId:1,netName:'TX',fillStyle:'GRID',path:[[1,1,'L',5,1,5,5,1,1]]});
  const v=check(base+g+record('POLY',{layerId:1,netName:'TX',width:10,path:[400,400,'L',400,500]}),5);
  assert.ok(v.verification.indeterminate.length);
  assert.ok(v.verification.violations.length);
});
