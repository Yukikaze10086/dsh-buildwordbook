---
name: game-setting-editing
description: 按游戏设定集增强页口径整理：世界观静态事实留基座；玩法系统、关卡/任务状态、数值循环、平台差异与设计参考写入独立 game_setting 页面。
whenToUse: 用户选择游戏设定集模板，或来源包含游戏机制、数值、关卡、任务、平台/版本差异时。
---

# 游戏设定集增强页构建

## 硬边界

1. 世界规则与设定本体进基座；玩法/系统/关卡/数值循环/平台差异进 page。
2. page 通过 `base_refs` 引用基座，不复制世界正文；不因游戏数值改写世界公理。
3. 不同游戏页使用独立 `page_id/profile/visibility`；不共享全局“玩家视图”开关。
4. 设计参考、平衡性假设、平台行为必须与本页内容区分，不能冒充世界事实。

## entry_role

`mechanic` / `level` / `quest` / `system` / `balance` / `platform_note` / `design_reference` / `note`

## visibility

`player_visible` / `internal_design` / `liveops_hidden`

内部设计/隐藏内容不进入玩家版 HTML；page 只负责表达，导出选择由管线执行。
