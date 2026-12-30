# PinTrace 原理图 + PCB 联合审查引擎（`pintrace/joint.js`）

`pintrace/joint.js` 提供 Node.js 与独立浏览器通用的原理图 + PCB 联合审查引擎，导出全局 `const JointReview` 与 CommonJS `module.exports`。引擎零外部依赖，直接复用已有的 `PinTrace`（`engine.js`）与 `ChainEngine`（`chain.js`）。

## 1. 使用方式

可以打开[离线页面](joint.html)，使用[专业版扩展](EDITOR.md)，或在仓库根目录运行下面的命令。基准应来自改板之前。

```powershell
node pintrace/cli.js freeze before.epcb2 --intent "保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通" --out baseline.contract.json
node pintrace/cli.js joint baseline.contract.json current.net current.epcb2
```

MCP 的 `pintrace_joint_review` 依次接收 `contractPath`、`schematicPath`、`boardPath` 三个具名路径。读取返回 JSON 顶层的 `exitCode`。输入无效时 CLI 退出 2，MCP 返回工具错误。离线网页仅在本机读取文件，任一输入变化都会清除旧结论。

### Node.js

```js
const JointReview = require('./pintrace/joint');
const report = JointReview.review(contract, schematicNetText, pcbEpcb2Text);
```

### 独立浏览器

按既有依赖顺序引入脚本，最后加载 `joint.js`：

```html
<script src="copper.js"></script>
<script src="pcb.js"></script>
<script src="chain.js"></script>
<script src="intent.js"></script>
<script src="engine.js"></script>
<script src="joint.js"></script>
```

加载后可直接调用全局 `JointReview.review(contract, schematicText, pcbText)`。

### 参数约定与非法输入抛错

`JointReview.review(contract, schematicText, pcbText)` 接收 3 个必选参数：

1. `contract`：由改前基准冻结生成的既有 `pintrace.contract/v1` 契约对象。引擎**绝不**从候选原理图或 PCB 重冻契约；若契约为空、结构非法或 FNV-1a 指纹不匹配，直接抛错。
2. `schematicText`：当前候选工程导出的 **Protel2 (`.net`)** 原理图网表文本。若为空、非字符串、语法无效或误传 `.epcb2` 板文件，直接抛错。
3. `pcbText`：当前候选工程保存的 **嘉立创专业版 (`.epcb2`)** PCB 文件文本。若为空、非字符串、语法无效或误传 `.net` 网表，直接抛错。

---

## 2. 审查语义与判定优先级

联合复核用 `PinTrace.prepare(schematicText, pcbText)` 各解析一次，随后完成三项核验。

1. **图板逻辑比对（`comparison`，`side: "comparison"`）**：
   - 将当前原理图网表与当前 PCB 网表逐脚比对。
   - 任何单侧漂移（`SCH_PCB_PIN_NET_MISMATCH`、`SCH_PCB_PCB_ONLY_PIN`、`SCH_PCB_SCHEMATIC_ONLY_PIN`）或单侧改名未同步（`SCH_PCB_NET_NAME_MISMATCH`）均直接判定为 `FAIL`（`exitCode >= 4`），即使该改动在契约 `allow` 中获准，也必须图板双方同步一致才可通过。
2. **原理图历史契约核对（`schematic`，`side: "schematic"`，仅核对逻辑）**：
   - 使用原始 `contract` 核对锁定引脚、同网成员、多跳串联链路以及授权的 `addPins` / `removePins` / `renameNets` / `allowPinMoves`。
   - **空脚（NC）处理**：Protel2 `.net` 格式本身不列出未连接焊盘，因此契约中 `unconnected: true` 的空脚若在网表中缺失，记录在 `schematic.omittedNcPins` 并交由 PCB 侧核实其物理留存；但若原理图将空脚**意外接入某网络**，仍立即报 `NC_PIN_CONNECTED` 拦截；若原理图丢失**已连接**的锁定引脚，仍立即报 `MISSING_LOCKED_PIN` 拦截。
   - **物理项隔离**：仅物理几何能提供的 `NO_BOARD_GEOMETRY`、`NO_WIDTH_EVIDENCE` 记录在 `schematic.ignoredPhysicalIndeterminate`，保留在 PCB 侧强制检查。
3. **PCB 历史契约与整板实铜安全网（`pcb`，`side: "pcb"`）**：
   - 完整执行 `ChainEngine.verifyContract(contract, pcbParsed)`，覆盖逻辑锁定、空脚存在性、串联链路、授权改名/增删、`minWidthMil` 线宽下限、物理铜连通、异网短路、焊盘实铜冲突与未建模图元。
   - 额外通过 `PinTrace.inspectFile` 兜底检查整板实铜：即使受保护目标外的多脚网络存在物理断路（`PCB_PHYSICAL_OPEN_CIRCUIT`），或板面存在未布线（`UNROUTED_BOARD`）、未建模铜层图元（`UNSUPPORTED_COPPER`）、连通未定（`COPPER_INDETERMINATE`）、短路列表截断（`SHORTS_TRUNCATED`），也**绝不返回绿色通过**。

### 退出码与结论优先级

| `exitCode` | `verdict` | 触发条件（按优先级从高到低） |
| :--- | :--- | :--- |
| `5` | `FAIL` | PCB 存在物理实铜故障：`PAD_COPPER_CONFLICT`、`FOREIGN_COPPER_SHORT`、`PHYSICAL_OPEN_CIRCUIT`、`PCB_PHYSICAL_OPEN_CIRCUIT`、`SHORTS_TRUNCATED` |
| `4` | `FAIL` | 存在逻辑/契约违规、线宽违规（`TRACE_TOO_NARROW`）或图板逻辑分歧（`SCH_PCB_*`），包括双方同步接反（Silent Double-Fault） |
| `3` | `INDETERMINATE` | 无 4/5 级失败，但存在未决证据（未布线、未建模铜层图元、不完整走线等） |
| `0` | `PASS` | 图板一致、原理图逻辑符合契约、PCB 逻辑与实铜全部通过且无未决证据 |

