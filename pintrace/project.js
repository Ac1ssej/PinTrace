'use strict';
// Open a dedicated headless session only on a disposable project copy.
// Never select, switch or close any editor window already present.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {compare}=require('./engine');
const capture=require('./capture');

function invoke(binary,...args){
  const raw=execFileSync(binary,args,{windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:32*1024*1024});
  const r=JSON.parse(raw.trim());
  if(!r.ok) throw Error(r.error?.message||'EDA 命令失败');
  return r.value;
}
function run(binary,project,sheet,board,dest,protect='',cli=invoke,take=capture){
  if(!binary||!project?.endsWith('.eprj3')||!sheet?.endsWith('.esch2')||
     !board?.endsWith('.epcb2')||!dest?.endsWith('.net'))
    throw Error('用法: node project.js 客户端 工程副本.eprj3 图页.esch2 板文件.epcb2 新快照.net [保护目标]');
  if(fs.existsSync(dest))throw Error('快照已存在，请指定新文件名');
  const file=fs.realpathSync(project);
  const base=path.dirname(file);
  const local=input=>{
    const filename=fs.realpathSync(input),rel=path.relative(base,filename);
    if(path.isAbsolute(rel)||rel.startsWith('..'+path.sep))throw Error('板文件和图页必须来自同一个工程目录');
    return fs.readFileSync(filename,'utf8');
  };
  const text=local(board);
  const pages=local(sheet).split(/\r?\n/).filter(row=>row.includes('"DOCHEAD"')).map(row=>{
    const idx=row.indexOf('||');
    if(idx<0||JSON.parse(row.slice(0,idx).trim()).type!=='DOCHEAD')return null;
    return JSON.parse(row.slice(idx+2).trim().replace(/\|$/,''));
  }).filter(h=>h?.docType==='SCH_PAGE');
  if(pages.length!==1 || !/^[\w-]+$/.test(pages[0].uuid))throw Error('无法唯一定位原理图页');
  const uuid=pages[0].uuid;
  const existing=cli(binary,'session','list').filter(s=>s.status!=='closed');
  if(existing.some(s=>s.path && path.resolve(s.path).toLowerCase()===file.toLowerCase()))
    throw Error('工程已经打开，请使用新的工程副本');
  const session=cli(binary,'open','--path',file,'--headless','true');
  const id=session?.sessionId;
  if(!id || !session.headless || existing.some(s=>s.sessionId===id))
    throw Error('无法确认新建了独立后台会话，停止操作');
  let result;
  try{
    const code=[
      'const end=Date.now()+45000;',
      'let project=await eda.dmt_Project.getCurrentProjectInfo();',
      'while(!project?.uuid && Date.now()<end){',
      '  await new Promise(done=>setTimeout(done,150));',
      '  project=await eda.dmt_Project.getCurrentProjectInfo();',
      '}',
      'if(!project?.uuid||!await eda.dmt_Project.waitForReady(project.uuid,10000))throw Error("工程未就绪");',
      'const tab=await eda.dmt_EditorControl.openDocument('+JSON.stringify(uuid)+');',
      'if(!tab||!await eda.dmt_EditorControl.waitForDocumentReady(tab,35000))throw Error("图页未就绪");',
      'return {version:await eda.sys_Environment.getEditorCurrentVersion(),tab};'
    ].join('\n');
    const ready=cli(binary,'invoke','--session',id,'--code',code,'--timeout','95000');
    if(ready?.tab?.split('@')[0]!==uuid) throw Error('未能确认活动图页');
    take(binary,id,dest);
    const diff=compare(fs.readFileSync(dest,'utf8'),text,{protect});
    result={version:ready.version,sheet:path.basename(sheet),board:path.basename(board),...diff};
  }finally{
    const close=cli(binary,'session','close','--session',id,'--destroy');
    if(close?.status!=='closed')throw Error('请核对后台会话是否关闭 '+id);
  }
  return {...result,sessionClosed:true};
}
module.exports=run;
if(require.main===module){
  try{
    const result=run(...process.argv.slice(2,8));
    console.log(JSON.stringify(result,null,2));
    process.exitCode=result.guard?(result.guard.passed?0:4):{same:0,changed:1,renamed:3}[result.status];
  }catch(e){console.error(e.message);process.exitCode=2;}
}
