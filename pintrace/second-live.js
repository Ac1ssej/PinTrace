'use strict';
// Independent second real EasyEDA Pro 4.1.128 closed-loop verification:
// Brand-new I2C_Series_Bus project created from scratch using official LCSC devices
// (C157996 JST B4PS-VH 4P header + C22775 UNI-ROYAL 100R 0603 resistor).
// Completely independent of RA6E2 and UART: exercises multi-hop signal chains across
// series resistors R1/R2 where a downstream swap leaves P1 direct nets, sch/pcb
// logical parity, native DRC (0), and ratlines (0) all green, yet PinTrace intercepts
// SIGNAL_CHAIN_RETARGETED under one pre-revision frozen contract.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { invoke } = require('./project');
const { parse, compare, inspectFile } = require('./engine');
const { freezeContract, verifyContract, verificationExitCode } = require('./chain');
const { contractOptions } = require('./intent');
const JointReview = require('./joint');

const sha = data => crypto.createHash('sha256').update(data).digest('hex');

const PROJECT_NAME = 'I2C_Series_Bus';
const PROJECT_FILE = `${PROJECT_NAME}.eprj3`;
const SHEET_REL = 'sch/Schematic1/P1.esch2';
const BOARD_REL = 'pcb/PCB1.epcb2';
const INTENT = '保护 P1，允许在 SDA_EXT 上新增 TP1-1，要求物理铜连通';
const STAGE_NAMES = ['baseline', 'planned', 'fault', 'repaired'];
const DEVICES = {
  connector: { lcscId: 'C157996', expectedName: 'B4PS-VH(LF)(SN)' },
  resistor: { lcscId: 'C22775', expectedName: '0603WAF1000T5E' }
};

function stagePlan(key) {
  assert.ok(STAGE_NAMES.includes(key), '未知阶段: ' + key);
  const previous = key === 'baseline' ? null
    : key === 'planned' ? 'baseline'
    : key === 'fault' ? 'planned'
    : 'fault';
  return {
    key,
    previous,
    hasTestPoint: key !== 'baseline',
    addTestPointNow: key === 'planned',
    downstreamSwap: key === 'fault',
    expectExit: key === 'fault' ? 4 : 0,
    expectVerdict: key === 'fault' ? 'FAIL' : 'PASS',
    expectAccepted: key !== 'baseline'
      ? [{ code: 'ALLOWED_ADD', pin: 'TP1-1', net: 'SDA_EXT' }]
      : [],
    pcbLayout: {
      P1: { x: 400, y: 600, rotation: 90 },
      R1: { x: 1000, y: 366.1, rotation: 0 },
      R2: { x: 1000, y: 522, rotation: 0 },
      P2: { x: 1600, y: 600, rotation: 90 },
      TP1: { x: 700, y: 220, rotation: 0 }
    },
    boardOutline: [0, 0, 'L', 2200, 0, 2200, 1200, 0, 1200, 0, 0]
  };
}

function expectedPins(key) {
  const swap = key === 'fault';
  return {
    'P1-1': 'SDA_EXT',
    'R1-1': 'SDA_EXT',
    ...(key === 'baseline' ? {} : { 'TP1-1': 'SDA_EXT' }),
    'P1-2': 'SCL_EXT',
    'R2-1': 'SCL_EXT',
    'P1-3': 'GND',
    'P2-3': 'GND',
    'R1-2': 'SDA_MCU',
    [swap ? 'P2-2' : 'P2-1']: 'SDA_MCU',
    'R2-2': 'SCL_MCU',
    [swap ? 'P2-1' : 'P2-2']: 'SCL_MCU'
  };
}

function blankProjectJson() {
  return JSON.stringify({
    format: 'folder',
    version: '2.0',
    name: PROJECT_NAME,
    profile: {
      schematics: {},
      pcbs: {},
      boards: {},
      devices: {},
      symbols: {},
      footprints: {}
    }
  }, null, 2) + '\n';
}

function prepareStageDir(dest, plan) {
  const stageDir = path.join(dest, plan.key);
  assert.ok(!fs.existsSync(stageDir), '阶段目录已存在: ' + stageDir);
  if (plan.previous) {
    fs.cpSync(path.join(dest, plan.previous), stageDir, { recursive: true, errorOnExist: true, force: false });
  } else {
    fs.mkdirSync(stageDir, { recursive: true });
    fs.writeFileSync(path.join(stageDir, PROJECT_FILE), blankProjectJson(), { flag: 'wx' });
  }
  return path.join(stageDir, PROJECT_FILE);
}

