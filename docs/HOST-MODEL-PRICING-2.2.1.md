# 宿主模型路由与官方价目（2.2.1）

> 面向维护者。核对环境：DSH Desktop `0.3.0-rc.5`（安装包内的 `@deepseek-ai/dsh-*` 同为 `0.3.0-rc.5`），快照日期 2026-12-28。本文只记录已经在该安装包里读到的接口，不把推测当能力。

## 1. 父会话、子会话和默认模型是三个不同的入口

| 目标 | DSH 0.3.0-rc.5 的真实入口 | 说明 |
|---|---|---|
| 当前/父会话 | `Agent.model.select({ provider, model, reasoningEffort? })` | `dsh-agent/src/model-selection.ts` 的 `AgentModel.select()` 写入持久 `model/selection` 事件；下一次模型步骤使用（已准备好的当前步骤不变）。**select 不做可用性校验，调用方负责**。插件 Host 通过 `ctx.agents.get(sessionId)` 可以取得活 `Agent`。 |
| 新建子会话 | `ctx.subagents.startActivation({ provider:'spawn', label, parent, prompt:[{type:'text',text}], signal, delivery:'parent', agentOptions? })` | `signal` 是必需字段。`agentOptions:{ provider, model, reasoningEffort? }` 见 `dsh-subagent/src/types.ts`；`spawn`/`fork` 声明 `capabilities.agentOptions=true`；`resolveChildAgentOptions()` 把覆盖项合在父路由之上；换路由且未给 effort 会清掉父会话 effort。 |
| 已有本地子会话 | `ctx.subagents.selectModel(childId, selection, authority, signal)` | 仅 local continuable child；`authority` 是 `{kind:'user'}` 或精确活祖先 Agent；管理端校验并持久化选择。 |
| 仅默认值 | `ctx.agentDefaultModel.saveSelection({ provider, model, reasoningEffort? })` | 只改默认选择；**没有记录 model/selection 或请求的空白会话会跟随默认值变化**，已有记录的会话不会切换。`saveSelection()` 自身不校验目录/凭据，且缺 `configEditor`/`fiber.entry` 时静默返回。`modelController.catalog()` 只读目录。 |

### 父会话结论

- **能**：DSH 的 Host API 可以给当前父会话指定模型，入口是活 Agent 的 `agent.model.select(...)`。
- 插件 2.2.1 的 `modelSelect` 面板动作仍然只调用 `agentDefaultModel.saveSelection(...)`，**没有**改成父会话切换；对外语义保持“保存默认选择”。客户端不再把它显示成当前会话模型。
- `modelSelect` 在目录读取失败/无 groups 时 fail-closed；保存后会 `currentSelection()` 读回确认 provider/model 一致，若宿主缺配置编辑器导致 `saveSelection` 静默 no-op，返回错误而不是“已保存”。
- 若以后要让面板切换父会话：先做 `llm.isModelInCatalog(provider, model)` 的目录校验（`resolveCallConfig` 只验路由/effort，不拦目录外模型），再做 `await llm.resolveCallConfig(selection)`，最后把原始 selection 传给 `agent.model.select(selection)`。不能把默认值保存冒充会话切换；DSH GUI 还会同时保存默认值，插件若需要应显式照做。

### 子会话结论

- **能**：`spawn`/`fork` 子代理支持逐次 `agentOptions` 覆盖；`dsh-subagent/src/manager.ts` 仅在显式给出 provider/model/effort 时调用 `llm.resolveCallConfig()` 校验，完整初始路由由 `requireInitialModel()` 强制。
- 模型侧工具 `subagent` 还受 Host 设置 `subagentModelSelection`（`enabled` / `allowedModels` / `defaultModel`）约束，相关逻辑在 `dsh-tool-subagent/src/model-selection.ts`。直接由插件 Host 调用 `startActivation` 不会走这层工具参数白名单，因此插件应自行限制可选路由。
- 本次核对发现并修复了插件真机缺陷：`wb_expert_start` 的 7 处 `startActivation` 原先漏传 DSH rc.5 必需的 `signal`，会在创建子代理前抛错。现统一传 `exec.signal`（测试桩无 signal 时才用一次性未中止 `AbortSignal`）；r58 新增透传断言。
- 插件 2.2.1 的专家启动仍没有传 `agentOptions`，所以修复 signal 后默认继承父会话路由；本次未把模型选择 UI 扩展到专家角色。

