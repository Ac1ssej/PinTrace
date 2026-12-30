'use strict';
// Extra branch on a disposable copy of the planned I2C lab only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {invoke}=require('./project');
const {review}=require('./joint');
const {PROJECT_FILE,BOARD_REL,SHEET_REL,readProjectDocs,replay:replayLab}=require('./second-live');
const hash=data=>createHash('sha256').update(data).digest('hex');
async function edit(docs){
  for(let i=0;i<200;i++){
    const p=await eda.dmt_Project.getCurrentProjectInfo();
    if(p?.uuid&&await eda.dmt_Project.waitForReady(p.uuid,20000))break;
    if(i===199)throw Error('not ready');
    await new Promise(r=>setTimeout(r,150));
  }
  const open=async uuid=>{
    const tab=await eda.dmt_EditorControl.openDocument(uuid);
    if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,30000)||
      (await eda.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==uuid)throw Error('wrong document');
  };
  await open(docs.pageUuid);
  const parts=await eda.sch_PrimitiveComponent.getAll();
  const resistor=parts.find(c=>c.getState_Designator()==='R1');
  if(!resistor||parts.some(c=>c.getState_Designator()==='R3'))throw Error('unexpected source');
  const [dev]=await eda.lib_Device.getByLcscIds(['C22775']);
  const component=await eda.sch_PrimitiveComponent.create({libraryUuid:dev.libraryUuid,uuid:dev.uuid},530,680,undefined,0,false);
  component.setState_Designator('R3');
  await component.done();
  const pins=await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(component.getState_PrimitiveId());
  const pin=num=>pins.find(p=>String(p.pinNumber)===num);
  const a=pin('1'),b=pin('2');
  const r1Pins=await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(resistor.getState_PrimitiveId());
  const tap=r1Pins.find(p=>String(p.pinNumber)==='2');
  if(!await eda.sch_PrimitiveWire.create([a.x,a.y,a.x,tap.y],'SDA_MCU')||
     !await eda.sch_PrimitiveWire.create([b.x,b.y,b.x+40,b.y],'SPARE'))throw Error('wire creation failed');
  if(!await eda.sch_Document.save()||!(await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:30000})).ok)
    throw Error('schematic save failed');
  const net=await (await eda.sch_ManufactureData.getNetlistFile('PinTrace','Protel2')).text();
  await open(docs.pcbUuid);
  if(!await eda.pcb_Document.importChanges(docs.schUuid,true))throw Error('R3 import failed');
  const all=await eda.pcb_PrimitiveComponent.getAll();
  if(!all.some(c=>c.getState_Designator()==='R3'))
    throw Error('R3 absent after import');
  const id=ref=>all.find(c=>c.getState_Designator()===ref).getState_PrimitiveId();
  await eda.pcb_PrimitiveComponent.modify(id('R3'),{x:1300,y:200,rotation:0});
  const pad=async(ref,n)=>(await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id(ref)))
    .find(p=>String(p.getState_PadNumber())===n);
  const first=await pad('R3','1'),second=await pad('R3','2'),source=await pad('R1','2');
  const x=first.getState_X();
  if(first.getState_Net()!=='SDA_MCU'||second.getState_Net()!=='SPARE')throw Error('R3 nets: '+[first.getState_Net(),second.getState_Net()]);
  if(!await eda.pcb_PrimitiveLine.create('SDA_MCU',1,x,first.getState_Y(),x,source.getState_Y(),10,false)||
    !await eda.pcb_Document.save())throw Error('PCB save failed');
  const drc=await eda.pcb_Drc.checkDetailed({includeGroups:true});
  const rats=await eda.pcb_Document.getRatlines({limit:200});
  return {netURI:encodeURIComponent(net),version:await eda.sys_Environment.getEditorCurrentVersion(),
    drc:{state:drc.state,totalCount:drc.totalCount,failedItems:drc.failedItems,types:drc.violations.map(v=>v.errorType)},
    ratlines:rats.items.length,hasMore:rats.hasMore};
}
function run(binary,root,dest){
  const cli=(...args)=>invoke(path.resolve(binary),...args);
  const input=name=>fs.readFileSync(path.join(root,name),'utf8');
  const plan=replayLab(root).stages.find(s=>s.key==='planned');
  const contract=JSON.parse(input('contract.json'));
  assert.equal(contract.fingerprint,'91fd3a5a');
  const before=review(contract,input('planned.net'),input('planned/'+BOARD_REL));
  assert.equal(before.exitCode,0);
  fs.mkdirSync(dest);
  const write=(file,data)=>fs.writeFileSync(path.join(dest,file),data,{flag:'wx'});
  write('contract.json',input('contract.json'));
  const copy=path.resolve(dest,'branch');
  fs.mkdirSync(copy);
  for(const [name,key] of [[PROJECT_FILE,'projectSHA256'],[BOARD_REL,'boardSHA256'],[SHEET_REL,'sheetSHA256']]){
    const file=path.join(copy,name),text=input('planned/'+name);
    assert.equal(hash(text),plan[key]);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text,{flag:'wx'});
  }
  for(const rel of ['sch/Schematic1/Schematic1.ecfg','panel/Panel1.epan2']){
    const file=path.join(copy,rel);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.copyFileSync(path.join(root,'planned',rel),file,fs.constants.COPYFILE_EXCL);
  }
  const docs=JSON.parse(input('planned.native.json')).docs;
  const command='return await ('+edit.toString()+')('+JSON.stringify(docs)+');';
  write('invoke.js',command);
  const file=path.join(copy,PROJECT_FILE);
  assert.equal(cli('mode','query').mode,'HALF_OFFLINE');
  const prev=cli('session','list').filter(s=>s.status!=='closed');
  assert(!prev.some(s=>s.path&&s.path.toLowerCase()===file.toLowerCase()));
  const session=cli('open','--path',file,'--headless','true');
  assert(session.sessionId&&session.headless&&session.path===file&&!prev.some(s=>s.sessionId===session.sessionId));
  let result;
  try{
    result=cli('invoke','--session',session.sessionId,'--code-file',path.resolve(dest,'invoke.js'),'--timeout','105000');
  }finally{
    assert.equal(cli('session','close','--session',session.sessionId,'--destroy').status,'closed');
  }
  const {netURI,...native}=result;
  const net=decodeURIComponent(netURI);
  write('branch.net',net);
  const board=fs.readFileSync(path.join(copy,BOARD_REL),'utf8');
  const data={...native,stage:'branch',docs,contractFingerprint:contract.fingerprint,
    projectSHA256:hash(fs.readFileSync(path.join(copy,PROJECT_FILE))),parentBoardSHA256:plan.boardSHA256,
    netSHA256:hash(net),boardSHA256:hash(board),sheetSHA256:hash(fs.readFileSync(path.join(copy,SHEET_REL)))};
  write('branch.native.json',JSON.stringify(data,null,2));
  const report=review(contract,net,board);
  write('branch.joint.json',JSON.stringify(report,null,2));
  return replay(root,dest);
}
function replay(root,dest){
  const lab=replayLab(root);
  const read=name=>fs.readFileSync(path.join(dest,name),'utf8');
  const native=JSON.parse(read('branch.native.json')),contract=JSON.parse(read('contract.json'));
  const plan=lab.stages.find(s=>s.key==='planned');
  assert.equal(native.stage,'branch');
  assert.equal(native.parentBoardSHA256,plan.boardSHA256);
  assert.equal(hash(read('contract.json')),lab.contractSHA256);
  assert.equal(native.contractFingerprint,lab.contractFingerprint);
  assert.equal(native.version,plan.version);
  const project=read('branch/'+PROJECT_FILE),sheet=read('branch/'+SHEET_REL);
  const board=read('branch/'+BOARD_REL),net=read('branch.net');
  assert.deepEqual(native.docs,plan.docs);
  assert.deepEqual(readProjectDocs(project,sheet,board).docs,plan.docs);
  for(const [key,value] of Object.entries({project,sheet,board,net}))
    assert.equal(native[key+'SHA256'],hash(value));
  assert.deepEqual(native.drc,{state:'passed',totalCount:0,failedItems:0,types:[]});
  assert.deepEqual([native.ratlines,native.hasMore],[0,false]);
  const result=review(contract,net,board);
  assert.deepEqual(result,JSON.parse(read('branch.joint.json')));
  assert.equal(result.exitCode,4);
  assert.equal(result.summary.logicalAligned,true);
  assert.equal(result.pcb.inspectExitCode,0);
  assert.deepEqual(result.pcb.accepted,plan.accepted);
  assert.deepEqual(result.issues.map(i=>i.side).sort(),['pcb','schematic']);
  for(const i of result.issues){
    assert.equal(i.pin,'P1-1');
    assert.deepEqual(i.broken,[]);
    assert.equal(i.retargeted.length,1);
    const [branch]=i.retargeted;
    assert.deepEqual([branch.pin,branch.net,branch.terminal],['R3-2','SPARE','single-pin']);
    assert.deepEqual(branch.steps.map(s=>[s.entry,s.exit]),[['R1-1','R1-2'],['R3-1','R3-2']]);
  }
  const {docs,...summary}=native;
  return {...summary,nativeSHA256:hash(read('branch.native.json')),exitCode:result.exitCode,
    logicalAligned:true,issues:result.issues.map(i=>i.message)};
}
if(require.main===module){
  const [mode,root,dest]=process.argv.slice(2);
  const summary=mode==='--replay'?replay(root,dest):run(mode,root,dest);
  console.log(JSON.stringify(summary,null,2));
}
module.exports={replay};
