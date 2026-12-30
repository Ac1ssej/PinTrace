'use strict';
// Universal Node.js & standalone browser joint schematic + PCB review engine.
// Compares current Protel2 schematic (.net) against current EasyEDA Pro PCB (.epcb2)
// and verifies both independently against a pre-revision frozen pintrace.contract/v1.
const JointReview = (() => {
  const engine = typeof module !== 'undefined' ? require('./engine') : (typeof PinTrace !== 'undefined' ? PinTrace : null);
  const chains = typeof module !== 'undefined' ? require('./chain') : (typeof ChainEngine !== 'undefined' ? ChainEngine : null);

  const SCHEMA = 'pintrace.joint/v1';
  const PHYSICAL_FAILURE_CODES = new Set([
    'PAD_COPPER_CONFLICT',
    'FOREIGN_COPPER_SHORT',
    'PHYSICAL_OPEN_CIRCUIT',
    'PCB_PHYSICAL_OPEN_CIRCUIT',
    'SHORTS_TRUNCATED'
  ]);
  const SCHEMATIC_IGNORED_PHYSICAL_INDETERMINATE = new Set([
    'NO_BOARD_GEOMETRY',
    'NO_WIDTH_EVIDENCE'
  ]);

  function padLocator(pcbParsed, pin) {
    if (!pin || !pcbParsed?.layout) return {};
    const list = pcbParsed.layout.byPin?.get(pin);
    const pad = Array.isArray(list) && list.length
      ? list[0]
      : (pcbParsed.layout.points || []).find(p => p.pin === pin);
    if (!pad) return {};
    const loc = {};
    if (Number.isFinite(pad.x)) loc.x = pad.x;
    if (Number.isFinite(pad.y)) loc.y = pad.y;
    if (Number.isInteger(pad.layer)) loc.layer = pad.layer;
    if (Number.isInteger(pad.line)) loc.line = pad.line;
    return loc;
  }

  function compact(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) out[k] = v;
    }
    return out;
  }

  function swapPartnerMap(swaps) {
    const map = new Map();
    for (const sw of swaps || []) {
      if (Array.isArray(sw.pins) && sw.pins.length === 2) {
        map.set(sw.pins[0], sw.pins[1]);
        map.set(sw.pins[1], sw.pins[0]);
      }
    }
    return map;
  }

  function projectSchematicVerification(contract, rawSch) {
    const ncPins = new Set((contract.pins || []).filter(p => p.unconnected).map(p => p.pin));
    const omittedNcPins = [];
    const violations = [];
    for (const v of rawSch.violations || []) {
      if (v.code === 'MISSING_LOCKED_PIN' && v.expected === null && v.actual === 'missing' && ncPins.has(v.pin)) {
        omittedNcPins.push(v.pin);
        continue;
      }
      violations.push(v);
    }
    omittedNcPins.sort();

    const ignoredPhysicalIndeterminate = [];
    const indeterminate = [];
    for (const item of rawSch.indeterminate || []) {
      if (SCHEMATIC_IGNORED_PHYSICAL_INDETERMINATE.has(item.code)) {
        if (!ignoredPhysicalIndeterminate.includes(item.code)) ignoredPhysicalIndeterminate.push(item.code);
        continue;
      }
      indeterminate.push(item);
    }

    const verdict = violations.length ? 'FAIL' : indeterminate.length ? 'INDETERMINATE' : 'PASS';
    return {
      schema: rawSch.schema,
      contractFingerprint: rawSch.contractFingerprint,
      verdict,
      passed: verdict === 'PASS',
      summary: {
        ...rawSch.summary,
        violations: violations.length,
        indeterminate: indeterminate.length
      },
      swaps: rawSch.swaps || [],
      violations,
      accepted: rawSch.accepted || [],
      indeterminate,
      omittedNcPins,
      ignoredPhysicalIndeterminate
    };
  }

  function violationMessage(sideLabel, v, swapPartners) {
    const partner = v.pin ? swapPartners.get(v.pin) : null;
    const swapHint = partner ? `（与 ${partner} 互换）` : '';
    switch (v.code) {
      case 'PIN_NET_CHANGED':
        return `${sideLabel}引脚 ${v.pin} 违背冻结契约：期望 ${v.expected}，实际 ${v.actual}${swapHint}`;
      case 'NC_PIN_CONNECTED':
        return `${sideLabel}空网引脚 ${v.pin} 被意外接入网络 ${v.actual}`;
      case 'PIN_UNCONNECTED':
        return `${sideLabel}引脚 ${v.pin} 未连接，期望网络 ${v.expected}`;
      case 'MISSING_LOCKED_PIN':
        return v.expected === null
          ? `${sideLabel}缺少冻结的空网引脚 ${v.pin}`
          : `${sideLabel}缺少冻结引脚 ${v.pin}（期望网络 ${v.expected}）`;
      case 'ADDITION_WRONG_NET':
        return `${sideLabel}允许新增引脚 ${v.pin} 接入错误网络：期望 ${v.expected}，实际 ${v.actual ?? '空网'}`;
      case 'REMOVED_PIN_RECONNECTED':
        return `${sideLabel}已允许移除的引脚 ${v.pin} 仍连接到 ${v.actual}`;
      case 'PEER_SET_CHANGED': {
        const parts = [];
        if (v.lost?.length) parts.push(`缺少 ${v.lost.join('、')}`);
        if (v.unexpected?.length) parts.push(`意外接入 ${v.unexpected.join('、')}`);
        return `${sideLabel}引脚 ${v.pin}（${v.net}）同网成员变化：${parts.join('；')}`;
      }
      case 'SIGNAL_CHAIN_NET_CHANGED':
        return `${sideLabel}引脚 ${v.pin} 的串联路径在 ${v.at} 处网名不符，期望 ${v.expected}，实际 ${v.actual}`;
      case 'SIGNAL_CHAIN_RETARGETED':
      case 'SIGNAL_CHAIN_BROKEN': {
        const path=(e,end)=>{
          const pins=(e.steps||[]).flatMap(s=>[s.entry,s.exit]);
          if(pins[pins.length-1]!==end)pins.push(end);
          const label=e.terminal==='single-pin'?'单引脚网':'回到已访问网络';
          return pins.join(' → ')+(e.terminal?'（'+label+' '+(e.endNet??e.net)+'）':'');
        };
        const parts=[];
        if(v.broken?.length)parts.push('缺少原路径 '+v.broken.map(c=>path(c,c.to)).join('、'));
        if(v.retargeted?.length)parts.push('出现新路径 '+v.retargeted.map(e=>path(e,e.pin)).join('、'));
        return `${sideLabel}引脚 ${v.pin}（${v.net}）信号路径变化，${parts.join('，')}`;
      }
      case 'TRACE_TOO_NARROW':
        return `${sideLabel}网络 ${v.net} 第 ${v.line} 行（L${v.layer}）线宽 ${v.actual} mil 小于契约下限 ${v.minimum} mil`;
      case 'PAD_COPPER_CONFLICT':
        return `${sideLabel}焊盘 ${v.pin}（${v.net || '空网'}）与异网实铜 ${(v.copperNets || []).join('、')} 冲突`;
      case 'FOREIGN_COPPER_SHORT':
        return v.floating
          ? `${sideLabel}存在无网名浮铜跨接短路：${(v.nets || []).join(' × ')}（L${v.layer}，桥接行 ${(v.bridge?.lines || []).join('/')}）`
          : `${sideLabel}存在异网实铜接触：${(v.nets || []).join(' × ')}（L${v.layer}，坐标 (${v.x}, ${v.y})）`;
      case 'PHYSICAL_OPEN_CIRCUIT':
      case 'PCB_PHYSICAL_OPEN_CIRCUIT':
        return `${sideLabel}网络 ${v.net} 物理铜断路，分为 ${v.islandCount} 个孤岛`;
      case 'SHORTS_TRUNCATED':
        return `${sideLabel}疑似异网接触数量超过单板报告上限，存在截断风险`;
      default:
        return `${sideLabel}违反契约规则 ${v.code}`;
    }
  }

  function indeterminateMessage(sideLabel, item) {
    switch (item.code) {
      case 'UNSUPPORTED_COPPER':
        return `${sideLabel}第 ${item.line} 行存在未建模铜层图元（${item.type || '未知'} / ${item.reason || 'unsupported'}），无法判定安全`;
      case 'COPPER_INDETERMINATE':
        return `${sideLabel}网络 ${item.net || '未知'} 物理连通性证据不足（${item.reason || 'indeterminate'}）`;
      case 'UNROUTED_BOARD':
        return `${sideLabel}未检测到有效铜层布线，无法验证物理连通性`;
      case 'NC_PAD_UNLOCATED':
        return `${sideLabel}无法定位空网焊盘 ${item.pin} 的物理坐标`;
      case 'NO_WIDTH_EVIDENCE':
        return `${sideLabel}缺少网络 ${item.net || ''} 可核对线宽的走线记录`.trim();
      case 'INCOMPLETE_TRACK':
        return `${sideLabel}第 ${item.line} 行走线记录不完整，无法核对`;
      case 'NO_MULTIPIN_EVIDENCE':
        return `${sideLabel}网络 ${item.net} 缺少多引脚连通证据`;
      case 'NO_CONNECTED_TARGET':
        return `${sideLabel}冻结目标缺少已连接网络，无法验证物理连通`;
      default:
        return `${sideLabel}存在未决证据 ${item.code}`;
    }
  }

  function mapViolationIssue(side, sideLabel, v, pcbParsed, swapPartners) {
    const base = {
      code: v.code,
      severity: 'error',
      side,
      message: violationMessage(sideLabel, v, swapPartners)
    };
    const padLoc = padLocator(pcbParsed, v.at || v.pin);
    if (v.pin) base.pin = v.pin;
    if (v.at) base.at = v.at;
    if (v.net) base.net = v.net;
    if (v.nets) base.nets = v.nets;
    if (v.expected !== undefined) base.expected = v.expected;
    if (v.actual !== undefined) base.actual = v.actual;
    if (v.minimum !== undefined) base.expected = v.minimum;
    if (v.lost) base.lost = v.lost;
    if (v.unexpected) base.unexpected = v.unexpected;
    if (v.broken) base.broken = v.broken;
    if (v.retargeted) base.retargeted = v.retargeted;
    if (v.copperNets) base.copperNets = v.copperNets;
    if (v.islandCount !== undefined) base.islandCount = v.islandCount;
    if (v.islands) base.islands = v.islands;
    if (v.floating) base.floating = true;
    if (v.bridge) base.bridge = v.bridge;
    if (v.lines) base.lines = v.lines;

    const line = Number.isInteger(v.line)
      ? v.line
      : (Array.isArray(v.lines) && Number.isInteger(v.lines[0]) ? v.lines[0] : padLoc.line);
    const layer = Number.isInteger(v.layer) ? v.layer : padLoc.layer;
    const x = Number.isFinite(v.x) ? v.x : (Array.isArray(v.start) && Number.isFinite(v.start[0]) ? v.start[0] : padLoc.x);
    const y = Number.isFinite(v.y) ? v.y : (Array.isArray(v.start) && Number.isFinite(v.start[1]) ? v.start[1] : padLoc.y);

    if (line !== undefined) base.line = line;
    if (layer !== undefined) base.layer = layer;
    if (x !== undefined) base.x = x;
    if (y !== undefined) base.y = y;

    // For open-circuit issues without top-level x/y/layer, populate from first island pad for fast navigation
    if ((v.code === 'PHYSICAL_OPEN_CIRCUIT' || v.code === 'PCB_PHYSICAL_OPEN_CIRCUIT') && Array.isArray(v.islands) && v.islands[0]?.[0]) {
      const p0 = v.islands[0][0];
      if (base.pin === undefined && p0.pin) base.pin = p0.pin;
      const p0Loc = padLocator(pcbParsed, p0.pin);
      if (base.x === undefined && Number.isFinite(p0.x)) base.x = p0.x;
      if (base.y === undefined && Number.isFinite(p0.y)) base.y = p0.y;
      if (base.layer === undefined && Number.isInteger(p0.layer)) base.layer = p0.layer;
      if (base.line === undefined && p0Loc.line !== undefined) base.line = p0Loc.line;
    }

    return compact(base);
  }

  function mapIndeterminateIssue(side, sideLabel, item, pcbParsed) {
    const padLoc = item.pin ? padLocator(pcbParsed, item.pin) : {};
    return compact({
      code: item.code,
      severity: 'indeterminate',
      side,
      pin: item.pin,
      net: item.net,
      reason: item.reason,
      type: item.type,
      line: Number.isInteger(item.line) ? item.line : padLoc.line,
      layer: Number.isInteger(item.layer) ? item.layer : padLoc.layer,
      x: Number.isFinite(item.x) ? item.x : padLoc.x,
      y: Number.isFinite(item.y) ? item.y : padLoc.y,
      message: indeterminateMessage(sideLabel, item)
    });
  }

  function collectComparisonIssues(diff, pcbParsed) {
    const issues = [];
    for (const m of diff.moved || []) {
      const loc = padLocator(pcbParsed, m.pin);
      issues.push(compact({
        code: 'SCH_PCB_PIN_NET_MISMATCH',
        severity: 'error',
        side: 'comparison',
        pin: m.pin,
        expected: m.before,
        actual: m.after,
        ...loc,
        message: `原理图与 PCB 分歧：引脚 ${m.pin} 原理图在 ${m.before}，PCB 在 ${m.after}`
      }));
    }
    for (const a of diff.added || []) {
      const loc = padLocator(pcbParsed, a.pin);
      issues.push(compact({
        code: 'SCH_PCB_PCB_ONLY_PIN',
        severity: 'error',
        side: 'comparison',
        pin: a.pin,
        net: a.net,
        expected: null,
        actual: a.net,
        ...loc,
        message: `原理图与 PCB 分歧：PCB 引脚 ${a.pin} 接入 ${a.net}，但原理图网表未连接该脚`
      }));
    }
    for (const r of diff.removed || []) {
      const loc = padLocator(pcbParsed, r.pin);
      const actual = pcbParsed.unconnected.has(r.pin) ? null : 'missing';
      issues.push(compact({
        code: 'SCH_PCB_SCHEMATIC_ONLY_PIN',
        severity: 'error',
        side: 'comparison',
        pin: r.pin,
        net: r.net,
        expected: r.net,
        actual,
        ...loc,
        message: actual === null
          ? `原理图与 PCB 分歧：原理图引脚 ${r.pin} 接入 ${r.net}，但 PCB 中为空网焊盘`
          : `原理图与 PCB 分歧：原理图引脚 ${r.pin} 接入 ${r.net}，但 PCB 中缺少该焊盘`
      }));
    }
    for (const rn of diff.renames || []) {
      const firstPin = rn.pins?.[0];
      const loc = firstPin ? padLocator(pcbParsed, firstPin) : {};
      issues.push(compact({
        code: 'SCH_PCB_NET_NAME_MISMATCH',
        severity: 'error',
        side: 'comparison',
        pin: firstPin,
        net: rn.before,
        expected: rn.before,
        actual: rn.after,
        pins: rn.pins,
        ...loc,
        message: `原理图与 PCB 网络名不一致：原理图为 ${rn.before}，PCB 为 ${rn.after}（涉及 ${rn.pins.join('、')}）`
      }));
    }
    if (diff.status !== 'same' && !issues.length) {
      issues.push({
        code: 'SCH_PCB_DIVERGENCE',
        severity: 'error',
        side: 'comparison',
        expected: 'same',
        actual: diff.status,
        message: `原理图与 PCB 逻辑网表存在分歧（状态：${diff.status}）`
      });
    }
    return issues;
  }

  function review(contract, schematicText, pcbText) {
    if (!engine || !chains) throw Error('JointReview 缺少依赖 PinTrace 或 ChainEngine');
    if (!contract || typeof contract !== 'object' || Array.isArray(contract)) {
      throw Error('无效的冻结契约对象，需要 pintrace.contract/v1');
    }
    if (typeof schematicText !== 'string' || !schematicText.trim()) {
      throw Error('原理图输入必须为非空的 Protel2 (.net) 网表文本');
    }
    if (typeof pcbText !== 'string' || !pcbText.trim()) {
      throw Error('PCB 输入必须为非空的嘉立创专业版 (.epcb2) 文件文本');
    }

    const prepared = engine.prepare(schematicText, pcbText);
    const [schParsed, pcbParsed] = prepared.parsed;
    if (schParsed.stats?.format !== 'Protel2') {
      throw Error('原理图输入必须为 Protel2 (.net) 网表，不能传入板文件');
    }
    if (pcbParsed.stats?.format !== 'epcb2') {
      throw Error('PCB 输入必须为嘉立创专业版 (.epcb2) 文件，不能传入纯网表');
    }

    // 1. Validate historical contract on PCB first (validates fingerprint, schema, literal targets, physical checks)
    // The standalone scope is narrower than joint's whole-board coverage.
    // Keep the archived joint/v1 report shape and the board-wide check below.
    const {requiredCopperNets: _standaloneScope, ...pcbVerification} = chains.verifyContract(contract, pcbParsed);
    // 2. Validate historical contract logically on schematic (same unmodified contract; filter only Protel2-inherent NC/geometry noise)
    const rawSchematicVerification = chains.verifyContract(contract, schParsed);
    const schematicVerification = projectSchematicVerification(contract, rawSchematicVerification);
    // 3. Compare current schematic vs current PCB logically
    const rawComparison = prepared();

    const issues = [];
    // Comparison divergence issues
    issues.push(...collectComparisonIssues(rawComparison, pcbParsed));

    // Schematic contract issues (logical only)
    const schSwapPartners = swapPartnerMap(schematicVerification.swaps);
    for (const v of schematicVerification.violations) {
      issues.push(mapViolationIssue('schematic', '原理图', v, pcbParsed, schSwapPartners));
    }
    for (const item of schematicVerification.indeterminate) {
      issues.push(mapIndeterminateIssue('schematic', '原理图', item, pcbParsed));
    }

    // PCB contract issues (logical + physical)
    const pcbSwapPartners = swapPartnerMap(pcbVerification.swaps);
    const reportedOpenNets = new Set();
    const reportedShortKeys = new Set();
    const reportedConflictPins = new Set();
    const reportedUnsupportedKeys = new Set();
    const reportedIndetNets = new Set();
    let hasUnroutedReported = false;

    for (const v of pcbVerification.violations) {
      if (v.code === 'PHYSICAL_OPEN_CIRCUIT' && v.net) reportedOpenNets.add(v.net);
      if (v.code === 'FOREIGN_COPPER_SHORT') {
        reportedShortKeys.add(JSON.stringify([v.layer, v.nets, v.x, v.y, v.lines]));
      }
      if (v.code === 'PAD_COPPER_CONFLICT' && v.pin) reportedConflictPins.add(v.pin);
      issues.push(mapViolationIssue('pcb', 'PCB', v, pcbParsed, pcbSwapPartners));
    }
    for (const item of pcbVerification.indeterminate) {
      if (item.code === 'UNROUTED_BOARD') hasUnroutedReported = true;
      if (item.code === 'UNSUPPORTED_COPPER') {
        reportedUnsupportedKeys.add(JSON.stringify([item.reason, item.type, item.layer, item.line, item.pin || item.net || '']));
      }
      if (item.code === 'COPPER_INDETERMINATE' && item.net) reportedIndetNets.add(item.net);
      issues.push(mapIndeterminateIssue('pcb', 'PCB', item, pcbParsed));
    }

    // Board-level physical safety net: physical opens, shorts, conflicts, or unknown copper evidence on PCB
    // must never pass green even if they occur outside contract.targets or with relaxed contract flags.
    const pcbInspect = engine.inspectFile(pcbParsed, 'PCB');
    const pcbCopper = pcbInspect.copper;
    if (pcbCopper) {
      if (pcbCopper.summary?.shortsTruncated) {
        issues.push(mapViolationIssue('pcb', 'PCB', { code: 'SHORTS_TRUNCATED' }, pcbParsed, pcbSwapPartners));
      }
      for (const o of pcbCopper.opens || []) {
        if (reportedOpenNets.has(o.net)) continue;
        reportedOpenNets.add(o.net);
        issues.push(mapViolationIssue('pcb', 'PCB', { code: 'PCB_PHYSICAL_OPEN_CIRCUIT', ...o }, pcbParsed, pcbSwapPartners));
      }
      for (const s of pcbCopper.shorts || []) {
        const k = JSON.stringify([s.layer, s.nets, s.x, s.y, s.lines]);
        if (reportedShortKeys.has(k)) continue;
        reportedShortKeys.add(k);
        issues.push(mapViolationIssue('pcb', 'PCB', { code: 'FOREIGN_COPPER_SHORT', ...s }, pcbParsed, pcbSwapPartners));
      }
      for (const c of pcbCopper.conflicts || []) {
        if (reportedConflictPins.has(c.pin)) continue;
        reportedConflictPins.add(c.pin);
        issues.push(mapViolationIssue('pcb', 'PCB', {
          code: 'PAD_COPPER_CONFLICT',
          pin: c.pin, net: c.net, x: c.x, y: c.y, layer: c.layer, line: c.line,
          copperNets: [...new Set((c.copperHits || []).map(h => h.net))],
          copperHits: c.copperHits, possibleNetTie: c.possibleNetTie
        }, pcbParsed, pcbSwapPartners));
      }
      if (!pcbCopper.hasRouting && !hasUnroutedReported) {
        issues.push(mapIndeterminateIssue('pcb', 'PCB', {
          code: 'UNROUTED_BOARD',
          reason: 'candidate board has no copper tracks/vias/fills'
        }, pcbParsed));
      }
      for (const u of pcbCopper.unsupported || []) {
        const k = JSON.stringify([u.reason, u.type, u.layer, u.line, u.pin || u.net || '']);
        if (reportedUnsupportedKeys.has(k)) continue;
        reportedUnsupportedKeys.add(k);
        issues.push(mapIndeterminateIssue('pcb', 'PCB', { code: 'UNSUPPORTED_COPPER', ...u }, pcbParsed));
      }
      for (const ind of pcbCopper.indeterminate || []) {
        if (ind.net && reportedIndetNets.has(ind.net)) continue;
        if (ind.net) reportedIndetNets.add(ind.net);
        issues.push(mapIndeterminateIssue('pcb', 'PCB', { code: 'COPPER_INDETERMINATE', ...ind }, pcbParsed));
      }
    }

    const errorIssues = issues.filter(i => i.severity === 'error');
    const indetIssues = issues.filter(i => i.severity === 'indeterminate');
    const hasPhysicalFailure = errorIssues.some(i => PHYSICAL_FAILURE_CODES.has(i.code));
    const exitCode = hasPhysicalFailure ? 5 : errorIssues.length ? 4 : indetIssues.length ? 3 : 0;
    const verdict = exitCode === 0 ? 'PASS' : exitCode === 3 ? 'INDETERMINATE' : 'FAIL';

    const comparison = {
      status: rawComparison.status,
      inputs: rawComparison.inputs,
      oldNets: rawComparison.oldNets,
      newNets: rawComparison.newNets,
      oldPins: rawComparison.oldPins,
      newPins: rawComparison.newPins,
      splits: rawComparison.splits,
      merges: rawComparison.merges,
      added: rawComparison.added,
      removed: rawComparison.removed,
      renames: rawComparison.renames,
      moved: rawComparison.moved
    };

    return {
      schema: SCHEMA,
      contractFingerprint: contract.fingerprint || null,
      exitCode,
      verdict,
      passed: verdict === 'PASS',
      summary: {
        status: comparison.status,
        logicalAligned: comparison.status === 'same',
        issues: issues.length,
        failures: errorIssues.length,
        indeterminate: indetIssues.length,
        schematicVerdict: schematicVerification.verdict,
        pcbVerdict: pcbVerification.verdict,
        pcbInspectExitCode: pcbInspect.exitCode,
        swaps: Math.max(schematicVerification.swaps.length, pcbVerification.swaps.length),
        accepted: pcbVerification.accepted.length
      },
      issues,
      comparison,
      schematic: schematicVerification,
      pcb: {
        ...pcbVerification,
        inspectExitCode: pcbInspect.exitCode,
        copper: pcbCopper
      }
    };
  }

  return { schema: SCHEMA, review };
})();
if (typeof module !== 'undefined') module.exports = JointReview;
