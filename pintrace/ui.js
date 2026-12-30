'use strict';
const byId=id=>document.getElementById(id);
const fields=[...document.querySelectorAll('textarea')];
const titles=[...document.querySelectorAll('.uploadbox summary')];
const buttons=[...document.querySelectorAll('[data-case]')];
const uploads=[...document.querySelectorAll('input[type=file]')];
const rules=[byId('protect'),byId('allow')];
let fromDemo=true,activeIntent='',pendingIntent='';
const hint=byId('intentHint'),hintDefault=hint.textContent;
function clearIntent(){
  activeIntent=pendingIntent='';
  byId('applyIntent').hidden=true;
  byId('intentInput').value='';
  hint.textContent=hintDefault;
}
const source=['demo','demo'];
const version=[0,0];
let last,review,dispose;
const live=globalThis.liveReview;
let liveIndex=null;
function closeLoop(){
  liveIndex=null;
  byId('loop').hidden=true;
}
byId('config').onclick=()=>{
  const setup=byId('setup');
  setup.hidden=!setup.hidden;
  byId('config').setAttribute('aria-expanded',String(!setup.hidden));
  byId('config').textContent=setup.hidden?'导入工程 / 配置保护':'收起设置 ↑';
};
function element(parent,tag,text,cls){
  const el=document.createElement(tag);
  if (cls) el.className=cls;
  if (text!==undefined) el.textContent=text;
  parent.append(el);
  return el;
}
let revisionMode='split';
function contactRows(hit){
  return hit.contactPairs?.map(pair=>pair.join('/')).join('、') || hit.lines.join('/');
}
function showRevision(root,r){
  const c=r.copperReview;
  if(!c)return;
  const demo=source.every(s=>s==='demo')&&buttons.some(b=>b.dataset.case==='revision'&&b.getAttribute('aria-pressed')==='true');
  const wrap=document.createElement('div');
  if(demo){
    const bar=element(wrap,'div',undefined,'review-demo');
    element(bar,'strong','基准板已有一处铜桥');
    for(const [mode,name] of [['split','等价分段'],['cut','切断 TX'],['bridge','新增铜桥'],['extend','延伸旧铜桥']]){
      const btn=element(bar,'button',name);
      btn.setAttribute('aria-pressed',String(mode===revisionMode));
      btn.onclick=()=>{
        revisionMode=mode;
        fields[1].value=revisionDemo(mode);
        titles[1].textContent='教学板 · '+name;
        render();
        root.querySelector('.review-demo button[aria-pressed=true]')?.focus({preventScroll:true});
      };
    }
  }
  if(demo&&revisionMode==='extend')
    element(wrap,'p','第二条跨线和旧铜桥连成一片。整板仍只记一对 TX / RX 接触，但桥形已变，请核对第 77–79 行。','meta');
  const grid=element(wrap,'div',undefined,'review-grid');
  const box=(title,detail,cls)=>{
    const card=element(grid,'div',undefined,cls);
    element(card,'b',title);
    element(card,'small',detail);
  };
  const added=c.change==='NEW_ALERTS',unknown=c.change==='INDETERMINATE';
  const reasons={topology_changed:'网络拆分或合并等变化',unclassified_opens:'存在无法归类的断路',
    pad_conflicts:'焊盘冲突需单独核对',one_or_both_unrouted:'缺少走线',
    missing_board_geometry:'基准网表没有铜层几何信息',short_list_truncated:'接触记录超出上限',
    baseline_unsupported:'基准有未建模图元',candidate_unsupported:'新版有未建模图元',
    baseline_indeterminate:'基准连通性未定',candidate_indeterminate:'新版连通性未定'};
  const note=c.reasons.map(reason=>reasons[reason]||reason).join('、');
  box('本次改板 · '+(added?'有新增告警':unknown?'证据不足':'未见新增断路或接触'),
    [c.newShorts===null?'':'新增断路 '+c.newlyOpened+'　新增疑似接触 '+c.newShorts,note].filter(Boolean).join(' · '),
    added?'risk':unknown?'unclear':'');
  box('既有疑似接触 · '+(c.existingShorts??'无法比较'),
    c.removedShorts===null?'缺少可比基准':'未再匹配 '+c.removedShorts+'　恢复连通 '+c.resolvedOpens+' 网',c.existingShorts?'unclear':'');
  const b=c.candidate;
  box('新版整板 · '+({0:'模型未见异常',3:'证据不足',5:'有物理告警'})[b.inspectExitCode],
    '断路 '+b.opens+'　疑似接触 '+b.shorts+(r.evidence[1].copper.summary.shortsTruncated?'+':'')+'　冲突焊盘 '+b.padConflicts,
    b.inspectExitCode===5?'risk':b.inspectExitCode===3?'unclear':'');
  if(c.existingShorts){
    const details=element(wrap,'details');
    element(details,'summary','核对 '+c.existingShorts+' 处既有接触 · 仍参与严格契约检查');
    for(const x of r.copperDiff.existingShorts.slice(0,100))
      element(details,'p',x.nets.join(' × ')+'　L'+x.layer+' · ('+x.x+', '+x.y+') mil · 新版行 '+contactRows(x)+
        (x.floating?' · 桥接记录行 '+x.bridge.lines.join('/') : ''),'meta');
    if(c.existingShorts>100)element(details,'p','仅显示前 100 项，完整记录见导出 JSON。');
  }
  root.prepend(wrap);
}
function render(rulesOnly=false){
  if(!rulesOnly)review=null;
  const root=byId('report');
  dispose?.();dispose=null;
  root.replaceChildren();
  last=null;
  byId('save').disabled=true;
  try {
    if(byId('intentInput').value && !activeIntent)throw Error('意图规则待确认，请先预览并确认复核。');
    if(source.includes('pending')) throw Error('正在读取文件…');
    if(source.includes('failed')) throw Error('文件读取失败，请重新选择');
    if(source.includes('demo') && source.includes('file')) throw Error('请再选择另一版网表，避免与演示数据混用');
    if(!review)review=PinTrace.prepare(fields[0].value,fields[1].value);
    const r=review(activeIntent ? {intent:activeIntent} : {protect:rules[0].value,allow:rules[1].value});
    if(liveIndex!==null){
      const stage=live.evidence.stages[liveIndex];
      if(r.verification?.verdict!==stage.verdict||r.status!==stage.logical)throw Error('本次复算与实机记录不符，请检查输入');
      r.nativeStage=stage;
    }
    byId('banner').className='line status '+r.status;
    byId('summary').textContent={changed:'连接发生变化，请复核',same:'列出的引脚连接和网络名一致',renamed:'连接分组一致，网络名称有变化'}[r.status];
    byId('desc').textContent='网络数 '+r.oldNets+' → '+r.newNets+'　/　引脚数 '+r.oldPins+' → '+r.newPins+'　/　改名 '+r.renames.length+' 组';
    if(r.verification){
      const v=r.verification;
      const captions={PASS:'契约通过',FAIL:'契约未通过',INDETERMINATE:'无法判定 · 证据不足'};
      byId('banner').className='line status '+({PASS:'same',FAIL:'blocked',INDETERMINATE:'unknown'}[v.verdict]);
      byId('summary').textContent=captions[v.verdict]+' · 已核对 '+v.summary.lockedPins+' 个引脚';
      byId('desc').textContent+='　/　'+r.intentSpec.humanSummary.join(' · ');
      const path=(c,pin)=>[...c.via,pin].join(' → ')+(c.steps?.length ?
        '（'+c.steps.map(s=>s.from+' → '+s.entry+' → '+s.exit+' → '+s.to).join('，')+'）':'');
      const explain=x=>{
        if(x.code==='SIGNAL_CHAIN_NET_CHANGED')return [x.pin,x.at+' 处网名不符，期望 '+x.expected+'，实际 '+x.actual];
        if(x.code==='TRACE_TOO_NARROW')return [x.net,'第 '+x.line+' 行 · L'+x.layer+'　实测 '+x.actual+' mil，约定下限 '+x.minimum+' mil'];
        if(x.code==='ADDITION_WRONG_NET')return [x.pin,'只允许接入 '+x.expected+'，实际为 '+(x.actual??'空网')];
        if(x.broken)return [x.pin,'原路径 '+(x.broken.map(c=>path(c,c.to)).join('、')||'无')+
          '　/　新路径 '+(x.retargeted.map(e=>path(e,e.pin)).join('、')||'无')];
        if(x.lost)return [x.pin,'缺少 '+(x.lost.join('、')||'无')+'　/　意外接入 '+(x.unexpected.join('、')||'无')];
        if(x.floating)return [x.nets.join(' × '),'无网名铜桥 · '+x.bridge.layers.map(l=>'L'+l).join('/')+' · 桥接记录行 '+x.bridge.lines.join('/')+' · 涉及行 '+x.lines.slice(0,2).join('/')];
        if(x.nets)return [x.nets.join(' × '),'疑似短路 · 层 '+x.layer+' · 行 '+x.lines.join('/')];
        if(x.copperNets)return [x.pin,'焊盘 '+(x.net||'空网')+' · 实铜 '+x.copperNets.join('、')+(x.line?' · 行 '+x.line:'')];
        if(x.islandCount)return [x.net,'分为 '+x.islandCount+' 个孤岛'];
        return [x.pin||x.net,x.code+' · '+(x.expected??'未连接')+' → '+(x.actual??'未连接')];
      };
      // With comparable copper the contact lists below already separate old and new.
      section('契约违规',v.violations.filter(x=>x.code!=='FOREIGN_COPPER_SHORT'),explain,'priority');
      section('缺少物理连通证据',v.indeterminate.filter(x=>x.code!=='UNSUPPORTED_COPPER'),x=>[x.pin||x.net||'实铜检查',
        ({NO_WIDTH_EVIDENCE:'未找到可核对线宽的走线记录。',NO_BOARD_GEOMETRY:'网表不含板图，请提供已布线的 .epcb2 文件。',UNROUTED_BOARD:'未检测到布线记录。',
          NO_CONNECTED_TARGET:'目标没有可核对连通性的网络。',NC_PAD_UNLOCATED:'无法定位空网焊盘。',
          INCOMPLETE_TRACK:'走线数据不完整，行 '+x.line,NO_MULTIPIN_EVIDENCE:'没有多引脚连通证据。',COPPER_INDETERMINATE:'焊盘、走线或铺铜证据不完整。'})[x.code]],'priority');
      section('已接受的改动',v.accepted,x=>[x.pin,x.code+' · '+(x.to||x.net)],'ok');
    }else if(r.guard){
      const g=r.guard;
      byId('banner').className='line status '+(g.passed?'same':'blocked');
      byId('summary').textContent=g.passed?'保护规则通过 · '+g.count+' 个引脚受保护':'保护规则未通过 · '+g.violations.length+' 项需复核';
      byId('desc').textContent+='　/　'+{changed:'全板连接有变化',same:'已连接引脚一致',renamed:'仅网络名称变化'}[r.status];
      section('保护范围内的意外变化',g.violations,x=>{
        if(x.code==='ADDITION_WRONG_NET')return [x.pin,'只允许接入 '+x.net+'，实际为 '+(x.actual??'空网')];
        if(x.net===null)return [x.anchors[0],x.now?'原未连接，现接入 '+x.now:'新版未提供此未连接脚的信息'];
        return [x.net,[x.lost.length?'不再接入 '+x.lost.join('、'):'',x.unexpected.length?'意外接入 '+x.unexpected.join('、'):''].filter(Boolean).join('　/　')];
      },'priority');
      section('符合计划的新增连接',g.accepted,x=>[x.pin,'接入 '+x.net],'ok');
    }
    const unknownCopper=r.evidence[1]?.copper?.unsupported||[];
    if(unknownCopper.length){
      if(PinTrace.exitCode(r)===3){
        byId('banner').className='line status unknown';
        byId('summary').textContent='无法判定 · '+unknownCopper.length+' 处铜层信息待核查';
      }
      const reasons={unsupported_fill:'填充图案或轮廓未建模',non_plated_pad:'非镀孔不能证明层间导通',
        unsupported_arc:'铜层圆弧缺少有效几何信息或超出细分上限',
        unsupported_stroke:'铜层描边未建模',unpoured_pour:'缺少实际铺铜结果',unsupported_pour:'实际铺铜轮廓不完整'};
      section('未覆盖的铜层信息',unknownCopper,x=>[x.pin||x.net||'无网名',
        (reasons[x.reason]||x.reason)+' · '+x.type+' · 第 '+x.line+' 行'],'priority');
    }
    const conflicts=r.evidence[1]?.conflicts||[];
    const comparable=r.copperDiff?.comparable;
    const candidate=r.evidence[1]?.copper;
    const shownOpens=comparable?r.copperDiff.newlyOpened:(candidate?.opens||[]);
    const shownShorts=comparable?r.copperDiff.newShorts:(candidate?.shorts||[]);
    if(r.evidence[0]?.copper?.summary.shortsTruncated && !r.verification && PinTrace.exitCode(r)===3){
      byId('banner').className='line status unknown';
      byId('summary').textContent='基准疑似接触超过 200 处，无法完整比较';
    }
    if(candidate?.summary.shortsTruncated){
      byId('banner').className='line status blocked';
      byId('summary').textContent='新版疑似接触超过 200 处，无法完整比较';
    }else if(conflicts.length || shownOpens.length || shownShorts.length){
      const state=byId('summary').textContent;
      const msgs=[];
      if(conflicts.length)msgs.push(conflicts.length+' 处焊盘实铜冲突');
      if(shownOpens.length)msgs.push(shownOpens.length+(comparable?' 处新增物理断路':' 处新版物理断路'));
      if(shownShorts.length)msgs.push(shownShorts.length+(comparable?' 处新增疑似异网接触':' 处新版疑似异网接触'));
      byId('summary').textContent='发现 '+msgs.join(' · ');
      byId('desc').textContent=(comparable?'':'缺少可比基准，无法判断是否新增。')+state+'　/　'+byId('desc').textContent;
      byId('banner').className='line status blocked';
    }
    if(source.every(s=>s==='demo')){
      const key=buttons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.case;
      const label=r.nativeStage?'实机快照 · 离线复算':globalThis.realBoard && ['board','break'].includes(key)
        ? '公开工程副本 · '+(key==='board'?'人为换线':'删除底层第 4698 行走线') : '模拟输入';
      byId('desc').textContent=label+'　/　'+byId('desc').textContent;
    }
    dispose=showBoard(root,review,r);
    if(root.querySelector('.inspector'))root.prepend(root.querySelector('.inspector'));
    showRevision(root,r);
    element(root,'p',r.inputs.map((x,i)=>{
      const ev=r.evidence[i];
      if(x.format!=='epcb2')return (i?'新版':'基准版')+' · Protel2';
      const cop=ev?.copper;
      return (i?'新版':'基准版')+' · '+x.components+' 器件，'+x.padRecords+' 焊盘'+(cop?'，'+cop.layersUsed.length+' 铜层，实铜连通 '+cop.summary.connectedNets+'/'+cop.summary.multiPinNets+' 网':'');
    }).join('　/　'),'meta');
    if(r.copperDiff?.comparable){
      const d=r.copperDiff;
      section('网络拓扑变化 · 无法逐网比较铜连通',d.incomparable,x=>[x.before,
        ({split:'拆分',merge:'合并',removed:'原成员均未找到'})[x.reason]+'　'+x.after.join('、')]);
    }
    if(shownOpens.length)section(comparable?'新增断路 · 按铜连通分组':'新版断路 · 缺少可比基准',shownOpens,x=>[!x.before||x.before===x.net?x.net:x.before+' → '+x.net,
      x.islands.map((items,i)=>'第 '+(i+1)+' 组　'+items.map(p=>p.pin).join('、')).join('\n')],'priority');
    if(shownShorts.length)section(comparable?'新版新增疑似异网接触':'新版疑似异网接触 · 缺少可比基准',shownShorts,x=>[x.nets.join(' × '),
      (x.floating?'无网名铜桥 · 桥接记录行 '+x.bridge.lines.join('/')+' · ':'')+
      'L'+x.layer+' · ('+x.x+', '+x.y+') mil · 行 '+contactRows(x)],'priority');
    section('空网焊盘接触 · 需核对封装及设计意图',conflicts.filter(p=>!p.net),p=>[p.pin,
      (p.possibleNetTie?'可能为封装内跨网桥接。':'')+p.copperHits.map(h=>
        (h.pin||h.kind)+' · '+h.net+' · L'+h.layer+' · 行 '+h.line).join('，')],'priority');
    if(r.guard){
        const tr=ChainEngine.traceTargets(review.parsed[0],r.guard.protect);
        const nonTrivial=tr.chains.filter(c=>c.endpoints.length);
        if(nonTrivial.length){
          section('基准版保护目标信号链路（穿透串联无源器件）',nonTrivial,c=>[
            c.from+' ('+c.fromNet+')',
            c.endpoints.slice(0,4).map(e=>(e.via.length?'经 '+e.via.join('→')+' → ':'→ ')+e.pin).join('　/　')
          ]);
        }
    }
    const stats=element(root,'div',undefined,'stats');
    for (const [key,label] of [['splits','拆分的旧网'],['merges','合并的新网'],['added','新增引脚'],['removed','消失引脚']]){
      const box=element(stats,'div');
      element(box,'b',r[key].length);
      element(box,'span',label);
    }
    function section(title,rows,format,cls){
      if(!rows.length) return;
      const card=element(root,'article',undefined,cls);
      element(card,'h2',title);
      for(const [a,b] of rows.slice(0,100).map(format)){
        const line=element(card,'div',undefined,'edge');
        element(line,'code',a);
        element(line,'span',b);
      }
      if(rows.length>100) element(card,'p','仅显示前 100 项，完整结果请导出 JSON。');
    }
    section('引脚所属网络变化 · 基准版 → 新版',r.moved,x=>[x.pin,x.before+'  →  '+x.after]);
    section('原先分开，现已连在一起',r.merges,x=>[x.name,'原来分别属于 '+groups(x)]);
    section('原先相连，现已分开',r.splits,x=>[x.name,'现在分别属于 '+groups(x)]);
    section('连接分组未变 · 核对网络名和外部约束',r.renames,x=>[x.before+' → '+x.after,x.pins.join(' · ')]);
    section('新增引脚',r.added,x=>[x.pin,x.net]);
    section('不再列出的引脚',r.removed,x=>[x.pin,x.net]);
    last=r;
    byId('save').disabled=false;
  } catch(e) {
    dispose?.();dispose=null;root.replaceChildren();
    byId('banner').className='line status error';
    byId('summary').textContent='暂不能比较';
    byId('desc').textContent=e.message;
  }
}
function groups(x){return x.groups.map(g=>g.net+' ('+g.pins.join(', ')+')').join('  /  ')}
function select(key){buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.case===key)))}
for(const btn of buttons) btn.onclick=()=>{
  const key=btn.dataset.case;
  closeLoop();
  fromDemo=true;
  clearIntent();
  const boardCase=key==='board'||key==='break';
  rules[0].value=key==='renamed'?'':boardCase&&globalThis.realBoard?'USB1':'J1';
  if(key==='revision'){
    revisionMode='split';
    rules[0].value='J1-3';
    activeIntent=byId('intentInput').value='保护 J1-3，要求物理铜连通';
    hint.textContent='演示规则已启用 · '+activeIntent;
  }
  if(key==='bridge'||key==='renamegap'){
    rules[0].value='J1-3';
    activeIntent=byId('intentInput').value=key==='bridge'?'保护 J1-3，要求物理铜连通':'保护 J1-3，允许将 TX 改名为 DBG_TX';
    hint.textContent='演示规则已启用 · '+activeIntent;
  }
  if(key==='width'){
    rules[0].value='J1-3';
    activeIntent=byId('intentInput').value='保护 J1-3，要求最小线宽 7 mil';
    hint.textContent='演示规则已启用 · '+activeIntent;
  }
  if(key==='series'){
    activeIntent=byId('intentInput').value='保护 J1，追踪链路';
    hint.textContent='演示规则已启用 · '+activeIntent;
  }
  rules[1].value=['mixed','planned'].includes(key)?'TP1-1=TX':'';
  select(key);
  fields.forEach((f,i)=>{
    version[i]++;
    source[i]='demo';
    uploads[i].value='';
    const name=i?key:'base';
    if(key==='revision'){
      f.value=i?revisionDemo(revisionMode):bridgeDemo();
      titles[i].textContent='教学板 · '+(i?'等价分段':'既有铜桥');
    }else if(key==='bridge'||key==='renamegap'){
      const base=widthDemo(false);
      f.value=!i?base:key==='bridge'?bridgeDemo():breakTrace(base,false).replaceAll('"TX"','"DBG_TX"');
      titles[i].textContent='教学板 · '+(!i?'原始收发线':key==='bridge'?'无网名线段跨接 TX 与 RX':'TX 改名并丢失一段走线');
    }else if(key==='width'){
      f.value=widthDemo(i===1);
      titles[i].textContent='教学板 · '+(i?'局部线宽 6 mil':'原线宽 7 mil');
    }else if(boardCase){
      const base=globalThis.realBoard?.[0]??teachingBoard(false);
      f.value=i===0?base:key==='break'?breakTrace(base,!!globalThis.realBoard):(globalThis.realBoard?.[1]??teachingBoard(true));
      titles[i].textContent=(globalThis.realBoard?'RA6E2':'教学板')+' · '+(i?'测试副本':'基准版');
    }else{
      f.value=key==='series'?seriesDemo(i===1):samples[name];
      titles[i].textContent='模拟数据 · '+(key==='series'?'串联电阻':name+'.net')+'　查看或编辑';
    }
  });
  render();
};
for(const input of rules)input.oninput=()=>{closeLoop();clearIntent();fromDemo=false;render(true)};
function suspendReport(message){
  closeLoop();
  dispose?.();dispose=null;last=null;
  byId('save').disabled=true;
  byId('report').replaceChildren();
  byId('banner').className='line status unknown';
  byId('summary').textContent=message;
  byId('desc').textContent='当前没有可导出的复核结果。';
}
byId('intentInput').oninput=()=>{
  pendingIntent=activeIntent='';
  byId('applyIntent').hidden=true;
  hint.textContent='预览后请核对目标、允许项和实铜要求，再确认复核。';
  suspendReport('规则已修改，请重新预览');
};
byId('compileIntentBtn').onclick=()=>{
  pendingIntent=activeIntent='';
  byId('applyIntent').hidden=true;
  try {
    const text=byId('intentInput').value;
    const spec=IntentCompiler.compileIntent(text);
    pendingIntent=text;
    hint.textContent='待确认 · '+spec.humanSummary.join(' ｜ ');
    byId('applyIntent').hidden=false;
    suspendReport('待确认保护规则');
  } catch(e) {
    hint.textContent='编译中止：'+e.message;
    suspendReport('规则未生效，请修改后重试');
  }
};
byId('applyIntent').onclick=()=>{
  if(!pendingIntent||pendingIntent!==byId('intentInput').value)return;
  const spec=IntentCompiler.compileIntent(pendingIntent);
  activeIntent=pendingIntent;pendingIntent='';
  rules[0].value=spec.targets.join(',');
  rules[1].value=spec.allow.addPins.map(a=>a.pin+'='+a.net).join(',');
  fromDemo=false;
  hint.textContent='已确认 · '+spec.humanSummary.join(' ｜ ')+'。手动编辑上方两栏将切回普通保护模式。';
  byId('applyIntent').hidden=true;
  render(true);
};
fields.forEach((f,i)=>{
  f.oninput=()=>{
    closeLoop();
    version[i]++;
    source[i]='edited';
    titles[i].textContent='手动编辑';
    select('');
    render();
  };
  uploads[i].onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    closeLoop();
    if(fromDemo){if(!byId('intentInput').value||activeIntent)clearIntent();for(const rule of rules)rule.value='';fromDemo=false;}
    select('');
    const stamp=++version[i];
    source[i]='pending';
    render();
    titles[i].textContent=file.name;
    try {
      const t=await file.text();
      if(version[i]!==stamp)return;
      f.value=t;
      source[i]='file';
    } catch {
      if(version[i]!==stamp)return;
      f.value='';
      source[i]='failed';
    }
    render();
  };
});
byId('save').onclick=()=>{
  if(!last)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(last,null,2)],{type:'application/json'}));
  a.download='pintrace.json';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
