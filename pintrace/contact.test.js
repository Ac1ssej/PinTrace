'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse, compare, exitCode, inspectFile } = require('./engine');
const { freezeContract, verifyContract, verificationExitCode } = require('./chain');
const copper = require('./copper');

const rec = (type, id, obj) => JSON.stringify({ type, id }) + '||' + JSON.stringify(obj) + '|';

function makeBoard(pads, extraRows = [], fpDefs = null) {
  const rows = [];
  const fps = fpDefs || [
    { uuid: 'FP_SQ', pads: [{ id: 'p1', num: '1', layerId: 1, centerX: 0, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 20, height: 20, radius: 0 } }] }
  ];
  for (const fp of fps) {
    rows.push(rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: fp.uuid }));
    for (const p of fp.pads) {
      const { id, ...body } = p;
      rows.push(rec('PAD', id, body));
    }
  }
  rows.push(rec('DOCHEAD', '', { docType: 'PCB' }));
  rows.push(rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', layerName: 'Top', use: true }));
  rows.push(rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', layerName: 'Bottom', use: true }));
  for (const c of pads) {
    rows.push(rec('COMPONENT', c.id, { layerId: c.layer || 1, x: c.x, y: c.y, angle: c.angle || 0 }));
    rows.push(rec('ATTR', 'd_' + c.id, { parentId: c.id, key: 'Designator', value: c.ref }));
    rows.push(rec('ATTR', 'f_' + c.id, { parentId: c.id, key: 'Footprint', value: c.fp || 'FP_SQ' }));
    for (const pin of c.pins) {
      rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', c.id, pin.num, pin.localId || 'p1']), { padNet: pin.net }));
    }
  }
  rows.push(...extraRows);
  return rows.join('\n');
}

test('direct pad contact with a foreign or unassigned pad is caught on a common layer only',()=>{
  function pair(net,x,layer=1) {
    return makeBoard([
      {id:'a',ref:'J1',x:100,y:100,pins:[{num:'1',net:'+5V'}]},
      {id:'b',ref:'U1',x,y:100,layer,pins:[{num:'1',net}]}
    ]);
  }
  for (const net of ['GND','']) {
    const base=pair(net,121);
    const r=compare(base,pair(net,118),{intent:'保护 J1'});
    assert.equal(exitCode(r),5);
    assert.ok(r.verification.violations.some(v=>v.code==='FOREIGN_COPPER_SHORT' && v.layer===1));
    assert.equal(exitCode(compare(base,pair(net,120.2),{intent:'保护 J1'})),0);
    assert.equal(exitCode(compare(base,pair(net,118,2),{intent:'保护 J1'})),0);
  }
});

test('empty-net (NC) pad touched by named LINE, VIA, or FILL fails with exit 5 and locatable evidence while non-contact/other-layer controls pass', () => {
  const baseRows = [
    rec('LINE', 'pwr_main', { netName: '+5V', layerId: 1, startX: 100, startY: 100, endX: 300, endY: 100, width: 8 })
  ];
  const comps = [
    { id: 'c1', ref: 'USB1', x: 100, y: 100, pins: [{ num: '1', net: '+5V' }] },
    { id: 'c2', ref: 'U1', x: 300, y: 100, pins: [{ num: '1', net: '+5V' }] },
    { id: 'c3', ref: 'NC1', x: 100, y: 140, pins: [{ num: '1', net: '' }] }
  ];
  const baseText = makeBoard(comps, baseRows);
  const baseParsed = parse(baseText, 'nc-base');
  assert.equal(inspectFile(baseParsed, 'nc-base').exitCode, 0);
  const contractAll = freezeContract(baseParsed, { targets: 'USB1,NC1', requireCopper: true });
  const contractNcOnly = freezeContract(baseParsed, { targets: 'NC1', requireCopper: true });
  assert.equal(verifyContract(contractAll, baseParsed).verdict, 'PASS');

  // Control 1: +5V spur stopping short of NC1-1 (y=140, pad bottom at 130; line ends at 120, hw=4 -> top at 124 -> 6 mil gap)
  const nonContactText = makeBoard(comps, [
    ...baseRows,
    rec('LINE', 'spur_safe', { netName: '+5V', layerId: 1, startX: 100, startY: 100, endX: 100, endY: 120, width: 8 })
  ]);
  const rSafe = compare(baseText, nonContactText, { intent: '保护 USB1，要求物理铜连通' });
  assert.equal(exitCode(rSafe), 0);
  assert.equal(inspectFile(parse(nonContactText, 'safe'), 'safe').exitCode, 0);

  // Control 2: +5V line on layer 2 passing directly under L1 SMD pad NC1-1 (different layer, no via)
  const otherLayerText = makeBoard(comps, [
    ...baseRows,
    rec('LINE', 'bot_ok', { netName: '+5V', layerId: 2, startX: 80, startY: 140, endX: 120, endY: 140, width: 8 })
  ]);
  assert.equal(exitCode(compare(baseText, otherLayerText)), 0);
  assert.equal(inspectFile(parse(otherLayerText, 'other-layer'), 'other-layer').exitCode, 0);

  // Fault 1: +5V LINE reaching NC1-1 center
  const lineTouchText = makeBoard(comps, [
    ...baseRows,
    rec('LINE', 'spur_bad', { netName: '+5V', layerId: 1, startX: 100, startY: 100, endX: 100, endY: 140, width: 8 })
  ]);
  const lineTouchParsed = parse(lineTouchText, 'nc-line');
  const rLine = compare(baseText, lineTouchText);
  assert.equal(exitCode(rLine), 5);
  assert.equal(inspectFile(lineTouchParsed, 'nc-line').exitCode, 5);
  assert.equal(lineTouchParsed.layout.copper.conflicts.length, 1);
  assert.equal(lineTouchParsed.layout.copper.conflicts[0].pin, 'NC1-1');
  assert.equal(lineTouchParsed.layout.copper.conflicts[0].layer, 1);
  assert.equal(lineTouchParsed.layout.copper.conflicts[0].copperHits[0].net, '+5V');
  assert.ok(lineTouchParsed.layout.copper.shorts.some(s => s.nets.includes('+5V') && s.nets.includes('NC:NC1-1')));
  for (const ct of [contractAll, contractNcOnly]) {
    const v = verifyContract(ct, lineTouchParsed);
    assert.equal(v.verdict, 'FAIL');
    assert.equal(verificationExitCode(v), 5);
    assert.ok(v.violations.some(x => x.code === 'PAD_COPPER_CONFLICT' && x.pin === 'NC1-1'));
  }

  // Fault 2: +5V VIA placed inside NC1-1
  const viaTouchText = makeBoard(comps, [
    ...baseRows,
    rec('VIA', 'v_bad', { netName: '+5V', centerX: 100, centerY: 140, viaDiameter: 16, holeDiameter: 8 })
  ]);
  assert.equal(exitCode(compare(baseText, viaTouchText)), 5);
  assert.equal(parse(viaTouchText, 'nc-via').layout.copper.conflicts[0].pin, 'NC1-1');

  // Fault 3: +5V solid FILL overlapping NC1-1
  const fillTouchText = makeBoard(comps, [
    ...baseRows,
    rec('FILL', 'f_bad', { netName: '+5V', layerId: 1, fillStyle: 'SOLID', path: [[95, 135, 'L', 125, 135, 125, 145, 95, 145, 95, 135]] })
  ]);
  assert.equal(exitCode(compare(baseText, fillTouchText)), 5);
  assert.equal(parse(fillTouchText, 'nc-fill').layout.copper.conflicts[0].pin, 'NC1-1');
});

test('padPadDist uses exact geometry for long-narrow RECT, rotated RECT, OVAL, rounded-RECT, ELLIPSE, and POLYGON pads (never boundR)', () => {
  const rectPad = (x, y, w, h, angle = 0, radius = 0) => {
    const rad = angle * Math.PI / 180;
    return { x, y, shape: { padType: 'RECT', width: w, height: h, hx: w / 2, hy: h / 2, radius, angle, cos: Math.cos(rad), sin: Math.sin(rad), boundR: Math.hypot(w / 2, h / 2) } };
  };
  const ovalPad = (x, y, w, h, angle = 0) => {
    const rad = angle * Math.PI / 180;
    return { x, y, shape: { padType: 'OVAL', width: w, height: h, hx: w / 2, hy: h / 2, radius: 0, angle, cos: Math.cos(rad), sin: Math.sin(rad), boundR: Math.hypot(w / 2, h / 2) } };
  };

  // Judge padgap case: two 60x10 RECT pads at (100,100) and (100,120) -> 10 mil gap (boundR = 30.41 mil!)
  assert.ok(Math.abs(copper.padPadDist(rectPad(100, 100, 60, 10), rectPad(100, 120, 60, 10)) - 10) < 1e-6);

  // Rotated 45 deg parallel 60x10 RECT pads separated by 12 mil along normal -> 2 mil edge gap
  const shift = 12 / Math.SQRT2;
  const rA = rectPad(0, 0, 60, 10, 45);
  const rB = rectPad(-shift, shift, 60, 10, 45);
  assert.ok(Math.abs(copper.padPadDist(rA, rB) - 2) < 1e-5);
  const shiftTouch = 10 / Math.SQRT2;
  assert.ok(copper.padPadDist(rA, rectPad(-shiftTouch, shiftTouch, 60, 10, 45)) <= 1e-5);

  // Long-narrow OVAL (stadium) pads 60x10 at 30 deg separated by 12 mil along normal -> 2 mil gap
  const rad30 = 30 * Math.PI / 180;
  const oA = ovalPad(0, 0, 60, 10, 30);
  const oB = ovalPad(-12 * Math.sin(rad30), 12 * Math.cos(rad30), 60, 10, 30);
  assert.ok(Math.abs(copper.padPadDist(oA, oB) - 2) < 1e-5);

  // End-to-end padgap bridge deletion & restoration (both 0 deg and 45 deg rotated long pads + OVAL pads)
  for (const [label, padType, angle] of [['rect-0', 'RECT', 0], ['rect-45', 'RECT', 45], ['oval-0', 'OVAL', 0]]) {
    const fps = [{ uuid: 'FP_LONG', pads: [{ id: 'p1', num: '1', layerId: 1, centerX: 0, centerY: 0, padAngle: 0, defaultPad: { padType, width: 60, height: 10, radius: 0 } }] }];
    const rad = angle * Math.PI / 180;
    const ux = Math.cos(rad), uy = Math.sin(rad); // along long axis
    const nx = -uy, ny = ux;                      // along short-axis normal
    const p2x = 100 + 20 * nx, p2y = 100 + 20 * ny;
    const e1x = 100 - 65 * ux, e1y = 100 - 65 * uy;
    const e2x = p2x - 65 * ux, e2y = p2y - 65 * uy;
    const comps = [
      { id: 'c1', ref: 'J1', x: 100, y: 100, angle, fp: 'FP_LONG', pins: [{ num: '1', net: 'TX' }] },
      { id: 'c2', ref: 'U1', x: p2x, y: p2y, angle, fp: 'FP_LONG', pins: [{ num: '1', net: 'TX' }] }
    ];
    const stubs = [
      rec('LINE', 'a', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: e1x, endY: e1y, width: 8 }),
      rec('LINE', 'b', { netName: 'TX', layerId: 1, startX: p2x, startY: p2y, endX: e2x, endY: e2y, width: 8 })
    ];
    const bridged = makeBoard(comps, [...stubs, rec('LINE', 'link', { netName: 'TX', layerId: 1, startX: e1x, startY: e1y, endX: e2x, endY: e2y, width: 8 })], fps);
    const broken = makeBoard(comps, stubs, fps);
    assert.equal(parse(bridged, label + '-ok').layout.copper.summary.openNets, 0);
    const diff = compare(bridged, broken);
    assert.equal(exitCode(diff), 5, label + ' must report OPEN (exit 5) when bridge removed');
    assert.equal(diff.evidence[1].copper.opens.length, 1);
    assert.equal(diff.evidence[1].copper.opens[0].islandCount, 2);
    // Restoring the bridge passes
    assert.equal(exitCode(compare(bridged, bridged)), 0);
  }
});

