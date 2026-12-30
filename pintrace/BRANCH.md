# R1 后面多了一条支路

2026-12-30 在 Windows 专业版 4.1.128 实测。从[独立 I²C 实验](second-live.md)已获准的加点版复制工程，保留冻结契约 `91fd3a5a`。在原理图 R1 后的 SDA_MCU 上增加电阻 R3，另一脚单独命名为 SPARE。用专业版导入变更、放置器件、实际布线并保存。

```text
P1-1 ─── R1 ────┬──── P2-1
                └──── R3-1 ── R3-2 (SPARE)
```

原路径仍通。专业版原生 DRC 报错 0、飞线 0，原理图与 PCB 一致，单板铜检查为 0。直接在完全相同的输入上比较，提交 a185730 的单板契约复核和联合复核均返回 0。1.0.4 两项均返回 4，CLI 与 MCP stdio 返回的 JSON 一致。[本次实机摘要](evidence/I2C-branch.json)

本例的告警指向一项未授权的设计变更。P1-1 经 R1 新增了通往 R3-2 的路径。原理图与 PCB 各报告一次，都明确列出 R1-1 → R1-2 → R3-1 → R3-2 和单引脚网 SPARE。获准的 TP1-1 仍被接受。不能据此推断出现了物理短路。

## 为什么以前漏掉了

旧版到达 SPARE 后跳过来路 R3-2，找不到其他引脚，于是丢掉了整个分支。现在串联器件出口是单引脚网时，记录出口引脚、完整路径及 `terminal: single-pin`。回到本路径已经过的网络时记录 `terminal: loop` 并停止继续展开。跳数上限、电源网络与高扇出限制仍适用。旧契约若本来就包含被旧版漏记的支路，可能在新版本上报新增。应在确认原始设计后从改前基准重新冻结。

独立合成对照使用同一个改前契约。只增加获准测试点时为 0，另外在 R1 后接 R3 时，无论 R3-2 留空、接单引脚网 SPARE，还是在 SPARE 上再接入 J3-1，均为 4。只有单引脚网变体另做了上述专业版实机实验。

## 复现

先用 `second-live.js` 生成带阶段与文件摘要的四步实验，设 `$out` 为其目录，`$eda` 为专业版程序路径。下面的第一条命令需全新的输出目录，会在专用无界面会话中操作加点版副本。第二条仅复算磁盘记录，最后一条应返回 4。

```powershell
$branch = ".local-check/i2c-spare"
node pintrace/branch-live.js "$eda" "$out" "$branch"
node pintrace/branch-live.js --replay "$out" "$branch"
node pintrace/cli.js joint "$branch/contract.json" "$branch/branch.net" "$branch/branch/pcb/PCB1.epcb2"
```

采集与复算命令验证是否得到预期结果，验证成功时退出 0。报告中的 `exitCode` 才是变更判定码。摘要用于核对同一批文件，不能独立证明原生程序执行经过。
