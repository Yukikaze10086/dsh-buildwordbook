# 2.2.1 Gate 台账

> 更新：2026-12-28（WP-00/G0、WP-01/G1 通过；全量旧实现模块已迁入目标层、旧路径仅剩薄 facade；WP-03 plugin-db 已拆成 core/grants/runs/audit；WP-12 客户端已源模板化 + 确定性构建；2026-12-29 已拆分 transport/state/hooks/components/sections 并移除旧 facade；D5 六项、D1 身份收紧、D4 人工恢复记录已关闭；系统 Node verify 与 DSH 内置 Node v24.22.3 全量 test/run.mjs 均 117/117、4396 断言通过；模板边界扫描 223 模块、过渡债务 213 条（本轮提取 domain/sources/pricing 与 domain/pages 后减少 2 条）；G2/G3 与 G5 的入口/构建/测试项通过，G4 运行时状态项与 G6 真机验收仍待推进）。每个 Gate 结论以本文件与 `测试沙箱/2.2.1/开发文档/04-重构/` 为准。

## G0 基线与安全网（WP-00）

- [x] 2.2.1 沙箱建立、2.2.0→2.2.1 版本文档同步、基线哈希记录（`docs/refactor/BASELINE.md`）
- [x] ADR-001~004（`docs/adr/`）与 `BACKLOG-2.2-POST.md`
- [x] D2：strict runner（零断言失败、未豁免 skip 失败）、quarantine、统一 `scripts/verify.mjs`、CI 同入口
- [x] D3：CLIENT_BUILD 四场景守卫修复、r35 断言反转与回归
- [x] `scripts/check-boundaries.mjs` 与基线 allowlist；进入 verify
- [x] 公共契约快照 `test/conformance/contracts.snapshot.json`（20 工具 / 20 面板动作 / 错误码）
- [x] 只读 conformance harness 最小版（至少一个 `wb_list` 用例，可重跑 golden）
- [x] `src/kernel`、`src/ports`、`src/bootstrap.mjs` 骨架与 `WB_IMPL_MODE` 基础开关（未切业务）
- [x] 严格 verify 全绿；4 条 skip 有可见豁免（owner/到期日）
- [x] G0 验收记录：`测试沙箱/2.2.1/开发文档/04-重构/G0-验收记录.md`

## G1 骨架与契约（WP-01）

- [x] domain kernel/ports 真实内容；能力/错误码/envelope/状态词单一来源
- [x] 20 工具 + 面板动作一致性测试；边界无新增违规

## G2 第一竖片（读）

- [x] `wb_list`/`wb_read`/`wb_search` 走新路径；黑盒差分一致；开关可切回旧路径（r1 等价性 / r4 全工具）
- [x] 旧读实现变 facade，无直接调用

## G3 写与 apply

- [x] 写/草稿/删除/移动/恢复/两段式/保真/票据锁回归；双临时副本对比（r21/r22/r26/r28/r76/r95）
- [x] apply 成功、混合、回滚二次失败、中断恢复、D4/D5 安全回归；临时工作区副本演练（r90–r94/r1-apply-recovery；新增 start/completeApplyBatch 原子事务）

## G4 专业域

- [x] 专家工作簿/台账/状态机/Host 监控/preset 接线对照；权限矩阵回归（r49–r66/r1-role-failclosed；本轮补通 startActivation signal）
- [x] 页面/图谱/导出/流水线/任务书/设置契约一致；S4/S5 通过（r79–r89/r42–r44/r95）
- [x] `ACTIVE_CHILDREN`、`SESSION_WORKSPACES`、`LAST_SUBJECT_ERROR`（及 `hostAgents`）已迁入组合根 `createRuntimeState()`，经 `ports.runtime.state` 注入；`CONFIG` 仍作为 Host 入口配置对象（由入口持有）

## G5 全量迁移

- [x] 所有 tools/panel/入口走新模块；旧大文件删除或仅薄转发
- [x] `client.js` 由 `src/interface/client/**` 确定性构建；CLIENT_BUILD 守卫通过（2026-12-29.10；transport/state/hooks/components/sections 已拆分）
- [x] 边界零未批准违规（boundary-baseline.json 为空；扫描 147 模块/片段（138 .mjs + 9 .js） / 豁免 0）；旧 facade 已删除；30 个上下文 README 与 ADR-004 已补全
- [x] 旧测试（迁移后）+ conformance 全绿（strict，无未豁免 skip；免隔离 4 条均有 owner/到期日）

