// 只读 DSH Host 信息适配（2026-12-24）。
//
// 目的：面板 Host 在提交清单/结束时能读取当前模型、上下文、余额和本会话树用量，
// 不让 agent 为了查账单额外开一轮。所有调用都 fail-open：服务缺失/未登录/网络失败只返回
// unavailable，不伪造数值，不阻断任务。

import { costFromUsage, resolvePriceProfile } from '../../domain/sources/index.mjs'
import { isPeak } from '../../domain/workflows/index.mjs'

function safeCall(fn, fallback = null) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

async function safeAsync(fn, fallback = null) {
  try {
    return await fn()
  } catch {
    return fallback
  }
}

/** 从 live Session 的 requestHeader/requestContext 读取实际模型与上下文窗口。 */
export function sessionModelInfo(session = null, tokenMeter = null) {
  const header = safeCall(() => session?.requestHeader?.(), null)
  const context = safeCall(() => session?.requestContext?.(), null)
  const cfg = header?.config ?? {}
  const pressure = safeCall(() => tokenMeter?.contextPressure?.(session), null)
  const provider = cfg.provider ?? context?.provider ?? null
  const model = cfg.model ?? context?.model ?? null
  const reasoningEffort = cfg.reasoningEffort ?? null
  const contextWindow = Number(context?.contextWindow ?? pressure?.contextWindow ?? cfg.contextWindow ?? 0) || null
  return {
    provider,
    model,
    reasoningEffort,
    contextWindow,
    pressureTokens: pressure?.pressureTokens ?? null,
    sessionId: session?.id ?? null,
  }
}

/** DSH 当前可用模型目录（只读）。 */
export async function modelCatalogInfo(modelController = null) {
  if (!modelController || typeof modelController.catalog !== 'function') {
    return { ok: false, error: 'modelController.catalog unavailable', groups: [], default: null }
  }
  const catalog = await safeAsync(() => modelController.catalog(), null)
  if (!catalog || typeof catalog !== 'object') {
    return { ok: false, error: 'model catalog failed', groups: [], default: null }
  }
  return {
    ok: true,
    default: catalog.default ?? null,
    routableProviders: catalog.routableProviders ?? [],
    groups: Array.isArray(catalog.groups) ? catalog.groups : [],
    failures: Array.isArray(catalog.failures) ? catalog.failures : [],
  }
}

function normalizeBalanceResult(result) {
  if (result == null) return null
  const source = result.balance ?? result
  const wallets = Array.isArray(source?.wallets)
    ? source.wallets
    : Array.isArray(source?.value)
      ? source.value
      : Array.isArray(source)
        ? source
        : []
  const main = wallets.find((w) => w && (w.kind === 'recharge' || w.kind === 'balance' || w.type === 'balance')) ?? wallets[0] ?? null
  return {
    raw: result,
    currency: main?.currency ?? source?.currency ?? null,
    balance: main?.amount ?? main?.balance ?? source?.amount ?? source?.balance ?? null,
    wallets,
  }
}

/**
 * 查询 DeepSeek 账户余额。`client` 是 AccountClientMetadata：
 * { version, locale, timezoneOffsetSeconds }。未登录返回 null；不能用默认 0 伪装。
 */
export async function accountBalanceInfo(deepseekAccount = null, client = {}) {
  if (!deepseekAccount || typeof deepseekAccount.getBalance !== 'function') {
    return { ok: false, available: false, error: 'deepseekAccount.getBalance unavailable', balance: null }
  }
  const meta = {
    version: String(client.version ?? '2.2.1'),
    locale: String(client.locale ?? 'zh-CN'),
    timezoneOffsetSeconds: Number.isFinite(Number(client.timezoneOffsetSeconds)) ? Number(client.timezoneOffsetSeconds) : -new Date().getTimezoneOffset() * 60,
  }
  try {
    const result = await deepseekAccount.getBalance(meta)
    if (result == null) return { ok: false, available: false, error: 'signed out or no balance', balance: null }
    const normalized = normalizeBalanceResult(result)
    return { ok: true, available: true, ...normalized, error: null }
  } catch (error) {
    return { ok: false, available: false, error: String(error?.message ?? error), balance: null }
  }
}

function eventsOf(session) {
  // fork 子会话的 snapshotEvents 含继承前缀；ownEvents 才是它自己新增的事件。
  // 先取 ownEvents，避免父子会话树把继承的 usage 重复计入。
  return safeCall(() => session?.ownEvents?.(), null)
    ?? safeCall(() => session?.snapshotEvents?.(), null)
    ?? safeCall(() => session?.events ?? null, null)
    ?? []
}

/**
 * 从 Session 事件汇总 assistant/message usage。
 * 用 `sessionId:seq` 作为 messageId，避免依赖 DSH 是否在事件里带 messageId。
 */
