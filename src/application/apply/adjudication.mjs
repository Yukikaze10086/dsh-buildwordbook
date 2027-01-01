// 用户裁决：整份优化裁决清单一次确认；不做 apply、不改 canon。
// Host 把确认结果写入优化台账（items[].decision / status=resolved），并向父代理发言。
import { wbError, CODES } from '../../kernel/index.mjs'
import { resolveWorkspacePath, syncOptimizerCompletion } from '../experts/index.mjs'
import { buildWorldbookMessage } from '../../domain/experts/index.mjs'

const LETTERS = ['A', 'B', 'C', 'D']

function filePortOf(context) {
  const port = context?.ports?.fs ?? null
  if (!port) throw wbError(CODES.INTERNAL_ERROR, '缺少文件端口（context.ports.fs），无法读写优化台账。')
  return port
}

export function adjudicateLedger({ cwd, ledgerPath, decisions = {}, runId = null, sessionId = null, agents = null, context = null } = {}) {
  if (!cwd) throw wbError(CODES.WORKSPACE_UNRESOLVED, '裁决需要工作区上下文。')
  const port = filePortOf(context)
  if (!ledgerPath) throw wbError(CODES.INVALID_CONTENT, '缺少优化台账路径。')
  const { target, rel: rawRel } = resolveWorkspacePath(cwd, ledgerPath, { label: 'ledgerPath' })
  const rel = rawRel.replace(/\\/g, '/')
  if (!port.exists(target)) throw wbError(CODES.NOT_FOUND, `优化台账不存在：${ledgerPath}`)
  let ledger
  try {
    ledger = JSON.parse(port.readText(target))
  } catch {
    throw wbError(CODES.INVALID_CONTENT, '优化台账不是合法 JSON。')
  }
  const items = Array.isArray(ledger?.items) ? ledger.items : []
  const openItems = items.filter((item) => item.status === 'open' || item.status === 'disputed' || !item.decision)
  if (openItems.length === 0) throw wbError(CODES.INVALID_CONTENT, '当前没有待裁决条目。')
  const cleanDecisions = decisions && typeof decisions === 'object' && !Array.isArray(decisions) ? decisions : {}
  const resolvedNow = []
  for (const item of openItems) {
    const id = String(item.id ?? '')
    const picked = cleanDecisions[id]
    const option = typeof picked === 'string' ? picked : String(picked?.option ?? '')
    // EX-02：优先按问题类型的语义 option id 选择；旧台账的 A/B/C/D 继续兼容，但都必须由用户显式选择。
    const structured = Array.isArray(item.decisionOptions) ? item.decisionOptions : []
    const pickedOption = structured.find((row) => row?.id === option || row?.legacyLetter === option) ?? null
    const letter = pickedOption?.legacyLetter ?? (LETTERS.includes(option) ? option : '')
    if (!id || !letter) {
      throw wbError(CODES.INVALID_CONTENT, `裁决条目 ${id || '(无 id)'} 还没有由用户选择选项；本功能不提供默认选择。`, {
        data: { itemId: id || null, open: openItems.filter((row) => !cleanDecisions[String(row.id ?? '')]).map((row) => row.id), options: structured.map((row) => row.id) },
      })
    }
    const rawOption = item.options?.[letter] ?? (pickedOption ? { label: pickedOption.label, text: pickedOption.text, userOnly: pickedOption.userOnly } : null)
    if (!rawOption || (letter !== 'D' && (typeof rawOption.text !== 'string' || rawOption.text.trim() === ''))) {
      throw wbError(CODES.INVALID_CONTENT, `裁决条目 ${id} 没有可用的 ${option} 选项。`)
    }
    const note = String((typeof picked === 'object' ? picked?.note ?? picked?.custom ?? '' : '') ?? '').trim()
    if ((letter === 'D' || pickedOption?.requiresNote === true) && !note) {
      throw wbError(CODES.INVALID_CONTENT, `裁决条目 ${id} 选择用户自定义选项时必须填写自定义说明。`, { data: { itemId: id } })
    }
    item.decision = {
      option: letter,
      optionId: pickedOption?.id ?? null,
      issueType: item.issueType ?? item.kind ?? null,
      label: rawOption.label ?? option,
      text: rawOption.text,
      note,
      source: 'user',
      decidedAt: new Date().toISOString(),
    }
    item.status = 'resolved'
    item.resolvedAt = item.decision.decidedAt
    resolvedNow.push({ id, option, note })
  }
  const at = new Date().toISOString()
  const run = runId ?? ledger?.runId ?? ledger?.meta?.runId ?? null
  ledger.updatedAt = at
  ledger.meta = ledger.meta && typeof ledger.meta === 'object' ? ledger.meta : {}
  ledger.meta.lastAdjudication = {
    at,
    runId: run,
    confirmed: true,
    count: resolvedNow.length,
    decisions: resolvedNow,
  }
  // E02：completion 随用户裁决推进；apply 仍为 false，等待受控 apply。
  const pendingCount = items.filter((item) => !item.decision?.option).length
  ledger.meta.completion = {
    ...(ledger.meta.completion && typeof ledger.meta.completion === 'object' ? ledger.meta.completion : {}),
    run: 'completed', userDecision: 'resolved', applied: false, status: pendingCount > 0 ? 'partially-decided' : 'decided',
    resolvedCount: items.filter((item) => item.decision?.option).length, pendingCount, updatedAt: at,
  }
  port.writeJsonAtomic(target, ledger)
  const syncedWorkbooks = syncOptimizerCompletion({ cwd, runId: run, patch: ledger.meta.completion })
  // 用户裁决的唯一真相是优化台账（items[].decision + meta.lastAdjudication）。
  // 不再另写 交接/裁决记录-<runId>.json，避免第二份副本漂移。
  const delta = `用户已完成设定优化裁决：整份清单 ${resolvedNow.length} 项，均由用户自行选择（无默认选择）；裁决已写入 ${rel} 的 items[].decision 与 meta.lastAdjudication。`;
  let spoken = false
  let message = null
  if (agents && typeof agents.get === 'function' && sessionId) {
    try {
      const agent = agents.get(sessionId)
      if (agent && typeof agent.followup === 'function') {
        message = buildWorldbookMessage({
          text: `${delta}\n请把这份用户裁决转交给设定优化专家；如果 optimizer 已被释放，请按 交接/任务步骤-${run ?? 'unknown'}.json 中的 restart 记录重新启动后再交付。本轮只记录裁决与更新提案状态，不写 canon。`,
          summary: `用户已完成裁决（${resolvedNow.length} 项）`,
          runId: run ?? undefined,
          taskId: 'adjudication',
          author: 'plugin',
        })
        agent.followup(message)
        spoken = true
      }
    } catch {
      spoken = false
    }
  }
  return {
    ok: true,
    ledgerPath: rel,
    count: resolvedNow.length,
    decisions: resolvedNow,
    spoken,
    messageId: message?.id ?? null,
    completion: ledger.meta.completion,
    syncedWorkbooks,
    pending: !spoken,
    note: spoken
      ? '整份裁决已确认；Host 已向父会话发言，由父代理转交 optimizer。'
      : '整份裁决已记录；Host 当前没有活跃父会话可发言，裁决已保存在优化台账，下次可用手动路径转交。',
  }
}

