# PinTrace · 嘉立创 EDA 改板复核

#嘉立创EDA AI生态热身赛

改板时只想给 TX 加一个测试点，怎样确认原有接口没被误改？PinTrace 从原理图和 PCB 读取引脚连接，区分计划内的新增和意外换线。在有走线的板文件中，还会核对**焊盘声明的网名**与**落在焊盘中心的走线端点网名**，标出坐标和源文件行号。

面向硬件开发者、板卡评审人员和 AI 改板流程。工具生态赛道，开发过程有 AI 辅助。运行时不依赖模型、云端账号或付费 API。浏览器比较在本地进行。CLI 联动依赖嘉立创专业版。

## 60 秒试用

双击 [pintrace/index.html](pintrace/index.html)，无需安装软件或启动服务器。

1. 打开“焊盘与走线”，选中 J1-3，切换基准版与新版。两边网络数都没变，焊盘网名与原走线却出现冲突。鼠标滚轮缩放、拖动平移，点击“定位”放大。
2. 选“按计划新增”。锁定 J1，允许 TP1-1 接入 TX，保护通过，报告仍显示新增引脚。
3. 选“测试点 + 误换线”。同一规则接受新增测试点，指出 J1-3、J1-4 意外换线。
4. 点“导入工程 / 配置保护”，选择两版 .epcb2 或 Protel2 .net，填入器件位号或脚号。板文件在文件夹工程的 pcb 目录里，请勿选择 .eprj3 索引。右侧可按位号搜焊盘，导出 JSON 保留结果。

内置演示是合成数据，板图为位置示意。真实工程可用以下方式复现。第三方样例不随代码分发。

## 三种运行方式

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

### 2. 复现公开工程中的故障注入

```powershell
python pintrace/fetch-examples.py
node pintrace/replay.js .local-check
node pintrace/experiment.js .local-check
node pintrace/make-demo.js .local-check/PCB1.epcb2 RA6E2-review.html
```

下载约 81 MB 的[公开板文件](https://github.com/easyeda/easyeda-viewer/tree/6afb7258e8e46bd636240e8113a48a883f9488f8/samples)并核对摘要。打开生成的 RA6E2-review.html，对照原版和只调换 USB1-5、USB1-6 网名的内存副本。该单页包含第三方样例，仅作本地复现。实测数据和局限见[验证报告](pintrace/VALIDATION.md)。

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

## 目标验收表

| 目标 | 复现入口 | 预期结果 |
|---|---|---|
| 保留计划内的新增 | planned | 退出 0，accepted 列出 TP1-1 |
| 阻止夹带换线 | mixed | 退出 4，violations 包含 TX 和 RX |
| 识别网络意外合并 | merged | 退出 1，GND 合入原 3V3 端点 |
| 区分改名和连接变化 | renamed | 退出 3，仅 TX 更名为 UART_TX |
| 排除无变化情况 | base 对 base | 退出 0，same |
| 错误输入中止 | 把基准文件换成 pintrace/engine.js | 退出 2，报告行号 |
| 焊盘坐标及走线网名复核 | replay.js | RA6E2 命中 USB1-5、USB1-6，H610 命中 Q135-1 |
| 实机交叉核对 | project.js | 原理图导出与 PCB2 的已连接端点一致 |
| 逐引脚变更测试 | experiment.js | 170 次目标变更与 30 次对照，打印逐类统计 |
| 不支持的记录 | X86-PC 样例 | 对空 PAD_NET 中止，提示兼容性限制 |

退出码 5 表示新版出现端点网名冲突，优先于其他正常比较结果。保护模式只根据端点冲突与保护条件决定是否拦截，普通模式另区分连接变化和改名。退出 2 表示运行或输入失败。若只检查未覆盖的网络，不能由退出码推断整板通过。

## 回归测试

```powershell
node --test pintrace/tests.js pintrace/*.test.js
python pintrace/check-browser.py
```

浏览器测试默认启动隔离配置的 Chrome，可追加浏览器 exe 的完整路径。修改网表示例后执行 `node pintrace/build-samples.js`。参见[设计与范围](pintrace/DESIGN.md)。

## 使用边界

仅支持已验证的 UTF-8 Protel2 和部分 .epcb2 记录。位号重排、跨页导出范围改变或器件换型需人工确认。走线检查只取同面、中心距离不超过 0.02 mil 的外层直线或弧线端点。没有端点命中的焊盘没有经过该项验证。板图不覆盖完整铜皮、内层、过孔网络或真实电气连通性。保留原理图评审和 DRC。

## 许可与来源

PinTrace 采用 [MIT 许可证](LICENSE)，版权归 Ac1ssej 所有。仓库中的教学输入为本项目编写。用于实测的第三方板卡样例和嘉立创客户端均不随仓库分发，分别适用其原有许可与使用条款。

项目首批提交在本地完成后发布，开发过程使用了 Codex。公开历史保留各次提交的原始时间和文件内容，初始空提交使用 GitHub 隐私邮箱。
