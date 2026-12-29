'use strict';
// Deterministic Chinese & English ECO intent compiler.
// Translates concise engineer rules into reviewable PinTrace contract options.
// Zero LLM calls; fails closed on unrecognized clauses so intent is never silently dropped.
const IntentCompiler = (() => {

  function splitClauses(text) {
    return String(text || '')
      .split(/[\r\n;；。]+/)
      .flatMap(part => part.split(/(?:,|，)(?=\s*(?:保护|锁定|保持|冻结|允许|新增|移除|删除|改名|重命名|检查|要求|最小线宽|追踪|(?:protect|lock|keep|freeze|allow|permit|trace|require|check)\b))/i))
      .map(s => s.trim())
      .filter(Boolean);
  }

  function extractTokensStrict(str) {
    // Signs belong to names such as +5V, D+ and D-. Never split or trim them.
    const cleaned = str.replace(/(?:接口|器件|引脚|网络|信号|和|与|以及|的|连接|定义|链路|关系|保持不变|不变)/g, ' ');
    const parts = cleaned.split(/[\s,，、]+/).filter(s => s && !/^(?:and|with|pins?|nets?|interfaces?|unchanged)$/i.test(s));
    const valid = [];
    for (const part of parts) {
      if (!/^[+-]?[A-Za-z0-9_.$]+(?:-[A-Za-z0-9_.$]+)*[+-]?$/.test(part)) return null;
      if (!valid.includes(part)) valid.push(part);
    }
    return valid.length ? valid : null;
  }

  function compileIntent(text, opts = {}) {
    const strict = opts.strict !== false;
    const clauses = splitClauses(text);
    if (!clauses.length) throw Error('请输入至少一条改板保护要求');

    const targets = [];
    const networkTargets = [];
    const allow = { addPins: [], removePins: [], renameNets: [], allowPinMoves: [] };
    const checks = {
      checkSeriesChains: true,
      requireCopper: false,
      requireZeroShorts: true,
      requireZeroConflicts: true
    };
    const parsedClauses = [];
    const unrecognizedClauses = [];

    for (const clause of clauses) {
      let matched = false;

      const width = clause.match(/^(?:(?:要求)?最小线宽|require\s+min(?:imum)?\s+(?:track\s+)?width)\s*(\d+(?:\.\d+)?)\s*mil$/i);
      if (width) {
        const mil=Number(width[1]);
        if (checks.minWidthMil !== undefined || !Number.isFinite(mil) || mil<=0)
          throw Error('最小线宽只允许声明一次，必须为正数，单位 mil');
        checks.minWidthMil=mil;
        parsedClauses.push({kind:'min_width',mil,raw:clause});
        matched=true;
      }

      // 1. Require physical copper check
      if (/^(?:要求|检查|启用|开启)?\s*(?:(?:物理铜|实铜|铜皮)(?:连通性?)?|连通性|(?:require\s+|check\s+)?copper(?:\s+connectivity)?)$/i.test(clause)) {
        checks.requireCopper = true;
        parsedClauses.push({ kind: 'require_copper', raw: clause });
        matched = true;
      }

      // 2. Allow rename net: 允许将 TX 改名为 UART_TX / allow rename TX->UART_TX
      if (!matched) {
        const mRen = clause.match(/^(?:允许|permit|allow)\s*(?:将|把|rename(?:\s+net)?)?\s*([A-Za-z0-9_.$+-]+)\s*(?:改名为|重命名为|改为|->|=>|to)\s*([A-Za-z0-9_.$+-]+)$/i);
        if (mRen) {
          allow.renameNets.push({ from: mRen[1], to: mRen[2] });
          parsedClauses.push({ kind: 'allow_rename', from: mRen[1], to: mRen[2], raw: clause });
          matched = true;
        }
      }

      // 3. Allow add pin: 允许新增 TP1-1=TX / 允许在 TX 上新增 TP1-1 / allow add TP1-1=TX
      if (!matched) {
        const mAdd1 = clause.match(/^(?:允许|permit|allow)\s*(?:新增|增加|添加|add(?:\s+pin)?)?\s*(.+)$/i);
        const mAddOn = clause.match(/^(?:允许|permit|allow)\s*(?:在|向)\s*([A-Za-z0-9_.$+-]+)\s*(?:网络)?(?:上|中)?\s*(?:新增|增加|添加|接入)\s*([A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+)$/i);
        if (mAddOn) {
          allow.addPins.push({ pin: mAddOn[2], net: mAddOn[1] });
          parsedClauses.push({ kind: 'allow_add', pin: mAddOn[2], net: mAddOn[1], raw: clause });
          matched = true;
        } else if (mAdd1 && /=/.test(mAdd1[1])) {
          const pairs = mAdd1[1].split(/[\s,，、]+/).filter(Boolean);
          const added = [];
          let ok = pairs.length > 0;
          for (const pair of pairs) {
            const pm = /^([A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+)=([A-Za-z0-9_.$+-]+)$/.exec(pair);
            if (!pm) { ok = false; break; }
            added.push({ pin: pm[1], net: pm[2] });
          }
          if (ok) {
            for (const a of added) allow.addPins.push(a);
            parsedClauses.push({ kind: 'allow_add', items: added, raw: clause });
            matched = true;
          }
        }
      }

      // 4. Allow remove pin: 允许移除 R9-1 / allow remove R9-1
      if (!matched) {
        const mRem = clause.match(/^(?:允许|permit|allow)\s*(?:移除|删除|去掉|remove(?:\s+pin)?)\s*(.+)$/i);
        if (mRem) {
          const toks = extractTokensStrict(mRem[1]);
          if (toks && toks.every(t => /^[A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+$/.test(t))) {
            for (const p of toks) allow.removePins.push(p);
            parsedClauses.push({ kind: 'allow_remove', pins: toks, raw: clause });
            matched = true;
          }
        }
      }

      // 5. Trace chains clause: 追踪链路 / trace chains
      if (!matched && /^(?:追踪|锁定|核对)?\s*(?:多跳|信号)?(?:链路|trace\s+chains?)$/i.test(clause)) {
        checks.checkSeriesChains = true;
        parsedClauses.push({ kind: 'trace_chains', raw: clause });
        matched = true;
      }

      // 6. Protect / Lock / Keep targets: 保护 USB1 和 U1 / 锁定 J1 / protect J1, USB1
      if (!matched) {
        const mProt = clause.match(/^(?:保护|锁定|保持|冻结|protect|lock|keep|freeze)\s*(.+)$/i);
        if (mProt) {
          const toks = extractTokensStrict(mProt[1]);
          if (toks) {
            for (const t of toks) if (!targets.includes(t)) targets.push(t);
            if (/^(?:网络|nets?\s+)/i.test(mProt[1])) networkTargets.push(...toks);
            parsedClauses.push({ kind: 'protect', targets: toks, raw: clause });
            matched = true;
          }
        }
      }

      if (!matched) unrecognizedClauses.push(clause);
    }

    if (strict && unrecognizedClauses.length) {
      throw Error('存在无法确定解析的意图语句（已按安全原则中止）：' + unrecognizedClauses.join('；'));
    }
    if (!targets.length) {
      throw Error('意图规则未包含任何需要保护的器件、引脚或网络');
    }

    const humanSummary = [
      '保护目标：' + targets.join('、'),
      allow.addPins.length ? '允许新增：' + allow.addPins.map(a => a.pin + '=' + a.net).join('、') : '允许新增：无',
      allow.removePins.length ? '允许移除：' + allow.removePins.join('、') : null,
      allow.renameNets.length ? '允许改名：' + allow.renameNets.map(r => r.from + '→' + r.to).join('、') : null,
      checks.minWidthMil ? '受保护网络最小线宽：' + checks.minWidthMil + ' mil' : null,
      '信号链路核对：' + (checks.checkSeriesChains ? '开启' : '关闭') + ' · 物理实铜连通：' + (checks.requireCopper ? '强制' : '检查冲突和短路，保持基准板中已连通的保护网络')
    ].filter(Boolean);

    return {
      schema: 'pintrace.intent/v1',
      requiresConfirmation: true,
      targets,
      networkTargets,
      allow,
      checks,
      parsedClauses,
      unrecognizedClauses,
      humanSummary
    };
  }

  function contractOptions(options) {
    if (options.intent === undefined) return options;
    if (options.targets || options.protect || options.allow)
      throw Error('意图规则不能与手填保护目标或允许项混用');
    const spec = compileIntent(options.intent);
    return { targets: spec.targets, networkTargets:spec.networkTargets, allow: spec.allow, ...spec.checks, maxHops: options.maxHops,
      requireCopper: spec.checks.requireCopper || Boolean(options.requireCopper) };
  }

  return { compileIntent, contractOptions };
})();
if (typeof module !== 'undefined') module.exports = IntentCompiler;
