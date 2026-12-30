'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PROJECT_NAME,
  PROJECT_FILE,
  SHEET_REL,
  BOARD_REL,
  STAGE_NAMES,
  stagePlan,
  expectedPins,
  readProjectDocs,
  checkNative,
  freezeFromBaseline,
  collect,
  replay
} = require('./second-live');
const record = require('./evidence/I2C-loop.json');
const { freezeContract, verifyContract, verificationExitCode } = require('./chain');
const { parse } = require('./engine');

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const rec = (type, id, body) => JSON.stringify({ type, id }) + '||' + JSON.stringify(body) + '|';

function makeNetText(key) {
  const nets = new Map();
  for (const [pin, name] of Object.entries(expectedPins(key))) {
    if (!nets.has(name)) nets.set(name, []);
    nets.get(name).push(pin);
  }
  return [...nets].map(([n, pins]) => ['(', n, ...pins, ')'].join('\n')).join('\n') + '\n';
}

function makeProjectIndex(docs) {
  return JSON.stringify({
    format: 'folder',
    version: '2.0',
    name: PROJECT_NAME,
    profile: {
      schematics: { [docs.schUuid]: { uuid: docs.schUuid, name: 'Schematic1' } },
      sheets: { [docs.pageUuid]: { uuid: docs.pageUuid, title: 'P1', schematic_uuid: docs.schUuid } },
      pcbs: { [docs.pcbUuid]: { uuid: docs.pcbUuid, title: 'PCB1' } }
    }
  }, null, 2) + '\n';
}

function makeSheetText(docs, version, tag) {
  return [
    rec('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: docs.pageUuid, editVersion: version }),
    rec('META', 'META', { title: 'P1', tag })
  ].join('\n') + '\n';
}

function makeBoardText(key, docs, version) {
  const plan = stagePlan(key);
  const pins = expectedPins(key);
  const rows = [
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'FP_CONN' }),
    rec('PAD', 'cp1', { num: '1', layerId: 12, centerX: 0, centerY: 0, padAngle: 0, hole: { holeType: 'ROUND', width: 20, height: 20 }, defaultPad: { padType: 'ELLIPSE', width: 40, height: 40 } }),
    rec('PAD', 'cp2', { num: '2', layerId: 12, centerX: 0, centerY: 156, padAngle: 0, hole: { holeType: 'ROUND', width: 20, height: 20 }, defaultPad: { padType: 'ELLIPSE', width: 40, height: 40 } }),
    rec('PAD', 'cp3', { num: '3', layerId: 12, centerX: 0, centerY: 312, padAngle: 0, hole: { holeType: 'ROUND', width: 20, height: 20 }, defaultPad: { padType: 'ELLIPSE', width: 40, height: 40 } }),
    rec('PAD', 'cp4', { num: '4', layerId: 12, centerX: 0, centerY: 468, padAngle: 0, hole: { holeType: 'ROUND', width: 20, height: 20 }, defaultPad: { padType: 'ELLIPSE', width: 40, height: 40 } }),
    rec('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'FP_RES' }),
    rec('PAD', 'rp1', { num: '1', layerId: 1, centerX: -30, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 24, height: 24, radius: 0 } }),
    rec('PAD', 'rp2', { num: '2', layerId: 1, centerX: 30, centerY: 0, padAngle: 0, defaultPad: { padType: 'RECT', width: 24, height: 24, radius: 0 } }),
    rec('DOCHEAD', '', { docType: 'PCB', uuid: docs.pcbUuid, editVersion: version }),
    rec('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', layerName: 'Top', use: true }),
    rec('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', layerName: 'Bottom', use: true })
  ];

  const addComp = (id, des, fp, x, y, padIds) => {
    rows.push(rec('COMPONENT', id, { layerId: 1, x, y, angle: 0 }));
    rows.push(rec('ATTR', id + '_d', { parentId: id, key: 'Designator', value: des }));
    rows.push(rec('ATTR', id + '_f', { parentId: id, key: 'Footprint', value: fp }));
    for (const [num, pid] of padIds) {
      rows.push(rec('PAD_NET', JSON.stringify(['PAD_NET', id, num, pid]), { padNet: pins[`${des}-${num}`] || '' }));
    }
  };

  const connPads = [['1', 'cp1'], ['2', 'cp2'], ['3', 'cp3'], ['4', 'cp4']];
  const resPads = [['1', 'rp1'], ['2', 'rp2']];
  addComp('cP1', 'P1', 'FP_CONN', 400, 366, connPads);
  addComp('cR1', 'R1', 'FP_RES', 1000, 366, resPads);
  addComp('cR2', 'R2', 'FP_RES', 1000, 522, resPads);
  addComp('cP2', 'P2', 'FP_CONN', 1600, 366, connPads);
  if (plan.hasTestPoint) addComp('cTP1', 'TP1', 'FP_RES', 700, 220, resPads);

  let lid = 0;
  const line = (netName, layerId, startX, startY, endX, endY) => {
    rows.push(rec('LINE', `l${++lid}`, { layerId, startX, startY, endX, endY, width: 10, netName }));
  };
  line('SDA_EXT', 1, 400, 366, 970, 366);
  line('SCL_EXT', 1, 400, 522, 970, 522);
  line('GND', 2, 400, 678, 1600, 678);
  if (plan.hasTestPoint) {
    line('SDA_EXT', 1, 670, 220, 670, 366);
  }
  if (plan.downstreamSwap) {
    line('SDA_MCU', 1, 1030, 366, 1300, 366);
    line('SDA_MCU', 1, 1300, 366, 1300, 522);
    line('SDA_MCU', 1, 1300, 522, 1600, 522);
    line('SCL_MCU', 1, 1030, 522, 1180, 522);
    rows.push(rec('VIA', 'v1', { centerX: 1180, centerY: 522, viaDiameter: 24, holeDiameter: 12, viaType: 'NORMAL', netName: 'SCL_MCU' }));
    line('SCL_MCU', 2, 1180, 522, 1180, 366);
    line('SCL_MCU', 2, 1180, 366, 1600, 366);
  } else {
    line('SDA_MCU', 1, 1030, 366, 1600, 366);
    line('SCL_MCU', 1, 1030, 522, 1600, 522);
  }
  return rows.join('\n') + '\n';
}

