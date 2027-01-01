// 大小与 token 估算。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-estimate
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import {
  DEFAULT_INPUT_FACTOR,
  DEFAULT_OUTPUT_FACTOR,
  PRICE_SOURCE,
  PRICE_MODEL_ALIASES,
  PRICE_PROFILES,
  resolvePriceProfile,
  costFromUsage,
  estimateTokens,
} from '../../domain/sources/index.mjs'

export { PRICE_SOURCE, PRICE_MODEL_ALIASES, PRICE_PROFILES, resolvePriceProfile, costFromUsage, estimateTokens }


function estimateFile(file, extractor) {
  let bytes = 0
  try {
    if (!extractor?.fileSizeOf || !extractor?.extractSourceText) throw new Error('缺少抽取端口（estimateSources 需传 extractor）。')
    bytes = extractor.fileSizeOf(file) ?? 0
  } catch (error) {
    return { file, ok: false, bytes: 0, chars: 0, tokens: 0, error: error.message }
  }
  try {
    const text = extractor.extractSourceText(file)
    return {
      file,
      ok: true,
      bytes,
      chars: text.length,
      tokens: estimateTokens(text),

      cjkHeavy: /[\u4e00-\u9fff]/.test(text.slice(0, 4000)),
    }
  } catch (error) {

    return { file, ok: true, bytes, chars: 0, tokens: Math.ceil(bytes / 3), error: error.message }
  }
}

export function estimateSources({
  files = [],
  urls = [],
  inputFactor = DEFAULT_INPUT_FACTOR,
  outputFactor = DEFAULT_OUTPUT_FACTOR,
  prices = null,
  model = null,
  provider = null,
  cacheHitRate = 0,
  loopFactor = 1,
  reasoningEffort = null,
  extractor = null,
} = {}) {
  const items = files.map((file) => estimateFile(file, extractor))
  const totalBytes = items.reduce((n, it) => n + (it.bytes ?? 0), 0)

  const URL_PLACEHOLDER_BYTES = 40 * 1024
  const urlBytes = urls.length * URL_PLACEHOLDER_BYTES
  const urlTokens = urls.length * estimateTokens('x'.repeat(URL_PLACEHOLDER_BYTES))

  const fileTokens = items.reduce((n, it) => n + (it.tokens ?? 0), 0)
  const baseTokens = fileTokens + urlTokens

  const factor = Math.max(0, Number(loopFactor) || 1)
  const inputTokens = Math.ceil(baseTokens * inputFactor * factor)
  const outputTokens = Math.ceil(baseTokens * outputFactor * factor)
  const totalTokens = inputTokens + outputTokens

  const effectivePrices = resolvePriceProfile({ model: typeof model === 'string' ? model : '', provider, prices })
  const priceKnown = effectivePrices.priceKnown !== false
  const [missOff, missPeak] = effectivePrices.miss
  const [outOff, outPeak] = effectivePrices.out
  const [hitOff, hitPeak] = effectivePrices.hit ?? effectivePrices.miss ?? [0, 0]
  const cacheFrac = Math.min(1, Math.max(0, Number(cacheHitRate) || 0))
  const missFrac = 1 - cacheFrac
  const offpeakCost =
    (inputTokens / 1e6) * (missFrac * missOff + cacheFrac * hitOff) + (outputTokens / 1e6) * outOff
  const peakCost =
    (inputTokens / 1e6) * (missFrac * missPeak + cacheFrac * hitPeak) + (outputTokens / 1e6) * outPeak

  return {

    estimate: true,
    caveat: '预计值（启发式）：按 CJK 1 token/字、ASCII 1 token/4 字符估算，不含系统提示与工具 schema。实际用量会有偏差。',
    counts: {
      files: items.length,
      urls: urls.length,
      bytes: totalBytes + urlBytes,
      baseTokens,
      inputTokens,
      outputTokens,
      totalTokens,
    },

    factors: { inputFactor, outputFactor, loopFactor: factor, cacheHitRate: cacheFrac, reasoningEffort },
    items,

    urlPlaceholderBytes: URL_PLACEHOLDER_BYTES,
    cost: {
      currency: effectivePrices.currency ?? 'CNY',
      model: effectivePrices.modelLabel ?? model ?? 'deepseek-flash',
      requestedModel: effectivePrices.requestedModel ?? model ?? null,
      provider: effectivePrices.provider ?? provider ?? null,
      priceKnown,
      officialListPrice: effectivePrices.officialListPrice === true,
      routeMatched: effectivePrices.routeMatched ?? null,
      basis: effectivePrices.basis ?? 'default',
      priceSource: effectivePrices.source ?? null,
      verifiedAt: effectivePrices.verifiedAt ?? null,
      offpeak: priceKnown ? Number(offpeakCost.toFixed(4)) : null,
      peak: priceKnown ? Number(peakCost.toFixed(4)) : null,

      peakMultiplier: priceKnown && missOff > 0 ? Number((peakCost / Math.max(offpeakCost, 1e-9)).toFixed(2)) : null,
    },
    warnings: items.filter((it) => it.error).map((it) => `${it.file}：${it.error}`),
  }
}

function describeSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
