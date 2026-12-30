'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parse,prepare,exitCode,inspectFile}=require('./engine');
const {freezeContract,verifyContract,verificationExitCode}=require('./chain');
const {arcToSegments}=require('./copper');

// Independent synthetic board with two parallel 6 mil tracks on L1, 100 mil apart.
// Pins hold the same names and positions in every case. All geometry is in mil.
const rec=(type,id,body)=>JSON.stringify({type,id})+'||'+JSON.stringify(body)+'|';
const track=(id,netName,startX,startY,endX,endY,angle=0,layerId=1)=>
  rec(angle?'ARC':'LINE',id,{layerId,startX,startY,endX,endY,width:6,netName,...(angle?{angle}:{})});
function synthetic(txY=0,rxY=100,right=1500){
  const rows=[rec('DOCHEAD','',{docType:'FOOTPRINT',uuid:'header'})];
  for(const [num,y] of [['3',txY],['4',rxY]])rows.push(rec('PAD','p'+num,
    {num,layerId:1,centerX:0,centerY:y,defaultPad:{padType:'RECT',width:12,height:12,radius:0}}));
  rows.push(rec('DOCHEAD','',{docType:'PCB',uuid:'judge'}));
  for(const [layerId,layerType] of [[1,'TOP'],[2,'BOTTOM']])
    rows.push(rec('LAYER',JSON.stringify(['LAYER',layerId]),{layerId,layerType,use:true}));
  for(const [ref,x] of [['J1',100],['J2',right]]){
    rows.push(rec('COMPONENT',ref,{x,y:0,angle:0,layerId:1}));
    for(const [key,value] of [['Designator',ref],['Footprint','header']])
      rows.push(rec('ATTR',ref+key,{parentId:ref,key,value}));
    for(const [num,padNet] of [['3','TX'],['4','RX']])
      rows.push(rec('PAD_NET',JSON.stringify(['PAD_NET',ref,num,'p'+num]),{padNet}));
  }
  rows.push(track('tx','TX',100,txY,right,txY),track('rx','RX',100,rxY,right,rxY));
  return rows.join('\n');
}
const clean=synthetic();
const board=(...tracks)=>[clean,...tracks].join('\n');
function arc(peak,split=false,layer=1){
  const rad=37.5*Math.PI/180, x=1000*Math.sin(rad),y=peak-1000*(1-Math.cos(rad));
  return split?[track('a1','',800+x,y,800,peak,37.5,layer),track('a2','',800,peak,800-x,y,37.5,layer)]
              :[track('a','',800+x,y,800-x,y,75,layer)];
}

