'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const PinTrace = require('./engine');
const ChainEngine = require('./chain');
const IntentCompiler = require('./intent');
const JointReview = require('./joint');

function rec(type, id, body) {
  return body === null
    ? JSON.stringify({ type, id }) + '|||'
    : JSON.stringify({ type, id }) + '||' + JSON.stringify(body) + '|';
}

function makeBaseBoard(extraRows = []) {
  const rows = [
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'fp-J8' }),
    rec('PAD', 'land1', { num: '1', centerX: 0, centerY: 0, layerId: 12, plated: true, padAngle: 0, defaultPad: { padType: 'RECT', width: 12, height: 12, radius: 0 } }),
    rec('PAD', 'land2', { num: '2', centerX: 0, centerY: 200, layerId: 12, plated: true, padAngle: 0, defaultPad: { padType: 'RECT', width: 12, height: 12, radius: 0 } }),
    rec('PAD', 'land3', { num: '3', centerX: 0, centerY: 400, layerId: 12, plated: true, padAngle: 0, defaultPad: { padType: 'RECT', width: 12, height: 12, radius: 0 } }),
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'fp-U5' }),
    rec('PAD', 'land7', { num: '7', centerX: 0, centerY: 0, layerId: 12, plated: true, padAngle: 0, defaultPad: { padType: 'RECT', width: 12, height: 12, radius: 0 } }),
    rec('PAD', 'land8', { num: '8', centerX: 0, centerY: 200, layerId: 12, plated: true, padAngle: 0, defaultPad: { padType: 'RECT', width: 12, height: 12, radius: 0 } }),
    rec('DOCHEAD', '', { docType: 'PCB', uuid: 'board-8' }),
    rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', use: true }),
    rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', use: true }),
    rec('COMPONENT', 'part-J8', { x: 120, y: 100, angle: 0, layerId: 1 }),
    rec('ATTR', 'J8Designator', { parentId: 'part-J8', key: 'Designator', value: 'J8' }),
    rec('ATTR', 'J8Footprint', { parentId: 'part-J8', key: 'Footprint', value: 'fp-J8' }),
    rec('PAD_NET', '["PAD_NET","part-J8","1","land1"]', { padNet: 'BUS_A' }),
    rec('PAD_NET', '["PAD_NET","part-J8","2","land2"]', { padNet: 'BUS_B' }),
    rec('PAD_NET', '["PAD_NET","part-J8","3","land3"]', { padNet: '' }),
    rec('COMPONENT', 'part-U5', { x: 920, y: 100, angle: 0, layerId: 1 }),
    rec('ATTR', 'U5Designator', { parentId: 'part-U5', key: 'Designator', value: 'U5' }),
    rec('ATTR', 'U5Footprint', { parentId: 'part-U5', key: 'Footprint', value: 'fp-U5' }),
    rec('PAD_NET', '["PAD_NET","part-U5","7","land7"]', { padNet: 'BUS_A' }),
    rec('PAD_NET', '["PAD_NET","part-U5","8","land8"]', { padNet: 'BUS_B' }),
    rec('LINE', 'left-BUS_A', { netName: 'BUS_A', layerId: 1, startX: 120, startY: 100, endX: 420, endY: 100, width: 8 }),
    rec('LINE', 'right-BUS_A', { netName: 'BUS_A', layerId: 1, startX: 420, startY: 100, endX: 920, endY: 100, width: 8 }),
    rec('LINE', 'left-BUS_B', { netName: 'BUS_B', layerId: 1, startX: 120, startY: 300, endX: 420, endY: 300, width: 8 }),
    rec('LINE', 'right-BUS_B', { netName: 'BUS_B', layerId: 1, startX: 420, startY: 300, endX: 920, endY: 300, width: 8 }),
    ...extraRows
  ];
  return rows.join('\n') + '\n';
}

const BASE_NET = '(\nBUS_A\nJ8-1\nU5-7\n)\n(\nBUS_B\nJ8-2\nU5-8\n)\n';
const BASE_PCB = makeBaseBoard();
const INTENT = '保护 J8，要求物理铜连通';
const CONTRACT = ChainEngine.freezeContract(
  PinTrace.parse(BASE_PCB, 'base.epcb2'),
  IntentCompiler.contractOptions({ intent: INTENT })
);

