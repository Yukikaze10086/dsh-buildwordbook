---
name: novel-character-editing
description: 按小说设定集增强页口径整理：角色世界内本体锚点与角色叙事档案分开；弧光、关系变化、秘密、剧情线与版本差异写入 novel_setting page。
whenToUse: 用户选择小说设定集模板，或来源主要涉及角色动机/弧光/关系/剧情线/隐藏计划时。
---

# 小说角色增强页构建

## 硬边界

1. 基座只放世界静态事实与实体锚点；角色弧光、关系动态、秘密、剧情线、版本差异属于 page。
2. 当前七分类没有人物分类：人物实体锚点如何落基座仍需用户裁决；不得把人物随手塞进 `其他`。
3. page 用 `base_refs` 引用基座实体（种族/组织/地理/器物等），不复制本体正文。
4. 未写定的计划、动机、弧光不能冒充已经发生的正史；按 page 语境保存。
5. 角色私密/作者私有内容标 `author_private`；读者可见内容标 `reader_visible`。

## entry_role

`character_profile` / `arc` / `relationship` / `plotline` / `secret` / `narrative_constraint` / `note`

## visibility

`reader_visible` / `author_private`