// Executed inside a dedicated headless EasyEDA Pro 4.1.128 session.
async function executeStageInEda(plan, devices) {
  const deadline = Date.now() + 45000;
  let proj;
  while (Date.now() < deadline) {
    proj = await eda.dmt_Project.getCurrentProjectInfo();
    if (proj?.uuid) break;
    await new Promise(r => setTimeout(r, 200));
  }
  if (!proj?.uuid || !await eda.dmt_Project.waitForReady(proj.uuid, 15000)) {
    throw Error('工程未就绪');
  }

  let schs = [], pages = [], pcbs = [];
  while (Date.now() < deadline) {
    schs = await eda.dmt_Schematic.getAllSchematicsInfo();
    pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
    pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
    if (schs?.length && pages?.length && pcbs?.length) break;
    await new Promise(r => setTimeout(r, 250));
  }
  if (!schs?.length || !pages?.length || !pcbs?.length) {
    throw Error('工程默认原理图或 PCB 未自动初始化');
  }
  const schUuid = schs[0].uuid;
  const pageUuid = pages[0].uuid;
  const pcbUuid = pcbs[0].uuid;

  const openDoc = async uuid => {
    const tab = await eda.dmt_EditorControl.openDocument(uuid);
    if (!tab || !await eda.dmt_EditorControl.waitForDocumentReady(tab, 30000)) {
      throw Error('文档未就绪: ' + uuid);
    }
    if ((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.uuid !== uuid) {
      throw Error('活动文档不匹配: ' + uuid);
    }
  };

  const wireOrtho = async (pts, netName) => {
    const flat = [];
    for (const [x, y] of pts) {
      if (flat.length >= 2 && flat[flat.length - 2] === x && flat[flat.length - 1] === y) continue;
      flat.push(x, y);
    }
    const created = await eda.sch_PrimitiveWire.create(flat, netName);
    if (!created) throw Error('原理图导线创建失败: ' + netName);
  };

  const placeSchPart = async (dev, x, y, rot, des, addIntoBom = true) => {
    const ref = { libraryUuid: dev.libraryUuid, uuid: dev.uuid };
    const comp = await eda.sch_PrimitiveComponent.create(ref, x, y, undefined, rot, false);
    if (!comp) throw Error('原理图器件放置失败: ' + des);
    comp.setState_Designator(des);
    if (!addIntoBom && typeof comp.setState_AddIntoBom === 'function') {
      comp.setState_AddIntoBom(false);
    }
    await comp.done();
    const id = comp.getState_PrimitiveId();
    const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    const byNum = {};
    for (const pin of pins || []) byNum[String(pin.pinNumber)] = { x: pin.x, y: pin.y };
    return { id, pins: byNum };
  };

  // --- 1. Schematic editing ---
  await openDoc(pageUuid);
  const deviceMeta = {};
  const schPins = {};

  if (plan.previous) {
    const schComps = await eda.sch_PrimitiveComponent.getAll();
    for (const c of schComps) {
      const des = c.getState_Designator();
      const cid = c.getState_PrimitiveId();
      const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(cid);
      schPins[des] = {};
      for (const pin of pins || []) {
        schPins[des][String(pin.pinNumber)] = { x: pin.x, y: pin.y };
      }
    }
  }

  if (!plan.previous) {
    const [devConn] = await eda.lib_Device.getByLcscIds([devices.connector.lcscId]);
    const [devRes] = await eda.lib_Device.getByLcscIds([devices.resistor.lcscId]);
    if (!devConn?.uuid || !devRes?.uuid) throw Error('无法从系统库获取指定立创器件');
    deviceMeta.connector = {
      lcscId: devices.connector.lcscId, name: devConn.name,
      uuid: devConn.uuid, libraryUuid: devConn.libraryUuid,
      symbolUuid: devConn.symbolUuid, footprintUuid: devConn.footprintUuid
    };
    deviceMeta.resistor = {
      lcscId: devices.resistor.lcscId, name: devRes.name,
      uuid: devRes.uuid, libraryUuid: devRes.libraryUuid,
      symbolUuid: devRes.symbolUuid, footprintUuid: devRes.footprintUuid
    };
    schPins.P1 = (await placeSchPart(devConn, 200, 500, 0, 'P1', true)).pins;
    schPins.R1 = (await placeSchPart(devRes, 420, 600, 0, 'R1', true)).pins;
    schPins.R2 = (await placeSchPart(devRes, 420, 560, 0, 'R2', true)).pins;
    schPins.P2 = (await placeSchPart(devConn, 640, 500, 0, 'P2', true)).pins;
  } else if (plan.addTestPointNow) {
    const [devRes] = await eda.lib_Device.getByLcscIds([devices.resistor.lcscId]);
    if (!devRes?.uuid) throw Error('无法获取测试点 0603 器件');
    deviceMeta.testPoint = {
      lcscId: devices.resistor.lcscId, name: devRes.name,
      uuid: devRes.uuid, libraryUuid: devRes.libraryUuid,
      symbolUuid: devRes.symbolUuid, footprintUuid: devRes.footprintUuid,
      addIntoBom: false
    };
    schPins.TP1 = (await placeSchPart(devRes, 310, 640, 0, 'TP1', false)).pins;
  }

  for (const req of ['P1', 'P2', 'R1', 'R2', ...(plan.hasTestPoint ? ['TP1'] : [])]) {
    if (!schPins[req]?.['1']) throw Error('原理图缺少器件或引脚: ' + req + ' (已有: ' + Object.keys(schPins).join(',') + ')');
  }

  // For fault and repaired, remove prior wires and redraw cleanly; for planned, add TP1-1 tap wire.
  if (plan.key === 'fault' || plan.key === 'repaired') {
    const oldWires = await eda.sch_PrimitiveWire.getAll();
    if (!oldWires.length || !await eda.sch_PrimitiveWire.delete(oldWires)) {
      throw Error('原理图旧导线移除失败');
    }
  }

  const P1 = schPins.P1, P2 = schPins.P2, R1 = schPins.R1, R2 = schPins.R2, TP1 = schPins.TP1;
  if (!plan.previous || plan.key === 'fault' || plan.key === 'repaired') {
    await wireOrtho([[P1['1'].x, P1['1'].y], [P1['1'].x, R1['1'].y], [R1['1'].x, R1['1'].y]], 'SDA_EXT');
    await wireOrtho([[P1['2'].x, P1['2'].y], [P1['2'].x, R2['1'].y], [R2['1'].x, R2['1'].y]], 'SCL_EXT');
    await wireOrtho([[P1['3'].x, P1['3'].y], [P1['3'].x, 530], [P2['3'].x, 530], [P2['3'].x, P2['3'].y]], 'GND');
    if (plan.downstreamSwap) {
      // Sneaky downstream swap across R1/R2: P1 direct nets stay untouched!
      await wireOrtho([[R1['2'].x, R1['2'].y], [P2['2'].x, R1['2'].y], [P2['2'].x, P2['2'].y]], 'SDA_MCU');
      await wireOrtho([[R2['2'].x, R2['2'].y], [P2['1'].x, R2['2'].y], [P2['1'].x, P2['1'].y]], 'SCL_MCU');
    } else {
      await wireOrtho([[R1['2'].x, R1['2'].y], [P2['1'].x, R1['2'].y], [P2['1'].x, P2['1'].y]], 'SDA_MCU');
      await wireOrtho([[R2['2'].x, R2['2'].y], [P2['2'].x, R2['2'].y], [P2['2'].x, P2['2'].y]], 'SCL_MCU');
    }
  }
  if (plan.hasTestPoint) {
    // TP1-1 taps vertically straight onto the horizontal SDA_EXT bus at y = R1-1.y
    await wireOrtho([[TP1['1'].x, TP1['1'].y], [TP1['1'].x, R1['1'].y]], 'SDA_EXT');
  }

  if (!await eda.sch_Document.save()) throw Error('原理图保存失败');
  if (!(await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 30000 })).ok) {
    throw Error('原理图页未同步');
  }
  const netText = await (await eda.sch_ManufactureData.getNetlistFile('PinTrace', 'Protel2')).text();

  // --- 2. PCB import, layout & routing ---
  await openDoc(pcbUuid);
  if (plan.key === 'fault' || plan.key === 'repaired') {
    const oldLines = await eda.pcb_PrimitiveLine.getAll();
    if (oldLines.length && !await eda.pcb_PrimitiveLine.delete(oldLines)) {
      throw Error('PCB 旧走线移除失败');
    }
    const oldVias = await eda.pcb_PrimitiveVia.getAll();
    if (oldVias.length && !await eda.pcb_PrimitiveVia.delete(oldVias)) {
      throw Error('PCB 旧过孔移除失败');
    }
  }

  if (!await eda.pcb_Document.importChanges(schUuid, true)) {
    throw Error('原理图变更导入失败');
  }

  const pcbComps = await eda.pcb_PrimitiveComponent.getAll();
  const byDes = {};
  for (const c of pcbComps) byDes[c.getState_Designator()] = c.getState_PrimitiveId();

  if (!plan.previous) {
    for (const des of ['P1', 'R1', 'R2', 'P2']) {
      if (!byDes[des]) throw Error('PCB 缺少器件: ' + des);
      await eda.pcb_PrimitiveComponent.modify(byDes[des], plan.pcbLayout[des]);
    }
    const poly = eda.pcb_MathPolygon.createPolygon(plan.boardOutline);
    await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
  } else if (plan.addTestPointNow) {
    if (!byDes.TP1) throw Error('PCB 缺少新增测试点 TP1');
    await eda.pcb_PrimitiveComponent.modify(byDes.TP1, plan.pcbLayout.TP1);
  }

  const padMap = {};
  for (const [des, cid] of Object.entries(byDes)) {
    const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(cid);
    padMap[des] = {};
    for (const pad of pads) {
      padMap[des][String(pad.getState_PadNumber())] = {
        net: pad.getState_Net(),
        x: pad.getState_X(),
        y: pad.getState_Y(),
        layer: pad.getState_Layer()
      };
    }
  }

  const routeSeg = async (netName, layer, pts) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      if (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6) continue;
      if (!await eda.pcb_PrimitiveLine.create(netName, layer, x1, y1, x2, y2, 10, false)) {
        throw Error('PCB 走线创建失败: ' + netName);
      }
    }
  };

  const bP1 = padMap.P1, bP2 = padMap.P2, bR1 = padMap.R1, bR2 = padMap.R2, bTP1 = padMap.TP1;
  if (!plan.previous || plan.key === 'fault' || plan.key === 'repaired') {
    await routeSeg('SDA_EXT', 1, [[bP1['1'].x, bP1['1'].y], [bR1['1'].x, bR1['1'].y]]);
    await routeSeg('SCL_EXT', 1, [[bP1['2'].x, bP1['2'].y], [bR2['1'].x, bR2['1'].y]]);
    await routeSeg('GND', 2, [[bP1['3'].x, bP1['3'].y], [bP2['3'].x, bP2['3'].y]]);
    if (plan.downstreamSwap) {
      // SDA_MCU stays on L1: R1-2 -> (1300, R1-2.y) -> (1300, P2-2.y) -> P2-2
      await routeSeg('SDA_MCU', 1, [
        [bR1['2'].x, bR1['2'].y],
        [1300, bR1['2'].y],
        [1300, bP2['2'].y],
        [bP2['2'].x, bP2['2'].y]
      ]);
      // SCL_MCU drops via a real 12/24 mil through-via at (1180, R2-2.y) onto L2 -> TH pad P2-1
      await routeSeg('SCL_MCU', 1, [[bR2['2'].x, bR2['2'].y], [1180, bR2['2'].y]]);
      if (!await eda.pcb_PrimitiveVia.create('SCL_MCU', 1180, bR2['2'].y, 12, 24)) {
        throw Error('PCB 过孔创建失败: SCL_MCU');
      }
      await routeSeg('SCL_MCU', 2, [
        [1180, bR2['2'].y],
        [1180, bP2['1'].y],
        [bP2['1'].x, bP2['1'].y]
      ]);
    } else {
      await routeSeg('SDA_MCU', 1, [[bR1['2'].x, bR1['2'].y], [bP2['1'].x, bP2['1'].y]]);
      await routeSeg('SCL_MCU', 1, [[bR2['2'].x, bR2['2'].y], [bP2['2'].x, bP2['2'].y]]);
    }
  }
  if (plan.hasTestPoint) {
    await routeSeg('SDA_EXT', 1, [[bTP1['1'].x, bTP1['1'].y], [bTP1['1'].x, bP1['1'].y]]);
  }

  if (!await eda.pcb_Document.save()) throw Error('PCB 保存失败');
  const drc = await eda.pcb_Drc.checkDetailed({ includeGroups: true });
  const rats = await eda.pcb_Document.getRatlines({ limit: 200 });
  const finalComps = await eda.pcb_PrimitiveComponent.getAll();
  const livePins = {};
  for (const c of finalComps) {
    const des = c.getState_Designator();
    const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
    for (const pad of pads) {
      const netName = pad.getState_Net();
      if (netName) livePins[`${des}-${pad.getState_PadNumber()}`] = netName;
    }
  }
  const sortedLivePins = Object.fromEntries(Object.entries(livePins).sort(([a], [b]) => a.localeCompare(b)));
  const finalLines = await eda.pcb_PrimitiveLine.getAll();
  const finalVias = await eda.pcb_PrimitiveVia.getAll();
  return {
    schema: 'pintrace.second-native/v1',
    stage: plan.key,
    previous: plan.previous,
    net: netText,
    version: await eda.sys_Environment.getEditorCurrentVersion(),
    docs: { schUuid, pageUuid, pcbUuid },
    devices: deviceMeta,
    drc: {
      state: drc.state,
      totalCount: drc.totalCount,
      failedItems: drc.failedItems,
      types: drc.violations.map(v => v.errorType)
    },
    ratlines: rats.items.length,
    hasMore: rats.hasMore,
    liveSummary: {
      viaCount: finalVias.length,
      lineCount: finalLines.length,
      pins: sortedLivePins
    }
  };
}

