const {test}=require('node:test');
const assert=require('node:assert/strict');
const read=name=>require('node:fs').readFileSync(__dirname+'/examples/'+name+'.net','utf8');
const {compare}=require('./engine');
const base=read('base');
test('LCEDA Pro 4.1.128 Protel2 first-line header, UTF-8 BOM and Windows line endings',()=>{
  const realFormat='\uFEFFPROTEL NETLIST 2.0\r\n[\r\nDESIGNATOR\r\nJ1\r\n]\r\n(\r\nUSB_DM \r\nJ1-5 TYPE-C 16PIN-DN2 Input   \r\n)\r\n';
  assert.equal(compare(realFormat,'(\nUSB_DM\nJ1-5\n)').status,'same');
  assert.throws(()=>compare('PROTEL NETLIST 3.0\n'+base,base),/Protel2/);
});
const net=(name,...pins)=>['(',name,...pins,')',''].join('\n');
test('same connections with different order and line endings',()=>{
  assert.equal(compare(base,read('renamed').replace('UART_TX','TX').replace(/\r?\n/g,'\r\n')).status,'same');
});
test('only names change',()=>{
  const r=compare(base,read('renamed'));
  assert.equal(r.status,'renamed');
  assert.deepEqual(r.renames,[{before:'TX',after:'UART_TX',pins:['J1-3','U1-2']}]);
  assert.equal(r.moved.length,0);
});
test('UART exchange localizes both connector pins',()=>{
  const r=compare(base,read('swap'));
  assert.equal(r.status,'changed');
  assert.equal(r.splits.length,2);
  assert.equal(r.merges.length,2);
  assert.deepEqual(r.moved.map(x=>x.pin).sort(),['J1-3','J1-4']);
});
test('merge and reverse split',()=>{
  const r=compare(base,read('merged'));
  assert.equal(r.merges.length,1);
  assert.deepEqual(r.merges[0].groups.map(x=>x.net).sort(),['3V3','GND']);
  assert.deepEqual(r.merges,compare(read('merged'),base).splits);
});
test('removed and new pins on unchanged network name',()=>{
  const r=compare(base,base.replace('J1-2','TP1-1'));
  assert.deepEqual(r.removed,[{net:'3V3',pin:'J1-2'}]);
  assert.deepEqual(r.added,[{net:'3V3',pin:'TP1-1'}]);
  assert.equal(r.status,'changed');
});
test('net names can swap without changing membership',()=>{
  const r=compare(net('A','U-1')+net('B','U-2'),net('B','U-1')+net('A','U-2'));
  assert.equal(r.renames.length,2);
  assert.equal(r.status,'renamed');
});
for (const [name,t] of Object.entries({duplicate:base+net('N','U1-4'),truncated:'(\nVCC\nR1-1',empty:'',badPin:net('X','??'),badBlock:'[\n'+base,repeat:base+net('TX','X-9')})) {
  test('reject '+name,()=>assert.throws(()=>compare(base,t),/新版/));
}
test('high fanout',()=>{
  const pins=Array.from({length:10000},(_,i)=>'R'+i+'-1');
  const t=net('GND',...pins);
  assert.equal(compare(t,net('GND',...pins.reverse())).status,'same');
});
