# I²C 改板实测 · 接口网名没变，经过电阻后接到了哪里？

2026-12-30 在 Windows、嘉立创 EDA 专业版 4.1.128 半离线模式下新建 `I2C_Series_Bus`。从空白工程开始放置两个连接器和两只串联电阻。后续每一步都复制前一步已保存的工程，再通过客户端修改原理图、导入变更并布线。四次导出 Protel2 网表，并对保存后的 PCB 运行原生 DRC、飞线查询和 PinTrace 复核。

改板前冻结 **保护 P1，允许在 SDA_EXT 上新增 TP1-1，要求物理铜连通**，指纹 `91fd3a5a`。四阶段沿用这一份契约。接口 P1 的直连网络始终是 SDA_EXT、SCL_EXT、GND 和空脚。图板全程一致，5 个网络均连通，PinTrace 全板未发现断路、接触、焊盘冲突或未建模图元。

| 阶段 | 原生 DRC 报错 / 飞线 | 过孔 | 单板 / 联合复核码 | 结论 |
|---|---|---:|---|---|
| baseline | 0 / 0 | 0 | 0 / 0 | 记录原接法 |
| planned | 0 / 0 | 0 | 0 / 0 | 接受 SDA_EXT 上的 TP1-1 |
| fault | 0 / 0 | 1 | 4 / 4 | 测试点仍获准，R1、R2 后的终点均出错 |
| repaired | 0 / 0 | 0 | 0 / 0 | 恢复终点，保留测试点 |

## 接错发生在哪里

| 起点 | 串联电阻 | 原终点 | 故障阶段终点 |
|---|---|---|---|
| P1-1，SDA_EXT | R1 | P2-1 | P2-2 |
| P1-2，SCL_EXT | R2 | P2-2 | P2-1 |

故障阶段 SCL_MCU 经 (1180, 522) 的 12/24 mil 贯通孔转到底层，避开顶层的 SDA_MCU。两个引脚的直接网名都没有变，直接换脚数为 0。引脚路径检查报告两条 `SIGNAL_CHAIN_RETARGETED`，联合报告在原理图和 PCB 各列两条。这里有两条错误路径，在两侧各出现一次。

另用新版原理图搭配基准板、故障原理图搭配加点板，两组均判图板不一致并返回 4。四组单板和六组联合报告的 CLI 与 MCP stdio JSON 全部相同。

## 材料和证据

客户端用立创系统库 C157996 作 P1、P2，用 C22775 作 R1、R2。新增的 TP1 复用 C22775 封装，不计入 BOM，仅焊盘 1 接入 SDA_EXT。所有板图及器件库保留在本机。公开的[四步摘要](evidence/I2C-loop.json)（`pintrace.second-loop/v2`）保留判定、文档谱系 ID、阶段文件 SHA-256 与原生记录摘要 `nativeSHA256`，省略器件库元数据。实机检查需要自行获取相应器件。

每个阶段的 `<stage>.native.json`（`pintrace.second-native/v1`）均写入阶段名、前驱阶段、真实文档 ID（`schUuid` / `pageUuid` / `pcbUuid`）、实机 PCB 摘要（过孔数、走线数与引脚网络映射），以及该阶段落盘工程、原理图、PCB 与导出网表的 SHA-256。采集与 `--replay` 复验均会从真实 `.eprj3` 工程索引、`.esch2` `SCH_PAGE` `DOCHEAD` 与 `.epcb2` `PCB` `DOCHEAD` 提取文档 ID 并交叉比对，同时校验四阶段 `nativeSHA256` 互异且与 `evidence.json` 一致；任意交换原生记录、移除或篡改 `docs.*`、篡改落盘文件或摘要都会被直接拒绝。

本次实测（`.local-check/second-i2c-bound`）四阶段共享文档谱系 `schUuid=9211138319a437ce`、`pageUuid=7581a5ef5f7b7297`、`pcbUuid=93d5a3ee0932cd2a`：

