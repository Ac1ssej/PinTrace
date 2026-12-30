'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {capture,freeze,review,locations,locate}=require('./editor');
const {buildDemoScenario}=require('./joint-ui');
const record=require('./evidence/UART-loop');

test('text and dialog freeze share preview, single-use confirmation and freshness checks',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const menu=fs.readFileSync(require.resolve('./extension/menu'),'utf8');
  for(const mode of ['dialog','text','noFile','empty','bad','oversize','cancel','stale']){
    const {eda,state}=fixture('baseline');
    const errors=[],saved=[],confirmations=[];
    let input;
    eda.sys_Dialog={
      showInformationMessage:message=>errors.push(message),
      showInputDialog:(...args)=>{input=args.at(-1);},
      showConfirmationMessage:(message,...args)=>confirmations.push([message,args.at(-1)])
    };
    eda.sys_FileSystem={
      openReadFileDialog:async ext=>{
        assert.equal(ext,'.txt');
        if(mode==='noFile')return;
        return {size:mode==='oversize'?16385:100,text:async()=>mode==='empty'?' ':mode==='bad'?'\ufffd':'\ufeff'+record.intent+'\r\n'};
      },
      saveFile:async blob=>saved.push(JSON.parse(await blob.text()))
    };
    const api=vm.runInNewContext(menu+'\nPinTraceMenu',{eda,Blob,setTimeout,
      PinTraceEditor:require('./editor'),IntentCompiler:require('./intent')});
    if(mode==='dialog'){
      await api.freezeBaseline();
      const calls=[input(record.intent),input(record.intent)];
      assert.equal(confirmations.length,0);
      await Promise.all(calls);
    }else await api.freezeFromText();
    assert.equal(saved.length,0);
    if(['noFile','empty','bad','oversize'].includes(mode)){
      assert.equal(confirmations.length,0);
      assert.equal(errors.length,mode==='noFile'?0:1);
      continue;
    }
    assert.equal(confirmations.length,1);
    const [preview,confirm]=confirmations[0];
    assert.ok(preview.includes(state.contract.fingerprint));
    if(mode==='stale')state.project='elsewhere';
    await Promise.all([confirm(mode!=='cancel'),confirm(true)]);
    assert.equal(errors.length,mode==='stale'?1:0);
    assert.deepEqual(saved,['stale','cancel'].includes(mode)?[]:[state.contract]);
  }
});

