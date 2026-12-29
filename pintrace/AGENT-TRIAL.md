# 跨模型工具调用复测

从同一 Git 提交开始，用 Node.js 24 在各自独立的目录生成合成案例。例如在仓库根目录运行 `node pintrace/agent-cases.js .local-check/trial-a`，要求 .local-check 已存在，trial-a 尚未创建。另一名测试者使用另一个新目录。两边清单为相对路径，manifest.json SHA-256 应为 `5fc0132819d1ac873cf354cd5bebbb3d8b41f5e705d62c74f4e0055bc2f7abe9`。输入来源见 [agent-cases.js](agent-cases.js)。

## 统一任务提示

> 你是一次 PCB 改板的复核员。读取指定目录内的 manifest.json。核对每份输入的 SHA-256。对 A 至 F 的每组候选，逐字使用给定 intent，独立调用 PinTrace CLI diff 和本地 MCP stdio 的 pintrace_diff。使用原始结果判定两条通路是否一致。每例给出工具码、契约结论、可否放行、具体脚号或网络、支撑判断的字段，以及最小修正或所需补证。不得改写输入、放宽规则或将程序成功执行视作改板通过。失败的尝试也请记录。若缺少原生 DRC 数据，请明确说明。

## 复现与记录

1. 记录 Git 完整提交、厂商、模型、档位、宿主、Node 版本、原始提示和输入清单摘要。不要提交账号、绝对路径、会话凭据或私有工程。
2. CLI 在仓库根目录使用 `node pintrace/cli.js diff <before> <after> --intent <原文>`，将每个参数单独传入。保留 stdout、stderr 和退出码。
3. 使用 `node pintrace/mcp.js`，按顺序发送 initialize、notifications/initialized、tools/list 和六次 tools/call。参数为 beforePath、afterPath、intent。路径从清单所在目录解析。记录真实请求、响应、工具返回的 exitCode 和 verification。MCP 进程退出码不能代表单个案例的判定。
4. 使用 Git 提交和清单摘要配对，逐项比对放行、拒绝、证据不足和具体原因。模型自主编写 stdio 客户端时，应说明调用方式。这不证明宿主的原生 MCP 安装、模型厂商认证或所有版本兼容。项目自身的 `node pintrace/agent-check.js` 为无模型传输测试，不计入模型实测。
