# 变更记录

## 2.2.1

### 2027-01-02 · 支持范围声明与路线图

- **兼容范围明确**：DSH `>=0.4.0 <0.5.0`（当前 0.4.x）；Node `^24.22.3 || >=26.13.1`。
  `package.json` 的 `engines`、README 中英、`插件说明.md`、`安装说明.md`、`常见问题.md`、
  `AGENTS.md`、`docs/守卫总表.md`、市场说明与索引样例同步。
- **预期更新路线**：`增强层`、`设定补完专家` 写入 README 中英 Roadmap（方向性预期，不构成版本承诺）。
- **CI 修复**：补入 r67 `upgrade-21` 夹具；`wb_brief` / `wb_lineage` / `wb_validate`
  排序显式使用 `zh-CN` locale，消除英文 runner 下的 conformance 抖动。

### 2027-01-01 · 2.2.1 收尾：面板收敛 · 清单快照稳定 · 引导/声明/注释整理

- **来源清单确认稳定**：同内容重复确认不再重写 `来源清单.json`（保留原 `generatedAt` 与 hash）；专家运行期间清单快照冻结，确认修改后的清单会被拒绝；新增 r150 回归。
- **面板界面收敛**：台账与用户裁决移到「台账与裁决」二级页（页签 1/2），③ 产出第一行新增「用户裁决」入口；执行概览不再重复裁决状态卡；「整理方案与断言卡」与清单提醒合并为按需显示的风险卡；复核勾选移到运行方案之后、委托按钮之前；系统审计与 Host 监控合并为单卡；删除「指令全文 / 上次委托 / 取消委托」UI（后端 `delegate_cancel` 保留）。
- **D 选项与价格**：D / userOnly / requiresNote 选项强制显示必填说明输入框；预期价格只显示最低–最高；概览只显示会话树累计实际开销，不再与预期区间做差距比较。
- **引导页重写**：改为五个页签——插件快速使用 / 载入区讲解 / 执行区讲解 / 产出区讲解 / 想要什么样的设定集（含具体例子）；载入顺序改为先检查工作区，再智能导入、生成清单、提交确认。
- **声明文件与注释**：市场条目 / 本地声明同步为 2.2.1、20 个 `wb_*` 工具与 v2.2.1 包链接；清理源码中过时的 19 工具 / page_entry 注释；`docs/代码注释.md` 重新生成。
- **验证**：2.2.1 strict 165/165 套件、5,336 断言；verify 10 步通过；客户端构建 `2027-01-01.17`；发布包 sha256 见报告与任务单。

### 2026-12-31 · V1 运行时退场 · 两位专家语义审计 · DSH 0.4 会话边界 · 提示词默认折叠 · conformance 全覆盖

- **V1 运行时兼容层退场**：按用户裁决，2.2+ 不再保留上一版本的工作区运行时兼容层，只兼容数据库 schema/数据迁移。删除 `src/legacy/*` 与 `src/infrastructure/fs/layout/v1.mjs`；上下文只接受 book-v2，检测到 V1 指纹（创作台/成品库/设定条目/工作区/扁平仓库投递）时直接抛 `LEGACY_LAYOUT_UNSUPPORTED`，不会误建 V2；中性路径名常量移入 `layout/names.mjs`；离线迁移脚本 `migrate-2.1.0.mjs` 自带私有旧路径定位，不再被运行时 bundle 引入；`audit-v1-retirement.mjs`/`relayout-v2.mjs` 保留。控制面 DB v1→v5 与组库 v6→v7 自动升级继续保留。
- **MOD-03 第四层语义审计补齐（两位专家）**：新增 preset 工具 `wb_curate_audit`（terminology-disambiguation / intent-authority / fidelity-risk / protected-blank）与 `wb_opt_audit`（12 类：fact-conflict / condition-difference / narrative-tension / necessary-gap / balance / numeric-rule-conflict / character-consistency / foreshadowing / timeline / trpg-runnability / game-system-dependency / protected-blank）。每类必须登记 clear/findings/uncertain/not-applicable 与 note；findings 须带可逐字核验 evidenceRefs；优化 findings 还须关联本轮 ledgerId 或 candidateId。整理审计发现进入优化候选队列并必须闭环；finalize 未登记/非法发现一律 blocked；completion 区分 deterministicAudit 与 expert-reviewed/semanticAudit。r150 覆盖。
- **DSH 0.4 会话边界适配**：`workingDirectory.get(session)` 投影优先于创建时 header.cwd；`workingDirectory.host(session)` 非空（远程执行主机）直接拒绝并回 WORKSPACE_UNRESOLVED；严格校验 session.header.id；移除 request.sessionId / x-dsh-session 回退；`hostBoundSessionId` 仅保留给未来 Host 适配器（当前 0.4 精确 Fetch 路由只给 Request，仍为 owner 级存活会话选择器，真实跨会话隔离需 DSH 上游提供 session 绑定）。客户端优先使用槽位 props.sessionId，DOM 属性仅作旧宿主回退。r151 覆盖。
- **提示词默认折叠**：世界书提示词卡片 `defaultOpen:false`（点击标题展开），构建号升至 `2026-12-30.11`；r4-panel/r127/r137 断言同步。
- **授权残余加固**：W02 专家工具加载交接包时在真实运行时核对持久化 trusted-handoffs 的哈希/组/runId（未登记且已有可信记录时拒绝，重启后不再只靠内存）；T02 `wb_sources{action:"declare"}` 收紧为仅父代理/整理专家可用，快速模式与 optimizer/helper/source-reader/unknown 拒绝。
- **测试夹具迁移**：所有普通回归套件从 V1 默认夹具迁到 V2（默认组 目录 未分组、.wb/features、组级设定/成品/工作区）；r67 改为 ①旧布局被拒绝 ②离线迁移 ③V2 打开并自动 DB 升级；r136 用原始目录造 legacy 样本；r20/r3/r13/r29 等按 V2 语义重写。- **最终验证**：conformance 10 个黑盒用例、工具 20/20、面板动作 21/21 精确覆盖门禁通过；全量 strict **160/160 套件、5167 断言**（4 条跳过均豁免）；DSH 内置 Node `test/run.mjs --strict` exit 0；`verify.mjs` 10 步通过；客户端构建 `2026-12-30.11`。

### 2026-12-30 · 范围冻结：移除补完专家与增强层 · 模型卡清理 · 只读计数不碰 sidecar

- **冻结并从 2.2.1 移除**：设定补完专家（completer）、增强层（增强页/page builder/增强类型/模板/跨页审计/领域技能）及关联代码与测试。保留在 `测试沙箱/2.2.2` 的 `2.2.2` 分支与 2.2.1 仓库的 `future/2.2.2` 快照分支；路线见 `docs/refactor/FUTURE-2.2.2.md` 与 `BACKLOG-2.2-POST.md` POST-07~09。
- 公共面：面板动作 22→20（移除 `page`、`completerGrant`）；bundled skills 8→3；expert presets 6→4；专家角色 6→4；全局工具当时 19 个（后于工作票 v2 增至 20 个）。`wb_expert_start` 移除 completer/page-builder 角色与参数；`wb_expert_release` 移除 completer。
- 增强层实现移除：`src/application/pages/`、`src/domain/pages/`、queued page builder preset、`wb_curate_page_*` / `wb_page_draft_*` / `wb_opt_page_audit`、page 面板动作与 UI、page 任务/恢复、apply 的 `page_entry` target、导出 `pageView` 与增强页 HTML、设置 `enhancementTypes`/`bookTemplate` 与 `BOOK_TEMPLATES`。工作区已有的 `增强页/` 数据文件不自动删除、2.2.1 不再读写导出。
- 控制面 DB：移除 `completer_grants` 表定义、索引、创建/查询/消费 API；旧库打开时执行 `DROP TABLE IF EXISTS completer_grants`（v4 兼容，无需升版本）。
- 模型卡：删除「刷新模型」按钮（顶部「刷新」已调用 `loadModelInfo`）、删除当前默认模型提示行、说明改为「选择一个执行模型」；去掉已移除角色的模型路由选项。
- 组级清单入库（r100）：新增插件控制面 `inventory_snapshots` 表与 `saveInventorySnapshot/loadInventorySnapshot`；`scan/confirm/regroup` 写入「跨组只读候选索引」+ 每个组自己的「组级权威快照」（只有本组 entries/groups/counts），`pipelineStatus/progress/confirm/regroup` 优先从 DB 读取、文件缺失仍回退兼容 `清单.json`。
- 运行时状态注入：`ACTIVE_CHILDREN`、`SESSION_WORKSPACES`、`LAST_SUBJECT_ERROR`、`hostAgents` 迁入组合根 `createRuntimeState()` 并经 `ports.runtime.state` 注入；`expert.mjs`、`panel.mjs` 只持有注入引用。
- 契约元数据修正（POST-06）：`wb_lineage.actions` 补 `timeline`、`wb_groups.actions` 补 `promote`；重生成契约快照。
- 工作票进阶（r101）：排队等待 TTL 10→30 分钟；持票/排队意图支持结构化 `{op,fields,baseRev,summary}`；核销晋升下一位时经 `runtime.state.hostAgents` 发送一次 worldbook 通知（带前序 reason/diff/hash）；通知失败不影响放票。
- 单专家收尾 Host 二次检查（r104）：Host 在专家会话 turn/end 释放监控时核对本轮产出——curator 必须有本轮 `整理结果-<runId>.json`（finalized=true + finalizeDigest），optimizer 必须有本轮 `优化工作簿-<runId>.json`（finalized.digest）；只认本轮文件（mtime），缺报告/未完成/旧文件只写入 `finalize-check` 审计与 history，不改文件；普通会话跳过。
- 工作票 v2 工具（r105）：新增全局工具 `wb_ticket`（claim/renew/release/adjust/status）；claim 只接受意图（拒绝 markdown/text 等正文，未创建条目可按 name+category 预领票），被占返回排队位置与 holder；显式 `ticketId` 写入/移动/删除校验票号与会话，过期/冒用分别返回 TICKET_EXPIRED / TICKET_MISMATCH；renew 需 progress、只许一次（RENEW_LIMIT）；过期、排队 TTL、Host 通知与跨文件变更集错误码已登记；新增 opt-in `strictTickets=true` 使写终稿/移动/删除必须带 ticketId（TICKET_REQUIRED）。工具面 19→20（写类 4 个）。
- 工作票基线与跨文件事务（r106）：`claimTicket` 记录 `来源清单.json` 指纹（sha256(来源路径数组).slice(0,8)），显式票写入/移动/删除时若清单变化 → `BASELINE_STALE`（不落盘，提示重新读新基线并重领票）；`wb_move{action:"move-batch",atomic:true}` 整批 all-or-nothing（数据库单事务 + canon `.txt` 快照回滚，失败返回真实错误码并标 `rolledBack:true`）；`merge` 改为同事务回滚（目标/来源文件与 DB 一起恢复，失败不残留半合并）；`append` 支持显式 `ticketId` 并纳入 strictTickets；`wb_ticket` 的 claim/status 回执带 `manifestDigest`。
- 剩余写工具票据（r107）：`wb_draft_write`、`wb_restore`、`wb_move{action:"alias"}`、`wb_write{action:"variant"}`、`wb_graph_link{link/unlink}` 全部接入显式 `ticketId`（过期/冒用/基线/被占分别拒绝并排队，成功后自动核销）；`wb_ticket claim` 新增 `targets:[{kind:"draft",name}]` 草稿目标（按草稿名领票，避免绝对路径传参）；strictTickets 覆盖上述写工具；被删条目可按 name+category 预领恢复票；图谱/变体/草稿/别名均支持严格档必填票。
- claim-first 生产默认（r108）：`DEFAULT_CONFIG.strictTickets=true`，未显式配置时 agent 写入必须先 `wb_ticket claim` 并带 `ticketId`（兼容档可显式 `strictTickets:false`；测试辅助默认兼容档）。正式任务书新增「工作票（先领票再写）」段，写明 claim 只带意图、queued 就停、续票需 progress、清单变化 BASELINE_STALE；bundled `worldbook` skill 同步先领票流程与草稿目标示例。
- 面板 owner 写入豁免（r109）：面板人工 write/delete 等无 agent exec 的动作不走严格必填票（仍是人工授权动作，内部自动领票加锁）；同一严格环境下 agent 无票写入仍返回 TICKET_REQUIRED。
- 组/导出/清单写面票据（r110）：`wb_ticket claim` 新增 `kind:"group"`（建组用 `gid:"*"`，组操作用具体 gid）与 `kind:"manifest"` 目标；`wb_groups`（create/rename/archive/promote）、`wb_export_book`、`wb_export_mindmap`、`wb_export_graph{action:"export"}`、`wb_sources{action:"relabel"}` 接入显式 ticketId 与 strictTickets 必填票（读动作 stats/query/list 不要求票）；组/清单操作被占同样排队，成功后自动核销；面板 owner 动作继续豁免。
- 跨文件变更集持久化日志（r111）：`merge` 与 `move-batch atomic:true` 在事务开始前把 canon `.txt` 快照落到 `<dataDir>/change-journal/cs-*.json`，成功/失败回滚后删除；进程中途崩溃遗留的 journal 在插件 `apply` 启动时自动恢复（先把当前 `.txt` 备份到 `recovered-<id>/`，再恢复快照并移除崩溃后新增的 `.txt`，删除 journal）；坏/不可恢复 journal 保留并计入失败；r111 覆盖正常/失败清理、崩溃恢复、备份现场、坏 journal 与启动自动恢复。
- delete force 变更集事务（r112）：`wb_delete`（含 force 级联软删与 hard）现在整个文件移动/删除 + DB 软删/硬删 + 台账写入包在 `withCanonTx` 里（同一数据库事务 + canon txt 快照 + 持久化 journal）；成功后清理 journal、失败恢复文件/DB 并清理；回收站副本在失败时清除；票在 finally 释放，失败不再占票；r112 覆盖 force 删除、CASCADE_DELETED 警告、回收站落点、恢复与 rev 校验失败不产生 journal。
- MOD-03 质量门分层（r113）：`wb_validate` 回执新增 `layers`（dataContract / authenticity / structure / semanticAudit）与 `qualitySummary`；数据合同（结构扫描/候选正文）、真实性权威（引文覆盖/缺定位/来源角色 SCAN_WARNING）、结构完整性（关系/别名/重复/主体）分别归类；语义审计固定 `status:"not-evaluated"` 并注明由专家结合证据判断，不伪造 blocked/passed 语义结论；entry 与 chapter 两个 scope 均输出。
- MOD-01 合并重定向（r114）：`merge` 合并后把来源旧名与来源别名迁到目标条目的别名表（最多保留目标 8 个别名；冲突/已存在的名字跳过），旧引用按 name 仍能解析到合并目标；回执新增 `redirects` 与 `redirectsOmitted` 如实报告；来源条目仍软删；r114 覆盖旧名/旧别名解析、目标保留、别名满时不硬塞并报告 omitted。
- MOD-01 合并关系迁移（r115）：merge 在软删来源前读取来源条目的图谱关系边，把 source/target 中的来源 sid 替换为目标 sid 后重新写入；合并后变成自环（两端都成目标）的边丢弃并记入 `relationsDropped`，其余记入 `relationsMigrated`；来源软删触发器随后清理旧边；r115 覆盖迁移入/出边、丢弃自环、图查询仍连通旧邻居。
- MOD-01 旧 SID 重定向（r116）：merge 时把来源 SID → 目标 SID 写入别名表内部键 `@@redirect:sid:<旧sid>`（用户可见别名列表过滤该前缀）；resolveEntry 遇到软删/缺失的 sid 会查重定向并解析到存活目标；commitEntry 目标解析同样支持旧 sid（经旧 sid 更新落到目标）；merge 回执新增 `sidRedirects`；r116 覆盖旧 sid 读取/更新、目标正文、别名不泄漏内部键与校验不报 ALIAS 冲突。
- MOD-01 合并预览（r117）：`wb_move{action:"merge",preview:true}` 走只读路径（不写盘、不改库、不领票/加锁、不产生 journal），返回 target/sources、`redirectsPlanned`/`redirectsOmittedPlanned`、`sidRedirectsPlanned`、`relationsToMigrate`/`relationsToDrop` 与说明；预览后会核对来源仍存活、目标正文/rev 不变、旧关系仍在；正式 merge 可在预览后照常执行；r117 覆盖预览计划与最终合并一致。
- EX-03 变更影响分析（r118）：`wb_validate{scope:"impact",sid/name}` 只读输出 `impact`（target、depth=1、affected、byCore、totalRelations、basis=setting_graph manual relations 不含 mentions）；每个受影响对象带 direction（in/out/both）、core/label、why 复核原因、required 优先复核标记（part-of/kind-of/instance-of/depends-on/used-for/capable-of）；语义层仍 not-evaluated，报告明确只列确定性直接邻接、语义影响需专家；r118 覆盖只读不改 rev/不新增条目、无关系条目影响为空。
- EX-03 增量审计上下文（r119）：`wb_validate{scope:"impact"}` 读取目标最近修订（`dao.listRevisions` limit 2），输出 `impact.lastChange`（rev、previousRev、action、field 或 content、reason、actor/at/origin、前后字数），受影响项带 `priority`（required→high，其余 review）与 `incrementalHint`（结合最近修订 rev/action/字段复核）；报告增加最近修订行；r119 覆盖更新后 lastChange/previousRev/原因、触发点与新建条目的最简修订。
- EX-01 声明级意图/权威（r120，第一阶段）：`wb_sources` 新增 `declare`/`declarations` 动作；`declare` 记录已确认来源的声明级元数据（path/from/to/origin/intent/authority/scope/note/reason + evidence.sourceRole/manifestDigest）到组工作区 `声明意图.json`，不写 canon/库；`authority` 仅允许 provisional/disputed/superseded/unknown——工具自报 confirmed 被 `INVALID_CONTENT` 拒绝（confirmed 只归用户裁决/面板确认，confirmation 字段为 null）；校验 origin/intent/行区间与来源是否已确认；`declarations` 可按 path 只读查询；r120 26 断言。
- MOD-01 合并预览正文引用（r121）：`wb_move{action:"merge",preview:true}` 额外扫描其他存活条目的 `.txt` 是否包含来源旧名/别名，返回 `textReferences`（sid/name/file/matchedTerms/occurrences/note）与 `textReferencesNote`；明确只预览、不自动改写正文；目标与来源自身不计入；正式合并后其他正文仍保留旧名文本供人工核对；r121 覆盖多次出现统计与不自动改写。
- EX-01 声明用户确认（r122）：面板新增 `declarations` 动作（面板动作 20→21）——无 id 时列出声明台账；带 `id+decision` 时由 owner 执行 `confirm`/`reject`（basis 记录依据、by=user、source=panel、时间），写入 `声明意图.json`；agent 工具 `wb_sources declare` 仍不能自报 confirmed、也不能覆盖用户决定；r122 覆盖列表、confirm/reject、落盘与非法 decision/未知 id。
- EX-01 finalize 声明守卫（r123）：`wb_curate_finalize` 新增可选 `declarationReview: [声明 id...]`；finalize 读取组工作区 `声明意图.json`，未确认且未被驳回的 `proposal/question/rejection/supersession/protected_blank` 声明必须在 declarationReview 逐个申报，否则 blocked 并在 errors 点名 id/intent/authority；已驳回/已确认声明与无台账情况不产生该错误；r123 覆盖未申报阻塞、全部申报后仅剩其他门、用户确认后减少待申报项、无台账不新增错误。
- EX-03 增量字段差异（r124）：`scope:"impact"` 对最近修订的 before/after 正文用 `parseBody` 解析字段块并比较，`lastChange.changedFields` 列出实际变化字段（简介/详情/用户原文/AI 补充/未收录）；单字段变化时 `field` 取该字段名，多字段时回落 `content`；`incrementalHint` 与报告最近修订行展示多个改动字段；r124 覆盖只改详情/只改简介/同时改两个字段。
- MOD-01 合并更新正文引用（r125）：`wb_move{action:"merge",updateReferences:true}` 在合并时扫描其他存活条目正文里的来源旧名/别名，逐条通过 `commitEntry` 改写为目标名（正常走 rev/台账/两阶段与票据）；回执新增 `textReferencesUpdated`（sid/name/file/terms/rev）；默认 `updateReferences` 缺省为 false，不修改其他正文；r125 覆盖旧名/别名/多次出现替换、rev 递增、修订 reason 记录合并更新、默认不更新。
- EX-03 广域复核范围（r126）：`scope:"impact"` 对 `category=world` 的目标标记 `wideReview:true`、`reviewScope:"wide"` 并给出说明（全局规则变更需扩大复核范围）；普通条目 `reviewScope:"direct"`、`wideReview:false`、`wideReviewReason:null`；报告增加复核范围行；仍不伪造语义结论；r126 16 断言。
- EX-01 声明面板 UI（r127）：`status` 新增 `declarations`（listDeclarations 输出），statusShape 暴露；客户端新增「声明意图（EX-01）」卡片，逐条展示 origin/intent/authority/path/note，提供「确认」「驳回」按钮调用面板 `declarations` 动作（basis 为 面板按钮确认/面板按钮驳回），处理后刷新状态；CLIENT_BUILD 升至 2026-12-30.7 并重生成指纹；r127 覆盖 status 数据与 client.js 静态控件。
- EX-01 声明与校验联动（r128）：`wb_validate`（entry/chapter）读取组工作区 `声明意图.json`，解析条目「用户原文：路径#起-止」定位符与未确认声明（proposal/question/rejection/supersession/protected_blank，authority≠confirmed，status≠rejected）的区间重叠 → 生成 `DECLARATION_UNCONFIRMED` 冲突（带 declarationId/intent/authority/source/行区间）与 workOrder `confirm-or-revise-declaration`；冲突归入 authenticity 层；用户确认或驳回声明后该冲突消失。
- MOD-01 实体索引（r129）：`wb_lineage{action:"entities"}` 只读返回实体记录（anchorSid/displayId/name/category/aliases/redirectedSids）；实体来自当前组存活顶层条目 + 用户别名 + 合并 SID 重定向（内部 `@@redirect:sid:` 键不展示为用户别名）；支持给 `name`/`sid` 按旧名、旧别名、旧 SID 定位到稳定锚点并返回 query.resolvedSid；新增 DAO `listSidRedirects`；r129 18 断言。
- MOD-03/EX-01 优化候选队列纳入未确认声明（r130）：`prepareOptimizerWorkbook` 读取 `声明意图.json`，把未确认且未驳回的 proposal/question/rejection/supersession/protected_blank 声明生成 `declaration-unconfirmed` 候选（detail 带 id/path/行区间/authority/note，sourceId=声明 id，files=来源路径）；已确认 assertion 与用户驳回声明不进入候选；r130 8 断言。
- MOD-03 语义候选包（r131）：`prepareOptimizerWorkbook` 对条目正文扫描启发式待定/探索性措辞（也许/或许/可能/待定/暂定/尚未决定/还不确定/考虑让/TODO），命中生成 `tentative-language` 候选（标题、命中措辞、文件），说明仅供优化专家结合来源复核、不据此判定已确认事实；无命中不生成；r131 覆盖命中与不误报。
- MOD-03 留白保护候选（r132）：`prepareOptimizerWorkbook` 扫描条目正文中的「未收录/有意留白/暂不解释/不解释/留白保护/刻意留白」标记，命中生成 `protected-blank` 候选（标题、命中措辞、文件），提示优化专家保护作者留白/省略申报、不得误判为必须补完的缺口；无标记不生成；r132 8 断言。
- MOD-03 数值/规则候选（r133）：`prepareOptimizerWorkbook` 用正则启发式抽取条目中的数值+单位声明（年/岁/米/公斤/百分比/个/级/金币等，最多 8 条），命中生成 `numeric-claims` 候选（标题、抽取的数值声明、文件）；仅提示优化专家复核数值/规则一致性，不代表已判定冲突；无数值条目不生成；r133 7 断言。
- MOD-03 伏笔与时间线候选（r134）：`prepareOptimizerWorkbook` 增加 `foreshadowing`（伏笔/回收/未回收/埋下/铺垫）与 `timeline-claims`（@ts 日期、YYYY 年/月）启发式候选，带命中线索与文件；仅提示优化专家复核，不自动补写或判定事实/冲突；普通条目不误报；r134 14 断言。
- MOD-03 人物与 TRPG 候选（r135）：`prepareOptimizerWorkbook` 增加 `character-consistency`（人物/角色/性格/阵营/动机等线索）与 `trpg-runnability`（检定/属性/技能/回合/骰/DC/HP/SAN/等级/规则等线索）启发式候选；仅提示优化专家复核，不自动判定冲突；普通条目不误报；r135 13 断言。
- V1 退场审计（r136）：新增 `scripts/audit-v1-retirement.mjs`（`auditWorkspaceV1Retirement`/`auditManyV1Retirement`）只读识别工作区 `v2`/`legacy`/`mixed`/`uninitialized`/`missing`，`readyForV1Removal` 仅对 v2/uninitialized 为 true；批量输出 total/ready/notReady/allReady；文档 `docs/refactor/V1-RETIREMENT.md` 记录不破坏迁移依赖的安全退场顺序；r136 22 断言；V1 运行时兼容分支本版仍保留（迁移依赖未撤）。
- Host 角色白名单补齐（r144）：真实子代理会话暴露 `CURATOR_WB_TOOLS` 漏掉 preset 自身注册的 `wb_curate_report` / `wb_curate_coverage` / `wb_curate_finalize`，导致整理专家在 Host mask/guard 下被拒；已补入三个整理收尾工具，并为 `source-reader` 补上严格工作票所需的 `wb_ticket`。r144 直接走 Host monitor `activate` + mask + guard 路径验证整理/来源拆块/优化三种角色的放行与拒绝（25 断言），不再只测绕过监控的 core handler。
- 保障/全力模式图谱导出修复（r148）：`quickActionAllowed` 原先把快速模式的 `wb_export_graph` action 限制套用到所有档位，导致真实保障模式委托在收尾时被 Host 监控拒绝 `wb_export_graph{action:"export"}`；现在仅 quick 档限制导出，保障/全力正常放行，r148 走真实 Host mask/guard 回归 8 断言（4a56 会话问题）。
- 切换清空旧任务书状态：工作区或会话切换时客户端把旧 `result` 置空，避免 `mergeResult` 保留旧任务书/指令/委托信息，下一步只能基于新会话状态操作；r143 保底断言。\n- 任务书指纹跨会话锁定（r149）：面板请求会把会话记录的 `taskbook_path/taskbook_sha256` 与磁盘当前文件对比；被其他会话覆盖或删除时自动释放该会话的旧任务书状态（保留组绑定），返回 `TASKBOOK_CHANGED` 警告与旧/当前指纹，客户端清空旧 `result` 并提示重新生成任务书；控制面新增 `clearSessionTaskbook`；r149 9 断言。\n- 旧 JSON 组绑定同步：带已有 `bindings.json` 组绑定的旧会话首次打开面板时，把该组同步写入 `session_states.group_id`，随后 CWD 变动可正确报告并释放旧组；r145 补断言。\n- 会话状态入库与 CWD 变动释放（r145）：插件控制面 DB 升至 schema v5，新增 `session_states`（session_id / workspace_id / cwd / group_id / taskbook_path / taskbook_sha256 / taskbook_group_id / checked_json）；每次面板请求按当前可信会话写入 CWD，发现同一会话 CWD 变动时自动释放 JSON+DB 组绑定、清空任务书指纹与勾选，并返回 `SESSION_WORKSPACE_CHANGED` 警告；`buildTask` 落盘后记录任务书 SHA-256、路径与目标组；提供按 CWD+任务书指纹查询会话的接口；r145 25 断言。
- 会话作用域勾选与刷新/切换清理（r143 重写 / r146）：清单勾选改存控制面 DB（按 session+cwd 隔离，旧 `清单勾选.json` 仅兼容回退）；同工作区两个会话互不可见对方勾选；手动刷新先发送 `check{checked:[]}` 清空当前会话勾选，会话切换清空旧本地勾选并重新对齐新会话；刷新前正确保留 previous 工作区以触发 CWD 切换清理；r143 14 断言、r146 13 断言。
- 同会话多组来源合法（r147）：撤销此前“当前组 + 至多一个其他组”的同会话排他清理/混选拦截；同一会话可勾选任意多个组，多个其他组确认后由任务书流程创建临时组，不再按目标组数拒绝；跨会话由 DB 会话状态隔离；r147 8 断言。
- 回归：r4 面板契约、专家编排、安全边界、plugin-db 迁移、r1 等价性等更新；全量 157/157 套件、5077 断言通过；客户端构建 `2026-12-30.10`。
- 分组确认修复（r99）：只勾选其他组来源时，确认会自动把会话绑定到该唯一目标组，把全局清单快照复制到该组 `工作区/清单.json` 后再确认，来源清单写入目标组；确认失败/成功都收起待确认清单，错误通知不再被遮住。复现自用户灰灰组（组 08）确认被 foreign 拒绝、会话仍绑 00 的问题。
- 只读组计数：新增 `countEntriesReadOnly`，无 WAL 时用 `immutable=1`，有 WAL 时复制到临时目录读副本，并按 db/wal 大小+mtime 缓存；`listGroupRowsV2` 与 context 自动对齐均不再打开其他组库，不触碰其 `-wal/-shm`（r98）。
- 快速模式完整化（r102）：修复任务书让模型调用被禁用 `wb_write` 的矛盾——快速任务改为只读 + 原生 write/edit/apply_patch 写到隔离目录 `<组>/工作区/快速产物/`；产物首行必须带 `<!-- 世界全书助手:快速产物:未校验:仅预览 -->`，并写 `快速产物.marker.json`；委托时领 20 分钟工作区操作票（`workspace:<cwd>`，可续一次每次 +20min，第二会话撞票返回 TICKET_HELD 不发言）；Host `turn/end` 自动放票并校验快速产物，缺标记/空文件/缺标题/无产物时在快速目录生成《警告书》并给出全量回退步骤；`status.quickProducts` 暴露摘要与警告书。
- 手动轨道 Host 监控（r103）：「生成并复制指令」生成 `manualRunId` 并写入可复制指令与任务书；面板在任务生成时让 Host 监控待命（不立即限制会话），只有下一条包含轨道标记的 `user/message` 才激活对应档位 mask（快速放行原生写、禁 wb 写/导出；保障禁原生写/shell），`turn/end` 自动释放；状态接口显示 `hostMonitor.manualPending`。

