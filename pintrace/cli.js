'use strict';
const fs=require('node:fs');
const {compare}=require('./engine');
try {
  const [before,after,...args]=process.argv.slice(2);
  const options={};
  if(!after || args.length%2)throw Error('用法: node cli.js 旧版 新版 [--protect J1,U1-2] [--allow TP1-1=TX]');
  for(let i=0;i<args.length;i+=2){
    if(!['--protect','--allow'].includes(args[i]) || !args[i+1].trim() || options[args[i].slice(2)])
      throw Error('参数无效或重复 '+args[i]);
    options[args[i].slice(2)]=args[i+1];
  }
  const report=compare(fs.readFileSync(before,'utf8'),fs.readFileSync(after,'utf8'),options);
  if(args.length&&!report.guard)throw Error('保护目标不能为空');
  console.log(JSON.stringify(report,null,2));
  process.exitCode=report.guard ? (report.guard.passed?0:4) : {same:0,changed:1,renamed:3}[report.status];
} catch (e) {
  console.error(e.message);
  process.exitCode=2;
}