function buildBoundFixtureDir(root) {
  const docs = {
    schUuid: '1111aaaa2222bbbb',
    pageUuid: '3333cccc4444dddd',
    pcbUuid: '5555eeee6666ffff'
  };
  const version = '4.1.128';
  for (const key of STAGE_NAMES) {
    const plan = stagePlan(key);
    const stageDir = path.join(root, key);
    fs.mkdirSync(path.join(stageDir, 'sch', 'Schematic1'), { recursive: true });
    fs.mkdirSync(path.join(stageDir, 'pcb'), { recursive: true });

    const rawProject = makeProjectIndex(docs);
    const rawSheet = makeSheetText(docs, version, key);
    const rawBoard = makeBoardText(key, docs, version);
    const rawNet = makeNetText(key);

    fs.writeFileSync(path.join(stageDir, PROJECT_FILE), rawProject, 'utf8');
    fs.writeFileSync(path.join(stageDir, SHEET_REL), rawSheet, 'utf8');
    fs.writeFileSync(path.join(stageDir, BOARD_REL), rawBoard, 'utf8');
    fs.writeFileSync(path.join(root, key + '.net'), rawNet, 'utf8');

    const sortedPins = Object.fromEntries(Object.entries(expectedPins(key)).sort(([a], [b]) => a.localeCompare(b)));
    const nativeObj = {
      schema: 'pintrace.second-native/v1',
      stage: key,
      previous: plan.previous,
      version,
      docs,
      devices: key === 'baseline'
        ? { connector: { lcscId: 'C157996' }, resistor: { lcscId: 'C22775' } }
        : key === 'planned'
          ? { testPoint: { lcscId: 'C22775', addIntoBom: false } }
          : {},
      drc: { state: 'passed', totalCount: 0, failedItems: 0, types: [] },
      ratlines: 0,
      hasMore: false,
      liveSummary: {
        viaCount: plan.downstreamSwap ? 1 : 0,
        lineCount: plan.downstreamSwap ? 10 : (plan.hasTestPoint ? 6 : 5),
        pins: sortedPins
      },
      files: {
        projectSHA256: sha(rawProject),
        sheetSHA256: sha(rawSheet),
        boardSHA256: sha(rawBoard),
        netSHA256: sha(rawNet)
      }
    };
    fs.writeFileSync(path.join(root, key + '.native.json'), JSON.stringify(nativeObj, null, 2) + '\n', 'utf8');
    if (key === 'baseline') {
      fs.writeFileSync(path.join(root, 'contract.json'), JSON.stringify(freezeFromBaseline(root), null, 2) + '\n', 'utf8');
    }
  }
  const evidence = collect(root);
  fs.writeFileSync(path.join(root, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  return { docs, evidence };
}

test('I2C native evidence rejects truncated DRC/ratlines, missing/tampered docs, and missing hashes', () => {
  const base = record.stages[0];
  checkNative(base);
  for (const override of [
    { hasMore: true },
    { ratlines: 1 },
    { drc: null },
    { drc: { ...base.drc, state: 'pending' } },
    { drc: { ...base.drc, totalCount: 1 } },
    { docs: null },
    { docs: { schUuid: base.docs.schUuid, pageUuid: base.docs.pageUuid } },
    { docs: { ...base.docs, pcbUuid: '' } },
    { docs: { ...base.docs, pcbUuid: 'bad uuid!' } },
    { docs: { ...base.docs, extra: 'x' } },
    { previous: 'fault' },
    { nativeSHA256: undefined },
    { nativeSHA256: 'deadbeef' },
    { boardSHA256: 'short' }
  ]) {
    assert.throws(() => checkNative({ ...base, ...override }));
  }
});

test('I2C public evidence binds consistent doc lineage and four distinct nativeSHA256 digests', () => {
  assert.equal(record.schema, 'pintrace.second-loop/v2');
  assert.deepEqual(record.stages.map(s => s.key), STAGE_NAMES);
  assert.deepEqual(STAGE_NAMES.map(k => stagePlan(k).previous), [null, 'baseline', 'planned', 'fault']);
  assert.equal(new Set(record.stages.map(s => JSON.stringify(s.docs))).size, 1);
  assert.equal(new Set(record.stages.map(s => s.nativeSHA256)).size, STAGE_NAMES.length);

  const contract = freezeContract(parse(makeNetText('baseline'), 'baseline'), {
    protect: 'P1-1,P1-2',
    allow: { addPins: [{ pin: 'TP1-1', net: 'SDA_EXT' }] }
  });
  for (const s of record.stages) {
    checkNative(s);
    const result = verifyContract(contract, parse(makeNetText(s.key), s.key));
    assert.equal(verificationExitCode(result), s.jointExit);
    assert.deepEqual(result.accepted, s.accepted);
    assert.deepEqual(
      result.violations.map(v => [v.pin, v.broken[0].to, v.retargeted[0].pin]).sort(),
      s.key === 'fault' ? [['P1-1', 'P2-1', 'P2-2'], ['P1-2', 'P2-2', 'P2-1']] : []
    );
  }
});

test('readProjectDocs rejects mismatched or missing project/sheet/PCB document UUIDs', () => {
  const docs = { schUuid: 'aaa11111', pageUuid: 'bbb22222', pcbUuid: 'ccc33333' };
  const proj = makeProjectIndex(docs);
  const sheet = makeSheetText(docs, '4.1.128', 'baseline');
  const board = makeBoardText('baseline', docs, '4.1.128');

  assert.deepEqual(readProjectDocs(proj, sheet, board).docs, docs);
  assert.throws(() => readProjectDocs(proj, sheet, board.replace(docs.pcbUuid, 'fff99999')), /PCB DOCHEAD/);
  assert.throws(() => readProjectDocs(proj, sheet.replace(docs.pageUuid, 'eee88888'), board), /原理图 DOCHEAD/);
  assert.throws(() => readProjectDocs(proj.replace(`"schematic_uuid": "${docs.schUuid}"`, '"schematic_uuid": "other"'), sheet, board), /schematic_uuid/);
  assert.throws(() => readProjectDocs(proj, 'not a sheet', board), /SCH_PAGE DOCHEAD/);
  assert.throws(() => readProjectDocs(proj, sheet, board + '\n' + rec('DOCHEAD', '', { docType: 'PCB', uuid: docs.pcbUuid })), /PCB DOCHEAD/);
});

test('replay passes on bound 4-stage directory and rejects native swaps, doc-ID tampering, and hash drift', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pintrace-second-bound-'));
  const temps = [baseDir];
  const cloneCase = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pintrace-second-case-'));
    fs.cpSync(baseDir, dir, { recursive: true });
    temps.push(dir);
    return dir;
  };

  try {
    const { docs } = buildBoundFixtureDir(baseDir);
    // Note: in this fixture planned.net and repaired.net are byte-identical, confirming collect() does not forbid identical netlists.
    assert.equal(
      fs.readFileSync(path.join(baseDir, 'planned.net'), 'utf8'),
      fs.readFileSync(path.join(baseDir, 'repaired.net'), 'utf8')
    );
    const ok = replay(baseDir);
    assert.equal(ok.schema, 'pintrace.second-loop/v2');
    assert.equal(new Set(ok.stages.map(s => s.nativeSHA256)).size, 4);

    // 1. Swapping fault.native.json and repaired.native.json must fail
    {
      const dir = cloneCase();
      const faultRaw = fs.readFileSync(path.join(dir, 'fault.native.json'), 'utf8');
      const repairedRaw = fs.readFileSync(path.join(dir, 'repaired.native.json'), 'utf8');
      fs.writeFileSync(path.join(dir, 'fault.native.json'), repairedRaw, 'utf8');
      fs.writeFileSync(path.join(dir, 'repaired.native.json'), faultRaw, 'utf8');
      assert.throws(() => replay(dir), /阶段|不匹配|不一致/);
    }

    // 2. Removing docs.pcbUuid from fault.native.json must fail (even if evidence.json nativeSHA256 is re-signed)
    {
      const dir = cloneCase();
      const nativePath = path.join(dir, 'fault.native.json');
      const obj = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
      delete obj.docs.pcbUuid;
      const mutated = JSON.stringify(obj, null, 2) + '\n';
      fs.writeFileSync(nativePath, mutated, 'utf8');
      const ev = JSON.parse(fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8'));
      ev.stages[2].nativeSHA256 = sha(mutated);
      fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(ev, null, 2) + '\n', 'utf8');
      assert.throws(() => replay(dir), /docs/);
    }

    // 3. Tampering docs.pcbUuid in fault.native.json must fail (even if evidence.json is re-signed)
    {
      const dir = cloneCase();
      const nativePath = path.join(dir, 'fault.native.json');
      const obj = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
      obj.docs.pcbUuid = 'deadbeef00001111';
      const mutated = JSON.stringify(obj, null, 2) + '\n';
      fs.writeFileSync(nativePath, mutated, 'utf8');
      const ev = JSON.parse(fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8'));
      ev.stages[2].nativeSHA256 = sha(mutated);
      fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(ev, null, 2) + '\n', 'utf8');
      assert.throws(() => replay(dir), /docs/);
    }

    // 4. Tampering PCB1.epcb2 DOCHEAD uuid on disk must fail
    {
      const dir = cloneCase();
      const pcbPath = path.join(dir, 'fault', BOARD_REL);
      const raw = fs.readFileSync(pcbPath, 'utf8').replace(docs.pcbUuid, 'aaaa0000bbbb1111');
      fs.writeFileSync(pcbPath, raw, 'utf8');
      assert.throws(() => replay(dir), /PCB DOCHEAD/);
    }

    // 5. Tampering I2C_Series_Bus.eprj3 pcbUuid on disk must fail
    {
      const dir = cloneCase();
      const prjPath = path.join(dir, 'repaired', PROJECT_FILE);
      const raw = fs.readFileSync(prjPath, 'utf8').replaceAll(docs.pcbUuid, '9999000088887777');
      fs.writeFileSync(prjPath, raw, 'utf8');
      assert.throws(() => replay(dir), /PCB DOCHEAD/);
    }

    // 6. Tampering bound boardSHA256 in fault.native.json must fail
    {
      const dir = cloneCase();
      const nativePath = path.join(dir, 'fault.native.json');
      const obj = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
      obj.files.boardSHA256 = '0'.repeat(64);
      fs.writeFileSync(nativePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
      assert.throws(() => replay(dir), /SHA-256/);
    }

    {
      const dir = cloneCase();
      const nativePath = path.join(dir, 'planned.native.json');
      const obj = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
      obj.liveSummary.lineCount++;
      fs.writeFileSync(nativePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
      assert.throws(() => replay(dir), /走线数/);
    }

    // 7. Tampering liveSummary.viaCount in fault.native.json must fail
    {
      const dir = cloneCase();
      const nativePath = path.join(dir, 'fault.native.json');
      const obj = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
      obj.liveSummary.viaCount = 0;
      fs.writeFileSync(nativePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
      assert.throws(() => replay(dir), /过孔数/);
    }

    // 8. Tampering nativeSHA256 in evidence.json (or mutating native.json whitespace) must fail
    {
      const dir = cloneCase();
      fs.appendFileSync(path.join(dir, 'repaired.native.json'), '\n', 'utf8');
      assert.throws(() => replay(dir), /evidence\.json/);
    }

    // 9. Legacy unbound native JSON (byte-identical fault & repaired, missing schema/stage/files) must fail
    {
      const dir = cloneCase();
      const legacy = JSON.stringify({
        version: '4.1.128',
        docs,
        devices: {},
        drc: { state: 'passed', totalCount: 0, failedItems: 0, types: [] },
        ratlines: 0,
        hasMore: false
      }, null, 2) + '\n';
      fs.writeFileSync(path.join(dir, 'fault.native.json'), legacy, 'utf8');
      fs.writeFileSync(path.join(dir, 'repaired.native.json'), legacy, 'utf8');
      assert.throws(() => replay(dir), /阶段|schema/);
    }
  } finally {
    for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
  }
});