## 2.2.1

### 2026-12-29 · Stage 2 继续：unlock/task-steps/append 端口化 + 重复 import 合并

- `application/apply/unlock.mjs` 改用 `context.ports.fs/hash`（保留无端口回退）；`application/experts/task-steps.mjs` 改用 `context.ports.fs`；`application/entries/append.mjs` 移除 node:fs；`nodeFilePort` 增加 join/safeControlFile/acquireLock，新增 `nodeHashPort`。
- 合并 20 个文件中同模块的重复 import（namespace + named 用解构常量承接），边界债务 213 → 169（本轮前 205 → 169）。全量 verify 10 步 117/117、4396 断言通过。

### 2026-12-29 · Stage 2 起步：context.ports.fs 注入 + adjudication 端口化

- 新增 `src/infrastructure/fs/node-ports.mjs`（`nodeFilePort`：exists/readText/writeJsonAtomic）并由 infrastructure/fs 公共入口导出。
- `createContext` v1/v2 注入 `ports: { fs: nodeFilePort }`；`application/apply/adjudication.mjs` 移除 `node:fs/node:path`，改用 `context.ports.fs`；`buildApplyPreview` 透传 context。
- 边界债务 213 → 211（清偿 adjudication 的 2 条 node builtin）；模块 223 → 224，语法文件 375 → 376；verify 10 步 117/117、4396 断言通过。

### 2026-12-29 · Stage 3 收口：schema v4 删除 3 张闲置表

- `PLUGIN_DB_SCHEMA_VERSION` 3 → 4；DDL 不再创建 `idempotency_keys / service_groups / settings`（避免与现有 JSON/文件真相重复），v1/v2/v3 旧库打开时自动 DROP 并记录 `migrated_from_v3_at`。
- r69 增至 71 断言（含模拟 v3 旧库→v4 删除三表的迁移用例）；系统 Node verify 10 步 117/117、4396 断言通过。9 张闲置表全部有结论：6 张已接线 + 3 张在 v4 删除。外键/CHECK 约束与旧组库历史问题仍未处理。

### 2026-12-29 · Stage 3 继续：cost_estimates 接线

- 新增 `recordCostEstimate`（plugin-db/audit）；面板 `scan` 返回 estimate 时写入 `cost_estimates`（scenario=scan、provider/model、低价/高峰 CNY、价目版本/来源、counts/priceKnown/currency inputs）。
- r71 增至 82 断言；系统 Node verify 10 步 117/117、4393 断言通过。9 张闲置表已接线 6 张，剩余 3 张（idempotency_keys / service_groups / settings）待决策。

### 2026-12-29 · Stage 3 继续：trusted_handoffs / approvals / audit_events 接线

- `recordDelegateRun` 在拿到 handoffPath/handoffSha256 时同步 upsert `trusted_handoffs` 表；`delegateStart` 把冻结交接包哈希传入。
- `recordExpertStarted / recordExpertFinalized / recordExpertReleased` 与 `recordDelegateRun` 写入 `audit_events`（delegation.recorded / expert.started / expert.verified / expert.released）。
- 面板 `adjudicate` 动作写入 `approvals`（每条用户裁决一条，kind=adjudication）与 `audit_events`（adjudication.confirmed）。
- r71 增至 79 断言、r62 增至 26 断言；系统 Node verify 10 步 117/117、4390 断言通过。9 张闲置表中已接线 5 张，剩余 4 张（idempotency_keys / cost_estimates / service_groups / settings）待决策。

### 2026-12-29 · Stage 3 部分：delegations / expert_activations 生产接线

- `recordDelegateRun` 同步 upsert `delegations` 表（run_id / session_id / request_id / workspace_id / group_id / handoff / status）；r71 断言真实落库。
- `recordExpertStarted / recordExpertFinalized / recordExpertReleased` 同步维护 `expert_activations` 表（running → completed / released + released_at）；r71 校验状态流转真实落库。
- r71 增至 74 断言；系统 Node verify 10 步与全量 test/run 117/117、4383 断言通过。其余 7 张表（trusted_handoffs / approvals / audit_events / idempotency_keys / cost_estimates / service_groups / settings）仍未完成去留决策或接线。

### 2026-12-29 · Stage 1：EX-02 结构化裁决 · EX-05 专家检查点/预算/等待/恢复 · MOD-02 混合检索注入

- **EX-02**：优化台账条目新增 `issueType` 与 `decisionOptions`（语义 id：conflict=`keep-forward/keep-negative/isolate-narrative/custom`，gap=`mark-gap-candidate/keep-blank/defer/custom`，evolution=`record-evolution/keep-current/defer/custom`），全部 `isDefault:false`、无默认选择；兼容保留 `options A-D` 与旧裁决字母。`adjudicateLedger` 接受语义 id 或旧字母，裁决记录写入 `optionId / issueType / option`，apply 仍按兼容字母读取。
- **EX-05**：任务步骤新增 `budget`（tokens / CNY，状态 ok/warning/exceeded）、`checkpoints`（最近 50 条）、`waiting`（等待复核）、`restart` 与 `readExpertRecovery`；`wb_expert_start` 在预算已超限时拒绝继续启动子代理，启动时写检查点并结算等待状态，子代理结果就绪进入等待复核。面板 status 返回 `expertRecovery`。
- **MOD-02**：`wb_brief` 场景检索升级为混合可解释检索：名称/简介字面、词项、中文 bigram、别名（`aliases` 表）、图谱一跳邻接加权；每个节点返回 `score`、`reasons`（literalName/termHits/aliasHits/bigramHits/graphNeighbor/aliases）与来源锚点 `file/rev`；回执增加 `search:{mode:'hybrid', factors, explainable:true}` 与“AI 不得自行补设定”规则。
- 测试：r62 24 断言、r58 47 断言、r4-tools-extra 182 断言通过；全量系统 Node verify 10 步与 DSH 内置 Node 全量均 117/117、4378 断言通过。

### 2026-12-29 · Stage 0 模型作用域（父会话/子代理）· 账号余额判断 · 无法估算价格

- `modelSelect` 扩展 `scope`：`default`（兼容旧调用，写 DSH 默认模型）、`parent`（`Agent.model.select` 真正切换当前会话，下一个模型步骤生效，读回校验防 no-op）、`child`（校验后持久化 `modelRoutes.child / childRoles`；带活动 `childId` 时调用 `subagents.selectModel`）。
- 设置模型新增 `modelRoutes`（`parent / child / childRoles`）与校验；`resolveChildModelRoute` 按角色优先、再统一子代理默认。`wb_expert_start` 的 7 处 `startActivation` 全部携带 `agentOptions: { provider, model, reasoningEffort }`（含 fork 继承助手）。
- 账号识别：仅显式 allowlist `provider = deepseek-account` 且 `deepseekAccount.getBalance` 可用时判为 DSH 自配账号；`modelSelect` 回执返回 `account`、`balance`、`sufficiency`（sufficient / insufficient / no-estimate / currency-mismatch / unavailable），与本次 `estimatePeak` 对比并给出明确文案；非账号 provider 返回 `price.priceKnown` 与价目单价数组（`resolvePriceProfile`）。
- 面板模型卡新增「应用对象」下拉（DSH 默认 / 当前会话（父会话）/ 专家子代理）与子代理角色下拉；「价格预期」在价目未知时显示红色加粗的「无法估算价格」，选中已知模型时按所选模型价目重算低价/高峰估算。
- 客户端 Cordis 关联服务键迁移到 `remote:desktopFiles`（DSH 0.4），保留 `remote.desktopFiles` 旧键回退兼容 0.3。
- 构建号 `2026-12-29.7`；r71 69 断言（父/子切换、路由持久化、账号余额不足/足够、未知价格）、r58 40 断言（curator 子代理 agentOptions）、r4-panel 421 断言。系统 Node verify 10 步与 DSH 内置 Node 全量均 117/117、4356 断言通过。

### 2026-12-29 · 提示词与增强页重写（四段式）

- 执行区「世界书提示词与增强页」按用户 2026-12-29 定版重写为四段：**提示词显示框**（默认自动回填 `DEFAULT_TASK_PROMPT`，可写一次性提示词）→ **四种注入预设**（强调详细/关系/来源/精简，勾选时把对应片段追加到提示词尾部）→ **世界书增强类型**（下拉可勾选菜单，默认折叠，含 TRPG 规则书/模组、游戏设定集、小说设定集）；增强页管理收进该下拉内）→ **确认行**（清空设置 / 恢复默认 / 保存设置）。
- 删除页面上的：设定集类型模板、模板正文、用户补充提示词、通用世界书说明、最终注入预览、当前注入摘要，以及提示词库入口。设置页的「当前注入」行同步移除。
- 设置模型新增 `enhancementTypes`（白名单校验 4 类）；任务书不再按旧 `bookTemplate` 全局注入模板，改为只注入本次勾选的增强类型说明（`BOOK_TEMPLATES` 仍供页面 builder 按 profile 使用）。`buildTask` 任务书新增「本轮启用的世界书增强类型」小节。
- 新增面板设置动作写入工作区文件：`POST settings {patch, writeWorkspaceFile:true}` 在 `<组>/工作区/提示词设置.json` 原子写出 `prompt / promptTags / enhancementTypes / defaultPrompt / composedPrompt / savedAt / group`，响应返回 `promptSettingsFile`；旧版 v1 布局回退到 `paths.logs` 目录。
- 客户端构建号 `2026-12-29.3`；client.css 增加增强类型下拉/复选样式。r4-panel（406 断言）与 r4-panel-settings（77 断言）更新为四段式与工作区文件回执断言；r79 保持增强模板库断言。系统 Node 与 DSH 内置 Node 全量均 117/117、4310 断言通过。

### 2026-12-29 · 多厂商模型价目/未知价格与控制面 schema v3

