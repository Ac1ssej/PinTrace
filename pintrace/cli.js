'use strict';
const fs=require('node:fs');
const {compare}=require('./engine');
try {
  if (process.argv.length!==4) throw Error('用法: node cli.js base.net next.net');
  const report=compare(...process.argv.slice(2).map(p=>fs.readFileSync(p,'utf8')));
  console.log(JSON.stringify(report,null,2));
  process.exitCode={same:0,changed:1,renamed:3}[report.status];
} catch (e) {
  console.error(e.message);
  process.exitCode=2;
}