if(live){
  const {evidence,boards}=live;
  const labels=['01　基准','02　收窄','03　断路','04　恢复'];
  const details=[
    '冻结 H1-2 的连接和 8 mil 线宽下限。下方板图可切换基准版与本阶段快照。',
    '底层 SWCLK 从 8 mil 收窄至 7 mil。原生 DRC 通过，项目约定要求至少 8 mil。',
    '线宽已恢复，走线端点缩短 100 mil。原生 DRC 报告连接错误，H1-2 与 U1-24 在模型中分离。',
    '恢复原始端点后重新落盘。保护契约、飞线与原生 DRC 再次通过。'
  ];
  const entry=element(byId('cases'),'button','实机四步回放');
  byId('cases').prepend(entry);
  const steps=evidence.stages.map((stage,i)=>{
    const b=element(byId('steps'),'button',labels[i]);
    element(b,'small','DRC '+stage.drc.totalCount+'　飞线 '+stage.ratlines+'　'+(stage.verdict==='PASS'?'通过':'拦截'));
    b.onclick=()=>{
      clearIntent();select('');fromDemo=true;liveIndex=i;
      steps.forEach((el,k)=>el.setAttribute('aria-pressed',String(k===i)));
      byId('loop').hidden=false;
      byId('loopVersion').textContent='嘉立创专业版 '+evidence.version+' · 运行记录';
      byId('loopNote').textContent=details[i];
      byId('loopHash').textContent='DRC 与飞线为采集值，PinTrace 在本页重算。契约 '+evidence.contractFingerprint+
        ' · 快照 SHA-256 '+stage.hash+' · 底层第 '+stage.track.line+' 行';
      fields.forEach((f,k)=>{
        version[k]++;source[k]='demo';uploads[k].value='';
        titles[k].textContent='实机快照 · '+labels[k?i:0];
        f.value=boards[k?i:0];
      });
      rules[0].value='H1-2';rules[1].value='';
      activeIntent=byId('intentInput').value=evidence.intent;
      hint.textContent='实机实验规则 · '+activeIntent;
      render();
    };
    return b;
  });
  entry.onclick=()=>steps[1].click();
  entry.click();
}else (buttons.find(b=>b.hasAttribute('data-initial'))||buttons[0]).click();