/**
 * 受控 apply 的前置计划（只读）：列出已裁决条目，供宿主/用户确认后再执行。
 * 本函数不写 canon、不改变台账状态。
 */
export function buildApplyPlan({ cwd, ledgerPath, runId = null, context = null } = {}) {
  if (!cwd) throw wbError(CODES.WORKSPACE_UNRESOLVED, 'apply 计划需要工作区上下文。')
  if (!ledgerPath) throw wbError(CODES.INVALID_CONTENT, '缺少优化台账路径。')
  const { target, rel: rawRel } = resolveWorkspacePath(cwd, ledgerPath, { label: 'ledgerPath' })
  const rel = rawRel.replace(/\\/g, '/')
  const port = filePortOf(context)
  if (!port.exists(target)) throw wbError(CODES.NOT_FOUND, `优化台账不存在：${ledgerPath}`)
  let ledger
  try { ledger = JSON.parse(port.readText(target)) } catch { throw wbError(CODES.INVALID_CONTENT, '优化台账不是合法 JSON。') }
  const items = Array.isArray(ledger?.items) ? ledger.items : []
  const ready = []
  const pending = []
  for (const item of items) {
    const decision = item?.decision
    if (!decision?.option) {
      pending.push({ id: item?.id ?? null, title: item?.title ?? '', status: item?.status ?? null })
      continue
    }
    const patch = item?.applyOptions?.[decision.option]
    const targets = Array.isArray(patch?.targets) && patch.targets.length > 0 ? patch.targets : null
    ready.push({
      id: item.id ?? null,
      title: item.title ?? '',
      kind: item.kind ?? null,
      status: item.status ?? null,
      decision: {
        option: decision.option,
        label: decision.label ?? null,
        text: decision.text ?? '',
        note: decision.note ?? '',
        decidedAt: decision.decidedAt ?? null,
      },
      requiresUserReview: true,
      applied: false,
      hasPatch: Boolean(targets),
      applyable: Boolean(targets),
      applyTargets: targets,
    })
  }
  return {
    ok: true,
    ledgerPath: rel,
    runId: runId ?? ledger?.runId ?? ledger?.meta?.runId ?? null,
    total: items.length,
    readyCount: ready.length,
    applyableCount: ready.filter((item) => item.applyable).length,
    pendingCount: pending.length,
    ready,
    pending,
    note: '这是只读的 apply 前置计划；当前不会写 canon，仍需宿主/用户确认后走受控 apply。',
  }
}
