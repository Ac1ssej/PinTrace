'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compare}=require('./engine');
const sample=n=>require('node:fs').readFileSync(__dirname+'/examples/'+n+'.net','utf8');
const a=sample('base');
const rules={protect:'J1',allow:'TP1-1=TX'};
test('approved new test point without other changes passes protected review',()=>{
  const r=compare(a,sample('planned'),rules);
  assert.equal(r.guard.passed,true);
  assert.equal(r.status,'changed');
  assert.deepEqual(r.guard.accepted,[{pin:'TP1-1',net:'TX'}]);
  assert.equal(r.guard.count,4);
});
test('an approved addition cannot conceal an unexpected swap',()=>{
  const g=compare(a,sample('mixed'),rules).guard;
  assert.equal(g.passed,false);
  assert.equal(g.accepted.length,1);
  assert.deepEqual(g.violations.map(v=>v.lost),[['J1-3'],['J1-4']]);
});
test('wrong net for allowed addition still violates a locked network',()=>{
  const g=compare(a,sample('planned'),{protect:'J1',allow:'TP1-1=RX'}).guard;
  assert.deepEqual(g.violations[0].unexpected,['TP1-1']);
  assert.equal(g.accepted.length,0);
});
test('a peer can change while the locked pin keeps its name',()=>{
  const g=compare(a,a.replace('U1-2','U1-9'),{protect:'J1-3'}).guard;
  assert.deepEqual(g.violations,[{anchors:['J1-3'],net:'TX',lost:['U1-2'],unexpected:['U1-9']}]);
});
test('guard covers renames and removals',()=>{
  assert.equal(compare(a,sample('renamed'),rules).guard.passed,false);
  assert.equal(compare(a,a.replace('J1-2','TP2-1'),rules).guard.passed,false);
});
test('guard ignores unrelated edits without suppressing their general diff',()=>{
  const r=compare(a,sample('swap'),{protect:'J1-1，J1-2'});
  assert.equal(r.guard.passed,true);
  assert.equal(r.moved.length,2);
});
test('no lock spelling mistakes or ambiguous exceptions silently pass',()=>{
  for(const o of [{protect:'JA'},{...rules,allow:'J1-3=TX'},{...rules,allow:'xxx'},{...rules,allow:'TP1-1=TX,TP1-1=RX'},{allow:'TP1-1=TX'}])
    assert.throws(()=>compare(a,a,o));
});
