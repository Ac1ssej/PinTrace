'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateNative,withSession,sandbox}=require('./live-loop');
const path=require('node:path');
test('do not present a partial native report as a pass',()=>{
  const live={drc:{state:'passed',totalCount:0,failedItems:0,types:[]},ratlines:0,hasMore:false};
  validateNative(live);
  for(const bad of [{failedItems:1},{state:'incomplete'},{totalCount:1},{types:['unexpected']}]){
    assert.throws(()=>validateNative({...live,drc:{...live.drc,...bad}}));
  }
  assert.throws(()=>validateNative({...live,hasMore:true}));
});
test('live loop confines all writes to a new, independent sample copy',()=>{
  assert.throws(()=>sandbox(__dirname,path.join(__dirname,'inside')), /源工程之外/);
});
test('a failed measurement closes only the newly opened headless session',()=>{
  const calls=[];
  const cli=(_,command,...args)=>{
    calls.push([command,...args]);
    if(command==='session')return args[0]==='list'?[{sessionId:'other'}]:{status:'closed'};
    if(command==='open')return {sessionId:'local',headless:true};
    return {tab:'dd88ba56c6a8406e84b9fe4562b25cde@test',version:'mock'};
  };
  assert.throws(()=>withSession('eda','sample',()=>{ throw Error('incomplete DRC'); },cli),/incomplete DRC/);
  assert.deepEqual(calls.at(-1),['session','close','--session','local','--destroy']);
});
test('a reused session never receives an editor invocation or close command',()=>{
  const calls=[];
  assert.throws(()=>withSession('eda','sample',()=>{},(_,cmd)=>{
    calls.push(cmd);
    return cmd==='open'?{sessionId:'user',headless:true}:[{sessionId:'user'}];
  }),/独立会话/);
  assert.deepEqual(calls,['session','open']);
});
