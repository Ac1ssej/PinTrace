'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compare,exitCode,parse}=require('./engine');
const {freezeContract,verifyContract}=require('./chain');
const {compileIntent,contractOptions}=require('./intent');
const board=require('./lab').widthDemo(false);
const intent='保护 J1-3，要求最小线宽 7 mil';
function narrow(raw,net,width) {
  return raw.split('\n').map(l=>l.includes('"netName":"'+net+'"') ?
    l.replace('"width":7','"width":'+width) : l).join('\n');
}

test('track width check follows target, reports evidence and ignores unrelated nets',()=>{
  const next=narrow(board,'TX',6.9);
  const r=compare(board,next,{intent});
  assert.equal(r.status,'same');
  assert.equal(r.copperDiff.newlyOpened.length,0);
  assert.equal(exitCode(r),4);
  const hit=r.verification.violations.find(v=>v.code==='TRACE_TOO_NARROW');
  assert.equal(hit.actual,6.9);
  assert.equal(hit.minimum,7);
  assert.equal(hit.layer,1);
  assert.equal(hit.net,'TX');
  assert.match(next.split('\n')[hit.line-1],/"width":6\.9/);
  assert.equal(exitCode(compare(board,narrow(board,'RX',6.9),{intent})),0);
  assert.equal(exitCode(compare(board,board,{intent})),0);
});
test('valid neighbours cannot hide an incomplete protected track',()=>{
  for (const width of ['null','0','-1','"7"']) {
    const partial=board.replace('"width":7,"netName":"TX"', '"width":'+width+',"netName":"TX"');
    const r=compare(board,partial,{intent});
    assert.equal(exitCode(r),3);
    assert.deepEqual(r.copperDiff.newlyOpened,[]);
    const copper=compare(board,partial,{intent:'保护 J1-3，要求物理铜连通'});
    assert.equal(copper.verification.indeterminate[0].reason,'incomplete_track');
    const t=r.verification.indeterminate.find(v=>v.code==='INCOMPLETE_TRACK');
    assert.equal(t.net,'TX');
    assert.match(partial.split('\n')[t.line-1],/"id":"L12"/);
  }
});
test('width is explicit in the frozen contract and cannot pass on a netlist or absent tracks',()=>{
  const opts=contractOptions({intent:'protect J1-3; require min width 7 mil'});
  const frozen=freezeContract(parse(board,'board'),opts);
  assert.equal(frozen.checks.minWidthMil,7);
  const net='(\nTX\nJ1-3\nU1-5\n)';
  assert.equal(verifyContract(frozen,parse(net,'net')).verdict,'INDETERMINATE');
  const noTx=board.split('\n').filter(l=>!l.includes('"netName":"TX"')).join('\n');
  const missing=verifyContract(frozen,parse(noTx,'without tracks'));
  assert.ok(missing.indeterminate.some(x=>x.code==='NO_WIDTH_EVIDENCE'));
  assert.equal(missing.verdict,'FAIL');
  assert.ok(missing.violations.some(x=>x.code==='PHYSICAL_OPEN_CIRCUIT' && x.net==='TX'));
  for(const clause of ['0 mil','-7 mil','7 mm','7','7 mil，要求最小线宽 5 mil'])
    assert.throws(()=>compileIntent('保护 J1，要求最小线宽 '+clause));
});