function measure(binary, projectPath, plan) {
  const cli = (...args) => invoke(binary, ...args);
  const absProject = path.resolve(projectPath);
  const prior = cli('session', 'list').filter(s => s.status !== 'closed');
  assert.ok(
    !prior.some(s => s.path && path.resolve(s.path).toLowerCase() === absProject.toLowerCase()),
    '工程副本已被其他会话打开'
  );
  const opened = cli('open', '--path', absProject, '--headless', 'true');
  const id = opened?.sessionId;
  assert.ok(id && opened.headless && !prior.some(s => s.sessionId === id), '无法确认独立后台会话');
  assert.ok(
    opened.path && path.resolve(opened.path).toLowerCase() === absProject.toLowerCase(),
    '打开会话的工程路径与目标副本不一致: ' + String(opened.path)
  );
  const codeFile = path.join(path.dirname(path.dirname(absProject)), `.invoke-${plan.key}.js`);
  let written = false;
  try {
    const code = 'return await (' + executeStageInEda.toString() + ')('
      + JSON.stringify(plan) + ',' + JSON.stringify(DEVICES) + ');\n';
    fs.writeFileSync(codeFile, code, { encoding: 'utf8', flag: 'wx' });
    written = true;
    return cli('invoke', '--session', id, '--code-file', codeFile, '--timeout', '105000');
  } finally {
    const closed = cli('session', 'close', '--session', id, '--destroy');
    if (written) fs.rmSync(codeFile, { force: true });
    assert.equal(closed?.status, 'closed', '请核对实验会话是否关闭: ' + id);
  }
}

