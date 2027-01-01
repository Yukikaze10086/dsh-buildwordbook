# 世界书助手 · 九项专家专项 Skill 共用框架（2.2.1）

本目录是九项专家专项工作方法的说明与共用契约，不是新的专家角色、数据库表或权限来源。九项方法沿用整理、优化两个现行角色；`constrained-worldbuilding` 所属的补完专家在 2.2.1 已冻结，只保留方法与文档参考。

> 重要：文件存在不等于宿主已注册、已打包或已向当前会话开放。加载任何 Skill 都不授予工具权限；Skill 不能直接写 canon，也不能把模型回答或自身产出标成用户确认。

## 1. 文件地图与 2.2.1 可用范围

| 目录 | 归属 | 回答的核心问题 | 2.2.1 状态 |
|---|---|---|---|
| `entity-term-disambiguation` | 整理专家 | 同名是否同物、异名是否同实体、该不该建别名或合并？ | 方法可参考；只读审计，结构操作另走授权流程 |
| `author-intent-analysis` | 整理专家 | 原话是事实、讨论、提案、接受、否定还是留白？ | 方法可参考；只读审计，正式整理另走严格流程 |
| `game-mechanic-audit` | 优化专家 | 规则是否可执行、可理解，机制间是否有意外冲突？ | 方法可参考；只读取证与优化台账提案 |
| `game-balance-analysis` | 优化专家 | 在明确目标与场景下，数值收益、代价、风险是否合理？ | 方法可参考；缺数据不得伪算，不改数值表 |
| `character-consistency-audit` | 优化专家 | 人物是否符合其身份、认知、动机、关系与成长？ | 方法可参考；只读审计，不重写人物 |
| `narrative-foreshadowing-audit` | 优化专家 | 铺设、读者理解、回收/转化是否管理得当，是否有遗漏或突兀？ | 方法可参考；独立于世界时间线与设定演变 |
| `world-timeline-audit` | 优化专家 | 虚构世界内部的事件先后、年龄、位置与因果是否成立？ | 方法可参考；只读审计，支持 unknown |
| `trpg-playability-audit` | 优化专家 | 主持人能否依据现有规则和模组实际主持一场游戏？ | 方法可参考；只做结构审计，不冒充实跑 |
| `constrained-worldbuilding` | 补完专家 | 在作者批准的范围内能提出哪些受约束候选？ | **2.2.1 冻结，仅文档/方法参考，不授予写入权限** |

与既有 Skill 的关系：`setting-evolution-audit` 处理现实开发中的版本变化；`setting-gap-necessity-audit` 处理 A→C 推理链缺口；本组九项补充的是术语与意图、玩法与规则、人物/伏笔/世界时间线/TRPG 可运行性，以及受约束创作方法。它不替代、也不重复这些既有审计。

### 2.2.1 的现实边界

- **已移除的能力**：补完专家、增强页/page builder、Profile 领域技能（包括 `game-setting-editing`、`novel-character-editing`、`trpg-module-editing`、`trpg-rulebook-editing`、`enhancement-page-cross-audit`）在 2.2.1 均不可用。因此本组方法只基于现有 canon、来源、草稿、工作台账和公开/主持人材料工作，不假设存在 `game_setting`、`trpg_module`、`trpg_rulebook` 增强页或页面工具。
- **补完冻结**：2.2.1 不再存在 `role=completer`、补完 grant、补完工具或补完写回。`constrained-worldbuilding` 在 2.2.1 仅用于阅读、教学、人工方法参考；不得据此启动补完、申请虚拟授权或尝试写入。恢复须到 2.2.2 或未来版本，并重新完成可信授权链、候选包与独立 apply 设计。
- **现行角色**：整理专家可读 canon/来源/草稿并按其严格授权流程整理；优化专家守只读边界，只写自己的优化工作簿/台账/提案；二者都不得把手头 Skill 当作越权理由。

## 2. 七步执行框架

以下七步是九项 Skill 的共用执行骨架。每次任务先选一个主 Skill，必要时再挂一个辅助 Skill；**不要把九项全部串行执行**。

