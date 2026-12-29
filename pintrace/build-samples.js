const fs=require('node:fs');
const samples={};
for (const n of ['base','merged','renamed','swap','planned','mixed']) {
  samples[n]=fs.readFileSync(__dirname+'/examples/'+n+'.net','utf8').replace(/\r\n/g,'\n');
}
fs.writeFileSync(__dirname+'/samples.js','const samples='+JSON.stringify(samples,null,2)+';\n');
