'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse, compare, exitCode } = require('./engine');

const rec = (type, id, obj, ticket) => JSON.stringify(ticket ? { type, ticket, id } : { type, id }) + '||' + JSON.stringify(obj) + '|';
const tomb = (type, id, ticket) => JSON.stringify({ type, ticket, id }) + '|||';

function makeMultiLayerBoard({ includeVia = true, shortTrack = false, unpouredPour = false, usePoured = false, breakTrack = false, padNetSwap = false } = {}) {
  const rows = [];
  // Footprint with SMD RECT pad (1) and Through-Hole ELLIPSE pad (2)
  rows.push(rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'FP1' }));
  rows.push(rec('PAD', 'p1', { num: '1', layerId: 1, centerX: 0, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 20, height: 10, radius: 0 } }));
  rows.push(rec('PAD', 'p2', { num: '2', layerId: 12, centerX: 50, centerY: 0, padAngle: 0, hole: { holeType: 'ROUND', width: 20, height: 20 }, defaultPad: { padType: 'ELLIPSE', width: 36, height: 36 } }));

  rows.push(rec('DOCHEAD', '', { docType: 'PCB' }));
  rows.push(rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', layerName: 'Top', use: true }));
  rows.push(rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', layerName: 'Bottom', use: true }));
  rows.push(rec('LAYER', '["LAYER",15]', { layerId: 15, layerType: 'SIGNAL', layerName: 'Inner1', use: true }));

  rows.push(rec('COMPONENT', 'c1', { layerId: 1, x: 100, y: 100, angle: 0 }));
  rows.push(rec('ATTR', 'a1', { parentId: 'c1', key: 'Designator', value: 'J1' }));
  rows.push(rec('ATTR', 'f1', { parentId: 'c1', key: 'Footprint', value: 'FP1' }));

  rows.push(rec('COMPONENT', 'c2', { layerId: 1, x: 300, y: 100, angle: 0 }));
  rows.push(rec('ATTR', 'a2', { parentId: 'c2', key: 'Designator', value: 'U1' }));
  rows.push(rec('ATTR', 'f2', { parentId: 'c2', key: 'Footprint', value: 'FP1' }));

  // Net SIG1 connects J1-1 (100,100) on L1 -> via at (200,100) -> Inner1 L15 -> via? No, J1-1 (L1) -> U1-1 (300,100) on L1 via L15!
  // Let's connect J1-1 (100,100, L1) to U1-1 (300,100, L1) via L1->via1(150,100)->L15->via2(250,100)->L1 (landing on pad edge at 292,100!)
  rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '1', 'p1']), { padNet: padNetSwap ? 'GND' : 'SIG1' }));
  rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', 'c2', '1', 'p1']), { padNet: 'SIG1' }));
  // Net GND connects through-hole J1-2 (150,100? Wait: c1.x+50 = 150,100) -> Wait let's avoid colliding with via1! Put via1 at (120,140), via2 at (280,140)
  rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '2', 'p2']), { padNet: padNetSwap ? 'SIG1' : 'GND' }));
  rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', 'c2', '2', 'p2']), { padNet: 'GND' }));

  // SIG1 routing: L1 from J1-1 edge (108,100) -> (120,140), VIA1 -> L15 (120,140)->(280,140), VIA2 -> L1 (280,140)->(292,100) hitting U1-1 edge!
  rows.push(rec('LINE', 'l1', { layerId: 1, startX: 108, startY: 100, endX: 120, endY: 140, width: 6, netName: 'SIG1' }));
  if (includeVia) {
    rows.push(rec('VIA', 'v1', { centerX: 120, centerY: 140, viaDiameter: 20, holeDiameter: 10, viaType: 'NORMAL', netName: 'SIG1' }));
    rows.push(rec('VIA', 'v2', { centerX: 280, centerY: 140, viaDiameter: 20, holeDiameter: 10, viaType: 'NORMAL', netName: 'SIG1' }));
  }
  if (!breakTrack) {
    rows.push(rec('LINE', 'l2', { layerId: 15, startX: 120, startY: 140, endX: 280, endY: 140, width: 6, netName: 'SIG1' }));
  }
  rows.push(rec('LINE', 'l3', { layerId: 1, startX: 280, startY: 140, endX: 292, endY: 100, width: 6, netName: 'SIG1' }));

  // GND routing across through-hole pads J1-2 (150,100) and U1-2 (350,100) on Bottom Layer (L2)
  if (usePoured) {
    // Use POUR + POURED (scaled 10x in mil, with a hole around (250,100)) + thermal spoke!
    rows.push(rec('POUR', 'pr1', { layerId: 2, netName: 'GND', name: 'GND_BOT', path: [[120, 130, 'L', 380, 130, 380, 70, 120, 70, 120, 130]] }));
    rows.push(rec('POURED', JSON.stringify(['POURED', 'pr1']), {
      pourFill: [
        { id: 'pf1', fill: true, strokeWidth: 0, path: [
          [12, 13, 'L', 38, 13, 38, 7, 12, 7, 12, 13],
          [13.5, 11.5, 'L', 16.5, 11.5, 16.5, 8.5, 13.5, 8.5, 13.5, 11.5] // clearance cutout around J1-2 at (150,100)!
        ]},
        { id: 'pf2', fill: false, strokeWidth: 1, path: [[15, 10, 'L', 17, 10]] } // thermal spoke from (150,100) to (170,100) inside island!
      ]
    }));
  } else if (unpouredPour) {
    rows.push(rec('POUR', 'pr1', { layerId: 2, netName: 'GND', name: 'GND_BOT', path: [[120, 130, 'L', 380, 130, 380, 70, 120, 70, 120, 130]] }));
  } else {
    rows.push(rec('LINE', 'l4', { layerId: 2, startX: 150, startY: 100, endX: 350, endY: 100, width: 10, netName: 'GND' }));
  }

  if (shortTrack) {
    // Foreign-net crossing on L1 right through l1!
    rows.push(rec('LINE', 'ls', { layerId: 1, startX: 100, startY: 130, endX: 130, endY: 110, width: 8, netName: 'GND' }));
  }
  return rows.join('\n');
}

