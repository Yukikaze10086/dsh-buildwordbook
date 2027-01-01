// 大来源拆块预算（2026-12-25）。
//
// 规则（用户 2026-12-24 裁决）：
//   · 单来源超过实际 contextWindow 的 40% 就应当拆块；50% 以上为硬超限；
//   · 单块目标约 25% contextWindow，保证 curator/reader 还留有工作上下文；
//   · 阈值按模型实际上下文窗口传入，不写死某个模型的窗口。

export const DEFAULT_CONTEXT_WINDOW = 1_000_000
export const SOURCE_SPLIT_RATIO = 0.4
export const SOURCE_HARD_RATIO = 0.5
export const SOURCE_CHUNK_RATIO = 0.25

function positive(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * @param {{sources?: Array<{path?: string, tokens?: number, lines?: number}>, contextWindow?: number,
 *   splitRatio?: number, hardRatio?: number, chunkRatio?: number}} opts
 */
export function planSourceBudget({
  sources = [],
  contextWindow = DEFAULT_CONTEXT_WINDOW,
  splitRatio = SOURCE_SPLIT_RATIO,
  hardRatio = SOURCE_HARD_RATIO,
  chunkRatio = SOURCE_CHUNK_RATIO,
} = {}) {
  const window = positive(contextWindow, DEFAULT_CONTEXT_WINDOW)
  const low = Math.max(1, Math.ceil(window * positive(splitRatio, SOURCE_SPLIT_RATIO)))
  const hard = Math.max(low, Math.ceil(window * positive(hardRatio, SOURCE_HARD_RATIO)))
  const chunkTokens = Math.max(1, Math.ceil(window * positive(chunkRatio, SOURCE_CHUNK_RATIO)))
  const items = sources.map((source, index) => {
    const tokens = Math.max(0, Number(source?.tokens ?? 0) || 0)
    const lines = Math.max(0, Math.trunc(Number(source?.lines ?? 0) || 0))
    const split = tokens > low
    const hardOver = tokens > hard
    const chunks = []
    if (split) {
      const count = Math.max(2, Math.ceil(tokens / chunkTokens))
      if (lines > 0) {
        const perLine = tokens / lines
        const linesPerChunk = Math.max(1, Math.floor(chunkTokens / Math.max(perLine, 1e-9)))
        for (let i = 0; i < count; i += 1) {
          const from = i * linesPerChunk + 1
          if (from > lines) break
          const to = Math.min(lines, from + linesPerChunk - 1)
          chunks.push({ from, to })
        }
        if (chunks.length === 0) chunks.push({ from: 1, to: lines })
      }
    }
    return {
      index: index + 1,
      path: source?.path ?? source?.file ?? null,
      tokens,
      lines: lines || null,
      split,
      hardOver,
      chunks,
      chunksIncomplete: split && lines > 0 && chunks.length < Math.ceil(tokens / chunkTokens),
    }
  })
  return {
    version: 1,
    contextWindow: window,
    ratios: { split: Number((low / window).toFixed(4)), hard: Number((hard / window).toFixed(4)), chunk: Number((chunkTokens / window).toFixed(4)) },
    thresholds: { splitAboveTokens: low, hardAboveTokens: hard, chunkTokens },
    items,
    large: items.filter((item) => item.split),
    hard: items.filter((item) => item.hardOver),
  }
}
