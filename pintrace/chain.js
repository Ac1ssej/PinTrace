'use strict';
// Multi-hop signal-chain tracer & auto-extracted interface contract engine.
// Compares a candidate against an independent pre-edit snapshot.
// and downstream swaps across 2-pin series components (R, FB, F, L, C, D, JP).
// Zero runtime dependencies; works in both Node.js and browser environments.
const ChainEngine = (() => {
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const POWER_RE = /^(?:[+-]?\d+(?:[._V]\d+)?V\d*|\+\d+(?:\.\d+)?V\w*|-\d+(?:\.\d+)?V\w*|A?D?P?S?GND\w*|VSS\w*|A?D?VDD\w*|A?D?VCC\w*|VBUS\w*|VBAT\w*|VIN\w*|VOUT\w*|VREF\w*|3V3\w*|5V\w*|12V\w*|24V\w*|1V8\w*|1V2\w*|2V5\w*|PWR\w*|POWER\w*)$/i;
  const SERIES_REF_RE = /^(?:R|PR|FB|L|PL|F|FU|FS|C|PC|D|JP|JPR|NT|SH)\d/i;

  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isPowerOrGroundNet(netName, pinCount = 0) {
    if (!netName) return false;
    if (POWER_RE.test(netName.trim())) return true;
    if (pinCount >= 24) return true;
    return false;
  }

  function buildComponentIndex(parsed) {
    const byComp = new Map();
    for (const p of [...parsed.pins.keys(), ...parsed.unconnected]) {
      const dash = p.indexOf('-');
      const ref = dash > 0 ? p.slice(0, dash) : p;
      let arr = byComp.get(ref);
      if (!arr) { arr = []; byComp.set(ref, arr); }
      arr.push(p);
    }
    for (const arr of byComp.values()) arr.sort(order);
    return byComp;
  }

  function detectPassThroughs(parsed, byComp) {
    // 2-pin passives whose two connected pins sit on two distinct non-power nets
    const passThrough = new Map(); // ref -> { pins: [p1, p2], nets: [n1, n2], other(pin) }
    for (const [ref, pins] of byComp) {
      if (!SERIES_REF_RE.test(ref)) continue;
      const connected = pins.filter(p => parsed.pins.has(p));
      if (connected.length !== 2) continue;
      const [p1, p2] = connected;
      const n1 = parsed.pins.get(p1), n2 = parsed.pins.get(p2);
      if (!n1 || !n2 || n1 === n2) continue;
      if (isPowerOrGroundNet(n1, parsed.nets.get(n1)?.length || 0)) continue;
      if (isPowerOrGroundNet(n2, parsed.nets.get(n2)?.length || 0)) continue;
      passThrough.set(ref, {
        ref,
        pins: [p1, p2],
        nets: [n1, n2],
        info: parsed.componentInfo?.[ref] || null
      });
    }
    return passThrough;
  }

  function tracePin(parsed, startPin, ctx, maxHops = 3, retainedNet = null) {
    const { passThrough } = ctx;
    if (!retainedNet && parsed.unconnected.has(startPin)) {
      return { from: startPin, fromNet: null, unconnected: true, isPower: false, endpoints: [] };
    }
    const startNet = retainedNet || parsed.pins.get(startPin);
    if (!startNet) {
      return { from: startPin, fromNet: null, unconnected: false, missing: true, isPower: false, endpoints: [] };
    }
    const startPinCount = parsed.nets.get(startNet)?.length || 0;
    if (isPowerOrGroundNet(startNet, startPinCount)) {
      return {
        from: startPin,
        fromNet: startNet,
        unconnected: false,
        isPower: true,
        railFanout: startPinCount,
        endpoints: [{ pin: '@RAIL:' + startNet, net: startNet, via: [] }]
      };
    }

    const endpoints = [];
    const seenEndpoint = new Set();
    function record(pin,net,via,steps,terminal){
      const key=JSON.stringify([pin,steps]);
      if(seenEndpoint.has(key))return;
      seenEndpoint.add(key);
      endpoints.push({pin,net,via,...(steps.length?{steps}:{}),...(terminal?{terminal}:{})});
    }
    const queue = [{ net: startNet, fromPin: startPin, via: [], steps: [], visitedComps: new Set([startPin.split('-')[0]]), visitedNets: new Set([startNet]) }];

    while (queue.length) {
      if (queue.length + endpoints.length > 10000) throw Error('信号路径过多，请减少追踪跳数');
      const cur = queue.shift();
      const peers = parsed.nets.get(cur.net) || [];
      for (const peer of peers) {
        if (peer === cur.fromPin || peer === startPin) continue;
        const ref = peer.split('-')[0];
        // Do not traverse the same component twice. Another pin on the source
        // connector is still a real endpoint when reached via a series part.
        if (!cur.via.length && cur.visitedComps.has(ref)) continue;
        const pt = cur.visitedComps.has(ref) ? null : passThrough.get(ref);
        if (pt && cur.via.length < maxHops) {
          const otherPin = pt.pins[0] === peer ? pt.pins[1] : pt.pins[0];
          const nextNet = parsed.pins.get(otherPin);
          const via=[...cur.via,ref];
          const steps=[...cur.steps,{entry:peer,exit:otherPin,from:cur.net,to:nextNet}];
          // Even with no next peer, the branch consumes a pin on the
          // protected path. Keep both pins of the last component as evidence.
          if (parsed.nets.get(nextNet)?.length===1) {
            record(otherPin,nextNet,via,steps,'single-pin');
          } else if (cur.visitedNets.has(nextNet)) {
            record(otherPin,nextNet,via,steps,'loop');
          } else {
            const nextVisitedComps = new Set(cur.visitedComps);
            nextVisitedComps.add(ref);
            const nextVisitedNets = new Set(cur.visitedNets);
            nextVisitedNets.add(nextNet);
            queue.push({
              net: nextNet,
              fromPin: otherPin,
              via,steps,
              visitedComps: nextVisitedComps,
              visitedNets: nextVisitedNets
            });
          }
          continue;
        }
        record(peer,cur.net,cur.via,cur.steps);
      }
    }

    endpoints.sort((a, b) => a.via.length - b.via.length || order(a.pin, b.pin) || order(a.net, b.net));
    return { from: startPin, fromNet: startNet, unconnected: false, isPower: false, endpoints };
  }

  function resolveTargets(parsed, targets, byComp, networkTargets = []) {
    const tokens = Array.isArray(targets)
      ? targets.flatMap(t => String(t).split(/[\s,，;；]+/)).filter(Boolean)
      : String(targets || '').split(/[\s,，;；]+/).filter(Boolean);
    const unique = [...new Set(tokens)];
    if (!unique.length) throw Error('请指定至少一个目标器件、引脚或网络');
    const pinSet = new Set();
    for (const key of unique) {
      if (networkTargets.includes(key) && !parsed.nets.has(key)) throw Error('找不到指定网络 ' + key);
      if (parsed.nets.has(key) && (byComp.has(key) || parsed.pins.has(key) || parsed.unconnected.has(key)))
        throw Error('目标同时匹配网络与器件或引脚，请明确指定其他引脚 ' + key);
      if (byComp.has(key)) {
        for (const p of byComp.get(key)) pinSet.add(p);
      } else if (parsed.pins.has(key) || parsed.unconnected.has(key)) {
        pinSet.add(key);
      } else if (parsed.nets.has(key)) {
        for (const p of parsed.nets.get(key)) pinSet.add(p);
      } else {
        throw Error('工程中找不到目标 ' + key);
      }
    }
    return { tokens: unique, pins: [...pinSet].sort(order) };
  }

  function hopLimit(value = 3) {
    if (!Number.isInteger(value) || value < 0 || value > 8) throw Error('跳数必须为 0 到 8 的整数');
    return value;
  }

  function traceTargets(parsed, targets, options = {}) {
    const maxHops = hopLimit(options.maxHops);
    const byComp = buildComponentIndex(parsed);
    const passThrough = detectPassThroughs(parsed, byComp);
    const resolved = resolveTargets(parsed, targets, byComp);
    const chains = resolved.pins.map(p => tracePin(parsed, p, { byComp, passThrough }, maxHops));
    return {
      targets: resolved.tokens,
      maxHops,
      passThroughCount: passThrough.size,
      pinCount: chains.length,
      chains
    };
  }

  function normalizeAllow(allow = {}) {
    const addPins = [];
    const removePins = [];
    const renameNets = [];
    const allowPinMoves = [];
    if (typeof allow === 'string' && allow.trim()) {
      for (const tok of allow.split(/[\s,，;；]+/).filter(Boolean)) {
        const m = /^([A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+)=(.+)$/.exec(tok);
        if (!m) throw Error('无效的允许新增规则 ' + tok);
        addPins.push({ pin: m[1], net: m[2] });
      }
    } else if (allow && typeof allow === 'object') {
      for (const item of allow.addPins || []) {
        if (item?.pin && item?.net) addPins.push({ pin: String(item.pin), net: String(item.net) });
      }
      for (const p of allow.removePins || []) {
        if (p) removePins.push(String(p));
      }
      for (const r of allow.renameNets || []) {
        if (r?.from && r?.to) renameNets.push({ from: String(r.from), to: String(r.to) });
      }
      for (const m of allow.allowPinMoves || []) {
        if (m?.pin && m?.to) allowPinMoves.push({ pin: String(m.pin), from: m.from ? String(m.from) : null, to: String(m.to) });
      }
    }
    return { addPins, removePins, renameNets, allowPinMoves };
  }

  // Compute continuity from the original route. A broken candidate can no
  // longer tell us which networks it was supposed to keep connected.
  function continuityNets(pins, checks) {
    const nets = new Set(pins.map(p=>p.net).filter(Boolean));
    if (checks.checkSeriesChains === false) return nets;
    for (const spec of pins) for (const route of spec.chains || []) {
      const steps=route.steps || [];
      for (const [i,step] of steps.entries()) {
        // A lone final pin has no second pad to reach. All upstream hops
        // are still required. Its presence and name are checked logically.
        if (route.terminal==='single-pin' && i===steps.length-1) continue;
        if (step.to) nets.add(step.to);
      }
    }
    return nets;
  }

  function freezeContract(parsed, options = {}) {
    const maxHops = hopLimit(options.maxHops);
    const byComp = buildComponentIndex(parsed);
    const passThrough = detectPassThroughs(parsed, byComp);
    const resolved = resolveTargets(parsed, options.targets || options.protect, byComp, options.networkTargets);
    const allow = normalizeAllow(options.allow);
    const checks = {
      checkSeriesChains: options.checkSeriesChains !== false,
      requireCopper: Boolean(options.requireCopper),
      requireZeroShorts: options.requireZeroShorts !== false,
      requireZeroConflicts: options.requireZeroConflicts !== false
    };

    if (options.minWidthMil !== undefined) {
      if (!Number.isFinite(options.minWidthMil) || options.minWidthMil<=0) throw Error('最小线宽必须为正数');
      checks.minWidthMil=options.minWidthMil;
    }
    const pinSpecs = [];
    for (const pin of resolved.pins) {
      const trace = tracePin(parsed, pin, { byComp, passThrough }, maxHops);
      const net = trace.fromNet;
      const peers = net ? (parsed.nets.get(net) || []).filter(p => p !== pin) : null;
      pinSpecs.push({
        pin,
        net,
        unconnected: Boolean(trace.unconnected),
        isPower: Boolean(trace.isPower),
        peers,
        chains: trace.endpoints.map(e => ({ to: e.pin, via: e.via, endNet: e.net,
          ...(e.steps ? {steps:e.steps} : {}), ...(e.terminal ? {terminal:e.terminal} : {}) }))
      });
    }

    const networks = new Set(pinSpecs.map(s => s.net).filter(Boolean));
    if (!checks.requireCopper && parsed.layout?.copper) {
      const scope=continuityNets(pinSpecs,checks);
      const kept=parsed.layout.copper.connectedNetNames.filter(n=>scope.has(n));
      checks.retainConnected=kept;
    }
    const seen = new Set();
    for (const {pin, net} of allow.addPins) {
      if (parsed.pins.has(pin) || parsed.unconnected.has(pin) || seen.has(pin) || !networks.has(net))
        throw Error('请只在保护网络上声明一次全新引脚 ' + pin + '=' + net);
      seen.add(pin);
    }
    for (const pin of allow.removePins) {
      if (!networks.has(parsed.pins.get(pin)) && !resolved.pins.includes(pin))
        throw Error('待移除引脚不在保护范围 ' + pin);
    }
    const names = new Set(), destinations = new Set();
    for (const {from, to} of allow.renameNets) {
      if (!networks.has(from) || names.has(from) || destinations.has(to) || parsed.nets.has(to))
        throw Error('网络改名不在保护范围、重复或与现有网络重名 ' + from + ' → ' + to);
      names.add(from);
      destinations.add(to);
    }
    const core = {
      schema: 'pintrace.contract/v1',
      sourceFormat: parsed.stats?.format || 'unknown',
      targets: resolved.tokens,
      ...(resolved.tokens.some(t=>parsed.nets.has(t)) ? {literalNetTargets:true} : {}),
      maxHops,
      checks,
      allow,
      pins: pinSpecs
    };
    const fingerprint = fnv1a(JSON.stringify(core));
    return { ...core, fingerprint };
  }

  function verifyContract(contract, candidateParsed) {
    if (!contract || contract.schema !== 'pintrace.contract/v1' || !Array.isArray(contract.pins)) {
      throw Error('无效的 PinTrace 契约文件，需要 pintrace.contract/v1');
    }
    const {fingerprint, ...core} = contract;
    if (!contract.pins.length || !contract.checks || !contract.targets?.length ||
        fingerprint !== fnv1a(JSON.stringify(core))) throw Error('契约为空或指纹不匹配，请核对基准文件');
    // Old compilers could silently bind "+5V" to "5V". The original spelling
    // cannot be recovered from the frozen target, so never guess it on verify.
    if (!contract.literalNetTargets && contract.pins.some(p=>p.net && contract.targets.includes(p.net)))
      throw Error('旧契约未保留网络目标的原始符号，请核对网名并从改前基准重新冻结契约');
    const maxHops = hopLimit(contract.maxHops);
    const checks = contract.checks || {};
    if (contract.sourceFormat==='epcb2' && !checks.requireCopper && !Array.isArray(checks.retainConnected))
      throw Error('旧板契约未记录已连通网络，请从改前基准重新冻结契约');
    const allow = normalizeAllow(contract.allow);

    const renameMap = new Map();
    for (const r of allow.renameNets) renameMap.set(r.from, r.to);
    const expectedNetName = n => (n && renameMap.has(n)) ? renameMap.get(n) : n;

    const addAllowByNet = new Map();
    for (const a of allow.addPins) {
      const targetNet = expectedNetName(a.net);
      let s = addAllowByNet.get(targetNet);
      if (!s) { s = new Set(); addAllowByNet.set(targetNet, s); }
      s.add(a.pin);
    }
    const removeAllowSet = new Set(allow.removePins);
    const moveAllowMap = new Map(allow.allowPinMoves.map(m => [m.pin, m]));

    const byComp = buildComponentIndex(candidateParsed);
    const passThrough = detectPassThroughs(candidateParsed, byComp);

    const violations = [];
    const accepted = [];
    for (const {pin,net} of allow.addPins) {
      const actual=candidateParsed.pins.get(pin);
      const expected=expectedNetName(net);
      if ((actual !== undefined || candidateParsed.unconnected.has(pin)) && actual !== expected)
        violations.push({code:'ADDITION_WRONG_NET',pin,expected,actual:actual ?? null});
    }
    for (const pin of removeAllowSet) {
      if (candidateParsed.pins.has(pin) && !contract.pins.some(s =>
          (s.pin === pin || s.peers?.includes(pin)) && expectedNetName(s.net) === candidateParsed.pins.get(pin)))
        violations.push({code: 'REMOVED_PIN_RECONNECTED', pin, actual: candidateParsed.pins.get(pin)});
    }
    const movedPins = new Map(); // pin -> { expected, actual }
    const protectedNetsChecked = new Set();

    for (const spec of contract.pins) {
      const pin = spec.pin;
      const moveAllow = moveAllowMap.get(pin);
      const isPresentConn = candidateParsed.pins.has(pin);
      const isPresentNC = candidateParsed.unconnected.has(pin);

      if (spec.unconnected) {
        if (isPresentConn) {
          const actualNet = candidateParsed.pins.get(pin);
          if (moveAllow && moveAllow.to === actualNet) {
            accepted.push({ code: 'ALLOWED_MOVE', pin, from: null, to: actualNet });
          } else {
            violations.push({ code: 'NC_PIN_CONNECTED', pin, expected: null, actual: actualNet });
          }
        } else if (!isPresentNC && !removeAllowSet.has(pin)) {
          violations.push({ code: 'MISSING_LOCKED_PIN', pin, expected: null, actual: 'missing' });
        }
        continue;
      }

      const expNet = expectedNetName(spec.net);
      if (expNet) protectedNetsChecked.add(expNet);

      // Removing an anchor never releases its net, other members or remaining chain.
      const removed = !isPresentConn && removeAllowSet.has(pin);
      if (!isPresentConn && !removed) {
        violations.push({
          code: isPresentNC ? 'PIN_UNCONNECTED' : 'MISSING_LOCKED_PIN',
          pin, expected: expNet, actual: isPresentNC ? null : 'missing'
        });
        continue;
      }
      const actualNet = removed ? expNet : candidateParsed.pins.get(pin);
      if (removed) {
        accepted.push({ code: 'ALLOWED_REMOVE', pin, net: spec.net });
      } else if (actualNet !== expNet) {
        if (moveAllow && moveAllow.to === actualNet && (!moveAllow.from || moveAllow.from === spec.net)) {
          accepted.push({ code: 'ALLOWED_MOVE', pin, from: spec.net, to: actualNet });
        } else {
          movedPins.set(pin, { expected: expNet, actual: actualNet });
          violations.push({ code: 'PIN_NET_CHANGED', pin, expected: expNet, actual: actualNet });
        }
      } else if (spec.net !== expNet) {
        accepted.push({ code: 'ALLOWED_RENAME', pin, from: spec.net, to: expNet });
      }

      // Check immediate peer membership including rails, without tracing across the rail
      if (Array.isArray(spec.peers) && actualNet === expNet) {
        const curPeers = new Set((candidateParsed.nets.get(actualNet) || []).filter(p => p !== pin));
        const expPeers = new Set(spec.peers);
        const allowAdd = addAllowByNet.get(actualNet) || new Set();
        const lost = [];
        for (const ep of expPeers) {
          if (!curPeers.has(ep) && !removeAllowSet.has(ep) && !moveAllowMap.has(ep)) lost.push(ep);
        }
        const unexpected = [];
        for (const cp of curPeers) {
          if (!expPeers.has(cp)) {
            if (allowAdd.has(cp)) accepted.push({ code: 'ALLOWED_ADD', pin: cp, net: actualNet });
            else unexpected.push(cp);
          }
        }
        if (lost.length || unexpected.length) {
          violations.push({ code: 'PEER_SET_CHANGED', pin, net: actualNet, lost, unexpected });
        }
      }

      // Check multi-hop signal chains (catches downstream swaps across series resistors/beads!)
      if (checks.checkSeriesChains !== false && !spec.isPower && Array.isArray(spec.chains)) {
        const curTrace = tracePin(candidateParsed, pin, { byComp, passThrough }, maxHops, removed ? expNet : null);
        // A path is identified by its endpoint and ordered component pins.
        // Check names separately so a rename cannot look like a reroute.
        const pathKey = (endpoint, path) => {
          if (path.via.length && path.steps?.length !== path.via.length)
            throw Error('旧契约缺少串联引脚信息，请从改前基准重新冻结契约');
          return JSON.stringify([endpoint,path.via,path.steps?.map(s=>[s.entry,s.exit]),path.terminal]);
        };
        const currentKey = e => pathKey(e.pin,e);
        const expectedKey = c => pathKey(c.to,c);
        const paths = new Map(curTrace.endpoints.map(e=>[currentKey(e),e]));
        const expEndPins = new Set(spec.chains.map(expectedKey));
        const reportedExits = new Set();
        const broken = [];
        for (const c of spec.chains) {
          const current=paths.get(expectedKey(c));
          if (!current) {
            if (!removeAllowSet.has(c.to) && !moveAllowMap.has(c.to)) broken.push(c);
            continue;
          }
          // The anchor net was checked above. Each exit supplies the next
          // input net, including the last hop to the destination.
          for (const [i,step] of (c.steps||[]).entries()) {
            const expected=expectedNetName(step.to),actual=current.steps[i].to;
            if (actual!==expected && !reportedExits.has(step.exit)) {
              reportedExits.add(step.exit);
              violations.push({code:'SIGNAL_CHAIN_NET_CHANGED',pin,at:step.exit,expected,actual});
            }
          }
        }
        const retargeted = [];
        for (const e of curTrace.endpoints) {
          if (!expEndPins.has(currentKey(e)) && !addAllowByNet.get(e.net)?.has(e.pin)) {
            retargeted.push(e);
          }
        }
        if (broken.length || retargeted.length) {
          violations.push({
            code: retargeted.length && broken.length ? 'SIGNAL_CHAIN_RETARGETED' : 'SIGNAL_CHAIN_BROKEN',
            pin, net: actualNet, broken, retargeted
          });
        }
      }
    }

    // Detect explicit mutual pin swaps (e.g. USB1-5 <-> USB1-6 or TX <-> RX)
    const swaps = [];
    const paired = new Set();
    for (const [p1, m1] of movedPins) {
      if (paired.has(p1)) continue;
      for (const [p2, m2] of movedPins) {
        if (p1 === p2 || paired.has(p2)) continue;
        if (m1.expected === m2.actual && m2.expected === m1.actual) {
          paired.add(p1); paired.add(p2);
          swaps.push({ pins: [p1, p2].sort(order), nets: [m1.expected, m2.expected].sort(order) });
        }
      }
    }

    // Physical copper verification when PCB geometry is present
    const indeterminate = [];
    const copper = candidateParsed.layout?.copper;
    const requiredCopperNets=[...new Set(Array.from(
      checks.requireCopper ? continuityNets(contract.pins,checks) : (checks.retainConnected || []),
      expectedNetName
    ))].sort(order);
    if (checks.minWidthMil !== undefined) {
      const observed=new Set();
      const minimum=checks.minWidthMil;
      for(const t of candidateParsed.layout?.tracks || []) {
        if(!protectedNetsChecked.has(t.net))continue;
        observed.add(t.net);
        if(t.width<minimum)violations.push({
          code:'TRACE_TOO_NARROW',net:t.net,layer:t.layer,line:t.line,minimum,actual:t.width,
          start:[t.x,t.y],end:[t.ex,t.ey]
        });
      }
      if(!protectedNetsChecked.size)indeterminate.push({code:'NO_WIDTH_EVIDENCE'});
      for (const t of candidateParsed.layout?.incompleteTracks || []) {
        if (protectedNetsChecked.has(t.net)) indeterminate.push({code:'INCOMPLETE_TRACK', ...t});
      }
      for(const net of protectedNetsChecked) {
        if(!observed.has(net))indeterminate.push({code:'NO_WIDTH_EVIDENCE',net});
      }
    }
    if (copper) {
      // Unknown copper, including an unnamed grid, can affect global short checks.
      if(checks.requireCopper || checks.requireZeroShorts!==false || checks.requireZeroConflicts!==false){
        for(const item of copper.unsupported||[])indeterminate.push({code:'UNSUPPORTED_COPPER',...item});
      }
      if (checks.requireZeroConflicts !== false && copper.conflicts.length) {
        for (const c of copper.conflicts) {
          violations.push({
            code: 'PAD_COPPER_CONFLICT',
            pin: c.pin, net: c.net, x: c.x, y: c.y, layer: c.layer, line: c.line,
            copperNets: [...new Set(c.copperHits.map(h => h.net))],
            copperHits:c.copperHits,possibleNetTie:c.possibleNetTie
          });
        }
      }
      if (checks.requireZeroShorts !== false && copper.shorts.length) {
        for (const s of copper.shorts) {
          violations.push({ code: 'FOREIGN_COPPER_SHORT', ...s });
        }
      }
      if (checks.requireCopper || checks.retainConnected?.length) {
        if (!protectedNetsChecked.size) indeterminate.push({code:'NO_CONNECTED_TARGET'});
        for (const spec of contract.pins) {
          if (spec.unconnected && candidateParsed.unconnected.has(spec.pin) && !candidateParsed.layout.byPin?.get(spec.pin)?.length)
            indeterminate.push({code:'NC_PAD_UNLOCATED',pin:spec.pin});
        }
        if (!copper.hasRouting) {
          indeterminate.push({ code: 'UNROUTED_BOARD', reason: 'candidate board has no copper tracks/vias/fills' });
        } else {
          const openByNet = new Map(copper.opens.map(o => [o.net, o]));
          const indetByNet = new Map(copper.indeterminate.map(o => [o.net, o]));
          const connected = new Set(copper.connectedNetNames);
          // An unchanged path with an unauthorized name still fails logically.
          // Inspect its actual copper too, without reporting a vanished label
          // as a second, unrelated lack of multipin evidence.
          const required = new Set(requiredCopperNets);
          const inspectNets = new Set(required);
          const replaced = new Set();
          for (const v of violations) {
            if (v.code !== 'SIGNAL_CHAIN_NET_CHANGED' || !required.has(v.expected)) continue;
            inspectNets.add(v.actual);
            if (!candidateParsed.nets.has(v.expected)) replaced.add(v.expected);
          }
          for (const net of inspectNets) {
            if (replaced.has(net)) continue;
            if (openByNet.has(net)) {
              violations.push({ code: 'PHYSICAL_OPEN_CIRCUIT', ...openByNet.get(net) });
            } else if (indetByNet.has(net)) {
              const item=indetByNet.get(net);
              if(!indeterminate.some(x=>x.net===net&&x.reason===item.reason))
                indeterminate.push({ code: 'COPPER_INDETERMINATE', ...item });
            } else if (!connected.has(net)) {
              indeterminate.push({ code: 'NO_MULTIPIN_EVIDENCE', net });
            }
          }
        }
      }
    } else if (checks.requireCopper || checks.retainConnected?.length) {
      indeterminate.push({ code: 'NO_BOARD_GEOMETRY', reason: 'netlist-only input cannot verify physical copper' });
    }

    // Deduplicate accepted records
    const dedupAccepted = [];
    const seenAcc = new Set();
    for (const a of accepted) {
      const k = JSON.stringify(a);
      if (!seenAcc.has(k)) { seenAcc.add(k); dedupAccepted.push(a); }
    }

    const verdict = violations.length ? 'FAIL' : indeterminate.length ? 'INDETERMINATE' : 'PASS';
    return {
      schema: 'pintrace.verification/v1',
      contractFingerprint: contract.fingerprint || null,
      requiredCopperNets,
      verdict,
      passed: verdict === 'PASS',
      summary: {
        lockedPins: contract.pins.length,
        protectedNets: protectedNetsChecked.size,
        violations: violations.length,
        swaps: swaps.length,
        accepted: dedupAccepted.length,
        indeterminate: indeterminate.length
      },
      swaps,
      violations,
      accepted: dedupAccepted,
      indeterminate
    };
  }

  function verificationExitCode(report) {
    if (report.verdict === 'PASS') return 0;
    if (report.verdict === 'INDETERMINATE') return 3;
    return report.violations.some(v => ['PAD_COPPER_CONFLICT', 'FOREIGN_COPPER_SHORT', 'PHYSICAL_OPEN_CIRCUIT'].includes(v.code)) ? 5 : 4;
  }

  return {
    verificationExitCode,
    isPowerOrGroundNet,
    traceTargets,
    freezeContract,
    verifyContract
  };
})();
if (typeof module !== 'undefined') module.exports = ChainEngine;
