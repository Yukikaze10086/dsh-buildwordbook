# 2.2.1 之后的新功能 Backlog（冻结）

> 状态：G6（2.2.1 正式包验收）通过前**只记录、不实现**。来源：2.2.0 框架整合重构执行方案 §1.2、§9.4；日期：2026-12-28。

| ID | 内容 | 来源/触发 | 建议阶段 | 状态 |
|---|---|---|---|---|
| POST-01 | 外部审查 EX/MOD/PAGE 新能力 | 外部审查 | 分阶段 | **部分已落地**：2.2.1 已实现 EX-01/02/03/05 基础、MOD-01/02/03 基础与语义审计工具（见 HANDOFF 2026-12-31）；**剩余**：EX-02 UI 问题类型选项、EX-03 impact 进入 optimizer 增量 scope、EX-05 真实预算/恢复执行、MOD-02 taskProfile/audience/时效、九项 Skill；EX-04 与 PAGE-01~05 归档 2.2.2 |
| POST-02 | 九项专家 Skill、constrained-worldbuilding、Twinborn 试点 profile/typed payload | 新方案 | 2.2.2/后续 | **未创建**九项专项 Skill（R3 审计 9/9 未实装）；constrained-worldbuilding 随 completer 归档 2.2.2 |
| POST-03 | 新数据库表、schema 升级、plugin-db 新聚合、新面板动作、新工具名、新可见性枚举 | 执行方案 §1.2 | 独立版本 | parked |
| POST-04 | 模型卡片语义调整、UI 改版、开屏改版、定价/余额行为变化 | 执行方案 §1.2 | G7 后评估 | parked |
| POST-05 | 换 TypeScript、换框架/数据库、拆服务、引入 DI 框架 | 执行方案 §1.2 | 不在 2.2.x | parked |
| POST-06 | 修已知契约元数据漂移（`wb_lineage.actions` 缺 `timeline`、`wb_groups.actions` 缺 `promote`） | 执行方案 §6.1 | 单独 D 编号批准后 | **DONE 2026-12-30**（已补并重生成快照） |
| POST-07 | 设定补完专家（completer）及关联授权/写回：2.2.1 已移除；保留在 `测试沙箱\2.2.2` 的 `2.2.2` 分支与 `future/2.2.2` 快照分支。恢复必须先重做可信授权链、候选/草稿/受控 apply 边界，不能直接恢复自报 `decisionRef`。 | 用户 2026-12-30 裁决 | 2.2.2 独立里程碑 | frozen / removed from 2.2.1 |
| POST-08 | 增强层（增强页、page builder、增强类型/模板、page apply/export、领域技能及面板/提示词关联）：2.2.1 已移除；保留在 2.2.2 分支。恢复前先定产品边界，再按页面模块→工具→面板→导出/apply 的顺序回填。 | 用户 2026-12-30 裁决 | 2.2.2 独立里程碑 | frozen / removed from 2.2.1 |
| POST-09 | 聚合子代理 + 独立交叉审核：设计稿未进入运行时；不随 2.2.1 路由。 | 2026-12-07 设计报告 | 2.2.2 之后另立里程碑 | parked |

## 记录规则

重构过程中想到的新功能/新字段/新优化一律追加本表，不写入迁移 PR。每条记录来源、建议阶段与回滚/迁移需求；G6 后按 G7 规则只在新框架模块中立项。