---

### 残缺记录与冻结

铜层 LINE 缺少正线宽或有效端点、ARC 缺少必要几何参数、VIA 缺少有效直径或坐标等情况，会在报告中保留图元类型、原因和行号。无网名铜也参与这一检查。未发现更高优先级问题时，联合检查返回 3。图层缺失或类型无效时不推测其所在铜层。已删除或后续移到丝印层的走线不作为有效铜处理。

编辑器冻结要求改前图板联合核验通过。CLI 的 `freeze` 和 MCP 的 `pintrace_freeze_contract` 只读取一份输入，不能代替图板联合核验。遇到无法建模的直线、圆弧、过孔或缺失图层时，这两个导出入口也会拒绝生成契约，分别返回输入错误 2 和工具错误。纯网表仍可冻结逻辑约定。

## 3. 返回 JSON 结构

返回值严格保证纯 JSON 可序列化（无 `Map`/`Set` 或循环引用），顶层字段如下：

```json
{
  "schema": "pintrace.joint/v1",
  "contractFingerprint": "f14ded13",
  "exitCode": 0,
  "verdict": "PASS",
  "passed": true,
  "summary": {
    "status": "same",
    "logicalAligned": true,
    "issues": 0,
    "failures": 0,
    "indeterminate": 0,
    "schematicVerdict": "PASS",
    "pcbVerdict": "PASS",
    "pcbInspectExitCode": 0,
    "swaps": 0,
    "accepted": 1
  },
  "issues": [],
  "comparison": { "status": "same", "splits": [], "merges": [], "added": [], "removed": [], "renames": [], "moved": [] },
  "schematic": { "verdict": "PASS", "omittedNcPins": ["J1-1", "J1-2"], "ignoredPhysicalIndeterminate": ["NO_BOARD_GEOMETRY"], "violations": [], "accepted": [], "swaps": [], "indeterminate": [] },
  "pcb": { "verdict": "PASS", "inspectExitCode": 0, "violations": [], "accepted": [], "swaps": [], "indeterminate": [], "copper": {} }
}
```

`issues` 每项均包含 `code`、`severity`（`"error"` | `"indeterminate"`）、`side`（`"comparison"` | `"schematic"` | `"pcb"`）与中文 `message`，并按需附带 `pin`、`net`、`nets`、`line`、`lines`、`x`、`y`、`layer`、`expected`、`actual`、`floating`、`bridge`、`islands` 等定位字段，便于 CLI、MCP 与 EDA 界面直接跳转高亮。

---

### 网名与接线分开报告

自扩展 1.0.2 起，先用终点引脚、串联器件顺序和每个器件的进出脚匹配路径，再核对路径上各段网名。仅一侧忘记改名时，联合码仍为 4，报告给出图板网名分歧和未改侧的 `PIN_NET_CHANGED`。真正的换脚或串联器件反接会列出发生变化的路径。

同一路径中间或末段的网名不符时，`SIGNAL_CHAIN_NET_CHANGED` 中的 `pin` 为保护起点，`at` 为该段起始的串联器件出脚。坐标、行号和编辑器选择目标均按 `at` 查找。新旧网名见 `expected` 与 `actual`。

## 4. 验证记录

- 运行 `node --test pintrace/joint.test.js` 可验证基准空脚、合规加点、同步接反、单侧漂移、串联路径网名与定位、最小线宽、实铜故障、证据不足、非法输入及独立浏览器全局加载一致性。
- 实机串口复跑（只读 `.local-check/uart-7` + 固定 `contract.json` `f14ded13`）：
  - `baseline` → `exitCode=0, PASS`（`omittedNcPins: ["J1-1", "J1-2"]`）
  - `planned` → `exitCode=0, PASS`（双侧均接受 `ALLOWED_ADD TP1-1=TX`）
  - `swapped` → `exitCode=4, FAIL`（`logicalAligned=true`，`swaps=1`，8 条 `schematic`/`pcb` 违规精准拦截同步接反）
  - `repaired` → `exitCode=0, PASS`
  - 跨阶段单侧漂移复测（`planned.net` vs `baseline/PCB2.epcb2` 与 `swapped.net` vs `planned/PCB2.epcb2`）均返回 `exitCode=4, FAIL` 并准确输出 `side: "comparison"` 分歧定位。

---

## 5. 局限说明

1. **Protel2 `.net` 定位信息有限**：Protel2 网表不含原理图元件坐标与未连接空脚条目。原理图侧与图板分歧问题会优先借用 PCB 对应焊盘的 `x`/`y`/`layer`/`line` 供界面定位；若该引脚在 PCB 中也不存在，则仅提供 `pin`/`net`/`expected`/`actual`。
2. **仅校验逻辑与当前铜层模型，不替代原生 ERC/DRC**：联合审查不执行原理图电气规则检查（如电源方向、未驱动输入），也不替代嘉立创专业版原生间距/阻焊/工艺 DRC。
3. **带既有短路的旧板遵循严格契约口径**：`JointReview` 不豁免 PCB 既有异网短路或未建模铜层图元；若需在大板存量告警背景下做增量对比，应配合双板 `PinTrace.compare` 的 `copperReview` 使用。
