'use strict';
// Only the pinned, public RA6E2 sample is supported. Never edit the provided project.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {invoke} = require('./project');
const {parse, prepare} = require('./engine');
const {freezeContract,verifyContract} = require('./chain');
const {contractOptions} = require('./intent');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const pinned = '6b115e6b10ff2d6b0508b108bd6fa189b7a0143444cbf2a65760c7d41002a84f';
const uuid = 'dd88ba56c6a8406e84b9fe4562b25cde';
const net = 'SWCLK';
const intent='保护 H1-2，要求最小线宽 8 mil，要求物理铜连通';
const names=['baseline','narrow','gap','restored'];
const expect = (ok,msg) => { if(!ok) throw Error(msg); };

function sandbox(source, output) {
  expect(source&&output,'用法: node pintrace/live-loop.js 客户端.exe RA6E2目录 全新实验目录');
  const root=fs.realpathSync(source);
  const parent=fs.realpathSync(path.dirname(path.resolve(output)));
  const dest=path.join(parent,path.basename(path.resolve(output)));
  const rel=path.relative(root,dest);
  expect(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep),'实验目录必须在源工程之外');
  const file=path.join(root,'pcb','PCB1.epcb2');
  expect(sha(fs.readFileSync(file))===pinned,'仅支持指定版本的 RA6E2 PCB1');
  fs.mkdirSync(dest);
  const copy=path.join(dest,'RA6E2');
  fs.cpSync(root,copy,{recursive:true,filter:src=>{
    expect(!fs.lstatSync(src).isSymbolicLink(),'样例中不能有链接');
    return true;
  }});
  return {dest,file,board:path.join(copy,'pcb','PCB1.epcb2'),project:fs.realpathSync(path.join(copy,'RA6E2.eprj3'))};
}

function withSession(binary,project,job,cli=invoke) {
  const call=(...args)=>cli(binary,...args);
  const existing=call('session','list').filter(s=>s.status!=='closed');
  expect(!existing.some(s=>s.path&&path.resolve(s.path).toLowerCase()===project.toLowerCase()),'副本已打开');
  const opened=call('open','--path',project,'--headless','true');
  const id=opened?.sessionId;
  expect(id&&opened.headless&&!existing.some(s=>s.sessionId===id),'无法确认独立会话');
  try {
    const execute=code=>call('invoke','--session',id,'--code',code,'--timeout','95000');
    const ready=execute('const end=Date.now()+45000; let p; do { p=await eda.dmt_Project.getCurrentProjectInfo(); if(p?.uuid)break; await new Promise(r=>setTimeout(r,150)); }while(Date.now()<end);'+
      'if(!p?.uuid||!await eda.dmt_Project.waitForReady(p.uuid,10000))throw Error("工程未就绪");'+
      'const tab=await eda.dmt_EditorControl.openDocument("'+uuid+'");'+
      'if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,35000))throw Error("PCB 未就绪");'+
      'return {tab,version:await eda.sys_Environment.getEditorCurrentVersion()};');
    expect(ready.tab?.split('@')[0]===uuid,'未定位到 PCB1');
    return job(execute,ready.version);
  } finally {
    expect(call('session','close','--session',id,'--destroy')?.status==='closed','请核查实验会话 '+id);
  }
}

// Serialized into the editor. Parameters come from the fixed experiment only.
async function measure(uuid, update) {
  const doc=await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if(doc?.uuid!==uuid) throw Error('非预期活动文档');
  const id='e6038', net='SWCLK';
  const read=async()=>{
    const line=await eda.pcb_PrimitiveLine.get(id);
    if(!line||line.getState_Net()!==net||line.getState_Layer()!==2)throw Error('未找到目标底层走线');
    return {startX:line.getState_StartX(),startY:line.getState_StartY(),endX:line.getState_EndX(),endY:line.getState_EndY(),lineWidth:line.getState_LineWidth()};
  };
  const before=await read();
  if(before.startX!==5849.6245 || before.startY!==-2435 || before.endY!==-2435 ||
     ![5404.6245,5504.6245].includes(before.endX) || ![7,8].includes(before.lineWidth))
    throw Error('走线状态与实验设计不符');
  if(update) {
    await eda.pcb_PrimitiveLine.modify(id,update);
    if(!await eda.pcb_Document.save())throw Error('客户端保存失败');
  }
  const line=await read();
  if(update&&Object.keys(update).some(k=>Math.abs(line[k]-update[k])>0.001))throw Error('客户端回读不符');
  const drc=await eda.pcb_Drc.checkDetailed({includeGroups:true});
  const rats=await eda.pcb_Document.getRatlines({net,limit:200});
  return {before,line,drc:{state:drc.state,totalCount:drc.totalCount,failedItems:drc.failedItems,
    groups:drc.groups?.filter(g=>g.count>0),types:drc.violations.map(v=>v.errorType)},
    ratlines:rats.items.length,hasMore:rats.hasMore};
}

function validateNative(live) {
  const {drc,ratlines,hasMore}=live;
  expect(drc && drc.failedItems===0 && Number.isInteger(drc.totalCount) && drc.totalCount>=0 &&
    drc.state===(drc.totalCount?'failed':'passed'),'DRC 未完整返回');
  expect(Array.isArray(drc.types) && drc.types.length===drc.totalCount,'DRC 明细数量不一致');
  expect(hasMore===false && Number.isInteger(ratlines) && ratlines>=0,'飞线结果不完整');
}