function assertIndeterminateWithLine(pcb, expectedLine, expectedType) {
  const parsed = PinTrace.parse(pcb, 'cand.epcb2');
  const ins = PinTrace.inspectFile(parsed, 'cand.epcb2');
  assert.equal(ins.exitCode, 3, 'inspect must exit 3');
  const u = ins.copper.unsupported.find(x => x.line === expectedLine && x.type === expectedType);
  assert.ok(u, `inspect.copper.unsupported must include line=${expectedLine} type=${expectedType}`);

  const plainDiff = PinTrace.compare(BASE_PCB, pcb);
  assert.equal(PinTrace.exitCode(plainDiff), 3, 'plain diff must exit 3');
  assert.equal(plainDiff.copperReview.change, 'INDETERMINATE');

  const intentDiff = PinTrace.compare(BASE_PCB, pcb, { intent: INTENT });
  assert.equal(PinTrace.exitCode(intentDiff), 3, 'intent diff must exit 3');
  assert.equal(intentDiff.verification.verdict, 'INDETERMINATE');

  const jointRes = JointReview.review(CONTRACT, BASE_NET, pcb);
  assert.equal(jointRes.exitCode, 3, 'JointReview must exit 3');
  assert.equal(jointRes.verdict, 'INDETERMINATE');
  assert.ok(jointRes.issues.some(i => i.line === expectedLine && i.severity === 'indeterminate'),
    `JointReview.issues must include line=${expectedLine}`);
}

test('Unnamed copper LINE missing width, non-positive width, missing coords, or missing layerId exits 3 with line number', () => {
  const badCases = [
    rec('LINE', 'span', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310 }),
    rec('LINE', 'span', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, width: 0 }),
    rec('LINE', 'span', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, width: -4 }),
    rec('LINE', 'span', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, width: 8 }),
    rec('LINE', 'span', { netName: '', startX: 610, startY: 90, endX: 610, endY: 310, width: 8 })
  ];
  for (const row of badCases) {
    assertIndeterminateWithLine(makeBaseBoard([row]), 26, 'LINE');
  }
});

test('Named incomplete copper LINE on multi-pin, single-pin, or orphan net records traceable unsupported line and exits 3', () => {
  const namedCases = [
    rec('LINE', 'span', { netName: 'BUS_A', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310 }),
    rec('LINE', 'orphan', { netName: 'SOLO_NET', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310 }),
    rec('LINE', 'nolayer', { netName: 'SOLO_NET', startX: 610, startY: 90, endX: 610, endY: 310, width: 8 })
  ];
  for (const row of namedCases) {
    assertIndeterminateWithLine(makeBaseBoard([row]), 26, 'LINE');
  }
});

test('non-numeric and fractional layer IDs remain uncertain only while the record is live',()=>{
  for(const type of ['LINE','ARC','POLY','FILL','POUR']){
    for(const layerId of ['15',15.5,0,null]){
      const row=rec(type,'bad',{layerId,startX:610,startY:90,endX:610,endY:310,width:8,angle:90});
      assertIndeterminateWithLine(makeBaseBoard([row]),26,type);
      for(const replacement of [null,{layerId:3}]){
        const clean=makeBaseBoard([row,rec(type,'bad',replacement)]);
        assert.equal(JointReview.review(CONTRACT,BASE_NET,clean).exitCode,0);
      }
    }
  }
});

