'use strict';
// Read only the PCB document. Embedded component libraries have their own namespaces.
function parseBoard(text,label) {
  let line=0, inBoard=false, boards=0;
  const components=new Set(), refs=new Map(), names=new Set(), pads=[];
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
    if(type!=='DOCHEAD' && (!inBoard || !['COMPONENT','ATTR','PAD_NET'].includes(type)))continue;
    if(s.slice(idx+2)==='|')fail(type+' 含空记录，可能存在历史变更，暂不支持。请改用导出的 Protel2 网表');
    const body=decode(s.slice(idx+2,s.endsWith('|')?-1:undefined));
    if(!body || typeof body!=='object')fail('缺少工程记录内容');
    if(type==='DOCHEAD'){
      if(!body.docType)fail('文档类型缺失');
      inBoard=body.docType==='PCB';
      if(inBoard && ++boards>1)fail('一次只支持一个 PCB 文档');
    } else if(type==='COMPONENT'){
      if(!id || components.has(id))fail('元件标识缺失或重复');
      components.add(id);
    } else if(type==='ATTR' && body.key==='Designator'){
      const {parentId,value}=body;
      if(!parentId || typeof value!=='string' || !value.trim() || refs.has(parentId) || names.has(value))
        fail('位号缺失或重复 '+(value||''));
      refs.set(parentId,value);
      names.add(value);
    } else if(type==='PAD_NET'){
      const key=decode(id);
      if(!Array.isArray(key) || key[0]!=='PAD_NET' || !key[1] ||
         typeof key[2]!=='string' || typeof body.padNet!=='string')fail('焊盘网络记录不完整');
      pads.push({id:key[1],number:key[2],net:body.padNet,line});
    }
  }
  if(!boards || !pads.length)fail('未找到 PCB 文档或 PAD_NET 焊盘记录');
  const mapped=new Map(),pins=new Map(),nets=new Map(),unconnected=new Set();
  for(const pad of pads){
    line=pad.line;
    const name=refs.get(pad.id);
    if(!name || !components.has(pad.id))fail('焊盘无法关联到元件位号 '+pad.id);
    const p=name+'-'+pad.number;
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
  return {nets,pins,unconnected,stats:{format:'epcb2',components:components.size,
    padRecords:pads.length,duplicatePads:pads.length-mapped.size,unconnected:[...unconnected].sort()}};
}
if(typeof module!=='undefined')module.exports=parseBoard;
