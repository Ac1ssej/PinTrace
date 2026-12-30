'use strict';
// All editor access is supplied by the host. Never save, import changes or modify copper.
const PinTraceEditor=(()=>{
  const node=typeof module!=='undefined';
  const engine=node?require('./engine'):PinTrace;
  const chains=node?require('./chain'):ChainEngine;
  const compiler=node?require('./intent'):IntentCompiler;
  const joint=node?require('./joint'):JointReview;

  const active=eda=>eda.dmt_SelectControl.getCurrentDocumentInfo();
  async function check(eda,ctx,uuid){
    const doc=await active(eda);
    if(!doc || doc.parentProjectUuid!==ctx.project || doc.uuid!==uuid)
      throw Error('活动工程或文档已切换，请在目标板重新复核');
  }
  async function open(eda,ctx,uuid){
    const tab=await eda.dmt_EditorControl.openDocument(uuid);
    if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,30000))
      throw Error('文档未就绪，请等待工程载入完成');
    await check(eda,ctx,uuid);
  }
  async function context(eda){
    const doc=await active(eda),board=await eda.dmt_Board.getCurrentBoardInfo();
    const project=doc?.parentProjectUuid,pcb=board?.pcb?.uuid,pages=board?.schematic?.page;
    if(!project||!pcb||!pages?.length||!board.schematic.uuid||
       [board,board.schematic,board.pcb].some(b=>b.parentProjectUuid!==project))
      throw Error('请在同一块板关联的原理图页或 PCB 中运行');
    const page=pages.find(p=>p.uuid===doc.uuid) || (doc.uuid===pcb?pages[0]:null);
    if(!page?.uuid || page.parentSchematicUuid!==board.schematic.uuid)
      throw Error('无法确认当前图页与 PCB 的关联');
    return {project,pcb,sheet:page.uuid,original:doc.uuid,name:board.name};
  }
  function decode(row){
    const pos=row.indexOf('||');
    if(pos<0)throw Error('未取得可识别的专业版源数据');
    const body=row.slice(pos+2).trim().replace(/\|$/,'');
    return [JSON.parse(row.slice(0,pos)),body?JSON.parse(body):null];
  }
  // The editor regenerates the first DOCHEAD client and timestamp on each read.
  function contents(text,type,uuid){
    if(!text||typeof text!=='string')throw Error('未获得 '+type+' 源数据');
    const i=text.indexOf('\n'),[h,b]=decode(text.slice(0,i));
    if(i<0||h.type!=='DOCHEAD'||b?.docType!==type||b.uuid!==uuid)
      throw Error(type+' 标识不一致，请重新读取');
    return text.slice(i+1).trimEnd();
  }
  async function readPCB(eda,ctx){
    await check(eda,ctx,ctx.pcb);
    const files=eda.sys_FileManager;
    const source=await files.getDocumentSource();
    const body=contents(source,'PCB',ctx.pcb);
    const refs=new Set(),embedded=new Set(),attrs=new Map();
    for(const row of source.split('\n')){
      if(!row.includes('"ATTR"')&&!row.includes('"DOCHEAD"'))continue;
      const [h,b]=decode(row);
      if(h.type==='ATTR')b?attrs.set(h.id,b):attrs.delete(h.id);
      if(h.type==='DOCHEAD'&&b?.docType==='FOOTPRINT')embedded.add(b.uuid);
      if(h.type==='DOCHEAD'&&b?.docType==='DEVICE')embedded.add(b.uuid);
    }
    const fps=new Map();
    if(typeof files.getDocumentFootprintSources==='function'){
      for(const fp of await files.getDocumentFootprintSources()||[])fps.set(fp.footprintUuid,fp.documentSource);
    }
    const parts=[],stable=[];
    let library;
    const explicit=new Set();
    for(const b of attrs.values())if(b.key==='Footprint'&&b.value){
      refs.add(b.value);
      explicit.add(b.parentId);
    }
    // Some components inherit the footprint from DEVICE instead of an ATTR override.
    for(const b of attrs.values()){
      if(b.key!=='Device'||!b.value||explicit.has(b.parentId)||embedded.has(b.value))continue;
      const component=await eda.pcb_PrimitiveComponent.get(b.parentId);
      const fp=component?.getState_Footprint()?.uuid;
      if(!fp)throw Error('未找到对应的工程器件封装');
      const meta='{"type":"DOCHEAD"}||'+JSON.stringify({docType:'DEVICE',uuid:b.value})+'|\n'+
        '{"type":"META"}||'+JSON.stringify({attributes:{Footprint:fp}})+'|';
      stable.push(meta);
      parts.push(meta);
      refs.add(fp);
      embedded.add(b.value);
    }
    for(const uuid of [...refs].sort()){
      if(embedded.has(uuid))continue;
      let src=fps.get(uuid);
      if(!src){
        library=library||await eda.lib_LibrariesList.getProjectLibraryUuid();
        if(!library)throw Error('无法定位工程封装库，停止复核');
        src=await eda.lib_Footprint.getDocumentSource(uuid,library);
      }
      stable.push(contents(src,'FOOTPRINT',uuid));
      parts.push(src.trimEnd());
    }
    // Put libraries first so source row references can be mapped back to live IDs.
    await check(eda,ctx,ctx.pcb);
    if(contents(await files.getDocumentSource(),'PCB',ctx.pcb)!==body)
      throw Error('读取期间板图已改变，请重新复核');
    return {text:[...parts,source].join('\n'),body,stable};
  }
  async function capture(eda){
    const ctx=await context(eda);
    if(ctx.original!==ctx.sheet)await open(eda,ctx,ctx.sheet);
    await check(eda,ctx,ctx.sheet);
    if(!(await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:60000}))?.ok)
      throw Error('原理图尚未同步，停止复核');
    const net=await eda.sch_ManufactureData.getNetlistFile('PinTrace','Protel2');
    if(!net)throw Error('未取得原理图网表');
    const schematic=await net.text();
    await check(eda,ctx,ctx.sheet);
    await open(eda,ctx,ctx.pcb);
    const board=await readPCB(eda,ctx);
    return {ctx,schematic,board};
  }
  function freeze(snapshot,intent){
    const {schematic,board}=snapshot;
    const parsed=engine.parse(board.text,'改前 PCB');
    const options=compiler.contractOptions({intent});
    const contract=chains.freezeContract(parsed,options);
    // Check the old design as it stands. A future rename is required only
    // on the candidate. No planned changes may excuse a bad baseline.
    const baseline=chains.freezeContract(parsed,{...options,allow:undefined});
    const base=joint.review(baseline,schematic,board.text);
    if(!base.passed)throw Error('基准未通过联合复核，不能冻结。'+(base.issues[0]?.message||base.verdict));
    return contract;
  }
  function review(snapshot,contract){
    return joint.review(contract,snapshot.schematic,snapshot.board.text);
  }
  function locations(snapshot,report){
    const rows=snapshot.board.text.split('\n'),targets=new Map();
    const pads=new Map();
    const add=target=>{if(!targets.has(target.id))targets.set(target.id,target);};
    for(const issue of report.issues){
      for(const line of new Set([issue.line,...(issue.lines||[]),...(issue.bridge?.lines||[])])){
        if(!Number.isInteger(line)||!rows[line-1])continue;
        const [h,b]=decode(rows[line-1]);
        if(!b||!h.id)continue;
        if(h.type==='PAD_NET'&&issue.pin&&Number.isFinite(issue.x)&&Number.isFinite(issue.y)){
          const [,parent,num,local]=JSON.parse(h.id);
          const pin=issue.at||issue.pin;
          add({id:parent+local,kind:'pad',parent,num,pin,x:issue.x,y:issue.y,layer:issue.layer,line});
          pads.set(pin,{...issue,pin});
        }
        if(['LINE','ARC'].includes(h.type)&&[b.startX,b.startY,b.endX,b.endY].every(Number.isFinite)){
          add({id:h.id,kind:'trace',net:b.netName||'',layer:b.layerId,line,
            x:(b.startX+b.endX)/2,y:(b.startY+b.endY)/2,
            span:Math.max(Math.abs(b.endX-b.startX),Math.abs(b.endY-b.startY))});
        }
      }
    }
    if(pads.size){
      const layout=engine.parse(snapshot.board.text,'PCB').layout;
      for(const pad of pads.values()){
        const point=layout.byPin.get(pad.pin)?.find(p=>p.x===pad.x&&p.y===pad.y);
        if(!point)continue;
        for(const t of layout.tracks){
          if(t.net!==point.net||!point.layers.includes(t.layer))continue;
          if(Math.min(Math.hypot(t.x-pad.x,t.y-pad.y),Math.hypot(t.ex-pad.x,t.ey-pad.y))>0.05)continue;
          const [h]=decode(rows[t.line-1]);
          if(h.id)add({id:h.id,kind:'trace',pin:pad.pin,net:t.net,layer:t.layer,line:t.line,
            x:(t.x+t.ex)/2,y:(t.y+t.ey)/2,span:Math.max(Math.abs(t.x-t.ex),Math.abs(t.y-t.ey))});
        }
      }
    }
    return [...targets.values()];
  }
  async function assertFresh(eda,snapshot){
    const {ctx,board}=snapshot;
    await check(eda,ctx,ctx.pcb);
    const latest=await capture(eda);
    if(latest.ctx.project!==ctx.project||latest.ctx.pcb!==ctx.pcb||latest.schematic!==snapshot.schematic)
      throw Error('工程或原理图已变更，请重新复核');
    const now=latest.board;
    if(now.body!==board.body||now.stable.length!==board.stable.length||
       now.stable.some((s,i)=>s!==board.stable[i]))throw Error('PCB 或封装已变更，请重新复核');
  }
  async function locate(eda,snapshot,target){
    const {ctx}=snapshot;
    if(!target)throw Error('没有可定位的焊盘或走线');
    await assertFresh(eda,snapshot);
    if(target.kind==='pad'){
      const pins=await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(target.parent);
      const matches=(pins||[]).filter(p=>String(p.getState_PadNumber())===String(target.num)&&
        Math.hypot(p.getState_X()-target.x,p.getState_Y()-target.y)<0.05);
      if(matches.length!==1)throw Error('无法唯一匹配实时焊盘，请重新复核');
      target={...target,id:matches[0].getState_PrimitiveId()};
    }
    await check(eda,ctx,ctx.pcb);
    const {x,y,id}=target,margin=Math.max(110,(target.span||0)*0.65);
    const view=await eda.pcb_Document.navigateToRegion(x-margin,x+margin,y+margin,y-margin);
    const sel=eda.pcb_SelectControl;
    const ids=view&&await sel.doSelectPrimitives([id])&&await sel.getAllSelectedPrimitives_PrimitiveId();
    if(!Array.isArray(ids)||ids.length!==1||ids[0]!==id)
      throw Error('编辑器未确认唯一定位，请按图层和坐标手动核对');
    await check(eda,ctx,ctx.pcb);
    return {...target,confirmed:true};
  }
  return {capture,freeze,review,locations,locate,assertFresh};
})();
if(typeof module!=='undefined')module.exports=PinTraceEditor;
