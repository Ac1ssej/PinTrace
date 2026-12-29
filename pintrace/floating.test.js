'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse, compare, exitCode, inspectFile } = require('./engine');
const { freezeContract, verifyContract, verificationExitCode } = require('./chain');

const rec = (type, id, obj) => JSON.stringify({ type, id }) + '||' + JSON.stringify(obj) + '|';

function makePairBoard(extraRows = [], { netBLayer = 1, includeNcPad = false } = {}) {
  const rows = [
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'FP' }),
    rec('PAD', 'p1', { num: '1', layerId: 1, centerX: 0, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 10, height: 10, radius: 0 } }),
    rec('DOCHEAD', '', { docType: 'PCB' }),
    rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', layerName: 'Top', use: true }),
    rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', layerName: 'Bottom', use: true }),
    // Net A (LAN1_TX1+) on Layer 1 at y = 100
    rec('COMPONENT', 'cA1', { layerId: 1, x: 100, y: 100, angle: 0 }),
    rec('ATTR', 'dA1', { parentId: 'cA1', key: 'Designator', value: 'J1' }),
    rec('ATTR', 'fA1', { parentId: 'cA1', key: 'Footprint', value: 'FP' }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'cA1', '1', 'p1']), { padNet: 'LAN1_TX1+' }),
    rec('COMPONENT', 'cA2', { layerId: 1, x: 300, y: 100, angle: 0 }),
    rec('ATTR', 'dA2', { parentId: 'cA2', key: 'Designator', value: 'U1' }),
    rec('ATTR', 'fA2', { parentId: 'cA2', key: 'Footprint', value: 'FP' }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'cA2', '1', 'p1']), { padNet: 'LAN1_TX1+' }),
    rec('LINE', 'tA', { netName: 'LAN1_TX1+', layerId: 1, startX: 100, startY: 100, endX: 300, endY: 100, width: 4.2 }),
    // Net B (LAN1_TX1-) on netBLayer at y = 114.2 (14.2 mil spacing, matching H610 LAN1_TX1+/-)
    rec('COMPONENT', 'cB1', { layerId: netBLayer, x: 100, y: 114.2, angle: 0 }),
    rec('ATTR', 'dB1', { parentId: 'cB1', key: 'Designator', value: 'J2' }),
    rec('ATTR', 'fB1', { parentId: 'cB1', key: 'Footprint', value: 'FP' }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'cB1', '1', 'p1']), { padNet: 'LAN1_TX1-' }),
    rec('COMPONENT', 'cB2', { layerId: netBLayer, x: 300, y: 114.2, angle: 0 }),
    rec('ATTR', 'dB2', { parentId: 'cB2', key: 'Designator', value: 'U2' }),
    rec('ATTR', 'fB2', { parentId: 'cB2', key: 'Footprint', value: 'FP' }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'cB2', '1', 'p1']), { padNet: 'LAN1_TX1-' }),
    rec('LINE', 'tB', { netName: 'LAN1_TX1-', layerId: netBLayer, startX: 100, startY: 114.2, endX: 300, endY: 114.2, width: 4.2 })
  ];
  if (includeNcPad) {
    rows.push(
      rec('COMPONENT', 'cNC', { layerId: 1, x: 200, y: 70, angle: 0 }),
      rec('ATTR', 'dNC', { parentId: 'cNC', key: 'Designator', value: 'TP1' }),
      rec('ATTR', 'fNC', { parentId: 'cNC', key: 'Footprint', value: 'FP' }),
      rec('PAD_NET', JSON.stringify(['PAD_NET', 'cNC', '1', 'p1']), { padNet: '' })
    );
  }
  rows.push(...extraRows);
  return rows.join('\n');
}

