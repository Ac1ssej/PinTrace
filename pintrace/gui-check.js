'use strict';
// Read-only checks for the visible UART lab. No menu invocation or selection here.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {invoke}=require('./project');
const manifest=require('./extension/extension.json');
const {review}=require('./joint');
const {locations}=require('./editor');
const {replay}=require('./uart-live');
const digest=data=>crypto.createHash('sha256').update(data).digest('hex');
const read=file=>fs.readFileSync(file,'utf8');

function extension(list){
  const found=list.filter(e=>e.uuid===manifest.uuid);
  assert.equal(found.length,1,'当前会话未唯一识别 PinTrace');
  const e=found[0];
  assert.equal(e.config.version,manifest.version,'扩展版本不一致');
  assert.equal(e.isEnable,true,'扩展未启用');
  return {version:e.config.version,enabled:true,topMenu:e.isShowAtHeaderMenu};
}

// File exports contain embedded libraries, whereas the editor prepends referenced
// project footprints. Row numbers need not match, so compare semantic evidence.
function checkReport(actual,expected){
  for(const field of ['schema','contractFingerprint','exitCode','verdict','passed','summary','comparison'])
    assert.deepEqual(actual[field],expected[field],field);
  const issues=r=>r.issues.map(({line,...issue})=>issue);
  assert.deepEqual(issues(actual),issues(expected));
  assert.deepEqual(actual.schematic,expected.schematic);
  const {copper,...pcb}=actual.pcb;
  const {copper:expectedCopper,...expectedPcb}=expected.pcb;
  assert.deepEqual(pcb,expectedPcb);
  // Live documents need not retain the same layer display names as disk files.
  for(const field of ['hasRouting','layersUsed','summary','opens','unsupported',
    'indeterminate','conflicts','shorts'])assert.deepEqual(copper[field],expectedCopper[field],field);
  return {exitCode:actual.exitCode,logicalAligned:actual.summary.logicalAligned,swaps:actual.summary.swaps};
}

function selection(ids,targets,kind,pin){
  assert.ok(['trace','pad'].includes(kind));
  const matching=targets.filter(t=>t.kind===kind&&t.pin===pin);
  assert.equal(matching.length,1,'期望的定位目标不唯一');
  const t=matching[0];
  assert.deepEqual(ids,[t.id],'当前选中对象与本地 PCB 目标不一致');
  return {kind,pin,layer:t.layer,net:t.net,x:t.x,y:t.y,sourceLine:t.line};
}

function stageFiles(record,lab,project,stage,contractFile){
  const expected=record.stages.find(s=>s.key===stage);
  assert.ok(expected,'未知的 UART 阶段');
  const root=path.dirname(project);
  assert.equal(digest(read(project)),digest(read(path.join(lab,stage,'RA6E2.eprj3'))),'工程索引不符');
  const board=read(path.join(root,'pcb/PCB2.epcb2'));
  assert.equal(digest(board),expected.boardSHA256,'板文件与指定阶段不符');
  assert.equal(digest(read(path.join(root,'sch/Schematic1/P1.esch2'))),expected.sheetSHA256,'图页摘要不符');
  const contract=JSON.parse(read(contractFile));
  assert.deepEqual(contract,JSON.parse(read(path.join(lab,'contract.json'))),'冻结结果与基准不同');
  const r=review(contract,read(path.join(lab,stage+'.net')),board);
  return {board,contract,r};
}

// A match verifies file contents only, never proves a click, install or selection.
function exportsOnly(lab,dir){
  const record=replay(lab);
  const stages=['baseline','swapped','repaired'].map(stage=>{
    const {r}=stageFiles(record,lab,path.join(dir,stage,'RA6E2.eprj3'),stage,path.join(dir,'contract.json'));
    const raw=read(path.join(dir,stage+'.json'));
    return {stage,...checkReport(JSON.parse(raw),r),sha256:digest(raw)};
  });
  assert.deepEqual(stages.map(s=>s.exitCode),[0,4,0]);
  return {scope:'exports-only',contract:record.contractFingerprint,stages};
}
function run(binary,lab,sessionId,project,stage,contractFile,reportFile,kind,pin){
  const {board,contract,r}=stageFiles(replay(lab),lab,project,stage,contractFile);
  const cli=(...args)=>invoke(path.resolve(binary),...args);
  const session=cli('session','list').find(s=>s.sessionId===sessionId);
  assert.ok(session&&session.status==='alive'&&session.headless===false,'需要已打开的可见会话');
  assert.equal(fs.realpathSync(session.path),fs.realpathSync(project),'会话不属于指定工程');
  const installed=extension(cli('functions','--session',sessionId));
  const result={stage,installed,contract:contract.fingerprint};
  if(reportFile&&reportFile!=='-'){
    const raw=read(reportFile);
    result.exported={...checkReport(JSON.parse(raw),r),sha256:digest(raw)};
  }
  if(kind||pin){
    const ids=cli('invoke','--session',sessionId,'--code',
      'return await eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId();');
    result.selected=selection(ids,locations({board:{text:board}},r),kind,pin);
  }
  return result;
}

if(require.main===module){
  try{
    const args=process.argv.slice(2);
    const result=args[0]==='--exports'?exportsOnly(...args.slice(1)):run(...args);
    console.log(JSON.stringify(result,null,2));
  }
  catch(e){console.error(e.message);process.exitCode=2;}
}
module.exports={extension,selection,checkReport,exportsOnly,run};
