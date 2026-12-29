'use strict';
// Multi-class deterministic fault-injection benchmark on public RA6E2 PCB1.
// Ground truth built directly from record IDs, independently of the main parser.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { parse, compare, exitCode } = require('./engine');
const { freezeContract, verifyContract } = require('./chain');

const raw = fs.readFileSync(path.join(process.argv[2] || '.local-check', 'PCB1.epcb2'), 'utf8');
const lines = raw.split('\n'), refs = new Map(), groups = new Map(), wires = [], netTracks = new Map();
let pcb = false;
for (let i = 0; i < lines.length; i++) {
  const s = lines[i].trim();
  if (!s) continue;
  const head = JSON.parse(s.slice(0, s.indexOf('||')));
  const obj = JSON.parse(s.slice(s.indexOf('||') + 2).replace(/\|$/, ''));
  if (head.type === 'DOCHEAD') pcb = obj.docType === 'PCB';
  if (!pcb) continue;
  if (head.type === 'ATTR' && obj.key === 'Designator') refs.set(obj.parentId, obj.value);
  if (head.type === 'LINE' && obj.netName) {
    wires.push(i);
    if (!netTracks.has(obj.netName)) netTracks.set(obj.netName, []);
    netTracks.get(obj.netName).push(i);
  }
  if (head.type === 'PAD_NET' && obj.padNet) {
    const [, ref, no] = JSON.parse(head.id);
    const id = JSON.stringify([ref, no]);
    if (!groups.has(id)) groups.set(id, { ref, no, net: obj.padNet, positions: [] });
    groups.get(id).positions.push(i);
  }
}
assert.equal(groups.size, 170);

const results = {
  dataset: 'RA6E2 PCB1',
  totalTrials: 0,
  singlePinFaults: {
    total: groups.size,
    ruleHits: 0,
    legacyCentreHits: 0,
    physicalCopperHits: 0,
    physicalCopperPct: 0,
    copperMisses: [],
    outsideTargetHits: 0
  },
  brokenTraceOpens: {
    total: 0,
    detected: 0,
    netlistDiffMissed: 0
  },
  silentDoubleFaults: {
    total: 0,
    candidateMappingsAgree: 0,
    detectedByContract: 0
  },
  controls: {
    total: 30,
    alerts: 0
  }
};

// 1. Exhaustive 170 single-pin PAD_NET tampering trials
for (const { ref, no, positions } of groups.values()) {
  const pin = refs.get(ref) + '-' + no;
  const next = lines.slice();
  for (const i of positions) next[i] = next[i].replace(/"padNet":"[^"]+"/, '"padNet":"PT_INJECTED"');
  const report = compare(raw, next.join('\n'), { protect: pin });
  if (report.guard.violations.some(v => v.lost?.includes(pin))) results.singlePinFaults.ruleHits++;
  const centreFlags = new Set(report.evidence[1].conflicts.filter(r => r.near.some(e => e.net !== r.net)).map(r => r.pin));
  const copperFlags = new Set(report.evidence[1].conflicts.map(r => r.pin));
  if (centreFlags.has(pin)) results.singlePinFaults.legacyCentreHits++;
  if (copperFlags.has(pin)) results.singlePinFaults.physicalCopperHits++;
  else results.singlePinFaults.copperMisses.push(pin);
  results.singlePinFaults.outsideTargetHits += [...copperFlags].filter(p => p !== pin).length;
  results.totalTrials++;
}
results.singlePinFaults.physicalCopperPct = Number((results.singlePinFaults.physicalCopperHits / groups.size * 100).toFixed(2));

// 2. Physical open-circuit injection (remove tracks of each signal net while keeping PAD_NET 100% identical!)
const baseParsed = parse(raw, 'RA6E2');
const signalTrackNets = [...netTracks.entries()]
  .filter(([n]) => !['GND', '+5V', '3V3'].includes(n) && (baseParsed.nets.get(n)?.length || 0) >= 2)
  .map(([n]) => n)
  .sort();
for (const netName of signalTrackNets) {
  const drop = new Set(netTracks.get(netName));
  const next = lines.filter((_, idx) => !drop.has(idx)).join('\n');
  const r = compare(raw, next);
  results.brokenTraceOpens.total++;
  if (r.status === 'same') results.brokenTraceOpens.netlistDiffMissed++;
  if (r.copperDiff?.newlyOpened.some(o => o.net === netName) && exitCode(r) === 5) {
    results.brokenTraceOpens.detected++;
  }
  results.totalTrials++;
}