test('single unnamed FILL, LINE, VIA, or POURED island bridging two named nets fails with exit 5 and preserves source lines/kinds/nets', () => {
  const baseText = makePairBoard();
  const baseParsed = parse(baseText, 'base');
  const contract = freezeContract(baseParsed, { targets: 'LAN1_TX1+', requireCopper: true });
  assert.equal(inspectFile(baseParsed, 'base').exitCode, 0);
  assert.equal(verifyContract(contract, baseParsed).verdict, 'PASS');

  const bridges = [
    ['fill', rec('FILL', 'bf1', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[197, 98, 'L', 203, 98, 203, 117, 197, 117, 197, 98]] })],
    ['line', rec('LINE', 'bl1', { netName: '', layerId: 1, startX: 200, startY: 98, endX: 200, endY: 117, width: 6 })],
    ['via', rec('VIA', 'bv1', { netName: '', centerX: 200, centerY: 107.1, viaDiameter: 16, holeDiameter: 8, viaType: 'NORMAL' })],
    ['poured', [
      rec('POUR', 'bp1', { netName: '', layerId: 1, name: 'FREE_POUR', path: [[197, 98, 'L', 203, 98, 203, 117, 197, 117, 197, 98]] }),
      rec('POURED', JSON.stringify(['POURED', 'bp1']), {
        pourFill: [{ id: 'pf1', fill: true, strokeWidth: 0, path: [[19.7, 9.8, 'L', 20.3, 9.8, 20.3, 11.7, 19.7, 11.7, 19.7, 9.8]] }]
      })
    ].join('\n')]
  ];

  for (const [kind, extra] of bridges) {
    const nextText = makePairBoard([extra]);
    const nextLines = nextText.split('\n');
    const bridgeLine = nextLines.length; // last record line
    const nextParsed = parse(nextText, 'free-' + kind);
    const diff = compare(baseText, nextText, { intent: '保护网络 LAN1_TX1+，要求物理铜连通' });
    const ver = verifyContract(contract, nextParsed);

    assert.equal(exitCode(diff), 5, kind + ' diff must return exit 5');
    assert.equal(inspectFile(nextParsed, 'free-' + kind).exitCode, 5, kind + ' inspect must return exit 5');
    assert.equal(verificationExitCode(ver), 5, kind + ' verify must return exit 5');
    assert.equal(diff.copperDiff.newShorts.length, 1, kind + ' must report 1 new short');

    const sh = diff.copperDiff.newShorts[0];
    assert.deepEqual(sh.nets, ['LAN1_TX1+', 'LAN1_TX1-']);
    assert.equal(sh.floating, true);
    assert.ok(sh.lines.includes(bridgeLine), kind + ' short lines must include floating source line');
    assert.ok(sh.bridge.lines.includes(bridgeLine), kind + ' bridge.lines must include floating source line');
    assert.ok(sh.bridge.kinds.includes(kind), kind + ' bridge.kinds must record primitive kind');
    assert.ok(sh.kinds.includes('floating:' + kind), kind + ' short kinds must tag floating primitive');
  }
});

test('controls: isolated, other-layer, single-net, and two disjoint unnamed objects never false-fire', () => {
  const baseText = makePairBoard();
  const baseParsed = parse(baseText, 'base');
  const contract = freezeContract(baseParsed, { targets: 'LAN1_TX1+', requireCopper: true });

  const controls = [
    // 1. Far-away unnamed FILL, LINE, VIA
    ['far-away', [
      rec('FILL', 'far_f', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[500, 500, 'L', 520, 500, 520, 520, 500, 520, 500, 500]] }),
      rec('LINE', 'far_l', { netName: '', layerId: 1, startX: 600, startY: 500, endX: 620, endY: 500, width: 6 }),
      rec('VIA', 'far_v', { netName: '', centerX: 700, centerY: 500, viaDiameter: 16, holeDiameter: 8 })
    ]],
    // 2. Other-layer (L2) unnamed FILL and LINE directly beneath L1 traces (no via)
    ['other-layer', [
      rec('FILL', 'bot_f', { netName: '', layerId: 2, fillStyle: 'SOLID', path: [[197, 98, 'L', 203, 98, 203, 117, 197, 117, 197, 98]] }),
      rec('LINE', 'bot_l', { netName: '', layerId: 2, startX: 220, startY: 98, endX: 220, endY: 117, width: 6 })
    ]],
    // 3. Single-net contact only (unnamed FILL touching LAN1_TX1+ only, stopping 8 mil before LAN1_TX1-)
    ['single-net-fill', [
      rec('FILL', 'one_f', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[197, 96, 'L', 203, 96, 203, 104, 197, 104, 197, 96]] })
    ]],
    // 4. Two DISJOINT unnamed objects: one touches LAN1_TX1+ only, another touches LAN1_TX1- only (must NOT share empty net!)
    ['two-disjoint-unnamed', [
      rec('FILL', 'uA', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[197, 96, 'L', 203, 96, 203, 103, 197, 103, 197, 96]] }),
      rec('FILL', 'uB', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[197, 111, 'L', 203, 111, 203, 118, 197, 118, 197, 111]] }),
      rec('LINE', 'lA', { netName: '', layerId: 1, startX: 230, startY: 96, endX: 230, endY: 102, width: 4 }),
      rec('LINE', 'lB', { netName: '', layerId: 1, startX: 230, startY: 112, endX: 230, endY: 118, width: 4 })
    ]]
  ];

  for (const [label, extra] of controls) {
    const nextText = makePairBoard(extra);
    const nextParsed = parse(nextText, label);
    const diff = compare(baseText, nextText, { intent: '保护网络 LAN1_TX1+，要求物理铜连通' });
    assert.equal(exitCode(diff), 0, label + ' must pass with exit 0');
    assert.equal(inspectFile(nextParsed, label).exitCode, 0, label + ' inspect must be 0');
    assert.equal(verifyContract(contract, nextParsed).verdict, 'PASS', label + ' verify must PASS');
    assert.equal(nextParsed.layout.copper.shorts.length, 0, label + ' must have 0 shorts');
  }
});

