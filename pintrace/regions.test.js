'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parse, compare, exitCode } = require('./engine');
const copper = require('./copper');

const rec = (type, id, obj) => JSON.stringify({ type, id }) + '||' + JSON.stringify(obj) + '|';

function makeRegion(pathList, scale = 1, net = 'PWR', layer = 1) {
  const subpaths = copper.decodePathList(pathList, scale);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const sp of subpaths) {
    if (sp.bbox[0] < x0) x0 = sp.bbox[0];
    if (sp.bbox[1] < y0) y0 = sp.bbox[1];
    if (sp.bbox[2] > x1) x1 = sp.bbox[2];
    if (sp.bbox[3] > y1) y1 = sp.bbox[3];
  }
  return { kind: 'fill', layer, net, subpaths, bbox: [x0, y0, x1, y1], line: 1 };
}

function makeTwoPadBoard(extraRows, { pinANet = 'PWR', pinBNet = 'PWR', padAX = 100, padAY = 100, padBX = 300, padBY = 100, padBLayer = 1 } = {}) {
  const rows = [
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'FP_PAD' }),
    rec('PAD', 'p1', { num: '1', layerId: 1, centerX: 0, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 20, height: 20, radius: 0 } }),
    rec('DOCHEAD', '', { docType: 'PCB' }),
    rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', layerName: 'Top', use: true }),
    rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', layerName: 'Bottom', use: true }),
    rec('COMPONENT', 'c1', { layerId: 1, x: padAX, y: padAY, angle: 0 }),
    rec('ATTR', 'a1', { parentId: 'c1', key: 'Designator', value: 'U1' }),
    rec('ATTR', 'f1', { parentId: 'c1', key: 'Footprint', value: 'FP_PAD' }),
    rec('COMPONENT', 'c2', { layerId: padBLayer, x: padBX, y: padBY, angle: 0 }),
    rec('ATTR', 'a2', { parentId: 'c2', key: 'Designator', value: 'U2' }),
    rec('ATTR', 'f2', { parentId: 'c2', key: 'Footprint', value: 'FP_PAD' }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c1', '1', 'p1']), { padNet: pinANet }),
    rec('PAD_NET', JSON.stringify(['PAD_NET', 'c2', '1', 'p1']), { padNet: pinBNet }),
    ...extraRows
  ];
  return rows.join('\n');
}

test('regionsTouch handles exact polygon overlap, cross intersection, containment, and rejects bbox-only overlap', () => {
  // Overlapping polygons (vertices inside each other)
  const r1 = makeRegion([[0, 0, 'L', 100, 0, 100, 50, 0, 50, 0, 0]]);
  const r2 = makeRegion([[80, 20, 'L', 180, 20, 180, 80, 80, 80, 80, 20]]);
  assert.equal(copper.regionsTouch(r1, r2, 0.05), true);

  // Cross-shaped overlap where NO vertex of either rectangle lies inside the other
  const hBar = makeRegion([[0, 40, 'L', 100, 40, 100, 60, 0, 60, 0, 40]]);
  const vBar = makeRegion([[40, 0, 'L', 60, 0, 60, 100, 40, 100, 40, 0]]);
  assert.equal(copper.regionsTouch(hBar, vBar, 0.05), true);

  // Strict containment (small square fully inside large square, no crossing edges)
  const outer = makeRegion([[0, 0, 'L', 200, 0, 200, 200, 0, 200, 0, 0]]);
  const inner = makeRegion([[50, 50, 'L', 90, 50, 90, 90, 50, 90, 50, 50]]);
  assert.equal(copper.regionsTouch(outer, inner, 0.05), true);

  // Boundary abutment within tolerance vs separated beyond tolerance
  const adjTouch = makeRegion([[100.04, 0, 'L', 150, 0, 150, 50, 100.04, 50, 100.04, 0]]);
  const adjGap = makeRegion([[100.2, 0, 'L', 150, 0, 150, 50, 100.2, 50, 100.2, 0]]);
  assert.equal(copper.regionsTouch(r1, adjTouch, 0.05), true);
  assert.equal(copper.regionsTouch(r1, adjGap, 0.05), false);

  // Anti-bbox test 1: concave L-shape whose bbox completely encloses a disjoint square (gap = 20 mil)
  const lShape = makeRegion([[0, 0, 'L', 100, 0, 100, 20, 20, 20, 20, 100, 0, 100, 0, 0]]);
  const nestedDisjoint = makeRegion([[40, 40, 'L', 90, 40, 90, 90, 40, 90, 40, 40]]);
  assert.equal(copper.regionsTouch(lShape, nestedDisjoint, 0.05), false);

  // Anti-bbox test 2: region with rectangular hole containing a disjoint island strictly inside the hole
  const withHole = makeRegion([
    [0, 0, 'L', 200, 0, 200, 200, 0, 200, 0, 0],
    [40, 40, 'L', 160, 40, 160, 160, 40, 160, 40, 40]
  ]);
  const inHoleDisjoint = makeRegion([[60, 60, 'L', 140, 60, 140, 140, 60, 140, 60, 60]]);
  const inHoleTouchingRim = makeRegion([[60, 60, 'L', 160, 60, 160, 140, 60, 140, 60, 60]]);
  assert.equal(copper.regionsTouch(withHole, inHoleDisjoint, 0.05), false);
  assert.equal(copper.regionsTouch(withHole, inHoleTouchingRim, 0.05), true);

  // Anti-bbox test 3: annular circular region with circular hole vs inner disk (both argument orders)
  const annulus = makeRegion([['CIRCLE', 100, 100, 30], ['CIRCLE', 100, 100, 20]]);
  const innerDiskGap = makeRegion([['CIRCLE', 100, 100, 5]]);
  const innerDiskConcentricTangent = makeRegion([['CIRCLE', 100, 100, 20]]);
  const innerDiskEccentricTangent = makeRegion([['CIRCLE', 115, 100, 5]]);
  const solidDisk = makeRegion([['CIRCLE', 100, 100, 30]]);
  assert.equal(copper.regionsTouch(annulus, innerDiskGap, 0.05), false);
  assert.equal(copper.regionsTouch(innerDiskGap, annulus, 0.05), false);
  assert.equal(copper.regionsTouch(annulus, innerDiskConcentricTangent, 0.05), true);
  assert.equal(copper.regionsTouch(innerDiskConcentricTangent, annulus, 0.05), true);
  assert.equal(copper.regionsTouch(annulus, innerDiskEccentricTangent, 0.05), true);
  assert.equal(copper.regionsTouch(innerDiskEccentricTangent, annulus, 0.05), true);
  assert.equal(copper.regionsTouch(solidDisk, innerDiskGap, 0.05), true);
  assert.equal(copper.regionsTouch(innerDiskGap, solidDisk, 0.05), true);
});