test('0.5 mil trace-to-FILL and via/pad-to-FILL gaps report OPEN while actual contact connects', () => {
  const comps = [
    { id: 'c1', ref: 'J1', x: 100, y: 100, pins: [{ num: '1', net: 'TX' }] },
    { id: 'c2', ref: 'U1', x: 300, y: 100, pins: [{ num: '1', net: 'TX' }] }
  ];
  const fillRow = rec('FILL', 'f', { layerId: 1, netName: 'TX', fillStyle: 'SOLID', path: [[200, 85, 'L', 320, 85, 320, 120, 200, 120, 200, 85]] });

  // Judge nearfill case: 8 mil trace (hw=4) stops at x=195.5 -> edge at 199.5, fill at 200 -> 0.5 mil gap!
  const connected = makeBoard(comps, [rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 210, endY: 100, width: 8 }), fillRow]);
  const gap05 = makeBoard(comps, [rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 195.5, endY: 100, width: 8 }), fillRow]);
  const gap02 = makeBoard(comps, [rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 195.8, endY: 100, width: 8 }), fillRow]);
  const touch004 = makeBoard(comps, [rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 195.96, endY: 100, width: 8 }), fillRow]);

  assert.equal(parse(connected, 'conn').layout.copper.summary.openNets, 0);
  assert.equal(exitCode(compare(connected, gap05)), 5);
  assert.equal(exitCode(compare(connected, gap02)), 5);
  assert.equal(exitCode(compare(connected, touch004)), 0);

  // Same for VIA stopping 0.3 mil short of FILL (via r=8 at x=191.7 -> edge 199.7, gap 0.3 mil) vs touching at x=192
  const viaGap = makeBoard(comps, [
    rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 191.7, endY: 100, width: 8 }),
    rec('VIA', 'v', { netName: 'TX', centerX: 191.7, centerY: 100, viaDiameter: 16, holeDiameter: 8 }),
    fillRow
  ]);
  const viaTouch = makeBoard(comps, [
    rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 192, endY: 100, width: 8 }),
    rec('VIA', 'v', { netName: 'TX', centerX: 192, centerY: 100, viaDiameter: 16, holeDiameter: 8 }),
    fillRow
  ]);
  assert.equal(parse(viaGap, 'via-gap').layout.copper.summary.openNets, 1);
  assert.equal(parse(viaTouch, 'via-touch').layout.copper.summary.openNets, 0);
});

