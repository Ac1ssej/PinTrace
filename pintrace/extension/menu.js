'use strict';
// Host callbacks are asynchronous and a cancelled modal need not invoke its callback.
const PinTraceMenu=(()=>{
  const safe=s=>String(s).replace(/</g,'＜').replace(/>/g,'＞');
  const info=(text,title='PinTrace')=>eda.sys_Dialog.showInformationMessage(safe(text),title);
  const run=fn=>async (...args)=>{
    try{return await fn(...args);}
    catch(e){info(e.message||e,'PinTrace · 操作未完成');}
  };
  const save=(value,name)=>eda.sys_FileSystem.saveFile(
    new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),name+'.json');
  // Don't open the next modal while the host is still handling a button click.
  // Ignore a repeated callback from the same dialog, including after cancellation.
  const afterDialog=fn=>{
    let handled=false;
    return run(async value=>{
      if(handled)return;
      handled=true;
      if(typeof setTimeout==='function')await new Promise(resolve=>setTimeout(resolve,0));
      else await Promise.resolve();
      return fn(value);
    });
  };
  const confirmFreeze=(snapshot,value)=>{
    if(value==null)return;
    if(typeof value!=='string'||!value.trim())throw Error('请填写改板约定');
    const intent=value.trim();
    const spec=IntentCompiler.compileIntent(intent);
    const contract=PinTraceEditor.freeze(snapshot,intent);
    const preview=[snapshot.ctx.name,...spec.humanSummary];
    if(contract.allow.renameNets.length)preview.push('基准按原名核验。改后复核要求原理图与 PCB 同时使用新名。');
    preview.push(contract.pins.length+' 个引脚 · '+contract.fingerprint);
    eda.sys_Dialog.showConfirmationMessage(safe(preview.join('\n')),'PinTrace · 核对改前快照',
      '保存契约','取消',afterDialog(async ok=>{
        if(ok!==true)return;
        await PinTraceEditor.assertFresh(eda,snapshot);
        await save(contract,'PinTrace-'+contract.fingerprint+'.contract');
      }));
  };
  const freezeBaseline=run(async ()=>{
    const snapshot=await PinTraceEditor.capture(eda);
    eda.sys_Dialog.showInputDialog('请输入改板约定，例如 保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通',
      '只在改版前冻结。确认后请选择新的 JSON 文件。','PinTrace · 冻结改前契约','text','',{},
      afterDialog(value=>confirmFreeze(snapshot,value)));
  });
  const freezeFromText=run(async ()=>{
    const file=await eda.sys_FileSystem.openReadFileDialog('.txt',false);
    if(!file)return;
    if(file.size>16384)throw Error('请选择不超过 16 KiB 的 UTF-8 约定文本');
    const intent=(await file.text()).trim();
    if(!intent||/[\u0000\ufffd]/.test(intent))throw Error('约定为空或编码有误，请使用 UTF-8 文本');
    confirmFreeze(await PinTraceEditor.capture(eda),intent);
  });
  const review=exportOnly=>run(async ()=>{
    const file=await eda.sys_FileSystem.openReadFileDialog('.json',false);
    if(!file)return;
    const contract=JSON.parse(await file.text());
    const snapshot=await PinTraceEditor.capture(eda);
    const result=PinTraceEditor.review(snapshot,contract);
    if(exportOnly)return save(result,'PinTrace-'+result.contractFingerprint+'.joint');
    const title='PinTrace · '+result.verdict+' ('+result.exitCode+')';
    const lines=[snapshot.ctx.name+' · '+result.contractFingerprint,
      (result.summary.logicalAligned?'图板一致':'图板有差异')+' · '+result.summary.issues+' 条问题',
      ...result.issues.slice(0,3).map(i=>i.message)];
    if(result.issues.length>3)lines.push('全部明细请用“导出联合报告”复核并保存。');
    if(result.passed)lines.push('当前契约和已建模铜检查通过，请另行执行原生 DRC。');
    const targets=PinTraceEditor.locations(snapshot,result);
    if(!targets.length)return info(lines.join('\n'),title);
    const show=start=>{
      const page=targets.slice(start,start+6);
      const choices=page.map((t,i)=> (start+i+1)+'  '+(t.kind==='pad'?'焊盘 '+t.pin:
        '走线 '+(t.net||'无网络')+' · L'+t.layer)+'  ('+t.x+', '+t.y+')');
      const more=start+page.length<targets.length;
      eda.sys_Dialog.showInputDialog(safe([...lines,...choices].join('\n')),
        '输入编号定位'+(more?'，输入 0 查看下一页':''),title,'number',start+1,
        {min:more?0:1,max:targets.length},afterDialog(async value=>{
          if(value==null||value==='')return;
          const n=Number(value);
          if(n===0&&more)return show(start+page.length);
          if(!Number.isInteger(n)||!targets[n-1])throw Error('目标编号无效');
          await PinTraceEditor.locate(eda,snapshot,targets[n-1]);
        }));
    };
    show(0);
  });
  return {activate(){},freezeBaseline,freezeFromText,reviewBoard:review(false),exportReport:review(true)};
})();