- 价目目录扩展：新增 Claude Haiku 5.5、GPT-5.4 mini/nano、GPT-5.2/5.1、GLM-5.3/Flash/FlashX 官方价目；模型名归一化支持 `[官]` 前缀、provider/ 前缀、点/下划线/大小写等变体；未知模型 `priceKnown:false` 且 `cost:null`，面板价格预期显示「未知价格」，币种符号按 USD/CNY 显示。
- 控制面 DB schema v3：`usage_events` 新增 `pricing_model/parent_session_id/root_session_id/role/tier/currency/price_known/official_list_price/route_matched/price_source/verified_at`；`ensurePluginSchema` 对 v1/v2 旧库先执行幂等 DDL，再用 `PRAGMA table_info` 逐列 `ALTER TABLE` 补列并建 `idx_pdb_usage_tree`，未知更新版本 fail-closed。
- 面板写入 usage 时填父子会话/根会话/角色（parent/child）、价目规范模型与价格可信度元数据；r71 断言这些列真实落库。r69 新增 v2→v3 旧表 ALTER 迁移用例；r70 扩展市场模型/未知价格断言。

### 2026-12-28 · 面板模型行清理、官方价目与宿主模型路由核对

- 面板运行方案顶部的「模型选项」卡片删除「当前会话模型」「DSH 默认模型」两行及对应样式；折叠标题改为「模型选项 · 选择默认 / 加载中…」，保留下拉目录、刷新与「保存默认模型」。r4 新增三条否定断言，r4 面板通道 419 条通过。
- 价目纠正为官方人民币表：`deepseek-flash`（V4.1-Flash-1214）输入未命中 1/2、输出 4/8、缓存命中 0.02/0.04；`deepseek-v4-pro`（V4-Pro-0813）输入未命中 4.5/9、输出 13.5/27、缓存命中 0.15/0.30（空闲/高峰，元/1M tokens）；来源与核对日写入 `PRICE_SOURCE`。
- 新增 `PRICE_MODEL_ALIASES`（`deepseek-v4.1-flash` 等映射到 `deepseek-flash`）；`resolvePriceProfile({model,provider})` 区分官方路由与第三方中转（`routeMatched`），未知模型保持 `priceKnown=false`。
- `usageFromSession` 按每条 assistant/message 的 `time` 用官方北京时间峰谷规则自动选 `peak/offpeak`（可显式 `tier` 覆盖），事件保留实际模型与 `pricingModel`、`priceSource`、`routeMatched`；缓存桶与 reasoning 子集不重复计价。r70 现阶段 80 条通过。
- 核对 DSH 0.3.0-rc.5 Host 模型能力：父会话可用活 Agent 的 `agent.model.select()`；子会话可在 `startActivation({agentOptions})` 逐次指定；插件现有 `modelSelect` 仍只保存默认选择，专家子代理默认继承父路由。详 `docs/HOST-MODEL-PRICING-2.2.1.md`。
- **真机缺陷修复**：`src/interface/tools/expert.mjs` 的 7 处 `subagents.startActivation` 补传 DSH rc.5 必需的 `signal`（取 `exec.signal`），修复专家子代理在真实宿主创建前即抛错；r58 断言 signal 透传。
- **价目/预览链路补强**：面板 `scan` 由 Host 注入当前会话 `model/provider`，`estimate.cost` 带实际模型与官方列表价/中转标记；`ownEvents()` 防止 fork 子会话重复计继承 usage；节假日表补 2025–2027（2027 依据国办发明电〔2026〕10号）；缺事件时间标 `priceKnown:false`；非法 `tier` 归一化；自定义 `prices` 缺 `hit` 时按 miss 计并拒绝负值；未知模型保留 `routeMatched`；`modelSelect` 在模型目录不可读时 fail-closed；客户端显示计费模型与中转 caveat，余额预警仅限官方路由。r70 80 条、r71 32 条、r58 36 条通过。

### 2026-12-28 · 2.2.0 基线迁入与版本同步

- 从 2.2.0 沙箱完整复制插件代码到独立 2.2.1 沙箱；2.2.0 沙箱与发布包保持不变，仅作基线比对。
- 版本号同步为 2.2.1（`package.json`、运行时版本常量、新库 `app_version`）；当前版本标识文档同步，历史 2.2.0 条目保留。
- 本次只做基线与版本文档同步，不包含功能行为或重构变更；框架整合重构在此基线上进行。

## 2.2.0

### 2026-12-26 · 增强页构建助手 / 世界书提示词迁移执行区 / 设定集类型模板

- **enhancement-page-builder（curator 专属子构建器）**：
  - 新增隐藏 preset `worldbook-enhancement-page-builder`（`presets/enhancement-page-builder.mjs`），不进入用户面板；
  - 仅 curator 可调用 `wb_expert_start({role:"enhancement-page-builder",pageId,profile,baseRev})` 启动；父代理/optimizer/helper/source-reader/其他子角色均被拒绝；
  - 新增 `src/core/enhancement-pages.mjs`：page draft 存储路径 `<组>/增强页/_draft/<page_id>/page.json`（如 `大肥鱼工作室/未分组/增强页/_draft/trpg-m1/page.json`），启动时创建初始 draft；已有 draft 不覆盖；
  - builder 权限仅含只读基座/来源 + `wb_page_draft_read` / `wb_page_draft_write`（只允许上述 page draft 路径）；不能写基座 canon/图谱/台账，不能启动子代理；
  - curator 工具白名单加入 `wb_expert_start`（仅用于启动 builder）；修复 source-reader 分支此前因变量时序不可用的隐患。
- **世界书提示词迁移执行区**：
  - 设置页不再渲染提示词卡；执行区顶部、专家增强上方新增“世界书提示词”折叠区；
  - 世界书提示词与专家增强均默认折叠（`defaultOpen:false`）；
  - 提示词区包含“设定集类型模板”选择、提示词编辑、注入片段、保存/恢复/清空、提示词库（另存/删除/选择）；
  - 新增 `BOOK_TEMPLATES`：通用 / TRPG 规则书 / TRPG 模组 / 游戏设定集 / 小说设定集；任务书通过 `composePrompt({bookTemplate})` 注入对应模板 + 用户提示词 + 标签；
  - `promptLibrary` 返回 `templates`；设置新增 `bookTemplate`（默认 general）；`scanSources`/`buildTask` 链路保持使用。
- **回归**：新增 r78（builder 启动/路径/权限/草稿读写）、r79（提示词模板）；更新 r4/r14/r49 契约断言（设置页 3 张卡、提示词执行区、6 个内部 preset）。
- **P0 增强页协议与 finalize**：新增 `增强页协议-2026-12-26.md`；`enhancement-pages.mjs` 增加 profile 允许域、`baseSnapshotDigest`、`base_refs` 校验（`BROKEN_BASE_REF`/跨组）、`validatePageDraft`、`finalizePageDraft`（draft→final、已存在正式页拒绝覆盖、`BASE_REV_STALE`）；新增 r80；
- **P0 page task / profile template**：`recordPageBuilderStarted` / `recordPageFinalized` 接入 page 任务节点；builder 启动时把 `profile` 对应设定集模板注入 prompt（per-page profile，而非强行套全局模板）。
- **P0-2 callable tools**：新增 curator preset 工具 `wb_curate_page_validate` / `wb_curate_page_finalize`（不增加全局 19 工具表）；校验 page schema/base_refs/base snapshot，通过后 draft→正式页并记录 page receipt；r81 覆盖。
- **P1-1 profile skills**：新增 `trpg-rulebook-editing`、`trpg-module-editing`、`game-setting-editing`、`novel-character-editing` 四个 skill；profile 映射写入 `PAGE_PROFILE_DEFS.skill`，builder prompt 注入对应模板与 skill 名称；新增 r82。
- **P1-3 跨页审计基础层**：新增 `src/core/enhancement-audit.mjs`（正式页合同校验、共享 base_refs、visibility 分布、断链/stale 汇总）；新增 r83。
- **P1-4 source-reader 配合**：curator 现在可启动 `source-reader` 与 `enhancement-page-builder`（父代理仍只能启动其原有角色）；builder 读取 source-reader 草稿，不直接吞超大来源。
- **P1-2 HTML 多页基础 + P0-5 导出过滤**：`exportWorldbook` 增加 `pageView: all|player|gm`；读取正式增强页，player 模式在导出前过滤非玩家可见条目，gm/all 包含全部；HTML 追加增强页导航/锚点/条目与 base_refs 基座链接；JSON 同步带 `enhancementPages`；旧 HTML 无增强页时保持逐字节兼容（r1）；新增 r84。
- **P1-2 完成度提升**：增强页 tab 切换、页面/base_ref 锚点、返回增强页按钮（sessionStorage 保存 page + 滚动位置）、`.enhPage` 作用域 CSS；r84 扩展断言。
- **P1-3 optimizer 接入**：新增 `wb_opt_page_audit`（optimizer 专用只读工具）汇总正式页共享 base_refs、visibility、断链/stale 与合同错误；优化专家提示词要求独立语义判断并写台账，不把工具结果当用户裁决。
- **P2-1 最小 TRPG 动态状态机**：page 可选 `runtime: {kind:"trpg_state_machine", initial, states:[{id,title,text,choices:[{label,to}]}]}`；validator 校验状态 id 唯一/初态/转移目标/仅 trpg_module；HTML 播放器支持开始、状态文本、选项跳转、上一步；新增 r85。
- **P0-3 回归**：新增 r86 验证 page task lease 与 verified receipt（`runId:page:pageId`）。
- **设定集模板切换修复**：五个模板正文重新写成分 profile 的多行提示词（TRPG 规则书/模组、游戏、小说各不同）；提示词区新增「模板正文（切换后注入任务书）」与「最终注入预览」，模板切换时可见注入内容随之变化；`client.js` 明确“用户补充提示词（模板会先注入）”；r4-panel-settings 实测切换模板后任务书注入段确实改变；r79 断言专项模板正文互不相同且多行。
- **H-08 runtime visibility**：`runtime` 支持 `visibility`（runtime / state / choice，缺省按 player-visible）；`filterPageRuntimeForView` 在 player 导出时裁剪 GM-only 状态与相关选项、移除断链 choices、必要时丢弃 runtime；export 与 HTML 播放器双重过滤；r85 验证玩家版不含 GM runtime 文本且 GM 版包含。
- **H-02 page revision 历史**：`finalizePageDraft` 新增 `allowRevision` + 必填 notes；旧正式页归档到 `<组>/增强页/<page_id>/revisions/page-000N.json`，当前页 `revision` 递增；`pageRevisionHistory` 返回当前/归档链；curator 工具支持 `allowRevision`；r80 验证拒绝静默覆盖、显式新版本、归档与历史。
- **UI 视觉与可读性**：移除旧的“资料放 投递/、链接写 链接清单”提示行；`client.css` 增加磨砂渐变底板、卡片半透明玻璃层、明显的主/次按钮对比、输入/下拉 hover/focus、卡片 hover 阴影、区域标题与提示文字可读性；模板区新增模板正文与最终注入预览；r4-panel 增加主题/提示删除守卫。
- **H-01 page task 调度基础**：新增 `planPageTask` / `nextPageTask` 与 curator `wb_curate_page_plan`；`wb_expert_start({role:"enhancement-page-builder",runId})` 不传 pageId 时会自动取当前 run 下一个已登记 page 任务（profile/baseRev 带入；无 pageId 时仍拒绝）；r78/r86 覆盖。
- **H-09 source_refs 证据校验**：`validatePageData` 核验 source_refs 是否属已确认来源（`SOURCE_NOT_CONFIRMED`）、文件行区间格式/越界、URL 不得带文件行区间；r80 增加未确认来源与越界回归。
- **H-04 增强页管理 UI（初版）**：`workspaceStatus` / 面板 status 增加 `enhancementPages`（page_id、profile、draft/final、revision、条目数、是否有新草稿）；执行区新增默认折叠的「增强页管理」卡片，显示各页状态/条目/草稿待审；明确仍由整理专家通过 page 任务构建，不暴露 builder。
- **H-03 per-page 模板覆盖**：page 任务/草稿新增 `templateKey`；curator plan、`wb_expert_start`（builder）可显式覆盖该页模板，缺省才按 profile 选择；任务书全局 `bookTemplate` 与 page builder 的 profile/page 模板不再混用；r78 验证 auto-page 可带 `templateKey` 覆盖默认模板。
- **H-05 source-reader 自动派发**：`wb_expert_start({role:"source-reader", autoDispatch:true, contextWindow?})` 会读取来源清单、按 `planSourceBudget` 计算大来源分块，并批量启动最多 8 个 reader；无大来源时返回空列表；r78 验证实际派发多个 reader。
- **H-01 租约恢复**：`nextPageTask` 检查 running page 任务，lease 过期后标记 stale 并能再次取到；r86 验证未过期不重复派发、过期自动恢复。
- **H-06 跨页审计 skill**：新增 `enhancement-page-cross-audit` skill，要求 optimizer 先用 `wb_opt_page_audit` 取确定性证据，再做语义判断并通过台账工具写建议；不写 page/canon；r82/r3 覆盖。
- **H-04 页面管理操作**：新增面板动作 `page`（validate/finalize/revisions/list）；「增强页管理」卡片对草稿提供「校验」「定稿」，定稿页提供「历史」；定稿成功后刷新 page 状态；r4/r19/r37 覆盖动作面与客户端调用。
- **P2 custom profile 基础**：`<组>/增强页/_profiles.json` 可注册自定义 profile（label/roles/visibility/skill）；不能覆盖内置四类；`ensurePageDraft`/`validatePageData`/builder skill 解析读取自定义 profile；新增 r88。
- **P2 并行 page builder**：`wb_expert_start({role:"enhancement-page-builder", autoDispatch:true, runId})` 会批量取当前 run 的 pending page 任务并并行启动最多 4 个 builder；每个 builder 独立 pageId/profile/baseRev/templateKey；r78 验证两个任务并行派发。
- **P2 动态规则扩展**：runtime 支持 `variables`（boolean/number/string）、choice `when`（eq/ne/gt/gte/lt/lte 或等值）与 `effects`（set/add/sub）；HTML 播放器维护变量、按条件显示选项、应用效果、上一步恢复变量、保存/读取（localStorage）；校验未声明变量/非法操作；r85 扩展。
- **P2 骰子检定**：choice 支持 `roll:{sides,target,bonusVar?,successTo,failTo}`；validator 校验骰面/目标/成功失败状态/加成变量；HTML 播放器执行 dN+bonus 对照目标跳转并显示检定结果；保存读取含最近检定；r85 扩展。
- **H-03 UI 说明**：模板下拉标注为「设定集类型模板（基座任务书；增强页可单独覆盖）」；page 管理卡片显示 page 的 templateKey；r4-panel 保持模板相关断言。
- **H-03 页面模板编辑 UI**：page 管理卡片为可编辑草稿增加「页面模板」下拉（WbDropdown，按 profile 默认或覆盖 key）；新增 page action `setTemplate`，只改 draft 的 `template_key` 并刷新状态；r4-panel 覆盖；使用 WbDropdown 保持无原生 select。
- **H-06 跨页审计面板入口**：新增 page action `audit`，返回 `auditEnhancementPages` 结果；增强页管理卡片增加「跨页审计」按钮，提示正式页数/共享 base_refs 或首个错误；r4-panel 覆盖。
- **H-04 条目可见性编辑**：page 管理卡片新增「条目可见性」折叠行，每项用 WbDropdown 改 visibility；新增 page action `setVisibility`，按 profile 允许域校验并只改 draft；status 增加 entryList/visibilityOptions；r4-panel 覆盖。
- **H-04 页面登记 UI**：增强页管理卡片新增「登记构建」表单（page_id + profile + WbDropdown），使用当前 `delegation.runId` 调 page action `plan`，登记后由 curator 启动 builder；无活跃 run 时明确提示；r4-panel 覆盖。
- **H-01 page task 状态 UI**：`listPageTasks` 返回 run 内 page 任务（status/attempts/errorCode/lease）；面板 status 增加 `pageTasks`；增强页管理卡片显示“本次运行 page 任务”及每个 page 的状态、profile、templateKey、错误码；r86 覆盖列表与 r4-panel 覆盖 UI 绑定。
- **H-04 条目正文编辑**：status entryList 增加 content；新增 page action `setEntryContent`（只改 draft，非空标题/正文校验）；增强页条目行增加「编辑正文」details/textarea，失焦保存并刷新；r4-panel 覆盖。
- **H-01 恢复按钮**：新增 `retryPageTask` 与 panel action `page/retryTask`；只允许 failed/stale page 任务回到 pending 并清 lease/error；page 任务行对 failed/stale 显示「重试」，不直接启动 builder；r86 覆盖重试后再次可调度。
- **H-09 source_refs excerpt**：page `source_refs` 对象可带 excerpt；validator 将 excerpt 与指定行区间正文逐字核对，空 excerpt / 不在区间内报错；r80 覆盖。
- **P2 物品栏/条件**：runtime.variables 支持 string[]（物品栏）；choice.when 支持 hasItem/notHasItem；effects 支持 addItem/removeItem（去重）；HTML 播放器实现物品增删与条件判断；validator 校验数组元素/条件/操作 value 类型；r85 扩展。
- **H-01 builder 结束/失败分类**：新增 `recordPageBuilderFinished`；builder 正常返回 → `awaiting_review`（不被重复调度，等 curator finalize），异常 → `failed`（可重试/再次调度）；`trackChild` 增加 onError 回调；r86 覆盖。
- **H-04 安全启动入口**：新增 page action `requestBuild`：面板不直接 spawn builder，而是通过 `agents.get(sessionId).followup` 给活跃父代理发消息，请求 curator 调用 `wb_expert_start`；无活跃父代理返回 `no-active-parent-agent`；page 任务行对 pending/failed/stale 显示「启动构建」；r4-panel 覆盖。
- **工作票 v2 基础**：`claimTicket` 持有者记录 `renewals:0`；新增 `renewTicket`，同一持有者最多续票一次、每次延长 5 分钟；非持有者/过期/超过上限拒绝；r28 覆盖。
- **工作票 v2 意图前置**：`claimTicket` 支持 `intent`（240 字符内）并记录在票持有者；r28 覆盖。
- **历史 apply 前置计划**：新增 `buildApplyPlan`（只读）、optimizer 工具 `wb_opt_apply_plan`；列出已裁决 ready/未裁决 pending 条目，明确 `applied:false`、仍需用户/宿主确认；不改台账/canon；新增 r89。
- **H-06 optimizer 台账快照**：`wb_opt_page_audit{writeLedger:true}` 可把确定性审计（pages/sharedBaseRefs/errors/warnings）写入交接台账 `meta.pageAudit`；不写 canon、不声称用户裁决；r81 验证写盘。
- **Host 监控 UI**：执行区新增默认折叠「Host 监控」卡片，展示 guard 是否安装、活跃数、历史数、活跃条目的 role/tier/experts/交付状态/工具计数；r4-panel/r14 覆盖。
- **父会话预检基础**：新增 `precheckWorkspace`（只读）：检查已确认来源清单、文件来源可读性/工作区范围、重复路径/URL；`workspaceStatus`、面板 status 与 Host 卡片展示预检结果；不写文件；r80 覆盖。
- **委托回执带预检**：`delegateStart` 回执增加 `precheck`，保留发送中记录；不影响原有委托权限/来源闸门。
- **H-04 页面选择**：增强页管理卡片新增「选择页面」WbDropdown，可按 page 过滤/选中查看；r4-panel/r14 覆盖。
- **历史 apply 面板入口**：新增 panel action `applyPlan`（只读）；用户裁决区新增「查看 apply 计划」按钮，显示 ready/pending 数量，不写 canon/台账；r4/r19/r37 覆盖；PANEL_ACTIONS 17 条。
- **custom profile 面板联动**：workspaceStatus/面板 status 暴露 `pageProfiles`（含 `_profiles.json` 自定义）；登记构建的 profile 下拉使用该列表；r88 覆盖。
- **H-01 一键重试并启动**：failed/stale page 任务「启动构建」按钮会先 `retryTask` 重置为 pending，再 `requestBuild` 请求父代理/curator 启动；按钮文案显示「重试并启动」；r4-panel 覆盖。
- **P2 多条件链**：runtime choice 新增 `whenAny`（非空条件对象数组，内部组 AND、组间 OR）；与 `when`（AND）同时生效；validator 校验变量引用/操作符/value；播放器 whenOk 支持；r85 覆盖。
- **H-06 跨页审计结果持久展示**：增强页管理卡片保存最近一次 audit 结果，显示通过/发现问题、正式页数、共享基座引用、warnings、errors（最多 8 条）；r4-panel/r14 覆盖。
- **H-01 尝试耗尽与显式重置**：failed page 任务达到 max_attempts 后由 nextPageTask 标记 `exhausted`，不再自动调度；`retryPageTask` 允许 failed/stale/exhausted 并重置 attempts=0；面板对 exhausted 提供「重试并启动」；r86 覆盖。
- **插件控制面 DB v2 + optimizer 信号**：schema v1→v2 自动迁移并新增 `optimizer_signals`、`apply_grants`、`apply_batches`、`apply_results` 表；`wb_opt_finalize` 成功后写 signal（ledger hash、finalize digest、item/pending count）；status/progress 暴露 pending signal；推翻侧栏面板，改为面板收到 signal 自动弹裁决 modal；r69 覆盖 DB/signal，r4/r14 覆盖弹窗。
- **历史 apply 后端 + modal 第二步**：新增 `apply-workflow`（grant / page_entry patch / 整批写回 / 整批回滚 / 回执）；应用弹窗：裁决 → apply 预览 → 确认整批应用 → 结果；V1 暂只支持 page_entry（基座条目待下一阶段）；新增 r90。
- **apply entry target**：支持已有基座条目的 `replace_content` 与 `append_section`（复用 commitEntry 的锁/票/baseRev/审计；失败时先逆写回滚再整批状态记录）；r91 覆盖两项；整批回滚失败路径仍待注错测试。
- **工作票迁移到插件 DB**：`work_tickets` 表（key/cwd/file/holder/waiting/history）替代 `写票.json` 作为权威存储；首次读取时一次性导入旧 `写票.json`；保留按文件锁作为跨进程锁；r28/r30 改读 DB store。
- **整批回滚注错测试**：r92 注入第二页 page.json rename 失败，验证第一页文件/revision 恢复、第二页保持；页面快照回滚路径有覆盖。
- **completer 独立授权**：新增 `completer_grants` 表与 `completerGrant` 面板动作；`wb_expert_start(completer)` 必须持有未消费/未过期的父会话 grantId，参数自报 userConfirmed 不再能绕过；父代理持 grant 才可启动；r66 覆盖缺 grant、错调用者、正常启动与 grant 重用拒绝。
- **旧票簿迁移回归**：r28 构造旧 `写票.json`，验证首次读取导入 DB、旧持有者仍阻止新会话抢占；文件仅作一次性导入源。
- **append_section 真实追加**：apply 的 entry `append_section` 现在读取 anchor 字段原正文，再以 `旧正文 + 换行 + 新内容` 交给 commitEntry section 写回，保留旧内容；r91 增加旧内容保留断言。
- **entry 回滚注错测试**：r93 注入第二个 entry 文件 rename 失败，验证第一个 entry 经反向写回恢复旧正文、第二个未写入；r93 覆盖 entry 反向回滚路径。
- **apply 文本 diff 预览**：新增 `buildApplyPreview`（page_entry 读正式页并计算 before/after/diff；entry 读文件并计算 diff）；面板 apply 弹窗展示 diff/pre；r90 覆盖预览正文。
- **补完授权通知父代理**：`completerGrant` 成功后向活跃父代理发 worldbook 消息携带一次性 grantId，要求父代理启动独立 completer；无活跃父代理时返回 spoken=false；UI 区分已通知/需稍后。
- **混合 apply 回滚测试**：r94 注入 entry 文件 rename 失败，验证 page_entry 页面内容/revision 快照恢复、基座正文保持旧内容；混合 page+entry 整批回滚覆盖。
- **执行区卡片合并**：世界书提示词与增强页管理合并为一张「世界书提示词与增强页」折叠卡（内部保留原两块内容）；Host 监控在 0 active 时隐藏，并对 experts 字段做非数组保护；开屏重看入口从版本号双击移到顶部「世界全书助手」双击；r14/r4 覆盖。
- **同页多 target apply 测试**：r90 扩展为同页两个 page_entry target，验证一次 grant 写入两条条目、同页只递增一次 revision（revision=2）；应用结果 applied=2。
- **Host 活跃条目回归**：r14 注入 active hostMonitor 且 experts 为对象，验证面板实际渲染不崩溃并显示 Host 监控；覆盖开屏崩溃的潜在 experts 类型问题。
- **completer 草稿阶段**：completer 工具面批准 `wb_draft_write`（仍禁止 wb_write/wb_move/canon 写入）；completer 人设与任务书改为“只读 canon + 草稿，canon 写入需后续单独授权”；r66 覆盖。
- **开屏/弹层定位修复**：新增 `.wb-root>.wb-overlay` 与 `.wb-root>.wb-splash` 定位/层级覆盖，修复 `.wb-root>*{position:relative;z-index:1}` 把开屏和弹层压回文档流、导致开屏只出现在底部的问题；r14 增加两条 CSS 守卫。
- **DB v1→v2 迁移回归**：r69 模拟 v1 旧库（删除 v2 新表并降 schema_version），重开验证自动补回 optimizer_signals/apply_*/work_tickets/completer_grants 六张表并升至 v2。
- **真实语料测试 P1 修复**：`.doc` 扫描显式告警/skippedReasons、import 拒收、sourceText/precheck 拒绝；v2 分组分享链接按组扫描并归属 gid；Markdown 密度弱启发式不再把未知稿判成 AI 侧；`listSources` 兼容历史绝对路径 key；r95 新增 14 条回归。
- **真实语料 P2 修复**：docx 估算改用 `extractDocxText` 抽取正文（不再按二进制原文算 token/字符）；损坏 docx 标记 `readable=false` 且 `selectable=false`；`createContextV2` 仅 groups 元数据确变时 UPDATE；分组 pipeline 的 `fresh/historical` 与 progress 清单数改为当前组口径；r95 扩到 19 条断言。
- **v2 未绑定会话自动对齐 + 跨组确认保护**：`createContextV2` 支持 `autoAlign` 时按条目数选未归档组自动绑定；v2 confirm 仅选其他组来源时拒绝写入当前组工作区（保留当前组+其他组的临时组入口，r61 通过）；r95 扩到 23 条断言。
- **任务书口径与 docx 行数**：分组列表只列当前组与非空组；高级步骤按 `settings + features` 实际生效能力生成，未启用文案不再误称全部关闭；全量导出 `outDir` 使用当前目标组成品目录；`sourceBudget` 的 docx 行数按抽取正文计算。
- **旧版 `.doc` 兼容抽取**：新增纯 JS OLE Compound File + Word FIB + CLX/Piece Table 解析 `extractDocText`，支持 Unicode/ANSI piece、域结果清理；scan/import/profile/estimate/sourceText/precheck/任务书均接入；不再拒收/跳过 `.doc`；r95 改用合成 Word 97-2003 `.doc` 回归抽取与导入。
- **抽取链一致性审计**：新增 `extractSourceText` 统一入口（doc/docx/zstd/zip/文本）；`estimate`、`sourceBudget`、`sources.text`、`expert-workbook` 共用；`precheck` 实际试读并报告损坏来源；`two-phase`/`writing-style` 的来源定位符加入 `.doc`；`.doc` 兼容 FAQ/插件说明；新增外部验证版《功能模块与代码索引》。
- **面板模型选项与文案清理**：载入①删除一次性建目录说明；概览未生成清单时统一显示「生成清单后自动计算」；运行方案顶部新增默认折叠模型选项卡片（DSH 模型目录、当前会话模型、默认模型、刷新、保存默认模型）；`modelSelect` 对接 `agentDefaultModel.saveSelection` 并校验可路由目录；`PANEL_ACTIONS` 增至 22。
- **外部审查 SAFE-01 / 回滚诚实状态**：混合 apply 在基座写回后重新计算最终 base snapshot 并再次 `validatePageData(forFinalize)`，正式页不再在成功后立刻 `BASE_REV_STALE`；回滚改为逐目标记录，只有全部恢复成功才返回 `rolledBack:true`，失败时返回 `rollbackStatus:failed`、`rollbackErrors`、`rollbackTargets`，批次状态写 `rollback_failed`；快照恢复不再吞异常。r94 增加混合成功路径回归。
- **回滚二次故障注入**：r94 增加恢复阶段 `writeFileSync` 失败注入，验证回执 `rolledBack:false`、`rollbackStatus:'failed'`、`rollbackErrors` 与 DB 批次 `rollback_failed`。
- **测试**：105 套件 / 3970 断言 / 4 跳过；语法 223 文件。

