'use strict';
// Replay the six independent 3d295e1 holdout inputs without distributing the board.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const sha=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
const {prepare,exitCode}=require('./engine');
const digests=[
  'ad05fd2968984ff427aa78e8562d71bf0784fe61dee82768dcc2ec2065e4d865',
  '1f1783c792978e9f955ab844eb2498b3e4e616081750a4a6f15aa8d09124dafa',
  '6d0d83a4f43265c9e4a1a85ce1156dd7aab3d5c6c05c9a60c2dd21f81ba7f352',
  '6159be0ccdac63dfcd5dd27cac5e2cb7af089b1a2ebd7f0f2257705387ed8e4c',
  '2e52db45a3524f448ed2b275ce7bb0f8de858940b9c0c40452194b9afe100e96',
  'ae2b1f1d7252539acfee364697867de889fb0fbcc0c11ef4b9f172589cf88bcd'
];
function candidate(raw,n){
  const rows=raw.replace(/\r?\n$/,'').split(/\r?\n/);
  const serialize=(h,b)=>JSON.stringify(h)+'||'+JSON.stringify(b)+'|';
  const second=n>3,bridge=n%3===0;
  const suffix=bridge?(second?'float_bridge':'bridge'):'seg2';
  const h={type:'LINE',ticket:9900000+n,id:'holdout_v'+n+'_'+suffix};
  if(bridge){
    const y=second?-8480:-7885,x=second?5950:2456.5906;
    rows.push(serialize(h,{partitionId:'',groupId:0,netName:second?'':'$PR199_2',
      layerId:1,startX:x,startY:y,endX:x+50,endY:y,width:second?10:4,locked:false,zIndex:-1}));
  }else{
    const index=(second?98384:102575)-1;
    const [header,value]=rows[index].split('||'),b=JSON.parse(value.slice(0,-1));
    const y=second?-8480:-7885,halfGap=n===2?15:n===5?20:0;
    rows[index]=serialize(JSON.parse(header),{...b,endY:second?y+halfGap:y-halfGap});
    rows.push(serialize(h,{...b,startY:second?y-halfGap:y+halfGap}));
  }
  const out=rows.join('\n')+'\n';
  assert.equal(sha(out),digests[n-1],'variant '+n);
  return out;
}
function run(dir){
  const raw=fs.readFileSync(path.join(dir,'PCB.epcb2'),'utf8');
  assert.equal(sha(raw),'9abe04a1c69404883698c2c743ec58fa5d64f05d12e667b0e1381b68d831c101');
  for(let n=1;n<=6;n++){
    const review=prepare(raw,candidate(raw,n)),protect=n>3?'JFP1':'PR199';
    const strict=review({intent:'保护 '+protect+'，要求物理铜连通'});
    const d=strict.copperDiff,opens=n===2?['$PR199_2']:n===5?['POWER_LED+']:[];
    const pairs=n===3?[['$PR193_2','$PR199_2']]:n===6?[['HDD_LED+','POWER_LED+']]:[];
    assert.equal(strict.status,'same');
    assert.deepEqual(d.newlyOpened.map(o=>o.net),opens);
    assert.deepEqual(d.newShorts.map(s=>s.nets.slice().sort()),pairs);
    assert.equal(d.existingShorts.length,12);
    assert.equal(d.removedShorts.length,0);
    assert.equal(d.resolvedOpens.length,0);
    if(n===6)assert.equal(d.newShorts[0].floating,true);
    const expected=opens.length||pairs.length?5:0;
    const c=strict.copperReview;
    assert.equal(c.change,expected?'NEW_ALERTS':'NO_NEW_ALERTS');
    assert.equal(c.candidate.inspectExitCode,5);
    assert.equal(c.candidate.shorts,12+pairs.length);
    assert.equal(c.existingShorts,12);
    assert.deepEqual([exitCode(review()),exitCode(review({protect})),exitCode(strict)],[expected,expected,5]);
    console.log('V'+n,c.change,'diff',expected,'strict',exitCode(strict),'existing',c.existingShorts,JSON.stringify([...opens,...pairs]));
  }
}
if(require.main===module)run(process.argv[2]||'.local-check');
module.exports={candidate,run};