test('foreign solid FILL crossing same-layer LINE or VIA reports FOREIGN_COPPER_SHORT (exit 5), while non-contact, other-layer, and hole controls pass', () => {
  const comps = [
    { id: 'c1', ref: 'J1', x: 100, y: 100, pins: [{ num: '1', net: 'TX' }] },
    { id: 'c2', ref: 'U1', x: 300, y: 100, pins: [{ num: '1', net: 'TX' }] },
    { id: 'c3', ref: 'J2', x: 200, y: 25, pins: [{ num: '1', net: 'GND' }] },
    { id: 'c4', ref: 'U2', x: 200, y: 50, pins: [{ num: '1', net: 'GND' }] }
  ];
  const txLine = rec('LINE', 'tx', { netName: 'TX', layerId: 1, startX: 100, startY: 100, endX: 300, endY: 100, width: 8 });
  const safeFill = rec('FILL', 'g', { netName: 'GND', layerId: 1, fillStyle: 'SOLID', path: [[180, 15, 'L', 220, 15, 220, 60, 180, 60, 180, 15]] });
  const crossFill = rec('FILL', 'g', { netName: 'GND', layerId: 1, fillStyle: 'SOLID', path: [[180, 15, 'L', 220, 15, 220, 120, 180, 120, 180, 15]] });
  const botFill = rec('FILL', 'g_bot', { netName: 'GND', layerId: 2, fillStyle: 'SOLID', path: [[180, 15, 'L', 220, 15, 220, 120, 180, 120, 180, 15]] });

  const base = makeBoard(comps, [txLine, safeFill]);
  const crossed = makeBoard(comps, [txLine, crossFill]);
  const otherLayer = makeBoard(comps, [txLine, safeFill, botFill]);

  assert.equal(inspectFile(parse(base, 'base'), 'base').exitCode, 0);
  // Same-layer crossing FILL -> exit 5, FOREIGN_COPPER_SHORT between GND and TX
  const rCross = compare(base, crossed, { intent: '保护 J1，要求物理铜连通' });
  assert.equal(exitCode(rCross), 5);
  assert.equal(rCross.copperDiff.newShorts.length, 1);
  assert.deepEqual(rCross.copperDiff.newShorts[0].nets, ['GND', 'TX']);
  assert.equal(rCross.verification.verdict, 'FAIL');
  assert.ok(rCross.verification.violations.some(v => v.code === 'FOREIGN_COPPER_SHORT'));

  // Other-layer FILL with no via -> control passes (exit 0)
  assert.equal(exitCode(compare(base, otherLayer)), 0);

  // Control: GND POURED copper split cleanly on both sides of TX (8 mil clearance) + foreign VIA inside a closed cutout hole -> exit 0
  const withCutoutPour = makeBoard(comps, [
    txLine,
    safeFill,
    rec('VIA', 'v_tx', { netName: 'TX', centerX: 200, centerY: 100, viaDiameter: 16, holeDiameter: 8 }),
    rec('POUR', 'pr_gnd', { layerId: 1, netName: 'GND', name: 'GND_TOP', path: [[150, 70, 'L', 250, 70, 250, 130, 150, 130, 150, 70]] }),
    rec('POURED', JSON.stringify(['POURED', 'pr_gnd']), {
      pourFill: [
        { id: 'top_isl', fill: true, strokeWidth: 0, path: [[15, 7, 'L', 25, 7, 25, 8.6, 15, 8.6, 15, 7]] },
        { id: 'bot_isl', fill: true, strokeWidth: 0, path: [[15, 11.4, 'L', 25, 11.4, 25, 13, 15, 13, 15, 11.4]] }
      ]
    }),
    // Layer 2 GND poured plane with a closed cutout hole around TX via at (200,100) (via r=8 -> hole [185..215, 85..115] -> 7 mil clearance)
    rec('POUR', 'pr_gnd2', { layerId: 2, netName: 'GND', name: 'GND_BOT', path: [[150, 50, 'L', 250, 50, 250, 150, 150, 150, 150, 50]] }),
    rec('POURED', JSON.stringify(['POURED', 'pr_gnd2']), {
      pourFill: [{
        id: 'bot_plane', fill: true, strokeWidth: 0,
        path: [
          [15, 5, 'L', 25, 5, 25, 15, 15, 15, 15, 5],
          [18.5, 8.5, 'L', 21.5, 8.5, 21.5, 11.5, 18.5, 11.5, 18.5, 8.5]
        ]
      }]
    })
  ]);
  assert.equal(exitCode(compare(base, withCutoutPour)), 0);
});