### 2026-12-25 · 设置对齐专家系统 / 写集事务 / source-reader / 运行清单接线

- **设置 v2 对齐 2.2**：
  - 新增 `settingsVersion: 2` 读取/保存归一化；旧 v1 字段加载时归一化，保存时丢弃旧字段；
  - 移除 `unrestricted`（设置、features、任务书口径、UI 全部退场）；旧值不再授予任何权限；
  - `strictValidate` 不再耦合 `features.validate`（validate 默认开，由专家 finalize 自行保证严格档；旧开关只作非专家默认）；
  - 专家任务通过 `effectiveRunSettings` 锁定 `twoPhase=true / strictValidate=true / citeEnabled=true`，旧开关无法关闭专家硬门；
  - 面板仍分「基础设置 / 高级设置」：思维导图移入高级，增加「余额提示」高级开关；旧「放开限制」控件移除；
  - `wb_write` 新增同目标 `write-set` 动作：多步 create/update/section 在内存合并最终文档，复用统一闸门，只提交一次最终 rev；失败不落盘/不增 rev。
- **运行/任务清单接线**：
  - `delegateStart` 写入 `runs` 与 curator→optimizer `tasks/task_edges`；
  - `wb_expert_start` 写租约与 `expert.started`，`wb_expert_release` 写 `expert.released`（未完成 running 专家转 failed 可重试）；
  - curator/optimizer finalize 成功写 `verified` receipt 与 digest；所有专家任务 verified 后 run 完成；
  - 新增 `src/core/runtime.mjs`（同进程 dataDir 运行时）与 `src/server/workflow-runs.mjs`。
- **source-reader 与大来源阈值**：
  - 新增隐藏内部角色 `worldbook-source-reader`（preset `presets/source-reader.mjs`），只读来源 + 写草稿，权限白名单不含 canon/图谱/台账/子代理；
  - 父代理可通过 `wb_expert_start({role:"source-reader",source,from,to})` 启动；`wb_validate`/Host 权限同步拒绝 reader 写 canon；
  - 新增 `src/core/source-budget.mjs`：按实际 contextWindow 的 40% 拆分线、50% 硬超限、25% 小块目标；扫描/任务书输出 `sourceBudget` 并给出建议行区间。
- **面板自动余额提示**：提交确认后自动调用 `ai_info`，在 `balanceWarning` 开启时用余额对比预估上限（仅同币种/同价目已知才做数值比较），不足只在回执中提示，不阻断确认。
- **新增回归**：r74（设置 v2/专家锁定/旧开关退场）、r75（运行任务清单接线）、r76（写集事务/失败回滚）、r77（40/50 阈值/source-reader 权限）；更新 r4/r33/r49 契约断言。
- **新增模块**：`src/core/runtime.mjs`、`src/core/source-budget.mjs`、`src/server/workflow-runs.mjs`、`presets/source-reader.mjs`。
- **测试/发布物**：全量 **88/88 套件、3,591 断言、4 条跳过**；`check-syntax` **201 文件**；重新生成 `dist`（86 模块）并打包 **265 文件 / 4,528 KB / tgz 1,347 KB**；sha256 以发布包旁的打包回执为准。

### 2026-12-24 · 控制面 DB / AI 成本 / 写作规则审计 / 设置项失配报告

- **插件控制面数据库**：新增 `src/store/plugin-db.mjs` 与 `openControlDatabase`（仍只有 store 层创建连接）。在插件 `dataDir` 下建 `worldbook-plugin.db`，首版表覆盖：workspaces/bindings、runs/tasks/task_edges/task_receipts/run_events、trusted_handoffs/delegations、usage_events/cost_estimates/balance_snapshots、approvals、service_groups、settings、audit_events。完成状态只由 receipt/validator 推进；任务带依赖、租约、重试上限与恢复视图。
- **模型感知估算**：`src/estimate.mjs` 支持模型价目 profile、缓存命中比例、loop 因子；未知模型标记 `priceKnown=false`，不再把未知模型伪装成 flash。新增 `costFromUsage` 用于把实际 input/output/cache/reasoning 换算成金额。
- **DSH Host 只读信息**：新增 `src/server/dsh-info.mjs`，通过 `modelController.catalog()`、`deepseekAccount.getBalance()`、`session.requestHeader()/requestContext()`、`tokenMeter.contextPressure()` 和 live Session 的 `assistant/message.usage`，聚合当前模型、上下文、余额与父/子会话用量；所有能力 fail-open，不伪造余额/模型。
- **面板 `ai_info`**：新增 POST 动作，返回当前模型/推理档位/contextWindow、可用模型目录、余额、父/子会话 usage，并把成功的余额/用量快照写入控制面 DB；`index.js` 注入 `deepseekAccount` / `modelController` / `tokenMeter` 可选服务。
- **具体书写规则 v1**：新增 `src/core/writing-style.mjs`，实现控制字符/emoji/重复标点/HTML 标签等硬错误，以及半角标点、第一/第二人称、自我说明等风格警告；`wb_validate` 返回 `style` 审计，`validateCuratorDocs` 返回 style；`docs/写作规则.md` 增加 §2.7。当前 v1 为审计/警告，待用户确认后再升为硬门。
- **容量/成本估算接入**：`scanSources` 支持 `model/cacheHitRate/loopFactor` 可选参数；默认仍保持旧 flash 估算兼容。
- **批量候选预检**：`wb_validate` 新增 `texts:[{fileName?,name?,text}]`（scope=entry）；不落盘，对每条候选复用 shortdoc、两段式草稿覆盖、保真门与 writing-style 谓词，聚合 `items/errors/warnings/workOrder`；`strict` 时 style 硬错误进入候选错误，`normal` 只返回 style 审计/警告。新增回归 r73。
- **设置项审计报告**：新增 `开发文档/01-设计/设置项审计与修改方案-2026-12-24.md`，区分插件行为、工作区能力、单次运行契约、控制面运行状态四层，列出旧字段迁移/退场方案。
- **插件拆分文档**：新增 `开发文档/01-设计/2.2.0-插件拆分与设计详解-2026-12-24.md`，按入口/Server/Panel/Core/Store/Presets/Skills 记录模块职责、数据层、关键流程、权限与校验约束、测试与未完成边界。
- **测试**：新增 r69（控制面 DB）、r70（模型感知估算 + DSH 信息）、r71（面板 ai_info）、r72（书写规则）、r73（批量候选预检）；全量 **84 套件 / 3,520 断言通过 / 4 条跳过**；`check-syntax` **194 文件**。

### 2026-12-23 · 外部审查整改（第一批：权限/来源/交接/迁移/修复安全）

- **T01 来源读取硬边界**：`wb_sources{text}`/`resolveSource` 只允许已确认、当前组、工作区仓库内且真实路径仍在仓库内的来源；移除 basename 回退；拒绝 `..`/绝对路径/跨组/未确认/符号链接越界；`list` 支持 `offset/nextOffset`，`check` 查完整清单，超长行支持 `fromChar/nextChar` 续读。
- **T02/T03 action 级权限**：增加 `actionAllowed` 与显式 curator 白名单；`wb_sources{relabel}` 仅父代理（且预检阶段）可用；quick/optimizer/helper/completer 均拒绝；`wb_repair` 仅父代理；新增工具不会因 `wb_` 前缀获得专家权限；handler 与 Host guard 双检查。
- **W01 预检与冻结**：专家未启动时，父代理预检 relabel 由 Host 事务性重封交接包（更新 manifest 快照与可信哈希）；专家启动后冻结，拒绝 relabel。新增 curator 重复启动拒绝。
- **W02 可信交接/完成态**：新增 `trusted-handoffs.json`（Host 控制面记录 handoff SHA-256/runId/group/已启动角色）；启动校验 handoff 哈希、组、角色使用；`loadHandoffFile` 检查同进程封印；整理报告校验 runId 与 `finalizeDigest`；优化 prepare/finalize 校验整理 finalize 后的 canon 文档树指纹；旧/跨组/改写交接与旧报告拒绝。
- **W03 旧 flag**：修复整理 finalize 旧 flag 分支引用未声明 `item` 的 ReferenceError；改为校验 `flag.gapAudit` / `flag.evolutionAudit`。
- **W04 委托幂等/顺序**：先验证活动 Agent 与任务前置条件再生成任务书；`sessionId+requestId` 幂等；发送前写 `sending` 占位，成功替换为完整记录，失败移除；取消状态与回执语义保持。
- **E01 补完专家**：2.2 暂不开放 completer 启动与 canon 写权限；preset 保留为后续可信授权/范围/patch-apply 设计基础。
- **M01 V1→V2 图谱分组**：`relayout-v2` 按组重建 `setting_graph`（setting 节点、setting 关系、框架绑定、claim、tag；框架节点按组引用带入），避免图谱跨组；r67 新增多组非空图谱断言。
- **A01 repair 数据保护**：重建前关闭缓存连接；先清空目标种子行再复制旧表（避免唯一键冲突整表跳过）；任何 skipped 表/失败不替换原库；保留 meta/groups；失败保留备份与新库。r63 新增编号 meta/非默认组保留断言。
- **A02 释放组/ ZIP**：释放前先做 ZIP、来源备份、清单/分组映射并在校验后落盘，再移动任何来源；修复 ZIP 对合法连续双点文件名的过宽过滤。
- **E02/E03 完成态语义**：整理/优化 finalize 增加 `completion` 四态（运行完成/确定性审计/内容审计/用户裁决/已落实）与覆盖、处置统计；明确不把 finalize 当作语义质量证明。
- **测试**：新增 r68 安全硬边界；扩展 r51/r52/r58/r63/r67/r68（含 canon 指纹、W01 重封、runId/digest、图谱多版历史、跳过 repair 表等）；全量 **79 套件 / 3,414 断言通过 / 4 条跳过**；`check-syntax` 186 文件。真实 DSH 0.3 端到端验收与专家系统复审仍待完成；2.2 尚未发布。

### 2026-12-23 · V1 工作区清理与 V2 对齐

- 使用 `scripts/relayout-v2.mjs` 将当前活跃工作区从 V1 布局迁移到 V2（组优先 + 每组 `设定.db` + `.wb` 注册表），旧 V1 数据已备份到 `测试产物归档/v1-layout-backup-<时间>`；旧根目录 `投递/分享链接`、旧工作室 `成品/回收站`、迁移产生的 `.wb/legacy-logs` / `.wb/legacy-db` 已清理。
- 移除已无内部读取方的 `草稿台账.json` 写入链：`two-phase.recordDraft` 与 `drafts.mjs` 的调用已删除；草稿仍通过文件扫描/`草稿/台账.json` 汇总，不影响 `wb_draft_write` / 两段式校验。
- `adjudicateLedger` 不再另写 `交接/裁决记录-<runId>.json`：唯一真相为 `设定优化工作台账.json` 的 `items[].decision` + `meta.lastAdjudication`，Host 给父代理的交付消息只指向台账。
- `wb_expert_release` / 低名额降级不再另写 `交接/优化重启-<runId>.json`：恢复信息合并进 `交接/任务步骤-<runId>.json` 的 `restart` 字段；工具回执 `restartDoc` 指向任务步骤文件。
- 保留 V1 读取/迁移兼容层（`layout auto`、`scripts/relayout-v2.mjs`、旧布局路径解析）用于尚未迁移的独立工作区；当前活跃工作区已有 `.wb/layout.json`，运行时会走 V2。不可自动删除被运行中 DSH 锁定的旧 `工作区` 目录；重启/停止占用进程后可清理。

### 2026-12-23 · V2 路径审计与旧布局隔离