const readText = (root, ...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const readJson = (root, ...parts) => JSON.parse(readText(root, ...parts));

const DOC_ID_RE = /^[\w-]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function parseDocHead(raw, expectedDocType) {
  assert.equal(typeof raw, 'string', expectedDocType + ' 文件内容无效');
  const matches = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.includes('"DOCHEAD"')) continue;
    const sep = line.indexOf('||');
    if (sep < 0) continue;
    let head, body;
    try {
      head = JSON.parse(line.slice(0, sep).trim());
      body = JSON.parse(line.slice(sep + 2).trim().replace(/\|$/, ''));
    } catch {
      continue;
    }
    if (head?.type === 'DOCHEAD' && body?.docType === expectedDocType) {
      matches.push(body);
    }
  }
  assert.equal(matches.length, 1, `无法唯一定位 ${expectedDocType} DOCHEAD（找到 ${matches.length} 条）`);
  const doc = matches[0];
  assert.equal(typeof doc.uuid, 'string', `${expectedDocType} DOCHEAD 缺少 uuid`);
  assert.match(doc.uuid, DOC_ID_RE, `${expectedDocType} DOCHEAD uuid 格式无效`);
  return {
    uuid: doc.uuid,
    editVersion: typeof doc.editVersion === 'string' ? doc.editVersion : null
  };
}