const intent='保护 J1-3，要求物理铜连通';
const contract=freezeContract(parse(clean,'clean'),{targets:'J1-3',requireCopper:true});
function checkArc(candidate,code){
  const review=prepare(clean,candidate);
  const after=review.parsed[1],strict=review({intent}),inspect=inspectFile(after,'test');
  assert.deepEqual([exitCode(review()),exitCode(strict),inspect.exitCode,
    verificationExitCode(verifyContract(contract,after))],Array(4).fill(code));
  if(code===5){
    assert.deepEqual(inspect.copper.shorts.map(s=>s.nets),[['RX','TX']]);
    assert.ok(strict.verification.violations.some(v=>v.code==='FOREIGN_COPPER_SHORT'));
  }
}
test('The crown of a 75 degree floating arc crosses both tracks with or without a vertex',()=>{
  for(const split of [false,true]){
    checkArc(board(...arc(101,split)),5);
    checkArc(board(...arc(80,split)),0);
    checkArc(board(...arc(101,split,2)),0);
  }
});
test('Chord sagitta stays below 0.01 mil across radii and sweep directions',()=>{
  for(const radius of [1,100,1000,10000])for(const angle of [15,75,-75,195,-275]){
    const theta=angle*Math.PI/180;
    const parts=arcToSegments(radius,0,radius*Math.cos(theta),radius*Math.sin(theta),angle);
    for(const [a,b,c,d] of parts){
      assert.ok(Math.abs(Math.hypot((a+c)/2,(b+d)/2)-radius)<=0.0100001);
    }
  }
});
test('Floating arc identity survives splitting, reversal and crossing zero degrees',()=>{
  const one=board(...arc(101)),two=board(...arc(101,true));
  function side(a,b,id){
    const x=d=>800+300*Math.cos(d*Math.PI/180),y=d=>50+300*Math.sin(d*Math.PI/180);
    return track(id,'',x(a),y(a),x(b),y(b),b-a);
  }
  const wrap=board(side(-20,20,'a'));
  for(const [a,b] of [[one,two],[wrap,board(side(20,-20,'a'))],
      [wrap,board(side(-20,0,'a'),side(0,20,'b'))]]){
    const r=prepare(a,b);
    assert.equal(r().copperReview.existingShorts,1);
    assert.equal(exitCode(r()),0);
    assert.equal(exitCode(r({intent})),5);
  }
  assert.equal(exitCode(prepare(one,board(...arc(102)))()),5);
});
test('Unknown, degenerate and excessive arc sweeps cannot silently become straight lines',()=>{
  for(const angle of [null,0,360,179]){
    const x=angle===179?1e8:200;
    checkArc(board(rec('ARC','bad',{layerId:1,startX:100,startY:500,endX:x,endY:500,width:6,netName:'',angle})),3);
  }
});
const old=track('original','RX',600,-20,600,100);
const diagonal=track('additional','RX',900,-20,300,100);
function delta(a,b,expect){
  const review=prepare(a,b),plain=review(),d=plain.copperDiff;
  assert.equal(exitCode(plain),expect[1].length?5:0);
  assert.equal(exitCode(review({intent})),5);
  for(const [i,hits] of [d.existingShorts,d.newShorts,d.removedShorts].entries()){
    assert.deepEqual(hits.map(h=>[h.x,h.y]),expect[i].map(x=>[x,0]));
  }
}
test('Two intersections sharing the same endpoint average keep distinct witnesses and source lines',()=>{
  const both=board(old,diagonal);
  delta(board(old),both,[[600],[800],[]]);
  delta(board(old),board(diagonal),[[],[800],[600]]);
  const r=prepare(board(old),both)();
  assert.deepEqual(r.copperDiff.newShorts[0].lines,[clean.split('\n').length-1,clean.split('\n').length+2]);
  delta(board(old),board(old,track('close','RX',602,-20,602,100)),[[600],[602],[]]);
});
test('Splitting a named crossing or reversing an oblique bridge preserves the old alert',()=>{
  for(const y of [-4,0,4,8,40])delta(board(old),board(track('a','RX',600,-20,600,y),
    track('b','RX',600,y,600,100)),[[600],[],[]]);
  const a=board(track('a','',130,-5,147,110)),b=board(track('b','',147,110,130,-5));
  const review=prepare(a,b);
  assert.equal(exitCode(review()),0);
  assert.equal(review().copperReview.existingShorts,1);
  assert.equal(exitCode(review({intent})),5);
});
test('One continuous width contact survives multiple splits near a crossing without hiding a new branch',()=>{
  const split=board(track('a','RX',600,-20,600,-3),track('b','RX',600,4,600,-3),
    track('c','RX',600,4,600,100));
  delta(board(old),split,[[600],[],[]]);
  delta(split,board(old),[[600],[],[]]);
  delta(split,split+'\n'+track('near','RX',620,-20,620,100),[[600],[620],[]]);
});
test('A named grazing arc reports one stable contact across asymmetric subdivisions',()=>{
  const line=(id,startX,startY,endX,endY,angle)=>rec(angle?'ARC':'LINE',id,
    {layerId:1,netName:angle?'TX':'RX',width:10,startX,startY,endX,endY,angle});
  const build=(y,...tracks)=>[...synthetic(100,y,500).split('\n').slice(0,-2),line('rx',100,y,500,y),...tracks].join('\n');
  const full=line('a',100,100,500,100,-120);
  const split=[line('b',100,100,221.013831,201.542661,-40),line('c',221.013831,201.542661,500,100,-80)];
  for(const y of [224,210]){
    const r=prepare(build(y,full),build(y,...split))();
    const n=y===224?1:2;
    assert.equal(exitCode(r),0);
    assert.equal(r.copperReview.candidate.opens,0);
    assert.equal(r.copperReview.existingShorts,n);
    assert.equal(r.copperReview.removedShorts,0);
    assert.equal(r.copperReview.newShorts,0);
    if(n===1)assert.deepEqual(r.copperDiff.existingShorts.map(h=>[h.x,h.y]),[[300,219.735]]);
  }
});
