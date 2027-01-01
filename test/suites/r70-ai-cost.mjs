// r70：模型感知估算 + DSH 模型/余额/会话用量适配（不依赖真实网络）。
import {
  PRICE_PROFILES,
  PRICE_SOURCE,
  costFromUsage,
  estimateSources,
  resolvePriceProfile,
} from '../../src/application/sources/index.mjs'
import {
  accountBalanceInfo,
  inspectDshInfo,
  modelCatalogInfo,
  sessionModelInfo,
  usageFromSession,
  usageTreeFromSessions,
} from '../../src/infrastructure/host/index.mjs'

function fakeSession(id, { parent = null, model = 'deepseek-v4.1-flash', usage = [], headerModel = model, provider = 'deepseek', times = null } = {}) {
  const events = () => usage.map((u, i) => ({
    type: 'assistant/message',
    seq: i + 1,
    time: times?.[i] ?? 1000 + i,
    data: { usage: u, message: { source: { provider, model: headerModel } } },
  }))
  return {
    id,
    header: { id, parentSession: parent },
    events: events(),
    requestHeader: () => ({ config: { provider, model: headerModel, reasoningEffort: 'max' } }),
    requestContext: () => ({ provider, model: headerModel, contextWindow: 1_000_000 }),
    snapshotEvents: events,
  }
}
const PEAK_TIME = Date.UTC(2026, 11, 23, 2, 0, 0)   // 周三 10:00 北京时间
const OFFPEAK_TIME = Date.UTC(2026, 11, 23, 4, 0, 0) // 周三 12:00 北京时间