function readProjectDocs(rawProject, rawSheet, rawBoard) {
  let proj;
  try {
    proj = JSON.parse(rawProject);
  } catch {
    throw new assert.AssertionError({ message: '工程索引 JSON 解析失败' });
  }
  assert.equal(proj?.name, PROJECT_NAME, '工程索引名称不匹配');
  const profile = proj?.profile;
  assert.ok(profile && typeof profile === 'object', '工程索引缺少 profile');

  const schEntries = Object.entries(profile.schematics || {});
  const sheetEntries = Object.entries(profile.sheets || {});
  const pcbEntries = Object.entries(profile.pcbs || {});
  assert.equal(schEntries.length, 1, '工程索引 schematics 数量不为 1');
  assert.equal(sheetEntries.length, 1, '工程索引 sheets 数量不为 1');
  assert.equal(pcbEntries.length, 1, '工程索引 pcbs 数量不为 1');

  const [schUuid, schInfo] = schEntries[0];
  const [pageUuid, sheetInfo] = sheetEntries[0];
  const [pcbUuid, pcbInfo] = pcbEntries[0];

  assert.match(schUuid, DOC_ID_RE, '工程索引 schUuid 格式无效');
  assert.match(pageUuid, DOC_ID_RE, '工程索引 pageUuid 格式无效');
  assert.match(pcbUuid, DOC_ID_RE, '工程索引 pcbUuid 格式无效');
  assert.equal(schInfo?.uuid, schUuid, '工程索引 schematic.uuid 与键不一致');
  assert.equal(schInfo?.name, 'Schematic1', '工程索引原理图名称不匹配');
  assert.equal(sheetInfo?.uuid, pageUuid, '工程索引 sheet.uuid 与键不一致');
  assert.equal(sheetInfo?.title, 'P1', '工程索引图页名称不匹配');
  assert.equal(sheetInfo?.schematic_uuid, schUuid, '工程索引 sheet.schematic_uuid 未指向 Schematic1');
  assert.equal(pcbInfo?.uuid, pcbUuid, '工程索引 pcb.uuid 与键不一致');
  assert.equal(pcbInfo?.title, 'PCB1', '工程索引 PCB 名称不匹配');

  const sheetHead = parseDocHead(rawSheet, 'SCH_PAGE');
  const pcbHead = parseDocHead(rawBoard, 'PCB');
  assert.equal(sheetHead.uuid, pageUuid, '原理图 DOCHEAD uuid 与工程索引不一致');
  assert.equal(pcbHead.uuid, pcbUuid, 'PCB DOCHEAD uuid 与工程索引不一致');

  return {
    docs: { schUuid, pageUuid, pcbUuid },
    sheetEditVersion: sheetHead.editVersion,
    pcbEditVersion: pcbHead.editVersion
  };
}

function checkDocIds(docs, label = '原生记录') {
  assert.ok(docs && typeof docs === 'object' && !Array.isArray(docs), `${label}缺少 docs 文档索引`);
  const keys = Object.keys(docs).sort();
  assert.deepEqual(keys, ['pageUuid', 'pcbUuid', 'schUuid'], `${label} docs 字段不完整或含多余键`);
  for (const k of keys) {
    assert.equal(typeof docs[k], 'string', `${label}缺少 docs.${k}`);
    assert.match(docs[k], DOC_ID_RE, `${label} docs.${k} 格式无效`);
  }
}

function checkFileHashes(files, label = '原生记录') {
  assert.ok(files && typeof files === 'object' && !Array.isArray(files), `${label}缺少文件 SHA-256 绑定`);
  for (const k of ['projectSHA256', 'sheetSHA256', 'boardSHA256', 'netSHA256']) {
    assert.equal(typeof files[k], 'string', `${label}缺少 ${k}`);
    assert.match(files[k], SHA256_RE, `${label} ${k} 格式无效`);
  }
}

