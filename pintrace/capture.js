'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {compare}=require('./engine');

function capture(binary,session,dest,invoke=execFileSync){
  if (!binary || !session || !dest || !/\.net$/i.test(dest) || session.startsWith('-'))
    throw Error('用法: node capture.js <lceda-pro程序路径> <会话ID> <新文件.net>');
  const raw=invoke(binary,['invoke','--session',session,'--code-file',path.join(__dirname,'export.js'),'--timeout','90000'],
      {encoding:'utf8',timeout:100000,maxBuffer:64*1024*1024,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const envelope=JSON.parse(raw.replace(/^\uFEFF/,''));
  if (envelope?.ok!==true || typeof envelope.value?.netURI!=='string')
    throw Error('请检查会话、原理图激活状态和专业版版本，未收到 Protel2 文本');
  const data=decodeURIComponent(envelope.value.netURI);
  const r=compare(data,data);
  fs.writeFileSync(dest,data,{encoding:'utf8',flag:'wx'});
  return {file:dest,nets:r.oldNets,pins:r.oldPins};
}
module.exports=capture;
if(require.main===module){
  try {console.log(JSON.stringify(capture(...process.argv.slice(2,5))));}
  catch(e){console.error(e.message);process.exitCode=2;}
}
