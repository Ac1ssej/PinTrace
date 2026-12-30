'use strict';
// Standalone offline UI & pure helpers for JointReview.review (pintrace/joint.html).
// Uses textContent and createElement exclusively for safe DOM rendering and prevents mixing demo and local files.
const JointUI = (() => {
  const engine = typeof module !== 'undefined' ? require('./engine') : (typeof PinTrace !== 'undefined' ? PinTrace : null);
  const chains = typeof module !== 'undefined' ? require('./chain') : (typeof ChainEngine !== 'undefined' ? ChainEngine : null);
  const compiler = typeof module !== 'undefined' ? require('./intent') : (typeof IntentCompiler !== 'undefined' ? IntentCompiler : null);
  const uartModel = typeof module !== 'undefined' ? require('./uart-model') : (typeof UartModel !== 'undefined' ? UartModel : null);
  const joint = typeof module !== 'undefined' ? require('./joint') : (typeof JointReview !== 'undefined' ? JointReview : null);

  const SCENARIOS = [
    { key: 'baseline', label: '01 冻结基准', stageIndex: 0, note: '基准版原理图与 PCB 同步，作为改前契约起点。' },
    { key: 'planned', label: '02 加测试点', stageIndex: 1, note: '按约定在 TX 上同步新增 TP1-1 并完成顶层连线。' },
    { key: 'swapped', label: '03 同步接反', stageIndex: 2, note: '原理图与 PCB 同步将 J1-3 与 J1-4 互换；图板互相一致，但违背改前冻结契约。' },
    { key: 'repaired', label: '04 保留修复', stageIndex: 3, note: '恢复 J1-3/J1-4 正确方向并保留获准的 TP1-1。' },
    { key: 'drift', label: '05 单侧漂移', stageIndex: 0, schematicStageIndex: 1, note: '单侧漂移对照：原理图采用 02 版（含 TP1-1=TX），PCB 仍停留在 01 基准版。' }
  ];

  const SLOT_LABELS = {
    contract: '冻结契约 (.json)',
    schematic: '原理图网表 (.net)',
    pcb: 'PCB 板文件 (.epcb2)'
  };

  function buildDemoNetlist(stage) {
    const byNet = new Map();
    for (const [pin, net] of Object.entries(stage.schematic || {})) {
      if (!net) continue;
      if (!byNet.has(net)) byNet.set(net, []);
      byNet.get(net).push(pin);
    }
    return [...byNet.entries()]
      .sort((a, b) => a[0] < b[0] ? -1 : 1)
      .map(([net, pins]) => '(\n' + net + '\n' + pins.slice().sort().join('\n') + '\n)')
      .join('\n') + '\n';
  }

  function buildDemoContract(record) {
    if (!engine || !chains || !compiler || !uartModel) throw Error('缺少 PinTrace 依赖模块');
    const baseBoardText = uartModel.board(record.stages[0], false);
    const parsed = engine.parse(baseBoardText, 'uart-baseline.epcb2');
    const contract = chains.freezeContract(parsed, compiler.contractOptions({ intent: record.intent }));
    if (record.contractFingerprint && contract.fingerprint !== record.contractFingerprint) {
      throw Error('演示契约指纹与 UART 记录不一致');
    }
    return contract;
  }

  function buildDemoScenario(record, scenarioKey, cutTx = false) {
    const def = SCENARIOS.find(s => s.key === scenarioKey) || SCENARIOS[2];
    const pcbStage = record.stages[def.stageIndex];
    const schStage = record.stages[def.schematicStageIndex ?? def.stageIndex];
    const contract = buildDemoContract(record);
    const schematicText = buildDemoNetlist(schStage);
    const pcbText = uartModel.board(pcbStage, Boolean(cutTx));
    const report = joint.review(contract, schematicText, pcbText);
    const hasNativeArchive = !cutTx && def.key !== 'drift';
    return {
      scenario: def,
      cutTx: Boolean(cutTx),
      contract,
      contractText: JSON.stringify(contract, null, 2),
      schematicText,
      pcbText,
      report,
      nativeArchive: hasNativeArchive ? {
        version: pcbStage.version,
        drcCount: pcbStage.drc?.totalCount ?? null,
        ratlines: pcbStage.ratlines ?? null,
        boardSHA256: pcbStage.boardSHA256,
        netSHA256: pcbStage.netSHA256
      } : null
    };
  }

  function checkLocalReadiness(sources, texts) {
    const keys = ['contract', 'schematic', 'pcb'];
    const localCount = keys.filter(k => sources[k] === 'local').length;
    if (localCount === 0) return { mode: 'demo', ready: true, missing: [] };
    const missing = keys.filter(k => sources[k] !== 'local' || !String(texts[k] || '').trim());
    if (missing.length) {
      return {
        mode: 'local',
        ready: false,
        mixed: keys.some(k => sources[k] === 'demo'),
        missing
      };
    }
    return { mode: 'local', ready: true, mixed: false, missing: [] };
  }

  function runLocalReview(contractText, schematicText, pcbText) {
    if (typeof contractText !== 'string' || !contractText.trim()) {
      throw Error('请提供冻结契约 JSON 文本');
    }
    let contract;
    try {
      contract = JSON.parse(contractText);
    } catch {
      throw Error('冻结契约 JSON 解析失败，请检查文件格式');
    }
    return joint.review(contract, schematicText, pcbText);
  }

  function formatIssueLoc(issue) {
    const parts = [];
    if (issue.pin) parts.push('引脚 ' + issue.pin);
    if (issue.at) parts.push('定位焊盘 ' + issue.at);
    if (issue.net) parts.push('网络 ' + issue.net);
    if (Array.isArray(issue.nets) && issue.nets.length) parts.push('网络 ' + issue.nets.join(' × '));
    if (issue.expected !== undefined || issue.actual !== undefined) {
      const exp = issue.expected === null ? '空网' : String(issue.expected ?? '—');
      const act = issue.actual === null ? '空网' : String(issue.actual ?? '—');
      parts.push('期望 ' + exp + ' → 实际 ' + act);
    }
    if (Number.isInteger(issue.layer)) parts.push('L' + issue.layer);
    if (Number.isFinite(issue.x) && Number.isFinite(issue.y)) parts.push('(' + issue.x + ', ' + issue.y + ') mil');
    if (Number.isInteger(issue.line)) parts.push('行 ' + issue.line);
    if (Array.isArray(issue.lines) && issue.lines.length > 1) parts.push('涉及行 ' + issue.lines.join('/'));
    if (issue.floating && issue.bridge?.lines?.length) parts.push('浮铜桥行 ' + issue.bridge.lines.join('/'));
    return parts.join(' · ');
  }

  function mount(doc) {
    const byId = id => doc.getElementById(id);
    const tabs = [...doc.querySelectorAll('#scenarioTabs button[data-scenario]')];
    const cutBtn = byId('cutTxBtn');
    const toggleLocalBtn = byId('toggleLocal');
    const localPanel = byId('localPanel');
    const downloadBtn = byId('downloadJson');
    const clearLocalBtn = byId('clearLocal');
    const runLocalBtn = byId('runLocal');
    const localHint = byId('localHint');
    const banner = byId('banner');
    const bannerTitle = byId('bannerTitle');
    const bannerDesc = byId('bannerDesc');
    const cardsEl = byId('cards');
    const reportEl = byId('report');

    const slotInputs = {
      contract: { file: byId('fileContract'), text: byId('textContract'), meta: byId('metaContract') },
      schematic: { file: byId('fileSchematic'), text: byId('textSchematic'), meta: byId('metaSchematic') },
      pcb: { file: byId('filePcb'), text: byId('textPcb'), meta: byId('metaPcb') }
    };

    const record = typeof uartRecord !== 'undefined' ? uartRecord : null;
    const state = {
      mode: 'demo',
      scenario: 'swapped',
      cutTx: false,
      sources: { contract: 'demo', schematic: 'demo', pcb: 'demo' },
      names: { contract: '', schematic: '', pcb: '' },
      lastReport: null,
      lastTag: 'swapped',
      nativeArchive: null,
      readToken: { contract: 0, schematic: 0, pcb: 0 }
    };

    function el(parent, tag, text, cls) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      parent.append(node);
      return node;
    }

    function clearConclusion(title, desc, kind = 'idle') {
      state.lastReport = null;
      downloadBtn.disabled = true;
      banner.className = 'banner ' + kind;
      bannerTitle.textContent = title;
      bannerDesc.textContent = desc;
      cardsEl.replaceChildren();
      reportEl.replaceChildren();
    }

    function syncTabUI() {
      const inDemo = state.mode === 'demo';
      for (const b of tabs) {
        b.setAttribute('aria-pressed', String(inDemo && b.dataset.scenario === state.scenario));
      }
      cutBtn.disabled = !inDemo;
      cutBtn.setAttribute('aria-pressed', String(inDemo && state.cutTx));
      cutBtn.textContent = state.cutTx ? '恢复实测 TX 走线' : '模拟切断 TX';
    }

    function renderCards(r, nativeArchive) {
      cardsEl.replaceChildren();
      const addCard = (kicker, title, detail, cls) => {
        const c = el(cardsEl, 'div', undefined, 'card ' + cls);
        el(c, 'span', kicker, 'kicker');
        el(c, 'b', title);
        el(c, 'small', detail);
      };

      const aligned = r.summary.logicalAligned;
      const compParts = [];
      if (r.comparison.moved.length) compParts.push('错网 ' + r.comparison.moved.length);
      if (r.comparison.added.length) compParts.push('仅 PCB ' + r.comparison.added.length);
      if (r.comparison.removed.length) compParts.push('仅原理图 ' + r.comparison.removed.length);
      if (r.comparison.renames.length) compParts.push('网名差 ' + r.comparison.renames.length);
      addCard(
        '原理图 ↔ PCB 一致性',
        aligned ? '逻辑网表一致' : '发现图板分歧',
        aligned
          ? '已连接网络 ' + r.comparison.oldNets + ' 组，引脚 ' + r.comparison.oldPins + ' 脚完全对齐'
          : (compParts.join(' · ') || ('状态 ' + r.comparison.status)),
        aligned ? 'ok' : 'risk'
      );

      const schOk = r.schematic.verdict === 'PASS';
      const pcbOk = r.pcb.verdict === 'PASS';
      const contractCls = (!schOk || !pcbOk)
        ? (r.schematic.verdict === 'FAIL' || r.pcb.verdict === 'FAIL' ? 'risk' : 'warn')
        : 'ok';
      const contractBits = [
        '原理图 ' + r.schematic.verdict,
        'PCB ' + r.pcb.verdict
      ];
      if (r.summary.swaps) contractBits.push('互换 ' + r.summary.swaps + ' 对');
      if (r.summary.accepted) contractBits.push('获准改动 ' + r.summary.accepted + ' 项');
      if (r.schematic.omittedNcPins.length) contractBits.push('网表省略空脚 ' + r.schematic.omittedNcPins.length + ' 脚（已由 PCB 核验）');
      addCard(
        '历史冻结契约 · ' + (r.contractFingerprint || '—'),
        schOk && pcbOk ? '双侧均符合契约' : '契约核对未通过',
        contractBits.join(' · '),
        contractCls
      );

      const cop = r.pcb.copper;
      const copSum = cop?.summary;
      const pcbCls = r.pcb.inspectExitCode === 5 ? 'risk' : r.pcb.inspectExitCode === 3 ? 'warn' : 'ok';
      const pcbTitle = r.pcb.inspectExitCode === 0
        ? '实铜连通 ' + copSum.connectedNets + '/' + copSum.multiPinNets + ' 网'
        : r.pcb.inspectExitCode === 3 ? '实铜证据不足' : '发现实铜故障';
      const pcbBits = copSum
        ? ['断路 ' + copSum.openNets, '短路 ' + copSum.foreignShorts, '焊盘冲突 ' + copSum.copperConflicts]
        : ['无铜层统计'];
      if (cop?.unsupported?.length) pcbBits.push('未建模 ' + cop.unsupported.length);
      if (nativeArchive) {
        pcbBits.push('历史留档 DRC ' + nativeArchive.drcCount + ' 项 / 飞线 ' + nativeArchive.ratlines + ' 条（' + nativeArchive.version + '，网页不运行 DRC）');
      } else {
        pcbBits.push('未运行原生 DRC');
      }
      addCard('PCB 实铜与原生记录', pcbTitle, pcbBits.join(' · '), pcbCls);
    }

    function renderReport(r, metaDesc, nativeArchive) {
      state.lastReport = r;
      downloadBtn.disabled = false;

      const kind = r.exitCode === 0 ? 'pass' : r.exitCode === 3 ? 'indeterminate' : 'fail';
      const label = r.exitCode === 0
        ? '通过 · PASS / 0'
        : r.exitCode === 3
          ? '无法判定 · INDETERMINATE / 3'
          : r.exitCode === 5 ? '物理退回 · FAIL / 5' : '退回 · FAIL / 4';
      banner.className = 'banner ' + kind;
      bannerTitle.textContent = label + (r.issues.length ? ' · ' + r.issues.length + ' 项待处理' : '');
      bannerDesc.textContent = metaDesc;

      renderCards(r, nativeArchive);
      reportEl.replaceChildren();

      const sideNames = { comparison: '图板分歧', schematic: '原理图契约', pcb: 'PCB 核验' };
      const errors = r.issues.filter(i => i.severity === 'error');
      const indets = r.issues.filter(i => i.severity === 'indeterminate');

      if (errors.length) {
        const panel = el(reportEl, 'article', undefined, 'panel priority');
        el(panel, 'h2', '拦截项与定位明细（' + errors.length + '）');
        for (const item of errors) {
          const row = el(panel, 'div', undefined, 'issue');
          el(row, 'span', (sideNames[item.side] || item.side) + ' · ' + item.code, 'badge ' + item.side);
          const body = el(row, 'div', undefined, 'issue-body');
          el(body, 'div', item.message, 'issue-title');
          const loc = formatIssueLoc(item);
          if (loc) el(body, 'div', loc, 'issue-meta');
        }
      }

      if (indets.length) {
        const panel = el(reportEl, 'article', undefined, 'panel warn');
        el(panel, 'h2', '证据不足项（' + indets.length + '）');
        for (const item of indets) {
          const row = el(panel, 'div', undefined, 'issue');
          el(row, 'span', (sideNames[item.side] || item.side) + ' · ' + item.code, 'badge indet');
          const body = el(row, 'div', undefined, 'issue-body');
          el(body, 'div', item.message, 'issue-title');
          const loc = formatIssueLoc(item);
          if (loc) el(body, 'div', loc, 'issue-meta');
        }
      }

      const accepted = r.pcb.accepted || [];
      if (accepted.length || r.schematic.omittedNcPins.length) {
        const panel = el(reportEl, 'article', undefined, 'panel ok');
        el(panel, 'h2', '已核准变动与空脚留证');
        const kvWrap = el(panel, 'div', undefined, 'kv-row');
        for (const a of accepted) {
          const txt = a.code + ' · ' + (a.pin || '') + (a.net ? '=' + a.net : a.to ? ' → ' + a.to : '');
          el(kvWrap, 'span', txt, 'kv');
        }
        if (r.schematic.omittedNcPins.length) {
          el(kvWrap, 'span', 'Protel2 网表省略空脚，留存情况见 PCB 结果 · ' + r.schematic.omittedNcPins.join('、'), 'kv');
        }
        if (r.schematic.ignoredPhysicalIndeterminate.length) {
          el(kvWrap, 'span', '原理图略过物理项（PCB 已执行）：' + r.schematic.ignoredPhysicalIndeterminate.join('、'), 'kv');
        }
      }

      const proofPanel = el(reportEl, 'article', undefined, 'panel proof');
      const det = el(proofPanel, 'details');
      el(det, 'summary', '查看可导出复核 JSON 摘要');
      el(det, 'pre', JSON.stringify({
        schema: r.schema,
        contractFingerprint: r.contractFingerprint,
        exitCode: r.exitCode,
        verdict: r.verdict,
        summary: r.summary,
        issues: r.issues,
        nativeArchive: nativeArchive || null
      }, null, 2));
    }

    function loadDemo(scenarioKey, cutTx = false) {
      if (!record) {
        clearConclusion('缺少演示数据', '未加载 evidence/UART-loop.js，请使用「导入本地三件套」上传本机文件。', 'indeterminate');
        return;
      }
      state.mode = 'demo';
      for (const key of Object.keys(state.readToken)) state.readToken[key]++;
      state.scenario = scenarioKey;
      state.cutTx = Boolean(cutTx);
      state.sources = { contract: 'demo', schematic: 'demo', pcb: 'demo' };
      state.names = { contract: '', schematic: '', pcb: '' };
      syncTabUI();
      try {
        const built = buildDemoScenario(record, scenarioKey, cutTx);
        state.nativeArchive = built.nativeArchive;
        state.lastTag = 'uart-' + built.scenario.key + (built.cutTx ? '-cut' : '');
        slotInputs.contract.text.value = built.contractText;
        slotInputs.schematic.text.value = built.schematicText;
        slotInputs.pcb.text.value = built.pcbText;
        slotInputs.contract.file.value = '';
        slotInputs.schematic.file.value = '';
        slotInputs.pcb.file.value = '';
        slotInputs.contract.meta.textContent = '当前：UART 演示契约（' + built.contract.fingerprint + '）';
        slotInputs.schematic.meta.textContent = '当前：演示网表（' + built.scenario.label + '）';
        slotInputs.pcb.meta.textContent = '当前：演示板图（' + built.scenario.label + (built.cutTx ? ' · 模拟断 TX' : '') + '）';
        localHint.textContent = '正在展示公开 UART 演示快照；上传或编辑任意一栏将自动切换为本地模式并清除旧结论。';
        const desc = built.scenario.note + (built.cutTx ? ' 已模拟移除 120 mil 顶层 TX 走线，未运行原生 DRC。' : '');
        renderReport(built.report, desc, built.nativeArchive);
      } catch (err) {
        clearConclusion('演示加载失败', err.message || String(err), 'fail');
      }
    }

    function markSlotLocal(slotKey, sourceName) {
      state.mode = 'local';
      state.cutTx = false;
      state.nativeArchive = null;
      state.sources[slotKey] = 'local';
      if (sourceName) state.names[slotKey] = sourceName;
      slotInputs[slotKey].meta.textContent = '本地：' + (state.names[slotKey] || '手动粘贴文本');
      // Immediately clear stale conclusion on any input change!
      syncTabUI();
      evaluateLocal();
    }

    function evaluateLocal() {
      const texts = {
        contract: slotInputs.contract.text.value,
        schematic: slotInputs.schematic.text.value,
        pcb: slotInputs.pcb.text.value
      };
      const readiness = checkLocalReadiness(state.sources, texts);
      if (readiness.mode === 'demo') {
        localHint.textContent = '当前仍为公开 UART 演示数据；请先选择或粘贴三份本机文件再执行本地复核。';
        return;
      }
      if (!readiness.ready) {
        const missingNames = readiness.missing.map(k => SLOT_LABELS[k]).join('、');
        const msg = readiness.mixed
          ? '已导入本地文件，为避免混用演示数据，请补齐其余本地文件：' + missingNames
          : '请补齐本地输入：' + missingNames;
        localHint.textContent = msg;
        clearConclusion('待补齐本地三件套', msg, 'idle');
        return;
      }
      localHint.textContent = '三份本地输入已就绪，正在执行离线联合复核…';
      try {
        const report = runLocalReview(texts.contract, texts.schematic, texts.pcb);
        state.lastTag = 'local-joint-review';
        localHint.textContent = '本地三件套复核完成（离线运行，未运行原生 DRC）。';
        renderReport(report, '基于本机三份文件离线复核；契约指纹 ' + (report.contractFingerprint || '—') + '，未运行原生 DRC。', null);
      } catch (err) {
        const msg = err.message || String(err);
        localHint.textContent = '输入校验未通过：' + msg;
        clearConclusion('输入无效，无法复核', msg, 'fail');
      }
    }

    toggleLocalBtn.onclick = () => {
      localPanel.hidden = !localPanel.hidden;
      toggleLocalBtn.setAttribute('aria-expanded', String(!localPanel.hidden));
      toggleLocalBtn.textContent = localPanel.hidden ? '导入本地三件套' : '收起本地导入 ↑';
    };

    for (const btn of tabs) {
      btn.onclick = () => loadDemo(btn.dataset.scenario, false);
    }

    cutBtn.onclick = () => {
      if (state.mode !== 'demo') return;
      loadDemo(state.scenario, !state.cutTx);
    };

    clearLocalBtn.onclick = () => loadDemo('swapped', false);

    runLocalBtn.onclick = () => evaluateLocal();

    for (const key of ['contract', 'schematic', 'pcb']) {
      const { file, text, meta } = slotInputs[key];
      text.addEventListener('input', () => {
        state.readToken[key]++;
        file.value = '';
        state.names[key] = '手动粘贴文本';
        markSlotLocal(key, '手动粘贴文本');
      });
      file.addEventListener('change', () => {
        const picked = file.files && file.files[0];
        if (!picked) return;
        const token = ++state.readToken[key];
        text.value = '';
        state.nativeArchive = null;
        state.mode = 'local';
        state.cutTx = false;
        state.sources[key] = 'local';
        state.names[key] = picked.name;
        meta.textContent = '正在读取：' + picked.name + '…';
        syncTabUI();
        clearConclusion('正在读取本地文件…', '已清除旧结论，正在读取 ' + picked.name, 'idle');
        const reader = new FileReader();
        reader.onload = () => {
          if (state.readToken[key] !== token) return;
          text.value = String(reader.result || '');
          markSlotLocal(key, picked.name);
        };
        reader.onerror = () => {
          if (state.readToken[key] !== token) return;
          meta.textContent = '读取失败：' + picked.name;
          clearConclusion('文件读取失败', '无法读取 ' + picked.name + '，请重新选择文件。', 'fail');
        };
        reader.readAsText(picked, 'utf8');
      });
    }

    downloadBtn.onclick = () => {
      if (!state.lastReport) return;
      const blob = new Blob([JSON.stringify(state.lastReport, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = 'pintrace-joint-' + state.lastTag + '.json';
      doc.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // Expose read-only inspection hook for browser smoke tests without leaking mutators
    globalThis.__jointUiState = () => ({
      mode: state.mode,
      scenario: state.scenario,
      cutTx: state.cutTx,
      sources: { ...state.sources },
      lastReport: state.lastReport
    });

    loadDemo('swapped', false);
  }

  if (typeof document !== 'undefined') mount(document);

  return {
    SCENARIOS,
    buildDemoNetlist,
    buildDemoContract,
    buildDemoScenario,
    checkLocalReadiness,
    runLocalReview,
    formatIssueLoc
  };
})();
if (typeof module !== 'undefined') module.exports = JointUI;