function checkNative(live, expected) {
  assert.ok(live && typeof live === 'object' && !Array.isArray(live), '原生记录无效');
  assert.equal(typeof live.version, 'string', '原生记录缺少客户端版本');
  assert.match(live.version, /^\d+\.\d+\.\d+$/, '原生记录客户端版本格式无效');
  assert.deepEqual(live.drc, { state: 'passed', totalCount: 0, failedItems: 0, types: [] }, '原生 DRC 未完整通过');
  assert.equal(live.ratlines, 0, '存在未连飞线');
  assert.equal(live.hasMore, false, '原生飞线结果被截断');

  const stageKey = expected ? live.stage : (live.stage ?? live.key);
  assert.ok(STAGE_NAMES.includes(stageKey), '原生记录缺少有效阶段标识');
  assert.equal(live.previous, stagePlan(stageKey).previous, '原生记录前驱阶段不匹配');
  checkDocIds(live.docs);

  const isRawNative = Boolean(expected) || live.schema === 'pintrace.second-native/v1' || 'files' in live;
  if (isRawNative) {
    assert.equal(live.schema, 'pintrace.second-native/v1', '原生记录 schema 不匹配');
    assert.equal(live.stage, stageKey, '原生记录缺少 stage 字段');
    checkFileHashes(live.files, '原生记录');
    assert.ok(live.liveSummary && typeof live.liveSummary === 'object', '原生记录缺少实机摘要');
    assert.ok(Number.isInteger(live.liveSummary.viaCount) && live.liveSummary.viaCount >= 0, '原生记录过孔数无效');
    assert.ok(Number.isInteger(live.liveSummary.lineCount) && live.liveSummary.lineCount > 0, '原生记录走线数无效');
    assert.ok(live.liveSummary.pins && typeof live.liveSummary.pins === 'object', '原生记录缺少实机引脚映射');
  } else {
    checkFileHashes(live, '证据记录');
    assert.equal(typeof live.nativeSHA256, 'string', '证据记录缺少 nativeSHA256');
    assert.match(live.nativeSHA256, SHA256_RE, '证据记录 nativeSHA256 格式无效');
  }

  if (expected) {
    assert.equal(live.stage, expected.stage, '原生记录阶段与当前目录不匹配');
    assert.equal(live.previous, expected.previous, '原生记录前驱阶段不匹配');
    assert.deepEqual(live.docs, expected.docs, '原生记录 docs 与真实工程索引/原理图/PCB 不一致');
    assert.deepEqual(live.files, expected.files, '原生记录文件 SHA-256 与已保存快照不一致');
    assert.equal(live.liveSummary.viaCount, expected.viaCount, '原生记录过孔数与已保存 PCB 不一致');
    assert.equal(live.liveSummary.lineCount, expected.lineCount, '原生记录走线数与已保存 PCB 不一致');
    assert.deepEqual(live.liveSummary.pins, expected.pins, '原生记录引脚网络与当前阶段不符');
  }
}

function freezeFromBaseline(root) {
  const rawBoard = readText(root, 'baseline', BOARD_REL);
  return freezeContract(parse(rawBoard, 'baseline'), contractOptions({ intent: INTENT }));
}

