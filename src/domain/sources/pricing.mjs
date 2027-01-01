// 官方 API 价目、模型别名与 usage 金额计算（纯函数，无 IO）。
// 价目快照：2026-12-28 核对；数据来源与峰谷规则见 docs/HOST-MODEL-PRICING-2.2.1.md。

export const DEFAULT_INPUT_FACTOR = 2.2

export const DEFAULT_OUTPUT_FACTOR = 0.6

/**
 * DeepSeek API 官方价目快照（2026-12-28 核对）。
 * 单位：人民币元 / 1M tokens，数组为 [空闲时段, 高峰时段]。
 * 官方文档明确：deepseek-flash 由 DeepSeek-V4.1-Flash-1214 提供服务；
 * deepseek-v4-pro 对应 DeepSeek-V4-Pro-0813。旧名 deepseek-v4-flash /
 * deepseek-v4-flash-vision-exp 也按 Flash 价计费。
 */
export const PRICE_SOURCE = Object.freeze({
  url: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing',
  verifiedAt: '2026-12-28',
  currency: 'CNY',
  unit: '1M tokens',
  peakRule: '北京时间周一至周五 09:00-12:00、14:00-18:00（中国法定节假日除外）为高峰；其余为空闲。空闲价是高峰价的一半。',
})

const OFFICIAL_PROVIDER_IDS = Object.freeze(['deepseek', 'deepseek-official', 'deepseek-account'])

const FLASH_PROFILE = Object.freeze({
  miss: [1, 2], out: [4, 8], hit: [0.02, 0.04], currency: 'CNY',
  modelLabel: 'deepseek-flash', basis: 'official-cny-2026-12-28',
  source: PRICE_SOURCE.url, verifiedAt: PRICE_SOURCE.verifiedAt,
})

const DEFAULT_PRICES = FLASH_PROFILE

const USD = 'USD'
const CNY = 'CNY'
const OPENAI_SOURCE = 'https://developers.openai.com/api/docs/pricing'
const ANTHROPIC_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing'
const BIGMODEL_SOURCE = 'https://docs.bigmodel.cn/cn/guide/start/pricing'
const VDATE = '2026-12-29'

/** 官方/公开价目快照（元/百万 tokens 或 USD/百万 tokens；数组为 [非高峰, 高峰]）。 */
export const PRICE_PROFILES = Object.freeze({
  'deepseek-flash': FLASH_PROFILE,
  'deepseek-v4-pro': Object.freeze({
    miss: [4.5, 9.0], out: [13.5, 27.0], hit: [0.15, 0.30], currency: CNY,
    modelLabel: 'deepseek-v4-pro', basis: 'official-cny-2026-12-28',
    source: PRICE_SOURCE.url, verifiedAt: PRICE_SOURCE.verifiedAt,
  }),
  // Anthropic Claude Haiku 5.5 的基础档（<=100K input tokens；超长/区域/批量另计）。
  'claude-haiku-5-5': Object.freeze({
    miss: [0.10, 0.10], out: [0.50, 0.50], hit: [0.01, 0.01], cacheWrite: [0.125, 0.125],
    currency: USD, modelLabel: 'claude-haiku-5-5', basis: 'official-usd-2026-12-29',
    source: ANTHROPIC_SOURCE, verifiedAt: VDATE,
  }),
  'gpt-5-4-mini': Object.freeze({
    miss: [0.375, 0.375], out: [2.25, 2.25], hit: [0.0375, 0.0375], currency: USD,
    modelLabel: 'gpt-5.4-mini', basis: 'official-usd-2026-12-29', source: OPENAI_SOURCE, verifiedAt: VDATE,
  }),
  'gpt-5-4-nano': Object.freeze({
    miss: [0.10, 0.10], out: [0.625, 0.625], hit: [0.01, 0.01], currency: USD,
    modelLabel: 'gpt-5.4-nano', basis: 'official-usd-2026-12-29', source: OPENAI_SOURCE, verifiedAt: VDATE,
  }),
  'gpt-5-2': Object.freeze({
    miss: [0.875, 0.875], out: [7.00, 7.00], hit: [0.0875, 0.0875], currency: USD,
    modelLabel: 'gpt-5.2', basis: 'official-usd-2026-12-29', source: OPENAI_SOURCE, verifiedAt: VDATE,
  }),
  'gpt-5-1': Object.freeze({
    miss: [0.625, 0.625], out: [5.00, 5.00], hit: [0.0625, 0.0625], currency: USD,
    modelLabel: 'gpt-5.1', basis: 'official-usd-2026-12-29', source: OPENAI_SOURCE, verifiedAt: VDATE,
  }),
  // 智谱 BigModel 官方价格（元/百万 tokens；未核实缓存命中价时缺省按 miss 计，不假设免费）。
  'glm-5-3': Object.freeze({ miss: [8, 8], out: [28, 28], currency: CNY, modelLabel: 'glm-5.3', basis: 'official-cny-2026-12-29', source: BIGMODEL_SOURCE, verifiedAt: VDATE }),
  'glm-5-3-flash': Object.freeze({ miss: [0.8, 0.8], out: [2.8, 2.8], currency: CNY, modelLabel: 'glm-5.3-flash', basis: 'official-cny-2026-12-29', source: BIGMODEL_SOURCE, verifiedAt: VDATE }),
  'glm-5-3-flashx': Object.freeze({ miss: [2, 2], out: [7, 7], currency: CNY, modelLabel: 'glm-5.3-flashx', basis: 'official-cny-2026-12-29', source: BIGMODEL_SOURCE, verifiedAt: VDATE }),
})

