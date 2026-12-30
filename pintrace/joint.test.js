'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PinTrace = require('./engine');
const ChainEngine = require('./chain');
const IntentCompiler = require('./intent');
const JointReview = require('./joint');

function makeBoard({ pads, tracks, extra = [] }) {
  const rows = [];
  const row = (type, id, body) => rows.push(JSON.stringify({ type, id }) + '||' + JSON.stringify(body) + '|');
  const doc = (docType, uuid) => row('DOCHEAD', '', { docType, uuid });

  const byComp = new Map();
  for (const p of pads) {
    const [ref, num] = p.pin.split('-');
    if (!byComp.has(ref)) byComp.set(ref, []);
    byComp.get(ref).push({ ...p, num });
  }
  for (const [ref, list] of byComp) {
    doc('FOOTPRINT', 'fp_' + ref);
    for (const p of list) {
      row('PAD', 'p' + p.num, {
        num: p.num, centerX: p.x, centerY: p.y, layerId: p.through ? 12 : (p.layer ?? 1),
        padAngle: 0, hole: p.through ? { holeType: 'ROUND', width: 40, height: 40 } : null,
        defaultPad: { padType: 'RECT', width: 24, height: 24, radius: 0 }, plated: true
      });
    }
  }
  doc('PCB', 'joint-demo');
  row('POLY', 'frame', { layerId: 11, path: ['R', 0, 600, 1200, 600, 0, 10] });
  for (const [ref, list] of byComp) {
    row('COMPONENT', ref, { x: 0, y: 0, angle: 0, layerId: 1 });
    row('ATTR', ref + '_d', { parentId: ref, key: 'Designator', value: ref });
    row('ATTR', ref + '_f', { parentId: ref, key: 'Footprint', value: 'fp_' + ref });
    for (const p of list) {
      row('PAD_NET', JSON.stringify(['PAD_NET', ref, p.num, 'p' + p.num]), { padNet: p.net });
    }
  }
  let idx = 1;
  for (const t of tracks) {
    row(t.type || 'LINE', t.id || ('L' + idx++), {
      layerId: t.layer ?? 1, netName: t.net,
      startX: t.x1, startY: t.y1, endX: t.x2, endY: t.y2, width: t.w
    });
  }
  for (const [head, body] of extra) row(head.type, head.id, body);
  return rows.join('\n') + '\n';
}

function makeNetlist(nets) {
  return Object.entries(nets)
    .map(([name, pins]) => '(\n' + name + '\n' + pins.join('\n') + '\n)')
    .join('\n') + '\n';
}

test('an unapproved downstream resistor remains visible with an NC, a named lone pin or a load',()=>{
  function make(mode){
    const pads=[],tracks=[],nets={};
    function pad(pin,net,x,y=150){
      pads.push({pin,net,x,y});
      if(net)(nets[net]??=[]).push(pin);
    }
    function line(net,x1,x2,y1=150,y2=150){tracks.push({net,x1,x2,y1,y2,w:8});}
    pad('P1-1','SDA_EXT',100);pad('R1-1','SDA_EXT',400);
    pad('R1-2','SDA_MCU',500);pad('P2-1','SDA_MCU',950);
    line('SDA_EXT',100,400);line('SDA_MCU',500,950);
    if(mode!=='base')pad('TP1-1','SDA_EXT',200);
    if(!['base','planned'].includes(mode)){
      pad('R3-1','SDA_MCU',650,250);
      line('SDA_MCU',650,650,150,250);
      pad('R3-2',mode==='nc'?'':'SPARE',650,350);
      if(mode==='load'){
        pad('J3-1','SPARE',850,350);
        line('SPARE',650,850,350,350);
      }
    }
    return [makeNetlist(nets),makeBoard({pads,tracks})];
  }
  const contract=ChainEngine.freezeContract(PinTrace.parse(make('base')[1],'base'),
    {protect:'P1',allow:'TP1-1=SDA_EXT',requireCopper:true});
  for(const mode of ['planned','nc','single','load']){
    const result=JointReview.review(contract,...make(mode));
    assert.equal(result.summary.logicalAligned,true);
    assert.equal(result.pcb.inspectExitCode,0);
    assert.equal(result.exitCode,mode==='planned'?0:4);
    if(mode==='planned')continue;
    assert.deepEqual(result.issues.map(i=>i.side).sort(),['pcb','schematic']);
    for(const issue of result.issues){
      assert.equal(issue.pin,'P1-1');
      assert.match(issue.message,/R1-1 → R1-2 → R3-1/);
      if(mode==='single'){
        assert.match(issue.message,/R3-1 → R3-2（单引脚网 SPARE）/);
        assert.equal(issue.retargeted[0].terminal,'single-pin');
      }
    }
  }
});

