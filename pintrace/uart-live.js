'use strict';
// A small UART review fixture built in new project copies using pinned local libraries.
// The client creates the schematic wires and routes each board. Never opens the source.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {invoke}=require('./project');
const {parse,compare}=require('./engine');
const {freezeContract,verifyContract,verificationExitCode}=require('./chain');
const {contractOptions}=require('./intent');
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
const index='RA6E2.eprj3',sheet='sch/Schematic1/P1.esch2',board='pcb/PCB2.epcb2';
const docs=['e6a2528e624140759706b28dea1a71e6','ea7c232c881335e0'];
const hashes={
  [index]:'a4b1f839d15161699fb45189b556bd2dc7ce4ab0a65726cb2833e0cefaf7222a',
  [sheet]:'ecb4666f49c29286117ddb1d373ccae57e73bc3872a2a91a4a5236a2de0cce05',
  'sch/Schematic1/Schematic1.ecfg':'43f565a2c0c13e42d428c5b935bdadff0f89ed164f95df5a9979ad06816168f3',
  [board]:'b397d46b568a09f6f320fa3c85cfc04f8d581157b8225bfb5b79c50cb2985ba3'
};
const intent='保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通';
const names=['baseline','planned','swapped','repaired'];
function sourceFiles(source){
  const files={};
  for(const [file,hash] of Object.entries(hashes)){
    const data=fs.readFileSync(path.join(source,file));
    assert.equal(sha(data),hash,'只支持固定版本的 RA6E2 样例 '+file);
    files[file]=data.toString('utf8');
  }
  return files;
}
function stagePlan(key){
  assert.ok(names.includes(key));
  const tp=key!=='baseline',swap=key==='swapped';
  const parts=[
    ['H1','J1',[300,480,180],[400,350,90]],
    ['H4','J2',[600,485,0],[1600,500,90]]
  ];
  // Use the first land of an unpopulated two-pad 0402 footprint as a probe point.
  if(tp)parts.push(['R1','TP1',[470,550,0],[1000,417.0401,90]]);
  const wires=[['TX',swap?495:485],['RX',swap?485:495]].map(([net,y])=>[net,[320,y,370,y]]);
  wires.push(['TX',[530,495,580,495]],['RX',[530,485,580,485]]);
  if(tp)wires.push(['TX',[410,550,450,550]]);
  const routes=[
    ['TX',1,400,swap?500:400,swap?500:1000,400,10],
    ...(swap?[['TX',1,500,400,1000,400,10]]:[]),
    ['TX',1,1000,400,1600,400,10],
    ...(!swap?[['RX',2,400,500,1600,500,10]]:
      [['RX',2,400,400,500,500,10],['RX',2,500,500,1600,500,10]])
  ];
  return {parts,wires,routes,previous:swap?'planned':key==='repaired'?'swapped':null};
}
function makeDocument(raw,pcb,plan){
  const start=raw.lastIndexOf('{"type":"DOCHEAD"');
  assert.ok(start>0);
  const records=raw.slice(start).trim().split('\n').map(line=>{
    const i=line.indexOf('||');
    return [JSON.parse(line.slice(0,i)),JSON.parse(line.slice(i+2).trim().replace(/\|$/,'')||'null')];
  });
  assert.equal(records[0][1].uuid,docs[Number(pcb)]);
  const parts=new Map();
  for(const [ref,name,sch,pos] of plan.parts){
    const id=records.find(([h,b])=>h.type==='ATTR'&&b?.key==='Designator'&&b.value===ref)[1].parentId;
    const c=records.find(([h])=>h.type==='COMPONENT'&&h.id===id)[1];
    const [x,y,angle]=pcb?pos:sch;
    parts.set(id,{name,x,y,angle,dx:x-c.x,dy:y-c.y});
  }
  const out=[];
  function put(h,b){out.push(JSON.stringify(h)+'||'+(b?JSON.stringify(b):'')+'|');}
  for(const [h,b] of records){
    const t=h.type;
    if(t==='COMPONENT'){
      const p=parts.get(h.id);
      if(p)put(h,{...b,x:p.x,y:p.y,[pcb?'angle':'rotation']:p.angle});
    }else if(t==='ATTR'){
      const p=parts.get(b?.parentId);
      if(p)put(h,{...b,...(Number.isFinite(b.x)?{x:b.x+p.dx,y:b.y+p.dy}:{}),value:b.key==='Designator'?p.name:b.value});
    }else if(t==='PAD_NET'){
      const [,id]=JSON.parse(h.id);
      if(parts.has(id))put(h,{...b,padNet:''});
    }else if(t==='NET'||t==='RULE_SELECTOR'){
      const old=JSON.parse(h.id)[1],name=t==='NET'?old:old[1];
      if(name==='')put(h,b);
    }else if(pcb||['DOCHEAD','META','CANVAS'].includes(t))put(h,b);
  }
  return raw.slice(0,start)+out.join('\n')+'\n';
}
function createCopy(files,dir,plan){
  fs.mkdirSync(dir);
  for(const [name,raw] of Object.entries(files)){
    const file=path.join(dir,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    if(plan.previous){
      fs.copyFileSync(path.join(dir,'..',plan.previous,name),file,fs.constants.COPYFILE_EXCL);
    }else fs.writeFileSync(file,name===sheet||name===board?makeDocument(raw,name===board,plan):raw,{flag:'wx'});
  }
  return path.join(dir,index);
}
async function draw(ids,plan){
  const end=Date.now()+40000;
  let p;
  do {
    p=await eda.dmt_Project.getCurrentProjectInfo();
    if(p?.uuid)break;
    await new Promise(r=>setTimeout(r,200));
  }while(Date.now()<end);
  if(!p?.uuid||!await eda.dmt_Project.waitForReady(p.uuid,15000))throw Error('工程未就绪');
  const open=async uuid=>{
    const tab=await eda.dmt_EditorControl.openDocument(uuid);
    if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,30000))throw Error('文档未就绪');
    if((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.uuid!==uuid)throw Error('活动文档不匹配');
  };
  await open(ids[0]);
  if(plan.previous){
    const wires=await eda.sch_PrimitiveWire.getAll();
    if(wires.length!==5||!await eda.sch_PrimitiveWire.delete(wires))throw Error('原理图导线替换失败');
  }
  for(const [net,points] of plan.wires)if(!await eda.sch_PrimitiveWire.create(points,net))throw Error('导线创建失败');
  if(!await eda.sch_Document.save())throw Error('原理图保存失败');
  if(!(await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:30000})).ok)throw Error('图页未同步');
  const net=await (await eda.sch_ManufactureData.getNetlistFile('PinTrace','Protel2')).text();
  await open(ids[1]);
  if(plan.previous){
    const traces=await eda.pcb_PrimitiveLine.getAll();
    if(!traces.length||!await eda.pcb_PrimitiveLine.delete(traces))throw Error('PCB 旧走线移除失败');
  }
  if(!await eda.pcb_Document.importChanges(undefined,true))throw Error('原理图变更导入失败');
  for(const args of plan.routes)if(!await eda.pcb_PrimitiveLine.create(...args,false))throw Error('PCB 走线创建失败');
  if(!await eda.pcb_Document.save())throw Error('PCB 保存失败');
  const drc=await eda.pcb_Drc.checkDetailed({includeGroups:true});
  const rats=await eda.pcb_Document.getRatlines({limit:200});
  return {net,version:await eda.sys_Environment.getEditorCurrentVersion(),
    drc:{state:drc.state,totalCount:drc.totalCount,failedItems:drc.failedItems,
      types:drc.violations.map(v=>v.errorType)},ratlines:rats.items.length,hasMore:rats.hasMore};
}
function measure(binary,project,plan){
  const cli=(...args)=>invoke(binary,...args);
  const prior=cli('session','list').filter(s=>s.status!=='closed');
  assert.ok(!prior.some(s=>s.path&&path.resolve(s.path).toLowerCase()===project.toLowerCase()));
  const opened=cli('open','--path',project,'--headless','true');
  const id=opened.sessionId;
  assert.ok(id&&opened.headless&&!prior.some(s=>s.sessionId===id),'无法确认独立会话');
  try{
    const code='return await ('+draw.toString()+')('+JSON.stringify(docs)+','+JSON.stringify(plan)+');';
    return cli('invoke','--session',id,'--code',code,'--timeout','105000');
  }finally{
    assert.equal(cli('session','close','--session',id,'--destroy')?.status,'closed','请核对实验会话 '+id);
  }
}
function run(binary,source,output){
  assert.ok(binary&&source&&output,'用法: node pintrace/uart-live.js 客户端.exe RA6E2目录 新输出目录');
  const root=fs.realpathSync(source),files=sourceFiles(root);
  const dest=path.join(fs.realpathSync(path.dirname(path.resolve(output))),path.basename(path.resolve(output)));
  const rel=path.relative(root,dest);
  assert.ok(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep),'输出目录必须在样例之外');
  assert.equal(invoke(binary,'mode','query').mode,'HALF_OFFLINE');
  fs.mkdirSync(dest);
  const write=(file,data)=>fs.writeFileSync(path.join(dest,file),data,{flag:'wx'});
  for(const key of names){
    const plan=stagePlan(key),dir=path.join(dest,key);
    const project=createCopy(files,dir,plan);
    const {net,...live}=measure(binary,project,plan);
    write(key+'.net',net);
    write(key+'.native.json',JSON.stringify(live,null,2));
    // Freeze before any proposed revision exists.
    if(key==='baseline')write('contract.json',JSON.stringify(baseline(dest),null,2));
    const stage=review(dest,key,readJSON(dest,'contract.json'));
    console.error(key,stage.version,'DRC',stage.drc.totalCount,'ratlines',stage.ratlines,stage.verdict,stage.exit);
  }
  sourceFiles(root);
  const evidence=collect(dest);
  write('evidence.json',JSON.stringify(evidence,null,2)+'\n');
  return replay(dest);
}
const read=(root,...names)=>fs.readFileSync(path.join(root,...names),'utf8');
const readJSON=(root,name)=>JSON.parse(read(root,name));
function baseline(root){
  return freezeContract(parse(read(root,'baseline',board),'baseline'),contractOptions({intent}));
}
function checkNative(live){
  assert.match(live.version,/^\d+\.\d+\.\d+$/);
  assert.deepEqual(live.drc,{state:'passed',totalCount:0,failedItems:0,types:[]},'原生 DRC 未完整通过');
  assert.equal(live.ratlines,0);
  assert.equal(live.hasMore,false);
}
function checkWires(sch,plan){
  const rows=sch.slice(sch.lastIndexOf('{"type":"DOCHEAD"')).trim().split('\n');
  const live=new Map();
  for(const line of rows){
    const split=line.indexOf('||'),h=JSON.parse(line.slice(0,split));
    if(!['WIRE','LINE','ATTR'].includes(h.type))continue;
    const body=line.slice(split+2).trim().replace(/\|$/,''),id=h.type+':'+h.id;
    if(body)live.set(id,JSON.parse(body));
    else live.delete(id); // CRDT tombstones from the preceding revision
  }
  const normal=([net,[x,y,ex,ey]])=>[net,Math.min(x,ex),y,Math.max(x,ex),ey];
  const nets=new Map([...live.values()].filter(b=>b.key==='NET').map(b=>[b.parentId,b.value]));
  const wires=[...live.keys()].filter(k=>k.startsWith('WIRE:'));
  const lines=[...live.entries()].filter(([k])=>k.startsWith('LINE:')).map(([,b])=>{
    assert.ok(live.has('WIRE:'+b.lineGroup));
    return normal([nets.get(b.lineGroup),[b.startX,b.startY,b.endX,b.endY]]);
  });
  assert.equal(wires.length,plan.wires.length);
  assert.deepEqual(lines.sort(),plan.wires.map(normal).sort(),'保存的原理图线段或网络错误');
  return wires.length;
}
function review(root,key,contract){
  const live=readJSON(root,key+'.native.json');
  checkNative(live);
  const raw=read(root,key,board),sch=read(root,key,sheet),net=read(root,key+'.net');
  const plan=stagePlan(key),candidate=parse(raw,key),layout=candidate.layout;
  const wireCount=checkWires(sch,plan);
  const expected={'J1-3':key==='swapped'?'RX':'TX','J1-4':key==='swapped'?'TX':'RX',
    'J2-1':'TX','J2-2':'RX',...(key==='baseline'?{}:{'TP1-1':'TX'})};
  const schematic=Object.fromEntries(parse(net,key).pins);
  assert.deepEqual(schematic,expected,'导出网表与实验设计不符');
  assert.deepEqual(Object.fromEntries(candidate.pins),expected,'实际 PCB 网络与实验设计不符');
  assert.equal(layout.points.length,key==='baseline'?7:9);
  const diff=compare(net,raw);
  assert.equal(diff.status,'same');
  const {connectedNets,openNets,indeterminateNets,copperConflicts,foreignShorts}=layout.copper.summary;
  assert.deepEqual([connectedNets,openNets,indeterminateNets,copperConflicts,foreignShorts],[2,0,0,0,0]);
  const pads=layout.points.map(({pin,net,x,y,isThroughHole})=>[pin,net,x,y,isThroughHole]);
  const routes=layout.tracks.map(t=>[t.net,t.layer,t.x,t.y,t.ex,t.ey,t.width]);
  assert.deepEqual([...new Set(routes.map(([net,layer])=>net+layer))].sort(),['RX2','TX1']);
  const v=verifyContract(contract,candidate),exit=verificationExitCode(v);
  assert.equal(exit,key==='swapped'?4:0);
  assert.deepEqual(v.swaps,key==='swapped'?[{pins:['J1-3','J1-4'],nets:['RX','TX']}]:[]);
  if(key==='planned'||key==='repaired')assert.deepEqual(v.accepted,[{code:'ALLOWED_ADD',pin:'TP1-1',net:'TX'}]);
  return {key,previous:plan.previous,version:live.version,drc:live.drc,ratlines:live.ratlines,hasMore:live.hasMore,
    logical:diff.status,wireCount,connected:connectedNets,verdict:v.verdict,exit,accepted:v.accepted,swaps:v.swaps,
    schematic,pads,routes,boardSHA256:sha(raw),sheetSHA256:sha(sch),netSHA256:sha(net)};
}
function collect(root){
  const contract=readJSON(root,'contract.json');
  assert.deepEqual(contract,baseline(root),'冻结契约与改前板不匹配');
  const stages=names.map(key=>review(root,key,contract));
  assert.equal(new Set(stages.map(s=>s.version)).size,1);
  return {schema:'pintrace.uart/v1',intent,contractFingerprint:contract.fingerprint,stages};
}
function replay(root){
  const derived=collect(root);
  assert.deepEqual(derived,readJSON(root,'evidence.json'),'快照与留档不符');
  return derived;
}
module.exports={run,replay,checkNative,stagePlan,makeDocument};
if(require.main===module){
  const [mode,dir,out]=process.argv.slice(2);
  try {
    const result=mode==='--replay'?replay(dir):run(mode,dir,out);
    console.log(JSON.stringify(result,null,2));
  }catch(error){console.error(error.message);process.exitCode=2;}
}
