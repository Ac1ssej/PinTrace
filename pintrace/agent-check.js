'use strict';
// Host-independent stdio acceptance runner. No client, model, network or npm required.
const {spawnSync}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const assert=require('node:assert/strict');
const {widthDemo}=require('./lab');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'pintrace-agent-'));
const fixture=name=>path.join(__dirname,'examples',name+'.net');
const cases=[
  {beforePath:fixture('base'),afterPath:fixture('planned'),intent:'保护 J1，允许新增 TP1-1=TX'},
  {beforePath:fixture('base'),afterPath:fixture('mixed'),intent:'保护 J1，允许新增 TP1-1=TX'},
  {beforePath:fixture('base'),afterPath:fixture('base'),intent:'保护 J1，要求物理铜连通'},
  {beforePath:path.join(root,'before.epcb2'),afterPath:path.join(root,'after.epcb2'),intent:'保护 J1-3，要求最小线宽 7 mil'}
];
try{
  fs.writeFileSync(cases[3].beforePath,widthDemo(false),{flag:'wx'});
  fs.writeFileSync(cases[3].afterPath,widthDemo(true),{flag:'wx'});
  const requests=[
    {id:1,method:'initialize',params:{protocolVersion:'2024-11-05',clientInfo:{name:'pintrace-agent-check',version:'1'},capabilities:{}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    ...cases.map((args,i)=>({id:i+3,method:'tools/call',params:{name:'pintrace_diff',arguments:args}}))
  ];
  const proc=spawnSync(process.execPath,[path.join(__dirname,'mcp.js')],{
    input:requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n',encoding:'utf8',timeout:20000,windowsHide:true
  });
  assert.equal(proc.status,0,proc.error?.message||proc.stderr);
  const responses=proc.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(responses.map(r=>r.id),[1,2,3,4,5,6]);
  assert.equal(responses[0].result.serverInfo.name,'pintrace');
  assert.ok(responses[1].result.tools.some(t=>t.name==='pintrace_diff'));
  const results=responses.slice(2).map(r=>{
    assert.equal(r.result.isError,false);
    const {exitCode,report}=JSON.parse(r.result.content[0].text);
    const v=report.verification;
    return {exitCode,verdict:v.verdict,accepted:v.accepted.map(a=>a.pin),swaps:v.swaps.map(s=>s.pins),
      reasons:[...v.violations,...v.indeterminate].map(x=>x.code)};
  });
  assert.deepEqual(results.map(r=>r.exitCode),[0,4,3,4]);
  assert.deepEqual(results.map(r=>r.verdict),['PASS','FAIL','INDETERMINATE','FAIL']);
  assert.deepEqual(results[0].accepted,['TP1-1']);
  assert.deepEqual(results[1].swaps,[['J1-3','J1-4']]);
  assert.deepEqual(results[2].reasons,['NO_BOARD_GEOMETRY']);
  assert.deepEqual(results[3].reasons,['TRACE_TOO_NARROW']);
  console.log(JSON.stringify({transport:'stdio',results},null,2));
}finally{
  for(const name of ['before.epcb2','after.epcb2'])fs.rmSync(path.join(root,name),{force:true});
  fs.rmdirSync(root);
}
