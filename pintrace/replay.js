'use strict';
// Opt-in integration checks on public sample files. All edits are in memory.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {compare}=require('./engine');
const root=process.argv[2];
if(!root)throw Error('用法: node replay.js <下载样例的目录>');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
function change(text,id,number,from,to){
  let changes=0;
  const out=text.split('\n').map(line=>{
    if(!line.includes('"PAD_NET"') || !line.includes('"padNet":"'+from+'"'))return line;
    const header=JSON.parse(line.slice(0,line.indexOf('||')));
    const parts=JSON.parse(header.id);
    if(parts[1]!==id || parts[2]!==number)return line;
    changes++;
    return line.replace('"padNet":"'+from+'"','"padNet":"'+to+'"');
  }).join('\n');
  assert.equal(changes,1);
  return out;
}
const ra=read('PCB1.epcb2');
for(const file of ['PCB1_1.epcb2','PCB2.epcb2','PCB3.epcb2']){
  const r=compare(ra,read(file),{protect:'USB1'});
  assert.equal(r.status,'same');
  assert.equal(r.guard.count,14);
  assert.ok(r.guard.passed);
  assert.deepEqual([r.newNets,r.newPins,r.inputs[1].components],[46,170,35]);
  console.log('RA6E2',file,'46 nets, 170 connected pins, same assignments');
}
const swapped=change(change(ra,'e33','5','P815_USB_DM','P814_USB_DP'),'e33','6','P814_USB_DP','P815_USB_DM');
const s=compare(ra,swapped,{protect:'USB1'});
assert.deepEqual(s.moved.map(x=>x.pin).sort(),['USB1-5','USB1-6']);
assert.equal(s.guard.violations.length,2);
console.log('Injected RA6E2 swap detected: USB1-5 + USB1-6');
const h=read('h610/PCB.epcb2');
const h2=change(h,'e21','1','USB3_RXN3','USB3_RXP3');
const r=compare(h,h2,{protect:'Q135'});
assert.deepEqual([r.oldNets,r.oldPins,r.inputs[0].components],[1046,5709,1060]);
assert.deepEqual(r.moved,[{pin:'Q135-1',before:'USB3_RXN3',after:'USB3_RXP3'}]);
assert.equal(r.guard.passed,false);
console.log('H610: 1046 nets, 5709 connected pins, injected change detected: Q135-1');
assert.throws(()=>compare(ra,read('PCB.epcb2')),/PAD_NET 含空记录/);
console.log('X86-PC: unsupported empty PAD_NET rejected as expected');
