'use strict';
// Opt-in integration checks on public sample files (RA6E2, H610, X86-PC). All edits are in memory.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { parse, compare, exitCode } = require('./engine');
const { freezeContract, verifyContract } = require('./chain');
const root = process.argv[2];
if (!root) throw Error('用法: node replay.js <下载样例的目录>');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function change(text, id, number, from, to) {
  let changes = 0;
  const out = text.split('\n').map(line => {
    if (!line.includes('"PAD_NET"') || !line.includes('"padNet":"' + from + '"')) return line;
    const header = JSON.parse(line.slice(0, line.indexOf('||')));
    const parts = JSON.parse(header.id);
    if (parts[1] !== id || parts[2] !== number) return line;
    changes++;
    return line.replace('"padNet":"' + from + '"', '"padNet":"' + to + '"');
  }).join('\n');
  assert.equal(changes, 1);
  return out;
}

// 1. RA6E2 PCB1..3 + Multi-layer Copper + Silent Double-Fault Contract + Physical Open Injection
const ra = read('PCB1.epcb2');
const raParsed = parse(ra, 'RA6E2-PCB1');
assert.equal(raParsed.layout.copper.summary.connectedNets, 46);
assert.equal(raParsed.layout.copper.summary.openNets, 0);
assert.equal(raParsed.layout.copper.counts.copperTouchedPads, 172);
console.log('RA6E2 PCB1 copper: 46/46 nets CONNECTED, 172/172 connected pads covered');

// Rebuild only the target edit in memory from the public sample. Do not simulate native DRC.
{
  const measured = require('./evidence/RA6E2-loop.json');
  const { intent, names } = require('./live-loop');
  assert.equal(measured.intent, intent);
  assert.deepEqual(measured.stages.map(s=>s.key), names);
  const lines = ra.split('\n');
  const row = lines.findIndex(l=>l.startsWith('{"type":"LINE"') && l.includes('"id":"e6038"'));
  assert.ok(row >= 0);
  const original = lines[row];
  const [head, data] = original.split('||');
  const body = JSON.parse(data.trim().slice(0,-1));
  assert.deepEqual([body.netName,body.width,body.endX],['SWCLK',8,5404.6245]);
  for (const stage of measured.stages) {
    const width = stage.key==='narrow' ? 7 : 8;
    const endX = body.endX + (stage.key==='gap' ? 100 : 0);
    lines[row] = head+'||'+JSON.stringify({...body,width,endX})+'|';
    const candidate = lines.join('\n');
    const review = require('./engine').prepare(ra,candidate);
    const r = review({intent});
    assert.equal(r.status,stage.logical);
    assert.equal(r.verification.verdict,stage.verdict);
    assert.equal(review.parsed[1].layout.copper.summary.connectedNets,stage.connected);
    assert.deepEqual(r.verification.violations.map(v=>[v.code,v.net]),stage.violations.map(v=>[v.code,v.net]));
  }
  console.log('RA6E2 SWCLK: four offline contract results match the live record (native DRC not run)');
}

for (const file of ['PCB1_1.epcb2', 'PCB2.epcb2', 'PCB3.epcb2']) {
  const r = compare(ra, read(file), { protect: 'USB1' });
  assert.equal(r.status, 'same');
  assert.equal(r.guard.count, 14);
  assert.equal(r.evidence[1].located, 175);
  assert.equal(r.evidence[1].conflicts.length, 0);
  assert.ok(r.guard.passed);
  assert.deepEqual([r.newNets, r.newPins, r.inputs[1].components], [46, 170, 35]);
  console.log('RA6E2', file, '46 nets, 170 connected pins, same assignments');
}

const swapped = change(change(ra, 'e33', '5', 'P815_USB_DM', 'P814_USB_DP'), 'e33', '6', 'P814_USB_DP', 'P815_USB_DM');
const s = compare(ra, swapped, { protect: 'USB1' });
assert.deepEqual(s.moved.map(x => x.pin).sort(), ['USB1-5', 'USB1-6']);
assert.equal(s.guard.violations.length, 2);
assert.deepEqual(s.evidence[1].conflicts.map(p => [p.pin, p.x, p.y]), [
  ['USB1-5', 4329.2295, -2620.475], ['USB1-6', 4329.2295, -2640.155]
]);
assert.equal(s.evidence[1].matchedCentres, 140);
console.log('Injected RA6E2 swap detected: USB1-5 + USB1-6');