export const suite = {
  name: 'r70/模型感知成本（价目 · 缓存/loop · DSH 模型/余额/会话用量）',
  layer: 'panel',
  kind: 'new',
  batch: 'R70',
  async run(t) {
    t.ok(PRICE_PROFILES['deepseek-v4-pro'], 'v4-pro 价目存在')
    const v4 = resolvePriceProfile({ model: 'deepseek-v4-pro' })
    t.eq(v4.priceKnown, true, 'v4-pro 命中已知价目')
    t.eq(v4.miss, [4.5, 9.0], 'v4-pro 输入价 4.5/9.0 元（空闲/高峰）')
    t.eq(v4.out, [13.5, 27.0], 'v4-pro 输出价 13.5/27.0 元')
    t.eq(v4.hit, [0.15, 0.30], 'v4-pro 缓存命中价 0.15/0.30 元')
    t.eq(v4.source, PRICE_SOURCE.url, 'v4-pro 价目带官方来源')
    t.eq(PRICE_SOURCE.verifiedAt, '2026-12-28', '价目快照带核对日期')
    const official = resolvePriceProfile({ model: 'deepseek-flash', provider: 'deepseek-official' })
    t.eq(official.miss, [1, 2], 'flash 输入价 1/2 元')
    t.eq(official.out, [4, 8], 'flash 输出价 4/8 元')
    t.eq(official.hit, [0.02, 0.04], 'flash 缓存命中价 0.02/0.04 元')
    t.eq(official.routeMatched, true, '官方 provider 命中官方路由价')
    const relay = resolvePriceProfile({ model: 'deepseek-v4.1-flash', provider: 'tz' })
    t.eq(relay.priceKnown, true, 'V4.1 Flash 别名有官方列表价')
    t.eq(relay.modelLabel, 'deepseek-flash', 'V4.1 Flash 映射到官方当前模型名')
    t.eq(relay.officialListPrice, true, '别名价目标明是官方列表价')
    t.eq(relay.routeMatched, false, '第三方中转不伪装成官方直连路由')
    const unknown = resolvePriceProfile({ model: 'some-future-model', provider: 'deepseek-official' })
    t.eq(unknown.priceKnown, false, '未知模型不假装知道价格')
    t.eq(unknown.routeMatched, true, '未知模型仍如实保留官方 provider 路由标记')
    t.eq(costFromUsage({ usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 }, profile: unknown }).cost, null, '未知模型费用返回 null（显示未知价格）')

    const haiku = resolvePriceProfile({ model: '[官] Claude-Haiku-5.5', provider: 'tz' })
    t.eq(haiku.priceKnown, true, '市场模型名归一化识别 Claude Haiku 5.5')
    t.eq(haiku.modelLabel, 'claude-haiku-5-5', 'Claude 模型映射到规范键')
    t.eq(haiku.currency, 'USD', 'Claude 价目为 USD')
    t.eq(haiku.miss, [0.10, 0.10], 'Haiku 5.5 输入 0.10 USD')
    t.eq(haiku.out, [0.50, 0.50], 'Haiku 5.5 输出 0.50 USD')
    t.eq(haiku.hit, [0.01, 0.01], 'Haiku 5.5 缓存命中 0.01 USD')
    const mini = resolvePriceProfile({ model: 'openai/gpt-5.4-mini' })
    t.eq(mini.priceKnown, true, '带 provider 前缀的 GPT 模型名可识别')
    t.eq(mini.miss, [0.375, 0.375], 'gpt-5.4-mini 输入 0.375 USD')
    t.eq(mini.out, [2.25, 2.25], 'gpt-5.4-mini 输出 2.25 USD')
    t.eq(mini.hit, [0.0375, 0.0375], 'gpt-5.4-mini 缓存命中 0.0375 USD')
    const glm = resolvePriceProfile({ model: 'glm-5.3-flash' })
    t.eq(glm.priceKnown, true, 'GLM-5.3-Flash 可识别')
    t.eq(glm.currency, 'CNY', 'GLM 价目为 CNY')
    t.eq(glm.miss, [0.8, 0.8], 'GLM-5.3-Flash 输入 0.8 元')
    t.eq(glm.out, [2.8, 2.8], 'GLM-5.3-Flash 输出 2.8 元')
    t.eq(resolvePriceProfile({ model: 'mimo-v2.6-pro', provider: 'tz' }).priceKnown, false, '未收录模型（MiMo）保持未知价目')

    const usageCost = costFromUsage({
      usage: { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0 },
      profile: v4,
    })
    t.eq(usageCost.cost, 18.0, 'v4-pro 1M 输入 + 1M 输出 = 18.0 元（空闲）')
    const usagePeak = costFromUsage({
      usage: { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0 },
      profile: v4, tier: 'peak',
    })
    t.eq(usagePeak.cost, 36.0, 'v4-pro 同量高峰 36.0 元')
    const cached = costFromUsage({
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 },
      profile: v4,
    })
    t.eq(cached.cost, 0.15, 'cache read 按 hit 价')

    const custom = resolvePriceProfile({ model: 'custom-model', prices: { miss: [2, 4], out: [8, 16] } })
    t.eq(custom.priceKnown, true, '调用方自定义价目可用')
    t.eq(custom.hit, [2, 4], '自定义价目缺省 hit 时按 miss 计，不把缓存误算成 0')
    const customCache = costFromUsage({ usage: { cacheReadTokens: 1_000_000 }, profile: custom })
    t.eq(customCache.cost, 2, '自定义价目 cacheRead 1M 按 miss 价 2 元')
    const badPrices = resolvePriceProfile({ model: 'custom-model', prices: { miss: [2], out: [8, 16] } })
    t.eq(badPrices.priceKnown, true, '单值价目会同时用于空闲/高峰')
    t.eq(badPrices.miss, [2, 2], '单值 miss 显式复制到高峰')
    const invalidPrices = resolvePriceProfile({ model: 'custom-model', prices: { miss: [-1, 4], out: [8, 16] } })
    t.eq(invalidPrices.priceKnown, false, '负价自定义价目被拒绝')
    const upperTier = costFromUsage({ usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 }, profile: v4, tier: 'PEAK' })
    t.eq(upperTier.tier, 'offpeak', '非法 tier 归一化为 offpeak')
    t.eq(upperTier.cost, 18.0, '非法 tier 不会误用高峰价')

    const base = estimateSources({ files: [], urls: [], model: 'deepseek-v4-pro', cacheHitRate: 0.5 })
    t.eq(base.cost.priceKnown, true, '估算带 priceKnown')
    const baseNoModel = estimateSources({ files: [], urls: [] })
    t.eq(baseNoModel.cost.priceKnown, false, '未指定模型时价目未知，不假定 Flash')
    t.eq(baseNoModel.cost.offpeak, null, '未知价格的 offpeak 为 null（UI 显示未知价格）')
    const baseUnknown = estimateSources({ files: [], urls: [], model: 'some-future-model', provider: 'tz' })
    t.eq(baseUnknown.cost.priceKnown, false, '未知模型估算 priceKnown=false')
    t.eq(baseUnknown.cost.peak, null, '未知模型估算 peak=null')

    const session = fakeSession('sess-root', {
      model: 'deepseek-v4.1-flash',
      usage: [
        { inputTokens: 100, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 10, reasoningTokens: 5 },
        { inputTokens: 50, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      ],
    })
    const child = fakeSession('sess-child', {
      parent: 'sess-root',
      model: 'deepseek-v4.1-flash',
      usage: [{ inputTokens: 10, outputTokens: 1 }],
    })
    const unrelated = fakeSession('sess-other', { usage: [{ inputTokens: 999, outputTokens: 999 }] })
    const info = sessionModelInfo(session)
    t.eq(info.provider, 'deepseek', 'session model provider')
    t.eq(info.model, 'deepseek-v4.1-flash', 'session model 来自 requestHeader')
    t.eq(info.reasoningEffort, 'max', 'reasoning effort 来自 requestHeader')
    t.eq(info.contextWindow, 1_000_000, 'contextWindow 来自 requestContext')

    const per = usageFromSession(session)
    t.eq(per.events.length, 2, 'usageFromSession 只聚合 assistant/message usage')
    t.eq(per.totals.input, 150, 'usage input 汇总')
    t.eq(per.totals.output, 22, 'usage output 汇总')
    t.eq(per.totals.cacheRead, 300, 'usage cacheRead 汇总')
    t.eq(per.totals.priceUnknown, 0, 'deepseek-v4.1-flash 已按官方 Flash 价目计费')
    t.eq(Number(per.totals.cost.toFixed(6)), 0.000254, 'usage 汇总精确计入 cacheWrite@miss、缓存命中与 output（不重复累加 reasoning）')
    t.eq(per.events[0].cost, 0.000196, '事件 1：100 uncached + 10 cacheWrite @miss + 300 cacheRead @hit + 20 output = 0.000196 元')
    t.eq(per.events[1].cost, 0.000058, '事件 2：50 uncached + 2 output = 0.000058 元')
    t.eq(per.events[0].tier, 'offpeak', '无时区问题的事件时间 1000ms（北京 08:00）判为空闲')
    t.eq(per.events[0].tierBasis, 'event-time', '事件标注峰谷依据')
    t.eq(per.events[0].officialListPrice, true, '事件标明按官方列表价')
    t.eq(per.events[0].model, 'deepseek-v4.1-flash', '事件保留实际模型 ID')
    t.eq(per.events[0].pricingModel, 'deepseek-flash', '事件价目模型标为官方 deepseek-flash')

    const relaySession = fakeSession('sess-relay', { provider: 'tz', headerModel: 'deepseek-v4.1-flash', model: 'deepseek-v4.1-flash', usage: [{ inputTokens: 1_000_000, outputTokens: 1_000_000 }] })
    const relayUsage = usageFromSession(relaySession)
    t.eq(relayUsage.events[0].cost, 5.0, 'tz 中转的 V4.1 Flash 按官方空闲列表价算 5 元')
    t.eq(relayUsage.events[0].routeMatched, false, '中转事件标明 routeMatched=false')
    const peakSession = fakeSession('sess-peak', { model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000, outputTokens: 1_000_000 }], times: [PEAK_TIME] })
    const peakUsage = usageFromSession(peakSession)
    t.eq(peakUsage.events[0].tier, 'peak', '事件时间落在工作日高峰窗 → peak')
    t.eq(peakUsage.events[0].cost, 10.0, 'Flash 1M+1M 高峰 = 10 元')
    const offpeakSession = fakeSession('sess-offpeak', { model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000, outputTokens: 1_000_000 }], times: [OFFPEAK_TIME] })
    const offpeakUsage = usageFromSession(offpeakSession)
    t.eq(offpeakUsage.events[0].tier, 'offpeak', '事件时间落在午休 → offpeak')
    t.eq(offpeakUsage.events[0].cost, 5.0, 'Flash 1M+1M 空闲 = 5 元')
    const forced = usageFromSession(peakSession, { tier: 'offpeak' })
    t.eq(forced.events[0].tier, 'offpeak', '显式 tier 可覆盖自动峰谷判定')
    const badTier = usageFromSession(peakSession, { tier: 'PEAK' })
    t.eq(badTier.events[0].tier, 'offpeak', 'usageFromSession 的非法 tier 归一化为 offpeak')
    t.eq(badTier.events[0].cost, 5.0, 'usageFromSession 非法 tier 不误用高峰价')
    const holiday2027 = Date.UTC(2027, 0, 1, 2, 0, 0) // 2027-01-01 周五 10:00 北京（元旦）
    const holidaySession = fakeSession('sess-2027-holiday', { model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000 }], times: [holiday2027] })
    t.eq(usageFromSession(holidaySession).events[0].tier, 'offpeak', '2027 元旦按官方假日空闲计费')
    const work2027 = Date.UTC(2027, 0, 4, 2, 0, 0) // 2027-01-04 周一 10:00 北京
    const workSession = fakeSession('sess-2027-work', { model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000 }], times: [work2027] })
    t.eq(usageFromSession(workSession).events[0].tier, 'peak', '2027 普通工作日 10:00 判为高峰')
    const noTime = fakeSession('sess-notime', { model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000 }], times: [0] })
    const noTimeUsage = usageFromSession(noTime)
    t.eq(noTimeUsage.events[0].priceKnown, false, '缺事件时间时不谎称费用已知')
    t.eq(noTimeUsage.events[0].tierBasis, 'missing-time-fallback', '缺事件时间标注 fallback 依据')
    t.eq(noTimeUsage.totals.priceUnknown, 1, '缺时间事件计入 priceUnknown')
    const forkChild = fakeSession('sess-fork', { parent: 'sess-root', model: 'deepseek-flash', headerModel: 'deepseek-flash', usage: [{ inputTokens: 1_000_000 }, { inputTokens: 10 }] })
    forkChild.ownEvents = () => forkChild.events.slice(1) // snapshot 含继承前缀，own 只有自己新增的事件
    const forkTree = usageTreeFromSessions([session, forkChild], 'sess-root')
    t.eq(forkTree.totals.events, 3, 'fork 子会话只计 ownEvents，不重复计继承前缀')
    t.eq(forkTree.totals.input, 160, 'fork 树 input 不双计继承 usage')
    const tree = usageTreeFromSessions([session, child, unrelated], 'sess-root')
    t.eq(tree.sessions.length, 2, '只选 root 和其子会话')
    t.eq(tree.totals.events, 3, '父子会话 usage 合并')
    t.eq(tree.totals.input, 160, '父子会话 input 合并')

    const catalog = await modelCatalogInfo({
      catalog: async () => ({
        default: { provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        routableProviders: ['deepseek'],
        groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-v4.1-flash', name: 'Flash' }] }],
        failures: [],
      }),
    })
    t.eq(catalog.ok, true, '模型目录可读')
    t.eq(catalog.groups[0].models[0].id, 'deepseek-v4.1-flash', '目录模型保留')

    const balance = await accountBalanceInfo({
      getBalance: async (meta) => ({ wallets: [{ kind: 'recharge', currency: 'CNY', amount: 12.5 }], meta }),
    }, { version: '2.2.0', locale: 'zh-CN', timezoneOffsetSeconds: 28800 })
    t.eq(balance.ok, true, '余额查询成功')
    t.eq(balance.currency, 'CNY', '余额币种')
    t.eq(balance.balance, 12.5, '余额数值')
    const signedOut = await accountBalanceInfo({ getBalance: async () => null })
    t.eq(signedOut.ok, false, '未登录返回不可用')
    t.eq(signedOut.balance, null, '未登录不伪造余额 0')
    const failed = await accountBalanceInfo({ getBalance: async () => { throw new Error('network') } })
    t.eq(failed.ok, false, '余额异常不抛到面板')
    t.includes(failed.error, 'network', '余额异常原因保留')
    const noService = await accountBalanceInfo(null)
    t.eq(noService.ok, false, '服务缺失 fail-open')

    const inspected = await inspectDshInfo({
      session,
      sessions: [session, child],
      modelController: { catalog: async () => ({ groups: [], default: null, routableProviders: [] }) },
      deepseekAccount: { getBalance: async () => ({ wallets: [{ currency: 'CNY', amount: 8 }] }) },
      client: { version: '2.2.0', locale: 'zh-CN', timezoneOffsetSeconds: 28800 },
    })
    t.eq(inspected.available.catalog, true, 'inspect 可用目录')
    t.eq(inspected.available.balance, true, 'inspect 可用余额')
    t.eq(inspected.model.model, 'deepseek-v4.1-flash', 'inspect 当前模型')
  },
}
