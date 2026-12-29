'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path'), os = require('node:os'), fs = require('node:fs');
const {parse,compare,exitCode} = require('./engine');
const {compileIntent,contractOptions} = require('./intent');
const {freezeContract,verifyContract} = require('./chain');
const fixtures = require('./examples/review.json');

function cli(...args) {
  return spawnSync(process.execPath,[path.join(__dirname,'cli.js'),...args], {encoding:'utf8',windowsHide:true});
}
for (const f of fixtures) test('CLI & MCP check both edits against one frozen rule: '+f.name, t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pt-review-'));
  const file=key=>path.join(root,key+'.net');
  const contractPath=path.join(root,'rule.json');
  t.after(()=>{
    for(const key of ['before','after','control']) fs.rmSync(file(key),{force:true});
    fs.rmSync(contractPath,{force:true});
    fs.rmdirSync(root);
  });
  for(const key of ['before','after','control']) fs.writeFileSync(file(key),f[key],{flag:'wx'});
  const freeze=cli('freeze',file('before'),'--intent',f.intent,'--out',contractPath);
  assert.equal(freeze.status,0,freeze.stderr);
  const requests=[
    {id:1,method:'initialize',params:{protocolVersion:'2024-11-05',clientInfo:{name:'review',version:'1'},capabilities:{}}},
    {method:'notifications/initialized'}
  ];
  const call=(name,args)=>requests.push({id:requests.length,method:'tools/call',params:{name,arguments:args}});
  for(const [key,expected] of [['after',4],['control',0]]) {
    const diff=cli('diff',file('before'),file(key),'--intent',f.intent);
    const verified=cli('verify',contractPath,file(key));
    assert.equal(diff.status,expected,diff.stderr);
    assert.equal(verified.status,expected,verified.stderr);
    const result=JSON.parse(verified.stdout);
    assert.deepEqual(JSON.parse(diff.stdout).verification,result);
    if(expected) assert.ok(result.violations.some(v=>v.code===f.reason));
    call('pintrace_diff',{beforePath:file('before'),afterPath:file(key),intent:f.intent});
    call('pintrace_verify_contract',{contractPath,candidatePath:file(key)});
  }
  const proc=spawnSync(process.execPath,[path.join(__dirname,'mcp.js')],{
    input:requests.map(r=>JSON.stringify({jsonrpc:'2.0',...r})).join('\n')+'\n',
    encoding:'utf8',windowsHide:true,timeout:20000
  });
  assert.equal(proc.status,0,proc.stderr);
  const responses=proc.stdout.trim().split('\n').map(JSON.parse);
  assert.deepEqual(responses.map(r=>r.id),[1,2,3,4,5]);
  const results=responses.slice(1).map(r=>{
    assert.equal(r.result.isError,false);
    return JSON.parse(r.result.content[0].text);
  });
  for(const [i,expected] of [[0,4],[2,0]]) {
    assert.equal(results[i].exitCode,expected);
    assert.deepEqual(results[i].report.verification,results[i+1]);
  }
});
test('literal signs, target collisions and a named net missing from the base',()=>{
  assert.deepEqual(compileIntent('保护网络 +5V、5V、D+、D-、-12V').targets,['+5V','5V','D+','D-','-12V']);
  assert.throws(()=>compileIntent('保护 J1+J2'));
  const base=fixtures[0].before;
  assert.throws(()=>compare(base,base,{intent:'保护网络 J1'}),/指定网络/);
  const clash=base.replace('GND','J1');
  assert.throws(()=>compare(clash,clash,{intent:'保护 J1'}),/同时匹配/);
});
test('a testpoint may be absent, but plain guard also rejects an unapproved destination',()=>{
  const f=fixtures[3];
  assert.equal(exitCode(compare(f.before,f.before,{intent:f.intent})),0);
  assert.equal(exitCode(compare(f.before,f.after,{protect:'J1-3',allow:'TP1-1=TX'})),4);
});
test('ambiguous 12d8bfc net and series snapshots require a new freeze from the original input',()=>{
  // Reconstruct the recorded prior shapes and use their historical fingerprints.
  const power=parse(fixtures[0].before,'power');
  const oldPower=freezeContract(power,{targets:'5V'});
  delete oldPower.literalNetTargets;
  oldPower.fingerprint='db351acd';
  assert.throws(()=>verifyContract(oldPower,power),/原始符号/);
  const base=parse(fixtures[1].before,'series');
  const oldPath=freezeContract(base,{targets:'J1'});
  delete oldPath.pins[0].chains[0].steps;
  oldPath.fingerprint='330bc379';
  assert.throws(()=>verifyContract(oldPath,base),/串联引脚/);
});
test('removing an anchor cannot hide a downstream polarity reversal',()=>{
  const f=fixtures[1];
  const contract=freezeContract(parse(f.before,'base'),contractOptions({intent:'保护 J1，允许移除 J1-1'}));
  const check=s=>verifyContract(contract,parse(s.replace('J1-1\n',''),'candidate'));
  assert.equal(check(f.before).verdict,'PASS');
  assert.equal(check(f.after).violations[0].code,'SIGNAL_CHAIN_RETARGETED');
  assert.equal(check(f.after).violations[0].retargeted[0].steps[1].entry,'D1-2');
});
