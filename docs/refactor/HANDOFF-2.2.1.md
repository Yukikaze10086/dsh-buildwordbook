# 2.2.1 迁移交接（代码内）

- 分支 `refactor/2.2-modular`；基线 `2.2.0` 只读未改。
- 入口：`src/bootstrap.mjs`、`src/bootstrap-services.mjs`、`index.js`；旧 `src/core|panel|store|tools|server|util|adapters|render` 与顶层转发 facade 已删除，统一从目标层公共 `index.mjs` 导入。
- 客户端：`client.js` 由 `client.css` + `src/interface/client/main.js`（模板，@include `transport/state/hooks/components/sections` 片段）确定性构建，构建器检测循环依赖并校验产物语法。

## 2027-01-01 发布整理

- 2.2.1 收尾：清单确认快照稳定与运行期冻结；台账/用户裁决二级页；执行概览与风险卡收敛；系统审计与 Host 监控合并；D 选项强制说明；价格预期最低–最高、实际开销只读会话累计；删除指令全文/上次委托/取消委托 UI。
- 引导页四步重写为当前流程；市场声明文件同步为 2.2.1 / 20 个工具 / v2.2.1 包链接；`docs/代码注释.md` 由当前 2.2.1 源码重新生成。
- 引导页改为五页签（插件快速使用 / 载入区 / 执行区 / 产出区 / 设定集怎么做），载入区步骤改为先检查工作区再导入。
- 验证：2.2.1 strict 165/165 套件、5336 断言；verify 10 步通过；客户端构建 `2027-01-01.17`。

## 2026-12-31 剩余项收口

- **V1 运行时兼容层已删除**：按用户裁决，2.2+ 不需要上一版本工作区兼容层，只兼容数据库。删除 `src/legacy/*` 与 `src/infrastructure/fs/layout/v1.mjs`，上下文只支持 book-v2；旧 V1 工作区直接 `LEGACY_LAYOUT_UNSUPPORTED`，不误建 V2；`layout/names.mjs` 提供中性常量；离线 `migrate-2.1.0.mjs` 自带旧路径定位；DB schema 自动升级（控制面 v1→v5、组库 v6→v7）保留。
- **两位专家语义审计（MOD-03 第四层）**：新增 `wb_curate_audit`（4 类）与 `wb_opt_audit`（12 类）；finalize 要求全部类别登记，findings 须带可核验 evidenceRefs（优化还须 ledgerId/candidateId）；整理语义发现进入优化候选并闭环；completion 标 expert-reviewed/semanticAudit。r150 覆盖。
- **DSH 0.4 会话边界**：workingDirectory.get 投影优先于 header.cwd；host(session) 非空（远程执行主机）拒绝；严格校验 header.id；移除请求头/request.sessionId 回退；客户端优先槽位 props.sessionId。`ConnectionFetchRoute.fetch(request)` 仍只传 Request，owner 级会话选择器边界如实记录；真正跨会话隔离需 DSH 上游支持。r151 覆盖。
- **提示词卡片默认折叠**：`defaultOpen:false`，构建号 `.11`。
- **授权残余**：W02 专家工具加载交接包核对持久化 trusted-handoffs（哈希/组/runId）；T02 `wb_sources declare` 仅父代理/整理专家、快速/只读角色拒绝。
- **conformance**：从单个 wb_list 用例扩展为全 20 工具/21 面板动作覆盖门禁 + 黑盒 golden 基线（详见 `test/conformance/README.md`）。
- **测试夹具**：普通回归套件默认 V2；r67 改为旧布局拒绝→离线迁移→V2 打开并自动 DB 升级。

## 验收状态

- `node scripts/verify.mjs` 10 步通过；strict 160/160 套件、5169 断言、4 条跳过均豁免、未豁免 0。DSH 内置 Node `v24.22.3` 下 `test/run.mjs --strict` 同样 160/160、5169 断言通过（exit 0）。
- 边界：扫描 150 个模块/客户端片段（139 .mjs + 9 .js），过渡基线债务 0 条，新增违规 0（含多行 import 解析）。
- 文档数字：模块 137 / 语法文件 342 / 工具 20 / 段落 67。

## 2026-12-30 范围冻结

- 按用户裁决，2.2.1 已移除「设定补完专家（completer）」与「增强层（增强页/page builder/增强类型/模板/领域技能）」及关联代码、测试；完整实现保留在 `测试沙箱\2.2.2` 的 `2.2.2` 分支与 `future/2.2.2` 快照分支。恢复路线见 `docs/refactor/FUTURE-2.2.2.md`，Backlog 见 `POST-07~09`。
- 接口变化：面板动作 22→20（移除 `page`、`completerGrant`）；bundled skills 8→3；expert presets 6→4；全局工具当时 19（后增 `wb_ticket` 达 20）。旧 `completer_grants` 表在打开旧控制面库时删除；工作区已有 `增强页/` 数据文件不自动删除但 2.2.1 不再读写。
- `-shm` 修复：只读组计数改用 `countEntriesReadOnly`（无 WAL immutable；有 WAL 临时副本），不触碰其他组 `-wal/-shm`；r98 覆盖。模型卡按用户要求移除独立刷新模型按钮/当前默认行，说明改为「选择一个执行模型」。