function fixture(key='swapped'){
  const {contract,schematicText,pcbText}=buildDemoScenario(record,key);
  const docs=pcbText.split(/\n(?=\{"type":"DOCHEAD")/);
  const source=docs.pop().replace('"docType":"PCB"','"docType":"PCB","uuid":"board"')
    .replace('"key":"Footprint","value":"J2"','"key":"Device","value":"d2"');
  const state={source,net:schematicText,project:'p',doc:'page',selected:[],contract,docs};
  const common={parentProjectUuid:'p'};
  const eda={
    dmt_SelectControl:{getCurrentDocumentInfo:()=>({uuid:state.doc,parentProjectUuid:state.project})},
    dmt_Board:{getCurrentBoardInfo:()=>({...common,pcb:{...common,uuid:'board'},schematic:{
      ...common,uuid:'sch',page:[{uuid:'page',parentSchematicUuid:'sch'}]}})},
    dmt_EditorControl:{openDocument:id=>state.doc=id,waitForDocumentReady:()=>true},
    sch_Document:{waitForAllDocsConsistent:()=>({ok:true})},
    sch_ManufactureData:{getNetlistFile:()=>({text:()=>state.net})},
    sys_FileManager:{getDocumentSource:()=>state.source,getDocumentFootprintSources:()=>[]},
    lib_LibrariesList:{getProjectLibraryUuid:()=>'project'},
    lib_Footprint:{getDocumentSource:(id,lib)=>{
      assert.equal(lib,'project');
      return docs.find(d=>d.includes('"uuid":"'+id+'"'));
    }},
    pcb_PrimitiveComponent:{
      get:id=>({getState_Footprint:()=>({uuid:id})}),
      getAllPinsByPrimitiveId:()=>[{
        getState_PadNumber:()=>3,getState_X:()=>400,getState_Y:()=>400,
        getState_PrimitiveId:()=>'pad-3'
      }]
    },
    pcb_Document:{navigateToRegion:()=>true},
    pcb_SelectControl:{doSelectPrimitives:ids=>{state.selected=ids;return true;},
      getAllSelectedPrimitives_PrimitiveId:()=>state.selected}
  };
  return {eda,state};
}
test('freeze a clean association, resolve inherited component and select live pad and trace IDs',async()=>{
  const base=fixture('baseline');
  base.state.doc='board';
  const contract=freeze(await capture(base.eda),record.intent);
  assert.deepEqual(contract,base.state.contract);
  const {eda,state}=fixture();
  const snap=await capture(eda);
  const report=review(snap,contract);
  assert.equal(report.exitCode,4);
  assert.equal(report.summary.pcbInspectExitCode,0);
  const targets=locations(snap,report);
  assert.deepEqual(targets.map(t=>t.kind),['pad','pad','trace','trace']);
  assert.equal((await locate(eda,snap,targets[0])).id,'pad-3');
  assert.equal((await locate(eda,snap,targets[2])).confirmed,true);
  assert.deepEqual(state.selected,[targets[2].id]);
  assert.throws(()=>freeze({...snap,schematic:base.state.net},'保护 J1'),/基准/);
});
test('reject stale projects, sheets, copper and footprint edits before navigation',async()=>{
  for(const change of [s=>s.project='other',s=>s.doc='page',s=>s.net+='\nX',
    s=>s.source+='\nchanged',s=>s.docs[0]+='\nchanged']){
    const {eda,state}=fixture();
    const snap=await capture(eda),target=locations(snap,review(snap,state.contract))[0];
    change(state);
    await assert.rejects(locate(eda,snap,target),/切换|变更/);
    assert.deepEqual(state.selected,[]);
  }
});
test('selection must identify a single trace even where two layers have the same midpoint',async()=>{
  const {eda,state}=fixture();
  const snap=await capture(eda);
  const [rx,tx]=locations(snap,review(snap,state.contract)).filter(t=>t.kind==='trace');
  assert.deepEqual([rx.x,rx.y],[tx.x,tx.y]);
  assert.notEqual(rx.layer,tx.layer);
  for(const ids of [[rx.id,tx.id],[tx.id,rx.id],[tx.id],[rx.id,rx.id],null]){
    eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId=()=>ids;
    await assert.rejects(locate(eda,snap,rx),/唯一定位/);
  }
  eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId=()=>[rx.id];
  assert.equal((await locate(eda,snap,rx)).confirmed,true);
});
test('reject selection success without readback and ambiguous pad identity',async()=>{
  const {eda,state}=fixture();
  const snap=await capture(eda),target=locations(snap,review(snap,state.contract))[0];
  eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId=()=>[];
  await assert.rejects(locate(eda,snap,target),/未确认/);
  const pins=eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId();
  eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId=()=>[...pins,...pins];
  await assert.rejects(locate(eda,snap,target),/唯一/);
});
test('reject partial capture, missing library sources and switched PCB IDs',async()=>{
  for(const alter of [
    e=>e.sch_Document.waitForAllDocsConsistent=()=>({ok:false}),
    e=>e.lib_Footprint.getDocumentSource=()=>undefined,
    e=>e.sys_FileManager.getDocumentSource=()=>'{"type":"DOCHEAD"}||{"docType":"PCB","uuid":"wrong"}|\n',
    e=>e.pcb_PrimitiveComponent.get=()=>undefined
  ]){
    const {eda}=fixture();
    alter(eda);
    await assert.rejects(capture(eda));
  }
});

test('editor validates the original names before saving the future rename contract',async()=>{
  const snap=await capture(fixture('baseline').eda);
  const rule='保护 J1，允许将 TX 改名为 DBG_TX，要求物理铜连通';
  const expected=require('./chain').freezeContract(require('./engine').parse(snap.board.text,'PCB'),
    require('./intent').contractOptions({intent:rule}));
  const contract=freeze(snap,rule);
  assert.deepEqual(contract,expected);
  const board={text:snap.board.text.replaceAll('"TX"','"DBG_TX"')};
  const schematic=snap.schematic.replaceAll('TX','DBG_TX');
  assert.equal(review({board,schematic},contract).exitCode,0);
  for(const mismatch of [{...snap,board},{...snap,schematic}]){
    const result=review(mismatch,contract);
    assert.equal(result.exitCode,4);
    assert.equal(result.summary.logicalAligned,false);
    assert.throws(()=>freeze(mismatch,rule));
  }
  assert.throws(()=>freeze(snap,rule.replace('DBG_TX','RX')),/重名/);
  assert.throws(()=>freeze(snap,rule+'，要求最小线宽 12 mil'),/基准/);
  assert.throws(()=>freeze({...snap,board:{text:snap.board.text.split('\n')
    .filter(s=>!s.includes('"type":"LINE"')).join('\n')}},rule),/基准/);
});

test('future rename plus addition keeps the original scope and rejects a point on RX',async()=>{
  const snap=await capture(fixture('baseline').eda);
  const contract=freeze(snap,record.intent+'，允许将 TX 改名为 DBG_TX');
  const planned=await capture(fixture('planned').eda);
  const renamed={board:{text:planned.board.text.replaceAll('"TX"','"DBG_TX"')},
    schematic:planned.schematic.replaceAll('TX','DBG_TX')};
  const result=review(renamed,contract);
  assert.equal(result.exitCode,0);
  assert.ok(result.pcb.accepted.some(a=>a.pin==='TP1-1'&&a.net==='DBG_TX'));
  const wrong={...renamed,schematic:renamed.schematic.replace('TP1-1\n','').replace('RX\n','RX\nTP1-1\n')};
  assert.equal(review(wrong,contract).exitCode,4);
});

test('both editor entry points save a future rename but cannot save incomplete copper',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const menu=fs.readFileSync(require.resolve('./extension/menu'),'utf8');
  const rule='保护 J1，允许将 TX 改名为 DBG_TX，要求物理铜连通';
  for(const doc of ['page','board'])for(const partial of [true,false]){
    const {eda,state}=fixture('baseline');
    state.doc=doc;
    if(partial)state.source+='\n{"type":"LINE","id":"gap"}||'+
      JSON.stringify({netName:'',layerId:1,startX:800,startY:390,endX:800,endY:510})+'|';
    const dialogs=[],errors=[],saved=[],confirmed=[];
    eda.sys_Dialog={
      showInformationMessage:message=>errors.push(message),
      showInputDialog:(...args)=>dialogs.push(()=>args.at(-1)(rule)),
      showConfirmationMessage:(content,...args)=>{
        confirmed.push(content);
        dialogs.push(()=>args.at(-1)(true));
      }
    };
    eda.sys_FileSystem={saveFile:async data=>saved.push(JSON.parse(await data.text()))};
    const api=vm.runInNewContext(menu+'\nPinTraceMenu',{eda,Blob,
      PinTraceEditor:require('./editor'),IntentCompiler:require('./intent')});
    await api.freezeBaseline();
    while(dialogs.length)await dialogs.shift()();
    if(partial){
      assert.equal(saved.length,0);
      assert.equal(confirmed.length,0);
      assert.match(errors[0],/基准/);
    }else{
      assert.deepEqual(errors,[]);
      assert.match(confirmed[0],/原名核验/);
      assert.equal(saved.length,1);
      assert.deepEqual(saved[0].allow.renameNets,[{from:'TX',to:'DBG_TX'}]);
    }
  }
});