function reviewStage(root, key, contract) {
  const plan = stagePlan(key);
  const rawNative = readText(root, key + '.native.json');
  const live = JSON.parse(rawNative);

  const rawProject = readText(root, key, PROJECT_FILE);
  const rawSheet = readText(root, key, SHEET_REL);
  const rawBoard = readText(root, key, BOARD_REL);
  const rawNet = readText(root, key + '.net');

  const disk = readProjectDocs(rawProject, rawSheet, rawBoard);
  const fileHashes = {
    projectSHA256: sha(rawProject),
    sheetSHA256: sha(rawSheet),
    boardSHA256: sha(rawBoard),
    netSHA256: sha(rawNet)
  };

  const schParsed = parse(rawNet, key + '.net');
  const pcbParsed = parse(rawBoard, key);
  const expected = expectedPins(key);

  assert.deepEqual(Object.fromEntries(schParsed.pins), expected, key + ' 导出网表与实验设计不符');
  assert.deepEqual(Object.fromEntries(pcbParsed.pins), expected, key + ' 实际 PCB 网络与实验设计不符');

  checkNative(live, {
    stage: key,
    previous: plan.previous,
    docs: disk.docs,
    files: fileHashes,
    viaCount: pcbParsed.layout.vias.length,
    lineCount: pcbParsed.layout.tracks.length,
    pins: Object.fromEntries(Object.entries(expected).sort(([a], [b]) => a.localeCompare(b)))
  });
  if (disk.sheetEditVersion) {
    assert.equal(disk.sheetEditVersion, live.version, key + ' 原理图 editVersion 与客户端版本不一致');
  }
  if (disk.pcbEditVersion) {
    assert.equal(disk.pcbEditVersion, live.version, key + ' PCB editVersion 与客户端版本不一致');
  }

  // Verify P1 direct nets NEVER change in any stage (proving downstream swap is invisible to 1-hop pin checks)
  assert.equal(pcbParsed.pins.get('P1-1'), 'SDA_EXT');
  assert.equal(pcbParsed.pins.get('P1-2'), 'SCL_EXT');
  assert.equal(pcbParsed.pins.get('P1-3'), 'GND');
  assert.ok(pcbParsed.unconnected.has('P1-4'));

  const diff = compare(rawNet, rawBoard);
  assert.equal(diff.status, 'same', key + ' 原理图与 PCB 逻辑不一致');

  const insp = inspectFile(pcbParsed, key);
  assert.deepEqual(pcbParsed.layout.vias.map(({ net, x, y }) => [net, x, y]),
    plan.downstreamSwap ? [['SCL_MCU', 1180, 522]] : [], key + ' 换层过孔与实测设计不符');
  assert.deepEqual([...new Set(pcbParsed.layout.tracks.map(t => t.layer))].sort(), [1, 2]);
  const { connectedNets, openNets, indeterminateNets, copperConflicts, foreignShorts } = insp.copper.summary;
  assert.deepEqual(
    [connectedNets, openNets, indeterminateNets, copperConflicts, foreignShorts, insp.copper.unsupported.length],
    [5, 0, 0, 0, 0, 0],
    key + ' 全板物理铜连通或存量告警异常'
  );

  // Verify single-board contract check
  const verifyReport = verifyContract(contract, pcbParsed);
  const verifyExit = verificationExitCode(verifyReport);
  assert.equal(verifyExit, plan.expectExit, key + ' verify 退出码不符');
  assert.equal(verifyReport.verdict, plan.expectVerdict, key + ' verify 判定不符');
  assert.deepEqual(verifyReport.accepted, plan.expectAccepted, key + ' allowed 项不符');

  // Verify joint schematic + PCB + frozen contract review
  const jointReport = JointReview.review(contract, rawNet, rawBoard, {
    schematicName: key + '.net',
    boardName: key + '/' + BOARD_REL
  });
  assert.equal(jointReport.exitCode, plan.expectExit, key + ' joint 退出码不符');
  assert.equal(jointReport.verdict, plan.expectVerdict, key + ' joint 判定不符');
  assert.equal(jointReport.summary.logicalAligned, true);
  assert.equal(jointReport.contractFingerprint, contract.fingerprint);

  if (key === 'fault') {
    const codes = verifyReport.violations.map(v => v.code).sort();
    assert.deepEqual(codes, ['SIGNAL_CHAIN_RETARGETED', 'SIGNAL_CHAIN_RETARGETED']);
    const pins = verifyReport.violations.map(v => v.pin).sort();
    assert.deepEqual(pins, ['P1-1', 'P1-2']);
    assert.equal(verifyReport.swaps.length, 0, '下游跨阻换线不应触发直接引脚互换');
    assert.equal(jointReport.summary.schematicVerdict, 'FAIL');
    assert.equal(jointReport.summary.pcbVerdict, 'FAIL');
    assert.equal(jointReport.issues.length, 4, 'joint 故障报告应包含 schematic 与 pcb 双侧各两条问题');
    for (const side of ['schematic', 'pcb']) {
      const sideIssues = jointReport.issues.filter(i => i.side === side);
      for (const [pin, before, after] of [['P1-1', 'P2-1', 'P2-2'], ['P1-2', 'P2-2', 'P2-1']]) {
        const issue = sideIssues.find(i => i.pin === pin);
        assert.deepEqual(issue?.broken.map(p => p.to), [before]);
        assert.deepEqual(issue?.retargeted.map(p => p.pin), [after]);
      }
      assert.deepEqual(
        sideIssues.map(i => i.code),
        ['SIGNAL_CHAIN_RETARGETED', 'SIGNAL_CHAIN_RETARGETED'],
        `joint ${side} 侧违规类型不符`
      );
      assert.deepEqual(
        sideIssues.map(i => i.pin).sort(),
        ['P1-1', 'P1-2'],
        `joint ${side} 侧违规引脚不符`
      );
    }
  } else {
    assert.equal(verifyReport.violations.length, 0);
    assert.equal(jointReport.summary.schematicVerdict, 'PASS');
    assert.equal(jointReport.summary.pcbVerdict, 'PASS');
    assert.equal(jointReport.issues.length, 0);
  }

  return {
    key,
    previous: plan.previous,
    version: live.version,
    docs: disk.docs,
    drc: live.drc,
    ratlines: live.ratlines,
    hasMore: live.hasMore,
    logical: diff.status,
    connectedNets,
    openNets,
    copperConflicts,
    foreignShorts,
    preExistingBoardAlerts: openNets + indeterminateNets + copperConflicts + foreignShorts + insp.copper.unsupported.length,
    viaCount: pcbParsed.layout.vias.length,
    trackLayers: [...new Set(pcbParsed.layout.tracks.map(t => t.layer))].sort((a, b) => a - b),
    verifyVerdict: verifyReport.verdict,
    verifyExit,
    jointVerdict: jointReport.verdict,
    jointExit: jointReport.exitCode,
    accepted: verifyReport.accepted,
    violationCodes: verifyReport.violations.map(v => ({ code: v.code, pin: v.pin })),
    jointIssues: jointReport.issues.map(i => ({ side: i.side, code: i.code, pin: i.pin })),
    p1DirectNets: {
      'P1-1': pcbParsed.pins.get('P1-1'),
      'P1-2': pcbParsed.pins.get('P1-2'),
      'P1-3': pcbParsed.pins.get('P1-3'),
      'P1-4': null
    },
    projectSHA256: fileHashes.projectSHA256,
    sheetSHA256: fileHashes.sheetSHA256,
    boardSHA256: fileHashes.boardSHA256,
    netSHA256: fileHashes.netSHA256,
    nativeSHA256: sha(rawNative)
  };
}