test('segNearIsland detects segment body overlap/crossing with distant endpoints and respects holes', () => {
  const fill = makeRegion([[400, 50, 'L', 600, 50, 600, 150, 400, 150, 400, 50]]);
  // Wide bus (hw=60) running horizontally at y=0, endpoints 400 mil outside fill, edge dist = 50 < 60
  assert.equal(copper.segNearIsland(0, 0, 1000, 0, fill, 60.05), true);
  // Narrower bus (hw=40) along same centerline: edge dist = 50 > 40.05 -> no physical touch
  assert.equal(copper.segNearIsland(0, 0, 1000, 0, fill, 40.05), false);
  // Thin trace bisecting fill interior with both endpoints outside
  assert.equal(copper.segNearIsland(0, 100, 1000, 100, fill, 2.05), true);

  // Trace strictly inside a rectangular or circular hole with clearance must NOT touch
  const withHole = makeRegion([
    [0, 0, 'L', 200, 0, 200, 200, 0, 200, 0, 0],
    [40, 40, 'L', 160, 40, 160, 160, 40, 160, 40, 40]
  ]);
  assert.equal(copper.segNearIsland(70, 100, 130, 100, withHole, 5.05), false);
  assert.equal(copper.segNearIsland(70, 100, 160, 100, withHole, 5.05), true);

  const annulus = makeRegion([['CIRCLE', 100, 100, 80], ['CIRCLE', 100, 100, 50]]);
  assert.equal(copper.segNearIsland(85, 100, 115, 100, annulus, 5.05), false);
  assert.equal(copper.segNearIsland(85, 100, 155, 100, annulus, 5.05), true);
});

test('overlapping same-net POURED islands connect end-to-end and separate when pulled apart', () => {
  const connected = makeTwoPadBoard([
    rec('POUR', 'pr1', { layerId: 1, netName: 'PWR', name: 'P1', path: [[60, 60, 'L', 220, 60, 220, 140, 60, 140, 60, 60]] }),
    rec('POURED', JSON.stringify(['POURED', 'pr1']), {
      pourFill: [{ id: 'i1', fill: true, strokeWidth: 0, path: [[6, 6, 'L', 22, 6, 22, 14, 6, 14, 6, 6]] }]
    }),
    rec('POUR', 'pr2', { layerId: 1, netName: 'PWR', name: 'P2', path: [[190, 60, 'L', 340, 60, 340, 140, 190, 140, 190, 60]] }),
    rec('POURED', JSON.stringify(['POURED', 'pr2']), {
      pourFill: [{ id: 'i2', fill: true, strokeWidth: 0, path: [[19, 6, 'L', 34, 6, 34, 14, 19, 14, 19, 6]] }]
    })
  ]);
  const pConn = parse(connected, 'poured-overlap');
  assert.equal(pConn.layout.copper.summary.connectedNets, 1);
  assert.equal(pConn.layout.copper.summary.openNets, 0);

  // Pull second POURED island away by 10 mil (no copper contact) -> must report OPEN
  const gapped = connected.replace('[[19,6,"L",34,6,34,14,19,14,19,6]]', '[[23,6,"L",34,6,34,14,23,14,23,6]]');
  const diff = compare(connected, gapped);
  assert.equal(diff.evidence[1].copper.summary.openNets, 1);
  assert.equal(diff.copperDiff.newlyOpened.length, 1);
  assert.equal(exitCode(diff), 5);
});

