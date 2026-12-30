'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {capture,freeze,review,locations,locate}=require('./editor');
const {buildDemoScenario}=require('./joint-ui');
const record=require('./evidence/UART-loop');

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