| 步骤 | 做什么 | 产出/要求 | 禁止或停止条件 |
|---|---|---|---|
| 1. 锁定任务与范围 | 固定 group、对象、页面（若存在）、版本/基线、用户任务和交付目标；确认当前角色与可用工具。 | 一段范围声明：`scope`、对象清单、版本、目标、不处理项。 | group 未绑定/不一致、版本不明且无法确认、角色无权、任务只是“看一看”却说不出对象时先停。 |
| 2. 读取最小充分证据 | 用现有传参读工具读取所需条目、来源行区间、草稿、版本、关系或页面内容；先 `brief`/索引确认，再按需读全文。 | 证据清单，记录路径、行区间、条目/SID、rev、来源角色与版本。 | 不整本灌入；不绕过工具门禁读本地受管文件；证据不足就标记缺口，不补造。 |
| 3. 抽取对象与适用条件 | 按当前 Skill 的方法抽取机制卡、人物状态切片、事件、线索节点、术语比较表、意图分类或约束清单。 | 结构化中间表，保留稳定 ID、适用时段/版本与未知项。 | 不把摘要当全文，不把推断当原文，不把未来计划当已发生事实。 |
| 4. 分工检查 | 先做可确定的检查：ID/引用/存在性、算术、单位、显式先后、状态互斥、可达性、字段缺失；再做人或专家才能做的语义判断：意图、设计取舍、叙事功能、体验和取舍。 | 检查结果要区分“工具/表格可复核”和“专家判断”，并记录所用方法。 | 不得声称运行了未运行的脚本/模拟；不得用语义判断覆盖确定性错误，也不得以“程序没报错”代替设计判断。 |
| 5. 先证据后发现，再提建议 | 先写 `finding` 与 `evidenceRefs`，再写 `reasoningSummary`、`options`、`impact`；严重程度与确定性分开；无数据时保留 `unknown`。 | 统一发现项列表；没有发现时写空列表和 `noFindingsReason`。 | 证据不足只能是 `uncertain` 或待证问题，不得升级成 confirmed；不得编造数值、引文、日期或模型置信百分比。 |
| 6. 走现有出口并交用户裁决 | 需要落盘的发现，按当前角色走现有优化工作簿/台账、语义审计、草稿或报告；需要决定的事项转成用户裁决项。 | 台账/草稿中的入选条目或报告中的候选；每条都带可回查证据与 `userDecisionRequired`。 | 不新建数据库表、不手改台账、不替用户勾选/确认；没有合适工具时只在报告中列明，不伪造工具成功。 |
| 7. 按权限退出并复核 | 结束前核对是否越界写入、是否有重复裁决、是否保留了留白/合理张力；汇报做了什么、证据、未决项和未做事项。 | 最终报告 + 实际完成的写入位置（若有）；只读任务明确写“未改 canon”。 | 不自动修改正式设定；不把 Skill 加载或模型回答视为审核通过；不把草稿/提案宣称为已确认 canon。 |

### 执行前的最小检查

- [ ] 已确定主 Skill，以及真的需要时才加载辅助 Skill。
- [ ] 已确认当前是整理专家、优化专家还是普通只读会话；没有补完权限假设。
- [ ] 已确认 `scope` 与证据版本；所有后续结论都能回指同一范围。
- [ ] 已知道哪些是事实、哪些是推断、哪些只是建议、哪些必须交用户。

## 3. 统一发现项逻辑契约

统一发现项是**逻辑接口**，用于九项 Skill 之间共享结构和证据，不表示 2.2.1 新增了 JSON schema、数据库表或工具参数。写入现有台账时按现有工具字段映射，见 3.4。

### 3.1 字段定义（JSON/YAML 同构）

```json
{
  "skill": "game-mechanic-audit",
  "scope": { "groupId": "example", "pageId": null, "revision": 3 },
  "kind": "rule-ambiguity",
  "status": "observed",
  "severity": "medium",
  "certainty": "inferred",
  "targets": ["mechanic:resonance", "entry:<sid>"],
  "evidenceRefs": [
    { "path": "设定/示例.txt", "from": 12, "to": 18, "excerpt": "与发现直接相关的原文" }
  ],
  "finding": "发现了什么（一句可核对的事实/问题）",
  "reasoningSummary": "适用条件、证据链、推导步骤；区分事实与推断",
  "options": ["保留现状并补充说明", "在明确规则后增加限制"],
  "impact": ["受影响的机制/条目/叙事层面", "未验证的影响须标为推测"],
  "userDecisionRequired": true
}
```