test('multi-hop same-layer and multi-layer floating copper chains detect cross-net bridge and clear when broken', () => {
  // A. Same-layer 3-piece chain: LINE_free1 -> FILL_free -> LINE_free2 bridging LAN1_TX1+ to LAN1_TX1-
  const baseL1 = makePairBoard();
  const chainL1 = makePairBoard([
    rec('LINE', 'hop1', { netName: '', layerId: 1, startX: 200, startY: 99, endX: 200, endY: 105, width: 4 }),
    rec('FILL', 'hop2', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[195, 104, 'L', 225, 104, 225, 110, 195, 110, 195, 104]] }),
    rec('LINE', 'hop3', { netName: '', layerId: 1, startX: 220, startY: 109, endX: 220, endY: 115, width: 4 })
  ]);
  const rChain = compare(baseL1, chainL1);
  assert.equal(exitCode(rChain), 5);
  assert.equal(rChain.copperDiff.newShorts.length, 1);
  const sh1 = rChain.copperDiff.newShorts[0];
  assert.deepEqual(sh1.nets, ['LAN1_TX1+', 'LAN1_TX1-']);
  assert.equal(sh1.bridge.lines.length, 3);
  assert.deepEqual(sh1.bridge.kinds, ['fill', 'line']);

  // Break the middle link (gap 1 mil between hop2 and hop3) -> 0 shorts!
  const brokenL1 = makePairBoard([
    rec('LINE', 'hop1', { netName: '', layerId: 1, startX: 200, startY: 99, endX: 200, endY: 105, width: 4 }),
    rec('FILL', 'hop2', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[195, 104, 'L', 216, 104, 216, 110, 195, 110, 195, 104]] }),
    rec('LINE', 'hop3', { netName: '', layerId: 1, startX: 220, startY: 109, endX: 220, endY: 115, width: 4 })
  ]);
  assert.equal(exitCode(compare(baseL1, brokenL1)), 0);

  // B. Multi-layer 3-piece chain: L1 LINE_free -> VIA_free -> L2 FILL_free bridging L1 LAN1_TX1+ to L2 LAN1_TX1-
  const baseML = makePairBoard([], { netBLayer: 2 });
  const chainML = makePairBoard([
    rec('LINE', 'ml1', { netName: '', layerId: 1, startX: 200, startY: 100, endX: 200, endY: 130, width: 6 }),
    rec('VIA', 'ml2', { netName: '', centerX: 200, centerY: 130, viaDiameter: 16, holeDiameter: 8 }),
    rec('FILL', 'ml3', { netName: '', layerId: 2, fillStyle: 'SOLID', path: [[195, 112, 'L', 205, 112, 205, 134, 195, 134, 195, 112]] })
  ], { netBLayer: 2 });
  const rML = compare(baseML, chainML);
  assert.equal(exitCode(rML), 5);
  assert.deepEqual(rML.copperDiff.newShorts[0].nets, ['LAN1_TX1+', 'LAN1_TX1-']);
  assert.deepEqual(rML.copperDiff.newShorts[0].bridge.layers, [1, 2]);
  assert.deepEqual(rML.copperDiff.newShorts[0].bridge.kinds, ['fill', 'line', 'via']);

  // Remove the floating VIA -> L1 line and L2 fill no longer connect -> exit 0!
  const noViaML = makePairBoard([
    rec('LINE', 'ml1', { netName: '', layerId: 1, startX: 200, startY: 100, endX: 200, endY: 130, width: 6 }),
    rec('FILL', 'ml3', { netName: '', layerId: 2, fillStyle: 'SOLID', path: [[195, 112, 'L', 205, 112, 205, 134, 195, 134, 195, 112]] })
  ], { netBLayer: 2 });
  assert.equal(exitCode(compare(baseML, noViaML)), 0);
});

test('floating copper bridging a named net to an unconnected NC pad fails with exit 5 while isolated NC-only tab passes', () => {
  const baseText = makePairBoard([], { includeNcPad: true });
  // Isolated floating fill touching ONLY NC pad TP1-1 (y=70, no named net) -> 0
  const ncOnly = makePairBoard([
    rec('FILL', 'nc_tab', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[196, 66, 'L', 204, 66, 204, 74, 196, 74, 196, 66]] })
  ], { includeNcPad: true });
  assert.equal(exitCode(compare(baseText, ncOnly)), 0);

  // Floating fill bridging LAN1_TX1+ (y=100) to NC pad TP1-1 (y=70) -> exit 5 with conflict + short
  const ncBridged = makePairBoard([
    rec('FILL', 'nc_bridge', { netName: '', layerId: 1, fillStyle: 'SOLID', path: [[197, 68, 'L', 203, 68, 203, 102, 197, 102, 197, 68]] })
  ], { includeNcPad: true });
  const r = compare(baseText, ncBridged);
  assert.equal(exitCode(r), 5);
  assert.ok(r.evidence[1].conflicts.some(c => c.pin === 'TP1-1'));
  assert.ok(r.copperDiff.newShorts.some(s => s.nets.includes('LAN1_TX1+') && s.nets.includes('NC:TP1-1') && s.floating));
});