test('multi-layer via + inner layer + pad-edge + through-hole bottom routing all prove CONNECTED', () => {
  const p = parse(makeMultiLayerBoard(), 'good');
  const c = p.layout.copper;
  assert.deepEqual(c.layersUsed, [1, 2, 15]);
  assert.equal(c.summary.connectedNets, 2);
  assert.equal(c.summary.openNets, 0);
  assert.equal(c.summary.indeterminateNets, 0);
  assert.equal(c.summary.copperConflicts, 0);
  assert.equal(c.summary.foreignShorts, 0);
});

test('an approved rename cannot hide a severed inner trace, even without requireCopper',()=>{
  const base=makeMultiLayerBoard();
  const alias=text=>text.replaceAll('SIG1','DEBUG');
  const ok=alias(base), bad=alias(makeMultiLayerBoard({breakTrack:true}));
  const intent='保护 J1-1，允许将 SIG1 改名为 DEBUG';
  const {freezeContract,verifyContract,verificationExitCode}=require('./chain');
  const contract=freezeContract(parse(base,'base'),require('./intent').contractOptions({intent}));
  assert.deepEqual(contract.checks.retainConnected,['SIG1']);
  assert.equal(exitCode(compare(base,ok,{intent})),0);
  assert.equal(exitCode(compare(base,ok)),3);
  assert.equal(verificationExitCode(verifyContract(contract,parse(ok,'ok'))),0);
  const r=compare(base,bad,{intent});
  assert.equal(r.status,'renamed');
  assert.deepEqual(r.copperDiff.newlyOpened.map(o=>o.net),['DEBUG']);
  assert.equal(r.copperDiff.newlyOpened[0].before,'SIG1');
  assert.equal(r.copperDiff.newlyOpened[0].islands.length,2);
  assert.equal(exitCode(r),5);
  assert.equal(exitCode(compare(base,bad)),5);
  assert.equal(verificationExitCode(verifyContract(contract,parse(bad,'bad'))),5);
  assert.deepEqual(compare(bad,base).copperDiff.resolvedOpens,['SIG1']);
  assert.equal(verificationExitCode(verifyContract(contract,parse('(\nDEBUG\nJ1-1\nU1-1\n)','no PCB'))),3);
});

test('a split or merge is not attributed to the surviving name, and contacts can be matched across a rename',()=>{
  const base=makeMultiLayerBoard();
  const split=base.replace('"padNet":"SIG1"','"padNet":"BRANCH"');
  assert.equal(compare(base,split).copperDiff.incomparable[0].reason,'split');
  assert.equal(compare(split,base).copperDiff.incomparable[0].reason,'merge');
  const touched=makeMultiLayerBoard({shortTrack:true});
  const d=compare(touched,touched.replaceAll('SIG1','DEBUG')).copperDiff;
  assert.equal(d.existingShorts.length,1);
  assert.equal(d.newShorts.length,0);
  assert.equal(compare(touched,base).copperDiff.removedShorts.length,1);
});

test('removing vias or breaking inner-layer trace detects PHYSICAL OPEN and copperDiff regression', () => {
  const base = makeMultiLayerBoard();
  for (const broken of [makeMultiLayerBoard({ includeVia: false }), makeMultiLayerBoard({ breakTrack: true })]) {
    const r = compare(base, broken);
    assert.equal(r.status, 'same'); // netlist identical!
    assert.equal(r.evidence[1].copper.summary.openNets, 1);
    assert.equal(r.evidence[1].copper.opens[0].net, 'SIG1');
    assert.equal(r.copperDiff.newlyOpened.length, 1);
    assert.equal(exitCode(r), 5);
  }
});