- 两个工作区的组级草稿/成品归位，组内文本与数据库中的旧路径前缀统一改写为 V2；SQLite 做 WAL checkpoint + VACUUM，逻辑行旧路径命中 0。
- V1 布局实现隔离到 `src/legacy/workspace-layout-v1.mjs`；`src/workspace-layout.mjs` 仅作迁移与兼容测试的 re-export，新代码统一使用 `workspace-layout-v2.mjs`。
- 审计记录见 `docs/V2对齐审计.md`。未删除仍被迁移脚本和存量工作区使用的 V1 兼容分支。

### 2026-12-23 · 2.1→2.2 升级验证与迁移脚本修正

- 验证真实 2.1.1 工作区（schema v6 + V1 布局）可在 2.2 中直接打开：`ensureSchema` 自动 v6→v7，条目/组/关系保留，旧 `relations` 迁入 `setting_graph`。
- 修正 `scripts/relayout-v2.mjs`：默认组的成品/草稿/回收站不再吞掉其它组子目录；任务书按组选择并改写来源路径；为每组写 `来源分组.json`；按旧分组表归属移动根级分享链接文件。
- 新增 `r67` 真实 2.1.1 升级回归套件（schema v6→v7、V1 兼容打开、V1→V2 复制迁移、组级目录不串组）。
- `schema.mjs` 的 `app_version` 更新为 2.2.0；README/安装说明补充 2.1→2.2 升级步骤。

### 2026-12-22 · 阶段 2/3 审计与设定补完专家初步构建

- **阶段 2 缺口审计结构化**：新增 `wb_opt_gap`，用固定优化台账保存 `gapAudit`（四层检验、反误判、结论状态、置信度、发现/建议、用户裁决项与可核验 evidenceRefs）；`wb_opt_finalize` 对已有 `gapAudit` 做格式/证据校验，但不强制每轮存在缺口。`wb_opt_conflict` 保留为兼容退回。
- **阶段 3 设定演变审计**：新增 `skills/setting-evolution-audit/SKILL.md` 与 `wb_opt_evolution`；必须明确基线与当前版本，记录 changes/impact、结论、建议和用户裁决项，写入同一固定台账的 `evolutionAudit`；只读、不回滚、不自动 apply，不与缺口审计混用。
- **补完专家初步构建**：`worldbook-completer` 从预留转为独立 preset（`completer.mjs`），独立生成角色；父代理仅在 `userConfirmed=true`、提供 `decisionRef` 与 `handoffPath` 后启动；可写批准范围内 canon，不写 setting_graph/优化台账、不启动子代理；不作为普通专家面板自动勾选项。
- **三位专家边界与公用工具**：新增 `docs/专家-协作边界.md`、`docs/专家-设定补完.md`；明确 curator / optimizer / helper / completer 的输入输出、权限、生命周期、唯一编排入口与通信协议；缺口/演变审计共用台账但分开 `kind` 与结构字段。
- **面板**：用户裁决清单卡片在有 `gapAudit` / `evolutionAudit` 时展示结构化审计摘要；`CLIENT_BUILD` / `SPLASH_VERSION` → `2026-12-22.8`。
- **测试**：更新 `r64`（25）覆盖三技能发现与优化专家接入；新增 `r65`（14：缺口/演变工具与台账）、`r66`（12：补完 preset/权限/用户确认门）；全量 **77 套件 / 3,339 断言通过 / 3 跳过**；`check-syntax` 183 文件。

### 2026-12-22 · 阶段 1：设定缺口必要性审计 skill

- **新增 skill**：`skills/setting-gap-necessity-audit/SKILL.md`，作为优化专家的可选专项审计模板：
  - A→C 推理链、疑似 B 功能与路径断裂；
  - 删除测试、公理可追溯性、叙事必要性、可替代性四层检验；
  - 有意留白、读者脑补、规则冲突、整理漏收四类反误判；
  - 保守四态结论（`required-gap` / `optional-gap` / `intentional-gap-suspected` / `uncertain`）+ 计划中的十类维度标签；
  - YAML 输出契约：发现/建议分离、证据引用、用户裁决项、支持“未发现”；
  - 只读、不生成补完、不写 canon、不强制进入 finalize 门禁。
- **优化专家提示词**：`presets/optimizer.mjs` 接入可选专项审计说明；仅任务要求或发现可疑 A→C 断裂时加载 skill；高置信候选可复用现有
  `wb_opt_conflict{kind:"gap"}` 进入台账，本阶段不新增工具、数据库、UI。
- **设定演变审计预留**：skill 与优化专家提示词均保留 `setting-evolution-audit` 边界；当前只用 `wb_lineage` 读取历史背景，
  不产出演变结论、不写演变记录，后续单独实现。
- **测试**：新增 `r64`（19 条：skill 发现/正文契约/优化专家接入/演变预留/不新增工具）；更新 `r3` 技能发现断言；
  全量 **75 套件 / 3,305 断言通过 / 3 跳过**；`check-syntax` 181 文件；发布包 232 文件 / 3,996 KB。

### 2026-12-22 · 执行区信息层级收口 / 死代码清理

- **专家增强**：移至 ② 执行区顶部，改为默认展开的可折叠卡片（`FoldCard`）；摘要显示当前已选专家数；
  快速模式明确显示不启用专家。专家勾选、父代理启动与手动兜底语义不变。
- **清单状态**：不再只显示色块，改为整行详细状态框：
  - 绿色底框“已经就位” + `已确认 N 项`；
  - 红色底框“尚未就位” + `未确认清单`。
- **当前时段**：标签由「时段」改为「当前时段」；文案由「低价时段（半价），还剩 …」改为
  `时段剩余X时X分`；高价红色、低价绿色（继续复用 `wb-tonePeak` / `wb-toneOffpeak`）。
- **待处理量**：标签由「待处理体量」改为「待处理量」。
- **代码清理**：
  - 删除 `delegate.mjs` 中已禁用的旧 Host 自动链（`if (false)` 死分支）、失效的 `ACTIVE_EXPERT_RUNS` / `activeExpertRun`
    与仅旧链使用的导入、参数；
  - 删除客户端旧专家增强 JSX 死分支、`expertTierHint`、`expertsSelected`、已无读取的 `runGroup` 状态与持久化；
  - 删除未使用的 `.wb-colorBlock` / `.wb-expertTier` 样式与 `server/index.mjs` 未使用导入；
  - 执行区渲染顺序固定为：专家增强折叠卡 → 执行概览 / 运行方案并排区；面板功能区顺序仍为
    ① 载入 → ② 执行 → ③ 产出 → 设置。
- **验证**：全量 74 套件 / 3,286 断言通过 / 3 跳过；`check-syntax` 180 文件；
  `CLIENT_BUILD` / `SPLASH_VERSION` → `2026-12-22.7`；`dist` 79 模块 / 25,290 行 / 989.1 KB；
  发布包 230 文件 / 3,981 KB。

### 2026-12-22 · 父代理编排 / 会话服务组 / 分组释放 / 裁决清单

- **父代理成为唯一编排者**：`delegate` 的专家路径不再切换父会话 preset，也不由 Host 自动启动
  curator→optimizer；Host 只向父代理发言一次，携带任务书、交接包、专家名单与 runId。父代理先阅读
  任务书/用户提示词、核验来源 role 与工作区/数据库状态，再通过 `wb_expert_start` 启动专家。
- **专家 Host 工具**：新增 `wb_expert_start` / `wb_expert_release`（子代理服务可用时注册）：
  curator / optimizer / helper；父代理启动 curator/optimizer，optimizer 仅可启动 helper；
  optimizer 在 `maxActiveSubagents >= 3` 时默认保活，低名额时保存 `交接/优化重启-<runId>.json` 并降级为一次性；
  helper 支持 fresh / inherit，Host 把最终文档写入 `工作区/草稿/优化助手/<name>.md` 并自动释放。
  新增 helper 只读 preset、`helper` 角色策略和 `wb_repair`（数据库体检/`.bak-` 备份/共同列重建）。
- **会话服务组**：新增 `src/core/service-groups.mjs`，运行时记录根会话、cwd、内容组、子代理成员与最近活动；
  子代理通过 parentSession 归入父服务组；任务完成软释放，24h 无互动清理映射；不删除内容组/文件/条目。
- **明确父代理的系统任务步骤**：`工作区/交接/任务步骤-<runId>.json` 记录 plan、每步子代理、交接路径、状态与事件。
- **来源 role 修正**：`wb_sources{action:"relabel"}` 只允许父代理修正单条已确认来源的 role（不增删来源），
  写 `来源角色修正记录.jsonl` 审计。
- **统一分组管理与释放**：
  - 扫描按组目录正确归属来源；
  - 跨组确认清单时 Host 创建 `跨组产物-<时间>` 临时组（temp 标记），任务书写明临时组，任务完成后可
    `wb_groups{action:"promote"}` 转正；
  - 新增 `group-release`：释放只在面板「待确认清单」组内触发；仓库来源迁到默认组（同哈希覆盖、不同哈希加
    `(来源组 <gid>)` 后缀、链接合并去重）；工作室产物保留原地并生成 `回收站/已释放组-.../产物包.zip`
    与 `重建清单.json`；注册表移除并写 `.wb/released-groups.json`，执行概览持续警告产物待清理；
  - `status` 暴露 `releasedGroups`、专家注册表和 temporary 标记。
- **面板**：
  - 执行概览组控件改红/绿色块；
  - 提示迁入执行概览底部、可滚动多历史、失败成功后自动恢复并标记；
  - token 显示 K/M/B；移除预计值口径说明；
  - 专家增强改为执行区独立动态卡片（status.experts）；未勾选专家不暴露给父代理；
  - 产出区新增「用户裁决清单」卡片：整份清单一次性确认、无默认选项、D 自定义必填、确认后 Host 向父代理发言；
  - 新增用户裁决后端（不 apply、不改 canon）；组内新增重命名入口（只改名，不动目录/文件）；
    释放组时若该组正被专家子代理占用会拒绝；专家链完成后对服务组做软释放；
    `CLIENT_BUILD` / `SPLASH_VERSION` → `2026-12-22.5`。
- **测试/构建**：新增 r57/r58/r59/r60/r61/r62/r63；全量 74 套件 / 3,272 断言通过 / 3 跳过；
  `check-syntax` 180 文件；`dist` 79 模块 / 25,624 行 / 1,004.6 KB；发布包 230 文件 / 4,012 KB。
  释放组的待清理警告写入工作区 `released-groups.json`，在执行概览持续显示；Host 在一次会话轮末提示一次，
  送达后标记 `noticeDeliveredAt`，仍保留审计与重建清单。

### 2026-12-21 · 专家子代理生命周期 / 防重入 / 面板运行方案选择修复

- **子代理名额泄漏（严重）**：Host 的专家子代理是 continuable 子代理，原实现只启动不 `dispose`，
  完成后作为 idle resident 继续占用 `maxActiveSubagents`。连续委托 4 次后再委托会触发
  `subagent limit reached (active child limit: 4)`。现在 `startChild` 在 `result` 结算后自动 `dispose`，
  失败/异常也会清理；名额满时返回中文可行动提示（保留底层 detail）。
- **重复/并发专家链**：
  - Host 增加会话级 `ACTIVE_EXPERT_RUNS`：同一会话同时只允许一条专家子代理链；重复点「委托并运行任务」
    在 `buildTask` 之前就被拒绝（中文 runId/目标组提示），不会重复改绑或写任务书。
  - 专家链运行期间禁止同会话再次 `confirm` / `regroup`，避免来源清单快照在 curator 收尾前变更；
    子代理链结束、失败或 curator 未 finalized 时释放会话锁与名额。
- **面板回执与入口**：
  - 子代理路径的「委托并运行任务」回执明确显示“已启动专家子代理（N 个）、目标组、runId，后台完成”，
    不再误报“已以世界全书助手身份在当前会话发言”，提醒不要重复点击。
  - **「生成并复制指令」始终是兜底方案**：即使勾选专家、甚至专家链运行中也可生成任务书并复制启动指令；
    任务书写明「手动轨道说明」——不会自动启动 Host 专家子代理，当前会话按任务书直接执行；
    当前会话若已是专家 preset 可按自身权限工作。委托控件故障时用户仍能完成最小插件流程。
  - 「运行方案 / 专家勾选 / 目标组」按会话记入 `RUN_PREFS`，面板重挂/心跳刷新不回默认选择；
    心跳相同进度不再 `setState`，避免周期性整面板重渲染。
  - `CLIENT_BUILD` / `SPLASH_VERSION` → `2026-12-21.3`，客户端构建指纹已更新。
- **测试**：`r49` 覆盖自动 dispose、会话防重入、专家运行中手动兜底任务书生成；`r14` 覆盖运行方案选择记忆、
  心跳去重与专家入口手动兜底可用性；全量 **67 套件 / 3,196 断言 / 3 skip**；语法检查 **165 文件**。
- **注意**：旧进程中已经驻留的专家子代理仍占用 DSH 名额；升级后需**重启 DSH** 清空旧驻留子代理，
  新代码才会自动释放后续专家子代理。

### 2026-12-21 · 子代理分组绑定修复（Host 托管用户）

- **问题**：DSH 子代理（`subagent`/专家 `startActivation`）使用独立 session；原实现只把父会话绑定到目标组，
  子代理没有 worldbook 分组绑定。多组工作区下，子代理调用 `wb_*` 会 `GROUP_REQUIRED`；v2 布局下则可能落到
  默认 `00`，造成目标组误写/串组。
- **修复**：
  - `src/core/context.mjs`：`sessionInfoOf` 读取宿主可信的 `header.parentSession`；`withSubject` 在没有自身绑定时
    继承父会话组绑定，并把继承结果落盘，支持嵌套子代理继续继承；无父会话/未绑定的普通会话仍 `GROUP_REQUIRED`。
  - `src/server/delegate.mjs`：Host 启动专家子代理后立即 `bindSession(childId, targetGroup)`，作为
    `parentSession` 继承之外的双保险，并记录 `child-bind-failed` 诊断。
- **测试**：新增 `r56`（13 条：子代理继承 01 组、嵌套继承、父改绑后已有子绑定稳定、新子会话继承新父组、
  无父未绑定仍拒）；`r49` 补 Host 子代理绑定断言；全量 **67 套件 / 3,181 断言 / 3 skip**；
  `check-syntax` **165 文件**。
- **发布**：需重新构建/重载插件后生效；当前运行中的插件进程仍加载旧代码。

### 2026-12-21 · P0.5 专家契约（sourceIssues · 设定使用手册门 · 静态 claim · 图谱健康）

- **整理专家**：移除 `wb_curate_flag` 的 preset 注册，源级异常改为 `wb_curate_finalize` 的
  `sourceIssues`（`missing / ambiguous / unreadable / unusable`，`source/kind/note` 校验，可选 `from/to`）；
  整理报告/workbook 记录 `sourceIssues`，不再把跨条目结构判断塞给整理专家。
- **优化专家**：`wb_opt_prepare` 读取最终整理报告的 `sourceIssues` 并加入候选队列（旧 flag 保留向后兼容读取），
  `wb_opt_finalize` 要求 sourceIssues/旧 flag 候选闭环；`wb_opt_summary` 的 `workFilter /
  emotionalTemperature / guides` 被定义为同一份《设定使用指导手册》，finalize 要求三字段非空、
  `manualStatus` 仅能由优化专家写 `proposed`；`wb_opt_summary` 写入 `manualStatus/manualAt`。
- **图谱结构层**：`setting_graph.payload` 增加可选 `claims`（静态事实/属性/条件，`subject/predicate/value/
  evidenceRefs/sourceKeys/status/contested/needsReview`）；新增 `wb_opt_claim`（claim evidenceRefs 逐字核验，
  状态仅 observed/proposed）；`wb_opt_graph` 增加 `action:"health"`，提供硬错误/警告与 counts；
  `wb_opt_tag` 支持 target=claim；优化 finalize 接入图谱审计（无组库/空图谱时不误阻塞）。
- **守卫/兼容**：curator 角色继续硬拒 `wb_opt_*`；优化专家写 confirmed 仍被硬拒；旧 `relations` 兼容投影与
  旧整理 flag 保留兼容读取；本轮不改 canon 文档格式、不新增数据库表。
- **测试/文档**：新增 r55（16：sourceIssues 候选/闭环、手册 finalize 门、manualStatus）；
  r54 扩展 claim/health 断言，r51 改为 sourceIssues 测试，r50 适配工具面，r52 保持旧 flag 兼容；
  全量 **66 套件 / 3,166 断言 / 3 skip**；`check-syntax` 164 文件；`build-dist` 71 模块 / 23,314 行 / 908.7 KB；
  同步 `docs/专家-设定整理.md`、`docs/专家-设定优化.md`、`AGENTS.md`、`插件说明.md`、README 与 CHANGELOG。
  用户确认/apply UI、源级独立性完整规则、渲染层筛选仍为后续项。

### 2026-12-21 · 专家分工更新（整理只编译 canon · 优化负责 setting_graph 结构层）

- **整理专家减负**：`presets/curator.mjs` 与任务提示改为只负责“来源→正式 canon 文档、覆盖/引文/格式/finalize”；明确不创建/维护 `setting_graph`，不建框架/绑定/框架关系/结构标签，不做跨条目冲突分类、结构张力、三层/留白或 A/B/C/D。`wb_curate_flag` 保留但收窄为源级缺失/歧义/无法核实等疑点用途（跨条目结构判断交优化专家）。
- **优化专家接管结构层**：新增 `src/core/expert-graph.mjs` 与五个 optimizer 工具（`presets/lib.mjs` 注册、`presets/optimizer.mjs` 挂载）：
  `wb_opt_graph`（只读 summary/read）、`wb_opt_framework`（开放 name/facets/scope/note 框架节点）、
  `wb_opt_bind`（entrySid↔框架多对多绑定，mode/scope/perspective/confidence）、
  `wb_opt_relation`（框架关系/互动，开放 kind/direction/scope/perspective/evidence）、
  `wb_opt_tag`（结构标签）。全部写入 `setting_graph` 的 `observed/proposed` 层，硬拒 `confirmed`；
  不改 canon、不写 `wb_write`/`wb_graph_link`/`wb_export_*`。
- **角色守卫**：`mode-policy` 对 `role:'curator'` 明确拒绝一切 `wb_opt_*`；`role:'optimizer'` 继续只放行只读 wb + `wb_opt_*`，不放行 canon 写/原生写/shell/web/子代理。
- **提示与文档**：更新 `buildCuratorTaskPrompt` / `buildOptimizerTaskPrompt` 与交接规则；新增
  `docs/专家-设定整理.md`、`docs/专家-设定优化.md`；同步 `插件说明.md`、AGENTS、README/README.en 与 CHANGELOG。
- **测试**：新增 r54（39：整理不注册/不碰 setting_graph、优化 preset 注册五个图谱工具、curator 角色硬拒 wb_opt_*、图谱读取、框架/绑定/关系/标签写入、confirmed 拒绝、持久化）；全量
  **65 套件 / 3,138 断言 / 3 skip**；`check-syntax` 163 文件；`build-dist` 22,711 行 / 883.0 KB；
  `check-package` 212 文件（约 3.7 MB）；文档数字已同步。

### 2026-12-21 · schema v7：setting_graph 单图谱载荷 + relations 迁移/读取切换

- **schema v7**：`SCHEMA_VERSION` 6 → 7；组库只新增 **1 张** `setting_graph`
  `(graph_key, rev, payload, digest, created_at, actor, reason)` 表承载整组图谱 JSON
  （`nodes / edges / tags`），不再为框架、绑定、框架关系、条目标注各建业务表。
  `relations` 在迁移期保留为兼容投影/触发器载体；旧 `relations` 迁入 payload 后，
  实体关系以 `setting-relation` 边保存（`from/to = sid:<sid>`，`relation = 原 core`，`status=confirmed`）。
- **`src/store/graph-store.mjs`**：新增载荷构建/读写/摘要/幂等确保，以及
  `syncSettingGraphIfPresent`（旧写入路径同步）、`listSettingEdges` / `countSettingEdgesByCore`
  （从 `setting_graph` 读取实体关系并映射回旧行形状）；`rebuildSettingGraphFromLegacy`
  刷新 setting-relation 时保留框架节点/绑定/关系边与 tags；载荷带 sha256 digest。
