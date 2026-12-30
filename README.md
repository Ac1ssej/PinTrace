# PinTrace · 嘉立创 EDA 改板复核

#嘉立创EDA AI生态热身赛

改板后，原理图和 PCB 对得上，接口就一定没接错吗？PinTrace 保存改前的引脚、同网成员与串联器件路径，复核改后的接线。它也能从嘉立创专业版板文件重建部分铜连通关系，找出**网表没变、走线却断了**的情况。

面向硬件开发者、板卡评审人员和 AI 改板流程。工具生态赛道，开发过程有 AI 辅助。运行时不依赖模型、云端账号或付费 API。浏览器比较在本地进行。CLI 联动依赖嘉立创专业版。

## 联合复核 · 在专业版或本地使用

**先用改前版本冻结约定，改版后沿用同一份契约。** 原理图与 PCB 相互一致，只能说明这两个版本对得上。两个文件也可能一起偏离原来的接口约定。

- **离线试用**　下载仓库并打开 [联合复核页面](pintrace/joint.html)。依次选“加测试点”“同步接反”“保留修复”，再试单侧漂移或切断 TX。也可导入自己的契约 JSON、当前 Protel2 网表和当前 PCB。
- **编辑器内操作**　运行 `python pintrace/build-extension.py` 生成 `PinTrace.eext`。在专业版扩展管理中导入后，从关联的原理图或 PCB 使用 PinTrace 菜单。建议选择 **从约定文本冻结**，读取 UTF-8 文本，核对并保存契约。改板后可复核、定位焊盘和走线、另存报告。[桌面实测及操作说明](pintrace/EDITOR.md)
- **自动化**　运行 `node pintrace/cli.js joint baseline.contract.json current.net current.epcb2`，或用 MCP 工具 `pintrace_joint_review`。先看顶层 `exitCode`，再查看 `issues` 中的问题来源、引脚和坐标。[接口与判定规则](pintrace/JOINT.md)

## 两个专业版实机实验

**接口网名没变，串联电阻后面接错了。** 在[独立 I²C 工程](pintrace/second-live.md)中，我们约定只给 SDA 加一个测试点。随后把另一端的两根信号线对调，同步修改原理图并重布 PCB。四步原生 DRC 报错和飞线数均为 0。PinTrace 沿 R1、R2 检查终点，仅在接反时拒绝，修复后仍接受测试点。[四阶段实测摘要](pintrace/evidence/I2C-loop.json)

**终点没变，沿途多出一条支路。** 我们在加点版的 R1 后接入 R3，把另一脚命名为 SPARE，原有终点仍然可达。旧版漏掉了这个单引脚网。1.0.4 在同一份真实工程快照上指出了新支路，继续接受测试点。[漏报复现和修复对照](pintrace/BRANCH.md)