// Non-zero footprint origin: an ignored 16.7323 mil offset used to put C10-1 on P213.
const layout = raParsed.layout;
const [c10] = layout.byPin.get('C10-1');
const trace = layout.tracks.find(t => t.line === 4523);
assert.deepEqual([c10.x,c10.y,trace.net,trace.width],[5435.3245,-2619.3123,'P213',8]);
const clearance = require('./copper').segDistToPad(trace.x,trace.y,trace.ex,trace.ey,c10) - trace.width/2;
assert.ok(Math.abs(clearance - 13.5413) < 1e-5);
assert.ok(layout.byPin.get('C10-2')[0].copperNear.some(t=>t.line===4523));
assert.equal(layout.copper.shorts.length,0);
assert.equal(layout.conflicts.length,0);
console.log('RA6E2 baseline: C10-1 to P213 clearance', clearance.toFixed(4), 'mil, no short alerts');
const contract = freezeContract(raParsed, { targets: 'USB1', requireCopper: true });
assert.equal(verifyContract(contract, raParsed).verdict, 'PASS');
const verSwap = verifyContract(contract, parse(swapped, 'RA6E2-swapped'));
assert.equal(verSwap.verdict, 'FAIL');
assert.equal(verSwap.swaps.length, 1);
assert.deepEqual(verSwap.swaps[0].pins, ['USB1-5', 'USB1-6']);
console.log('RA6E2 connector contract caught swap: USB1-5 <-> USB1-6');

// Independent review cases. Keep the PAD_NET assignments untouched.
{
  const append=(type,body)=>ra+'\n'+JSON.stringify({type,ticket:14880,id:'e99999'})+'||'+JSON.stringify(body)+'|';
  const usb='保护 USB1，要求物理铜连通';
  const onlyNC='保护 USB1-3，要求物理铜连通';
  const power=endY=>append('LINE',{netName:'+5V',layerId:1,width:8,startX:4329.2295,startY:-2555.515,endX:4329.2295,endY});
  assert.equal(exitCode(compare(ra,ra,{intent:onlyNC})),3);
  assert.equal(exitCode(compare(ra,power(-2566),{intent:usb})),0);
  for(const intent of [usb,onlyNC]) {
    const r=compare(ra,power(-2581.105),{intent});
    assert.equal(r.status,'same');
    assert.equal(exitCode(r),5);
    assert.ok(r.verification.violations.some(v=>v.pin==='USB1-3'&&v.copperNets?.includes('+5V')&&v.layer===1));
    assert.ok(r.verification.violations.some(v=>v.lines?.includes(5921)));
  }
  const fill=y=>append('FILL',{netName:'GND',layerId:2,fillStyle:'SOLID',width:0.2,
    path:[[5645,-2405,'L',5655,-2405,5655,y,5645,y,5645,-2405]]});
  const options={intent:require('./live-loop').intent};
  assert.equal(exitCode(compare(ra,fill(-2420),options)),0);
  for(const board of [fill(-2438),append('LINE',{netName:'GND',layerId:2,width:10,
    startX:5650,startY:-2405,endX:5650,endY:-2438})]) {
    const r=compare(ra,board,options);
    assert.equal(exitCode(r),5);
    assert.ok(r.verification.violations.some(v=>v.layer===2&&v.nets?.includes('GND')&&v.nets.includes('SWCLK')));
  }
  console.log('RA6E2: USB1-3 +5V intrusion, SWCLK × GND FILL/LINE and non-contact controls verified');
}

// Injected physical trace break on P815_USB_DM (netlist stays 100% identical!)
const brokenTrace = ra.split('\n').filter(l => !(l.includes('"type":"LINE"') && l.includes('"id":"e6466"') && l.includes('"netName":"P815_USB_DM"'))).join('\n');
assert.equal(ra.split('\n').length - brokenTrace.split('\n').length, 1);
const openReport = compare(ra, brokenTrace, { protect: 'USB1' });
assert.equal(openReport.status, 'same');
assert.equal(openReport.evidence[0].matchedCentres, openReport.evidence[1].matchedCentres);
assert.equal(openReport.guard.passed, true); // Netlist guard alone sees no change!
assert.equal(openReport.copperDiff.newlyOpened.length, 1);
assert.equal(openReport.copperDiff.newlyOpened[0].net, 'P815_USB_DM');
assert.equal(exitCode(openReport), 5);
console.log('Injected RA6E2 broken copper trace detected: P815_USB_DM OPEN (exit 5)');

