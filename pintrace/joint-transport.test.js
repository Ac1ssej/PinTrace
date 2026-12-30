'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {buildDemoScenario}=require('./joint-ui');
const record=require('./evidence/UART-loop');

test('CLI and MCP refuse to export a baseline with missing anonymous trace width',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pt-export-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const board=path.join(dir,'board.epcb2'),out=path.join(dir,'contract.json');
  const base=buildDemoScenario(record,'baseline').pcbText;
  const trace={netName:'',layerId:1,startX:800,startY:390,endX:800,endY:510};
  fs.writeFileSync(board,base+'\n{"type":"LINE","id":"gap"}||'+JSON.stringify(trace)+'|');
  const cli=spawnSync(process.execPath,[path.join(__dirname,'cli.js'),'freeze',board,'--intent',record.intent,
    '--out',out],{encoding:'utf8',windowsHide:true,timeout:20000});
  assert.equal(cli.status,2);
  assert.match(cli.stderr,/LINE.*不能冻结/);
  assert.equal(fs.existsSync(out),false);
  assert.throws(()=>require('./mcp').callTool('pintrace_freeze_contract',
    {path:board,intent:record.intent,outPath:out}),/LINE.*不能冻结/);
  assert.equal(fs.existsSync(out),false);
});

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
