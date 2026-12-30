// 供 lceda-pro invoke --code-file 调用，需先激活原理图。
async function run() {
  const ready = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:60000});
  if (!ready.ok) throw Error('请先激活原理图，等待数据同步完成');
  const file = await eda.sch_ManufactureData.getNetlistFile('PinTrace','Protel2');
  if (!file) throw Error('未获得网表');
  // Keep multi-byte text intact even when a host decodes output in chunks.
  return {netURI:encodeURIComponent(await file.text())};
}
return await run();
