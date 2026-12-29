# 串口实验 · 让同一份改前约定贯穿改板和修复

## 先看结论

在 Windows、嘉立创专业版 4.1.128 半离线模式下，程序在原理图上交换了 J1 的 TX 和 RX，导入原理图变更，再由客户端按新接法布线。原生 DRC 通过，飞线为零。J1-3 却从 J2-1 改接到 J2-2。PinTrace 用基准契约定位到 J1-3、J1-4 互换。恢复方向后 TP1-1 仍在 TX 上，复核通过。

| 版本 | 逻辑分组 | 原生 DRC / 飞线 | 铜连通模型 | CLI verify | MCP verify_contract |
|---|---|---|---|---|---|
| baseline | 一致 | 0 / 0 | 2 / 2 | 0 | PASS |
| planned | 一致 | 0 / 0 | 2 / 2 | 0 | PASS |
| swapped | 一致 | 0 / 0 | 2 / 2 | 4 | FAIL |
| repaired | 一致 | 0 / 0 | 2 / 2 | 0 | PASS |

这是一个自行设计的两网实验。输入来自 [easyeda/easyeda-viewer 固定版本](https://github.com/easyeda/easyeda-viewer/tree/6afb7258e8e46bd636240e8113a48a883f9488f8/samples/RA6E2-eprj3) 的工程结构及元件库。没有将该串口错误归因于 RA6E2 设计。实验没有制板、测量电气性能或验证实际 UART 通信。这里没有测试自动修板，也不能用一例推断对任意工程的检出率。

## 离线试用

下载源码，打开 [uart.html](uart.html)，或用 Node.js 24 在仓库根目录生成独立页面。输出文件必须尚不存在。

```sh
node pintrace/make-uart.js PinTrace-UART.html
node --test pintrace/uart.test.js
```

[实机记录](evidence/UART-loop.js) 只保留派生数据。schematic 来自 Protel2 导出，pads 来自落盘 PCB，字段依次为引脚、网络、X、Y、是否贯通。routes 依次为网络、铜层、起点 X/Y、终点 X/Y、线宽。坐标和线宽单位均为 mil。客户端可能合并共线段。网页使用实测中心与走线，将焊盘替换为 10 mil 方形接触区，无封装库、钻孔、丝印和板框。复算会比对契约指纹、引脚分组、连通数量和判定。原生结果只作留档展示。

“模拟切断 TX”只改变网页内存中的简化模型，在 x=1240 至 1360 mil 移除一段走线。它返回 5，页面清除历史原生结果。真实客户端断线实验另见 [SWCLK 记录](evidence/RA6E2-loop.json)。

## 从客户端重新采集

准备已配置半离线模式、支持 CLI 的专业版。下方 PowerShell 命令中的客户端路径按本机安装位置填写。下载脚本会访问公开样例并核对摘要。所有输出放在本地忽略目录。实验目录必须是源工程之外的新目录。

```powershell
$eda = 'C:\path\to\lceda-pro.exe'
python pintrace/fetch-examples.py .local-check/input --project
node pintrace/uart-live.js "$eda" .local-check/input/RA6E2 .local-check/uart-run
node pintrace/uart-live.js --replay .local-check/uart-run
node pintrace/uart-check.js .local-check/uart-run
node pintrace/cli.js verify .local-check/uart-run/contract.json .local-check/uart-run/swapped/pcb/PCB2.epcb2
```

最后一条预期退出 4。独立复算时只需本地实验目录和后三条命令。完整采集步骤如下。

1. 校验四份源文件的 SHA-256。基准和加点版分别从固定样例生成独立副本，保留元件库，在图页和板上放置 J1、J2。加点版多一个未装器件的 0402 封装，第一焊盘用作测试点，第二焊盘悬空。初始焊盘网络置空。
2. 在每个副本独立的后台会话里创建原理图导线并保存。等待图页同步，导出 Protel2，调用 `pcb_Document.importChanges(undefined,true)` 导入变更，再用 `pcb_PrimitiveLine.create` 按预设坐标走线。TX 走顶层、RX 走底层。只对新建实验副本执行无交互导入。
3. 保存 PCB 后运行 `pcb_Drc.checkDetailed` 及 `pcb_Document.getRatlines`。关闭本次会话，读取磁盘文件。在尝试任何候选改动之前从基准 PCB 冻结一次契约，后续复用。
4. 接反版复制已保存的加点版，修复版复制已保存的接反版。客户端在各自副本中移除旧导线和走线，按该步目标重新创建。三次改板都保留 TP1。
5. 检查图页有效导线的网名与端点、导出的引脚分组、完整 PCB 的焊盘网络与铜连通、DRC 状态、飞线是否截断、具体换脚与允许项。源文件在结束时重新核对。任何阶段与实验预期不同都会中止，不能将采集脚本的退出码当成单次改板的判定。

`--replay` 重新解析磁盘快照并对照冻结契约和 evidence.json，不重新运行 DRC。uart-check.js 启动真实进程，用同一契约对比四组 CLI 和 MCP stdio 的完整 JSON 报告。它属于传输验证，无需模型。

每次采集可能产生新的图元 ID 和文件摘要。SHA-256 用于核对同次留档的一致性，契约短指纹用于版本定位，两者均不能证明是谁运行了客户端。用 `node pintrace/make-uart.js --record .local-check/uart-run .local-check/new-record.js` 可生成新的派生记录供审核。请勿公开原始工程副本。