| 字段 | 类型 | 约定 |
|---|---|---|
| `skill` | string | 必须等于当前 Skill 的精确名称，如 `entity-term-disambiguation`。一个发现只归一个主 Skill。 |
| `scope` | object | 至少含 `groupId`、`pageId`（2.2.1 通常为 `null` 或实际材料标识）、`revision`（未知用 `null`）；可在对象内加 `objectType`/`objectId` 但不替代 `targets`。 |
| `kind` | string | 该 Skill 的领域问题类型，取值见各自 SKILL；不要拿它替代现有工具固定的审计类别名。 |
| `status` | enum | `observed`（证据直接显示）、`inferred`（由证据推导）、`proposed`（候选方案）、`needs-user`（须用户裁决）、`protected`（有意留白/应保护的张力）、`superseded`（已被作者否定/替代的规划）。 |
| `severity` | enum | `low` / `medium` / `high`。只表示若成立的影响程度，不表示证据是否充分；`high` 不自动等于必须修改。 |
| `certainty` | enum | `confirmed` / `inferred` / `uncertain`。`confirmed` 仅表示证据足以直接证明该发现成立，**不表示作者已确认 canon 或批准处理方案**。 |
| `targets` | string[] | 稳定的 SID、条目/字段、机制/人物/事件/线索 ID，或带类型的临时定位符。不得伪造不存在的 ID；无稳定 ID 时说明临时键的定位方法。 |
| `evidenceRefs` | object[] | 至少包含 `path`、`from`、`to`（1 起行区间，可用 `null` 标注无行号材料）、`excerpt`；也可加 `kind`/`note`。行号以 `wb_sources{action:"text"}` 或实际阅读工具为准，引文必须逐字存在。 |
| `finding` | string | 可核对的问题陈述；不写“建议改成”，不写未经证明的动机或评价。 |
| `reasoningSummary` | string | 适用条件 + 证据如何支持结论 + 推导限制。不得把推断写成原文事实。 |
| `options` | string[] | 候选处理方向（可含“保留/待查/暂不处理”），不是已执行动作，也不是用户已批准的决定。 |
| `impact` | string[] | 直接受影响的条目、规则、人物、叙事或运行环节；区分已证实影响与待验证影响。 |
| `userDecisionRequired` | boolean | 需要作者/用户确认、取舍或授权时为 `true`；纯观察且无需任何动作时可为 `false`。即使为 `false`，也不自动授权写入。 |

### 3.2 分层、强度与无发现

1. **事实、推断、建议、确认四层分开**：`finding`/`evidenceRefs` 记录事实，`reasoningSummary` 记录推断，`options` 记录建议，`userDecisionRequired` 指向用户确认。不得用一句“建议修改”把四层混在一起。
2. **严重程度与确定性独立**：可以出现 `severity: high, certainty: uncertain`；也可以 `severity: low, certainty: confirmed`。
3. **无数据就是 unknown**：缺精确时间、版本、公式、对照或来源时，写 `null`/`unknown`/`uncertain`，不猜、不补造、不编造示例数值或引文句柄，不使用虚假的模型置信百分比。
4. **无发现如实报告**：`items` 为空数组，并写 `noFindingsReason`（说明查了什么、为何没有可报告发现）；不要为了显得有产出硬造发现。
5. **去重**：按“对象 + 版本/范围 + 问题类型”去重；同一问题只保留一条主发现。确定性更强的专项持有主发现，其他专项把叙事/体验影响并入该条 `impact`/`reasoningSummary`，或只在报告中作补充说明，不另建第二条裁决。

### 3.3 统一报告外层形态（逻辑，不是新工具）

```yaml
contract: worldbook-expert-finding/v1
skill: "<exact-skill-name>"
run:
  scope: { groupId: "example", pageId: null, revision: null }
  noFindingsReason: null
items: []
openQuestions: []   # 证据不足、无法进入 items 的待证问题；不得伪装成发现
```

当某条发现需要写入现有语义审计时，每个 `items[]` 按 3.4 映射；`openQuestions` 留在报告或审计 `uncertain` 备注中，不写成 `confirmed`。

### 3.4 与 2.2.1 现有工具的映射（不是新增参数）