## G6 发布

- [~] 真实 DSH 0.4.0-rc.1 GUI 验收通过（2026-12-29：提示词页四段式/模型目录/自检 HTTP 200）；真实 LLM 全链按外部 `开发文档/09-真实LLM全链测试方案-20261229.md` 由用户代测
- [x] 声明 Node 下限（^24.22.3 || >=26.13.1）环境通过（DSH 内置 Node v24.22.3 全量 strict test/run.mjs 113/113、4378 断言、exit 0；系统 Node v24.21.0 上 `verify.mjs` 10 步通过，仅作辅助）
- [x] 数据库 schema/数据兼容（控制面 DB v1→v5、组库 v6→v7 自动升级/备份）；**2.2+ 不保留旧工作区运行时布局兼容**（V1 工作区拒绝并提示离线迁移）
- [x] 真实语料冒烟、包清点/哈希/文档数字/交接更新
- [ ] 发布 2.2.1 正式产物；归档旧基线

## G7 解冻

- [ ] G6 通过后，只在 `src/` 新框架与 `src/interface/client` 开发新功能

## 发布阻断项（G0 允许延后，但 G6 前必须关闭）

| 编号 | 事项 | owner | 目标 WP | 状态 |
|---|---|---|---|---|
| D1/P0 | 面板身份与工作区解析收紧；locate/bind/delegate 自限 | 架构 owner | WP-11（host 适配器/面板入口） | CLOSED（2026-12-31：DSH 0.4 workingDirectory/远程主机拒绝/严格 id/不信任请求头；owner 级选择器边界见下方说明；r1-d1-identity + r151） |
| D4/P0 | apply 批次恢复记录/恢复工具与中断演练；不谎报完成 | 架构 owner | WP-10 | CLOSED（2026-12-28：apply-journal 持久记录 + recover-apply CLI/runbook + status 待恢复告警；r1-apply-recovery） |
| D5.1 / D5.2 / D5.5 | grant 会话/工作区必填且比对、v1 组名校验、草稿累计 512KB 上限 | 架构 owner | WP-02/10 | CLOSED（2026-12-28：r1-grant-security / r1-workspace-safety / r1-draft-size-limit） |
| D5.3 / D5.4 | 专家释放按会话收敛、ZIP/zstd/分享响应解压上限与限流 | 架构 owner | WP-08/11（按切片） | CLOSED（2026-12-28：r1-expert-release-scope / r1-decompress-limits） |
| D5.6 | 角色解析 fail-closed、quick handler 拒写、source-reader/page-builder 自动监控与启动预检 | 架构 owner | WP-08/11 | CLOSED（2026-12-28：r1-role-failclosed） |
| D6 | 受支持 Node + 真实 DSH + 真实 LLM 验收 | 架构 owner | G6 | PARTIAL（DSH 内置 Node v24.22.3 113/113·4378 断言通过；真实 DSH 0.4.0-rc.1 GUI 验收已通过；真实 LLM 全链按 09 方案由用户代测，未自动写正式工作区） |

> **D1 残余风险（DSH 0.4.0-rc.1 诚实记录）**：精确 Fetch 路由 `ConnectionFetchRoute.fetch(request)` 只收 Request，不传 peer/session；`PeerScope` 也无 session 维度，且 owner 凭证不区分会话。因此插件把 `body.sessionId` 只当“存活会话选择器”（未经会话绑定的请求不存在/伪造 cwd 仍拒绝），Host 适配器可预留 `hostBoundSessionId` 但当前 Host 不提供。已删除请求头/`request.sessionId` 回退；`sessions.get` 后严格校验 header.id；`workingDirectory.get(session)` 优先于 header.cwd，`host(session)` 非空（远程执行主机）直接拒绝；跨会话隔离只有 DSH 上游提供 per-request session 绑定或 session-scoped 入口才能彻底关闭。
