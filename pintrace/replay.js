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
assert.equal(r.evidence[0].copper.summary.foreignShorts, 0);
assert.equal(r.evidence[0].conflicts.length, 0);
assert.deepEqual(r.evidence[1].conflicts.map(p => [p.pin, p.x, p.y]), [['Q135-1', 10377.9404, -14960.706]]);
assert.equal(r.evidence[0].copper.counts.copperTouchedPads, 5709);
console.log('H610 (6L): 1046/1046 nets CONNECTED, 5709/5709 pads copper-covered, no baseline alerts, injected Q135-1 detected');

// 3. X86-PC 4-Layer CRDT Motherboard (38 MB, 16,076 CRDT tombstones — now natively parsed!)
const x86 = parse(read('PCB.epcb2'), 'X86-PC');
assert.equal(x86.stats.components, 1066);
assert.equal(x86.crdt.padNetTombstones, 16064);
assert.equal(x86.layout.copper.layersUsed.length, 4);
const summary = x86.layout.copper.summary;
assert.equal(summary.connectedNets + summary.openNets + summary.indeterminateNets, 1054);
assert.deepEqual([summary.connectedNets,summary.openNets,summary.copperConflicts,summary.foreignShorts],
  [1054,0,0,10]);
const suspectLines=[61319,61324,61326,61328,61330];
assert.deepEqual([...new Set(x86.layout.copper.shorts.flatMap(s=>s.lines).filter(n=>suspectLines.includes(n)))].sort(),suspectLines);
assert.ok(x86.layout.copper.shorts.every(s=>s.lines.some(n=>suspectLines.includes(n))));
console.log('X86-PC findings for review:', summary);
console.log('X86-PC (4L CRDT):', x86.stats.components, 'comps,', x86.crdt.tombstones, 'tombstones replayed,',
  x86.layout.copper.summary.connectedNets + '/' + x86.layout.copper.summary.multiPinNets, 'nets CONNECTED');
