'use strict';
const byId=id=>document.getElementById(id);
const fields=[...document.querySelectorAll('textarea')];
const titles=[...document.querySelectorAll('summary')];
const buttons=[...document.querySelectorAll('[data-case]')];
const uploads=[...document.querySelectorAll('input[type=file]')];
const rules=[byId('protect'),byId('allow')];
let fromDemo=true;
const source=['demo','demo'];
const version=[0,0];
let last,review,dispose;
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
function render(rulesOnly=false){
  if(!rulesOnly)review=null;
  const root=byId('report');
  dispose?.();dispose=null;
  root.replaceChildren();
  last=null;
  byId('save').disabled=true;
  try {
    if(source.includes('pending')) throw Error('正在读取文件…');
    if(source.includes('failed')) throw Error('文件读取失败，请重新选择');
    if(source.includes('demo') && source.includes('file')) throw Error('请再选择另一版网表，避免与演示数据混用');
    if(!review)review=PinTrace.prepare(fields[0].value,fields[1].value);
    const r=review({protect:rules[0].value,allow:rules[1].value});
    byId('banner').className='line status '+r.status;
    byId('summary').textContent={changed:'连接发生变化，请复核',same:'列出的引脚连接和网络名一致',renamed:'连接分组一致，网络名称有变化'}[r.status];
    byId('desc').textContent='网络数 '+r.oldNets+' → '+r.newNets+'　/　引脚数 '+r.oldPins+' → '+r.newPins+'　/　改名 '+r.renames.length+' 组';
    if(r.guard){
      const g=r.guard;
      byId('banner').className='line status '+(g.passed?'same':'blocked');
      byId('summary').textContent=g.passed?'保护规则通过 · '+g.count+' 个引脚受保护':'保护规则未通过 · '+g.violations.length+' 项需复核';
      byId('desc').textContent+='　/　'+{changed:'全板连接有变化',same:'已连接引脚一致',renamed:'仅网络名称变化'}[r.status];
      section('保护范围内的意外变化',g.violations,x=>{
        if(x.net===null)return [x.anchors[0],x.now?'原未连接，现接入 '+x.now:'新版未提供此未连接脚的信息'];
        return [x.net,[x.lost.length?'不再接入 '+x.lost.join('、'):'',x.unexpected.length?'意外接入 '+x.unexpected.join('、'):''].filter(Boolean).join('　/　')];
      },'priority');
      section('符合计划的新增连接',g.accepted,x=>[x.pin,'接入 '+x.net],'ok');
    }
    const conflicts=r.evidence[1]?.conflicts||[];
    if(conflicts.length){
      const state=byId('summary').textContent;
      byId('summary').textContent='发现 '+conflicts.length+' 处焊盘与走线端点网名冲突';
      byId('desc').textContent=state+'　/　'+byId('desc').textContent;
      byId('banner').className='line status blocked';
    }
    if(source.every(s=>s==='demo'))byId('desc').textContent=(buttons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.case==='board'&&globalThis.realBoard?'公开工程副本 · 人为换线':'模拟输入')+'　/　'+byId('desc').textContent;
    dispose=showBoard(root,review,r);
    if(root.querySelector('.inspector'))root.prepend(root.querySelector('.inspector'));
    element(root,'p',r.inputs.map((x,i)=>(i?'新版':'基准版')+' · '+(x.format==='epcb2'?
      x.components+' 个器件，'+x.padRecords+' 条焊盘记录，'+x.unconnected.length+' 个空网络引脚':'Protel2')).join('　/　'),'meta');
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
  fromDemo=true;
  rules[0].value=key==='renamed'?'':key==='board'&&globalThis.realBoard?'USB1':'J1';
  rules[1].value=['mixed','planned'].includes(key)?'TP1-1=TX':'';
  select(key);
  fields.forEach((f,i)=>{
    version[i]++;
    source[i]='demo';
    uploads[i].value='';
    const name=i?key:'base';
    f.value=key==='board'?(globalThis.realBoard?.[i]??teachingBoard(i===1)):samples[name];
    titles[i].textContent=key==='board'?(globalThis.realBoard?'RA6E2 · '+(i?'测试副本':'原始 PCB1'):'教学板 · 内置模拟数据'):'模拟数据 · '+name+'.net　查看或编辑';
  });
  render();
};
for(const input of rules)input.oninput=()=>{fromDemo=false;render(true)};
fields.forEach((f,i)=>{
  f.oninput=()=>{
    version[i]++;
    source[i]='edited';
    titles[i].textContent='手动编辑';
    select('');
    render();
  };
  uploads[i].onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    if(fromDemo){for(const rule of rules)rule.value='';fromDemo=false;}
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
buttons[0].click();