- **整理专家**：`wb_curate_audit` 的固定类别为 `terminology-disambiguation`、`intent-authority`、`fidelity-risk`、`protected-blank`；每个类别须给 `status`（`clear` / `findings` / `uncertain` / `not-applicable`）与 `note`。发现用 `title`、`detail`、`severity`（low/medium/high）、`certainty`（confirmed/inferred/uncertain）、`evidenceRefs`、可选 `suggestion`，由角色按现有流程登记。`entity-term-disambiguation` 主要落 `terminology-disambiguation`，`author-intent-analysis` 主要落 `intent-authority`；有意留白涉及 `protected-blank`。
- **优化专家**：`wb_opt_audit` 的固定类别为 `fact-conflict`、`condition-difference`、`narrative-tension`、`necessary-gap`、`balance`、`numeric-rule-conflict`、`character-consistency`、`foreshadowing`、`timeline`、`trpg-runnability`、`game-system-dependency`、`protected-blank`；每类须给 `status`、`note` 与 `findings[]`。优化发现必须有可核验 `evidenceRefs`，并带本轮 `ledgerId` 或 `candidateId`；未落台账的观察不能伪称为已登记的优化 finding。
- **字段桥接**：逻辑 `finding` 对应工具 `title`/`detail` 的核心内容；`reasoningSummary` 写入 `detail` 或类别 `note`（保持推断与事实分层）；`options` 精炼为 `suggestion`，需要用户裁决的选项在报告/裁决项中完整保留；`ledgerId`/`candidateId` 是现有工具的桥接字段，不改变本契约的 13 个逻辑字段。
- **工具权限优先**：只有对应角色、且本轮 Host 授权允许时才可调用相应审计工具。普通会话、无 handoff、无权限或未 prepare 时只输出报告；不得通过直接改文件模拟登记。不得假定 `wb_opt_audit` 接受本契约的 `kind`、`status` 或全部 13 个字段；发送前按工具实际 schema 映射。
- **不冒充旧工具**：2.2.1 当前已注册的优化工具清单不包含 `wb_opt_gap`/`wb_opt_evolution` 等旧名；不要因为旧 Skill 文本提到而调用。需要落优化候选时使用当前已开放的 `wb_opt_*` 工具，并先读取其返回/合约；不确定时留报告与用户裁决项。

## 4. 任务 → Skill 选择表

先判断用户在做哪类事，再决定主 Skill；只有出现明确的第二个维度时才挂辅助 Skill。

| 用户任务 | 主 Skill | 按需追加 | 不要误用 |
|---|---|---|---|
| 整理一段混合作者与 AI 的讨论记录 | `author-intent-analysis` | 出现别名/同名时加 `entity-term-disambiguation` | 不把讨论或 AI 提案直接写为事实 |
| 整理旧版与新版词条 | `author-intent-analysis` + `entity-term-disambiguation` | 需要比较版本变化时用既有 `setting-evolution-audit` | 不把版本变化与虚构时间线混为一谈 |
| 检查一套游戏科技、装备或规则 | `game-mechanic-audit` | 有公式/对照且目标明确时加 `game-balance-analysis` | 不先给全量数值平衡结论 |
| 检查小说人物与剧情 | `character-consistency-audit` | 涉及事件顺序加 `world-timeline-audit`；涉及铺垫/回收加 `narrative-foreshadowing-audit` | 不把成长、伪装、无意误判当作错误 |
| 检查某个时间点年龄/位置/事件矛盾 | `world-timeline-audit` | 人物的叙事影响可挂 `character-consistency-audit`；版本变化用既有演变审计 | 不用倒叙或读者披露顺序替代世界时间 |
| 审查调查型 TRPG 模组 | `trpg-playability-audit` | 人物状态、历史或规则维度按需挂对应专项 | 不强制所有模组使用三线索或线性推进 |
| 扩展一个未确定的种族/地区/机制 | 先完成授权与范围确认；2.2.2/未来才用 `constrained-worldbuilding` | 需要影响审计时交优化专项 | **2.2.1 不执行扩展、不授予写入** |
| 发现跨条目明确冲突或 A→C 缺 B | 既有 `wb_opt_conflict` / `setting-gap-necessity-audit` | 术语/时间/人物等专项仅在相关时补充证据 | 不把冲突包装成新 Skill 的创作任务 |

## 5. 三阶段落地路线

以下是能力建设顺序，不是 2.2.1 自动安装顺序。当前九个 `SKILL.md` 与 README 是方法落地；运行时工具/授权仍以实际代码与 Host 为准。

| 阶段 | 范围 | 工作重点 | 退出条件 |
|---|---|---|---|
| **第一阶段：通用知识质量（低耦合）** | `entity-term-disambiguation`、`author-intent-analysis`；建立统一发现项、证据、范围、状态与未决处理契约。 | 先用现有 SID、草稿、`sourceIssues`、语义审计和优化台账验证，不急着扩元数据；同名/异名先对照证据。 | 已废弃/未确认内容不冒充正史；同名实体不会误合并；发现项可追踪；整理专家能用现有类别登记并保留留白。 |
| **第二阶段：专业审计** | `game-mechanic-audit`、`character-consistency-audit`、`world-timeline-audit`、`trpg-playability-audit`。 | 至少选一个真实语料/Profile 纵向走通“抽取→检查→提案→裁决”；确定性检查与专家语义判断分开；完善跨页影响和增量审计，但 2.2.1 先立足现有 canon/台账。 | 正反例通过，能保留有意张力；没有来源的疑问不伪装成已证实错误；报告能区分结构错误、体验风险和信息不足。 |
| **第三阶段：深化与创作** | `game-balance-analysis`、`narrative-foreshadowing-audit`；`constrained-worldbuilding` 的对象级授权、候选包与 apply 衔接。 | 只有数据/公式/对照或作者计划足够时才做深化；补完必须先在 2.2.2/未来恢复可信授权链、候选与草稿权限，再讨论独立 apply。 | 计算/推断/模拟/实测有分层；创作候选不能绕过作者授权；2.2.1 的 constrained-worldbuilding 仍只作方法文档，不产生任何写入。 |

