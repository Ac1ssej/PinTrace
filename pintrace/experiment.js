'use strict';
// Exhaustive single-terminal modifications on the published RA6E2 PCB1.
// Ground truth built directly from record IDs, independently of the main parser.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compare}=require('./engine');
const raw=fs.readFileSync(path.join(process.argv[2]||'.local-check','PCB1.epcb2'),'utf8');
const lines=raw.split('\n'),refs=new Map(),groups=new Map(),wires=[];
let pcb=false;
for(let i=0;i<lines.length;i++){
  const s=lines[i].trim();
  if(!s)continue;
  const head=JSON.parse(s.slice(0,s.indexOf('||')));
  const obj=JSON.parse(s.slice(s.indexOf('||')+2).replace(/\|$/,''));
  if(head.type==='DOCHEAD')pcb=obj.docType==='PCB';
  if(!pcb)continue;
  if(head.type==='ATTR' && obj.key==='Designator')refs.set(obj.parentId,obj.value);
  if(head.type==='LINE' && obj.netName)wires.push(i);
  if(head.type==='PAD_NET' && obj.padNet){
    const [,ref,no]=JSON.parse(head.id);
    const id=JSON.stringify([ref,no]);
    if(!groups.has(id))groups.set(id,{ref,no,positions:[]});
    groups.get(id).positions.push(i);
  }
}
assert.equal(groups.size,170);
const results={dataset:'RA6E2 PCB1',logicalPins:groups.size,ruleHits:0,centreHits:0,
  centreMisses:[],outsideTargetHits:0,controls:0,controlAlerts:0};
for(const {ref,no,positions} of groups.values()){
  const pin=refs.get(ref)+'-'+no;
  const next=lines.slice();
  for(const i of positions)next[i]=next[i].replace(/"padNet":"[^"]+"/,'"padNet":"PT_INJECTED"');
  const report=compare(raw,next.join('\n'),{protect:pin});
  if(report.guard.violations.some(v=>v.lost?.includes(pin)))results.ruleHits++;
  const flags=new Set(report.evidence[1].conflicts.map(row=>row.pin));
  if(flags.has(pin))results.centreHits++;
  else results.centreMisses.push(pin);
  results.outsideTargetHits+=[...flags].filter(p=>p!==pin).length;
}
// Change display ordering, never the nets or geometry.
for(const line of wires.slice(0,30)){
  const next=lines.slice();
  next[line]=next[line].replace(/"zIndex":\d+/, '"zIndex":999999');
  assert.notEqual(next[line],lines[line]);
  const r=compare(raw,next.join('\n'),{protect:'USB1'});
  results.controls++;
  if(r.status!=='same' || !r.guard.passed || r.evidence[1].conflicts.length)results.controlAlerts++;
}
console.log(JSON.stringify(results,null,2));
assert.equal(results.ruleHits,results.logicalPins);
assert.equal(results.outsideTargetHits,0);
assert.equal(results.controlAlerts,0);
