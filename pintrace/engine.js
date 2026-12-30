'use strict';
const PinTrace = (() => {
  const chains = typeof module !== 'undefined' ? require('./chain') : ChainEngine;
  const compiler = typeof module !== 'undefined' ? require('./intent') : IntentCompiler;
  const boardParser = typeof module!=='undefined' ? require('./pcb') : parseBoard;
  const copperEngine = typeof module!=='undefined' ? require('./copper') : (typeof CopperEngine!=='undefined' ? CopperEngine : null);
  const order = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  function parse(text, label) {
    if(text.trimStart().startsWith('{'))return boardParser(text,label);
    const nets = new Map(), pins = new Map();
    let state='outside', name, line=0;
    const fail = msg => { throw new Error(label+' · 第 '+line+' 行 · '+msg); };
    for (const raw of text.split(/\r\n?|\n/)) {
      line++;
      const s=raw.trim();
      if (!s) continue;
      if (line===1 && s==='PROTEL NETLIST 2.0') continue;
      if (/[\x00\uFFFD]/.test(s)) fail('无法解码，请使用 UTF-8 网表');
      if (state==='component') {
        if (s===']') state='outside';
        else if (['[','(',')'].includes(s)) fail('器件块格式错误');
      } else if (state==='outside') {
        if (s==='[') state='component';
        else if (s==='(') state='name';
        else fail('需要 Protel2 的 ( 网络块或 [ 器件块');
      } else if (state==='name') {
        if (['[',']','(',')'].includes(s) || nets.has(s)) fail('网络名缺失或重复 '+s);
        name=s;
        nets.set(name,[]);
        state='pins';
      } else if (s===')') {
        if (!nets.get(name).length) fail('空网络 '+name);
        state='outside';
      } else {
        const p=s.split(/\s+/,1)[0];
        if (!/^[A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+$/.test(p)) fail('无法识别位号-引脚 '+p);
        if (pins.has(p)) fail(p+' 重复，首次出现在 '+pins.get(p));
        pins.set(p,name);
        nets.get(name).push(p);
      }
    }
    if (state!=='outside') fail('存在未闭合的块');
    if (!nets.size) fail('没有网络');
    for (const group of nets.values()) group.sort(order);
    return {nets,pins,unconnected:new Set(),stats:{format:'Protel2'}};
  }
  function project(from,to) {
    const result=[];
    for (const name of [...from.nets.keys()].sort(order)) {
      const parts=new Map();
      for (const p of from.nets.get(name)) {
        const n=to.pins.get(p);
        if (n===undefined) continue;
        if (!parts.has(n)) parts.set(n,[]);
        parts.get(n).push(p);
      }
      if (parts.size>1) result.push({name, groups:[...parts].map(([net,pins])=>({net,pins}))});
    }
    return result;
  }
  // Protect the entire peer set as well as the net name. A swapped peer
  // matters even when the connector itself still carries the old name.
  function inspect(a,b,options) {
    const tokens=s=>[...new Set((s||'').split(/[\s,，]+/).filter(Boolean))];
    const protect=tokens(options.protect), allow=tokens(options.allow);
    if(!protect.length && !allow.length){
      if(options.protect?.trim() || options.allow?.trim())throw Error('请输入有效的保护目标');
      return null;
    }
    const byRef=new Map(),locked=new Set(),nets=new Map(),nc=[];
    for(const p of [...a.pins.keys(),...a.unconnected]){
      const ref=p.split('-')[0];
      if(!byRef.has(ref))byRef.set(ref,[]);
      byRef.get(ref).push(p);
    }
    for(const key of protect){
      const list=byRef.get(key) || (a.pins.has(key)||a.unconnected.has(key)?[key]:[]);
      if(!list.length)throw Error('基准版找不到保护目标 '+key);
      for(const p of list)locked.add(p);
    }
    for(const p of [...locked].sort()){
      if(a.unconnected.has(p)){nc.push(p);continue;}
      const net=a.pins.get(p);
      if(!nets.has(net))nets.set(net,[]);
      nets.get(net).push(p);
    }
    const exemptions=new Map();
    for(const spec of allow){
      const match=/^([A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+)=(.+)$/.exec(spec);
      if(!match || !nets.has(match[2]))throw Error('请指定受保护网络的新增引脚，如 TP1-1=TX。请检查 '+spec);
      const [,p,n]=match;
      if(a.pins.has(p)||a.unconnected.has(p)||exemptions.has(p))throw Error('只允许声明一次全新引脚 '+p);
      exemptions.set(p,n);
    }
    const violations=[],accepted=[];
    for(const [pin,net] of exemptions){
      const actual=b.pins.get(pin);
      if((actual!==undefined || b.unconnected.has(pin)) && actual!==net)
        violations.push({code:'ADDITION_WRONG_NET',pin,net,actual:actual??null,anchors:nets.get(net),lost:[],unexpected:[pin]});
    }
    for(const [net,anchors] of nets){
      const lost=a.nets.get(net).filter(p=>b.pins.get(p)!==net);
      const unexpected=[];
      for(const p of b.nets.get(net)||[]){
        if(a.pins.get(p)===net)continue;
        if(exemptions.get(p)===net)accepted.push({pin:p,net});
        else unexpected.push(p);
      }
      if(lost.length || unexpected.length)violations.push({net,anchors,lost,unexpected});
    }
    for(const p of nc){
      if(!b.unconnected.has(p))violations.push({net:null,anchors:[p],now:b.pins.get(p)??null});
    }
    return {protect,allow,count:locked.size,accepted,violations,passed:violations.length===0};
  }
  function inspectionCode(cop){
    if(!cop)return 0;
    if(cop.conflicts.length||cop.shorts.length||cop.opens.length)return 5;
    return (!cop.hasRouting||cop.indeterminate.length||cop.unsupported?.length)?3:0;
  }
  // Report the change separately from a full inspection. Neither overrides a contract.
  function summarizeCopper(a,b,d){
    const reasons=[];
    if(!d.comparable)reasons.push(d.reason);
    if(d.incomparable?.length)reasons.push('topology_changed');
    if(!a && b.summary.shortsTruncated)reasons.push('short_list_truncated');
    for(const [side,c] of [['baseline',a],['candidate',b]]){
      if(!c)continue;
      if(c.unsupported?.length)reasons.push(side+'_unsupported');
      if(c.indeterminate.length)reasons.push(side+'_indeterminate');
    }
    // A previously open net can break again. Pad conflicts and short pairs can overlap.
    if(b.opens.length>d.newlyOpened.length)reasons.push('unclassified_opens');
    if(b.conflicts.length)reasons.push('pad_conflicts');
    const added=d.newShorts.length||d.newlyOpened.length;
    return {
      change:added?'NEW_ALERTS':reasons.length?'INDETERMINATE':'NO_NEW_ALERTS',
      reasons,
      newShorts:d.comparable?d.newShorts.length:null,
      existingShorts:d.comparable?d.existingShorts.length:null,
      removedShorts:d.comparable?d.removedShorts.length:null,
      newlyOpened:d.comparable?d.newlyOpened.length:null,
      resolvedOpens:d.comparable?d.resolvedOpens.length:null,
      candidate:{inspectExitCode:inspectionCode(b),shorts:b.shorts.length,opens:b.opens.length,
        padConflicts:b.conflicts.length,unsupported:b.unsupported.length,indeterminate:b.indeterminate.length}
    };
  }
  function prepare(oldText,newText) {
    const a=parse(oldText,'基准版'), b=parse(newText,'新版');
    const splits=project(a,b), merges=project(b,a);
    const missing=(x,y)=>[...x.pins.keys()].filter(p=>!y.pins.has(p)).sort(order)
      .map(pin=>({pin,net:x.pins.get(pin)}));
    const added=missing(b,a), removed=missing(a,b);
    const renames=[], moved=[];
    for (const before of [...a.nets.keys()].sort(order)) {
      const pins=a.nets.get(before);
      const after=b.pins.get(pins[0]);
      if (after!==undefined && b.nets.get(after).length===pins.length &&
          pins.every(p=>b.pins.get(p)===after)) {
        if (before!==after) renames.push({before,after,pins});
      } else {
        for (const pin of pins) {
          const target=b.pins.get(pin);
          if (target!==undefined && target!==before) moved.push({pin,before,after:target});
        }
      }
    }
    const changed=!!(splits.length || merges.length || added.length || removed.length);
    const status=changed?'changed':renames.length?'renamed':'same';
    const diff={status,inputs:[a.stats,b.stats],oldNets:a.nets.size,newNets:b.nets.size,oldPins:a.pins.size,newPins:b.pins.size,
      splits,merges,added,removed,renames,moved};
    const changes=new Set([...moved,...added,...removed].map(x=>x.pin));
    const cleanPad = p => ({
      pin: p.pin, ref: p.ref, x: p.x, y: p.y, layer: p.layer,
      isThroughHole: Boolean(p.isThroughHole), line: p.line, net: p.net,
      near: p.near, possibleNetTie:Boolean(p.possibleNetTie),
      copperHits: (p.copperNear || []).filter(c => c.net && c.net !== p.net)
    });
    const evidence=[a,b].map(({layout,stats,crdt})=>{
      if(!layout)return null;
      const cop = layout.copper;
      return {
        located:layout.points.length,
        total:stats.padRecords,
        matchedCentres:layout.points.filter(p=>p.near.length).length,
        copperTouched:cop ? cop.counts.copperTouchedPads : 0,
        conflicts:layout.conflicts.map(cleanPad),
        changedPads:layout.points.filter(p=>changes.has(p.pin)).map(cleanPad),
        copper: cop ? {
          hasRouting: cop.hasRouting,
          layersUsed: cop.layersUsed,
          counts: cop.counts,
          summary: cop.summary,
          opens: cop.opens,
          indeterminate: cop.indeterminate, unsupported: cop.unsupported,
          shorts: cop.shorts
        } : null,
        crdt: crdt || null
      };
    });
    const copperDiff = copperEngine && a.layout?.copper && b.layout?.copper
      ? copperEngine.diffCopper(a.layout.copper, b.layout.copper) : null;
    if(b.layout?.copper)diff.copperReview=summarizeCopper(a.layout?.copper,b.layout.copper,
      copperDiff||{comparable:false,reason:'missing_board_geometry',newShorts:[],newlyOpened:[]});
    const run=(options={})=>{
      if(options.intent===undefined) return {...diff,evidence,copperDiff,guard:inspect(a,b,options)};
      const intentSpec=compiler.compileIntent(options.intent);
      const contract=chains.freezeContract(a,compiler.contractOptions(options));
      const verification=chains.verifyContract(contract,b);
      const guard={protect:contract.targets,count:contract.pins.length,passed:verification.passed,
        accepted:verification.accepted,violations:verification.violations};
      return {...diff,evidence,copperDiff,guard,intentSpec,verification};
    };
    // Keep heavy layout data outside JSON. Only a small evidence set is exported.
    run.layouts=[a.layout,b.layout];
    run.nets=[a.pins,b.pins];
    run.parsed=[a,b];
    return run;
  }
  function compare(oldText,newText,options) {
    return prepare(oldText,newText)(options);
  }
  function exitCode(report){
    if(report.evidence[1]?.conflicts.length)return 5;
    if(!report.copperDiff?.comparable && report.copperReview?.candidate.inspectExitCode===5)return 5;
    if(report.evidence[1]?.copper?.summary.shortsTruncated)return 5;
    if(report.copperDiff?.comparable && (report.copperDiff.newShorts.length || report.copperDiff.newlyOpened.length))return 5;
    if(report.verification)return chains.verificationExitCode(report.verification);
    if(report.evidence[0]?.copper?.summary.shortsTruncated&&report.guard?.passed!==false)return 3;
    if(report.evidence[1]?.copper?.unsupported?.length && report.guard?.passed!==false)return 3;
    return report.guard?(report.guard.passed?0:4):{same:0,changed:1,renamed:3}[report.status];
  }
  function inspectFile(parsed,file,limit=Infinity){
    const cop=parsed.layout?.copper;
    const exitCode=inspectionCode(cop);
    return {
      file,exitCode,stats:parsed.stats,crdt:parsed.crdt||null,nets:parsed.nets.size,
      connectedPins:parsed.pins.size,unconnectedPins:parsed.unconnected.size,
      copper:cop ? {
        hasRouting:cop.hasRouting,layersUsed:cop.layersUsed,layerNames:parsed.layout.layerNames||{},
        counts:cop.counts,summary:cop.summary,opens:cop.opens.slice(0,limit),
        unsupported:cop.unsupported?.slice(0,limit),indeterminate:cop.indeterminate.slice(0,limit),conflicts:cop.conflicts.slice(0,limit),
        shorts:cop.shorts.slice(0,limit)
      } : null
    };
  }
  return {parse,compare,prepare,exitCode,inspectFile};
})();
if (typeof module!=='undefined') module.exports=PinTrace;
