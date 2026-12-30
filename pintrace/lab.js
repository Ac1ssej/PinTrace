'use strict';
// Minimal, invented records to exercise the same document parser as an imported board.
function teachingBoard(swap){
  const rows=[];
  const row=(type,id,body)=>rows.push(JSON.stringify({type,id})+'||'+JSON.stringify(body)+'|');
  const doc=(docType,uuid)=>row('DOCHEAD','',{docType,uuid});
  const header=[['1',0,120],['2',0,40],['3',0,-40],['4',0,-120]];
  const mcu=[];
  for(let i=0;i<8;i++)mcu.push([String(i+1),-115,140-i*40],[String(i+9),115,-140+i*40]);
  const passive=[['1',-27,0],['2',27,0]];
  for(const [id,pads] of [['header',header],['mcu',mcu],['passive',passive]]){
    doc('FOOTPRINT',id);
    for(const [num,centerX,centerY] of pads)row('PAD','p'+num,{num,centerX,centerY});
  }
  doc('PCB','demo');
  row('POLY','frame',{layerId:11,path:['R',0,500,1020,500,0,15]});
  const pins=new Map();
  function place(ref,x,y,foot,pads,nets){
    row('COMPONENT',ref,{x,y,angle:0,layerId:1});
    row('ATTR',ref+'d',{parentId:ref,key:'Designator',value:ref});
    row('ATTR',ref+'f',{parentId:ref,key:'Footprint',value:foot});
    for(const [n,dx,dy] of pads){
      const net=nets[+n-1]||'';
      pins.set(ref+'-'+n,[x+dx,y+dy,net]);
      const padNet=swap && ref==='J1' && ['3','4'].includes(n)?(n==='3'?'RX':'TX'):net;
      row('PAD_NET',JSON.stringify(['PAD_NET',ref,n,'p'+n]),{padNet});
    }
  }
  place('J1',75,250,'header',header,['GND','3V3','TX','RX']);
  place('J2',945,250,'header',header,['GND','3V3','D0','D1']);
  place('U1',510,250,'mcu',mcu,['GND','3V3','SCL','SDA','TX','RX','BOOT','RST','D1','D0','AD0','AD1','PWM','INT','3V3','GND']);
  for(const [ref,x,y,a,b] of [['C1',245,420,'GND','3V3'],['C2',775,420,'3V3','GND'],
    ['R1',225,65,'BOOT','GND'],['R2',330,65,'RST','3V3'],['R3',690,65,'D1','GND'],['R4',795,65,'D0','3V3'],
    ['R5',225,310,'SCL','3V3'],['R6',225,260,'SDA','3V3'],['R7',795,310,'PWM','3V3'],['R8',795,260,'AD1','GND']])
    place(ref,x,y,'passive',passive,[a,b]);
  let index=0;
  function route(src,dst,via=[]){
    const a=pins.get(src),b=pins.get(dst);
    if(a[2]!==b[2])throw Error('示例连线错误 '+src+' '+dst);
    let [startX,startY]=a;
    for(const [endX,endY] of [...via,b]){
      row('LINE','L'+index++,{startX,startY,endX,endY,layerId:1,width:7,netName:a[2]});
      startX=endX;startY=endY;
    }
  }
  route('J1-1','C1-1',[[168,370]]);route('C1-1','U1-1',[[248,450],[335,450]]);
  route('J1-2','C1-2',[[120,290],[192,362],[262,362],[272,372]]);
  route('C1-2','U1-2',[[342,350]]);
  route('J1-3','U1-5',[[269,210],[289,230]]);
  route('J1-4','U1-6',[[272,130],[332,190]]);
  route('R5-1','U1-3',[[178,310],[178,338],[296,338],[324,310]]);
  route('R6-1','U1-4',[[178,260],[178,235],[282,235],[317,270]]);
  route('R1-1','U1-7',[[176,65],[176,102],[347,102]]);
  route('R2-1','U1-8',[[303,84],[329,110]]);
  route('J2-1','C2-2',[[852,370]]);route('C2-2','U1-16',[[772,450],[685,450]]);
  route('J2-2','C2-1',[[909,290],[835,364],[804,364]]);
  route('C2-1','U1-15',[[678,350]]);
  route('J2-3','U1-10',[[756,210],[696,150]]);
  route('J2-4','U1-9',[[717,130],[697,110]]);
  route('R3-1','U1-9',[[625,65]]);
  route('R4-1','U1-10',[[758,55],[722,55],[707,70],[707,91],[682,91],[662,111],[662,150]]);
  route('R7-1','U1-13',[[728,270]]);
  route('R8-1','U1-12',[[738,230]]);
  return rows.join('\n');
}
// Delete one track only. Leave every PAD_NET and both pad-centre endpoints intact.
function breakTrace(board, real) {
  const lines = board.split('\n');
  const index = lines.findIndex(line => {
    if (!line.includes('"type":"LINE"')) return false;
    return real ? line.includes('"id":"e6466"') && line.includes('"netName":"P815_USB_DM"')
      : line.includes('"netName":"TX"') && line.includes('"startX":269');
  });
  if (index < 0) throw Error('演示走线缺失');
  lines.splice(index, 1);
  return lines.join('\n');
}