function baseFixture() {
  const pads = [
    { pin: 'J1-1', net: '', x: 100, y: 100, through: true },
    { pin: 'J1-2', net: '', x: 100, y: 200, through: true },
    { pin: 'J1-3', net: 'TX', x: 100, y: 300, through: true },
    { pin: 'J1-4', net: 'RX', x: 100, y: 400, through: true },
    { pin: 'J2-1', net: 'TX', x: 900, y: 300, through: true },
    { pin: 'J2-2', net: 'RX', x: 900, y: 400, through: true }
  ];
  const tracks = [
    { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
    { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
  ];
  const pcb = makeBoard({ pads, tracks });
  const net = makeNetlist({ TX: ['J1-3', 'J2-1'], RX: ['J1-4', 'J2-2'] });
  const intent = '保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通';
  const contract = ChainEngine.freezeContract(
    PinTrace.parse(pcb, 'baseline.epcb2'),
    IntentCompiler.contractOptions({ intent })
  );
  return { pads, tracks, pcb, net, contract, intent };
}

test('verify checks every frozen copper hop and joint reports each downstream break only once',()=>{
  const groups=[['J1-1','R1-1'],['R1-2','FB1-1'],['FB1-2','U1-1'],['J3-1','U3-1']];
  const names=['DATA','MID','END','OTHER'];
  const pads=groups.flatMap((pair,i)=>pair.map((pin,j)=>({pin,x:100+i*250+j*150,y:200,net:names[i]})));
  const net=makeNetlist(Object.fromEntries(names.map((n,i)=>[n,groups[i]])));
  const board=cut=>makeBoard({pads,tracks:names.map((name,i)=>({
    net:name,x1:100+i*250,y1:200,x2:250+i*250-(i===cut?75:0),y2:200,w:8
  }))});
  const base=PinTrace.parse(board(),'base');
  const lock=opts=>ChainEngine.freezeContract(base,{protect:'J1',requireCopper:true,...opts});
  const check=(c,b)=>ChainEngine.verifyContract(c,PinTrace.parse(b,'current'));
  for(const contract of [lock(),lock({requireCopper:false})]){
    assert.deepEqual(check(contract,board()).requiredCopperNets,['DATA','END','MID']);
    for(let cut=0;cut<3;cut++){
      const raw=board(cut);
      const standalone=check(contract,raw);
      assert.equal(ChainEngine.verificationExitCode(standalone),5);
      assert.deepEqual(standalone.violations.map(v=>[v.code,v.net]),[['PHYSICAL_OPEN_CIRCUIT',names[cut]]]);
      const joint=JointReview.review(contract,net,raw);
      assert.equal(joint.exitCode,5);
      assert.deepEqual(joint.issues.map(v=>[v.code,v.net]),[['PHYSICAL_OPEN_CIRCUIT',names[cut]]]);
    }
    assert.equal(check(contract,board(3)).passed,true);
    assert.equal(JointReview.review(contract,net,board(3)).exitCode,5);
  }
  assert.deepEqual(check(lock({maxHops:1}),board()).requiredCopperNets,['DATA','MID']);
  assert.deepEqual(check(lock({checkSeriesChains:false}),board()).requiredCopperNets,['DATA']);
  const renamed=check(lock({allow:{renameNets:[{from:'DATA',to:'NEW'}]}}),board(2).replaceAll('DATA','NEW'));
  assert.deepEqual(renamed.requiredCopperNets,['END','MID','NEW']);
  assert.equal(ChainEngine.verificationExitCode(renamed),5);
});

test('Baseline clean board with locked NC pads passes and is pure JSON', () => {
  const { pcb, net, contract } = baseFixture();
  const res = JointReview.review(contract, net, pcb);
  assert.equal(res.schema, 'pintrace.joint/v1');
  assert.equal(res.contractFingerprint, contract.fingerprint);
  assert.equal(res.exitCode, 0);
  assert.equal(res.verdict, 'PASS');
  assert.equal(res.passed, true);
  assert.deepEqual(res.issues, []);
  assert.equal(res.comparison.status, 'same');
  assert.deepEqual(res.schematic.omittedNcPins, ['J1-1', 'J1-2']);
  assert.deepEqual(res.schematic.ignoredPhysicalIndeterminate, ['NO_BOARD_GEOMETRY']);
  assert.equal(res.pcb.inspectExitCode, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(res)), res);
});

test('Authorized addition TP1-1=TX on both schematic and PCB passes, and repair after swap passes', () => {
  const { pads, contract } = baseFixture();
  const plannedPads = [
    ...pads,
    { pin: 'TP1-1', net: 'TX', x: 500, y: 300, layer: 1 },
    { pin: 'TP1-2', net: '', x: 500, y: 240, layer: 1 }
  ];
  const plannedTracks = [
    { net: 'TX', x1: 100, y1: 300, x2: 500, y2: 300, w: 10, layer: 1 },
    { net: 'TX', x1: 500, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
    { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
  ];
  const plannedPcb = makeBoard({ pads: plannedPads, tracks: plannedTracks });
  const plannedNet = makeNetlist({ TX: ['J1-3', 'J2-1', 'TP1-1'], RX: ['J1-4', 'J2-2'] });
  const res = JointReview.review(contract, plannedNet, plannedPcb);
  assert.equal(res.exitCode, 0);
  assert.equal(res.verdict, 'PASS');
  assert.ok(res.schematic.accepted.some(a => a.code === 'ALLOWED_ADD' && a.pin === 'TP1-1'));
  assert.ok(res.pcb.accepted.some(a => a.code === 'ALLOWED_ADD' && a.pin === 'TP1-1'));
});

test('Synchronous TX/RX swap on both schematic and PCB is blocked even though they agree', () => {
  const { contract } = baseFixture();
  const swappedPads = [
    { pin: 'J1-1', net: '', x: 100, y: 100, through: true },
    { pin: 'J1-2', net: '', x: 100, y: 200, through: true },
    { pin: 'J1-3', net: 'RX', x: 100, y: 300, through: true },
    { pin: 'J1-4', net: 'TX', x: 100, y: 400, through: true },
    { pin: 'J2-1', net: 'TX', x: 900, y: 300, through: true },
    { pin: 'J2-2', net: 'RX', x: 900, y: 400, through: true }
  ];
  const swappedTracks = [
    { net: 'TX', x1: 100, y1: 400, x2: 900, y2: 300, w: 10, layer: 1 },
    { net: 'RX', x1: 100, y1: 300, x2: 900, y2: 400, w: 10, layer: 2 }
  ];
  const swappedPcb = makeBoard({ pads: swappedPads, tracks: swappedTracks });
  const swappedNet = makeNetlist({ TX: ['J1-4', 'J2-1'], RX: ['J1-3', 'J2-2'] });

  const res = JointReview.review(contract, swappedNet, swappedPcb);
  assert.equal(res.comparison.status, 'same');
  assert.equal(res.pcb.inspectExitCode, 0);
  assert.equal(res.exitCode, 4);
  assert.equal(res.verdict, 'FAIL');
  assert.equal(res.summary.swaps, 1);
  assert.ok(res.issues.some(i => i.side === 'schematic' && i.code === 'PIN_NET_CHANGED' && i.pin === 'J1-3' && i.expected === 'TX' && i.actual === 'RX'));
  assert.ok(res.issues.some(i => i.side === 'pcb' && i.code === 'PIN_NET_CHANGED' && i.pin === 'J1-4' && i.x === 100 && i.y === 400));
});

test('Single-sided drift (schematic-only or PCB-only) is blocked with comparison evidence', () => {
  const { pcb, net, contract, pads } = baseFixture();
  // Schematic adds TP1-1=TX (authorized in contract), but PCB was not updated
  const schOnlyNet = makeNetlist({ TX: ['J1-3', 'J2-1', 'TP1-1'], RX: ['J1-4', 'J2-2'] });
  const res1 = JointReview.review(contract, schOnlyNet, pcb);
  assert.equal(res1.exitCode, 4);
  assert.equal(res1.verdict, 'FAIL');
  assert.equal(res1.comparison.status, 'changed');
  assert.ok(res1.issues.some(i => i.side === 'comparison' && i.code === 'SCH_PCB_SCHEMATIC_ONLY_PIN' && i.pin === 'TP1-1'));

  // PCB-only unauthorized connection on J1-1 (NC) routed clear of J1-2 while schematic stays unchanged
  const pcbDirtyPads = pads.map(p => p.pin === 'J1-1' ? { ...p, net: 'TX' } : p);
  const pcbDirty = makeBoard({
    pads: pcbDirtyPads,
    tracks: [
      { net: 'TX', x1: 100, y1: 100, x2: 200, y2: 100, w: 10, layer: 1 },
      { net: 'TX', x1: 200, y1: 100, x2: 200, y2: 300, w: 10, layer: 1 },
      { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
    ]
  });
  const res2 = JointReview.review(contract, net, pcbDirty);
  assert.equal(res2.exitCode, 4);
  assert.equal(res2.verdict, 'FAIL');
  assert.ok(res2.issues.some(i => i.side === 'comparison' && i.code === 'SCH_PCB_PCB_ONLY_PIN' && i.pin === 'J1-1'));
  assert.ok(res2.issues.some(i => i.side === 'pcb' && i.code === 'NC_PIN_CONNECTED' && i.pin === 'J1-1'));

  // Schematic connects locked NC pin J1-1 while PCB keeps it NC
  const schConnectsNc = makeNetlist({ TX: ['J1-1', 'J1-3', 'J2-1'], RX: ['J1-4', 'J2-2'] });
  const res3 = JointReview.review(contract, schConnectsNc, pcb);
  assert.equal(res3.exitCode, 4);
  assert.equal(res3.verdict, 'FAIL');
  assert.ok(res3.issues.some(i => i.side === 'schematic' && i.code === 'NC_PIN_CONNECTED' && i.pin === 'J1-1'));
  assert.ok(res3.issues.some(i => i.side === 'comparison' && i.code === 'SCH_PCB_SCHEMATIC_ONLY_PIN' && i.pin === 'J1-1'));

  // PCB removes locked NC pin J1-1 while schematic omits NC pins as usual -> PCB must still block
  const pcbMissingNc = makeBoard({
    pads: pads.filter(p => p.pin !== 'J1-1'),
    tracks: [
      { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
    ]
  });
  const res4 = JointReview.review(contract, net, pcbMissingNc);
  assert.equal(res4.exitCode, 4);
  assert.equal(res4.verdict, 'FAIL');
  assert.ok(res4.issues.some(i => i.side === 'pcb' && i.code === 'MISSING_LOCKED_PIN' && i.pin === 'J1-1'));

  // Schematic drops locked connected pin J1-3 -> schematic must report MISSING_LOCKED_PIN
  const schMissingConn = makeNetlist({ TX: ['J2-1'], RX: ['J1-4', 'J2-2'] });
  const res5 = JointReview.review(contract, schMissingConn, pcb);
  assert.equal(res5.exitCode, 4);
  assert.equal(res5.verdict, 'FAIL');
  assert.ok(res5.issues.some(i => i.side === 'schematic' && i.code === 'MISSING_LOCKED_PIN' && i.pin === 'J1-3' && i.expected === 'TX'));
});

test('Authorized net rename and PCB min-width checks work logically on schematic and physically on PCB', () => {
  const { pcb } = baseFixture();
  const intent = '保护 J1，允许将 TX 改名为 UART_TX，要求物理铜连通，最小线宽 8 mil';
  const contract = ChainEngine.freezeContract(
    PinTrace.parse(pcb, 'base.epcb2'),
    IntentCompiler.contractOptions({ intent })
  );
  const renamedPcb = pcb.replaceAll('"TX"', '"UART_TX"');
  const renamedNet = makeNetlist({ UART_TX: ['J1-3', 'J2-1'], RX: ['J1-4', 'J2-2'] });

  const ok = JointReview.review(contract, renamedNet, renamedPcb);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.verdict, 'PASS');
  assert.ok(ok.schematic.ignoredPhysicalIndeterminate.includes('NO_WIDTH_EVIDENCE'));
  assert.ok(ok.schematic.accepted.some(a => a.code === 'ALLOWED_RENAME' && a.to === 'UART_TX'));
  assert.ok(ok.pcb.accepted.some(a => a.code === 'ALLOWED_RENAME' && a.to === 'UART_TX'));

  // Narrow trace on PCB fails with exit 4 (logical/width contract violation) while schematic still passes
  const narrowPcb = renamedPcb.replace('"netName":"UART_TX","startX":100,"startY":300,"endX":900,"endY":300,"width":10',
    '"netName":"UART_TX","startX":100,"startY":300,"endX":900,"endY":300,"width":6');
  const badWidth = JointReview.review(contract, renamedNet, narrowPcb);
  assert.equal(badWidth.exitCode, 4);
  assert.equal(badWidth.verdict, 'FAIL');
  assert.equal(badWidth.schematic.verdict, 'PASS');
  assert.ok(badWidth.issues.some(i => i.side === 'pcb' && i.code === 'TRACE_TOO_NARROW' && i.expected === 8 && i.actual === 6));

  // Single-sided rename (schematic renamed, PCB kept TX) fails with exit 4
  const drift = JointReview.review(contract, renamedNet, pcb);
  assert.equal(drift.exitCode, 4);
  assert.equal(drift.verdict, 'FAIL');
  assert.ok(drift.issues.some(i => i.side === 'comparison' && i.code === 'SCH_PCB_NET_NAME_MISMATCH' && i.expected === 'UART_TX' && i.actual === 'TX'));
});

test('rename drift reports the stale side and names without inventing a changed destination',()=>{
  const {pcb,net}=baseFixture();
  const contract=ChainEngine.freezeContract(PinTrace.parse(pcb,'base'),
    IntentCompiler.contractOptions({intent:'保护 J1，允许将 TX 改名为 DBG_TX，要求物理铜连通'}));
  const board=pcb.replaceAll('"TX"','"DBG_TX"'),sch=net.replace('TX','DBG_TX');
  for(const [s,b,sides] of [[net,board,['schematic']],[sch,pcb,['pcb']],[net,pcb,['schematic','pcb']]]){
    const r=JointReview.review(contract,s,b);
    assert.equal(r.exitCode,4);
    assert.equal(r.summary.logicalAligned,sides.length===2);
    assert.deepEqual(r.issues.filter(i=>i.code==='PIN_NET_CHANGED').map(i=>[i.side,i.pin,i.expected,i.actual]),
      sides.map(side=>[side,'J1-3','DBG_TX','TX']));
    assert.ok(!r.issues.some(i=>i.code.startsWith('SIGNAL_CHAIN_')));
  }
  assert.equal(JointReview.review(contract,sch,board).exitCode,0);
  const swapped=sch.replace('J2-1','tmp').replace('J2-2','J2-1').replace('tmp','J2-2');
  const changed=JointReview.review(contract,swapped,board);
  assert.equal(changed.exitCode,4);
  const issue=changed.issues.find(i=>i.pin==='J1-3'&&i.code==='SIGNAL_CHAIN_RETARGETED');
  assert.match(issue.message,/J2-1.*J2-2/);
});

test('downstream net drift locates the series exit pad and never asserts a changed endpoint',()=>{
  const pcb=makeBoard({
    pads:[['J8-1','BUS_A',100],['R1-1','BUS_A',300],['R1-2','OUT',400],['U5-7','OUT',600]]
      .map(([pin,net,x])=>({pin,net,x,y:100})),
    tracks:[{net:'BUS_A',x1:100,y1:100,x2:300,y2:100,w:8},
      {net:'OUT',x1:400,y1:100,x2:600,y2:100,w:8}]
  });
  const contract=ChainEngine.freezeContract(PinTrace.parse(pcb,'base'),{targets:'J8'});
  const schematic=makeNetlist({BUS_A:['J8-1','R1-1'],OTHER:['R1-2','U5-7']});
  const board={text:pcb.replaceAll('"OUT"','"OTHER"')};
  const report=JointReview.review(contract,schematic,board.text);
  assert.equal(report.exitCode,4);
  assert.equal(report.summary.logicalAligned,true);
  assert.deepEqual(report.issues.map(i=>i.side),['schematic','pcb']);
  for(const issue of report.issues){
    assert.equal(issue.code,'SIGNAL_CHAIN_NET_CHANGED');
    assert.deepEqual([issue.pin,issue.at,issue.x,issue.y],['J8-1','R1-2',400,100]);
    assert.match(issue.message,/R1-2.*OUT.*OTHER/);
    assert.match(require('./joint-ui').formatIssueLoc(issue),/定位焊盘 R1-2/);
  }
  const targets=require('./editor').locations({board},report);
  assert.deepEqual(targets.map(t=>[t.kind,t.pin]),[['pad','R1-2'],['trace','R1-2']]);
  const cut=board.text.replace('"endX":600','"endX":510');
  const result=ChainEngine.verifyContract(contract,PinTrace.parse(cut,'renamed and cut'));
  assert.equal(ChainEngine.verificationExitCode(result),5);
  assert.ok(result.violations.some(v=>v.code==='PHYSICAL_OPEN_CIRCUIT' && v.net==='OTHER'));
});

test('Physical copper faults (open on protected or unprotected net, short, pad conflict) return exit 5', () => {
  const { pads, net, contract } = baseFixture();

  // 1. Open on protected TX net
  const openPcb = makeBoard({
    pads,
    tracks: [
      { net: 'TX', x1: 100, y1: 300, x2: 400, y2: 300, w: 10, layer: 1 },
      { net: 'TX', x1: 600, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
    ]
  });
  const rOpen = JointReview.review(contract, net, openPcb);
  assert.equal(rOpen.exitCode, 5);
  assert.equal(rOpen.verdict, 'FAIL');
  assert.ok(rOpen.issues.some(i => i.side === 'pcb' && i.code === 'PHYSICAL_OPEN_CIRCUIT' && i.net === 'TX' && Number.isFinite(i.x)));

  // 2. Open on an UNPROTECTED net AUX still never passes green
  const auxPads = [...pads, { pin: 'R1-1', net: 'AUX', x: 200, y: 500, layer: 1 }, { pin: 'R1-2', net: 'AUX', x: 600, y: 500, layer: 1 }];
  const auxNet = makeNetlist({ TX: ['J1-3', 'J2-1'], RX: ['J1-4', 'J2-2'], AUX: ['R1-1', 'R1-2'] });
  const auxOpenPcb = makeBoard({
    pads: auxPads,
    tracks: [
      { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
    ]
  });
  const rAuxOpen = JointReview.review(contract, auxNet, auxOpenPcb);
  assert.equal(rAuxOpen.exitCode, 5);
  assert.equal(rAuxOpen.verdict, 'FAIL');
  assert.ok(rAuxOpen.issues.some(i => i.side === 'pcb' && i.code === 'PCB_PHYSICAL_OPEN_CIRCUIT' && i.net === 'AUX'));

  // 3. Foreign floating bridge short on L1 between TX and RX
  const shortPcb = makeBoard({
    pads,
    tracks: [
      { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 1 },
      { net: '', x1: 300, y1: 300, x2: 300, y2: 400, w: 10, layer: 1 }
    ]
  });
  const rShort = JointReview.review(contract, net, shortPcb);
  assert.equal(rShort.exitCode, 5);
  assert.equal(rShort.verdict, 'FAIL');
  assert.ok(rShort.issues.some(i => i.side === 'pcb' && i.code === 'FOREIGN_COPPER_SHORT' && i.floating === true));

  // 4. Pad-copper conflict: TX spur hits NC pad J1-2
  const conflictPcb = makeBoard({
    pads,
    tracks: [
      { net: 'TX', x1: 100, y1: 300, x2: 900, y2: 300, w: 10, layer: 1 },
      { net: 'TX', x1: 100, y1: 300, x2: 100, y2: 200, w: 10, layer: 1 },
      { net: 'RX', x1: 100, y1: 400, x2: 900, y2: 400, w: 10, layer: 2 }
    ]
  });
  const rConflict = JointReview.review(contract, net, conflictPcb);
  assert.equal(rConflict.exitCode, 5);
  assert.equal(rConflict.verdict, 'FAIL');
  assert.ok(rConflict.issues.some(i => i.side === 'pcb' && i.code === 'PAD_COPPER_CONFLICT' && i.pin === 'J1-2'));
});

test('Incomplete / unknown PCB evidence returns exit 3 INDETERMINATE and never passes green', () => {
  const { pads, tracks, net, contract } = baseFixture();

  // 1. Unrouted PCB
  const unroutedPcb = makeBoard({ pads, tracks: [] });
  const r1 = JointReview.review(contract, net, unroutedPcb);
  assert.equal(r1.exitCode, 3);
  assert.equal(r1.verdict, 'INDETERMINATE');
  assert.equal(r1.passed, false);
  assert.ok(r1.issues.some(i => i.side === 'pcb' && i.code === 'UNROUTED_BOARD'));

  // 2. Unsupported GRID copper fill on PCB
  const gridPcb = makeBoard({
    pads,
    tracks,
    extra: [[
      { type: 'FILL', id: 'f_grid' },
      { layerId: 1, fillStyle: 'GRID', netName: 'TX', path: [[200, 290, 'L', 250, 290, 250, 310, 200, 310, 200, 290]] }
    ]]
  });
  const r2 = JointReview.review(contract, net, gridPcb);
  assert.equal(r2.exitCode, 3);
  assert.equal(r2.verdict, 'INDETERMINATE');
  assert.ok(r2.issues.some(i => i.side === 'pcb' && i.code === 'UNSUPPORTED_COPPER' && Number.isInteger(i.line)));
});

test('Invalid inputs throw clear errors', () => {
  const { pcb, net, contract } = baseFixture();
  assert.throws(() => JointReview.review(null, net, pcb), /契约/);
  assert.throws(() => JointReview.review({ ...contract, fingerprint: '00000000' }, net, pcb), /指纹/);
  assert.throws(() => JointReview.review(contract, '', pcb), /原理图/);
  assert.throws(() => JointReview.review(contract, net, ''), /PCB/);
  // Swapped argument formats must throw
  assert.throws(() => JointReview.review(contract, pcb, pcb), /Protel2/);
  assert.throws(() => JointReview.review(contract, net, net), /\.epcb2/);
});

test('Standalone browser script loading exposes global JointReview identically to Node', () => {
  const { pcb, net, contract } = baseFixture();
  const sandbox = { console };
  sandbox.globalThis = sandbox;
  for (const file of ['copper.js', 'pcb.js', 'chain.js', 'intent.js', 'engine.js', 'joint.js']) {
    const code = fs.readFileSync(path.join(__dirname, file), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: file });
  }
  const browserRes = JSON.parse(vm.runInNewContext(
    'JSON.stringify(JointReview.review(__contract, __net, __pcb))',
    Object.assign(sandbox, { __contract: contract, __net: net, __pcb: pcb })
  ));
  const nodeRes = JointReview.review(contract, net, pcb);
  assert.deepEqual(browserRes, nodeRes);
});
