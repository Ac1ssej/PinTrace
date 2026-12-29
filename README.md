# PinTrace · 嘉立创 EDA 接口保护与改板复核

#嘉立创EDA AI生态热身赛

用来核对改板时哪些变化符合计划、哪些影响了已约定的接口。支持嘉立创 EDA 专业版文件夹工程 pcb 目录下的 .epcb2 板文件和导出的 Protel2 网表。请选具体的板文件，不要选 .eprj3 索引。程序只读文件，按位号和脚号比较网络归属。

**状态**　技术验证版。已读取 RA6E2 四个板文件与 H610 主板样例，详见[工程实测与复现](pintrace/VALIDATION.md)。编辑器 CLI 仅做模拟测试，未完成实机验收，尚未报名。开发过程有 AI 辅助。

## 立即试用

解压后双击 [pintrace/index.html](pintrace/index.html)。网页无需服务器，演示用手写数据，分析在本地完成。

1. 点“仅新增测试点”。保护 J1，允许 TP1-1 接入 TX，保护检查通过，全板差异仍会列出新增点。
2. 点“新增测试点 + 误换线”。同样的规则下，J1-3、J1-4 换线被拦下，测试点仍标为符合计划。
3. 两边各打开一个自己的文件，输入要保护的器件或脚号。保护项会锁定原网络名称和同网引脚，纯改名也会触发保护。两栏留空时只比较已连接的引脚。

允许项必须是基准版未出现的新引脚，格式如 TP1-1=TX，且 TX 必须在保护范围内。允许项不要求一定新增。保护通过只代表选中范围满足条件，未保护的网络仍可能有变化。空网络引脚只在板文件中可见，若锁定它们而新版未提供记录，会要求复核。

## 命令行复现

使用 Node.js 22 或 24，无第三方依赖。以下命令从仓库根目录运行，先进入子目录。命令行输出 JSON，退出码用于自动化检查。

```powershell
cd pintrace
node --test tests.js capture.test.js pcb.test.js guard.test.js
node cli.js examples/base.net examples/planned.net --protect J1 --allow TP1-1=TX
node cli.js examples/base.net examples/mixed.net --protect J1 --allow TP1-1=TX
node cli.js examples/base.net examples/swap.net
node cli.js examples/base.net examples/merged.net
node cli.js examples/base.net examples/renamed.net
node cli.js examples/base.net examples/base.net
```

| 验收项 | 预期与观察方法 | 状态 |
|---|---|---|
| 允许新增 planned | 保护模式退出 0，guard.accepted 列出 TP1-1 | 样例通过 |
| 混合改动 mixed | 保护模式退出 4，guard.violations 包含 TX 和 RX，完整状态仍为 changed | 样例通过 |
| 实际板文件 | 见[实测记录](pintrace/VALIDATION.md)，包含一个不支持的样例 | 部分格式支持 |
| 串口互换 swap | 退出 1，moved 中 J1-3 从 TX 到 RX，J1-4 相反 | 样例通过 |
| 电源网误合并 merged | 退出 1，merges 中同一个 GND 收入原 3V3 和 GND 的端点 | 样例通过 |
| 仅改名 renamed | 退出 3，TX 变为 UART_TX，renames 长度 1，无拆分合并 | 样例通过 |
| 输入一致 base | 退出 0，状态 same | 样例通过 |
| 异常输入 | 运行 node cli.js examples/base.net engine.js，退出 2，标注错误位置 | 见测试 |
| 真机采集 | 同步成功后生成可再读取的 .net，异常时不写文件 | 模拟通过，实机待测 |

指定 --protect 时根据保护结果退出，0 为保护通过，4 为违反规则。未指定时按全板差异退出，0 为相同，1 为连接变化，3 为仅改名。两种模式的输入错误均退出 2。

可选浏览器检查需要 Python 3.10+ 和 Chrome。运行 `python check-browser.py`，浏览器非默认位置时追加可执行文件完整路径。修改样例后运行 `node build-samples.js` 重新生成网页数据。

## 连接嘉立创 EDA 专业版，待实机验证

参考[嘉立创命令行客户端指南](https://prodocs.lceda.cn/cn/api/guide/cli.html)。先用支持 waitForAllDocsConsistent 的新版客户端，打开自己的测试工程并激活原理图。以下命令在 pintrace 目录执行，示意会话号 12 需换为实际值。

```powershell
$eda = 'C:\Program Files\lceda-pro\lceda-pro.exe'
& $eda session list
node capture.js "$eda" 12 before.net
# 在编辑器中切换至另一版本，检查会话号和当前原理图
node capture.js "$eda" 12 after.net
node cli.js before.net after.net
```

capture.js 调用 export.js，等画布同步后以 Protel2 导出当前原理图。只写新文件，遇到同名文件即停止。请先核对两份快照中的网络数、位号、页范围，再与编辑器逐项比对。若客户端返回格式不同，保留错误信息用于适配。可直接通过页面载入手工导出的 Protel2 网表。

## 边界

- 用网络内的位号和脚号集合判断变化，不比较坐标、参数或器件型号。引脚所属网络变化与网络拆分、合并可能描述的是同一次改动。参见[设计说明](pintrace/DESIGN.md)。
- Protel2 支持以独立括号标明的网络块，忽略方括号器件块。位号和脚号仅支持英文字母、数字、下划线、点和美元符号，中间用单个连字符连接。板文件中同脚同网的多个焊盘合并计数，冲突映射和空 PAD_NET 记录会中止解析。两类输入都要求 UTF-8。
- 重新编号可能被识别为删除与新增。纯改名仍可能影响外部约束。任何结果都需要对照设计意图复核，不能据此判定电路安全或板卡可投产。
- 不要将非公开工程、导出物或带个人路径的日志提交到公开仓库。