function inspectStage(key,baseline,raw,contract,live) {
  validateNative(live);
  const review=prepare(baseline,raw);
  const report=review();
  const candidate=review.parsed[1];
  const verification=verifyContract(contract,candidate);
  const lines=raw.split('\n');
  const track=candidate.layout.tracks.find(t=>t.net===net && t.layer===2 &&
    JSON.parse(lines[t.line-1].split('||')[0]).id==='e6038');
  expect(track && track.x===live.line.startX && track.y===live.line.startY &&
    track.ex===live.line.endX && track.ey===live.line.endY && track.width===live.line.lineWidth,
    '落盘走线与编辑器不一致');
  const codes=verification.violations.map(v=>v.code);
  const expected=key==='gap'?'PHYSICAL_OPEN_CIRCUIT':key==='narrow'?'TRACE_TOO_NARROW':null;
  expect(names.includes(key),'未知快照');
  const ok=report.status==='same' && !verification.indeterminate.length &&
    (expected ? verification.verdict==='FAIL' && codes.length===1 && codes[0]===expected &&
      verification.violations[0].net===net : verification.verdict==='PASS') &&
    (key==='gap' ? live.ratlines>0 && live.drc.state==='failed' : live.ratlines===0 && live.drc.state==='passed') &&
    track.x===5849.6245 && track.y===-2435 && track.ey===-2435 &&
    track.width===(key==='narrow'?7:8) && track.ex===(key==='gap'?5504.6245:5404.6245);
  return {key,ok,logical:report.status,track:{layer:track.layer,line:track.line,...live.line},
    drc:live.drc,ratlines:live.ratlines,connected:candidate.layout.copper.summary.connectedNets,
    verdict:verification.verdict,violations:verification.violations,hash:sha(raw)};
}

function run(binary,source,output) {
  const {dest,board,project,file}=sandbox(source,output);
  const baseline=fs.readFileSync(board,'utf8');
  const contract=freezeContract(parse(baseline,'PCB1'),contractOptions({intent}));
  const write=(name,data)=>fs.writeFileSync(path.join(dest,name),data,{flag:'wx'});
  write('baseline.contract.json',JSON.stringify(contract,null,2));
  const result=withSession(binary,project,(execute,version)=>{
    const stages=[];
    const capture=(key,update)=>{
      const live=execute('return await ('+measure.toString()+')('+JSON.stringify(uuid)+','+JSON.stringify(update)+');');
      validateNative(live);
      let stage,raw,reason;
      const deadline=Date.now()+12000;
      do {
        try {
          raw=fs.readFileSync(board,'utf8');
          stage=inspectStage(key,baseline,raw,contract,live);
          break;
        } catch(e) {
          reason=e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,180);
        }
      } while(Date.now()<deadline);
      if(!stage)throw reason;
      write(key+'.epcb2',raw);
      write(key+'.json',JSON.stringify(stage,null,2));
      stages.push(stage);
      console.error(key,'DRC',stage.drc.totalCount,'ratlines',stage.ratlines,'PinTrace',stage.verdict);
      return stage;
    };
    const base=capture('baseline',null);
    expect(base.ok && base.hash===pinned,'基准不符合实验条件');
    const narrow=capture('narrow',{lineWidth:7});
    expect(narrow.violations.some(v=>v.code==='TRACE_TOO_NARROW'),'未检出线宽错误，停止后续修改');
    const gap=capture('gap',{lineWidth:base.track.lineWidth,endX:base.track.endX+100});
    expect(gap.violations.some(v=>v.code==='PHYSICAL_OPEN_CIRCUIT'),'未检出断路，停止后续修改');
    capture('restored',{endX:base.track.endX});
    return {schema:'pintrace.live-loop/v1',version,intent,contractFingerprint:contract.fingerprint,stages};
  });
  expect(sha(fs.readFileSync(file))===pinned,'源文件已变化');
  const evidence={...result,sessionClosed:true,sourceUnchanged:true,passed:result.stages.every(s=>s.ok)};
  write('evidence.json',JSON.stringify(evidence,null,2)+'\n');
  return evidence;
}

function replay(dir) {
  const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
  const evidence=JSON.parse(read('evidence.json'));
  expect(evidence.schema==='pintrace.live-loop/v1' && evidence.intent===intent && evidence.sessionClosed===true &&
    evidence.passed===true && evidence.sourceUnchanged===true && evidence.stages?.length===4,'缺少完整实验记录');
  const boards=names.map(key=>read(key+'.epcb2'));
  expect(sha(boards[0])===pinned,'实验基准摘要不一致');
  const contract=freezeContract(parse(boards[0],'PCB1'),contractOptions({intent}));
  expect(contract.fingerprint===evidence.contractFingerprint &&
    JSON.stringify(JSON.parse(read('baseline.contract.json')))===JSON.stringify(contract),'契约与基准不一致');
  for(const [i,key] of names.entries()) {
    const saved=evidence.stages[i];
    const stage=inspectStage(key,boards[0],boards[i],contract,{...saved,line:saved.track,hasMore:false});
    expect(stage.ok && JSON.stringify(stage)===JSON.stringify(saved),'复核不一致 '+key);
  }
  return {evidence,boards};
}

if(require.main===module) {
  try {
    const result=process.argv[2]==='--replay' ? replay(process.argv[3]).evidence : run(...process.argv.slice(2));
    console.log(JSON.stringify(result,null,2));
    if(!result.passed)process.exitCode=1;
  } catch(e){console.error(e.message);process.exitCode=2;}
}
module.exports={sandbox,withSession,validateNative,inspectStage,intent,names,run,replay};
