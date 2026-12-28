'use strict';
const byId=id=>document.getElementById(id);
const fields=[...document.querySelectorAll('textarea')];
const titles=[...document.querySelectorAll('summary')];
const buttons=[...document.querySelectorAll('[data-case]')];
const uploads=[...document.querySelectorAll('input')];
const source=['demo','demo'];
const version=[0,0];
let last;
function element(parent,tag,text,cls){
  const el=document.createElement(tag);
  if (cls) el.className=cls;
  if (text!==undefined) el.textContent=text;
  parent.append(el);
  return el;
}
function render(){
  const root=byId('report');
  root.replaceChildren();
  last=null;
  byId('save').disabled=true;
  try {
    if(source.includes('pending')) throw Error('正在读取文件…');
    if(source.includes('failed')) throw Error('文件读取失败，请重新选择');
    if(source.includes('demo') && source.includes('file')) throw Error('请再选择另一版网表，避免与演示数据混用');
    const r=PinTrace.compare(fields[0].value,fields[1].value);
    byId('banner').className='line status '+r.status;
    byId('summary').textContent={changed:'连接发生变化，请复核',same:'列出的引脚连接和网络名一致',renamed:'连接分组一致，网络名称有变化'}[r.status];
    byId('desc').textContent='网络数 '+r.oldNets+' → '+r.newNets+'　/　引脚数 '+r.oldPins+' → '+r.newPins+'　/　改名 '+r.renames.length+' 组';
    const stats=element(root,'div',undefined,'stats');
    for (const [key,label] of [['splits','拆分的旧网'],['merges','合并的新网'],['added','新增引脚'],['removed','消失引脚']]){
      const box=element(stats,'div');
      element(box,'b',r[key].length);
      element(box,'span',label);
    }
    function section(title,rows,format){
      if(!rows.length) return;
      const card=element(root,'article');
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
    byId('banner').className='line status error';
    byId('summary').textContent='暂不能比较';
    byId('desc').textContent=e.message;
  }
}
function groups(x){return x.groups.map(g=>g.net+' ('+g.pins.join(', ')+')').join('  /  ')}
function select(key){buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.case===key)))}
for(const btn of buttons) btn.onclick=()=>{
  const key=btn.dataset.case;
  select(key);
  fields.forEach((f,i)=>{
    version[i]++;
    source[i]='demo';
    uploads[i].value='';
    const name=i?key:'base';
    f.value=samples[name];
    titles[i].textContent='模拟数据 · '+name+'.net　查看或编辑';
  });
  render();
};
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
