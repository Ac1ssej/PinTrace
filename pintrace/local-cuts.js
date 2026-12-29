'use strict';
// Select targets from raw H610 records before invoking the connectivity engine.
// All edits stay in memory. One batch per variant. No copied board data is distributed.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {parse}=require('./engine');
const {diffCopper}=require('./copper');
const raw=fs.readFileSync(path.join(process.argv[2]||'.local-check','h610','PCB.epcb2'),'utf8');
const lines=raw.split('\n'), groups=new Map();
for(const [i,line] of lines.entries()){
  if(!line.includes('"netName"')&&!line.includes('"padNet"')) continue;
  const [head,body]=line.split('||');
  if(!body?.trim().endsWith('|')) continue;
  const meta=JSON.parse(head), b=JSON.parse(body.trim().slice(0,-1));
  const name=b?.netName||b?.padNet;
  if(!name)continue;
  if(!groups.has(name))groups.set(name,[]);
  groups.get(name).push({i,meta,b});
}
const targets=new Map();
for(const [net,records] of groups){
  if(records.length!==3||records.filter(r=>r.meta.type==='PAD_NET').length!==2)continue;
  const rec=records.find(r=>r.meta.type==='LINE');
  if(!rec)continue;
  const {startX,startY,endX,endY,width}=rec.b;
  if(width>0&&Math.hypot(endX-startX,endY-startY)>5*width) targets.set(rec.i,rec);
}
const names=[...targets.values()].map(r=>r.b.netName).sort();
console.log('H610 preselected single-line nets:',names.join(', '));
assert.equal(names.length,15);
const original=parse(raw,'H610').layout.copper;
for(const gap of [false,true]){
  const modified=lines.map((l,i)=>{
    const rec=targets.get(i);
    if(!rec)return l;
    const {meta,b}=rec;
    const x=t=>b.startX+(b.endX-b.startX)*t, y=t=>b.startY+(b.endY-b.startY)*t;
    const left=gap?1/3:0.5, right=1-left;
    const format=(head,body)=>JSON.stringify(head)+'||'+JSON.stringify(body)+'|';
    return format(meta,{...b,endX:x(left),endY:y(left)})+'\n'+
      format({...meta,id:'pintrace-local-cut-'+i},{...b,startX:x(right),startY:y(right)});
  }).join('\n');
  const candidate=parse(modified,gap?'gap':'split').layout.copper;
  const delta=diffCopper(original,candidate);
  const opened=delta.newlyOpened.map(o=>o.net).sort();
  console.log(JSON.stringify({variant:gap?'remove middle third':'split at midpoint',newOpens:opened,
    newShorts:delta.newShorts.length,baselineAlerts:original.shorts.length,remainingAlerts:candidate.shorts.length}));
  assert.deepEqual(opened,gap?names:[]);
  assert.equal(delta.newShorts.length,0);
  assert.equal(candidate.shorts.length,original.shorts.length);
  assert.equal(candidate.indeterminate.length,0);
}