- **自动迁移**：`ensureSchema` 在 v4/v5/v6 打开时就地补齐并升到 v7；v6→v7 从旧
  `entries + relations` 初始化 `setting_graph`。v4/v5 旧版本测试仍通过。
- **关系写入同步与图谱读取切换**：`wb_graph_link` / unlink / `recomputeMentions` 与
  `softDeleteEntry` / `hardDeleteEntry` / `resetStore` / `purgeOtherGroups` 在关系或条目变化后
  同事务刷新 `setting_graph`；`queryGraph` / `graphStats` / `renderGraphHtml` 改读 `setting_graph`
  （仅消费 `setting-relation` 边；框架节点/绑定/框架关系留给后续优化专家工具）。
- **升级脚本**：新增 `scripts/upgrade-setting-graph.mjs`（默认 dry-run，`--apply` 触发
  v6→v7/生成载荷，`--apply --rebuild` 用当前 relations 刷新 setting-relation 并保留框架/标注）；
  `scripts/migrate-2.1.0.mjs` 在生成实体关系后重建 setting_graph。
- **测试/文档**：新增 r53（28：v7 DDL、单载荷 schema、v6→v7 迁移、digest、幂等、升级脚本
  dry-run/apply/rebuild 保留框架与标注）；全量 **64 套件 / 3,099 断言 / 3 skip**；
  `check-syntax` 161 文件；`build-dist` 70 模块 / 22,703 行 / 881.8 KB；
  `check-package` 208 文件 / 3,656.3 KB；AGENTS、docs/代码解析与守卫总表已同步。

### 2026-12-20 · 专家严格档 P0（覆盖/引文/草稿对账/结构化 flag/优化只读与证据/阶段门）

- **整理专家严格档**：新增 `wb_curate_coverage`（按来源行区间登记 extracted / non-setting /
  process-omitted / duplicate / pending / blocked；非 extracted 必填 note）、`wb_curate_flag`
  （结构化未决疑点：title/question/entities/evidence；evidence 为 `{path,from,to,excerpt}`，
  逐字核验，conflict 至少两条互不重复证据）、`wb_curate_finalize`（收尾门）。
  finalize 检查：来源/清单 SHA-256 快照未变；所有已确认来源 1..N 行被已处理区间覆盖、无 pending/blocked；
  严格文档 Lint（`scanShortdocs` 错误/同名/other 分类/子类深度 >3/子条目 >50/空简介/空详情）；
  引用来源区间不越界且 `>` 引文逐字出现（URL 引文不核验即不算通过）；两段式引用草稿覆盖 +
  反向孤儿草稿对账（本次新写未消费草稿必须 `discardedDrafts` name+reason）；全部 flag 证据复核。
  通过才写 finalized 报告与 `finalizeDigest`；失败返回 `blocked/errors`，不写完成态。
- **优化专家严格只读档**：Host `mode-policy` / `host-monitor` 增加角色级白名单
  （`role:'optimizer'`）：`read/glob/grep/ask_user_question` + 只读 wb（list/search/read/lineage/
  brief/sources/draft_read/status/validate）+ `wb_opt_*`；禁止 `wb_write/move/delete/restore/groups/
  draft_write/graph_link/export_*`、shell/web/原生子代理。仅在 `optimize` 档与优化专家子代理自动套用；
  Host monitor 的 mask 与 guard 都按角色执行，子代理自动识别和委托启动路径均带 role。
- **优化工作簿与终态门**：新增 `wb_opt_prepare`（确定性候选队列：canon 校验错误/同名/未分类/空字段/
  子类过深/子条目过多 + 整理专家每个未决 flag；审计范围=当前全部顶层条目）、`wb_opt_disposition`
  （confirmed 必须指向本轮台账条目 / dismissed / needs-user 写 reason，逐候选闭环）、`wb_opt_coverage`
  （范围条目 clean/flagged/deferred/out-of-scope）、`wb_opt_finalize`（候选全处置、范围全覆、
  每条本轮台账 evidenceRefs 逐字核验、整理 flag 全闭环、meta.summary 非空、来源快照未变）；
  台账条目新增 `runId` 与 `evidenceRefs`；`wb_opt_conflict` 强制 `handoffPath` + `evidenceRefs`
  验证（conflict 类至少 2 条互不重复，ambiguity/gap/missing/question 至少 1 条），失败回
  `EVIDENCE_INVALID` 不写台账。`wb_opt_summary` 支持 handoffPath 取 ledger/runId。
- **交接包扩展**：`manifestPath / manifestSha256 / manifestDigest / docsDir / draftDir / sources
  快照 / contract` 写入 `交接/交接-<runId>.json`；新工作簿路径
  `交接/整理工作簿-<runId>.json`、`交接/优化工作簿-<runId>.json`。`buildTask` 返回
  `manifestPath / draftDir / contract`。
- **Host 阶段门**：整理+优化链在整理子代理 `result` 结束后读取 `交接/整理结果-<runId>.json`，
  只有 `finalized===true` 且 result 正常才启动优化子代理；否则写
  `DELEGATE-CHAIN ... stage=curator-not-finalized` 日志并停止。整理/优化专家 prompt 更新为严格档流程。
- **测试**：新增 r51（31：整理严格档覆盖/引文/严格 Lint/孤儿草稿/结构化 flag/finalize/快照）；
  r52（33：优化准备/证据/候选处置/覆盖/flag 闭环/finalize）；r47 增加角色级白名单与 optimizer
  子代理 guard 断言；r49 增加 curator finalize 链门（未 finalize 不起优化）；r50 适配新工具。
  全量 **63 套件 / 3,071 断言 / 3 skip**；`check-syntax` **158 文件**；
  `build-dist` **69 模块 → 22,387 行 / 869.2 KB**（`CLIENT_BUILD` 仍 `.3`，client 本批未改）。
- **文档/边界**：同步 README、README.en、AGENTS、插件说明、docs/代码解析、docs/守卫总表、
  市场说明、交付记录与问题目录；改设计说明见
  `开发文档/01-设计/专家严格档P0-2026-12-20.md`。P1/P2（术语登记、提案 patch、系统审计卡、裁决闭环、
  快速模式细化、工作票 v2、父会话 preflight）仍未做；真实 DSH 重载后的 preset/工具/宿主门验收仍待人工。

### 2026-12-19 · 设定整理/优化专家 + Host 监控 + 独立气泡 + 优化台账

- **运行档位与工具面**：新增 `src/core/mode-policy.mjs`。轻量=快速；全量/增量无专家=保障；
  勾整理专家=全力（优化可选）；只勾优化=独立优化。保障/全力/优化只放 `read/glob/grep/ask_user_question`
  与 `wb_*`/`book_*`；快速额外放原生 `write/edit/apply_patch`，禁 wb 写库/导出；`web_*`、shell、
  原生子代理等默认拒绝。`buildTask` 在启用专家时给任务书追加「专家与档位」，无专家时任务书不变。
- **面板专家增强**：② 执行区新增「设定整理专家 / 设定优化专家」勾选与实时档位提示；轻量不显示/不生效。
  「生成并复制指令」只支持无专家手动轨道，勾选专家时提示改用委托；委托回执与原生 status 带
  `tier/tierLabel/expertsLabel/orchestration/childIds`。
- **Host 监控**：新增 `src/server/host-monitor.mjs`。委托/专家子代理活跃期通过
  `agent.ctx.tools.restrict({allow})` + 根 `tools.guard` 硬拒并审计每次工具调用；监听到对应消息投递后的
  `turn/end`、Agent 销毁、替换委托/卸载自动释放；专家子代理用 `agent/created` + preset id 自动识别并
  套用监控（启动路径另有兜底）。状态/日志写 `<dataDir>/host-monitor.json` 与 `host-monitor.jsonl`；
  原生与流水线 `status` 返回 `hostMonitor`。
- **专家 preset**：Host 向 `agentPresets` 注册 `worldbook-curator`（设定整理专家）与
  `worldbook-optimizer`（设定优化专家）；子插件绝对 `file:` URL 指向包内 `presets/*.mjs`。
  子插件在 preset scope 注册角色提示段与专用工具：`wb_curate_report`（整理）、
  `wb_opt_conflict` / `wb_opt_summary`（优化）；只挂只读 fs、fs-search、ask-user 内置行，不挂 shell/web。
  旧 19 个全局 `wb_*` 保持不变。注册返回 disposer 纳入 `scope.effect`，注册后 resolve 失败写警告。
- **专家编排**：`delegateStart` 为专家任务写 `交接/交接-<runId>.json`。单一专家且会话未开始
  → `agentPresets.select` 直接把父会话切到该专家并 `agent.followup`；已固定 preset 或同时勾整理+优化
  → `subagents.startActivation({provider:'spawn', agentPreset, parent, prompt, delivery:'parent'})`
  起子代理，整理子代理 `result` 结束后再起优化子代理。失败回 `EXPERT_UNAVAILABLE`。
- **交接/报告/固定台账**：新增 `src/core/expert-workbook.mjs`。整理报告写
  `交接/整理结果-<runId>.json`；优化专家只写同工作区固定名 `设定优化工作台账.json`（A/B/C/D 四选，
  C 缺省为孤立叙事层设定，D 留用户自定义；不自动裁决、不改 canon）。所有路径做工作区相对约束与固定名校验。
- **面板独立气泡**：`client.js` 注册 Chat 业务节点 `dsh-buildwordbook/worldbook-message`
  （`exclusive:true`，只命中 `source.kind==='worldbook'` 的追加 `user/message`），通过
  `slots.inject('conversation.chat.node')` 渲染独立「世界全书助手」气泡（书头像、受用户委托、summary、
  `run/task`）；`source.kind` 与 `isHumanMessage` 语义不变。失败时 try/catch 不影响面板。
- **优化台账只读呈现**：`status` 带 `optimizerLedger`；③ 产出下方只读展示条数/open、作品滤镜/感情温度、
  每条摘要/依据/A/B/C/D。裁决按钮与保障模式自动应用未实现（见问题目录）。
- **测试**：新增 r47（72）/ r48（24）/ r49（63）/ r50（48）；全量 **61 套件 / 2,992 断言 / 3 skip**；
  `check-syntax` 156 文件；client CSS 46,195 字符 / 54,410 字节，`CLIENT_BUILD`/`SPLASH_VERSION` → `.3`；
  dist 69 模块 / 21,014 行 / 815.5 KB。`presets` 加入包 `files`。
- **待用户核查**：真实 DSH 重载后 preset 注册、子代理、Host 监控、气泡与台账 UI 尚未实机验收；
  裁决闭环、快速模式细化、工作票 v2、父会话预检等明确未做。见
  `测试沙箱/2.2.0/开发文档/06-核查/问题目录-2026-12-19.md`。

### 2026-12-19 · 面板 CSS 物理拆分 + Host 注册/发言验证补强

- **CSS 物理拆分与构建**：面板样式唯一源文件改为仓库根 `client.css`（LF）；新增
  `scripts/build-client.mjs`，把 CSS 转义内联到 `client.js` 的
  `// >>> wb-client-css:start` / `// <<< wb-client-css:end` 标记块（`const CSS`），
  支持默认写入与 `--check` 只校验。DSH 0.3 仍走 `meta().stylesheets['client.css']` 的
  `<style data-plugin="dsh-buildwordbook" data-path="client.css">` 安装，旧 0.2.x 宿主仍由
  `inlineStyleFallback` 渲染组件内 `<style>`；`client.js` 仍是单文件 + 单工厂，未拆 JS 模块。
- **构建链**：`package.json` 新增 `build:client` / `check:client-css`，`build`、`pretest`、
  `verify`、`prepack` 串入 CSS 构建检查；`client.css` 加入 `files` 白名单与
  `check-package` 必需项。`CLIENT_BUILD` / `SPLASH_VERSION` → `2026-12-19.1`，
  `.client-build.json` 记录新指纹。
- **Host 验证补强**：r45 增加“缺少 agents 可选服务时 19 个 `wb_*` 与面板路由仍完整注册”
  与“`agent.followup` 抛错时返回 `AGENT_UNAVAILABLE`、不写委托/发言台账”两组回归
  （r45 共 80 断言）。新增 r46 守护 CSS 源文件/内联块/包清单/构建工具的 check→write 行为
  （22 断言）。Host 发言实现本身沿用 2.2.0 已定规则（`worldbook` 身份、只投当前活 Agent、
  冷会话不唤醒、手动轨道保留）。
- **0.3 适配现场核对**：本机运行 DSH **0.3.0-rc.2**；只读检查确认 19 个 `wb_*` 已注册、
  `worldbook` 技能在列、面板 `/api/worldbook` 路由已注册且有当前页面的请求日志；
  `desktopFiles` 返回/参数按本机 0.3 源码核对。真实面板点击「委托并运行任务」已在
  `session-6e35d2e2-f621-4c8b-930a-5be2a01c30f2` 验证（台账 `run-mxtbz5ej-f40f8dbb`、
  `status=sent`、`sourceKind=worldbook`）；桌面打开与页内样式仍需目验。
- **文档**：新增 `开发文档/01-设计/面板CSS拆分与Host发言验证-2026-12-19.md`；
  同步 README、README.en、AGENTS、插件说明、docs/代码解析、docs/守卫总表、docs/排查对照、
  市场说明与交付记录。全量 **57 套件 / 2,785 断言 / 3 skip**。

### 2026-12-17 · 面板自动对齐组 + Client 样式元数据试验 + 未用控件审计

- **组自动对齐（修复「检查工作区」失败）**：手动绑定组控件已删除后，旧布局（v1）多组工作区里
  未绑定会话点「检查工作区」会报 `GROUP_REQUIRED`。现在面板 Host（`buildContext` → `createContextV1`
  → `resolveGroup({preferActive:true})`）在首次打开 / 刷新 / 检查工作区时，自动把未绑定的会话对齐到
  当前工作区里**条目最多的未归档组**（并列或全空回退默认 00，`GROUP_AUTO_BOUND` 告警）；生成任务书 /
  委托仍按「② 执行」所选目标组绑定。工具侧旧行为不变（多组未绑定仍要求先由面板/任务书绑定）。
- **Client CSS 拆分试验（DSH 0.3 元数据）**：`client.js` 的面板 CSS 提到 top-level `const CSS`，
  注册增加 `meta: () => ({ stylesheets: { 'client.css': { text: () => CSS } } })`，去掉书页/设置/流程根节点的三个
  `<style>`；由 `dsh-client-ui-renderer` 的 `DocumentStyles` 安装为
  `<style data-plugin="dsh-buildwordbook" data-path="client.css">`（模块失效时同步清理）。更早忽略 `meta` 的
  0.2.x 宿主通过 `metaStylesheetInstalled()` 回退组件内 `<style>`，避免失样式。`CLIENT_BUILD` / `SPLASH_VERSION`
  → `2026-12-17.2`。测试：r4-panel 覆盖 `meta()`/stylesheets/旧宿主回退；r14 改为整份脚本注册后取 factory。
- **未使用面板链路审计**：新增 `开发文档/01-设计/面板未使用控件与链路审计-2026-12-17.md`，列出
  客户端未调用的服务端动作 `write/delete/locate/revisions/catalog`、`scan_sources` 别名、`groups.bind`/list、
  `export kind=mindmap|graph`，以及客户端死状态/handler（`prodTab`、`promptName`、`revs`、`fileMode` 链）和
  永久禁用的「重建索引」按钮；其中思维导图/知识图谱帮助文案引用了不存在的「重新生成」按钮。审计只列清单，未删这些链路。
- 文档同步新组对齐语义（安装说明 / 常见问题 / 插件说明 / AGENTS / SKILL）；
  全量 **56 套件 / 2,757 断言 / 3 skip**。

### 2026-12-16 · 执行区按钮对齐（验证前调整）

- **「② 执行」最终为两个按钮**：**委托并运行任务**（`delegate`：生成任务书 + Host 以 `worldbook` 身份发言一次并唤醒 agent）
  与 **生成并复制指令**（`task` 写任务书并绑定目标组；成功后自动把两句话的启动指令复制到剪贴板，不发言）。
  移除独立的「复制指令」按钮；复制失败时回执提示，可从「指令全文」折叠块手动复制；高峰期复制后的提醒与 `peakAsk` 保留。
- 成功/失败提示、`AGENT_UNAVAILABLE` 提示、`delegatedInstruction` 署名话术、`pipeline.next`、`CLIENT_BUILD` / `SPLASH_VERSION`
  （`2026-12-15.1` → `2026-12-16.1`）同步新标签；`r45` / `r6` 静态断言更新（新增按钮存在、旧按钮移除、生成后自动复制）。
- AGENTS.md、SKILL、README(.en)、安装说明、常见问题、插件说明、市场说明、locale 自述同步；
  全量 **56 套件 / 2,746 断言 / 3 skip**。

### 2026-12-15 · 适配 DSH 0.3 + 面板 Host 发言

- **DSH 0.3 适配**：客户端打开文件改走 `remote.desktopFiles.open / canOpen`（`source.kind` 的旧
  `session.openWorkspacePath` 与 `canOpenWorkspacePath` 在 0.3 已移出 session Remote）；旧 0.2.x 仍走
  `session.openWorkspacePath` 回退（能力检测，不按版本号判断）。`engines.node` 对齐宿主为
  `^24.22.3 || >=26.13.1`；`engines.dsh` 保持 `>=0.2.0`（同时支持 0.2.x / 0.3.x）。
- **面板 Host 发言（新 `delegate` / `delegate_cancel` 面板动作）**：
  用户在面板点「委托并运行任务」→ 生成任务书（沿用既有确认/组绑定闸门）→ Host 以 `worldbook` 身份
  （`source.kind='worldbook'`、`form:'notice'`、`summary`、`author:'plugin'`、`runId`、`taskId:'taskbook'`）
  用 `agent.followup(buildWorldbookMessage(...))` 向当前会话的活 Agent 发言一次并唤醒 agent。
  **不冒充用户**（禁止 `sessionController.prompt` / `remote.session.prompt`），在会话中显示为上下文注入行；
  只发一次、不自动接力、没有定时。当前会话没有活动 Agent 时回 `AGENT_UNAVAILABLE`，不冷启动、不代答。
- **身份与幂等**：`src/core/speak.mjs` 定义世界书消息与 `isHumanMessage`（只有 `source.kind='user'` 算用户本人输入）；
  `src/core/delegation.mjs` 在插件数据目录落 `delegations.json`（runId / requestId / sessionId / group / taskPath /
  status / createdAt）与 `utterances.jsonl`（messageId / runId / summary / 正文）；同 `requestId` 的 HTTP 重试/
  双击只发言一次（`deduplicated:true`）。
- **面板 UI**：「② 执行」新增 Host 发言主按钮与 **取消委托**；手动流程最终改为 **生成并复制指令**（见 2026-12-16 条目）；
  状态查询新增 `delegation`（最近一次委托）；`CLIENT_BUILD` / `SPLASH_VERSION` 初版 `2026-12-15.1`。
- **文档/声明**：AGENTS.md、插件说明、常见问题、安装说明、README、locale 自述同步 2.2.0（Node 0.3 下限、
  面板发言署名/授权边界、`AGENT_UNAVAILABLE`）；`docs/守卫总表` 的 engines 行更新。
- **测试**：新增 r45（Host 发言：身份/幂等/台账/冷会话/取消/0.3 客户端静态守卫）；r19 补 delegate 动作契约；
  r3 版本断言跟进；全量 **56 套件 / 2,746 断言 / 3 skip**。

## 2.1.1（未发布）

### 2026-12-12 · 市场收录修复：npm 包结构合规

- **发布包结构（市场 PR #21645 `held: author` 的直接原因）**：`scripts/pack-package.mjs` 手写的
  ustar 之前**没有 `package/` 顶层目录**，`package.json` / `dist/` / `locale/` 全部平铺在包根。
  npm/pnpm 解包按 `strip:1` 剥第一段，于是装出来是塌的——实测 `pnpm add` 能装上，
  但 `src/core/*` 变成 `core/*`、`dist/index.mjs` 变成 `index.mjs`、`locale/zh.json` 变成 `zh.json`，
  插件在加载期才崩。现已改为单一 `package/` 顶层目录。
