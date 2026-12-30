'use strict';
// Reproduce deterministic outputs of the historical trial. No model is invoked.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
const trial=require('./evidence/client-trial.json');
const cwd=fs.realpathSync(process.argv[2]||'.');
function run(bin,args,code=0,input){
  const p=spawnSync(bin,args,{cwd,input,encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:8*1024*1024});
  assert.equal(p.status,code,p.error?.message||p.stderr||args[0]);
  return p.stdout;
}
assert.equal(run('git',['rev-parse','HEAD']).trim(),trial.commit,'请提供指定提交的独立工作区');
assert.equal(run('git',['status','--porcelain','--','pintrace']).trim(),'','请使用干净的源码');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pintrace-trial-')),dir=path.join(tmp,'cases');
try{
  run(process.execPath,['pintrace/agent-cases.js',dir]);
  const manifest=fs.readFileSync(path.join(dir,'manifest.json'));
  assert.equal(hash(manifest),trial.manifestSHA256);
  const {cases}=JSON.parse(manifest);
  assert.equal(cases.length,trial.cases.length);
  const requests=[
    {id:1,method:'initialize',params:{protocolVersion:'2024-11-05',clientInfo:{name:'trial-check',version:'1'},capabilities:{}}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'}
  ];
  const reports=cases.map((item,i)=>{
    const expected=trial.cases[i],{id,intent}=item;
    assert.equal(id,expected.id);
    const file=side=>{
      const p=path.join(dir,item[side+'Path']);
      assert.equal(hash(fs.readFileSync(p)),item[side+'SHA256']);
      return p;
    };
    const beforePath=file('before'),afterPath=file('after');
    requests.push({id:i+3,method:'tools/call',params:{name:'pintrace_diff',arguments:{beforePath,afterPath,intent}}});
    const report=JSON.parse(run(process.execPath,['pintrace/cli.js','diff',beforePath,afterPath,'--intent',intent],expected.exitCode));
    assert.equal(hash(JSON.stringify(report)),expected.reportSHA256,id);
    assert.equal(report.verification.verdict,expected.verdict);
    return report;
  });
  const input=requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n';
  const replies=run(process.execPath,['pintrace/mcp.js'],0,input).trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(replies.map(r=>r.id),[1,2,...cases.map((_,i)=>i+3)]);
  reports.forEach((cli,i)=>{
    const {result}=replies[i+2],expected=trial.cases[i];
    assert.equal(result.isError,false);
    const rpc=JSON.parse(result.content[0].text);
    assert.equal(rpc.exitCode,expected.exitCode);
    assert.deepEqual(cli,rpc.report);
    console.log(expected.id,expected.exitCode,expected.verdict,'CLI = MCP = recorded report');
  });
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