/** 模型名归一化后的别名 → PRICE_PROFILES 的规范键。 */
export const PRICE_MODEL_ALIASES = Object.freeze({
  'deepseek-flash': 'deepseek-flash',
  'deepseek-v4-1-flash': 'deepseek-flash',
  'deepseek-v4-1-flash-1214': 'deepseek-flash',
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
  'deepseek-v4-pro': 'deepseek-v4-pro',
  'deepseek-v4-pro-0813': 'deepseek-v4-pro',
  'claude-haiku-5-5': 'claude-haiku-5-5',
  'gpt-5-4-mini': 'gpt-5-4-mini',
  'gpt-5-4-nano': 'gpt-5-4-nano',
  'gpt-5-2': 'gpt-5-2',
  'gpt-5-1': 'gpt-5-1',
  'glm-5-3': 'glm-5-3',
  'glm-5-3-flash': 'glm-5-3-flash',
  'glm-5-3-flashx': 'glm-5-3-flashx',
})

function priceLabel(value) {
  return String(value ?? '').trim().toLowerCase()
}

function normalizeModelId(value) {
  let s = priceLabel(value)
  s = s.replace(/\[[^\]]*\]/g, '').trim()
  if (s.includes('/')) s = s.slice(s.lastIndexOf('/') + 1)
  return s.replace(/[._\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

function canonicalPriceKey(model) {
  const key = normalizeModelId(model)
  if (!key) return ''
  return PRICE_MODEL_ALIASES[key] ?? key
}

/**
 * 解析模型价目；找不到时返回 fallback，但显式标明 priceKnown=false。
 * `provider` 只用于标明这个价目是否就是该路由的官方 API 价：官方 provider 为 true，
 * 第三方中转（如 tz）为 false（仍给出官方列表价作为估算基准，实际扣费以中转站为准）。
 */
function pricePair(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null
  const off = Number(value[0])
  const peak = Number(value[1] ?? value[0])
  if (!Number.isFinite(off) || !Number.isFinite(peak) || off < 0 || peak < 0) return null
  return [off, peak]
}

function normalizeCallerPrices(prices) {
  const miss = pricePair(prices?.miss)
  const out = pricePair(prices?.out)
  if (!miss || !out) return null
  const hit = prices?.hit == null ? miss : pricePair(prices.hit)
  if (!hit) return null
  return { ...prices, miss, out, hit }
}

/**
 * 解析模型价目；找不到时返回 fallback，但显式标明 priceKnown=false。
 * `provider` 只用于标明这个价目是否就是该路由的官方 API 价：官方 provider 为 true，
 * 第三方中转（如 tz）为 false（仍给出官方列表价作为估算基准，实际扣费以中转站为准）。
 * `prices` 覆盖须提供 miss/out（[空闲,高峰] 或单值）；未提供 hit 时以 miss 计缓存读取，避免把缓存误算成 0。
 */
export function resolvePriceProfile({ model = '', provider = null, prices = null, profiles = PRICE_PROFILES } = {}) {
  const providerId = provider == null ? null : priceLabel(provider)
  const routeMatched = providerId === null ? null : OFFICIAL_PROVIDER_IDS.includes(providerId)
  if (prices && typeof prices === 'object') {
    const normalized = normalizeCallerPrices(prices)
    if (normalized) {
      return {
        ...normalized,
        modelLabel: normalized.modelLabel ?? model,
        requestedModel: model,
        provider: providerId,
        priceKnown: true,
        officialListPrice: false,
        routeMatched: null,
        basis: normalized.basis ?? 'caller-supplied',
      }
    }
    return {
      ...DEFAULT_PRICES,
      modelLabel: model,
      requestedModel: model,
      provider: providerId,
      priceKnown: false,
      officialListPrice: false,
      routeMatched,
      basis: 'invalid-caller-prices',
      source: null,
      verifiedAt: null,
    }
  }
  const key = canonicalPriceKey(model)
  const hit = key ? (profiles?.[key] ?? Object.entries(profiles ?? {}).find(([name]) => canonicalPriceKey(name) === key)?.[1]) : null
  if (hit) {
    return {
      ...hit,
      modelLabel: hit.modelLabel ?? key,
      requestedModel: model,
      provider: providerId,
      priceKnown: true,
      officialListPrice: true,
      routeMatched,
      basis: hit.basis ?? 'profile',
      source: hit.source ?? PRICE_SOURCE.url,
      verifiedAt: hit.verifiedAt ?? PRICE_SOURCE.verifiedAt,
    }
  }
  return {
    ...DEFAULT_PRICES,
    modelLabel: model || 'unknown',
    requestedModel: model || 'unknown',
    provider: providerId,
    priceKnown: false,
    officialListPrice: false,
    routeMatched,
    basis: 'unknown-model (price unknown)',
    source: null,
    verifiedAt: null,
  }
}

/** 单次/累计 usage 金额。input 是非缓存输入；cacheWrite 按 miss 计。 */
export function costFromUsage({ usage = {}, profile = null, tier = 'offpeak' } = {}) {
  const p = profile ?? DEFAULT_PRICES
  const resolvedTier = tier === 'peak' ? 'peak' : 'offpeak'
  const i = resolvedTier === 'peak' ? 1 : 0
  const known = p.priceKnown !== false
  const miss = Number(p.miss?.[i] ?? p.miss?.[0] ?? 0)
  const out = Number(p.out?.[i] ?? p.out?.[0] ?? 0)
  const hit = Number(p.hit?.[i] ?? p.hit?.[0] ?? miss)
  const cacheWritePrice = Number(p.cacheWrite?.[i] ?? p.cacheWrite?.[0] ?? miss)
  const input = Number(usage.inputTokens ?? usage.input_tokens ?? 0)
  const output = Number(usage.outputTokens ?? usage.output_tokens ?? 0)
  const cacheRead = Number(usage.cacheReadTokens ?? usage.cache_read_tokens ?? 0)
  const cacheWrite = Number(usage.cacheWriteTokens ?? usage.cache_write_tokens ?? 0)
  const cost = (input * miss + cacheWrite * cacheWritePrice + cacheRead * hit + output * out) / 1e6
  return {
    currency: p.currency ?? 'CNY',
    model: p.modelLabel ?? 'deepseek-flash',
    requestedModel: p.requestedModel ?? p.modelLabel ?? 'deepseek-flash',
    provider: p.provider ?? null,
    tier: resolvedTier,
    cost: known ? Number(cost.toFixed(6)) : null,
    priceKnown: known,
    officialListPrice: p.officialListPrice === true,
    routeMatched: p.routeMatched ?? null,
    basis: p.basis ?? 'default',
    priceSource: p.source ?? null,
    verifiedAt: p.verifiedAt ?? null,
    tokens: { input, output, cacheRead, cacheWrite, reasoning: Number(usage.reasoningTokens ?? usage.reasoning_tokens ?? 0) },
  }
}

export function estimateTokens(text) {
  let cjk = 0
  let ascii = 0
  let other = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1
    else if (code < 0x80) ascii += 1
    else if (code >= 0xff00 && code <= 0xffef) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk / 1 + ascii / 4 + other / 2)
}