参考源码（安装包路径，非插件包内容）：
- `@deepseek-ai/dsh-agent/src/model-selection.ts`、`src/types.ts`、`src/runtime-types.ts`
- `@deepseek-ai/dsh-subagent/src/types.ts`、`src/child-agent.ts`、`src/manager.ts`、`src/index.ts`
- `@deepseek-ai/dsh-subagent-spawn-in-process/src/index.ts`
- `@deepseek-ai/dsh-tool-subagent/src/model-selection.ts`、`src/model-selection-settings.ts`
- `@deepseek-ai/dsh-agent-default-model/src/index.ts`
- `@deepseek-ai/dsh-api-settings-controller/src/models.ts`、`src/types.ts`

## 2. 官方 API 价目（人民币 / 1M tokens）

来源：[DeepSeek API Docs · 模型 & 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)（2026-12-28 核对）。

| 官方模型名 | 对应模型版本 | 缓存命中（空闲/高峰） | 输入未命中（空闲/高峰） | 输出（空闲/高峰） |
|---|---|---:|---:|---:|
| `deepseek-flash` | DeepSeek-V4.1-Flash-1214 | 0.02 / 0.04 | 1 / 2 | 4 / 8 |
| `deepseek-v4-pro` | DeepSeek-V4-Pro-0813 | 0.15 / 0.30 | 4.5 / 9.0 | 13.5 / 27.0 |

- 官方文档注明 `deepseek-flash` 由 V4.1-Flash-1214 提供服务；旧名 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 仍按 Flash 价计费。`deepseek-v4.1-flash` 是配置里常见的版本别名，插件将其映射到 `deepseek-flash` 官方表；实际接口模型名仍以官方文档的 `deepseek-flash` 为准。
- 高峰：北京时间周一至周五 09:00–12:00、14:00–18:00（中国法定节假日除外）；其余为空闲。空闲价是高峰价的一半。历史事件按事件 `time` 自动判定 peak/offpeak；调用方显式传 `tier`（仅接受 `peak`/`offpeak`，其他值归一为空闲）可覆盖；缺 `time` 的事件归为空闲 fallback，但 `priceKnown` 标为 false 并计入 `priceUnknown`。
- 节假日表覆盖 2025–2027（2027 依据国办发明电〔2026〕10 号）；超出年份时周末仍正确，但节假日工作日无法识别。
- 清单价格预览由面板 Host 注入当前会话的 `model`/`provider`（`sessionModelInfo`/`agent.model.current()`）；`estimateSources` 把两者传给价目解析，成本结果带 `model`（计费模型名）、`requestedModel`（实际模型）、`provider`、`routeMatched` 与 `officialListPrice`。第三方中转显示官方列表价估算提示，余额预警只在官方路由且价目已知时触发。
- 计费公式与 DSH `TokenUsage` 一致：`inputTokens` 为非缓存输入，`cacheReadTokens` 按命中价，`cacheWriteTokens` 按未命中价；`reasoningTokens` 已包含在 `outputTokens` 中，不重复相加。
- DSH 的 `modelController.catalog()` 只提供 id/name/description/reasoning/badge，没有货币价格字段；`token-meter` 的 `route-pricing` 是图像 token 估算，不是账单价格。所以插件内置价目表是必要的，不能从 DSH 目录读出价格。

### 路由与诚实边界

- provider id 交集为 `deepseek` / `deepseek-official` / `deepseek-account` 时：`routeMatched: true`。**这是 ID 匹配，不是端点/账户级证明**；若第三方自定义 provider 冒充同名 id，需要宿主 provider 元数据才能识别。
- 面板 scan 预览优先用 `agent.model.current()` 的完整路由对（已切换但尚未发下一次请求时 `requestHeader` 还是旧模型），只有缺失时才整对回退到 `sessionModelInfo`；不会把一个来源的 model 和另一个来源的 provider 拼接。
- 第三方中转（例如当前配置的 `tz`）使用同一模型名时：`officialListPrice: true` 且 `routeMatched: false`，价格是官方列表价估算，**不等于中转站实际扣费**。
- 未知模型：`priceKnown: false`，不会伪装成官方已知价；估算仍保留 fallback 数值供兼容，但调用方必须看 `priceKnown`。
- `prices` 调用方覆盖优先于内置表，`officialListPrice: false`；`miss`/`out` 为 `[空闲, 高峰]` 或单值（单值显式复制到两档），缺 `hit` 时按 `miss` 计缓存命中（不误算为 0）；负值/畸形数组会令 `priceKnown:false` 且 `basis:'invalid-caller-prices'`。
- 价格配置与纯函数实现在 `src/domain/sources/pricing.mjs`（`PRICE_PROFILES` / `PRICE_SOURCE` / `PRICE_MODEL_ALIASES` / `resolvePriceProfile` / `costFromUsage`），`src/application/sources/estimate.mjs` 仅 re-export 并实现 `estimateSources`；`src/infrastructure/host/dsh-info.mjs` 实现 `usageFromSession`，优先用 `ownEvents()` 避免 fork 继承前缀重复计费。