- **中文长路径被切坏**：同一个 `header()` 用 `Math.min(value.length, 100)`（字符数）拷进 100 **字节**
  的名字字段，超出 100 字节的路径从 UTF-8 字符中间被切断（旧包里满地 `docs/代码\346`）。
  现按 ustar 规则拆 `name ≤100B` + `prefix ≤155B`，按 `/` 切、不跨字符；**放不下直接抛错**，
  不再静默截断。
- **打完自校验**：回读 gzip 后逐条核对顶层前缀、UTF-8 合法性、反斜杠/`..`/绝对路径、禁入项、
  条目数与清单一致；任一不合格删产物并 `exit 1`。
- **npm-packlist 对齐**：根目录 `readme/license/licence/copying/notice` 一律入包；
  `.git` / `.npmrc` / `node_modules` / `package-lock.json` / `.gitignore` / `.npmignore` /
  `.DS_Store` / 编辑器垃圾为硬排除；`package.json` 排在第一条 header（兼容只读首头的解包器）。
- **验证**：`pnpm add file:…tgz` 实装通过（186 文件，`dist/`、`locale/`、中文文档名全部就位）；
  55 套件 / 2670 断言 / 3 skip 全绿。

## 2.1.0（未发布；已由 2.1.1 取代）

### 2026-12-12 · 升级提醒与 client 修复

- **2.0 → 2.1 升级提醒**：2.0 的包名是 `@local/dsh-worldbook` / `dsh-worldbook`，2.1 起改为
  `dsh-buildwordbook`；升级前必须备份 `大肥鱼仓库/`、`大肥鱼工作室/` 与插件数据目录，
  先卸载旧 bundle，再安装新版本，避免重复注册 `wb_*` / `worldbook` / `/api/worldbook`。
- **client 半包修复**：`client.js` 模块 id 从 `buildwordbook` 改为 `dsh-buildwordbook`，
  与包名一致；`CLIENT_BUILD` / `SPLASH_VERSION` 升到 `2026-12-07.5`。修复右侧栏不显示页签。
- `r4-panel` 的模块 id 断言同步。

### 2026-12-07 · 布局 v2 路径模型（L1，未接线）

- 新增 `src/workspace-layout-v2.mjs`：**组优先**——`大肥鱼仓库/<组>/{投递,分享链接}`、
  `大肥鱼工作室/<组>/{设定,设定.db,成品,工作区}`；默认组也建文件夹（`未分组`），
  没有 `dir === ''` 特判；全局状态收进 `大肥鱼工作室/.wb/`；`未分组/投递/分享链接/设定/成品/工作区/.wb`
  为保留名。
- 新增 `src/core/groups-registry.mjs`：`.wb/groups.json` 组注册表（默认组 seed、建组/改名/归档、
  保留名与 `..` 校验、原子写）；解决"每组分库后没有中央 groups 表"的先后问题。
- 新增 `r38`（30 断言）、`r39`（16 断言）、`r40`（13 断言）：默认组/新组路径、任务书/回收站/草稿位置、保留名、
  `..` 拒绝、空工作区建目录、注册表读写/建组/改名/归档、**context v2 接线**（默认组库/路径）。
- **部分接线**：`context` 已支持 `layout: 'v2'`（`.wb/layout.json` 存在或显式指定）；`wb_groups` 的
  list/create/rename/archive 与 `wb_status.groups` 已走 v2 注册表 + 逐组库；`status{init}` 在 v2 走
  `ensureWorkspaceV2`；`layoutModeOf` 空工作区默认 v2、旧布局指纹（创作台/成品库/设定条目/工作区）仍走 v1。
  面板书列表/迁移脚本/文档下一批。
- **v2 面板流水线接线**：`groupDirsOf`/`ensureGroupDirsFor` 识别 v2；`buildTask` 目标组从注册表取、
  任务书落组内 `工作区/任务书.md`；`groupProductsOf` 按组库路径算成品；`write/fileRelOf`、`reconcile`、
  `drafts`、`export` 去掉 v2 下重复拼接 `group.dir` 的旧假设。新增 `r42`（11 断言）：
  扫描 → 确认 → 任务书 → 写条目 → 导出全部落在 `工作室/未分组/`。
- 新增 `r43`（15 断言）：建组后绑定 01，扫描/确认/任务书/写/导出全部落 `天使卷/`，`未分组/` 不串。
- 新增 `scripts/relayout-v2.mjs`：复制式 v1→v2 迁移（输入 `投递/<组>` → `<组>/投递`、输出 `创作台/设定条目` → `<组>/设定`、
  根库按组分库、条目/清单/历史引用前缀改写、注册表/layout 写入；`--dry-run`/`--apply`）。
- 用 `世界书工作区` 副本迁移出 v2 新工作区：3 组、25 条目；`wb_status` 计数正确；第三组导出 21 条；
  同一批 txt 在 2.0.0 跑 `store_init/import/verify/scan/export` 得 21 条/4 子条/9 来源/48 引用；
  2.0 与 2.1 成品逐条对比：`summary/detail/sources/children` 差异均为 0。
- **文档 v2 重写**：`AGENTS.md` 路径速查/构建/草稿/任务书/成品示例全部改为组优先；`插件说明.md` §3 工作区树重写；
  `README.md`/`README.zh.md` 目录块重写；`常见问题.md`、`安装说明.md`、`docs/守卫总表.md`、
  `skills/worldbook/SKILL.md`、`docs/代码解析.md` 同步组优先路径；`client.js` 引导与导出提示同步。
  `r16` 的 README 守卫改为断言 `未分组/设定/成品/工作区` 且不再出现 `创作台/成品库`。
  `CLIENT_BUILD` / `SPLASH_VERSION` 升到 `2026-12-07.3`。
- **2.0/2.1 全量对比**：2.1 `54 套件 / 2655 断言 / 3 skip` 全绿；2.0 逐文件跑 `29 pass / 10 fail / 1 timeout`，
  失败均为缺夹具/依赖/交互脚本（非布局回归）；同批 21 篇 txt 的 2.0/2.1 成品逐条差异 0。
  详见 `报告/2.0-vs-2.1-全量对比-2026-12-07.md`。
- **项目书 v2**：`报告/项目书-世界全书助手2.1.0.md` §7.1 目录布局与数据/契约段落改为组优先路径。
- **迁移收尾**：`scripts/relayout-v2.mjs` 现按 `来源分组.json` 把链接清单拆进各组、
  按 `sources[].group` 把旧 `来源清单.json` 拆进各组 `工作区/`；旧根库/旧工作日志收进
  `.wb/legacy-db`、`.wb/legacy-logs`；递归清理空的 `创作台/成品库/回收站`。
- **新增 `r44`**（15 断言）：v2 面板路由 status / groups(create) / scan / confirm / task 全落
  `未分组/工作区`，建组落 `天使卷/{投递,设定}`。
- **工具描述与守卫路径 v2**：`src/tool-catalog.mjs` 的草稿/回收站/成品描述改为组优先；
  `core/proxy-guard.mjs`、`core/native-audit.mjs` 的受管目录标记补 `/设定/`、`/设定.db`、`/成品/`、`/工作区/`；
  `panel/pipeline.mjs`、`mindmap.mjs`、`docs-to-worldbook.mjs` 的提示路径同步。
  golden 因 `policy.entry` 文案从「设定条目/」改为「设定/」而重生成（`test/tools/regen-golden.mjs`）。
- **2.0 夹具基线**：用可用 session 重新生成 `out/test-export.zip`，`adapters-new` 10/10；复制
  `@deepseek-ai/schemastery`/`cosmokit`/`@standard-schema/spec` 到 2.0 沙箱；2.0 单文件测试从
  29/40 提到 **31/40**，剩余 8 fail + 1 timeout 均为 2.0 自身夹具/宿主依赖。
- 迁移后的 v2 工作区补验 `wb_list` / `wb_read`（第三组 21 条，`brief`/`full` 都能按组内 `设定/` 读）。
- **最终提示路径清理**：`wb_restore` 描述去掉重复的组段；`reconcile` 的 `STRUCTURE_LOST` 恢复路径、
  `sources`/`drafts` 的示例路径、`pipeline` 的绕过工具提示全部改为组优先。
- **面板描述性旧词清理**：`client.js` 的索引/台账、导出文件、权威源、features、工作区、链接清单、
  进度、条目目录等说明改为组优先；`CLIENT_BUILD` / `SPLASH_VERSION` 升到 `2026-12-07.4`。
- **修复迁移丢引用历史**：`relayout-v2.mjs` 之前只拆 `来源清单.json`，没拆 `引用历史.json`，导致 v2 组内
  `wb_sources{check}` 看不到历史来源、面板“引用”为空。现在按来源路径/URL 拆到各组，并把绝对路径
  归一化、`key` 重写为 `file:<组内相对路径>`。重迁后第三组 28 条历史来源，
  `wb_sources{check}` 返回 `status:"historical"`、`times:3`。

### 2026-12-07 · P0（契约与守门）

- **`wb_move` 旧参数归一**：`newCategory` / `newSubPath` 是 schema 与所有文档的写法，实现曾只读
  `category` / `subPath`——传旧名会得到 `NO_CHANGE + ok:true`（文件不动、看起来成功）。现在两个名字都收，
  并回 `LEGACY_ARG` 警告；`move-batch` 的每个 target 同样支持。
- **新增 `r37` 客户端动作面守卫**：从 `client.js` 抽 `send/run/produce` 的字面量动作，断言全部能被
  服务端 `coreActionOf` 或 `PIPELINE_ALIASES` 认；12-02 的 `merge_docs/export_docs` 事故不会再靠人眼。
- **新增 `scripts/check-doctor.mjs`**：接 `wb-doctor` 的只读 `preflight` 进 `verify`；检测器不在发布包时
  自动跳过，不影响用户侧安装。`doctor:contract` 仍作开发机手动检查（当前会报 6 条历史遗留，见报告）。
- **文档数字同步**：`docs/守卫总表.md` 的语法文件数 129 → 132（新增 r37 与 check-doctor）。

### 2026-12-05 · B 批（设置/分组/规范/守卫）

- **设置统一到服务侧**：客户端不再写 `localStorage`；`send('settings',{patch})` 写工作区 `settings.json`
  + 联动 `features.json` + 数据目录镜像。修掉「面板明明开着、agent 读到全关」。
- **链接与文件同组**：扫描给 `url` 条目补 `gid`（按 `来源分组.json` 归属）；导入新组时从旧组摘掉该 URL。
- **任务书按组落盘**：`任务书-<组号>-<组名>.md`，多组互不覆盖；头部新增「生效能力」「清单指纹」「任务书路径」，
  面板口径与 `features` 不一致时打 `⚠`。`phaseOf` 改认任意 `任务书*.md`。
- **清单收缩保护**：`confirm{replace:true}` 若会丢掉「正被条目引用」（台账 `times>0`）的来源 → 拒绝，需 `force:true`。
- **历史来源放行**：台账里确认过的来源即使掉出当前清单，也不再报 V9（降级为 warning）。
- **去重按组**：键从 `hash` 改 `gid｜hash`；同组内挡重复、跨组允许。
- **分组越权修复**：流水线动作的 context 不再把 `body.group` 当"要操作的组"（消除 `GROUP_FORBIDDEN`）；
  确认后按勾选条目的 `gid` 同步待执行组。
- **主语/别名校验器**：`wb_validate` 新增 `ALIAS_IN_BODY` / `ALIAS_CROSS_BODY`（正文只许一个主语）。
- **工具注册启动断言 + CLIENT_BUILD 守卫**：`r35` 钉住"19 个工具真的注册了"；`scripts/check-client-build.mjs`
  接进 `verify`/`prepack`，改了 `client.js` 不升构建号直接失败。
- **`index.js` 214 行**（预算 ≤300）：辅助函数拆到 `src/server/plugin-support.mjs`。
- **导出面裁剪**：125 个"没人引用"的导出降级为文件内私有（不删代码）；新增模块 60 个。
- **改名**：包名 `buildwordbook` → **`buildwordbook`**（npm 上旧名被占）；`cordis.patch.yml`、
  `client.js` 模块 id、`r14` 的标签页 key 同步；**浏览器 localStorage 前缀保持不变**（避免丢用户引导状态）。
  迁移：`node scripts/migrate-profile-name.mjs --apply` 改 profile 依赖键，再 `pnpm install`。
- **规范重写**：`docs/写作规则.md` → `设定文档规范`（四部分：文档格式 / 写作规则 / 题材细分 / 终止条件），
  格式取自工作区 `短文档/` 的真实文档；成人向口径落 §3.2「录信息，不写过程」。
- **测试**：46 套件 / 2517 断言全绿；`r5` 支持 `--no-build`；`r6` 精简 9 条历史/计数断言。

> ~~**版本策略（2026-12-04 用户裁决）：版本号锁死在 2.1.0**，后续改动只更新本文件与 `CLIENT_BUILD`，
> 不再升 2.1.1 / 2.2.x。~~
> **已由 2026-12-12 用户裁决撤销**：发布包结构必须重做，同一版本号下换内容会让「谁装的是哪一版」
> 无法排查，故 2026-12-12 起改为 **2.1.1**，版本号随内容走；`release.yml` 的「tag 必须等于
> package.json version」守卫随之指向 `v2.1.1`。
>
> 一轮"代码质量审计 → 全量修复 → 复检"的产出。**行为有变更**，升级前请读「行为变更」一节。
> 口径：31 个测试套件 / 2028 条断言全绿（审计前是 30 套件 / 1868 条，其中 4 条是恒真假绿）。
> 规模：67 个文件，+1222 / −5800 行（净减 4578 行）；零引用导出 56 → 3。

### 发布（2026-12-04，npm 渠道准备）

- **`scripts/check-package.mjs`**：本机没有 npm，也能按 npm 规则复算"会打进 tarball 的文件"——
  `files` 白名单（目录展开）→ 逐条 `!` 排除 → 加上 npm 永远带的 package.json / README* / LICENSE* / main；
  再校验必需项（19 个工具入口、dist、locale、DETAIL、SKILL…）、禁入项（test/、_tmp、.bak）、
  manifest 字段（license / repository / engines.dsh / dsh.bundle.patch / exports 目标存在 / icon ≤256 KiB）
  与体积。接进 `verify` 与 `prepack`，CI 与 release 都跑。
- **`.github/workflows/release.yml`**：打 `v*` tag（或手动）→ 语法/构建/全量测试/包自检 →
  校验 tag 与 `package.json#version` 一致 → `npm publish --access public --provenance`。
- **`package.json`**：补 `publishConfig.access = "public"`、`pack:check` 脚本；
  `prepack` 现在四道门（语法 → 构建 → 测试 → 包自检）。
- 实测包体：**87 个文件 / 2.18 MB**（dist 830.6 KB + src 776.3 KB + 根目录 536.7 KB）；
  开发脚本（build-dist / check-syntax / sync-doc-numbers / check-package）不进包。
- 注意：npm 渠道**还没发布**；首次发布需要 npm 账号、`NPM_TOKEN` 与一次手工 `npm publish`。
- **包名冲突（2026-12-04 实测）**：`buildwordbook` 在 npm 上已被他人占用（maintainer `hyyh`，
  最新 `0.2.4`，是另一个 SillyTavern 风格的世界书插件）。发布前必须改成 scoped 名
  （如 `@<npm用户名>/buildwordbook`）或换一个未占用的名字；改名的文件清单见交接文档 §5。

### 许可证（2026-12-03）

- **MIT → AGPL-3.0-or-later**：`LICENSE` 换成 AGPLv3 全文（34 KB，含 §13 网络条款），
  `package.json#license`、两份 README 的徽章与许可段、`插件说明.md` 同步；r3 加了
  "LICENSE 必须是全文且含 §13" 的断言。
- 原因：这个插件会被 agent 直接调用、也容易被整体搬去做闭源服务；AGPL 是唯一能要求
  "对外提供网络服务就得给源码"的主流开源许可。**不加任何附加许可/例外**（2026-12-03 用户定）。
- 边界（写进 README）：用插件创作的作品（包括拿去卖）**不**因此变成 AGPL；
  许可证约束的是"分发插件/修改版"和"让第三方通过网络使用"。
- 注意：本仓库**尚未发布**（版本仍 2.1.0），所以不存在"已发版本收回授权"的问题；
  一旦发布，那个版本就不能再收回。

### 数据与契约（2026-12-03，C 组 · I9 · I6 · I1）

> 这一批都是"界面看不出来、但会悄悄错"的问题，每条都有可执行断言（r29/r30/r31）。

- **C1 面板产出按钮不再发 2.0 动作**：`merge_docs` / `export_docs` 在 2.1 服务端不存在，点下去只会回
  「未知的面板动作」。改成 `export`（kind=book / kind=mindmap），与 `wb_export_*` 同一条 core。
- **C2 GET 快照只读**：快照走 `tolerantContext(mode:'ro')` + `buildForExport(prepareLevel:'read')`，
  只报漂移不写库；以前首屏会以 rw 打开并做写级对账。
- **C3 台账补 session_id**：`append` / `move` / `move-batch` / `merge` 的台账以前恒为 null（透传丢了），
  多会话下"谁改的"查不到；现在都从 actor 带上。
- **C4 合并保字段**：`merge` 以前丢掉子条目的「AI 补充」与「未收录」；现在按块收齐（去重）写回。
- **C5 配置白名单**：`twoPhase` 的判定从 for 循环里移出，并加进 `unknown` 白名单（以前合法配置被日志说成"忽略"）。
- **C6 排队与钥匙簿**：工作票排队项加 10 分钟 TTL（崩溃会话不再永久占位）；`unlock.json` 的读-改-写加锁
  （票簿一直有锁，钥匙簿以前没有），并给成功路径加免锁快路径。
- **C7 控制面 4/4**：`bindings.json` 与 `panel-settings.json` 也走 `controlDirOf` 的位置校验
  （以前只判"有没有 dataDir"，落在工作区里也放行 —— agent 能改自己的组绑定/开关）。
- **I9 快照一致性**：本组库快照从 `checkpoint + copyFileSync` 改成 `VACUUM INTO`（SQLite 在读事务里写一致副本，
  含 WAL）；不可用时才退回复制，并在回执里带 `SNAPSHOT_COPY_FALLBACK` 警告。
- **I6 承诺改写**：从「删库不丢条目」改为「正文可重建，**结构丢失必须可见**」：
  `reconcile` 首次重建时写 `meta.structure_lost_at` 并告警 `STRUCTURE_LOST`；`wb_status.structure = {state, lostAt}`；
  r29 重写为"正文可读 + 告警 + 记得住"，README×2 / 插件说明 / 守卫总表同步。
- **I1 别名归一（schema v6）**：新增 `aliases(group_id, alias, sid)` 表（组内唯一、`ON DELETE CASCADE`）；
  `wb_write{alias:[…]}` 只加不删、写前校验（撞名字/撞别名/格式/≤8 个）、落台账 `action:"alias"`；收回叫法走 `wb_move{action:"alias", remove:[…]}`；
  `wb_read`/`wb_resolve` **不带 category 也能按别名定位**，命中两条 → `AMBIGUOUS`；
  软删后别名不命中、恢复后回来；`wb_validate` 报 `ALIAS_CONFLICT` / `ALIAS_DANGLING`；
  schema v5 打开时自动补表升 v6，更新版本的库用新码 `SCHEMA_TOO_NEW` 拒绝。
- **测试**：r30（17 条）C 组守卫；r31（19 条）别名；r29 增 I9/I6 断言。全量 **42 套件 / 2431 断言**。

### 结构清理（2026-12-03，为公开仓库准备）

- **合并 10 个模块**（`src` 68 → 59，全程 40/40 · 2388 断言）：
  `categories → shortdoc`、`fault → envelope`、`util/{format,zip,zstd-jsonl} → util/index`、
  `subject → context`、`ir + adapters/{docx,text-export,deepseek-share} → adapters/index`、
  `store/{open,tx,ledger} → store/index`。同步改了 8 个 import 点、10 处测试按路径加载、迁移脚本。
  **不合并**：300–1000 行的 core（write/read/search/validate/graph/export）与 `tool-catalog` 三件套
  （公开工具面，1:1 映射）。