- 分组确认修复：只勾选其他组来源时自动绑定到唯一目标组（灰灰组 gid 08 场景），不再因当前会话仍绑 00 被 foreign 拒绝；确认后来源清单写到目标组工作区，随后任务书/委托目标组同步切换；确认失败也收起待确认清单，避免错误提示被遮住；r99 覆盖。

- 组级清单入库（r100）：`inventory_snapshots`（workspace_id/group_id/kind）保存跨组候选索引 + 每组权威快照；`pipelineStatus/confirm/regroup/progress` 优先读 DB，文件缺失回退 `清单.json`；控制面打开时自动建表。
- 工作票进阶（r101）：30 分钟排队 TTL、结构化意图、核销后 Host worldbook 通知带前序 diff；工作区操作票（r102）：20 分钟 + 一次续票，用于快速模式隔离；尚未做强制 ticketId/claim-first 的 breaking 改造与跨文件原子变更集。
- 工作票基线与跨文件事务（r106）：claim 记录 manifestDigest，显式票写入/移动/删除时清单变动 → BASELINE_STALE；`move-batch atomic:true` 与 `merge` 使用数据库事务 + canon txt 快照回滚（失败不半更新）；append 支持 ticketId；strictTickets 覆盖 create/update/section/write-set/append/move/delete（仍为 opt-in）。
- 剩余写工具票据（r107）：draft_write/restore/alias/variant/graph_link 接入票据；wb_ticket 支持 draft 目标；strictTickets 覆盖上述写工具（仍为 opt-in，groups/export/relabel 未纳入）。
- MOD-01 合并重定向（r114）：merge 后来源旧名/别名迁移到目标别名表，旧名可解析到目标；merge 回执带 redirects/redirectsOmitted；r114 13 断言。
- MOD-01 合并关系迁移（r115）：merge 把来源的图谱关系边迁到目标（入边/出边都改端点到目标），自环丢弃并报告 relationsDropped；r115 覆盖。
- MOD-01 旧 SID 重定向（r116）：merge 写入内部 SID redirect（别名表特殊键，用户别名过滤）；读/写目标解析支持旧 sid 解析到目标。
- EX-03 变更影响分析（r118）：wb_validate scope=impact 输出 setting_graph 直接邻接影响（方向/core/label/required/why），只读、语义层 not-evaluated。
- V1 退场审计（r136）：只读审计脚本与 V1-RETIREMENT.md；**2026-12-31 已按用户裁决删除 V1 运行时兼容层**（`src/legacy`、V1 layout/context/路径回退）；2.2+ 只支持 book-v2，旧布局 `LEGACY_LAYOUT_UNSUPPORTED`；数据库 schema 升级与离线迁移脚本保留。
- MOD-03 人物与 TRPG 候选（r135）：wb_opt_prepare 增加 character-consistency/trpg-runnability 启发式候选；r135 13 断言。
- MOD-03 伏笔与时间线候选（r134）：wb_opt_prepare 增加 foreshadowing/timeline-claims 启发式候选；r134 14 断言。
- MOD-03 数值/规则候选（r133）：wb_opt_prepare 抽取数值声明生成 numeric-claims 候选，不自动判冲突；r133 7 断言。
- MOD-03 留白保护候选（r132）：wb_opt_prepare 识别有意留白/未收录标记生成 protected-blank 候选，提示不得当缺口；r132 8 断言。
- MOD-03 语义候选包（r131）：wb_opt_prepare 增加 tentative-language 启发式候选（待定措辞），不判定权威；r131 7 断言。
- MOD-03 优化候选队列纳入未确认声明（r130）：wb_opt_prepare 读取声明台账，未确认 proposal/question 等生成 declaration-unconfirmed 候选；r130 8 断言。
- MOD-01 实体索引（r129）：wb_lineage action=entities 输出 anchorSid/别名/redirectedSids，旧名/旧SID/别名可定位稳定锚点；r129 18 断言。
- EX-01 声明与校验联动（r128）：wb_validate 按条目引用区间匹配未确认声明，报 DECLARATION_UNCONFIRMED（authenticity 层），确认/驳回后消除；r128 15 断言。
- 切换清空旧任务书 result：工作区/会话切换置空客户端旧 result，防旧任务书/指令残留。\n- Host 角色白名单补齐（r144）：整理专家放行 wb_curate_report/coverage/finalize；source-reader 放行 wb_ticket；真实 Host mask/guard 回归 25 断言。
- 保障/全力模式 wb_export_graph 导出修复（r148）：仅 quick 限制 export；8 断言。
- 会话状态控制面 DB（r145）：schema v5 session_states 记录 cwd/group/taskbook sha256/checked；CWD 变动自动释放组绑定与任务书/勾选；24 断言。
- 会话勾选隔离与刷新/切换清理（r143 重写 / r146）：勾选按 session+cwd 入库，手动刷新和切换会话清空勾选；13+14 断言。
- 同会话多组来源合法（r147）：多其他组确认后自动建临时组；8 断言。
- EX-01 声明面板 UI（r127）：status.declarations + 客户端声明卡片（确认/驳回按钮），CLIENT_BUILD .3。
- EX-03 广域复核范围（r126）：impact 对 world 分类标 wideReview/reviewScope=wide 与原因，普通条目 direct；r126 16 断言。
- MOD-01 合并更新正文引用（r125）：merge updateReferences:true 将其他条目正文里的来源旧名/别名改为目标名，逐条 commitEntry 留 rev/台账；默认不改；r125 15 断言。
- EX-03 增量字段差异（r124）：impact lastChange 解析 before/after 字段块，输出 changedFields（简介/详情/用户原文/AI 补充/未收录）；单字段 field=字段名；incrementalHint/report 展示多字段。
- EX-01 finalize 声明守卫（r123）：wb_curate_finalize 新增 declarationReview；未确认的 proposal/question/rejection/supersession/protected_blank 必须在收尾申报，否则 blocked；r123 10 断言。
- EX-01 声明用户确认（r122）：面板动作 declarations（20→21）列出/确认/驳回声明，确认信息 by=user/source=panel 落盘；agent 仍不能自报 confirmed。
- MOD-01 合并预览正文引用（r121）：preview 扫描其他条目正文中的来源旧名/别名，返回 textReferences 与不自动改写说明；r121 14 断言。
- EX-01 声明级意图/权威（r120，第一阶段）：wb_sources declare/declarations，元数据落 声明意图.json，工具不能自报 confirmed，不写 canon；r120 26 断言。
- EX-03 增量审计上下文（r119）：impact 读取最近修订，输出 lastChange 与 affected.incrementalHint/priority；r119 19 断言。
- MOD-01 合并预览（r117）：wb_move merge preview:true 返回只读计划（redirects/SID/关系迁移/自环丢弃），不写盘不改库不领票；正式合并仍成功。
- MOD-03 质量门分层（r113）：wb_validate 输出 layers/qualitySummary 四层分类，semanticAudit 固定 not-evaluated 交专家；测试 r113 覆盖干净/坏候选/chapter/纯函数分类。
- delete force 变更集事务（r112）：wb_delete（含 force 级联/hard）纳入 withCanonTx（DB 事务 + 文件快照 + journal），失败整体回滚并清理回收站副本，票在 finally 释放。
- 跨文件变更集持久化日志（r111）：事务前 canon txt 快照写入 `<dataDir>/change-journal/`，成功/失败后删除；启动时自动恢复遗留 journal（恢复前备份当前文件到 recovered-<id>/），坏 journal 保留报告。
- 组/导出/清单写面票据（r110）：wb_ticket 新增 group/manifest 目标；wb_groups/导出/wb_sources relabel 接入 strictTickets（读动作与面板 owner 动作豁免）。
- claim-first 生产默认（r108）：DEFAULT_CONFIG.strictTickets=true；任务书与 worldbook skill 写明先领票/排队停/续票 progress/BASELINE_STALE；测试辅助默认兼容档、显式 strictTickets:true 验严格档。
- 面板 owner 豁免（r109）：无 agent exec 的面板 write/delete 不强制 ticketId（内部仍自动领票）；agent 无票仍 TICKET_REQUIRED。
- 单专家收尾 Host 二次检查（r104）：`src/infrastructure/host/single-expert-check.mjs`；专家会话 turn/end 核对本轮 `整理结果-*.json` / `优化工作簿-*.json`，结果写入 `finalize-check` 审计与 history（只审计，不改文件）。
- 工作票 v2 工具（r105）：全局工具新增 `wb_ticket`（20 工具）；`claim` 只收意图并支持未创建条目预领票；写/移/删支持显式 `ticketId`（过期/冒用拒绝）；`renew` 需 progress 且一次；`adjust` 更新意图；`strictTickets=true` 为必填票模式（opt-in，默认兼容旧自动领票）；错误码新增 TICKET_REQUIRED/EXPIRED/MISMATCH/RENEW_LIMIT/PRIOR_CHANGE_REVIEW_REQUIRED/BASELINE_STALE/CHANGE_SET_CONFLICT。
- 快速模式完整化（r102）：任务书改为原生 write 写 `快速产物/`（首行标记 + marker.json），20 分钟工作区操作票排队；Host turn/end 自动放票并校验，失败生成《警告书》与全量回退步骤；status.quickProducts 暴露摘要。
- 手动轨道 Host 监控（r103）：任务书/指令携带 manualRunId 轨道标记；生成时只待命，粘贴带标记的 user/message 才激活对应档位 mask，turn/end 释放；status.hostMonitor.manualPending 可见待命记录。

