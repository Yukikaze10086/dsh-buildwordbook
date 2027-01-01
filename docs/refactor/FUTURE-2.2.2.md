# 2.2.2 未来更新路径（冻结能力恢复路线）

> 2.2.1 按用户 2026-12-30 裁决，从当前代码移除了「设定补完专家」与「增强层」及关联实现；它们不是被丢弃，而是保留在 `测试沙箱\2.2.2\插件代码` 的 `2.2.2` 分支继续演进。
> 2.2.1 仓库中的 `future/2.2.2` 分支保存了移除前的完整快照（含测试与实现）。

## 当前已移除（2.2.1 不再提供）

### 设定补完专家（completer）

- `wb_expert_start` 不再接受 `role=completer`；`role` 仅保留 curator / optimizer / helper / source-reader。
- 移除 `presets/completer.mjs`、专家注册表中的补完专家、补完权限白名单、补完任务提示词。
- 移除面板动作 `completerGrant` 与客户端「授权补完专家」；移除 `completer_grants` 表与创建/校验/消费函数；旧控制面库打开时会删除该表。
- 旧库历史数据不在 2.2.1 中继续提供补完授权；需要保留历史的用户请先备份插件数据目录或使用 2.2.2 分支。

### 增强层（增强页 / 增强类型）

- 删除 `src/application/pages/`、`src/domain/pages/` 与 page builder preset `enhancement-page-builder`。
- 移除 `wb_curate_page_*`、`wb_page_draft_*`、`wb_opt_page_audit` 工具及 page 任务/面板 `page` 动作。
- 移除页面 apply target（`page_entry`）、page revision 历史、page 文件/JSON/HTML 导出、`pageView` 导出参数及页面阅读/动态执行 UI。
- 移除 `enhancementTypes`、`bookTemplate` 设置与 `BOOK_TEMPLATES`；提示词页只保留提示词显示框、四种注入预设、清空/恢复默认/保存设置。
- 移除或随增强层删除的领域技能：`trpg-rulebook-editing`、`trpg-module-editing`、`game-setting-editing`、`novel-character-editing`、`enhancement-page-cross-audit`。保留 `worldbook`、`setting-gap-necessity-audit`、`setting-evolution-audit`。
- 工作区中已有的 `增强页/`、`page.json`、`_draft/` 文件不会被删除或读取；2.2.1 不再创建、更新或导出它们。

### 聚合子代理 + 独立交叉审核

- 该设计从未进入运行时实现；现明确列为 2.2.2 之后的候选方向，设计稿保留在仓库报告目录（不随 2.2.1 插件包路由）。

## 2.2.1 的接口与数据结构变化

- 全局工具 20 个（含 2.2.1 新增 `wb_ticket`）；面板动作 21 个（移除 `page`、`completerGrant` 后为 20，再增 `declarations` 到 21）。
- Bundled skills 从 8 个降为 3 个；Expert presets 从 6 个降为 4 个；专家角色从 6 个降为 4 个。
- 提示词设置文件不再写入 `enhancementTypes`；`bookTemplate` 不再被识别。
- 插件控制面 DB（plugin-db）为 schema v5（2026-12-30 新增 `session_states`）；打开 v1~v4 旧库自动迁移/备份，打开旧库时删除 `completer_grants` 及索引。
- 修复：只读组计数改为 `countEntriesReadOnly`（无 WAL 走 immutable，存在 WAL 时用临时副本），不再触碰其他组库的 `-wal/-shm`（r98）。

## 2.2.2 恢复顺序（建议）

1. 从 `测试沙箱\2.2.2\插件代码` 的 `2.2.2` 分支起步；该分支保存移除前完整代码。先合并 2.2.1 的 `-shm` 修复与模型卡清理（若需要）。
2. 补完专家：重新设计可信授权链（用户确认 → 独立 apply grant → 受控写回），不要把旧的自报 `decisionRef` 直接恢复；旧 `completer.mjs` 只作设计参考。
3. 增强层：先确定产品边界（是否恢复增强页、类型模板、Profile/typed payload、可见性三轴），再恢复 `application/pages`、`domain/pages`、page builder、工具、面板、导出与测试。
4. 增强类型/模板：在设置 schema 中重新加入 `enhancementTypes` / `bookTemplate` 时，写迁移与设置拒绝/兼容测试；提示词页恢复相应下拉与测试。
5. 聚合子代理/交叉审核：以报告《聚合子代理-与交叉审核设计》为基础另立里程碑，不直接回填 2.2.1。
6. 其他后续（不属于 2.2.1）：工作票 v2 进阶、快速模式完整化、EX-01/03、MOD-01/03 等按 `docs/refactor/BACKLOG-2.2-POST.md` 管理；**V1 运行时兼容层已于 2026-12-31 按用户裁决删除**（2.2+ 只兼容 DB schema，旧工作区靠离线迁移），不再属于后续。

## 验证基线

- 2.2.1 当前完整测试与构建号见 `docs/refactor/HANDOFF-2.2.1.md` 与 `test-results.json`（2027-01-01 更新，客户端构建 `2027-01-01.16`）。
- 2.2.2 沙箱：`测试沙箱\2.2.2\插件代码` 为独立 git 仓库/分支 `2.2.2`，保留移除前代码。
