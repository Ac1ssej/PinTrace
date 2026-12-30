'use strict';
// Exercise the packaged menu functions on fresh disposable copies of the UART lab.
// The real document, export, geometry and selection services are used. Only modal
// dialogs and local file pickers are substituted so this can run headlessly.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {invoke}=require('./project');
const record=require('./evidence/UART-loop');

async function exercise(host,contract,intent,baseline,renameIntent){
  const dialogs=[],inputs=[],saved=[],info=[],selected=[];
  const wrapped={
    sys_Dialog:{
      showInformationMessage:(content,title)=>info.push({content,title}),
      showConfirmationMessage:(content,title,yes,no,fn)=>dialogs.push(()=>fn(true)),
      showInputDialog:(text,after,title,type,value,options,fn)=>{
        inputs.push(text);
        dialogs.push(n=>fn(type==='text'?intent:n));
      }
    },
    sys_FileSystem:{
      openReadFileDialog:async ext=>({text:async()=>ext==='.txt'?intent:JSON.stringify(contract)}),
      saveFile:async data=>saved.push(JSON.parse(await data.text()))
    }
  };
  // Forward only the services used by the extension.
  for(const key of ['dmt_SelectControl','dmt_Board','dmt_EditorControl','sch_Document',
    'sch_ManufactureData','sys_FileManager','lib_LibrariesList','lib_Footprint',
    'pcb_PrimitiveComponent','pcb_Document','pcb_SelectControl'])wrapped[key]=host[key];
  const api=create(wrapped);
  if(baseline){
    await api.freezeBaseline();
    while(dialogs.length)await dialogs.shift()();
    await api.freezeFromText();
    while(dialogs.length)await dialogs.shift()();
    // Re-enter from PCB with a future rename on the unchanged baseline.
    intent=renameIntent;
    await api.freezeBaseline();
    while(dialogs.length)await dialogs.shift()();
  }
  await api.exportReport();
  const report=saved.find(s=>s.schema==='pintrace.joint/v1');
  if(report){
    const count=report.summary.swaps?4:1;
    for(let i=1;i<=count;i++){
      await api.reviewBoard();
      if(dialogs.length){
        await dialogs.shift()(i);
        selected.push(await host.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId());
      }
    }
  }
  return {info,inputs,selected,frozen:saved.find(s=>s.schema==='pintrace.contract/v1')?.fingerprint,
    fromText:saved[1]?.fingerprint,
    rename:saved.find(s=>s.allow?.renameNets?.length)?.fingerprint,
    exit:report?.exitCode,summary:report?.summary,contract:report?.contractFingerprint};
}

function check(binary,root,entry,dest){
  const cli=(...args)=>invoke(path.resolve(binary),...args);
  const contract=JSON.parse(fs.readFileSync(path.join(root,'contract.json'),'utf8'));
  assert.equal(contract.fingerprint,record.contractFingerprint);
  const renameIntent='保护 J1，允许将 TX 改名为 DBG_TX，要求物理铜连通';
  const original=fs.readFileSync(path.join(root,'baseline/pcb/PCB2.epcb2'),'utf8');
  const expected=require('./chain').freezeContract(require('./engine').parse(original,'UART'),
    require('./intent').contractOptions({intent:renameIntent}));
  const bundle=fs.readFileSync(entry,'utf8');
  fs.mkdirSync(dest);
  for(const stage of record.stages){
    const dir=path.resolve(dest,stage.key);
    fs.cpSync(path.join(root,stage.key),dir,{recursive:true});
    const code=path.join(dir,'pintrace-test.js');
    const prelude=`
      let p;
      for(let i=0;i<200;i++){
        p=await eda.dmt_Project.getCurrentProjectInfo();
        if(p?.uuid)break;
        await new Promise(f=>setTimeout(f,200));
      }
      if(!await eda.dmt_Project.waitForReady(p.uuid,15000))throw Error("project not ready");
      const tab=await eda.dmt_EditorControl.openDocument('e6a2528e624140759706b28dea1a71e6');
      if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,30000))throw Error("page not ready");
      function create(eda){\n${bundle}\nreturn edaEsbuildExportName;}
      return await (${exercise})(eda,${JSON.stringify(contract)},${JSON.stringify(record.intent)},${stage.key==='baseline'},${JSON.stringify(renameIntent)});`;
    fs.writeFileSync(code,prelude,{flag:'wx'});
    const prev=cli('session','list').filter(s=>s.status!=='closed');
    const session=cli('open','--path',path.join(dir,'RA6E2.eprj3'),'--headless','true');
    const id=session.sessionId;
    assert(id&&session.headless&&session.path===path.join(dir,'RA6E2.eprj3')&&!prev.some(s=>s.sessionId===id));
    try{
      const result=cli('invoke','--session',id,'--code-file',code,'--timeout','110000');
      fs.writeFileSync(path.join(dir,'menu-result.json'),JSON.stringify(result,null,2),{flag:'wx'});
      console.log(stage.key,result.exit,result.frozen||result.contract,result.selected,result.info);
      assert.equal(result.exit,stage.exit);
      assert.equal(result.contract,contract.fingerprint);
      assert.equal(result.summary.pcbInspectExitCode,0);
      assert.equal(result.summary.logicalAligned,true);
      if(stage.key==='baseline'){
        assert.equal(result.frozen,contract.fingerprint);
        assert.equal(result.fromText,contract.fingerprint);
        assert.equal(result.rename,expected.fingerprint);
        console.log('Future rename fingerprint',result.rename);
      }
      if(stage.key==='swapped'){
        assert.equal(result.summary.swaps,1);
        assert.equal(result.info.length,0);
        assert.equal(result.selected.length,4);
        assert.equal(new Set(result.selected.flat()).size,4);
        assert.match(result.inputs[0],/焊盘 J1-3[\s\S]*焊盘 J1-4[\s\S]*走线 RX[\s\S]*走线 TX/);
      }else assert.match(result.info[0].title,/PASS/);
    }finally{
      assert.equal(cli('session','close','--session',id,'--destroy').status,'closed');
    }
  }
}
if(require.main===module)check(...process.argv.slice(2));
module.exports={exercise,check};
