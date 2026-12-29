'use strict';
// Compact reconstruction for offline review. Pad centres and route geometry are
// measured. Small square contacts replace actual footprints, masks and drills.
const UartModel=(()=>{
  const engine=typeof module==='undefined'?PinTrace:require('./engine');
  function board(stage,cut=false){
    const rows=[],components=new Map();
    function put(type,id,body){rows.push(JSON.stringify({type,id})+'||'+JSON.stringify(body)+'|');}
    for(const pad of stage.pads){
      const [ref]=pad[0].split('-');
      if(!components.has(ref))components.set(ref,[]);
      components.get(ref).push(pad);
    }
    for(const [ref,pads] of components){
      put('DOCHEAD','',{docType:'FOOTPRINT',uuid:ref});
      for(const [pin,,centerX,centerY,through] of pads){
        put('PAD',pin,{num:pin.split('-')[1],centerX,centerY,layerId:through?12:1,padAngle:0,
          defaultPad:{padType:'RECT',width:10,height:10,radius:0}});
      }
    }
    put('DOCHEAD','',{docType:'PCB'});
    for(const layerId of [1,2])put('LAYER',JSON.stringify(['LAYER',layerId]),
      {layerId,layerType:layerId===1?'TOP':'BOTTOM',layerName:layerId===1?'Top':'Bottom',use:true});
    for(const [ref,pads] of components){
      put('COMPONENT',ref,{x:0,y:0,angle:0,layerId:1});
      for(const key of ['Designator','Footprint'])put('ATTR',key+ref,{parentId:ref,key,value:ref});
      for(const [pin,padNet] of pads)put('PAD_NET',JSON.stringify(['PAD_NET',ref,pin.split('-')[1],pin]),{padNet});
    }
    routes(stage,cut).forEach(([netName,layerId,startX,startY,endX,endY,width],i)=>
      put('LINE','r'+i,{netName,layerId,startX,startY,endX,endY,width}));
    return rows.join('\n');
  }
  function routes(stage,cut){
    if(!cut)return stage.routes;
    // Remove a 120 mil span on the horizontal section toward J2, preserving both ends.
    return stage.routes.flatMap(r=>{
      const [net,l,x,y,ex,ey,w]=r;
      if(net!=='TX'||y!==ey||Math.min(x,ex)>=1240||Math.max(x,ex)<=1360)return [r];
      return [[net,l,Math.min(x,ex),y,1240,y,w],[net,l,1360,y,Math.max(x,ex),y,w]];
    });
  }
  function review(record,i,cut=false){
    const stage=record.stages[i],candidate=board(stage,cut);
    if(!cut&&(stage.drc?.state!=='passed'||stage.drc.failedItems!==0||stage.drc.totalCount!==0||
        stage.drc.types?.length!==0||stage.ratlines!==0||stage.hasMore!==false))
      throw Error('原生测量与本实验记录不符。');
    const netlist=['TX','RX'].map(net=>['(',net,...Object.keys(stage.schematic)
      .filter(pin=>stage.schematic[pin]===net),')'].join('\n')).join('\n');
    const logical=engine.compare(netlist,candidate).status;
    const diff=engine.compare(board(record.stages[0]),candidate,{intent:record.intent});
    const exit=engine.exitCode(diff);
    const {connectedNets}=diff.evidence[1].copper.summary;
    if(diff.verification.contractFingerprint!==record.contractFingerprint||
        logical!=='same'||(!cut&&(exit!==stage.exit||connectedNets!==stage.connected||
        diff.verification.verdict!==stage.verdict)))
      throw Error('复算与实机记录不一致，请核对基准及输入。');
    return {exit,logical,diff,routes:routes(stage,cut),native:cut?null:stage};
  }
  return {review,board};
})();
if(typeof module!=='undefined')module.exports=UartModel;
