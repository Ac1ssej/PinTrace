---
name: pintrace
description: >
  Review EasyEDA Pro PCB and Protel2 netlist revisions with PinTrace.
  Freeze interface and series paths before editing, verify candidate connections,
  and inspect supported multi-layer copper geometry.
---

# PinTrace 改板复核

从 PinTrace 仓库根目录运行，使用 Node.js 24。使用工程副本，另存改前板文件或网表。先核对用户想保护的接口、路径及允许修改的范围。原理图和 PCB 同时接反时，两者仍可能互相一致。

## 预览并冻结

以下命令可用仓库内示例复现。实际工作时改用用户指定的路径和规则。

```powershell
$rule = "保护 J1，允许在 TX 上新增 TP1-1"
node pintrace/cli.js intent "$rule"
node pintrace/cli.js trace pintrace/examples/base.net --target J1
node pintrace/cli.js freeze pintrace/examples/base.net --intent "$rule" --out baseline.contract.json
```

先展示编译摘要并与用户授权范围核对。遇到不明确的例外请澄清，避免自行放宽。使用已布线 PCB 时可指定 `--require-copper`。冻结文件只允许新建，保留原件以便复查。位号推断的串联路径不能证明器件电气特性。

对于有明确线宽约定的 PCB，可用 `保护 H1-2，要求最小线宽 8 mil，要求物理铜连通`。线宽只检查保护引脚直接所在网络的 LINE 和 ARC，不推断串联器件另一端、铺铜颈部或制造商规则。低于约定返回 4，缺少证据时报告无法判定。原生 DRC 结果应来自对应版本的客户端实测。可用 `node pintrace/agent-check.js` 独立复查四例 MCP 传输。

板文件冻结时保留已连通的保护网络。若旧文件缺少必要数据，请核对原始意图，用改前基准重新冻结。对照 copperDiff 的 alignedNames、incomparable、existingShorts、newShorts、removedShorts，区分改名、无法逐网比较、既有、新增和未再匹配的接触。核对无网名桥接的 bridge.lines、bridge.layers 和所连网络，保留未核实的既有告警。

## 修改后验证

有改前契约、当前原理图 Protel2 网表和当前 PCB 时，优先用 `node pintrace/cli.js joint baseline.contract.json current.net current.epcb2`。保留原契约，按顶层 exitCode 判断。5 表示铜故障，4 表示图板分歧或契约违规，3 表示证据不足，2 表示输入或运行错误，0 仅表示当前检查范围通过。即使 summary.logicalAligned 为 true，也要核对两侧是否同时偏离改前约定。报告 issues[].side、引脚和网络，注明原理图问题借用的是 PCB 坐标。

```powershell
node pintrace/cli.js verify baseline.contract.json pintrace/examples/planned.net
node pintrace/cli.js verify baseline.contract.json pintrace/examples/mixed.net
```

第一例应通过，第二例应记录违规及 swaps 中的互换脚对。用 `inspect` 单独检查候选 PCB，用 `diff` 检查改前改后差异。验证时报告保护范围、例外、受影响引脚、网络、坐标和不可判定项。保留原生 DRC 与原理图复核。

verify 返回 0 表示契约范围通过，2 表示输入或运行错误，3 表示无法判定，4 表示逻辑或线宽契约失败，5 表示铜连通异常。普通 diff 的 3 表示仅改名。不要把未覆盖范围、不可判定或仅网表核对报告成全板通过。

## MCP

用 `node pintrace/mcp.js --config` 获取本机 stdio 配置。

- `pintrace_inspect`、`pintrace_diff`、`pintrace_trace_chains` 用于检查、比较和追踪。
- `pintrace_joint_review` 接收 contractPath、schematicPath、boardPath，返回完整联合报告。MCP 调用成功只表示取得报告。
- `pintrace_compile_intent` 用于预览，`pintrace_freeze_contract` 返回契约，可用 outPath 写新 JSON。用 `pintrace_verify_contract` 核验候选，传入 contract 或 contractPath 其中之一。
- `pintrace_cross_check_project` 需要宿主环境变量 PINTRACE_EDA_BINARY 指向客户端绝对路径。向工具传入 projectPath、sheetPath、boardPath、netOutPath，可选 protect。只在专用工程副本上执行，会启动并关闭独立客户端会话，创建新网表，客户端可能更新副本元数据。
