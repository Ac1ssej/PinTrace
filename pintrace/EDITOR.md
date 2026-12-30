# 在嘉立创 EDA 专业版内联合复核

从原理图或 PCB 发起检查。扩展会切换到同一块板关联的图页和 PCB，最后停留在 PCB。它读取当前工程，改变活动文档、视口和选中状态。扩展不调用改线、导入变更或保存工程接口。契约和报告由用户另存。

## 安装和操作

在仓库根目录用 Python 3 运行 `python pintrace/build-extension.py`。默认生成 `PinTrace.eext`，文件已存在时会中止，可在命令后指定新文件名。构建仅使用标准库。菜单清单和入口格式参考 [EasyEDA Pro 扩展 SDK](https://github.com/easyeda/pro-api-sdk)。

1. 在专业版扩展管理中导入本地 `.eext` 并启用。先在工程副本里试用。清单声明适用于 `^4.1.128`，测试客户端为 4.1.128。
2. **改板前**，在关联的图页或 PCB 中打开 PinTrace → 冻结改前契约。输入例如 `保护 J1，允许在 TX 上新增 TP1-1，要求物理铜连通`。核对规则、引脚数和指纹，确认后另存。基准有图板差异、可见铜故障或证据不足时无法冻结。指纹用于识别对应的快照，不能证明其来源或生成时间。
3. **改板后**，选择 PinTrace → 联合复核与定位，选回改前契约。查看结论和前三条明细。出现可定位对象时，输入编号，程序会再次检查工程、网表和 PCB，导航并核对选中列表。每页最多六个对象，有下一页时输入 0 翻页。定位其他对象请再次执行复核。
4. 选择 PinTrace → 导出联合报告，再选原契约。该操作重新读取当前设计并导出完整 [JSON 报告](JOINT.md)。如果中途又改过文件，导出内容对应最新复核。遇到无法识别的图元、缺少封装或快照变化，请查明原因后重试。仍需另行运行原生 ERC / DRC。

### 从文本冻结与桌面验收

1.0.3 新增 **从约定文本冻结**。把上面的约定单独存成 UTF-8 的 `.txt`（不超过 16 KiB），在基准工程的图页或 PCB 选择该命令，选取文本，核对规则与指纹后再保存。该入口与手输使用相同的基准检查，确认后会再次检查快照。文本只是规则，复核时仍须选择生成的 JSON 契约。

**2026-12-30 桌面实测**　Windows 专业版 4.1.128。1.0.2 手输时从 P1 切到了 PCB2，点击确认后仍停留在输入框，原因未定。1.0.3 将后续弹窗移出按钮回调的同步执行段，重复回调只处理一次。桌面验证使用 1.0.3 的文本入口，尚未验证新版本手输框能否解决原问题。

Skydive 在同一客户端更新并启用 1.0.3，外部交互保持关闭。在基准副本读取约定文本，首次预览用 Esc 取消，第二次核对同一指纹 `f14ded13`、4 个引脚，保存一次。三个独立的 `RA6E2.eprj3` 副本沿用这份契约。[客户端登记及导出摘要](evidence/GUI-exports.json)记录了文件摘要。使用下方命令对照 UART 实验复算，三份报告都通过校验。

| GUI 复核阶段 | 图板逻辑 | 联合码 | 结果 |
|---|---|---:|---|
| baseline | 一致 | 0 | 原接法 |
| swapped | 一致 | 4 | J1-3 与 J1-4 互换一次，两侧各两个引脚，分别报告网名与路径，共 8 条 |
| repaired | 一致 | 0 | 恢复接法，保留 TX 上的 TP1-1 |

Skydive 观察到菜单选择编号 1 后居中选中 J1-3（RX，400、400 mil），再次复核选择编号 3 后选中底层 RX 走线。落盘板文件也能复算出该位置和该线段，起点 (400,400)、终点 (500,500) mil，宽 10 mil，长约 141.4 mil。现场没有保存截图，文件本身无法证明菜单点击或实际选中。本次桌面检查没有运行原生 DRC。

若要独立核对桌面导出，先把 UART 实验的 `baseline`、`swapped`、`repaired` 三个目录复制到一个新的目录。用 GUI 在基准上冻结 `contract.json`，逐一导出 `baseline.json`、`swapped.json`、`repaired.json`，四个文件都放在新目录顶层。按下例把 `$uart` 指向原始 UART 实验、`$gui` 指向新目录。

```powershell
node pintrace/gui-check.js --exports "$uart" "$gui"
```

该命令核对工程索引、板和图页摘要、契约、问题、许可变更及铜检查摘要。预期为 0、4、0。导出结果只能证明文件内容，安装过程和实际选择仍需另行观察。若当前可见测试会话的版本与源码清单相同，以下只读命令可以额外核对扩展注册和实选 ID。先在接反副本中用菜单定位 J1-3，不要手动改选。将 `$sessionId` 设为此可见会话的 ID。未另存报告时可把报告路径替换为 `-`。

```powershell
node pintrace/gui-check.js "$eda" "$uart" "$sessionId" "$gui/swapped/RA6E2.eprj3" swapped "$gui/contract.json" "$gui/swapped.json" pad J1-3
```

### 在改板前约定改名

以 `保护 J1，允许将 TX 改名为 DBG_TX，要求物理铜连通` 为例，冻结时工程应仍使用 TX。菜单先验证约定的名字和范围，再按原名检查改前图板及铜证据。未来的例外不能豁免基准错误。确认保存后，候选原理图和 PCB 都应使用 DBG_TX。仅改一侧时，联合检查返回 4。请在确认框核对这条改名要求。

### 如何解释定位

- 原理图采用 Protel2 网表。原理图问题按引脚对应到 PCB，无法定位到原理图导线。不存在的焊盘没有可选对象。
- 使用[板文档源码](https://prodocs.lceda.cn/cn/api/reference/pro-api.sys_filemanager.getdocumentsource.html)与工程内的[封装源码](https://prodocs.lceda.cn/cn/api/reference/pro-api.lib_footprint.getdocumentsource.html)。若器件未显式指定封装，读取实时元件的封装关联。编辑器报告行号属于组装后的内存快照，可能不同于落盘文件。用位号、层、网络和坐标交叉确认。
- 菜单列出问题对应的焊盘、可识别的 LINE / ARC，以及端点落在该焊盘中心 0.05 mil 以内的同层同网走线。后者用于跟踪信号方向，单凭相邻关系不能断言走线有错。边缘接入、铺铜和缺失图元可能没有可选走线。视口以走线端点中点为中心，弧线可能有部分超出视野。
- [导航](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.navigatetoregion.html)成功后还会按图元 ID 回读核对。引脚匹配要求位号下的焊盘号和坐标唯一。读取和选择之间没有事务锁，操作时请勿同时修改工程。

## 验证记录和复现

2026-12-30，在 Windows、Node.js 24.17.0、专业版 4.1.128 对 [UART 实验](UART.md) 的四个独立副本执行下列测试。每个阶段都读取同一份旧契约 `f14ded13`。基准还从编辑器重新冻结一次，指纹相同。扩展 1.0.1 另在未改名的基准上从 PCB 入口冻结 TX → DBG_TX，所得指纹 `0d35da97` 与从落盘基准计算的结果一致。这个额外步骤只生成未来约定，没有改动工程。

| 阶段 | 图板逻辑 | PCB 单独检查码 | 联合码 | 选中回读 |
|---|---|---:|---:|---|
| 基准 | 一致 | 0 | 0 | 无需定位 |
| TX 加 TP1-1 | 一致 | 0 | 0 | 无需定位 |
| 同步接反 | 一致 | 0 | 4 | J1-3 (400,400)、J1-4 (400,500)、底层 RX 和顶层 TX，四次各选中一个不同 ID |
| 保留测试点修复 | 一致 | 0 | 0 | 无需定位 |

**无界面实测边界**　`editor-check.js` 读取解包后的菜单入口，用专用无界面会话执行。工程关联、原理图同步与导出、板图与封装读取、导航、选择和选中回读都由客户端完成。弹窗、文件选择和另存用内存适配器代答。1.0.3 两个冻结入口的指纹均为 `f14ded13`。该脚本没有重新运行原生 DRC。离线页面只复算文件。

先按 [UART.md](UART.md) 生成四个阶段的本地实验目录，将下例的 `$uart` 指向它，`$eda` 指向客户端可执行文件。测试程序只适用于该实验，包含实验图页 ID，输入的解包脚本应由本仓库构建。每次选用新的输出目录。

```powershell
python pintrace/build-extension.py
python -m zipfile -e PinTrace.eext .local-check/editor-package
node pintrace/check-extension.js .local-check/editor-package
node pintrace/editor-check.js "$eda" "$uart" .local-check/editor-package/dist/index.js .local-check/editor-run
node pintrace/uart-check.js "$uart"
python pintrace/check-joint-browser.py "$uart"
```

每个阶段的 `menu-result.json` 留在副本内。不要将整个工程、真实器件库或包含私有网名的诊断报告上传到公开仓库。
