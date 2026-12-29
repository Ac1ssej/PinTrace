'use strict';
(()=>{
  const by=id=>document.getElementById(id),svg=document.querySelector('svg');
  const buttons=[...document.querySelectorAll('nav button')];
  const colors={TX:'#55e1be',RX:'#ffc26a','':'#8095a3'};
  const X=x=>122+(x-400)*.48,Y=y=>54+(600-y)*.61;
  let current=2,cut=false;
  function shape(tag,attrs,text){
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    if(text)el.textContent=text;
    svg.append(el);
  }
  function paint(stage,report){
    svg.replaceChildren();
    for(const [net,,x,y,u,v] of report.routes)
      shape('line',{x1:X(x),y1:Y(y),x2:X(u),y2:Y(v),stroke:colors[net],
        'stroke-width':7,'stroke-dasharray':net==='TX'?'none':'14 7'});
    for(const [pin,net,x,y] of stage.pads){
      const left=pin.startsWith('J1'),probe=pin.startsWith('TP');
      const changed=left&&net!==uartRecord.stages[0].schematic[pin]&&!!net;
      if(changed)shape('circle',{cx:X(x),cy:Y(y),r:22,stroke:'#ff8068','stroke-width':3,fill:'none'});
      shape('circle',{cx:X(x),cy:Y(y),r:probe?7:12,stroke:colors[net],'stroke-width':6,fill:'#102735'});
      shape('text',{x:probe?X(x):left?X(x)-28:X(x)+28,
        y:probe?Y(y)+(net?42:-24):Y(y)+7,'text-anchor':probe?'middle':left?'end':'start',
        class:changed?'mark':net?net.toLowerCase():'nc'},pin+' '+(net||'NC'));
    }
    if(cut)shape('text',{x:X(1300),y:Y(400)+7,class:'mark','text-anchor':'middle'},'断');
  }
  function render(){
    const stage=uartRecord.stages[current];
    const r=UartModel.review(uartRecord,current,cut);
    const {verification:v,evidence}=r.diff,copper=evidence[1].copper;
    const swap=v.swaps.length>0,broken=copper.opens.some(n=>n.net==='TX');
    buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===current)));
    by('cut').setAttribute('aria-pressed',String(cut));
    by('cut').textContent=cut?'恢复实测走线':'模拟切断 TX';
    by('version').textContent=stage.version;
    by('origin').textContent=cut?'模拟改线 · 未运行 DRC':'实测走线 · 分层示意';
    by('title').textContent=['改前基准','仅增加 TP1-1','J1-3 与 J1-4 互换','修复收发方向'][current];
    by('description').textContent=[
      '从这张 PCB 冻结 J1 的四个引脚。后面三步都用这份契约。',
      'J1-3 仍通往 J2-1，TX 上多了获准的 TP1-1。',
      '从上一版修改原理图，导入变更并重布 PCB。J1-3 改接 J2-2，J1-4 改接 J2-1。',
      '从接反的版本恢复原理图并重布 PCB，TX 上的 TP1-1 仍保留。'
    ][current];
    by('result').textContent=(r.exit?'退回':'通过')+' · '+v.verdict+' / '+r.exit;
    by('result').dataset.fail=String(!!r.exit);
    by('reason').textContent=(broken?'模拟移除 120 mil 顶层走线，TX 分成两段。':'')+
      (swap?'J1-3 应接 TX，实际接 RX。J1-4 应接 RX，实际接 TX。':
        !broken?(v.accepted.length?'获准新增 TP1-1。J1 收发方向符合改前约定。':'J1-3 接 TX，J1-4 接 RX。两条网络均已连通。'):'');
    by('logical').textContent=r.logical==='same'?'一致':'有差异';
    by('connected').textContent=copper.summary.connectedNets+' / '+copper.summary.multiPinNets+' 连通';
    by('drc').textContent=r.native?r.native.drc.totalCount+' 项':'未运行';
    by('rats').textContent=r.native?r.native.ratlines+' 条':'未测量';
    by('source').textContent=cut?'仅修改内存中的走线。切换版本会清除模拟。':'DRC 与飞线来自客户端留档。契约与连通性由本页复算。';
    by('proof').textContent=JSON.stringify({intent:uartRecord.intent,contract:v.contractFingerprint,
      simulated:cut,schematic:stage.schematic,routes:r.routes,swaps:v.swaps,accepted:v.accepted,
      opens:copper.opens,recorded:cut?null:{sheetSHA256:stage.sheetSHA256,boardSHA256:stage.boardSHA256,
      netSHA256:stage.netSHA256}},null,2);
    paint(stage,r);
  }
  buttons.forEach((b,i)=>b.onclick=()=>{current=i;cut=false;render();});
  by('cut').onclick=()=>{cut=!cut;render();};
  render();
})();