// 3. Silent Double-Fault trials (swap pairs of distinct-net pins on connectors USB1, H1, H2, H3!)
// Optional real schematic export. For offline runs build a Protel2 fixture independently
// from the immutable record groups, before applying either side's mutation.
const source = new Map();
for (const {ref, no, net} of groups.values()) {
  if (!source.has(net)) source.set(net, []);
  source.get(net).push(refs.get(ref) + '-' + no);
}
const schematic = process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8')
  : [...source].map(([net, pins]) => ['(', net, ...pins, ')'].join('\n')).join('\n');
results.silentDoubleFaults.netlistSource = process.argv[3] ? 'provided Protel2' : 'generated Protel2';
assert.equal(compare(schematic, raw).status, 'same');
const original = parse(schematic, 'schematic baseline');
const contract = freezeContract(original, { targets: 'USB1,H1,H2,H3' });
assert.equal(verifyContract(contract, original).verdict, 'PASS');
const pairCandidates = [];
for (const comp of ['USB1', 'H1', 'H2', 'H3']) {
  const cPins = [...baseParsed.pins.keys()].filter(p => p.startsWith(comp + '-')).sort();
  for (let i = 0; i + 1 < cPins.length && pairCandidates.length < 25; i += 2) {
    if (baseParsed.pins.get(cPins[i]) !== baseParsed.pins.get(cPins[i + 1])) {
      pairCandidates.push([cPins[i], cPins[i + 1]]);
    }
  }
}

for (const [pinA, pinB] of pairCandidates) {
  const netA = baseParsed.pins.get(pinA), netB = baseParsed.pins.get(pinB);
  const [refA, noA] = pinA.split('-'), [refB, noB] = pinB.split('-');
  const next = lines.map(l => {
    if (!l.includes('"PAD_NET"')) return l;
    const h = JSON.parse(l.slice(0, l.indexOf('||')));
    const [, cid, pno] = JSON.parse(h.id);
    const rname = refs.get(cid);
    if (rname === refA && pno === noA) return l.replace('"padNet":"' + netA + '"', '"padNet":"' + netB + '"');
    if (rname === refB && pno === noB) return l.replace('"padNet":"' + netB + '"', '"padNet":"' + netA + '"');
    return l;
  }).join('\n');
  const revised = schematic.replace(/^([ \t]*)([^\s]+-[^\s]+)(?=\s|$)/gm, (match, indent, pin) =>
    pin === pinA ? indent + pinB : pin === pinB ? indent + pinA : match);
  const cross = compare(revised, next);
  if (cross.status === 'same' && cross.newPins === groups.size) results.silentDoubleFaults.candidateMappingsAgree++;
  // No PCB geometry enters this verdict. Both revised sources can agree on the wrong mapping.
  const ver = verifyContract(contract, parse(revised, 'revised Protel2'));
  assert.deepEqual(ver.swaps.map(s => s.pins), [[pinA, pinB].sort()]);
  results.silentDoubleFaults.total++;
  if (ver.verdict === 'FAIL' && ver.swaps.length >= 1) results.silentDoubleFaults.detectedByContract++;
  results.totalTrials++;
}

// 4. Benign zIndex display-order controls (30 trials, must trigger 0 alerts)
for (const line of wires.slice(0, 30)) {
  const next = lines.slice();
  next[line] = next[line].replace(/"zIndex":\d+/, '"zIndex":999999');
  assert.notEqual(next[line], lines[line]);
  const r = compare(raw, next.join('\n'), { protect: 'USB1' });
  if (r.status !== 'same' || !r.guard.passed || r.evidence[1].conflicts.length || r.copperDiff?.newlyOpened.length || r.copperDiff?.newShorts.length) {
    results.controls.alerts++;
  }
  results.totalTrials++;
}

console.log(JSON.stringify(results, null, 2));
assert.equal(results.singlePinFaults.ruleHits, results.singlePinFaults.total);
assert.equal(results.singlePinFaults.outsideTargetHits, 0);
assert.equal(results.brokenTraceOpens.detected, results.brokenTraceOpens.total);
assert.equal(results.silentDoubleFaults.detectedByContract, results.silentDoubleFaults.total);
assert.equal(results.silentDoubleFaults.candidateMappingsAgree, 25);
assert.equal(results.brokenTraceOpens.netlistDiffMissed, 41);
assert.equal(results.singlePinFaults.physicalCopperHits, results.singlePinFaults.total);
assert.deepEqual(results.singlePinFaults.copperMisses, []);
assert.equal(results.singlePinFaults.legacyCentreHits, 140);
assert.equal(results.totalTrials, 266);
assert.equal(results.controls.alerts, 0);
