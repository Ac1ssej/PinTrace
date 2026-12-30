'use strict';
// Local interactive board inspector. Coordinates are in mil, with +Y upwards.
function showBoard(root,review,report){
  const layouts=review.layouts;
  let side=layouts[1]?.points.length?1:0;
  if(!layouts[side]?.points.length){
    if(report.evidence.some(Boolean))element(root,'p','没有可定位的焊盘，已保留网络比较。');
    return;
  }
  const el=(parent,tag,cls,txt)=>element(parent,tag,txt,cls);
  const container=el(root,'section','inspector');
  const stage=el(container,'div','stage');
  const canvas=el(stage,'canvas','board');
  const info=el(container,'aside','insight');
  const tools=el(stage,'div','toolbar');
  const versions=el(tools,'div','versions');
  const controls=el(tools,'div','versions');
  const caption=el(stage,'div','legend');
  const notices=new Map();
  for(const p of report.evidence[1]?.conflicts||[])notices.set(p.pin,'焊盘冲突');
  for(const row of [...report.moved,...report.removed,...report.added])
    if(!notices.has(row.pin))notices.set(row.pin,'连接变化');
  for(const a of report.guard?.accepted||[])if(notices.get(a.pin)!=='焊盘冲突')notices.set(a.pin,'计划新增');
  for(const p of report.evidence[0]?.conflicts||[])if(!notices.has(p.pin))notices.set(p.pin,'基准冲突');
  const observed=report.evidence[1]?.copper;
  for(const net of (report.copperDiff?.comparable?report.copperDiff.newlyOpened:observed?.opens)||[]){
    for(const island of net.islands)for(const p of island)if(!notices.has(p.pin))notices.set(p.pin,'断路 · '+net.net);
  }
  const widthIssues=report.verification?.violations.filter(v=>v.code==='TRACE_TOO_NARROW')||[];
  const bridges=((report.copperDiff?.comparable?report.copperDiff.newShorts:observed?.shorts)||[]).filter(v=>v.floating);
  const bridgeLines=new Set(bridges.flatMap(v=>v.bridge.lines));
  for(const hit of bridges)for(const net of hit.nets)for(const pin of review.parsed[1].nets.get(net)||[]){
    if(!notices.has(pin))notices.set(pin,'无网名铜桥');
  }
  const bridgeTrack=layouts[1]?.tracks.find(t=>bridgeLines.has(t.line));
  const native=report.nativeStage?.track;
  const target=native ? {net:'SWCLK',layer:native.layer,start:[native.startX,native.startY],end:[native.endX,native.endY],actual:native.lineWidth} : widthIssues[0];
  if(target)for(const pin of review.parsed[1].nets.get(target.net)||[]) {
    if(!notices.has(pin))notices.set(pin,widthIssues.length?'线宽低于约定':target.net);
  }
  const first=layouts[side].points[0].pin;
  let chosen=notices.keys().next().value||first;
  let frame,drag,hover,searchText='';
  const button=(parent,txt,fn)=>{
    const b=el(parent,'button','',txt);
    b.type='button'; b.onclick=fn;return b;
  };
  const fmt=n=>Number(n.toFixed(4)).toString();
  const get=()=>layouts[side];
  const point=()=>get().byPin.get(chosen)?.[0];
  const versionBtns=['基准版','新版'].map((s,i)=>{
    const b=button(versions,s,()=>{const local=frame.scale>frame.base*1.5;side=i;hover=null;fit();if(local)focus();inspect();});
    b.disabled=!layouts[i]?.points.length;
    return b;
  });
  const width=()=>Math.max(1,canvas.clientWidth),height=()=>Math.max(1,canvas.clientHeight);
  function fit(){
    const layout=get();
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(const p of layout.points){
      x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);
    }
    if(layout.outline){
      const [x,y,w,h]=layout.outline;
      x0=Math.min(x,x0);x1=Math.max(x+w,x1);y0=Math.min(y-h,y0);y1=Math.max(y,y1);
    }
    const scale=Math.min((width()-52)/Math.max(1,x1-x0),(height()-112)/Math.max(1,y1-y0));
    frame={cx:(x0+x1)/2,cy:(y0+y1)/2,scale,base:scale};
    draw();
  }
  function zoom(k,x=width()/2,y=height()/2){
    const prev=frame.scale,next=Math.max(frame.base*0.7,Math.min(prev*k,frame.base*100));
    frame.cx+=(x-width()/2)*(1/prev-1/next);
    frame.cy-=(y-height()/2)*(1/prev-1/next);
    frame.scale=next;
    draw();
  }
  function focus(){
    const p=point();
    if(!p)return;
    frame.cx=p.x;frame.cy=p.y;
    frame.scale=Math.max(frame.base,Math.min(frame.base*100,width()/350));
    draw();
  }
  function selectPin(pin,center){
    hover=null;
    chosen=pin;
    if(!point() && layouts[1-side]?.byPin.has(chosen)){side=1-side;fit();}
    if(center)focus();
    inspect(); draw();
  }
  function focusTrace(){
    const [x,y]=target.start,[ex,ey]=target.end;
    frame.cx=(x+ex)/2;frame.cy=(y+ey)/2;
    frame.scale=Math.max(frame.base,Math.min(frame.base*90,(width()-66)/Math.max(200,Math.abs(x-ex)+160),(height()-100)/Math.max(130,Math.abs(y-ey)+60)));
    draw();
  }
  button(controls,'−',()=>zoom(0.65)).ariaLabel='缩小';
  button(controls,'+',()=>zoom(1.6)).ariaLabel='放大';
  button(controls,'定位',focus);
  button(controls,'全板',fit);
  const title=el(info,'div','insight-header');
  el(title,'b','','焊盘复核');
  const count=el(title,'span','');
  if(target)button(info,'定位 '+target.net+' · '+target.actual+' mil',focusTrace).className='focus-trace';
  if(bridgeTrack)button(info,'定位无网名铜桥 · 行 '+bridgeTrack.line,()=>{
    if(side!==1){side=1;fit();inspect();}
    frame.cx=(bridgeTrack.x+bridgeTrack.ex)/2;
    frame.cy=(bridgeTrack.y+bridgeTrack.ey)/2;
    frame.scale=Math.max(frame.base,Math.min(frame.base*90,(width()-60)/(Math.abs(bridgeTrack.x-bridgeTrack.ex)+160),
      (height()-100)/(Math.abs(bridgeTrack.y-bridgeTrack.ey)+80)));
    draw();
  }).className='focus-bridge';
  const finder=el(info,'input','finder');
  finder.placeholder='查找引脚，如 USB1-5';
  finder.setAttribute('aria-label','查找焊盘');
  const list=el(info,'div','pins');
  const details=el(info,'div','details');
  const summary=el(info,'div','coverage');
  function results(){
    list.replaceChildren();
    const entries=searchText?[...get().byPin.keys()].filter(k=>k.toUpperCase().includes(searchText)):
      notices.size?[...notices.keys()]:[...get().byPin.keys()];
    for(const pin of entries.slice(0,60)){
      const b=button(list,pin,()=>selectPin(pin,true));
      b.setAttribute('aria-pressed',String(chosen===pin));
      b.title=notices.get(pin)||pin;
    }
    if(!entries.length)el(list,'small','','没有匹配的引脚');
    if(entries.length>60)el(list,'small','','仅列前 60 项，请输入更精确的位号');
    return entries;
  }
  finder.oninput=()=>{searchText=finder.value.trim().toUpperCase();results()};
  finder.onkeydown=e=>{if(e.key==='Enter'){const [hit]=results();if(hit)selectPin(hit,true)}};
  function inspect(){
    versionBtns.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===side)));
    const stats=report.evidence[side],p=point();
    count.textContent=stats.conflicts.length+' 处焊盘冲突';
    results();
    details.replaceChildren();
    const line=el(details,'div','insight-header');
    el(line,'strong','',chosen);
    const conflict=stats.conflicts.some(row=>row.pin===chosen);
    el(line,'span','reason',conflict?'焊盘冲突':side===0?'基准记录':notices.get(chosen)||'选中引脚');
    const route=el(details,'div','netpath');
    const [before,after]=review.nets.map(n=>n.get(chosen)??'未列出');
    el(route,'b','',before);el(route,'span','','→');el(route,'b','',after);
    if(p){
      const sites=get().byPin.get(chosen);
      for(const site of sites){
        const locLabel = site.isThroughHole ? '通孔(全铜层)' : (site.layer === 1 ? '顶层' : '底层');
        el(details,'p','position',locLabel+' · ('+fmt(site.x)+', '+fmt(site.y)+') mil');
        const hits = [...(site.copperNear||[]), ...site.near];
        const nets=[...new Set(hits.map(x=>x.net))];
        const conflict=nets.some(n=>site.net && n!==site.net);
        el(details,'p',conflict?'alert':'','焊盘 '+(site.net||'未连接')+'　/　实铜接触 '+(nets.join('、')||'未命中'));
        const hitLines = [...new Set(hits.map(x=>x.line))].slice(0, 6);
        el(details,'small','','源文件行号　焊盘 '+site.line+(hitLines.length?' · 实铜 '+hitLines.join('、'):''));
      }
    } else el(details,'p','','此版没有可定位的对应焊盘。');
    const cop = stats.copper;
    summary.textContent = cop
      ? ('已定位 '+stats.located+'/'+stats.total+' 焊盘 · 实铜覆盖 '+cop.counts.copperTouchedPads+' · '+cop.layersUsed.length+' 铜层 · 连通 '+cop.summary.connectedNets+'/'+cop.summary.multiPinNets+' 网 · 断路 '+cop.summary.openNets+' · 疑似短路 '+cop.summary.foreignShorts+(cop.summary.indeterminateNets?' · 不可判定 '+cop.summary.indeterminateNets:''))
      : ('已定位 '+stats.located+' / '+stats.total+' 个焊盘 · '+stats.matchedCentres+' 个中心命中同面走线端点。');
    caption.replaceChildren();
    el(caption,'span','front','● 顶层　');
    el(caption,'span','back','● 底层　');
    el(caption,'span','flag','◎ 复核点　');
    el(caption,'span','','位置示意 · 拖动平移 / 滚轮缩放');
    canvas.setAttribute('aria-label','PCB 焊盘图，当前选中 '+chosen+'，可用右侧查找框定位');
  }
  function draw(){
    const layout=get(),w=width(),h=height(),dpr=Math.min(2,devicePixelRatio||1);
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    }
    const c=canvas.getContext('2d'),s=frame.scale;
    const sx=x=>(x-frame.cx)*s+w/2,sy=y=>(frame.cy-y)*s+h/2;
    const p=point(),active=hover||p;
    c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    const outline=layout.outline;
    if(outline){
      const [x,y,dx,dy]=outline;
      c.beginPath();c.roundRect(sx(x),sy(y),dx*s,dy*s,9);
      c.fillStyle='#103d39';c.fill();c.strokeStyle='#548777';c.lineWidth=1.4;c.stroke();
    }
    c.lineCap='round';
    for(const t of layout.tracks){
      const lit=!!active?.net && t.net===active.net;
      c.lineWidth=Math.max(0.65,Math.min(10,t.width*s*0.65));
      c.strokeStyle=side===1&&bridgeLines.has(t.line)?'#ff8755':lit?'#b6e681':t.layer===1?'#338273aa':t.layer===2?'#75a9c788':'#b38cc866';
      c.beginPath();c.moveTo(sx(t.x),sy(t.y));
      if(t.angle && Math.abs(t.angle)<359.99){
        const dx=t.ex-t.x,dy=t.ey-t.y,ang=t.angle*Math.PI/180;
        const q=0.5/Math.tan(ang/2),cx=(t.x+t.ex)/2-dy*q,cy=(t.y+t.ey)/2+dx*q;
        const a=Math.atan2(cy-t.y,t.x-cx);
        c.arc(sx(cx),sy(cy),Math.hypot(t.x-cx,t.y-cy)*s,a,a-ang,ang>0);
      }else c.lineTo(sx(t.ex),sy(t.ey));
      c.stroke();
    }
    if(target && side===1){
      const {start:[x,y],end:[ex,ey]}=target;
      c.save();
      c.strokeStyle=widthIssues.length?'#ff9860':'#cbff72';
      c.lineWidth=Math.max(4,target.actual*s);
      c.beginPath();c.moveTo(sx(x),sy(y));c.lineTo(sx(ex),sy(ey));c.stroke();
      if(report.nativeStage?.key==='gap'){
        const original=layouts[0].tracks.find(t=>t.net===target.net&&t.layer===target.layer&&t.x===x&&t.y===y);
        if(original){
          c.setLineDash([4,5]);c.lineWidth=3;c.strokeStyle='#ff886e';
          c.beginPath();c.moveTo(sx(ex),sy(ey));c.lineTo(sx(original.ex),sy(original.ey));c.stroke();
        }
      }
      c.restore();
    }
    if(layout.vias?.length){
      for(const v of layout.vias){
        const x=sx(v.x),y=sy(v.y);
        if(x<-8||y<-8||x>w+8||y>h+8)continue;
        const r=Math.max(1.2,Math.min(5,(v.diameter||16)*0.35*s));
        c.strokeStyle=(active?.net && v.net===active.net)?'#d7ff8b':'#96b8ad88';
        c.lineWidth=Math.max(0.8,r*0.45);
        c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke();
      }
    }
    const labels=new Map();
    for(const pad of layout.points){
      const x=sx(pad.x),y=sy(pad.y);
      if(x<-10||y<-10||x>w+10||y>h+10)continue;
      c.fillStyle=pad.net && pad.net===active?.net?'#d7ff8b':pad.layer===1?'#deb575':'#8acdee';
      const r=Math.max(1.4,Math.min(8,10*s));
      c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
      if(r>=4){c.fillStyle='#173e37'; c.beginPath();c.arc(x,y,r*.37,0,Math.PI*2);c.fill();}
      if(layout.points.length<=70 || (s>1.1 && pad.ref===active?.ref)){
        const l=labels.get(pad.ref)||[x,y,x,y];
        labels.set(pad.ref,[Math.min(l[0],x),Math.min(l[1],y),Math.max(l[2],x),Math.max(l[3],y)]);
      }
    }
    c.textAlign='center';c.font='bold 11px Consolas, monospace';
    for(const [ref,[x,y,x1,y1]] of labels){
      c.fillStyle='#c3ddd0';c.fillText(ref,(x+x1)/2,y-16);
      c.strokeStyle='#67b49588';c.lineWidth=1;c.strokeRect(x-11,y-11,x1-x+22,y1-y+22);
    }
    for(const pad of layout.points){
      const selected=pad.pin===chosen,mark=notices.get(pad.pin);
      if(!selected&&!mark)continue;
      const x=sx(pad.x),y=sy(pad.y);
      c.strokeStyle=mark && mark!=='计划新增'?'#ff805a':'#d4fb7e';c.lineWidth=2.5;
      c.beginPath();c.arc(x,y,selected?12:9,0,Math.PI*2);c.stroke();
    }
    if(active){
      const x=sx(active.x),y=sy(active.y),label=active.pin+'  /  '+(active.net||'NC');
      if(x>=0&&x<=w&&y>=0&&y<=h){
        c.font='bold 12px Consolas, monospace';
        const box=Math.min(w-20,c.measureText(label).width+22),tx=Math.max(box/2+9,Math.min(w-box/2-9,x+box/2+26)),ty=y<95?y+39:y-38;
        c.beginPath();c.moveTo(x,y);c.lineTo(tx,ty);c.lineWidth=1;c.strokeStyle='#def3df';c.stroke();
        c.fillStyle='#eef6e9';c.beginPath();c.roundRect(tx-box/2,ty-13,box,26,5);c.fill();
        c.fillStyle='#103e32';c.fillText(label,tx,ty+4,box-10);
      }
    }
  }
  function closest(e){
    const x=frame.cx+(e.offsetX-width()/2)/frame.scale,y=frame.cy-(e.offsetY-height()/2)/frame.scale;
    let nearest=null,d=14/frame.scale;
    for(const p of get().points){
      const delta=Math.hypot(p.x-x,p.y-y);
      if(delta<d){nearest=p;d=delta}
    }
    return nearest;
  }
  let pending=0;
  function update(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;draw()})}
  canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY>0?.8:1.25,e.offsetX,e.offsetY)};
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,cx:frame.cx,cy:frame.cy};
  };
  canvas.onpointermove=e=>{
    if(drag){
      frame.cx=drag.cx-(e.clientX-drag.x)/frame.scale;
      frame.cy=drag.cy+(e.clientY-drag.y)/frame.scale;
      hover=null;
    }else hover=closest(e);
    update();
  };
  canvas.onpointerup=e=>{
    const hit=closest(e);
    if(drag && hit && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)selectPin(hit.pin,false);
    drag=null;
  };
  canvas.onpointercancel=()=>{drag=null};
  canvas.onpointerleave=()=>{hover=null;update()};
  fit(); inspect();if(target)focusTrace();
  const observer=new ResizeObserver(()=>{if(canvas.isConnected){fit();if(target)focusTrace();}});
  observer.observe(canvas);
  return ()=>{observer.disconnect();cancelAnimationFrame(pending)};
}
