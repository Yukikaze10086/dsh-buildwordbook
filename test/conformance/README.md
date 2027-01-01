# 2.2.1 Conformance 与契约基线

本目录是 **全面黑盒 conformance 门禁 + golden 行为基线**：

- **覆盖门禁**：自动加载 `cases/*.mjs`；每个 case 声明 `covers.tools` / `covers.panelActions`，harness 校验“声明 ⊆ 实际执行”，并强制聚合后的已覆盖工具集合 === `TOOL_CATALOG` 的 **20 个全局工具**、已覆盖面板动作集合 === `PANEL_ACTIONS` 的 **21 个面板动作**（缺一、未知项或声明未执行都失败）。
- **契约快照**：`contracts.snapshot.json` 是运行时公共契约快照（20 工具 / 21 面板动作 / 错误码 / 权限常量 / 元数据说明），由 `node scripts/generate-contracts-snapshot.mjs --write` 重新生成；`test/conformance/run.mjs` 与 `test/suites/r0-contract-snapshot.mjs` 会比对，不一致即失败。
- **行为基线**：`golden/` 保存全部黑盒用例归一化后的结构化观测值；由 `node test/conformance/run.mjs --write-golden` 记录，日常 `node test/conformance/run.mjs` 重放比对。golden 中只保留确定性的观测项：临时路径、会话 id、随机 SID、票号/声明号/grant/batch id、时间戳与 mtime 都会替换为稳定占位符（多 workspace 按创建顺序分别编号）；对象键排序。对称关系展示方向等不稳定输出在 case 中做稳定化后再观测。
- **显式 V2 隔离工作区**：conformance 夹具（`support.mjs`）不依赖 `test/support/workspace.mjs` 的默认布局，始终用 `ensureWorkspaceV2` 建独立临时 V2 工作区和独立插件数据目录；写/删/导出/apply 只发生在临时副本内，不触碰真实工作区或宿主 profile。
- **生产约束**：用例以 `strictTickets:true` + `twoPhase:'enforce'` 启动（`layout:'v2'`），写工具走真实 claim-first 票据流（或明确验证缺票拒绝）；面板动作经真实 `handlePanelRequest` 执行（`status/list/read/write/delete/export/validate/features/groups/locate/revisions/adjudicate/migrate/catalog/ai_info/applyPlan/optimizerSignal/applyGrant/applyExecute/modelSelect/declarations` 共 21 个）。
- **观测与断言**：读写/删/恢复/导出/apply 等用例带 `checks` 状态断言（如缺票不落盘、越界导出被拒且无产物、软删进回收站并可恢复、grant 一次性且重复执行无副作用）；失败时用例输出 `firstDiff`。
- **运行**：`node test/conformance/run.mjs`（只读比对）；`node test/conformance/run.mjs --write-golden`（重记基线）；`node test/conformance/run.mjs --report test/conformance/parity-report.json` 刷新 `parity-report.json`（`scripts/verify.mjs` 已带该参数）。报告含契约快照结果、各用例状态、覆盖声明/实际执行集合、缺失与未知项。

`boundary-baseline.json` 是架构边界历史遗留 allowlist（只允许存量，新增违规失败）。

重记 golden 只允许在明确的契约/行为变更后由授权者执行；日常 verify 只读比对。
