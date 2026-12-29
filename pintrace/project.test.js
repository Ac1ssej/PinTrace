'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const run=require('./project');
function setup(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pintrace project '));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const args=['eda',...['p.eprj3','s.esch2','b.epcb2','out.net'].map(n=>path.join(tmp,n)),'J1'];
  fs.writeFileSync(args[1],'{}');
  fs.writeFileSync(args[2],'{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"page"}|');
  fs.writeFileSync(args[3],'(\nTX\nJ1-1\n)\n');
  const calls=[];
  function cli(_,cmd,...a){
    calls.push([cmd,...a]);
    if(cmd==='open')return {sessionId:'ours',headless:true};
    if(cmd==='session')return a[0]==='list'?[{sessionId:'user'}]:{status:'closed'};
    return {version:'4.1.128',tab:'page@test'};
  }
  return {args,calls,cli};
}
test('project command closes its own session after a capture error',t=>{
  const {args,calls,cli}=setup(t);
  assert.throws(()=>run(...args,cli,()=>{throw Error('capture failed')}),/capture failed/);
  assert.deepEqual(calls.at(-1),['session','close','--session','ours','--destroy']);
});
test('project command refuses to change the current user session',t=>{
  const {args}=setup(t);
  const calls=[];
  assert.throws(()=>run(...args,(_,cmd)=>{
    calls.push(cmd);return [{sessionId:'user',path:args[1]}];
  }),/已经打开/);
  assert.deepEqual(calls,['session']);
});
test('project command retains the verification result',t=>{
  const {args,cli}=setup(t);
  const r=run(...args,cli,()=>fs.copyFileSync(args[3],args[4]));
  assert.ok(r.sessionClosed && r.guard.passed);
  assert.equal(r.status,'same');
  assert.throws(()=>run(...args,cli),/已存在/);
});