function sanitizeEvidence(evidence) {
  const { devices, ...publicRecord } = evidence;
  return publicRecord;
}

function collect(root) {
  const contract = readJson(root, 'contract.json');
  assert.deepEqual(contract, freezeFromBaseline(root), '冻结契约与 baseline PCB 不匹配');
  const baselineNative = readJson(root, 'baseline.native.json');
  const plannedNative = readJson(root, 'planned.native.json');
  const stages = STAGE_NAMES.map(key => reviewStage(root, key, contract));
  assert.equal(new Set(stages.map(s => s.version)).size, 1, '各阶段客户端版本不一致');
  assert.equal(new Set(stages.map(s => JSON.stringify(s.docs))).size, 1, '各阶段文档谱系 ID 不一致');
  assert.equal(new Set(stages.map(s => s.nativeSHA256)).size, STAGE_NAMES.length, '存在重复的阶段原生记录摘要: nativeSHA256');
  return {
    schema: 'pintrace.second-loop/v2',
    project: PROJECT_NAME,
    intent: INTENT,
    contractFingerprint: contract.fingerprint,
    contractSHA256: sha(readText(root, 'contract.json')),
    editorVersion: stages[0].version,
    devices: {
      ...baselineNative.devices,
      ...(plannedNative.devices?.testPoint ? { testPoint: plannedNative.devices.testPoint } : {})
    },
    stages
  };
}

function replay(root) {
  const derived = collect(root);
  assert.deepEqual(derived, readJson(root, 'evidence.json'), '磁盘快照复算结果与 evidence.json 不符');
  return derived;
}

function run(binary, output) {
  assert.ok(binary && output, '用法: node pintrace/second-live.js 客户端.exe 新输出目录');
  const dest = path.resolve(output);
  assert.ok(!fs.existsSync(dest), '输出目录已存在，请指定新目录: ' + dest);
  assert.equal(invoke(binary, 'mode', 'query').mode, 'HALF_OFFLINE', '客户端必须处于 HALF_OFFLINE 模式');
  fs.mkdirSync(dest, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(dest, name), data, { flag: 'wx' });

  for (const key of STAGE_NAMES) {
    const plan = stagePlan(key);
    const projectPath = prepareStageDir(dest, plan);
    const { net, ...live } = measure(binary, projectPath, plan);
    const rawProject = readText(dest, key, PROJECT_FILE);
    const rawSheet = readText(dest, key, SHEET_REL);
    const rawBoard = readText(dest, key, BOARD_REL);
    const disk = readProjectDocs(rawProject, rawSheet, rawBoard);
    assert.deepEqual(live.docs, disk.docs, key + ' 实机文档 ID 与落盘工程/原理图/PCB 不一致');
    const boundLive = {
      ...live,
      files: {
        projectSHA256: sha(rawProject),
        sheetSHA256: sha(rawSheet),
        boardSHA256: sha(rawBoard),
        netSHA256: sha(net)
      }
    };
    write(key + '.net', net);
    write(key + '.native.json', JSON.stringify(boundLive, null, 2) + '\n');
    if (key === 'baseline') {
      write('contract.json', JSON.stringify(freezeFromBaseline(dest), null, 2) + '\n');
    }
    const stage = reviewStage(dest, key, readJson(dest, 'contract.json'));
    console.error(
      key, stage.version,
      'DRC', stage.drc.totalCount,
      'ratlines', stage.ratlines,
      'verify', stage.verifyVerdict, stage.verifyExit,
      'joint', stage.jointVerdict, stage.jointExit
    );
  }
  const evidence = collect(dest);
  write('evidence.json', JSON.stringify(evidence, null, 2) + '\n');
  return replay(dest);
}

module.exports = {
  PROJECT_NAME,
  PROJECT_FILE,
  SHEET_REL,
  BOARD_REL,
  INTENT,
  STAGE_NAMES,
  DEVICES,
  stagePlan,
  expectedPins,
  blankProjectJson,
  parseDocHead,
  readProjectDocs,
  checkNative,
  sanitizeEvidence,
  freezeFromBaseline,
  reviewStage,
  collect,
  replay,
  run
};

if (require.main === module) {
  const [a, b] = process.argv.slice(2);
  try {
    const result = a === '--replay' ? replay(b) : run(a, b);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
