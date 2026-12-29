'use strict';
// Resolve PCB -> device -> footprint. Component and library IDs are document-local.
function locatePads(pads,components,attrs,devices,library,tracks,outline){
  const points=[],byPin=new Map(),endpoints=new Map();
  const key=(x,y,layer)=>[Math.floor(x),Math.floor(y),layer].join('/');
  for(const t of tracks){
    for(const [x,y] of [[t.x,t.y],[t.ex,t.ey]]){
      const k=key(x,y,t.layer);
      if(!endpoints.has(k))endpoints.set(k,[]);
      endpoints.get(k).push({x,y,net:t.net,line:t.line});
    }
  }
  for(const pad of pads){
    const c=components.get(pad.id),a=attrs.get(pad.id);
    if(!a || ![1,2].includes(c.layerId) || ![c.x,c.y,c.angle].every(Number.isFinite))continue;
    const fp=library.get(a.Footprint||devices.get(a.Device));
    const shape=fp?.get(pad.localId);
    if(!shape || String(shape.num)!==pad.number || ![shape.centerX,shape.centerY].every(Number.isFinite))continue;
    const rad=c.angle*Math.PI/180,dx=shape.centerX,dy=c.layerId===2?-shape.centerY:shape.centerY;
    const x=Number((c.x+dx*Math.cos(rad)-dy*Math.sin(rad)).toFixed(5));
    const y=Number((c.y+dx*Math.sin(rad)+dy*Math.cos(rad)).toFixed(5));
    const layer=c.layerId,near=[];
    // Compare only outer-layer segment endpoints at the pad centre (mil).
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      for(const end of endpoints.get(key(x+i,y+j,layer))||[]){
        if(Math.hypot(end.x-x,end.y-y)<=0.02 && end.net)near.push(end);
      }
    }
    const point={pin:pad.pin,ref:a.Designator,x,y,layer,line:pad.line,net:pad.net,near};
    points.push(point);
    if(!byPin.has(pad.pin))byPin.set(pad.pin,[]);
    byPin.get(pad.pin).push(point);
  }
  const conflicts=points.filter(p=>p.net && p.near.some(end=>end.net!==p.net));
  return {points,byPin,tracks,outline,conflicts};
}
function parseBoard(text,label) {
  let line=0, inBoard=false, boards=0;
  let doc='',uuid='',outline=null;
  const components=new Map(), refs=new Map(), names=new Set(), pads=[];
  const devices=new Map(),library=new Map(),attrs=new Map(),tracks=[];
  const relevant=new Set(['COMPONENT','ATTR','PAD_NET','LINE','ARC','POLY']);
  const fail=message=>{ throw Error(label+' · 第 '+line+' 行 · '+message); };
  const decode=raw=>{
    try { return JSON.parse(raw); }
    catch { fail('工程记录不是完整的 JSON'); }
  };
  if (/[\0\uFFFD]/.test(text)) fail('请使用 UTF-8 编码的 .epcb2 文件');
  for(const raw of text.split(/\r\n?|\n/)){
    line++;
    const s=raw.trim();
    if(!s)continue;
    const idx=s.indexOf('||');
    if(idx<0)fail('请打开工程 pcb 文件夹的 .epcb2 文件');
    const head=decode(s.slice(0,idx));
    if(!head || typeof head.type!=='string')fail('工程记录缺少类型');
    const {type,id}=head;
    // Some ancillary records are empty. Never infer electrical state from one.
    const geometry=(doc==='FOOTPRINT' && type==='PAD') || (doc==='DEVICE' && type==='META') ||
      (inBoard && ['LINE','ARC','POLY'].includes(type));
    if(type!=='DOCHEAD' && !geometry && (!inBoard || !relevant.has(type)))continue;
    if(geometry && s.slice(idx+2)==='|')continue;
    if(s.slice(idx+2)==='|')fail(type+' 含空记录，可能存在历史变更，暂不支持。请改用导出的 Protel2 网表');
    const body=decode(s.slice(idx+2,s.endsWith('|')?-1:undefined));
    if(!body || typeof body!=='object')fail('缺少工程记录内容');
    if(type==='DOCHEAD'){
      if(!body.docType)fail('文档类型缺失');
      doc=body.docType;
      uuid=body.uuid;
      inBoard=doc==='PCB';
      if(doc==='FOOTPRINT' && uuid)library.set(uuid,new Map());
      if(inBoard && ++boards>1)fail('一次只支持一个 PCB 文档');
    } else if(doc==='FOOTPRINT' && type==='PAD'){
      library.get(uuid)?.set(id,body);
    } else if(doc==='DEVICE' && type==='META' && uuid){
      devices.set(uuid,body.attributes?.Footprint);
    } else if((type==='LINE'||type==='ARC') && [1,2].includes(body.layerId)){
      const {startX:x,startY:y,endX:ex,endY:ey,layerId:layer,netName:net,width,angle}=body;
      if([x,y,ex,ey,width].every(Number.isFinite))
        tracks.push({x,y,ex,ey,layer,net,width,line,angle:type==='ARC'?angle:0});
    } else if(type==='POLY' && body.layerId===11 && body.path?.[0]==='R' &&
              body.path[5]===0 && body.path.slice(1,5).every(Number.isFinite)){
      outline=body.path.slice(1,5);
    } else if(type==='COMPONENT'){
      if(!id || components.has(id))fail('元件标识缺失或重复');
      components.set(id,body);
    } else if(type==='ATTR' && ['Designator','Footprint','Device'].includes(body.key)){
      const {parentId,value}=body;
      if(!attrs.has(parentId))attrs.set(parentId,{});
      attrs.get(parentId)[body.key]=value;
      if(body.key!=='Designator')continue;
      if(!parentId || typeof value!=='string' || !value.trim() || refs.has(parentId) || names.has(value))
        fail('位号缺失或重复 '+(value||''));
      refs.set(parentId,value);
      names.add(value);
    } else if(type==='PAD_NET'){
      const key=decode(id);
      if(!Array.isArray(key) || key[0]!=='PAD_NET' || !key[1] ||
         typeof key[2]!=='string' || typeof body.padNet!=='string')fail('焊盘网络记录不完整');
      pads.push({id:key[1],number:key[2],localId:key[3]??body.padId,net:body.padNet,line});
    }
  }
  if(!boards || !pads.length)fail('未找到 PCB 文档或 PAD_NET 焊盘记录');
  const mapped=new Map(),pins=new Map(),nets=new Map(),unconnected=new Set();
  for(const pad of pads){
    line=pad.line;
    const name=refs.get(pad.id);
    if(!name || !components.has(pad.id))fail('焊盘无法关联到元件位号 '+pad.id);
    const p=name+'-'+pad.number;
    pad.pin=p;
    if(!/^[A-Za-z0-9_.$]+-[A-Za-z0-9_.$]+$/.test(p))fail('位号或焊盘号有歧义 '+p);
    if(mapped.has(p)){
      if(mapped.get(p)!==pad.net)fail(p+' 同一脚号出现不同网络');
      continue;
    }
    mapped.set(p,pad.net);
    if(pad.net===''){ unconnected.add(p); continue; }
    if(!pad.net.trim())fail('网络名仅含空白');
    pins.set(p,pad.net);
    if(!nets.has(pad.net))nets.set(pad.net,[]);
    nets.get(pad.net).push(p);
  }
  if(!nets.size)fail('没有已连接的焊盘');
  for(const group of nets.values()) group.sort();
  const layout=locatePads(pads,components,attrs,devices,library,tracks,outline);
  return {nets,pins,unconnected,layout,stats:{format:'epcb2',components:components.size,
    padRecords:pads.length,duplicatePads:pads.length-mapped.size,unconnected:[...unconnected].sort()}};
}
if(typeof module!=='undefined')module.exports=parseBoard;
