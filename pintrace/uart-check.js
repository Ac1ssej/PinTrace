'use strict';
// Compare whole CLI and MCP verification reports on the same saved boards.
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict'),path=require('node:path');
const {verificationExitCode}=require('./chain');
const {replay}=require('./uart-live');
function check(root){
  const record=replay(root);
  const rows=compareReports(root,record);
  const options={encoding:'utf8',windowsHide:true,timeout:20000};
  const cases=record.stages.map(stage=>[stage.key,stage.key,stage.exit]);
  cases.push(['planned','baseline',4],['swapped','planned',4]);
  const requests=cases.map(([sch,pcb],i)=>({
    jsonrpc:'2.0',method:'tools/call',id:i+1,params:{name:'pintrace_joint_review',arguments:{
      contractPath:path.resolve(root,'contract.json'),schematicPath:path.resolve(root,sch+'.net'),
      boardPath:path.resolve(root,pcb,'pcb/PCB2.epcb2')
    }}
  }));
  const rpc=spawnSync(process.execPath,[path.join(__dirname,'mcp.js')],{...options,
    input:requests.map(r=>JSON.stringify(r)).join('\n')+'\n'});
  assert.equal(rpc.status,0,rpc.error?.message||rpc.stderr);
  const responses=rpc.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(responses.length,requests.length);
  for(const [i,req] of requests.entries()){
    const [sch,pcb,exit]=cases[i];
    const cli=spawnSync(process.execPath,[path.join(__dirname,'cli.js'),'joint',
      ...Object.values(req.params.arguments)],options);
    assert.equal(cli.status,exit,cli.error?.message||cli.stderr);
    const report=JSON.parse(cli.stdout);
    assert.equal(responses[i].id,req.id);
    assert.equal(responses[i].result.isError,false);
    assert.deepEqual(JSON.parse(responses[i].result.content[0].text),report);
    assert.equal(report.contractFingerprint,record.contractFingerprint);
    assert.equal(report.exitCode,exit);
    assert.equal(report.summary.logicalAligned,sch===pcb);
    rows.push({key:'joint '+sch+'/'+pcb,cli:exit,mcpVerdict:report.verdict,identical:true});
  }
  return rows;
}
function compareReports(root,record){
  const contractPath=path.resolve(root,'contract.json');
  const cases=record.stages.map(s=>({contractPath,candidatePath:path.resolve(root,s.key,'pcb/PCB2.epcb2')}));
  const requests=[
    {id:1,method:'initialize',params:{protocolVersion:'2024-11-05',clientInfo:{name:'uart-check',version:'1'},capabilities:{}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    ...cases.map((args,i)=>({id:i+3,method:'tools/call',params:{name:'pintrace_verify_contract',arguments:args}}))
  ];
  const options={encoding:'utf8',windowsHide:true,timeout:20000};
  const rpc=spawnSync(process.execPath,[path.join(__dirname,'mcp.js')],{...options,
    input:requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n'});
  assert.equal(rpc.status,0,rpc.error?.message||rpc.stderr);
  const responses=rpc.stdout.trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(responses.map(r=>r.id),[1,2,3,4,5,6]);
  assert.ok(responses[1].result.tools.some(t=>t.name==='pintrace_verify_contract'));
  return cases.map(({candidatePath},i)=>{
    const stage=record.stages[i];
    const cli=spawnSync(process.execPath,[path.join(__dirname,'cli.js'),'verify',contractPath,candidatePath],options);
    assert.equal(cli.status,stage.exit,cli.error?.message||cli.stderr);
    const result=responses[i+2].result;
    assert.equal(result.isError,false);
    const v=JSON.parse(result.content[0].text);
    assert.deepEqual(v,JSON.parse(cli.stdout));
    assert.equal(v.contractFingerprint,record.contractFingerprint);
    assert.equal(v.verdict,stage.verdict);
    assert.deepEqual(v.swaps,stage.swaps);
    assert.deepEqual(v.accepted,stage.accepted);
    assert.equal(verificationExitCode(v),cli.status);
    return {key:stage.key,cli:cli.status,mcpVerdict:v.verdict,identical:true};
  });
}
if(require.main===module)console.log(JSON.stringify(check(process.argv[2]),null,2));
module.exports={check,compareReports};
