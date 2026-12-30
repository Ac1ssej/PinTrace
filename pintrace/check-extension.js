'use strict';
// Smoke test the actual unpacked .eext in a browser-like JS context.
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm');
const assert=require('node:assert/strict');
const dir=path.resolve(process.argv[2]);
const manifest=JSON.parse(fs.readFileSync(path.join(dir,'extension.json'),'utf8'));
assert.match(manifest.uuid,/^[a-f0-9]{32}$/);
const dialogs=[];
const context={Blob,eda:{sys_FileSystem:{openReadFileDialog:async()=>undefined},
  sys_Dialog:{showInformationMessage:content=>dialogs.push(content)}}};
vm.runInNewContext(fs.readFileSync(path.join(dir,manifest.entry+'.js'),'utf8'),context);
const api=context.edaEsbuildExportName;
async function smoke(){
  for(const area of ['sch','pcb']){
    const items=manifest.headerMenus[area].flatMap(menu=>menu.menuItems);
    assert.deepEqual(items.map(item=>item.registerFn),['freezeBaseline','freezeFromText','reviewBoard','exportReport']);
    for(const item of items)assert.equal(typeof api[item.registerFn],'function');
  }
  await api.freezeFromText();
  await api.reviewBoard();
  await api.exportReport();
  assert.deepEqual(dialogs,[]);
  console.log('Menu exports and cancellation passed');
}
smoke().catch(e=>{console.error(e);process.exitCode=1;});
