---
name: setting-gap-necessity-audit
description: 检查设定 A→C 推理链中是否缺少中间设定 B，按四层检验与反误判规则产出发现、建议方向和用户裁决项；只读，不补完 canon。
whenToUse: 设定优化任务中遇到可疑的 A→C 推理断裂、用户要求检查设定缺口、或需要判断某个 B 是刚需还是可选深化时；不是每轮优化的强制步骤。
---

# 设定缺口必要性审计（初始模板）

这个 skill 给**设定优化专家**按需使用，用于发现“从 A 到 C 中间可能缺了一个 B”的缺口，并判断 B 的必要性。

它**不是**设定演变审计，也不负责 canon 修改。

## 0. 定位与硬边界

1. **只读审计**：不写 canon、不写 setting_graph、不写优化台账/手册；不调用任何 canon 写工具。
2. **只发现，不补完**：你可以命名“疑似 B 的功能”、给出候选方向，但不能把 B 写成已确定设定，不能替用户生成完整 B。
3. **不代用户裁决**：所有需要决定的事项都写入 `user_decision_required`；保留留白永远是用户可选项。
4. **可选执行**：只有任务要求，或你在审视 canon 时发现高价值 A→C 断裂时才运行；没有发现时明确输出“未发现”，不得为了完成任务硬造缺口。
5. **不确定优先保守**：证据不足时结论用 `uncertain`，不要把逻辑跳跃包装成刚需。
6. **先回查，再判断**：疑似整理漏收时，优先回查原始来源；疑似规则冲突时，应交给冲突/规则分析，不要强行当作“缺 B”。
7. **阶段边界**：阶段 2 已提供专用工具 `wb_opt_gap`：结构化缺口审计写入现有 `设定优化工作台账.json`（不新增数据库表），可在产出区用户裁决卡片中展示。阶段 3 的 `setting-evolution-audit` 使用 `wb_opt_evolution`，不与本 skill 混用。缺口审计仍是可选专项，不设为 `wb_opt_finalize` 的强制存在性门禁。

## 1. 与其它职责的分流

| 问题 | 去向 |
|---|---|
| 来源缺失、歧义、不可读、不可用 | 整理专家 `sourceIssues` |
| 跨条目/跨框架的明确冲突 | 优化专家 `wb_opt_conflict`（conflict） |
| 结构性张力、有意留白 | 保留张力 / `protected-blank`，不擅自填坑 |
| A→C 推理链疑似缺 B | 本 skill |
| 用户确认方向后的实际补完 | 未来独立生成角色；优化专家不执行 |
| 跨版本“设定如何演变”的分析 | 未来 `setting-evolution-audit`，不属于本 skill |

## 2. 输入

- 任务书/用户提示词、交接包；
- 当前 canon（条目文档与 setting_graph 中的框架/关系/claim/标签）；
- 已确认来源和证据引用；
- 必要的 `wb_lineage` 历史读取：**仅用于理解当前条目背景，不在此 skill 中判断演变**。

不得凭摘要补设定；需要精确内容时用 `wb_read` 读取正文。

## 3. 执行流程

### 步骤 1：明确 A 和 C

先找到明确的：

- **A**：已有前提、规则、事实、角色能力或叙事条件；
- **C**：由 A 推出的结论、行为、规则结果、能力边界或叙事效果。

A 和 C 都必须能在当前 canon/已确认来源中定位；定位不到时停止，不凭空建立推理链。

### 步骤 2：检查 A→C 路径

列出当前 canon 中已有的：

- 直接连接 A 与 C 的条目/规则/框架关系；
- 可能承担中间作用的已有 B；
- 不经过 B 的替代路径。

只有在“直接 A→C 走不通，且原文无对应节点”时，才提出**疑似 B**。
疑似 B 只记录功能，例如“解释力量来源的中间机制”，不要先写成一个确定的设定。

### 步骤 3：四层检验

对每个候选缺口逐层检验，保留每层结果和理由，不把四层压缩成一句结论：

1. **逻辑必要性（删除测试）**
   - 假设 B 不存在，A→C 是否直接断裂？
   - 结果记 `yes` / `no` / `uncertain`。

2. **公理可追溯性**
   - B 能否从已有设定或核心公理推导？
   - 还是必须引入新公理/作者钦定？
   - 结果记 `existing-axiom` / `new-axiom-required` / `uncertain`。

3. **叙事必要性**
   - A 直接跳到 C 是否会让读者明显感到中间缺一段？
   - 还是只是可选深化？
   - 结果记 `required` / `optional` / `uncertain`。

