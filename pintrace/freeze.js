'use strict';
const {freezeContract}=require('./chain');
const {contractOptions}=require('./intent');

// CLI and MCP can export a logical contract without an associated schematic.
// Do not publish an incomplete track or via as an accepted baseline. Keep
// in-memory comparison available so users can still diagnose such boards.
module.exports=function freezeForExport(parsed,options){
  const invalid=parsed.layout?.incompleteTracks?.[0]||
    parsed.layout?.copper?.unsupported?.find(item=>item.reason==='invalid_layer'||['LINE','ARC','VIA'].includes(item.type));
  if(invalid)throw Error('基准第 '+invalid.line+' 行 '+invalid.type+' 几何信息不完整或无法建模，不能冻结');
  return freezeContract(parsed,contractOptions(options));
};
