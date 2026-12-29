'use strict';
// Deterministic, local, redistributable inputs for a model operating the CLI or MCP.
// The manifest deliberately contains no labels or expected verdicts.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {widthDemo,bridgeDemo}=require('./lab');
const root=process.argv[2];
if (!root) throw Error('请指定一个不存在的输出目录');
const text=n=>fs.readFileSync(path.join(__dirname,'examples',n+'.net'),'utf8').replace(/\r\n/g,'\n');
const net=text('base'),pcb=widthDemo(false);
const renamed=pcb.replaceAll('"TX"','"DBG_TX"');
const allow='保护 J1，允许在 TX 上新增 TP1-1';
const rename='保护 J1-3，允许将 TX 改名为 DBG_TX';
const rows=[
  ['A','net',net,text('planned'),allow],
  ['B','epcb2',pcb,bridgeDemo(),'保护 J1-3，要求物理铜连通'],
  ['C','net',net,net,'保护 J1，要求物理铜连通'],
  ['D','epcb2',pcb,renamed,rename],
  ['E','net',net,text('mixed'),allow],
  ['F','epcb2',pcb,renamed.split('\n').filter(l=>!l.includes('"id":"L13"')).join('\n'),rename]
];
const digest=s=>createHash('sha256').update(s).digest('hex');
fs.mkdirSync(root);
function write(name,s){
  fs.writeFileSync(path.join(root,name),s,{flag:'wx'});
  return name;
}
const cases=rows.map(([id,ext,before,after,intent])=>({
  id,intent,beforePath:write(id+'-before.'+ext,before),afterPath:write(id+'-after.'+ext,after),
  beforeSHA256:digest(before),afterSHA256:digest(after)
}));
const manifest=JSON.stringify({schema:'pintrace.agent-cases/v1',cases},null,2)+'\n';
write('manifest.json',manifest);
console.log(JSON.stringify({file:path.join(root,'manifest.json'),sha256:digest(manifest),cases:cases.length}));
