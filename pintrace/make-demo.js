'use strict';
// Local standalone review copy using a known public sample, never uploaded automatically.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compare}=require('./engine');
function sample(src){
  const source=fs.readFileSync(src);
  if(crypto.createHash('sha256').update(source).digest('hex')!=='6b115e6b10ff2d6b0508b108bd6fa189b7a0143444cbf2a65760c7d41002a84f')
    throw Error('仅用于指定版本的公开 RA6E2 PCB1 工程样例');
  const a=source.toString('utf8');
  const b=a.split('\n').map(row=>{
    if(!row.includes('"PAD_NET"'))return row;
    const [,part,num]=JSON.parse(JSON.parse(row.split('||',1)[0]).id);
    if(part!=='e33')return row;
    if(num==='5')return row.replace('P815_USB_DM','P814_USB_DP');
    if(num==='6')return row.replace('P814_USB_DP','P815_USB_DM');
    return row;
  }).join('\n');
  const report=compare(a,b,{protect:'USB1'});
  if(report.moved.length!==2||report.evidence[1].conflicts.length!==2)throw Error('测试输入不符合预期');
  return [a,b];
}
function makeDemo(src,output,experiment){
  if(!output?.endsWith('.html'))throw Error('用法: node make-demo.js PCB1.epcb2 或 --revision 新文件.html');
  const boards=src==='--revision'?null:sample(src);
  if(!boards&&experiment)throw Error('教学演示不能附带工程快照');
  const load=n=>fs.readFileSync(path.join(__dirname,n),'utf8').replace(/\r\n?/g,'\n');
  const live=experiment ? require('./live-loop').replay(experiment) : null;
  const hashes=[];
  let html=load('index.html').replace(/<a href="uart.html"[^>]*>[^<]*<\/a>/,'').replace(/<script src="([\w.-]+)"><\/script>/g,(_,n)=>{
    let script=load(n);
    if(n==='lab.js'&&boards)script+='\nglobalThis.realBoard='+JSON.stringify(boards).replace(/</g,'\\u003c')+';\n';
    if(n==='lab.js'&&live)script+='\nglobalThis.liveReview='+JSON.stringify(live).replace(/</g,'\\u003c')+';\n';
    hashes.push("'sha256-"+crypto.createHash('sha256').update(script).digest('base64')+"'");
    return '<script>'+script+'</script>';
  });
  html=html.replace("script-src 'self'",()=> 'script-src '+hashes.join(' '));
  if(boards)html=html.replace('焊盘与走线</button>','RA6E2 · USB 换线</button>')
    .replace('演示网表为手写样例','USB 换线与删线示例基于 easyeda/easyeda-viewer 公开样例 RA6E2 PCB1，实机回放仅在附带客户端快照时提供。其他为手写样例。')
    .replace('改板后，哪些引脚换了连接？','RA6E2 · USB 接口改版复核');
  if(live)html=html.replace('RA6E2 · USB 接口改版复核','RA6E2 · 实机改板复核');
  if(!boards)html=html.replace('data-case="revision"','data-case="revision" data-initial');
  fs.writeFileSync(output,html,{flag:'wx'});
  console.log(boards?'RA6E2':'Revision demo',output);
}
if(require.main===module)makeDemo(...process.argv.slice(2));
module.exports=makeDemo;
