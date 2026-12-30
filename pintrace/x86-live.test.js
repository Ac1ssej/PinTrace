'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateStep,checkNets}=require('./x86-live');
const {parse}=require('./engine');

test('LED nets require both original peer sets despite unrelated schematic differences',()=>{
  const nets='(\nHDD_LED+\nJFP1-1\nR426-1\n)\n(\nPOWER_LED+\nJFP1-2\nR428-1\n)\n';
  const sch=parse(nets+'(\nGND\nMH1-5\nMH1-6\n)');
  const comparison=checkNets(sch,parse(nets+'(\nAGND\nMH1-6\n)'));
  assert.equal(comparison.schematicOnly,1);
  assert.equal(comparison.nameDifferences,1);
  assert.throws(()=>checkNets(sch,parse(nets.replace('R428-1','R428-2'))));
  assert.throws(()=>checkNets(parse(nets.replace('R426-1','R426-1\nJFP1-3')),sch));
});

// Synthetic ledger. The separate replay command reads the actual saved boards.
function step(i){
  const cut=i===2;
  const lines=j=>[['HDD_LED+',6000,-8400,6000,-8609.0754,j>0?11:10],
    ['POWER_LED+',5950,-8400,5950,j===2?-8500:-8556.9246,10]];
  return [i,{before:lines(i-1),after:lines(i),rats:[0,Number(cut)]},{
    status:'same',guard:{passed:true},evidence:[null,{conflicts:[]}],
    copperDiff:{comparable:true,newShorts:[],newlyOpened:cut?[{net:'POWER_LED+'}]:[]},
    copperReview:{change:cut?'NEW_ALERTS':'NO_NEW_ALERTS',existingShorts:11,
      newShorts:0,removedShorts:0,reasons:[],candidate:{inspectExitCode:5,
        shorts:11,opens:Number(cut),padConflicts:0,unsupported:0,indeterminate:0}}
  }];
}

test('native LED experiment separates the existing board failures from the new cut',()=>{
  assert.deepEqual([0,1,2,3].map(i=>{
    const s=validateStep(...step(i));
    return [s.incrementalCode,s.boardCode];
  }),[[0,5],[0,5],[5,5],[0,5]]);
});
test('LED experiment rejects inconsistent native data, stale faults and a repair losing the ECO',()=>{
  for(const change of [
    (s,r)=>s.rats.reverse(),(s,r)=>s.before[1][4]=-8500,
    (s,r)=>r.copperDiff.newlyOpened[0].net='HDD_LED+',
    (s,r)=>r.copperReview.reasons.push('candidate_unsupported'),
    (s,r)=>r.copperReview.existingShorts--,(s,r)=>r.copperReview.candidate.inspectExitCode=0
  ]){
    const [i,s,r]=step(2);
    change(s,r);
    assert.throws(()=>validateStep(i,s,r));
  }
  const [i,s,r]=step(3);
  s.after[0][5]=10;
  assert.throws(()=>validateStep(i,s,r));
});
