---
name: setting-evolution-audit
description: 在明确基线与当前版本之间审计设定演变：列出变更、分析影响与风险、给出候选建议和用户裁决项；只读，不回滚、不写 canon。
whenToUse: 用户明确指定基线版本/修订/快照，要求比较设定如何变化、哪些变更影响框架/规则/叙事，或要求评估演变风险时；不是每轮优化的默认步骤。
---

# 设定演变审计

这个 skill 供**设定优化专家**按需使用：比较一个明确的基线版本与当前 canon，记录变化、影响和用户需要裁决的问题。

它**不是**缺口审计，也不负责 canon 写回；不写 canon、不回滚、不自动 apply。

## 0. 硬边界

1. **只读**：不写 canon、不写 setting_graph、不写优化台账/手册；只读 `wb_lineage`、`wb_read`、`wb_search`、`wb_sources` 等允许工具。
2. **基线必须明确**：必须知道“比较什么对什么”——例如某个条目修订、某个交接快照、某个时间点的 canon 集合。基线不明确时先询问，不得猜一个历史版本。
3. **不伪造历史**：变更必须来自实际修订记录、版本内容或快照；没有证据的推断标记为 `uncertain`，不能写成已发生的演变。
4. **只审计，不裁决**：区分 `finding`（看到了什么）与 `suggestion`（候选建议）；决定是否接受、回滚、保留张力或后续补完的是用户。
5. **不回滚、不自动 apply**：即使发现高风险，也只写入提案和用户裁决项。
6. **不混用缺口审计**：A→C 推理断裂属于 `setting-gap-necessity-audit`；本 skill 处理时间/版本维度。
7. **按需运行**：没有明确基线或用户没有要求时，不自动产出演变结论。

## 1. 输入

- 任务书/用户提示词、交接包 handoffPath；
- 基线：版本号、修订区间、历史快照、交接包或用户指定的文件；
- 当前 canon 和必要的 `wb_lineage` 历史；
- 关联的 setting_graph / 优化台账提案（只作为背景，不冒充已确认变更）；
- 证据引用。

如果只有当前 canon、没有可用历史，停下说明“缺少可比较基线”，不要用当前结构假装历史。

## 2. 执行流程

### 步骤 1：固定基线

记录：

- `baselineRef`：基线来自哪个版本/修订/快照；
- `currentRef`：当前 canon/当前版本；
- 比较范围：哪些条目、框架、规则或叙事层；
- 时间或修订边界。

### 步骤 2：列出变更集合

逐条记录：

- `kind`：`added` / `modified` / `removed` / `moved` / `merged` / `other`；
- `entry`：条目/规则/框架标识；
- `before` / `after`：可核验的前后摘要或引用；
- `summary`：实际发生了什么；
- 修订记录中的 actor/reason（若可用）；不要把推测写成事实。

### 步骤 3：影响分析

分析变更对以下层面的影响；没有影响的层面明确写“无发现/不适用”：

- 框架与框架关系；
- setting_graph 的 claim / tag / 结构关系；
- 规则、力量体系、时间线；
- 叙事层、作品滤镜与感情温度；
- 下游条目或使用手册的稳定性。

区分：

- **已观察到的变更**；
- **可能的连锁影响/风险**；
- **只是候选建议**。

### 步骤 4：反误判检查

在给结论前检查：

- 是作者**有意修改/有意保留**，还是无意破坏？
- 变更是否只是草稿/未确认提案，不是真正 canon 变化？
- 是否把缺失历史误当成“从未存在”？
- 是否把来源问题（sourceIssues）误判成设定演变？
- 是否把多个独立变更误归因成单一原因？

无法排除时降低置信度，结论用 `uncertain`。

### 步骤 5：结论

使用四态保守结论：

| 结论 | 含义 |
|---|---|
| `evolution-observed` | 基线→当前的变化与影响已有充分证据，主要是观察记录 |
| `impact-risk` | 变化可能造成规则/框架/叙事冲突或下游风险，需用户裁决 |
| `intentional-change` | 更像作者有意演变，应记录理由并保护其选择 |
| `uncertain` | 基线、证据或影响不足以判断 |

### 步骤 6：用户裁决项

每条演变审计必须有：

- `userDecisionRequired`；
- 一个简短的 `decisionQuestion`；
- 选项至少包含“保留现状”“查看基线/补充证据”“标记为有意演变/后续处理”等；不要替用户决定。

## 3. 输出与持久化

### 阶段 3：结构化台账

用 `wb_opt_evolution` 把审计结果写入现有 `设定优化工作台账.json`，不要新建数据库表。每条记录包含：

- `baseline`（必须明确）；
- `changes[]`；
- `impact`；
- `conclusionStatus`、`confidence`；
- `finding`、`suggestion`；
- `userDecisionRequired`、`decisionQuestion`、`decisionOptions`；
- 可核验的 `evidenceRefs`（`{path,from,to,excerpt}`）。

工具只写优化台账/提案，不改 canon，不回滚。

### YAML 附录（阅读用）

也可以在最终回复中给出 YAML 摘要，但长期落盘以 `wb_opt_evolution` 写入的台账为准；不要在两处维护互相矛盾的事实。

```yaml
version: 1
kind: setting-evolution-audit
baseline: ""
changes:
  - kind: modified
    entry: ""
    before: ""
    after: ""
    summary: ""
impact:
  framework: ""
  relations: ""
  claims: ""
  rules: ""
  narrative: ""
conclusionStatus: uncertain
confidence: low
finding: ""
suggestion: ""
userDecisionRequired: true
decisionQuestion: ""
decisionOptions: []
evidenceRefs: []
```

## 4. 与缺口审计/补完的衔接

- 如果演变暴露出 A→C 推理缺口，记录后交给 `setting-gap-necessity-audit`，不在本 skill 中生成 B；
- 如果用户确认需要补充后续设定，交给后续受控流程处理；当前插件不自动启动补完/补写，也不自动回滚；
- 后续阶段可由 `wb_opt_evolution` 的结果驱动用户裁决卡片，但仍需用户确认。