test('Incomplete copper ARC and VIA (missing width/diameter, non-positive size, missing coords, or missing layerId) exit 3 with line number', () => {
  const arcCases = [
    rec('ARC', 'a1', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, angle: 90 }),
    rec('ARC', 'a2', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, angle: 90, width: 8 }),
    rec('ARC', 'a3', { netName: '', startX: 610, startY: 90, endX: 610, endY: 310, angle: 90, width: 8 })
  ];
  for (const row of arcCases) {
    assertIndeterminateWithLine(makeBaseBoard([row]), 26, 'ARC');
  }

  const viaCases = [
    rec('VIA', 'v1', { netName: '', centerX: 610, viaDiameter: 20, holeDiameter: 10 }),
    rec('VIA', 'v2', { netName: '', centerX: 610, centerY: 200, holeDiameter: 10 }),
    rec('VIA', 'v3', { netName: '', centerX: 610, centerY: 200, viaDiameter: 0, holeDiameter: 10 }),
    rec('VIA', 'v4', { netName: 'BUS_A', centerX: 610, centerY: 200, viaDiameter: -8, holeDiameter: 10 }),
    rec('VIA', 'v5', { netName: '', centerX: 610, centerY: 200, viaDiameter: 20, startLayerId: 1, endLayerId: 1 })
  ];
  for (const row of viaCases) {
    assertIndeterminateWithLine(makeBaseBoard([row]), 26, 'VIA');
  }
});

test('Complete unnamed LINE, ARC, and VIA bridges still fail with exit 5', () => {
  const bridges = [
    // Complete unnamed LINE bridging BUS_A (y=100) and BUS_B (y=300)
    [rec('LINE', 'span', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, width: 8 })],
    // Complete unnamed ARC bridging BUS_A and BUS_B
    [rec('ARC', 'arcspan', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, angle: 90, width: 8 })],
    // Complete unnamed VIA bridging L1 BUS_A (y=100) to L1 BUS_B stub at (610, 114)
    [
      rec('LINE', 'b_spur', { netName: 'BUS_B', layerId: 1, startX: 610, startY: 300, endX: 610, endY: 114, width: 8 }),
      rec('VIA', 'v_bridge', { netName: '', centerX: 610, centerY: 107, viaDiameter: 20, holeDiameter: 10 })
    ]
  ];
  for (const rows of bridges) {
    const pcb = makeBaseBoard(rows);
    const ins = PinTrace.inspectFile(PinTrace.parse(pcb, 'bridge.epcb2'), 'bridge.epcb2');
    assert.equal(ins.exitCode, 5);
    assert.ok(ins.copper.shorts.length >= 1);
    const jointRes = JointReview.review(CONTRACT, BASE_NET, pcb);
    assert.equal(jointRes.exitCode, 5);
    assert.equal(jointRes.verdict, 'FAIL');
  }
});

test('Non-copper layers, tombstoned deletions, and moved-off-copper edits do not false-alarm (exit 0)', () => {
  const cleanVariants = [
    // Non-copper silkscreen (layer 3) and board outline (layer 11) incomplete LINE / ARC
    [
      rec('LINE', 'silk1', { netName: '', layerId: 3, startX: 610, startY: 90, endX: 610, endY: 310 }),
      rec('ARC', 'silk2', { netName: '', layerId: 11, startX: 610, startY: 90, endX: 610, endY: 310, angle: 90 })
    ],
    // Tombstoned incomplete LINE, ARC, and VIA
    [
      rec('LINE', 'del_l', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310 }),
      rec('LINE', 'del_l', null),
      rec('ARC', 'del_a', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310, angle: 90 }),
      rec('ARC', 'del_a', null),
      rec('VIA', 'del_v', { netName: '', centerX: 610, centerY: 200 }),
      rec('VIA', 'del_v', null)
    ],
    // Initially incomplete copper LINE later moved to valid non-copper silkscreen layer 3
    [
      rec('LINE', 'moved_l', { netName: '', layerId: 1, startX: 610, startY: 90, endX: 610, endY: 310 }),
      rec('LINE', 'moved_l', { netName: '', layerId: 3, startX: 610, startY: 90, endX: 610, endY: 310 })
    ]
  ];
  for (const rows of cleanVariants) {
    const pcb = makeBaseBoard(rows);
    const ins = PinTrace.inspectFile(PinTrace.parse(pcb, 'clean.epcb2'), 'clean.epcb2');
    assert.equal(ins.exitCode, 0);
    assert.deepEqual(ins.copper.unsupported, []);
    const jointRes = JointReview.review(CONTRACT, BASE_NET, pcb);
    assert.equal(jointRes.exitCode, 0);
    assert.equal(jointRes.verdict, 'PASS');
  }
});