// 2. H610 6-Layer Motherboard (35 MB, 1,060 components, 6,529 pads, 1,046 nets)
const h = read('h610/PCB.epcb2');
const h2 = change(h, 'e21', '1', 'USB3_RXN3', 'USB3_RXP3');
const r = compare(h, h2, { protect: 'Q135' });
assert.deepEqual([r.oldNets, r.oldPins, r.inputs[0].components], [1046, 5709, 1060]);
assert.deepEqual(r.moved, [{ pin: 'Q135-1', before: 'USB3_RXN3', after: 'USB3_RXP3' }]);
assert.equal(r.guard.passed, false);
assert.equal(r.evidence[0].located, 6529);
assert.equal(r.evidence[0].copper.summary.connectedNets, 1046);
assert.equal(r.evidence[0].copper.summary.openNets, 0);
const baselinePins=[26,27,29,30,39,40,45,46,51,52,57,58,62,63,65,66].map(n=>'PR'+n+'-3');
for (const [i,e] of r.evidence.entries()) {
  assert.deepEqual(e.conflicts.map(p=>p.pin).sort(),i ? [...baselinePins,'Q135-1'] : baselinePins);
  assert.deepEqual(e.conflicts.filter(p=>!p.net).map(p=>p.pin).sort(),baselinePins);
  assert.deepEqual(e.conflicts.filter(p=>p.possibleNetTie).map(p=>p.pin).sort(),baselinePins);
}
const contacts=r.evidence[0].copper.shorts;
assert.equal(contacts.length,34);
assert.deepEqual(contacts.filter(s=>s.kinds.includes('line')).map(s=>s.lines).sort(),[[113886,72941],[113894,72937]]);
assert.equal(contacts.filter(s=>s.kinds.every(k=>k.startsWith('pad:'))).length,32);
const q135=r.evidence[1].conflicts.find(p=>p.pin==='Q135-1');
assert.deepEqual([q135.x,q135.y],[10377.9404,-14960.706]);
assert.equal(r.evidence[0].copper.counts.copperTouchedPads, 5725);
console.log('H610 (6L): 1046/1046 connected, 16 possible net ties (32 pad contacts + 2 line contacts), additional Q135-1 detected');

// 3. X86-PC 4-Layer CRDT Motherboard (38 MB, 16,076 CRDT tombstones — now natively parsed!)
const x86 = parse(read('PCB.epcb2'), 'X86-PC');
assert.equal(x86.stats.components, 1066);
assert.equal(x86.crdt.padNetTombstones, 16064);
assert.equal(x86.layout.copper.layersUsed.length, 4);
const summary = x86.layout.copper.summary;
assert.equal(summary.connectedNets + summary.openNets + summary.indeterminateNets, 1054);
assert.deepEqual([summary.connectedNets,summary.openNets,summary.copperConflicts,summary.foreignShorts],
  [1054,0,0,11]);
// Pin the actual primitive pairs. Three witnesses around 61328 are one cluster.
const pairs = x86.layout.copper.shorts.flatMap(s=>s.contactPairs||[s.lines])
  .map(p=>p.slice().sort((a,b)=>a-b).join('/')).sort();
assert.deepEqual(pairs,[
  '61319/87633','61319/87634','61324/87877','61326/109136','61326/109137','61326/109138',
  '61326/109139','61328/83842','61328/108972','61328/108973','61330/89038','61330/89039'
].sort());
const suspectLines=[61319,61324,61326,61328,61330];
assert.deepEqual([...new Set(x86.layout.copper.shorts.flatMap(s=>s.lines).filter(n=>suspectLines.includes(n)))].sort(),suspectLines);
assert.ok(x86.layout.copper.shorts.every(s=>s.lines.some(n=>suspectLines.includes(n))));
console.log('X86-PC findings for review:', summary);
console.log('X86-PC (4L CRDT):', x86.stats.components, 'comps,', x86.crdt.tombstones, 'tombstones replayed,',
  x86.layout.copper.summary.connectedNets + '/' + x86.layout.copper.summary.multiPinNets, 'nets CONNECTED');
