'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compare,exitCode}=require('./engine');
const {bridgeDemo,widthDemo}=require('./lab');
const baseline=bridgeDemo(),clean=widthDemo(false),intent='保护 J1-3，要求物理铜连通';
const line=(id,x,y,ex,ey,width=6)=>'\n'+JSON.stringify({type:'LINE',id})+'||'+
  JSON.stringify({layerId:1,startX:x,startY:y,endX:ex,endY:ey,width,netName:''})+'|';
const expanded=baseline+line('tie',194,170,232,170)+line('extra',232,212,232,128);
const net='(\nTX\nJ1-3\nU1-5\n)\n(\nRX\nJ1-4\nU1-6\n)';
const unrouted=clean.split('\n').filter(s=>!s.includes('"type":"LINE"')).join('\n');
const options=[{},{protect:'J1-3'},{intent}];
test('Truncated contact lists cannot certify an absence of changes',()=>{
  let many=clean;
  for(let i=0;i<201;i++){
    const x=1000+i*60;
    many+=line('a'+i,x,10,x+20,10).replace('"netName":""','"netName":"TX"');
    many+=line('b'+i,x+10,0,x+10,20).replace('"netName":""','"netName":"RX"');
  }
  const r=compare(many,many);
  assert.equal(r.copperReview.change,'INDETERMINATE');
  assert.ok(r.copperReview.reasons.includes('short_list_truncated'));
  assert.equal(exitCode(r),5);
  assert.equal(r.copperReview.existingShorts,null);
  const partial=compare(many,clean);
  assert.equal(partial.copperReview.removedShorts,null);
  assert.equal(exitCode(partial),3);
});
test('A connected second crossing cannot hide behind the original bridge coordinate',()=>{
  for(const opts of options){
    const r=compare(baseline,expanded,opts);
    assert.equal(exitCode(r),5);
    assert.equal(r.copperReview.change,'NEW_ALERTS');
    assert.equal(r.copperReview.candidate.shorts,1);
    assert.equal(r.copperReview.existingShorts,0);
    assert.deepEqual(r.copperDiff.newShorts[0].bridge.lines,[77,78,79]);
  }
});
test('Floating copper identity ignores order, direction, source lines and equivalent subdivision',()=>{
  const split=clean+line('lower',194,128,194,170)+line('upper',194,170,194,212);
  const reverse=split.split('\n').slice(0,-2).join('\n')+line('one',232,128,232,212)+
    line('two',232,170,194,170)+line('three',194,212,194,128);
  for(const [a,b] of [[baseline,split],[expanded,reverse]]){
    const r=compare(a,b);
    assert.equal(exitCode(r),0);
    assert.equal(r.copperReview.existingShorts,1);
    assert.equal(r.copperReview.change,'NO_NEW_ALERTS');
  }
  assert.equal(exitCode(compare(baseline,clean+line('wider',194,212,194,128,8))),5);
});
for(const [key,before] of [['missing_board_geometry',net],['one_or_both_unrouted',unrouted]]){
  test('Show candidate faults without attributing them to the revision: '+key,()=>{
    for(const after of [baseline,clean.split('\n').filter(s=>!s.includes('L13')).join('\n')]){
      for(const opts of options){
        const r=compare(before,after,opts);
        assert.equal(exitCode(r),5);
        assert.equal(r.copperReview.change,'INDETERMINATE');
        assert.ok(r.copperReview.reasons.includes(key));
        assert.equal(r.copperReview.candidate.inspectExitCode,5);
        assert.equal(r.copperReview.newShorts,null);
        assert.equal(r.copperReview.newlyOpened,null);
      }
    }
    const control=compare(before,clean);
    assert.equal(control.copperReview.candidate.inspectExitCode,0);
    assert.equal(exitCode(control),0);
  });
}
