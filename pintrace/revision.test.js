'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compare,exitCode,inspectFile,parse}=require('./engine');
const {widthDemo,bridgeDemo,revisionDemo}=require('./lab');
const {callTool}=require('./mcp');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const intent='保护 J1-3，要求物理铜连通';
const baseline=bridgeDemo(),clean=widthDemo(false);
for(const [mode,shorts,opens] of [['split',0,0],['cut',0,1],['bridge',1,0]]){
  test('Compare changes separately from full-board alerts: '+mode,()=>{
    const next=revisionDemo(mode);
    const plain=compare(baseline,next),strict=compare(baseline,next,{intent});
    assert.deepEqual(plain.copperReview,strict.copperReview);
    const r=strict.copperReview;
    assert.equal(r.change,mode==='split'?'NO_NEW_ALERTS':'NEW_ALERTS');
    assert.equal(r.existingShorts,1);
    assert.equal(r.newShorts,shorts);
    assert.equal(r.newlyOpened,opens);
    assert.equal(r.candidate.shorts,1+shorts);
    assert.equal(r.candidate.inspectExitCode,inspectFile(parse(next,'next'),'next').exitCode);
    assert.equal(r.candidate.inspectExitCode,5);
    assert.equal(exitCode(plain),mode==='split'?0:5);
    assert.equal(exitCode(strict),5);
    assert.equal(strict.verification.verdict,'FAIL');
  });
}
test('Moving a contact is a removal and an addition even when counts match',()=>{
  const moved=baseline.replaceAll('"startX":194','"startX":232').replaceAll('"endX":194','"endX":232');
  const r=compare(baseline,moved).copperReview;
  assert.deepEqual([r.existingShorts,r.newShorts,r.removedShorts,r.candidate.shorts],[0,1,1,1]);
  assert.equal(r.change,'NEW_ALERTS');
  const repaired=compare(baseline,clean,{intent});
  assert.equal(repaired.copperReview.removedShorts,1);
  assert.equal(repaired.copperReview.candidate.inspectExitCode,0);
  assert.equal(exitCode(repaired),0);
});
test('Incomplete evidence on either side cannot yield NO_NEW_ALERTS',()=>{
  const grid=clean+'\n'+JSON.stringify({type:'FILL',id:'unknown'})+'||'+
    JSON.stringify({layerId:1,fillStyle:'GRID',netName:'TX'})+'|';
  for(const [a,b] of [[grid,clean],[clean,grid],[grid,grid]]){
    assert.equal(compare(a,b).copperReview.change,'INDETERMINATE');
  }
  const unrouted=clean.split('\n').filter(l=>!l.includes('"type":"LINE"')).join('\n');
  const c=compare(clean,unrouted).copperReview;
  assert.equal(c.change,'INDETERMINATE');
  assert.equal(c.newShorts,null);
  assert.equal(c.candidate.inspectExitCode,3);
  assert.equal(compare('(\nA\nJ1-1\n)','(\nA\nJ1-1\n)').copperReview,undefined);
});
test('MCP carries the same split verdict and full-board status as CLI JSON',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pintrace-delta-'));
  const beforePath=path.join(dir,'a.epcb2'),afterPath=path.join(dir,'b.epcb2');
  try{
    fs.writeFileSync(beforePath,baseline);
    fs.writeFileSync(afterPath,revisionDemo('split'));
    for(const opts of [{},{intent}]){
      const m=callTool('pintrace_diff',{beforePath,afterPath,...opts});
      const cli=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'cli.js'),
        'diff',beforePath,afterPath,...(opts.intent?['--intent',intent]:[])],{encoding:'utf8',timeout:15000,windowsHide:true});
      assert.equal(cli.status,opts.intent?5:0);
      assert.equal(m.exitCode,cli.status);
      assert.deepEqual(m.report.copperReview,JSON.parse(cli.stdout).copperReview);
      assert.equal(m.report.copperReview.candidate.inspectExitCode,5);
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
