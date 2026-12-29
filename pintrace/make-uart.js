'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {review}=require('./uart-model');
function exportRecord(root){
  const data=require('./uart-live').replay(root);
  for(let i=0;i<4;i++)review(data,i);
  return "'use strict';\nconst uartRecord="+JSON.stringify(data,null,2).replaceAll('<','\\u003c')+
    ";\nif(typeof module!=='undefined')module.exports=uartRecord;\n";
}
function standalone(){
  const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8').replace(/\r\n?/g,'\n');
  const hashes=[];
  const html=read('uart.html').replace(/<script src="([\w./-]+)"><\/script>/g,(_,file)=>{
    const js=read(file);
    if(/<\/script/i.test(js))throw Error('无法内嵌脚本 '+file);
    hashes.push("'sha256-"+crypto.createHash('sha256').update(js).digest('base64')+"'");
    return '<script>'+js+'</script>';
  });
  return html.replace("script-src 'self'",'script-src '+hashes.join(' '));
}
if(require.main===module){
  const [arg,dest,output]=process.argv.slice(2);
  if(arg==='--record'&&dest&&output?.endsWith('.js'))fs.writeFileSync(output,exportRecord(dest),{flag:'wx'});
  else if(arg?.endsWith('.html'))fs.writeFileSync(arg,standalone(),{flag:'wx'});
  else throw Error('用法: node pintrace/make-uart.js 新文件.html 或 --record 快照目录 新文件.js');
}
module.exports={exportRecord,standalone};