test('overlapping same-net FILL polygons connect while disjoint overlapping-bbox fills stay OPEN', () => {
  const overlapBoard = makeTwoPadBoard([
    rec('FILL', 'f1', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[60, 60, 'L', 220, 60, 220, 140, 60, 140, 60, 60]] }),
    rec('FILL', 'f2', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[200, 60, 'L', 340, 60, 340, 140, 200, 140, 200, 60]] })
  ]);
  const pOk = parse(overlapBoard, 'fill-overlap');
  assert.equal(pOk.layout.copper.summary.connectedNets, 1);
  assert.equal(pOk.layout.copper.summary.openNets, 0);

  // L-shaped fill around (100,100) whose bbox covers (300,100), plus disjoint fill at (300,100): must stay OPEN
  const disjointBboxBoard = makeTwoPadBoard([
    rec('FILL', 'f1', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[60, 40, 'L', 340, 40, 340, 60, 140, 60, 140, 140, 60, 140, 60, 40]] }),
    rec('FILL', 'f2', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[280, 80, 'L', 320, 80, 320, 120, 280, 120, 280, 80]] })
  ]);
  const pOpen = parse(disjointBboxBoard, 'fill-disjoint-bbox');
  assert.equal(pOpen.layout.copper.summary.connectedNets, 0);
  assert.equal(pOpen.layout.copper.summary.openNets, 1);

  // Overlapping XY coordinates on DIFFERENT copper layers (L1 vs L2) without via must stay OPEN
  const diffLayerBoard = makeTwoPadBoard([
    rec('FILL', 'f1', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[60, 60, 'L', 220, 60, 220, 140, 60, 140, 60, 60]] }),
    rec('FILL', 'f2', { layerId: 2, netName: 'PWR', fillStyle: 'SOLID', path: [[200, 60, 'L', 340, 60, 340, 140, 200, 140, 200, 60]] })
  ], { padBLayer: 2 });
  assert.equal(parse(diffLayerBoard, 'fill-diff-layer').layout.copper.summary.openNets, 1);
});

test('wide bus LINE bridging two FILL islands via segment body connects only when copper physically overlaps', () => {
  const makeBusBoard = width => makeTwoPadBoard([
    rec('FILL', 'f1', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[80, 80, 'L', 140, 80, 140, 140, 80, 140, 80, 80]] }),
    rec('FILL', 'f2', { layerId: 1, netName: 'PWR', fillStyle: 'SOLID', path: [[260, 80, 'L', 320, 80, 320, 140, 260, 140, 260, 80]] }),
    // Horizontal bus at y=30 from x=-200 to x=600: both endpoints are far outside f1 and f2; centerline-to-fill edge dist = 50 mil
    rec('LINE', 'bus', { layerId: 1, netName: 'PWR', startX: -200, startY: 30, endX: 600, endY: 30, width })
  ]);

  // width=120 -> hw=60 > 50 -> 10 mil copper overlap with both fills -> CONNECTED
  const wide = parse(makeBusBoard(120), 'wide-bus');
  assert.equal(wide.layout.copper.summary.connectedNets, 1);
  assert.equal(wide.layout.copper.summary.openNets, 0);

  // width=80 -> hw=40 < 50 -> 10 mil physical gap -> OPEN
  const narrow = parse(makeBusBoard(80), 'narrow-bus');
  assert.equal(narrow.layout.copper.summary.connectedNets, 0);
  assert.equal(narrow.layout.copper.summary.openNets, 1);
});

test('short live copper stub overlapping a foreign-net trace or via is never filtered out', () => {
  const base = makeTwoPadBoard([
    rec('LINE', 'main', { layerId: 1, netName: 'PWR', startX: 100, startY: 100, endX: 300, endY: 100, width: 10 }),
    rec('VIA', 'v1', { centerX: 200, centerY: 100, viaDiameter: 18, holeDiameter: 10, viaType: 'NORMAL', netName: 'PWR' })
  ]);
  const withStub = makeTwoPadBoard([
    rec('LINE', 'main', { layerId: 1, netName: 'PWR', startX: 100, startY: 100, endX: 300, endY: 100, width: 10 }),
    rec('VIA', 'v1', { centerX: 200, centerY: 100, viaDiameter: 18, holeDiameter: 10, viaType: 'NORMAL', netName: 'PWR' }),
    // Live 0.1 mil x 4 mil foreign-net stub directly on top of the trace/via
    rec('LINE', 'stub', { layerId: 1, netName: 'SIG_OTHER', startX: 200.1, startY: 100, endX: 200, endY: 100, width: 4 })
  ]);
  const r = compare(base, withStub);
  assert.equal(r.evidence[0].copper.summary.foreignShorts, 0);
  assert.ok(r.evidence[1].copper.summary.foreignShorts >= 1);
  assert.ok(r.copperDiff.newShorts.length >= 1);
  assert.equal(exitCode(r), 5);
});