## 未关闭项（发布前必须知情）

- Stage 3 已完成：plugin-db v4 约束（FK/CHECK/索引保留）、usage_events 幂等更新策略、v1/v2/v3/v4 自动迁移+备份+完整性/外键检查、r96 测试。
- Stage 2 已完成：G5 边界债务 0 条、89 个旧 facade 已删除、WB_IMPL_MODE 迁移开关已移除、30 个上下文 README 与 ADR-004 已补全、客户端已拆分。
- D6 真实宿主验收（2026-12-29 更新）：DSH 0.4.0-rc.1 下插件 `worldbook` 为 enabled/active；DSH 内置 Node v24.22.3 全量 strict 测试 144/144、4887 断言通过；已完成真实 GUI 验收（提示词页四段式、四预设追加/撤销、增强类型勾选、保存生成工作区文件、清空/恢复默认、模型目录与作用域、专家区、快速打开、宿主自检 HTTP 200/phase inventory_ready）。写入宿主 profile 的模型保存操作未代测（profile 归用户管理）；真实 LLM 完整专家链未自动执行，测试方案见外部 `开发文档/09-真实LLM全链测试方案-20261229.md`。
- 2026-12-28 追加：官方价目与面板模型行清理、专家 startActivation 补 `signal`、apply 批次原子事务、数据库审计与验收组 05 corpus→导出 E2E；详见 `docs/HOST-MODEL-PRICING-2.2.1.md` 与 `开发文档/05/06`。
- D1 残余风险（DSH 0.4.0-rc.1）：`ConnectionFetchRoute.fetch(request)` 只传 Request（无 peer/session），owner 凭证不区分会话；当前 `body.sessionId` 只是存活会话选择器。已严格校验 header.id、移除请求头/request.sessionId 回退、接入 `workingDirectory.get(session)` 优先于 header.cwd、`host(session)` 非空拒绝远程执行主机；`hostBoundSessionId` 仅留给未来 Host 绑定。真正跨会话隔离需 DSH 上游提供 per-request session 绑定或 session-scoped 入口。
- 客户端已拆为 transport/state/hooks/components/sections（`@include` 依赖图、循环检测、片段漂移守卫，CLIENT_BUILD 2026-12-30.12；提示词卡片默认折叠，槽位 props.sessionId 优先）。
- 提示词页 UX 修正：默认提示词不回填成一次性提示词（标签只切状态，保存时仍留空→默认+标签）；清空设置同时清空增强类型；预设/增强类型改动只存草稿，保存按钮统一落盘并显示 pending；清空/恢复默认失败回滚；补 aria-pressed、窄屏预设换行、增强类型下拉取消嵌套滚动限制；成功提示不再从 localStorage 恢复；composePrompt 标签预设默认带默认正文。
- 提示词页一致性补强：清空/恢复默认会移除工作区中已生成的旧 `提示词设置.json`，避免读取到与当前设置不符的旧快照；新的成功提示替换旧成功提示，不再在面板内堆积；r4-panel-settings 89 断言覆盖。
- MOD-02 性能：search index 增加按 group+entries 修订指纹失效的行缓存，r97 覆盖 10k 条目首次/缓存延迟与修订失效。
- 复核修正：多行 import 边界解析补齐并修复 workflow 对 plugin-db 的直接依赖；客户端移除 client.js 回退；迁移备份改为 VACUUM INTO+校验并在失败时中止；迁移保留孤儿 run 归因并把旧负数归零/置 NULL；usage price_known 不可从 1 降级；grant 单语句写入包 withWriteTx。
- conformance 已从单个 wb_list 用例扩展为全 20 工具/21 面板动作覆盖门禁 + 黑盒 golden 基线；契约快照重新生成（含新错误码）；见 `test/conformance/README.md` 与 `parity-report.json`。

## 阅读顺序

1. `docs/refactor/GATES.md`
2. `docs/refactor/HANDOFF-2.2.1.md`（本文件）
3. `../开发文档/04-重构/`（WP 记录）
4. `test-results.json`

## 恢复 / 回滚

- apply 中断：`scripts/recover-apply.mjs` + `docs/runbooks/apply-recovery.md`。
- 旧基线包：`发布包/dsh-buildwordbook-2.2.0.tgz`（只读保留）。
