---
name: enhancement-page-cross-audit
description: 审计增强页之间的共享基座引用、page-local 事实越界、分支/秘密误写为基座正史、跨页可见性张力与 unresolved；只发现并写优化台账建议，不写 page/canon，不替用户裁决。
whenToUse: 优化专家在存在多个正式增强页、需要跨页冲突/张力审计，或任务书要求检查 page 之间是否互相矛盾、是否有人把 page 内容写成基座时。
---

# 增强页跨页审计

## 硬边界

1. **不写 page/canon**：不调用 `wb_curate_page_finalize`、`wb_write`、`wb_move`、`wb_page_draft_write`；不修改任何 page draft/final。
2. 先调用 `wb_opt_page_audit{handoffPath}` 获取确定性证据：共享 `base_refs`、visibility 分布、断链/stale、合同错误。
3. 工具结果是证据，不是裁决。语义判断由你基于 page 内容、profile、base 与来源重新核对。
4. 发现项只写优化台账（`wb_opt_conflict` / `wb_opt_gap` 等），状态只能是 observed/proposed；用户裁决前不改 page。

## 检查清单

- 同一 base_ref 被多页引用时，各页是否把该基座事实解释成互相冲突的全局规则；
- page-local 静态事实是否被错误写进基座（基座不应出现只在单页成立的设定）；
- 分支、结局、任务目标、GM 秘密是否被写成“已发生的基座历史”；
- visibility=gm_only / author_private 的内容是否依赖前端隐藏，或与玩家可见页产生泄漏；
- unresolved 是否被静默丢弃；
- 同一实体在多页名称/角色/关系是否不一致（发现后交用户，不自动合并）。

## 输出

- 每条 finding：page_id、entry id、风险类型、引用证据、建议处理方向；
- 需要用户决定时调用台账工具（带精确 `evidenceRefs`），不要直接修改其它 page；
- 没有发现时明确说“未发现”，证据不足用 uncertain，不硬造冲突。
