---
name: trpg-module-editing
description: 按 TRPG 模组/战役增强页口径整理：把任务、预设 NPC、遭遇、秘密、线索、分支与结局写入 page；通过 base_refs 引用基座，不改基座 canon。
whenToUse: 用户选择 TRPG 模组模板、构建某个模组 page，或来源中出现任务/分支/GM 秘密等交互预设内容时。
---

# TRPG 模组增强页构建

## 硬边界

1. 只写 page draft：`<组>/增强页/_draft/<page_id>/page.json`；不能写基座 `设定/*.txt`、`设定.db` 或图谱。
2. 引用基座用 `base_refs`（`sid:<sid>` 或实际 sid）；不复制基座正文。
3. 任务、遭遇、预设 NPC、线索、GM 秘密、分支/结局放 page；不写成基座“已发生历史”。
4. 页面局部静态事实也留在 page；是否跨全作品成立才决定能否升格基座。
5. 不确定的基座锚点写入 `unresolved`；不能自动新建基座条目。

## entry_role

`background` / `objective` / `npc` / `encounter` / `clue` / `gm_secret` / `branch` / `ending` / `item` / `location` / `note`

## visibility

- `player_visible`：玩家可读
- `gm_only` / `gm_truth`：GM 信息
- `player_handout`：给玩家的材料

visibility 只是展示契约，不是访问控制；GM 秘密不得依赖前端隐藏。最终页由 curator finalize。
