'use strict';
// Native incremental experiment. Never open the user's own design or a shared editor.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {invoke}=require('./project');
const captureNetlist=require('./capture');
const {execFileSync}=require('node:child_process');
const {freezeContract,verifyContract,verificationExitCode}=require('./chain');
const {prepare,exitCode,parse}=require('./engine');
const sha=text=>createHash('sha256').update(text).digest('hex');
const pinned='9abe04a1c69404883698c2c743ec58fa5d64f05d12e667b0e1381b68d831c101';
const project='X86-PC-eprj3.eprj3',board='pcb/PCB.epcb2';
const plan=[
  ['baseline',10,-8556.9246],
  ['planned',11,-8556.9246],
  ['gap',11,-8500],
  ['repaired',11,-8556.9246]
];

// Runs in the client's documented CLI command space, on a disposable copy.
async function waitReady(){
  for(let i=0;i<400;i++){
    const p=await eda.dmt_Project.getCurrentProjectInfo();
    if(p?.uuid){
      if(await eda.dmt_Project.waitForReady(p.uuid,40000))return true;
      break;
    }
    await new Promise(r=>setTimeout(r,150));
  }
  throw Error('project not ready');
}
async function activate(uuid){
  const tab=await eda.dmt_EditorControl.openDocument(uuid);
  if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,85000)||
      (await eda.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==uuid)throw Error('document not ready '+uuid);
  return true;
}
async function measure(stage,width,endY){
  const pcb='c79c9d432c293f85';
  if((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==pcb)throw Error('wrong PCB');
  const power='ace82b7a5dffadeb',hdd='84b00edee0bf3c1b';
  const read=async id=>{
    const line=await eda.pcb_PrimitiveLine.get(id);
    if(!line||line.getState_Layer()!==1)throw Error('not a top-layer trace');
    return [line.getState_Net(),line.getState_StartX(),line.getState_StartY(),
      line.getState_EndX(),line.getState_EndY(),line.getState_LineWidth()];
  };
  const before=[await read(hdd),await read(power)];
  if(before[0][0]!=='HDD_LED+'||before[1][0]!=='POWER_LED+')throw Error('unexpected net');
  if(stage!=='baseline'){
    if(stage==='planned')await eda.pcb_PrimitiveLine.modify(hdd,{lineWidth:width});
    else await eda.pcb_PrimitiveLine.modify(power,{endY});
    if(!await eda.pcb_Document.save())throw Error('save failed');
  }
  const after=[await read(hdd),await read(power)];
  const rats=[];
  for(const net of ['HDD_LED+','POWER_LED+']){
    const r=await eda.pcb_Document.getRatlines({net,limit:200});
    if(r.hasMore!==false)throw Error('truncated ratlines');
    rats.push(r.items.length);
  }
  return {before,after,rats,version:await eda.sys_Environment.getEditorCurrentVersion()};
}

function capture(binary,source,dest){
  const cli=(...a)=>invoke(path.resolve(binary),...a);
  const root=fs.realpathSync(source);
  assert.equal(sha(fs.readFileSync(path.join(root,board))),pinned);
  assert.equal(sha(fs.readFileSync(path.join(root,project))),'a435c7b07a993d9062f353a2d63006f950a78d310befba3eaf5ff3c15a9333e1');
  const copy=path.resolve(dest,'copy');
  fs.mkdirSync(dest);
  fs.cpSync(root,copy,{recursive:true,filter:f=>{
    const st=fs.lstatSync(f);
    assert(!st.isSymbolicLink());
    return st.isDirectory()||/\.(eprj3|epcb2|esch2|ecfg)$/.test(f);
  }});
  const file=fs.realpathSync(path.join(copy,project));
  const write=(name,data)=>fs.writeFileSync(path.join(dest,name),data,{flag:'wx'});
  write('contract.json',JSON.stringify(lock(parse(fs.readFileSync(path.join(copy,board),'utf8'),'X86-PC')),null,2));
  const prev=cli('session','list').filter(s=>s.status!=='closed');
  assert(!prev.some(s=>s.path&&path.resolve(s.path).toLowerCase()===file.toLowerCase()));
  const session=cli('open','--path',file,'--headless','true');
  const id=session.sessionId;
  assert(id&&session.headless&&session.path===file&&!prev.some(s=>s.sessionId===id));
  try{
    const run=(fn,...args)=>{
      const code='return await ('+fn.toString()+')(...'+JSON.stringify(args)+');';
      const result=JSON.parse(execFileSync(path.resolve(binary),
        ['invoke','--session',id,'--code',code,'--timeout','240000'],
        {windowsHide:true,encoding:'utf8',timeout:260000}).trim());
      assert.equal(result.ok,true);
      return result.value;
    };
    assert.equal(run(waitReady),true);
    assert.equal(run(activate,'ff7cdd3b71e6c740'),true);
    captureNetlist(path.resolve(binary),id,path.join(dest,'schematic.net'));
    assert.equal(run(activate,'c79c9d432c293f85'),true);
    let previous;
    for(const [key,w,y] of plan){
      const live=run(measure,key,w,y);
      write(key+'.json',JSON.stringify(live,null,2));
      console.log(key,live.after,live.rats);
      if(previous)assert.deepEqual(live.before,previous);
      previous=live.after;
      assert.equal(live.after[0][5],w);
      assert.equal(live.after[1][4],y);
      const file=path.join(copy,board);
      let raw;
      for(let i=0;i<30;i++){
        raw=fs.readFileSync(file,'utf8');
        if(matches(raw,live.after))break;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,200);
      }
      assert(matches(raw,live.after),'saved lines do not match readback');
      write(key+'.epcb2',raw);
    }
  }finally{
    assert.equal(cli('session','close','--session',id,'--destroy').status,'closed');
  }
  assert.equal(sha(fs.readFileSync(path.join(root,board))),pinned);
  write('closed.json',JSON.stringify({closed:true,source:pinned}));
}
function lock(parsed){
  return freezeContract(parsed,{protect:'JFP1-1,JFP1-2',requireCopper:true});
}
function matches(raw,expected){
  return ['84b00edee0bf3c1b','ace82b7a5dffadeb'].every((id,i)=>{
    const at=raw.lastIndexOf('"id":"'+id+'"');
    if(at<0)return false;
    const end=raw.indexOf('\n',at);
    const line=raw.slice(at,end<0?undefined:end).split('||')[1];
    if(!line||line==='|')return false;
    const b=JSON.parse(line.trim().replace(/\|$/,''));
    return JSON.stringify([b.netName,b.startX,b.startY,b.endX,b.endY,b.width])===JSON.stringify(expected[i]);
  });
}
function validateStep(i,live,increment){
  const [key,w,y]=plan[i];
  const expected=(width,endY)=>[['HDD_LED+',6000,-8400,6000,-8609.0754,width],
    ['POWER_LED+',5950,-8400,5950,endY,10]];
  const [,oldWidth,oldEnd]=plan[Math.max(0,i-1)];
  assert.deepEqual(live.before,expected(oldWidth,oldEnd));
  assert.deepEqual(live.after,expected(w,y));
  const cut=key==='gap';
  assert.deepEqual(live.rats,[0,cut?1:0]);
  assert.equal(increment.status,'same');
  assert.equal(increment.guard.passed,true);
  const {copperReview:c,copperDiff:d}=increment;
  assert.equal(d.comparable,true);
  assert.deepEqual(c.reasons,[]);
  assert.deepEqual(c.candidate,{inspectExitCode:5,shorts:11,opens:cut?1:0,
    padConflicts:0,unsupported:0,indeterminate:0});
  assert.equal(c.change,cut?'NEW_ALERTS':'NO_NEW_ALERTS');
  assert.deepEqual(d.newlyOpened.map(o=>o.net),cut?['POWER_LED+']:[]);
  assert.deepEqual([c.existingShorts,c.newShorts,c.removedShorts],[11,0,0]);
  const code=exitCode(increment);
  assert.equal(code,cut?5:0);
  return {key,widthMil:w,powerEndY:y,ratlines:live.rats,change:c.change,existing:c.existingShorts,
    newOpens:d.newlyOpened.map(o=>o.net),incrementalCode:code,boardCode:c.candidate.inspectExitCode};
}
function checkNets(sch,pcb){
  for(const [net,peers] of [['HDD_LED+',['JFP1-1','R426-1']],['POWER_LED+',['JFP1-2','R428-1']]]){
    assert.deepEqual(sch.nets.get(net),peers);
    assert.deepEqual(pcb.nets.get(net),peers);
  }
  const schematicOnly=[...sch.pins.keys()].filter(p=>!pcb.pins.has(p)).length;
  const pcbOnly=[...pcb.pins.keys()].filter(p=>!sch.pins.has(p)).length;
  const nameDifferences=[...sch.pins].filter(([p,v])=>pcb.pins.has(p)&&pcb.pins.get(p)!==v).length;
  return {schematicNets:sch.nets.size,schematicPins:sch.pins.size,pcbNets:pcb.nets.size,
    pcbPins:pcb.pins.size,schematicOnly,pcbOnly,nameDifferences};
}
function collect(dir){
  const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
  assert.deepEqual(JSON.parse(read('closed.json')),{closed:true,source:pinned});
  const base=read('baseline.epcb2');
  assert.equal(sha(base),pinned);
  const net=read('schematic.net'),sch=parse(net,'X86-PC schematic');
  const contract=JSON.parse(read('contract.json'));
  let comparison;
  const stages=plan.map(([key],i)=>{
    const raw=read(key+'.epcb2');
    const live=JSON.parse(read(key+'.json'));
    assert(matches(raw,live.after));
    const compare=prepare(base,raw);
    if(i===0){
      assert.deepEqual(contract,lock(compare.parsed[0]));
      comparison=checkNets(sch,compare.parsed[0]);
    }
    const candidate=compare.parsed[1];
    assert.deepEqual(checkNets(sch,candidate),comparison);
    const strict=verifyContract(contract,candidate);
    assert.equal(verificationExitCode(strict),5);
    const codes=strict.violations.map(v=>v.code);
    assert.equal(codes.filter(c=>c==='FOREIGN_COPPER_SHORT').length,11);
    assert.deepEqual(strict.violations.filter(v=>v.code==='PHYSICAL_OPEN_CIRCUIT').map(v=>v.net),
      key==='gap'?['POWER_LED+']:[]);
    assert.equal(codes.length,key==='gap'?12:11);
    const stage=validateStep(i,live,compare({protect:'JFP1-1,JFP1-2'}));
    return {...stage,strictCode:verificationExitCode(strict),version:live.version,
      boardSHA256:sha(raw),readbackSHA256:sha(read(key+'.json'))};
  });
  assert.equal(new Set(stages.map(s=>s.version)).size,1);
  return {schema:'pintrace.x86-live/v1',contractFingerprint:contract.fingerprint,
    netSHA256:sha(net),comparison,stages};
}
function replay(dir){
  const report=collect(dir);
  assert.deepEqual(report,JSON.parse(fs.readFileSync(path.join(dir,'evidence.json'),'utf8')));
  return report;
}
if(require.main===module){
  const [mode,source,dest]=process.argv.slice(2);
  if(mode==='--replay')console.log(JSON.stringify(replay(source),null,2));
  else {
    capture(mode,source,dest);
    const report=JSON.stringify(collect(dest),null,2)+'\n';
    fs.writeFileSync(path.join(dest,'evidence.json'),report,{flag:'wx'});
    process.stdout.write(report);
  }
}
module.exports={validateStep,collect,checkNets,replay};
