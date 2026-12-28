const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const capture=require('./capture');
const example=fs.readFileSync(path.join(__dirname,'examples','base.net'),'utf8');
const invoke=()=>JSON.stringify({ok:true,value:{net:example}});
const temp=t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pintrace-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return path.join(dir,'原理图 A.net');
};
test('mock CLI returns a parsed snapshot and cannot overwrite a previous export',t=>{
  const file=temp(t);
  const stats=capture('fake binary','12',file,(bin,args)=>{
    assert.equal(bin,'fake binary');
    assert.deepEqual(args.slice(0,4),['invoke','--session','12','--code-file']);
    assert.ok(fs.existsSync(args[4]));
    return invoke();
  });
  assert.equal(stats.pins,10);
  assert.equal(stats.nets,4);
  assert.throws(()=>capture('fake','1',file,invoke),/EEXIST/);
  assert.equal(fs.readFileSync(file,'utf8'),example);
});
test('invalid responses do not write a file',t=>{
  const file=temp(t);
  for (const raw of ['error','{"ok":false}','{"ok":true,"value":{"net":"truncated"}}'])
    assert.throws(()=>capture('fake','1',file,()=>raw));
  assert.ok(!fs.existsSync(file));
});
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const snippet=new AsyncFunction('eda',fs.readFileSync(path.join(__dirname,'export.js'),'utf8'));
test('mock editor waits for consistent schematic then requests Protel2',async()=>{
  const log=[];
  const eda={
    sch_Document:{waitForAllDocsConsistent:async()=>{log.push('wait');return {ok:true}}},
    sch_ManufactureData:{getNetlistFile:async(name,fmt)=>{log.push(fmt);return {text:async()=>example}}}
  };
  assert.deepEqual(await snippet(eda),{net:example});
  assert.deepEqual(log,['wait','Protel2']);
});
test('inactive editor rejected',async()=>{
  await assert.rejects(snippet({sch_Document:{waitForAllDocsConsistent:async()=>({ok:false})}}),/原理图/);
});