test('POURED 10x island + clearance cutout + thermal spoke connects pads accurately', () => {
  const p = parse(makeMultiLayerBoard({ usePoured: true }), 'poured');
  assert.equal(p.layout.copper.summary.connectedNets, 2);
  assert.equal(p.layout.copper.summary.openNets, 0);
});

test('unpoured POUR outline reports honest INDETERMINATE instead of false OPEN or fake CONNECTED', () => {
  const p = parse(makeMultiLayerBoard({ unpouredPour: true }), 'unpoured');
  assert.equal(p.layout.copper.summary.connectedNets, 1);
  assert.equal(p.layout.copper.summary.openNets, 0);
  assert.equal(p.layout.copper.summary.indeterminateNets, 1);
  assert.equal(p.layout.copper.indeterminate[0].net, 'GND');
  assert.equal(p.layout.copper.indeterminate[0].reason, 'unpoured_pour');
});

test('through vias cross inner layers and blind vias stop at their physical stack depth', () => {
  const original=makeMultiLayerBoard().replaceAll('"viaType":"NORMAL"', '"viaType":"NORMAL","startLayerId":1,"endLayerId":2');
  assert.equal(parse(original,'through').layout.copper.summary.connectedNets,2);
  const blind=original.replaceAll('"endLayerId":2','"endLayerId":16');
  const via=parse(blind,'blind').layout.vias[0];
  assert.deepEqual(via.layers,[1,15,16]);
});

test('no routing cannot establish an open circuit', () => {
  const raw=makeMultiLayerBoard().split('\n').filter(row=>!/^\{"type":"(VIA|LINE)"/.test(row)).join('\n');
  const cop=parse(raw,'unrouted').layout.copper;
  assert.equal(cop.hasRouting,false);
  assert.equal(cop.opens.length,0);
  assert.equal(cop.indeterminate.length,2);
});

test('foreign-net track crossing triggers FOREIGN_COPPER_SHORT and exitCode 5', () => {
  const r = compare(makeMultiLayerBoard(), makeMultiLayerBoard({ shortTrack: true }));
  assert.equal(r.status, 'same');
  assert.ok(r.evidence[1].copper.summary.foreignShorts >= 1);
  assert.equal(r.copperDiff.newShorts.length, 1);
  assert.equal(exitCode(r), 5);
});

test('pad-edge copper conflict detects swapped PAD_NET even when trace misses pad center', () => {
  const r = compare(makeMultiLayerBoard(), makeMultiLayerBoard({ padNetSwap: true }));
  assert.equal(r.evidence[1].conflicts.length, 2);
  assert.deepEqual(r.evidence[1].conflicts.map(c => c.pin).sort(), ['J1-1', 'J1-2']);
  assert.equal(exitCode(r), 5);
});

test('CRDT tombstones, canonical PAD_NET key migration, and unnumbered mechanical pads replay cleanly', () => {
  const rows = [
    rec('DOCHEAD', '', { docType: 'PCB' }),
    rec('COMPONENT', 'c1', { layerId: 1, x: 0, y: 0, angle: 0 }, 1),
    rec('COMPONENT', 'c_del', { layerId: 1, x: 50, y: 0, angle: 0 }, 2),
    rec('ATTR', 'a1', { parentId: 'c1', key: 'Designator', value: 'R1' }, 3),
    rec('ATTR', 'a1_dup', { parentId: 'c1', key: 'Designator', value: 'R1' }, 4), // duplicate identical attr on same component
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '1']), { padNet: 'OLD_NET', padId: 'p1' }, 5),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '1', 'p1']), { padNet: 'NEW_NET' }, 10), // CRDT migration update
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '2', 'p2']), { padNet: 'GND' }, 11),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '', 'p3']), { padNet: '' }, 12), // unnumbered mechanical pad
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c_del', '1', 'p1']), { padNet: 'ORPHAN' }, 13),
    tomb('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '1']), 14),
    tomb('COMPONENT', 'c_del', 14),
    tomb('PAD_NET', JSON.stringify(['PAD_NET', 'c_del', '2', 'p2']), 15)
  ].join('\n');
  const p = parse(rows, 'crdt');
  assert.equal(p.pins.get('R1-1'), 'NEW_NET');
  assert.equal(p.pins.get('R1-2'), 'GND');
  assert.equal(p.pins.size, 2);
  assert.equal(p.crdt.tombstones, 3);
  assert.equal(p.crdt.orphanedPadNets, 1);
  assert.equal(p.crdt.unnumberedMechanicalPads, 1);
});