export function usageFromSession(session, { profile = null, tier = null, runId = null, taskId = null, rootSessionId = null, role = null } = {}) {
  const sessionId = session?.id ?? null
  const modelInfo = sessionModelInfo(session)
  const resolved = profile ? resolvePriceProfile({ model: profile.model ?? modelInfo.model ?? '', provider: profile.provider ?? modelInfo.provider ?? null, prices: profile.prices ?? null }) : null
  const explicitTier = tier != null && String(tier).trim() !== ''
  const normalizedTier = tier === 'peak' ? 'peak' : 'offpeak'
  const events = []
  for (const event of eventsOf(session)) {
    if (event?.type !== 'assistant/message') continue
    const usage = event.data?.usage
    if (!usage) continue
    const source = event.data?.message?.source ?? {}
    const provider = source.provider ?? modelInfo.provider ?? null
    const model = source.model ?? modelInfo.model ?? 'unknown'
    const eventTime = Number(event.time)
    const hasTime = Number.isFinite(eventTime) && eventTime > 0
    const eventTier = explicitTier
      ? normalizedTier
      : (hasTime ? (isPeak(eventTime) ? 'peak' : 'offpeak') : 'offpeak')
    const tierBasis = explicitTier ? 'explicit' : hasTime ? 'event-time' : 'missing-time-fallback'
    const eventProfile = resolved ?? resolvePriceProfile({ model, provider })
    const cost = costFromUsage({ usage, profile: eventProfile, tier: eventTier })
    events.push({
      runId,
      taskId,
      sessionId,
      parentSessionId: session?.header?.parentSession ?? null,
      rootSessionId: rootSessionId ?? session?.header?.rootSessionId ?? null,
      role,
      messageId: `${sessionId}:${event.seq}`,
      provider,
      model,
      pricingModel: cost.model,
      reasoningEffort: modelInfo.reasoningEffort ?? null,
      usage: {
        inputTokens: Number(usage.inputTokens ?? 0),
        outputTokens: Number(usage.outputTokens ?? 0),
        cacheReadTokens: Number(usage.cacheReadTokens ?? 0),
        cacheWriteTokens: Number(usage.cacheWriteTokens ?? 0),
        reasoningTokens: Number(usage.reasoningTokens ?? 0),
      },
      tier: eventTier,
      tierBasis,
      pricingTimeKnown: hasTime || explicitTier,
      cost: cost.cost,
      currency: cost.currency,
      priceVersion: cost.basis,
      priceKnown: cost.priceKnown && (hasTime || explicitTier),
      officialListPrice: cost.officialListPrice,
      routeMatched: cost.routeMatched,
      priceSource: cost.priceSource,
      verifiedAt: cost.verifiedAt,
      seq: event.seq,
      time: event.time ?? null,
    })
  }
  const totals = events.reduce((acc, item) => {
    acc.events += 1
    acc.input += item.usage.inputTokens
    acc.output += item.usage.outputTokens
    acc.cacheRead += item.usage.cacheReadTokens
    acc.cacheWrite += item.usage.cacheWriteTokens
    acc.reasoning += item.usage.reasoningTokens
    acc.cost += Number(item.cost ?? 0)
    if (!item.priceKnown) acc.priceUnknown += 1
    return acc
  }, { events: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, priceUnknown: 0 })
  return { sessionId, modelInfo, events, totals }
}

/** 汇总 root 会话及其 parentSession 链上所有 live 子会话的 usage。 */
export function usageTreeFromSessions(sessions, rootSessionId, opts = {}) {
  const list = Array.isArray(sessions) ? sessions : Array.from(sessions ?? [])
  const byId = new Map(list.map((s) => [String(s?.header?.id ?? s?.id ?? ''), s]))
  const rootId = String(rootSessionId ?? '')
  const selected = []
  for (const session of list) {
    const id = String(session?.header?.id ?? session?.id ?? '')
    if (!id) continue
    let cur = session
    let parent = session?.header?.parentSession ?? null
    let belongs = id === rootId || parent === rootId
    let guard = 0
    while (!belongs && parent && guard < 100) {
      belongs = String(parent) === rootId
      cur = byId.get(String(parent))
      parent = cur?.header?.parentSession ?? null
      guard += 1
    }
    if (belongs) selected.push(session)
  }
  const perSession = selected.map((s) => usageFromSession(s, { ...opts, rootSessionId: rootId }))
  const totals = perSession.reduce((acc, part) => {
    for (const key of ['events', 'input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'cost', 'priceUnknown']) {
      acc[key] += Number(part.totals[key] ?? 0)
    }
    return acc
  }, { events: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, cost: 0, priceUnknown: 0 })
  return { rootSessionId: rootId, sessions: perSession, totals }
}

/** 面板一次拉齐：当前模型/上下文 + 模型目录 + 余额（余额绝不自动用 0 代替）。 */
export async function inspectDshInfo({
  session = null,
  sessions = [],
  modelController = null,
  deepseekAccount = null,
  tokenMeter = null,
  client = {},
} = {}) {
  const model = sessionModelInfo(session ?? sessions.find((s) => s?.header?.id), tokenMeter)
  const [catalog, balance] = await Promise.all([
    modelCatalogInfo(modelController),
    accountBalanceInfo(deepseekAccount, client),
  ])
  return {
    ok: true,
    available: { catalog: catalog.ok, balance: balance.ok, sessionModel: Boolean(model.model) },
    model,
    catalog,
    balance,
  }
}