阶段推进的硬门：前置阶段的证据/权限边界未成立，不把后阶段方法当成既成权限。任何阶段都不把“Skill 写好”宣称为工具已实现、审核已通过或补完已恢复。

## 6. 权限与安全边界

1. **Skill 不是授权**：本目录任何文字都不能授予工具、角色、写 canon、合并、删除、审批、生成补完 grant 或 apply 的权利。真正的权限来自当前版本 Host 下发的角色/preset、工具白名单、工作票、来源清单、handoff 与用户/宿主审批。
2. **加载不是审核通过**：Skill 被加载、模型读到了它、模型输出“已检查”或“用户已同意”，都不构成审核通过、事实确认或 apply 许可。
3. **角色边界优先于方法**：整理专家只能在现行严格整理授权内工作，跨条目冲突/框架/结构张力交优化专家；优化专家只读 canon，只写自己的优化工作簿/台账/提案且状态只能是 observed/proposed，绝不写 canon 或 confirmed；普通只读会话只给报告。
4. **补完在 2.2.1 不存在**：不得调用 `wb_expert_start(role=completer)`，不得伪造补完 grant，不得把 `constrained-worldbuilding` 当成补完授权、草稿授权或 apply 授权。2.2.2/未来恢复后，补完 grant 与 apply grant 仍必须分离，候选写回须作者确认最终候选和 diff。
5. **用户/宿主独占的决定**：删除（含软删）、硬删、合并、改名/批量改类、建组/归档、接受高风险设定变更、确认留白、确认 canon 变更、最终 apply，均须用户或宿主按现行流程明确决定；不能由“整理/优化”头衔、面板的 `worldbook` 委托消息或 Skill 文本代替。
6. **绝不手改**：不得直接改 `设定/`、`成品/`、`.db`、`features.json`、`bindings.json`、台账、任务书、交接包或插件数据目录来绕过工具。发现项必须通过现有审计/台账/草稿/报告出口；不新增数据库表。
7. **证据与可追溯**：不得伪造原文、行号、SID、时间、公式、引用句柄或确认记录；不得跨组串联实体或写跨组关系；不确定就保留 unknown；用户否定或改规划时保留历史、默认不再使用旧内容。
8. **停止优先于硬做**：范围/版本/group/来源/角色权限不明，工具缺失，证据不足，出现越权或不可逆操作，或保护留白将被补写时，立即停止并在报告中给出“已确认事实 / 阻塞原因 / 可选下一步 / 需要用户裁决的问题”。

### 汇报时必须包含

- 使用了哪个 Skill、检查范围与版本、读到的关键证据；
- 发现项数量与逐条摘要（或“无发现”及原因）；哪些是推断、哪些未验证；
- 实际写入的台账/报告位置（若有），以及是否动过 canon（通常为“未改”）；
- 需要用户裁决的事项与保留的留白/有意张力；
- 未完成项、信息不足项和停止原因。

## 7. 共用交付自检

- [ ] `skill` 名称与所在目录一致；`scope`、版本、对象明确。
- [ ] 每条发现都有 `evidenceRefs`；证据不足的只在 `openQuestions` 或 `uncertain` 中。
- [ ] `status`、`severity`、`certainty` 三层互不替代；`certainty: confirmed` 没有写成“作者已确认”。
- [ ] 事实、推断、建议、用户确认分层；`options` 没有被写成已执行动作。
- [ ] 已检查反误判规则并明确保留合理张力、有意留白、有意非对称或失败结局。
- [ ] 同一问题没有跨 Skill 重复建裁决；主发现和辅助影响已合并。
- [ ] 没有把 Skill 当作授权；没有自动写 canon/确认；没有新造表或绕过工具。
- [ ] 2.2.1 冻结说明没有被当作已恢复补完；`constrained-worldbuilding` 未产生实际写入。

> 九项 Skill 的最终目标：让整理更保真、让优化更会判断、让创作者在授权范围内得到有用候选——不是让模型替作者决定什么是好游戏、好人物或必须补完的世界。