- **去掉一份手抄的角色表**：`src/panel/manifest-sources.mjs` 的 `VALID_ROLES` 改为从
  `src/source-roles.mjs` 派生（原注释自己写着"同一张表"，抄一份 → 加角色要改两处）。
- **发布包排除 11 项**（详见工作区 `报告/打包清单-2.1.0.md`）：`.bak`/`.tmp`/`.log`、4 份内部设计文档、
  2 个开发脚本；`src/server/panel-legacy.mjs.bak-before-legacy-removal`（28.8 KB）移出仓库。
  测试与代码注释**不进包也不删**：`test/` 本来就不在 `files`；代码注释被守卫按字面量断言，
  且打包器按行首 `export` 切模块，动注释等于动打包器输入。
- **GitHub 包**：新增 `.github/workflows/ci.yml`（push/PR，ubuntu + windows 双平台跑
  `check-syntax → build-dist → run.mjs`）与 `.gitattributes`（统一 LF，构建器按行首切模块）；
  两份 README 加 CI/License/Node/DSH 徽章与「从 GitHub 源码安装」；内部交接移出仓库。

### 面板外观（2026-12-03）

- **开屏（只属于插件面板）**：首次打开面板出现一层幕，文字版式（2026-12-03 用户定稿）：
  ```
  Your inspiration will sprout, intertwine, and fill me.
  你的灵感也会
             萌发、交织、填满我，
  那我也会是你的画布么？
  Will I also be your canvas?
  ```
  **英文用系统花体**（Gabriola / Segoe Script / Lucida Handwriting，`font-style:italic`）叠柔光 +
  模糊入场，做出"做梦"的感觉；**中文用屏幕黑体**（PingFang / 微软雅黑 UI Light / 思源黑体，
  22px / 1.95 / 字距 .04em）保证清晰可读；中文第二行缩进 2.6em，英文收尾行不缩进。
  **纯 CSS 画背景，零图片资源**（面板没有图片引用机制，内联一张 1.2MB 的图会把单文件
  `client.js` 翻几倍）；明暗跟随宿主主题（`--dsw-alias-*`）。看过记在本机
  （`buildwordbook:splash` + 版本戳 `SPLASH_VERSION`），换版本文案才会再出现一次；
  顶部「版本 · 构建号」双击可重看。
  **退出只有一条路**：点「开始吧 →」；整层与内层都不接点击、也不再提示"点任意处"
  （2026-12-03 用户裁决：读一读和跳过不该是同一个动作）。
- **顶部标题 = 回首页**（2026-12-03）：点「世界全书助手」回到默认流程页（顺手退出单文件视图、收起待确认清单），
  与"点产品 logo 回首页"的通行习惯一致；按钮带 focus 环与「回到首页」无障碍标签。
- **新手引导可爱化**：小书灵（纯 CSS 画的）、粉橘渐变头、歪一点的步骤胶囊（带 emoji）、圆角卡片 +
  虚线边、✿ 列表点，文案改得更松快。**结构与契约不变**：`wb-modalTitle` 仍精确等于该类名、
  四枚 `wb-stepChip`、「下一步」「跳过 ✕」文案不变（r14 按类名/文案断言）。
- r14 面板渲染冒烟 75 → 95 条：开屏出现 / 五行顺序与拆行（英文打头、中文三行、收尾不缩进）/
  整层不可点（两条）/ 不再提示「点任意处」/「开始吧」/ 关掉后消失 / 版本号双击重看 /
  标题点回首页（含无障碍标签与"设置页确实离开"）。

### 发布阻断（会直接影响用户）

- **发布包补上 `src/`**：`package.json#files` 漏了它，而 `main` 的每条 import 都指向 `./src/**` ——
  走 npm 渠道装出来的插件必然 `ERR_MODULE_NOT_FOUND`，症状就是"装了没反应"。
- **面板「版本迁移」修好**：`runAction` 里引用了不存在的 `cwd`，一键升级 100% `ReferenceError`，
  且被 `catch` 吞成 `code=1`。改用 `context.paths.cwd`。
- **`prepack` 现在会跑测试**（以前只 build）；新增 `scripts/check-syntax.mjs`，`pretest` 先做全量语法检查。

### 数据安全

- **打开 2.0 旧库不再写它**：`ensureSchema` 先跑 DDL/种子再判版本，导致 v3 旧库被切成 WAL、被插入
  meta/groups，而回执还写着"旧库全程只读"。现在先判版本，旧库一行不写（已实测：表不变、`journal_mode=delete`、无 -wal/-shm）。
- **库外改动的 txt 不再被静默覆盖**：写前 `reconcile` 会把手工改动收进索引但不涨 rev，随后的 hash 守卫等于失效。
  现在"本次目标文件刚被外部改过"直接判 `REV_CONFLICT` 并生成冲突包。
- **v4 → v5 迁移**：`BEGIN IMMEDIATE`、迁移前清残留表、迁移后重建被 `DROP TABLE` 带走的
  `trg_rev_reason_not_empty`；失败按 `SQLITE_BUSY/FULL/…` 分流成 `LOCKED`/`INTERNAL_ERROR`，不再一律报"版本太旧"。
- **`withWriteTx`**：加嵌套守卫（加入外层事务而不是再 BEGIN）与 async 闭包拒绝；`inTransaction` 改进程内 WeakSet。
- **面板写入落点收口**：`cwdExplicit` 必须"登记过或本来就长成工作区"，否则 `WORKSPACE_UNRESOLVED`；
  GET 不再建目录、不再做写级对账、不再以可写模式建上下文。
- **面板建组/归档改走 `wb_groups`**（以前面板自写一份：不建目录、archive 不要 reason）。

### 工具契约与传参

- **`append` 的参数名对齐**：schema 只声明 `markdown`，实现只读 `markdown_text` —— 照 schema 调用必失败。
  现在两者都认；`wb_append` 挂回自己的 `APPEND` schema（`wb_graph` / `wb_evolution` 同理）。
- **失败回执带上 `data`**：`textOf` 只渲染 code/message/hint，`currentRev`/`conflictFile`/`draftId`/`candidates`
  全部到不了模型。现在追加一行精简 JSON（上限 800 字）。
- **`wb_read` 的正文变干净**：水印不再拼在第一行，改由 `data.watermark` 单独返回（首批会受影响的下游见「行为变更」）。
- **UID 能用**：`wb_brief` 教模型"按 displayId 调 wb_read"，但 sid 分支只认裸 sid。现在 `parseDisplayId` 生效。
- **`sid` 与 `name` 打架报 `AMBIGUOUS`**（两参指向不同条目时），同一条照常通过。
- **`fileName` 不再被吞**（以前只当"有目标"的哨兵，报 `(未给目标)`）；**参数包进 `args`** 会直接报"要平铺在顶层"。
- **`wb_restore` 的 `category` 改按 `category_id` 匹配**（以前比 `category_code`，给了分类必然找不到），并支持 `subPath`。
- **`mode` 不再被静默忽略**（工具面与面板面统一到 `action`）。
- **`required` 与描述对齐**（只补描述，不动强制集，避免打断现有调用方）。
- **警告码表 `WARNING_CODES`**：12 个自由字符串警告码有了登记表，未知码标 `unknown:true` 而不是抛错。
- **「下一步」统一 `data.next`**（`note`/`hint` 自动补别名，旧键保留）。
- **模型可见的错误指路修正**：`wb_search{status:"new"}` → `{mode:"index"}`、`wb_write{action:"move"}` → `wb_move`、
  `wb_graph{action:"link"}` → `wb_graph_link`。

### 知识图谱

- **建边防环**：反向同 core 边已存在时拒绝（`INVALID_RELATION`），对称关系不查。
- **mentions 改最长匹配**：`乙二` 不再在 `乙二纪事` 里误命中；重算前先读级对账；回执给 `skippedShortNames`。
- **`wb_validate` 开始体检关系**：非法 core / 自环与反向环 / 悬挂端点 / mentions 过期（计数对比 + 建议 rebuild）。
- **图谱导出**：加「来源」列（agent/script/user）、机器边灰显、查不到名字显示「（未收录条目）」、
  `nodes` 用 Map（O(E×N) → O(E+N)）、截断时标 `truncated`、删掉从未被调用且绕过 `assertOutDir` 的写盘分支。
- **`byCore` 不再把 `mentions` 当关系类型**；`relations.core` 加白名单 CHECK（只对新库生效）、补 `(group_id, core)` 索引。

### 思维导图与导出

- **导图锚点修好**：`href="#cat-x"` 以前全部指空（`<section class="cat">` 没有 id），golden 还把这个错误形态固化了。
  golden 已重新生成，r1 新增"每个 href 都要有落点"断言。
- **导出 HTML**：补上未闭合的 `</div>`；两处 `new Date(x).toISOString()` 改走 `safeIso`，坏时间戳显示「未知时间」而不是整页崩。
- **模板缓存带 mtime**：长驻进程里改 `templates/*.html` 现在下次渲染即生效。

### 面板

- `pipeline` 回执不再只回 3 个设置键（客户端整键覆盖会把提示词/开关冲回默认）。
- 产物路径按组计算：非默认组导出后「产出区」不再永远显示"无"。
- `counts.entries` 与 `wb_status` 同口径（含子条目），旧的"只数顶层"保留为 `topEntries`。
- 心跳加可见性守卫；`进度.json` 每次心跳少读一遍；删掉全文件无调用点的 `setSetting`。
- `FEATURE_COUPLING` 只写本次变更的能力键（不再整组重写，抹掉手改的 `features.json`）。

### 清理

- 删 4 个零 import 的孤儿模块（488 行）+ `client.legacy-2.0.js`（187KB）。
- 删 56 个零引用导出（保留 3 个诊断 API：`lockStatus` / `clearTemplateCache` / `inTransaction`）。
- `server/index.mjs` 1785 → 1109 行，2.0 兼容层拆回 `src/server/panel-legacy.mjs`（658 行，注释里指的正是它）；
  `panel-settings.mjs` 1625 → 1209 行，峰谷判定（417 行）拆成 `src/panel/offpeak.mjs`。
- 删 53 个零引用导出（56 → 3，保留 `lockStatus` / `clearTemplateCache` / `inTransaction` 三个诊断 API）。
- `NATIVE` 从手抄 13 条改为从 `PANEL_ACTIONS` 派生；`READONLY` 死表合并成一张；`PANEL_TOOL` 删 5 条零消费映射。
- 工具旧名表从"两份逐字同义"合并成一份（`impl.mjs` 从 `tool-catalog.mjs` 派生）。
- 分类旧名映射 3 份 → 1 份；`hardDeleteEntry` 与内联 SQL 去重；`pipeline.mjs` 7 条同源 import 合并。
- `.gitignore` 从"UTF-8 存了 GBK 乱码"重写（中文规则以前全部失效）；分发用的 `.rar` 移出版本控制。
- 修正 16 处指向已不存在文件的注释/提示。

### 测试

- 新增 **r16 契约守卫**：发布包可达文件覆盖、schema 非空、旧名 schema 正确、`PANEL_TOOL` 真被使用、
  **面板路由 `connection.fetch → fetch → Response` 全链路**、两处 `RETIRED` 表键一致。
- 新增 **r17 旧面板兼容**：9 个已退役动作必须回 `ACTION_RETIRED`（不是 404）、
  可对齐的旧动作必须被识别、流水线别名必须通、GET 打写动作必须被拦、裸 GET 必须仍是 2.0 快照。
  有了这套，"某个旧动作还能不能用"从"读代码猜"变成"跑一下就知道"。
- 新增 **r18 真并发写**：4 条 worker 线程 × 15 次写同一个库，断言一写不丢、无 BUSY 漏出、
  `integrity_check` 通过、主连接能看到全部写入。
- **runner 假绿护栏**：`test/run.mjs` 启动时先删旧的 `test-results.json` —— 以前 runner 在
  `loadSuites` 阶段崩溃（模块 import 抛错）时，上一次成功的结果文件会留在原地，看起来"全绿"。
  这一轮真被它骗过一次（拆文件后 `panel-legacy` 缺 import，连续三次显示 31/31）。
- 4 条恒真断言换成真断言（它们以前贡献了假绿）。
- r11 的"双上下文并发"改成**真双连接**（原来两个 context 共用一条缓存连接）。
- `test/support/plugin.mjs` 支持 `connection`/`sessions` 注入。
- `prepack` 跑测试；新增 `.editorconfig` 与全量 `node --check`。

### 行为变更（升级须知）

1. `wb_read` 的 `markdown` 只含正文，水印在 `data.watermark` —— 以前按"第 2 行才是正文"切片的调用方要改。
2. 建组会立刻建目录骨架；归档组要求 `reason`（面板侧兜底一句默认理由）。
3. GET 不再自动补目录、不再顺带对账；需要补骨架请用 `check_workspace` / `prepare_workspace`。
4. 写既有条目时，若 txt 在本插件之外被改过，会直接 `REV_CONFLICT`（以前会静默覆盖）。
5. `wb_restore` 的 `category` 现在吃分类 id/中文名（以前只吃两位分类码）。
6. **面板不再提供「查看工作区（只读）」**：面板只显示当前会话对齐的那个工作区。
   理由：随便展示别的工作区内容，会让用户据此给 agent 下错指令。
7. 设置页新增「能力开关 · 本工作区」（read/search/write/delete/append/export），
   写的是**工作区级** `features.json`，不是 profile 级的面板设置。

### 面板与文档（第二轮）- 「生成清单」的**半截圆角**修掉（那是"主按钮 + 右侧 caret"时代的遗留，现在右边没有相邻控件）。
- 工作流引导**合并成一处**：四步流程 + 一句括注（建目录是幂等的、不删文件），删掉重复的"先点检查工作区"。
- 「执行概览」里的「未刷新 / 未检测工作区」改成 flex 贴底（`margin-top:auto`），窄栏竖排同样成立。
- **删除**「查看工作区（只读）」整行 + 「跟随会话（默认）」下拉：客户端 state、`send()` 的 `viewCwd`、
  服务端 `VIEW_ONLY_ACTIONS`/`view-override` 分支、`r15-view-workspace` 套件全部移除。
- 设置页的诊断行（build / 本地面板设置 / 服务端同步）从**无条件常驻**改成默认折叠的「诊断信息」；
  `staleReasonText` 的"无响应"分支补上最可能的原因（宿主没重启 / 插件没加载）。
- `CLIENT_BUILD` bump 到 `2026-11-27.48`（用来判断浏览器里跑的是不是新客户端）。
- 新增 6 个**能力开关**（工作区级），回执照实回 `changed` / `rejected`，并提示关掉后 agent 会收到 `FEATURE_DISABLED`。
- 新增 **r19 契约守卫**：`PIPELINE_ALIASES` 每个值都必须有真实实现、`PANEL_ACTIONS` 都能被 `coreActionOf` 认、
  退役表与可用表不相交、旧名映射的目标必须是现行动作。
- `panel/pipeline.mjs` 定性为**面板独占通道**（不提供 `wb_*` 工具，因为"确认来源"是人的动作）。
- **注释清理**：把 58 个模块、65 段"设计说明 / 历史取舍 / 踩坑记录"从源码里抽到
  [`docs/代码解析.md`](docs/代码解析.md)，源码只留一句指路 + 必须留在手边的硬规则；
  文件头从 10–28 行压到 2–3 行。

### 面板请求体解析（2026-11-28 实盘修复）- **根因**：宿主把面板请求递进来时是 `Web Request` 实例、`request.body` 是 `ReadableStream`
  （`panel-requests.log` 原话：`POST body=object:ReadableStream keys=（空） parsed={}`）。
  旧代码只接受"现成对象"，于是每次请求都被当成空 body → 掉进"无 action 的快照分支" →
  回执没有 `phase` / `ready` → 「检查工作区」按钮永远不变「智能导入」、顶部永远挂"还没加载到"。
- **修法**：`readPanelBody()` 按「纯对象 → 文本/字节 → Request 的 `.json()`/`.text()` → 流 reader」逐级解析；
  只读快照也补上 `phase` / `ready` / `layout`；客户端 `wsReady` 同时认 `result.ready` / `layout.ready`
  （目录齐备即可导入，不再被 phase 一个字段否掉）；`refresh()` 不再把缺失的 phase 重置成 idle。
- **守卫**：r16 用 JSON 文本 / 字节 / query 文本 / **Web Request（ReadableStream）** 四种形态打路由，
  必须都能认出 `action=status` 且回执带 `phase`；r20 守"检查工作区之后按钮判据成立"。
- **排障留痕**：`<dataDir>/panel-boot.log`（启动标记）与 `panel-requests.log`（每个到达路由的请求，
  含 body 类型与解析结果），面板「设置 → 诊断信息」里有「自检」按钮与"上次失败"原文。

### 设置页结构与时间轴（2026-11-28 用户定版）

- **设置页从 6 张卡收成 4 张**：提示词 / 基础设置 / 高级设置 / 面板设置。
  「能力开关」「维护仓库」「诊断信息」变成**面板设置里的二级子页，默认折叠**。
- **「普通设置」重命名为「维护仓库」**（路径与维护 / 索引与台账 / 结果校验）。
- **心跳只负责"时段 + 进度"**：3 秒轮询改为 **20 秒**；时段改成本地计算（北京时间 = 本机时钟 +8，
  规则是固定表，节假日来自面板设置），1 秒节拍**不再发任何请求**。
- **刷新 / 检查工作区后重置时间轴**：执行完这两个用户指令，立刻向宿主取一次当前时段，
  并把 1 秒倒计时从这一秒重新起算（`heartbeatRef`）。
- **会话探测不再每秒重渲染**：1 秒定时器只在会话 id 真的变化时才 bump。
- 守卫：r14 断言心跳白名单不含 `ok/phase/ready/settings/…`，且不再出现"把清单写成 null"的写法；
  r4-panel 断言 4 张卡 + 面板设置里 3 个默认折叠的二级子页。

### 智能导入与拖拽（2026-11-28）

- **「组」变成容器**：一个组块里同时有「组名 / 该组的文件拖入区 / 该组的链接行」。
  「＋ 创建组」只创建"一个组块"，文件和链接都归属它，不再各自建组。
  payload 形状不变：`groups:[{name, files}]` + `links:[{url, name, group}]`，
  链接的 `group` 就是它所在组块的名字（空名两边都按"当前组"处理）。
- **拖拽由插件接管**：导入浮层打开期间，在 window **捕获段**接管
  `dragenter/dragover/dragleave/drop` —— 落在虚线框内由插件读文件进该组，
  最终由 `import` 动作复制到 `大肥鱼仓库/投递/`；落在框外给一句"请拖到框内"的提示。
  以前这些事件会被 DSH 的拖拽导入抢走，文件变成"用户输入附件"，插件一个字节都收不到。
- **删掉里程碑小标签**：「工作区就绪 / 生成清单 / 提交确认 / 条目 N 篇 / 成品已导出」。
- **服务端按条降级**：`importSources` 里"组块归组失败"（典型是同名组已归档 → createGroup 撞名）
  以前会让整批导入抛错、文件一条都不落地；现在按块/按链接记 `skipped` 并带真原因，其余照常导入。

### 分组各存各的（2026-11-28 用户裁决）

- **同名文件可以同时存在于多个组**：投料按组落到 `大肥鱼仓库/投递/<组目录>/`（组 00 仍是 `投递/` 根），
  不再靠"全库重命名去重"把第二份改成 `x-2.txt`。`groupOfFile` 本来就按这个路径形态认组，所以清单自动正确。
- **同一条链接可以同时属于多个组**：重复判定改成**按组**（只有"这一组里已经有它"才算重复），
  各组的 `urls` 都记上；`链接清单.txt` 仍是全局唯一的一张链接表（同一 URL 不重复写行）。
  清单里它**出现在两个组下面**，但仍是**一条记录、一个勾选状态**（`entry.gids`）。
- 已实测：同名 `同.txt` 同时投进甲/乙两组 → 两个目录各一份、清单两组各一行；
  同一条链接写进甲乙两组 → 0 重复、两边 section 都有、总计数仍是 1 条。
