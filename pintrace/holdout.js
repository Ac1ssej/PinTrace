'use strict';
// Reproduce the H610 review protocol frozen before the dd15c77 evaluation.
// These cases are public regression tests now. Never write to the source PCB.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {parse}=require('./engine');
const {diffCopper}=require('./copper');
const {freezeContract,verifyContract}=require('./chain');
const {contractOptions}=require('./intent');
const raw=fs.readFileSync(path.join(process.argv[2]||'.local-check','h610','PCB.epcb2'),'utf8');
assert.equal(createHash('sha256').update(raw).digest('hex'),'176aa4d6f7b84aac623b2735dcd61404f0028f4986656bde767536b030eb47c8');
const rows=raw.split('\n');
function change(line,id,patch){
  const record=rows[line-1];
  const [header,body]=record.split('||');
  assert.equal(JSON.parse(header).id,id);
  assert.equal(raw.indexOf(record),raw.lastIndexOf(record));
  const b=JSON.parse(body.trim().slice(0,-1));
  return raw.replace(record,()=>patch ? header+'||'+JSON.stringify({...b,...patch(b)})+'|' : '');
}
const shift=dy=>change(101586,'e86662',b=>{
  const endY=-16712.35-dy;
  const endX=b.endX+(b.startX-b.endX)*(endY-b.endY)/(b.startY-b.endY);
  return {endX:+endX.toFixed(4),endY:+endY.toFixed(4)};
});
const pos='LAN1_TX1+',neg='LAN1_TX1-',dbg='DBG_PMODE',renamed='ETH1_TX_P';
function add(type,b) {
  const header={type,id:'review-test',ticket:180000};
  return raw+'\n'+JSON.stringify(header)+'||'+JSON.stringify({netName:'',...b})+'|';
}
const fill=(netName,lo=-13927,hi=-13908)=>add('FILL',{netName,layerId:1,width:0.2,fillStyle:'SOLID',
  path:[[4217,lo,'L',4223,lo,4223,hi,4217,hi,4217,lo]]});
const baseline=parse(raw,'H610'),original=baseline.layout.copper;
assert.equal(original.shorts.length,34);
assert.equal(original.conflicts.length,16);
const checks=[
  ['via annulus',dbg,()=>shift(6),'same'],
  ['via clearance',dbg,()=>shift(15),'open'],
  ['via removed',dbg,()=>change(56974,'e8099',null),'open'],
  ['fill on positive trace',pos,()=>fill(pos,-13912,-13910),'same'],
  ['named fill',pos,()=>fill(pos),'contact'],
  ['floating fill',pos,()=>fill(''),'bridge'],
  ['floating line',pos,()=>add('LINE',{layerId:1,width:6,startX:4220,startY:-13927,endX:4220,endY:-13908}),'bridge'],
  ['floating via',pos,()=>add('VIA',{centerX:4220,centerY:-13917.8341,holeDiameter:8,viaDiameter:16,viaType:'NORMAL',unusedInnerLayers:[]}),'bridge'],
  ['narrow',pos,()=>change(68189,'e6928',()=>({width:4})),'width'],
  ['rename',pos,()=>raw.replaceAll(pos,renamed),'same',true],
  ['rename and cut',pos,()=>change(68189,'e6928',b=>({endX:b.endX+40})).replaceAll(pos,renamed),'open',true]
];
for(const [label,net,make,expected,rename] of checks) {
  const intent='保护网络 '+net+'，要求物理铜连通，要求最小线宽 '+(net===dbg?4:4.2)+' mil'+
    (rename?'，允许将 '+net+' 改名为 '+renamed:'');
  const frozen=freezeContract(baseline,contractOptions({intent}));
  const candidate=parse(make(),label);
  const delta=diffCopper(original,candidate.layout.copper);
  const result=verifyContract(frozen,candidate);
  assert.equal(delta.existingShorts.length,34,label);
  assert.equal(delta.removedShorts.length,0,label);
  // The original NC contacts still fail a full-board gate, even for controls.
  assert.equal(result.verdict,'FAIL',label);
  assert.deepEqual(result.indeterminate,[],label);
  assert.deepEqual(candidate.layout.copper.conflicts.map(c=>c.pin).sort(),original.conflicts.map(c=>c.pin).sort(),label);
  const key=s=>JSON.stringify([s.nets,s.layer,s.x,s.y,s.kinds]);
  const current=new Set(candidate.layout.copper.shorts.map(key));
  assert.ok(original.shorts.every(s=>current.has(key(s))),label);
  const opens=expected==='open'?[rename?renamed:net]:[];
  assert.deepEqual(delta.newlyOpened.map(x=>x.net),opens,label);
  const extra=result.violations.filter(v=>!['FOREIGN_COPPER_SHORT','PAD_COPPER_CONFLICT'].includes(v.code));
  assert.deepEqual(extra.map(v=>[v.code,v.net]),expected==='width'?[['TRACE_TOO_NARROW',pos]]:
    opens.map(n=>['PHYSICAL_OPEN_CIRCUIT',n]),label);
  if(expected==='bridge'||expected==='contact') {
    assert.ok(delta.newShorts.some(s=>s.nets.includes(pos)&&s.nets.includes(neg)&&
      (expected!=='bridge'||(s.floating&&s.bridge.lines.length))),label);
  }else assert.deepEqual(delta.newShorts,[],label);
  console.log(label,expected,'new shorts',delta.newShorts.length,'new opens',opens.join(',')||'-');
}
console.log('H610: 11 independent variants matched expected deltas. The 34 baseline contacts are retained.');