**只断开电阻后面的走线。** 1.0.5 的单板 `verify` 会沿冻结的串联路径检查实铜。使用同一份 I²C 强制实铜契约，R1 前或后的走线单独截断均返回 5，原加点版仍返回 0。报告中的 `requiredCopperNets` 列出必须连通的网络。要排查整板断路，请用 `inspect` 或 `joint`。[检查范围和旧契约兼容性](pintrace/BRANCH.md#串联路径的断路检查)

**网表不变，走线断了。** 在 [X86-PC 实机实验](pintrace/X86-LIVE.md) 中，专业版把一条走线加宽，随后截短另一条走线，再保留加宽并修好断点。PinTrace 的增量检查和两条目标网络的原生飞线都只在第三步发现断路。原板已有的 11 对疑似接触仍需复核，严格检查四步均未放行。

## 一分钟复盘 · 两张图都接反了，谁能发现？

下载仓库后直接打开 [pintrace/uart.html](pintrace/uart.html)。先看“同步接反”，再点“保留测试点修复”。最后试试“模拟切断 TX”，观察网表一致、走线断开的区别。

在嘉立创专业版 4.1.128 里搭建一个小型串口测试电路。冻结 J1 后，只允许给 TX 加一个测试点。修改原理图，再由客户端导入变更、重布 PCB 并保存。四个版本的原理图导出与 PCB 引脚分组都一致，原生 DRC 都是 **0 项违规、0 条飞线**。改前接口约定给出了另一条判据。

| 保存的版本 | J1-3 | J1-4 | TX 上的 TP1-1 | PinTrace |
|---|---|---|---|---|
| 冻结基准 | TX | RX | 无 | 0 通过 |
| 只加测试点 | TX | RX | 保留 | 0 通过 |
| 收发同步接反 | RX | TX | 保留 | **4 退回** |
| 恢复方向 | TX | RX | 保留 | 0 通过 |

[复现实机实验与 CLI / MCP 对照](pintrace/UART.md) · [四阶段记录](pintrace/evidence/UART-loop.js) · [离线复算代码](pintrace/uart-model.js)

这是受控实验。原生 DRC 检查当前设计，改前契约检查历史约定。网页用简化接触区复算，模拟切线后不显示历史 DRC 或飞线。

## 真实案例 · DRC 通过，为什么仍要退回这次改板？

在嘉立创专业版 4.1.128 的 RA6E2 工程副本里，对 H1-2 的 SWCLK 约定最小线宽 8 mil。用客户端 API 把一段底层走线改成 7 mil 并保存，原生 DRC 报告 0 项违规，PinTrace 在落盘快照第 4654 行指出线宽不满足约定。这个下限是实验预先指定的项目要求，不能据此认定原生 DRC 漏检或 7 mil 不可制造。

| 客户端操作 | 逻辑连接 | 原生 DRC 违规数 | SWCLK 飞线 | PinTrace |
|---|---|---:|---:|---|
| 冻结改前状态 | 一致 | 0 | 0 | 通过 |
| 8 → 7 mil | 一致 | 0 | 0 | 线宽低于约定 |
| 恢复 8 mil，缩短 100 mil | 一致 | 2 | 1 | H1-2 与 U1-24 分离 |
| 恢复原端点 | 一致 | 0 | 0 | 通过 |

[查看本次实机记录](pintrace/evidence/RA6E2-loop.json) · [复现实机改板与离线回放](#live-loop) · [几何模型、告警与限制](pintrace/VALIDATION.md)

## 原板已经有告警，改板又增加了什么？

打开 [pintrace/index.html](pintrace/index.html)，点击“区分新旧告警”。也可以生成一个只含教学数据的独立 HTML，打开后直接进入这个演示。

```sh
node pintrace/make-demo.js --revision PinTrace-Review.html
```

基准板已有一处无网名铜桥。等价分段没有新增接触，严格契约仍因原告警返回 5。切断 TX 会新增一个断网，再试“新增铜桥”，可观察同一对网络上的第二处接触。选择“延伸旧铜桥”后，第二条跨线和旧桥连为一片，整板的接触对数仍为 1，工具会指出第 77–79 行的几何变化。

当新版是 PCB 时，CLI 和 MCP 的 diff 报告都包含 `copperReview`。其中 `change` 说明断路和疑似接触的增量，`candidate.inspectExitCode` 给出对新版单独执行 inspect 的结果。若基准只有网表或未布线，且新版出现断路或疑似接触，diff 返回 5，增量为 INDETERMINATE，无法归因于本次改版。契约仍由 `verification.verdict` 判定。**NO_NEW_ALERTS 仅说明未检出新增断路或接触，不能作为整板放行依据。** [X86-PC 六例复现及适用范围](pintrace/VALIDATION.md#x86-review)

## 60 秒试用

下载仓库后双击 [pintrace/index.html](pintrace/index.html)，无需安装软件或启动服务器。先选“线宽低于约定”，点击“定位 TX”查看低于 7 mil 的线段。此例使用手写的 6 mil 教学输入。

再试“无网名铜桥”，点击“定位无网名铜桥”看新增的橙色线如何把 TX 和 RX 连起来。选“改名夹带断线”，即使已允许把 TX 改成 DBG_TX，也能在报告里看到改名前后网络和断开的两组引脚。这两个案例使用合成板文件。

1. 打开“焊盘与走线”，选中 J1-3，切换基准版与新版。两边网络数都没变，焊盘网名与原走线却出现冲突。鼠标滚轮缩放、拖动平移，点击“定位”放大。
2. 选“网表没变，走线断了”。切换基准版与新版，查看同一网络被分成哪几组。再选“电阻后换线”，看 J1 的直接连接保持不变，R1 后面的终点从 U1-2 变成 U1-3。
3. 选“按计划新增”。锁定 J1，允许 TP1-1 接入 TX，保护通过，报告仍显示新增引脚。
4. 选“测试点 + 误换线”。同一规则接受新增测试点，指出 J1-3、J1-4 意外换线。
5. 点“导入工程 / 配置保护”，选择两版 .epcb2 或 Protel2 .net，填入器件位号或脚号。板文件在文件夹工程的 pcb 目录里，请勿选择 .eprj3 索引。右侧可按位号搜焊盘，导出 JSON 保留结果。

在“按计划新增”示例中输入 `保护 J1，允许在 TX 上新增 TP1-1`，点“预览规则”，核对摘要后点“确认并复核”。加上 `，要求物理铜连通` 后再确认，纯网表会得到“无法判定”。手动编辑上方的保护栏会退出契约模式。

内置演示是合成数据，板图为位置示意。真实工程可用以下方式复现。第三方样例不随代码分发。

## 运行方式

从仓库根目录执行。Node.js 24 实测，无 npm 安装步骤。下载公开样例及运行可选的浏览器测试需要 Python 3.10+。

### 1. 本地差异和保护检查

```powershell
node pintrace/cli.js pintrace/examples/base.net pintrace/examples/planned.net --protect J1 --allow TP1-1=TX
node pintrace/cli.js pintrace/examples/base.net pintrace/examples/mixed.net --protect J1 --allow TP1-1=TX
node pintrace/cli.js pintrace/examples/base.net pintrace/examples/merged.net
node pintrace/cli.js pintrace/examples/base.net pintrace/examples/renamed.net
node pintrace/cli.js pintrace/examples/base.net pintrace/examples/base.net
```

保护 J1 表示锁定基准中 J1 各脚的网络名和同网引脚集合。也可以用逗号分隔，如 `--protect J1,U2-4`。允许项必须是基准中未出现的新引脚，且指定受保护的网络。允许新增不等于要求新增。保护通过只代表选中范围满足条件，其他差异可查看 JSON 中的 status。

### 改前冻结与改后验收

在仓库根目录用下列命令体验一次修改。先核对中文规则，基准文件、规则和输出路径确认后再冻结。契约文件只允许新建，重复执行请换文件名。

```powershell
$rule = "保护 J1，允许在 TX 上新增 TP1-1"
node pintrace/cli.js intent "$rule"
node pintrace/cli.js trace pintrace/examples/base.net --target J1 --hops 3
node pintrace/cli.js freeze pintrace/examples/base.net --intent "$rule" --out review.contract.json
node pintrace/cli.js verify review.contract.json pintrace/examples/planned.net
node pintrace/cli.js verify review.contract.json pintrace/examples/mixed.net
node pintrace/cli.js diff pintrace/examples/base.net pintrace/examples/renamed.net --intent "保护 J1，允许将 TX 改名为 UART_TX"
```

依次预期为计划新增通过、混入换线失败、指定改名通过。契约模式核对同网成员、引脚网名、串联路径和终点。受限句式也支持 `允许移除 U1-2`、`protect J1; allow add TP1-1=TX; require copper`。不要把 `--intent` 和手填保护目标、允许项混用。若直接用 `freeze --target USB1 --require-copper`，验证时需提供有布线的板文件。手填 `diff --protect` 只比较直接连接和物理差异。

- 网名按原始正负号匹配。`保护网络 +5V` 与 `保护网络 5V` 分别锁定对应的网络，多个目标用逗号或空格分隔。名称同时匹配位号、脚号与网名时请改用无歧义的引脚。
- 允许新增的测试点可以缺席，出现时必须接入授权的网络。允许移除一个脚仍会检查原网络的其他成员。追踪串联器件时逐跳核对入脚、出脚和网络，即使终点没变也能报告中间二极管引脚互换。
- **升级已有契约**。旧版可能丢掉网名中的正负号，或缺少中间器件脚号、基准板已连通网络清单。若验证返回 2 并要求重新冻结，请核对原始意图，在改前基准上生成新的契约文件，保留旧件。不要用候选版重新定义基准。

### MCP 与 Agent Skill

```powershell
node pintrace/mcp.js --config
```

把输出的本机绝对路径配置加入支持 stdio 的宿主。七项工具覆盖检查、差异、追踪、冻结、验证、规则预览和工程交叉核对，详见 [Skill](skills/pintrace/SKILL.md)。冻结时可指定新建的 JSON 文件。工程交叉核对需由宿主设置环境变量 `PINTRACE_EDA_BINARY` 指向客户端完整路径，使用独立工程副本并写入新网表。只在可信的本机工作区使用。

### 2. 复现公开工程中的故障注入

```powershell
python pintrace/fetch-examples.py
node pintrace/replay.js .local-check
node pintrace/local-cuts.js .local-check
node pintrace/holdout.js .local-check
node pintrace/x86-review.js .local-check
node pintrace/cli.js inspect .local-check/PCB1.epcb2
node pintrace/experiment.js .local-check
node pintrace/make-demo.js .local-check/PCB1.epcb2 RA6E2-review.html
```

下载约 81 MB 的[公开板文件](https://github.com/easyeda/easyeda-viewer/tree/6afb7258e8e46bd636240e8113a48a883f9488f8/samples)并核对摘要。打开生成的 RA6E2-review.html，前两例分别交换 USB1-5、USB1-6 的网名和删除一段底层走线。PCB1 原板单独 inspect 预期退出 0，46 个多引脚网络均在模型中连通。验证报告记录了封装原点偏移导致的旧版误报及修复过程。该单页包含第三方样例，仅作本地复现。实测数据和局限见[验证报告](pintrace/VALIDATION.md)。

### 3. 用嘉立创专业版进行原理图与 PCB 交叉验证

Windows 实测版本为 4.1.128，半离线模式。先安装支持 CLI 的[嘉立创专业版](https://lceda.cn/page/download)。第一行获取一份独立测试工程，后续命令会打开并关闭自己创建的后台会话。请使用专用工程副本，编辑器可能自动更新工程元数据。不要在正在编辑的工程上运行。

```powershell
python pintrace/fetch-examples.py .local-check/run1 --project
$eda = (Get-Command lceda-pro.exe).Source
$root = '.local-check/run1/RA6E2'
node pintrace/project.js "$eda" "$root/RA6E2.eprj3" "$root/sch/Schematic1/P1.esch2" "$root/pcb/PCB2.epcb2" .local-check/run1/after.net USB1
```

若客户端不在 PATH 中，将 $eda 设成客户端 exe 的实际完整路径。重复测试请换用新目录与未占用的快照文件名。预期结果为 46 个网络、170 个已连接引脚、USB1 的 12 个已列出引脚通过，sessionClosed 为 true。图页用于定位活动原理图，导出范围以客户端实际网表为准。

也可以在已有会话里手动激活原理图，用 `lceda-pro session list` 确认 ID，再执行 `node pintrace/capture.js "$eda" 实际会话ID 新文件.net`。该命令只导出，不关闭已有会话。参阅[官方 CLI 指南](https://prodocs.lceda.cn/cn/api/guide/cli.html)。

<a id="live-loop"></a>
### 4. 在独立样例副本上执行四阶段改板

Windows 安装嘉立创专业版并启用 CLI。下面命令先校验公开工程，再在全新目录内创建副本。只对已固定摘要的 RA6E2 PCB1 执行实验。目录已存在时请改用新名字。

```powershell
python pintrace/fetch-examples.py .local-check/input --project
$eda = (Get-Command lceda-pro.exe).Source
$run = '.local-check/loop1'
node pintrace/live-loop.js "$eda" .local-check/input/RA6E2 "$run"
node pintrace/live-loop.js --replay "$run"
node pintrace/make-demo.js .local-check/input/RA6E2/pcb/PCB1.epcb2 "$run/board.html" "$run"
python pintrace/check-browser.py --live "$run/board.html"
```

打开 board.html，点“收窄”“断路”“恢复”切换快照。亮色线段是被测走线，断路时虚线表示缩短的部分。离线回放重新执行 PinTrace，原生 DRC 和飞线使用当次采集的数据。重新运行第一条 Node 命令才会重新调用客户端。快照和 HTML 包含第三方样例，请留在本地。

实验程序会创建并关闭专用后台会话。生成 baseline.contract.json、四份板文件与逐步结果、evidence.json。返回 0 表示四阶段符合预期，包括两次预期的拦截。1 表示有结果与预期不同，2 表示输入、客户端或复核出错。脚本只按固定步骤修改并恢复指定走线，不具备通用自动修板能力。失败时请保留副本排查。

### 5. 通过真实 stdio 进程复测 MCP

```powershell
node pintrace/agent-check.js
```

命令启动本地 MCP 服务，完成握手和工具发现，依次执行允许新增、夹带换线、缺少物理证据、线宽低于约定四个案例。预期工具结果码为 0、4、3、4。该自动化测试本身不调用模型。

Gemini Neon High 和 Astra Max 在历史提交 `7069439` 上分别编写本地客户端。[六组同版复测](pintrace/AGENT-TRIAL.md)中，每例的两份 CLI 与两份 MCP 报告逐字段一致。公开摘要和重放脚本可供核对。这项实验仅覆盖该提交的脚本调用，未测试宿主原生安装，也未获得厂商认证。

## 目标验收表

| 目标 | 复现入口 | 预期结果 |
|---|---|---|
| 完成实机四阶段实验 | live-loop.js | 四阶段 PASS、FAIL、FAIL、PASS，sessionClosed 为 true |
| 复测 MCP 传输 | agent-check.js | 四项符合预期，进程退出 0 |
| 保留计划内的新增 | planned | 退出 0，accepted 列出 TP1-1 |
| 阻止夹带换线 | mixed | 退出 4，violations 包含 TX 和 RX |
| 识别网络意外合并 | merged | 退出 1，GND 合入原 3V3 端点 |
| 区分改名和连接变化 | renamed | 退出 3，仅 TX 更名为 UART_TX |
| 排除无变化情况 | base 对 base | 退出 0，same |
| 错误输入中止 | 把基准文件换成 pintrace/engine.js | 退出 2，报告行号 |
| 焊盘坐标及走线网名复核 | replay.js | RA6E2 命中 USB1-5、USB1-6，H610 命中 Q135-1 |
| 实机交叉核对 | project.js | 原理图导出与 PCB2 的已连接端点一致 |
| 逐引脚变更测试 | experiment.js | 170 次引脚变更、41 次删线、25 次同步换线、30 次对照 |
| 契约反例与合法对照 | node --test pintrace/review.test.js | 9 组对照跨 CLI 和 MCP 复核，逻辑违规为 4，物理异常为 5，合规为 0 |
| H610 评审复测 | holdout.js | 11 种改动逐项核对新增异常，原有 34 对接触保留 |
| H610 局部断线与原地分段 | local-cuts.js | 两批各 15 个网络，新增断路分别为 15 和 0，保留原板 34 对接触提示 |
| 历史记录回放 | X86-PC 样例 | 处理 16,076 条删除记录，列出仍待核查的几何告警 |

退出码按命令区分。普通 diff 的 0 表示未发现差异，1 表示连线变化，3 表示仅改名或铜层证据不足。带保护的 diff 和 verify 用 4 表示规则违例。契约验证和单板 inspect 用 3 表示铜证据不足。2 表示输入或运行失败。5 表示检测到物理异常，优先于逻辑差异。普通 diff 检查候选焊盘冲突和可比板之间的新增断路、短路，inspect 列出整板结果，契约验证默认检查整板焊盘冲突和疑似短路，板文件冻结时默认保持已连通的保护网络。开启实铜要求后核对所有受保护网络的连通。纯网表 inspect 只报告逻辑统计。

遇到非实心填充、无法解析的铜层描边、缺少实际铺铜结果的具名区域，或无法确认导通的非镀孔焊盘时，查看 `copper.unsupported` 中的图元与源行号。契约会在 `indeterminate` 中列出 `UNSUPPORTED_COPPER`，请勿把退出码 3 当作放行。已确认的物理异常优先报 5。详见[串口反例与边界](pintrace/VALIDATION.md#uart-audit)。

## 回归测试

```powershell
node --test pintrace/tests.js pintrace/*.test.js
node pintrace/agent-check.js
python pintrace/check-browser.py
```

浏览器测试默认启动隔离配置的 Chrome，可追加浏览器 exe 的完整路径。修改网表示例后执行 `node pintrace/build-samples.js`。参见[设计与范围](pintrace/DESIGN.md)。

## 使用边界

仅支持已验证的 UTF-8 Protel2 和部分 .epcb2 记录。位号重排、跨页导出范围改变或器件换型需人工确认。铜连通是基于已识别几何的估算。支持部分直线、弧线、过孔、填充与铺铜记录。圆弧离散、焊盘近似、区域采样、重复脚号和缺失封装都可能造成漏报或误报。板图为定位示意，保留原理图评审、客户端 DRC 和实物验证。

## 许可与来源

PinTrace 采用 [MIT 许可证](LICENSE)，版权归 Ac1ssej 所有。仓库中的教学输入为本项目编写。用于实测的第三方板卡样例和嘉立创客户端均不随仓库分发，分别适用其原有许可与使用条款。

项目首批提交在本地完成后发布，开发过程使用了 Codex 等 AI 工具。公开历史保留各次提交的原始时间和文件内容，初始空提交使用 GitHub 隐私邮箱。