// Two routed signals for width checks, without the unrelated example power circuitry.
function widthDemo(narrow) {
  return teachingBoard(false).split('\n').filter(row=>{
    const [head,body]=row.split('||');
    const type=JSON.parse(head).type, item=JSON.parse(body.slice(0,-1));
    if(type==='LINE')return ['TX','RX'].includes(item.netName);
    if(type==='PAD_NET')return ['TX','RX'].includes(item.padNet);
    return true;
  }).map(row=>narrow&&row.includes('"netName":"TX"')&&row.includes('"startX":269') ?
    row.replace('"width":7','"width":6') : row).join('\n');
}
// A floating copper line crosses TX and RX. Both logical assignments stay unchanged.
function bridgeDemo() {
  const line={layerId:1,startX:194,startY:212,endX:194,endY:128,width:6,netName:''};
  return widthDemo(false)+'\n'+JSON.stringify({type:'LINE',id:'bridge'})+'||'+JSON.stringify(line)+'|';
}
// Every revision starts with one pre-existing floating TX/RX bridge.
function revisionDemo(mode){
  const base=bridgeDemo();
  if(mode==='cut')return breakTrace(base,false);
  if(mode==='extend'){
    const tie={layerId:1,startX:194,startY:170,endX:232,endY:170,width:6,netName:''};
    return revisionDemo('bridge')+'\n'+JSON.stringify({type:'LINE',id:'tie'})+'||'+JSON.stringify(tie)+'|';
  }
  if(mode==='bridge'){
    const b={layerId:1,startX:232,startY:212,endX:232,endY:128,width:6,netName:''};
    return base+'\n'+JSON.stringify({type:'LINE',id:'second'})+'||'+JSON.stringify(b)+'|';
  }
  if(mode!=='split')throw Error('未知改板场景');
  const rows=base.split('\n');
  const i=rows.findIndex(s=>s.includes('"id":"L14"'));
  const [header,raw]=rows[i].split('||'),line=JSON.parse(raw.slice(0,-1));
  const mid=(line.startX+line.endX)/2;
  rows[i]=header+'||'+JSON.stringify({...line,endX:mid})+'|';
  rows.push(JSON.stringify({type:'LINE',id:'second'})+'||'+JSON.stringify({...line,startX:mid})+'|');
  return rows.join('\n');
}
function seriesDemo(swap) {
  return ['(\nTX\nJ1-3\nR1-1\n)', '(\nRX\nJ1-4\nR2-1\n)',
    '(\nMCU_TX\nR1-2\n' + (swap ? 'U1-3' : 'U1-2') + '\n)',
    '(\nMCU_RX\nR2-2\n' + (swap ? 'U1-2' : 'U1-3') + '\n)'].join('\n');
}
if(typeof module!=='undefined'){
  module.exports=teachingBoard;
  module.exports.widthDemo=widthDemo;
  module.exports.bridgeDemo=bridgeDemo;
  module.exports.revisionDemo=revisionDemo;
}
