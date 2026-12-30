'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {buildDemoScenario}=require('./joint-ui');
const record=require('./evidence/UART-loop');

test('joint CLI and MCP stdio agree on complete reports and reject invalid input',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'joint-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function save(name,value){
    const file=path.join(dir,name);
    fs.writeFileSync(file,value);
    return file;
  }
  const run=(file,args,input)=>spawnSync(process.execPath,[path.join(__dirname,file),...args],
    {input,encoding:'utf8',windowsHide:true,timeout:20000});
  for(const [key,cut,code] of [['planned',false,0],['swapped',false,4],['drift',false,4],
    ['planned',true,5],['baseline',false,3],['invalid',false,2]]){
    const data=buildDemoScenario(record,key==='invalid'?'planned':key,cut);
    const board=code===3?data.pcbText.split('\n').filter(row=>!row.includes('"type":"LINE"')).join('\n'):data.pcbText;
    const args={contractPath:save('contract.json',code===2?'{}':data.contractText),
      schematicPath:save('current.net',data.schematicText),boardPath:save('current.epcb2',board)};
    const cli=run('cli.js',['joint',...Object.values(args)]);
    assert.equal(cli.status,code,cli.error?.message||cli.stderr||key);
    const rpc=run('mcp.js',[],JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,
      params:{name:'pintrace_joint_review',arguments:args}})+'\n');
    assert.equal(rpc.status,0,rpc.stderr);
    const result=JSON.parse(rpc.stdout).result;
    assert.equal(result.isError,code===2);
    if(code===2)continue;
    const report=JSON.parse(cli.stdout);
    assert.equal(report.exitCode,code);
    assert.equal(report.contractFingerprint,record.contractFingerprint);
    assert.deepEqual(JSON.parse(result.content[0].text),report);
  }
});