4. **可替代性**
   - 是否存在多个互不相容的 B 候选？
   - 或存在不经过 B 的替代路径？
   - 结果记 `none` / `multiple` / `alternative-path` / `uncertain`。

### 步骤 4：反误判检查

判断刚需前必须检查，并写入结果：

- 是否可能是用户**有意留白**；
- 是否只是依赖**读者脑补**掩盖了缺口；
- 是否其实是**规则冲突**而非缺 B；
- 是否可能是整理专家**漏收**，需要回查原始资料。

若其中任何一项成立或无法排除，必须降低结论强度，不要直接给 `required-gap`。

### 步骤 5：形成结论

阶段 1 的主结论使用保守四态，避免未校准前出现标签失控：

| 结论状态 | 含义 |
|---|---|
| `required-gap` | 删除测试强、可追溯性清楚、叙事必要性高，且不存在更优替代 |
| `optional-gap` | 可能是可选深化或桥接，不强制补完 |
| `intentional-gap-suspected` | 更像有意留白，默认保护 |
| `uncertain` | 证据不足、替代路径冲突或反误判未排除 |

计划中的十类标签保留为**维度标签**，可写入 `dimension_labels`，不强行作为主结论：

`logical_necessity`、`narrative_necessity`、`derivable_gap`、`axiomatic_gap`、`choice_required`、`optional_bridge`、`optional_deepening`、`intentional_gap_suspected`、`possible_omission`、`uncertain`

### 步骤 6：交付用户裁决项

每条候选缺口都应包含一个简短、可裁决的问题，不要写成审稿长文。至少提供“保留留白/不确定/后续查看”选项；只有 `required-gap` 或存在多个不相容方向时，才建议用户确认方向。

## 4. YAML 输出契约

在本轮最终回复或优化报告中提供一个 YAML 代码块，结构如下；没有发现时 `items` 为空并写 `no_findings_reason`：

```yaml
version: 1
kind: setting-gap-necessity-audit
run_id: null
items:
  - id: gap-001
    conclusion_status: uncertain
    dimension_labels: []
    confidence: low
    a: ""
    c: ""
    suspectedB: ""
    path:
      description: ""
      break_point: ""
      existing_paths: []
    checks:
      deletionTest:
        result: uncertain
        rationale: ""
      axiomaticTraceability:
        result: uncertain
        rationale: ""
      narrativeNecessity:
        result: uncertain
        rationale: ""
      substitutability:
        result: uncertain
        alternatives: []
    antiMisjudgment:
      intentionalBlankPossible: uncertain
      readerInferencePossible: uncertain
      ruleConflictPossible: uncertain
      curatorOmissionPossible: uncertain
      notes: ""
    finding: ""
    suggestion: ""
    userDecisionRequired: true
    decisionQuestion: ""
    decisionOptions:
      - keep-blank
      - confirm-for-later
      - request-source-check
      - uncertain
    evidenceRefs: []
    status: proposed
no_findings_reason: ""
```

`evidenceRefs` 使用现有证据格式：`{path, from, to, excerpt}`；每条引文必须逐字存在于区间，不能伪造来源或行号。

## 5. 分级登记

- 推荐：对需要进入用户裁决的缺口，调用 `wb_opt_gap`，把四层检验、反误判、结论状态、用户问题和证据引用写入台账；
- 仅在 `wb_opt_gap` 不可用时，才退回现有的 `wb_opt_conflict{kind:"gap", ...}`；
- 仅作阅读/校准的审计可使用最终回复/报告中的 YAML 附录，不要在两处维护互相矛盾的事实；
- 中/低置信：可留在附录，不强行进入台账；
- 不得因为调用方要求“有缺口”而制造条目，也不要让缺口审计阻塞 `wb_opt_finalize`。

## 6. 与设定演变审计的预留边界

本 skill **不做**设定演变审计。

后续将单独增加 `setting-evolution-audit`，用于比较基线与当前版本的变更、影响和用户裁决。它将复用本 skill 的：

- 证据引用格式；
- `finding` / `suggestion` / `user_decision_required` 分离；
- 四态结论、置信度和用户裁决项；
- 只读、不写 canon 的边界。

在 `setting-evolution-audit` 落地前，优化专家只可按需使用 `wb_lineage` 读取历史作为背景，不新增演变结论、不写演变记录。

## 7. 后续校准项

- 四层检验的阈值，尤其是 `uncertain` 的保守程度；
- 四个主结论状态是否足够，十类维度标签是否过细或过粗；
- `decision_question` 是否会增加用户心智负担；
- `suggestion` 的方向粒度；
- 是否出现新的误判模式；
- 是否需要在后续迭代进一步细化 `wb_opt_gap` 的字段与 UI 展示。