| 阶段 | `I2C_Series_Bus.eprj3`（前 16 位） | `P1.esch2`（前 16 位） | `PCB1.epcb2`（前 16 位） | `.net`（前 16 位） | `.native.json`（前 16 位） |
|---|---|---|---|---|---|
| `baseline` | `70963937bbb7f39d` | `08c5a5dd3b3e0d2e` | `2adf140e2e234f42` | `4c818b5c62ded2d8` | `cefbc85cf7a792d2` |
| `planned` | `8511e2077f011837` | `1e6bcc45a4e522f8` | `9b8f047065f83c39` | `5b1ef48744070808` | `421bd1f086085b49` |
| `fault` | `8367ed7d3adbc8b7` | `b76c759e4e67ac36` | `be108f4e8c03defc` | `5c27ab092176fad4` | `2b8a1d1be39409b9` |
| `repaired` | `328d64d1d1f0dfab` | `4a907d8e94b34ed6` | `6f3c05efc2ba4733` | `38ef6bf870e75ad9` | `063ed8310a81cef6` |

## 脚本与可重复命令

相关脚本：
- 实机四阶段采集与离线复算：[second-live.js](second-live.js)
- 离线断言与防篡改/防交换测试：[second-live.test.js](second-live.test.js)
- CLI 与 MCP stdio 全量一致交叉复验：[second-check.js](second-check.js)

在仓库根目录执行（需指向本地支持 CLI 且处于 `HALF_OFFLINE` 模式的嘉立创专业版 4.1.128，且输出目录尚不存在）：

```powershell
$eda = ".local-check\client\{app}\lceda-pro.exe"
$out = ".local-check\second-i2c-new"

# 1. 全新隔离目录四阶段实机编辑、导出、DRC/飞线与冻结契约复验（仅开闭自身 headless 会话）
node pintrace/second-live.js $eda $out

# 2. 脱离客户端对落盘快照重新冻结/解析、核对文档 ID 与文件/原生摘要并比对 evidence.json
node pintrace/second-live.js --replay $out

# 3. 对比 4 组 verify + 6 组 joint 的 CLI 与 MCP stdio 完整 JSON 输出
node pintrace/second-check.js $out

# 4. 运行离线单元测试与交换/篡改负例断言
node --test pintrace/second-live.test.js

# 5. 单条 CLI 故障复验（预期退出码均为 4）
node pintrace/cli.js verify "$out\contract.json" "$out\fault\pcb\PCB1.epcb2"
node pintrace/cli.js joint "$out\contract.json" "$out\fault.net" "$out\fault\pcb\PCB1.epcb2"
```

会话隔离约束：`second-live.js` 在每个阶段打开前先查 `session list` 确认目标副本路径未被占用、仅以 `--headless true` 新建自身会话并核对返回的 `sessionId` 与 `path`，结束后在 `finally` 中仅对该 `sessionId` 执行 `session close --destroy`，不触碰任何其他 GUI 或外部会话。

## 局限说明

1. **电路规模与代表性**：本工程为 5 器件、5 网络、双层板小型独立回路，旨在验证跨串联无源器件的下游换线拦截与双端联合复验闭环，不能仅凭单工程推演任意大规模复杂板的检出率。
2. **存量告警差异**：本工程四阶段全板物理铜告警均为 `0`，不覆盖带历史存量短路的增量复核场景（存量板实验见 X86-PC 实机验证）。
3. **半离线器件依赖**：`baseline` 与 `planned` 阶段依赖专业版客户端在 `HALF_OFFLINE` 模式下解析 `C157996` 与 `C22775`；完全断网且本地无缓存时器件查询可能失败。
4. **物理与电气边界**：实验仅验证原理图/PCB 逻辑、物理铜连通模型、原生 DRC 与飞线，未进行制板、焊接或实际 I2C 波形/电气参数测试，也不含自动修板逻辑。
5. **跨次重跑哈希差异**：每次重新在客户端新建工程会生成新的图元 UUID、文档 UUID 与文件 SHA-256，但契约语义、指纹 `91fd3a5a` 及各阶段判定应保持一致；`--replay` 用于校验同次落盘快照的确定性复算与文件/原生记录绑定。
