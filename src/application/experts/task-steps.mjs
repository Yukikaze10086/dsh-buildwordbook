// 系统任务步骤记录（2026-12-22）：每次父代理/专家编排的持久化审计与恢复依据。
function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}

export function taskStepsDir(context) {
  const port = filePortOf(context)
  return port.join(context.dirs?.work ?? context.paths?.work ?? context.paths?.logs ?? port.join(context.cwd, '大肥鱼工作室', '工作区'), '交接')
}

export function taskStepsFile(context, runId) {
  return filePortOf(context).join(taskStepsDir(context), `任务步骤-${String(runId ?? 'unknown')}.json`)
}

export function readTaskSteps(context, runId) {
  try {
    const file = taskStepsFile(context, runId)
    const port = filePortOf(context)
    if (!port.exists(file)) return null
    return JSON.parse(port.readText(file))
  } catch {
    return null
  }
}

export function writeTaskSteps(context, runId, record) {
  const file = taskStepsFile(context, runId)
  const next = {
    version: 1,
    runId: String(runId ?? 'unknown'),
    updatedAt: new Date().toISOString(),
    ...record,
  }
  filePortOf(context).writeJsonAtomic(file, next)
  return { file, record: next }
}

export function updateTaskSteps(context, runId, update) {
  const current = readTaskSteps(context, runId) ?? {
    runId: String(runId ?? 'unknown'),
    createdAt: new Date().toISOString(),
    steps: [],
    events: [],
  }
  const next = typeof update === 'function' ? update(current) : { ...current, ...update }
  return writeTaskSteps(context, runId, next)
}

export function recordExpertStep(context, { runId, role, childId = null, name = null, status = 'started', handoffPath = null, outputPath = null, plan = '', keepAlive = null, reason = '' }) {
  const at = new Date().toISOString()
  return updateTaskSteps(context, runId, (current) => {
    const steps = Array.isArray(current.steps) ? [...current.steps] : []
    const key = childId ?? name ?? `${role}-${at}`
    const index = steps.findIndex((step) => (childId && step.childId === childId) || (name && step.name === name && step.role === role))
    const previous = index >= 0 ? steps[index] : null
    const step = {
      ...(previous ?? {}),
      role,
      childId: childId ?? previous?.childId ?? null,
      name: name ?? previous?.name ?? null,
      handoffPath: handoffPath ?? previous?.handoffPath ?? null,
      outputPath: outputPath ?? previous?.outputPath ?? null,
      plan: plan || previous?.plan || '',
      keepAlive: keepAlive ?? previous?.keepAlive ?? null,
      status,
      startedAt: previous?.startedAt ?? at,
      updatedAt: at,
      ...(status === 'completed' || status === 'failed' || status === 'released' ? { finishedAt: at } : {}),
      ...(reason ? { reason: String(reason) } : {}),
    }
    if (index >= 0) steps[index] = step
    else steps.push(step)
    const events = [...(Array.isArray(current.events) ? current.events : []), { at, role, childId: childId ?? null, status, ...(reason ? { reason: String(reason) } : {}) }].slice(-100)
    return { ...current, steps, events, updatedAt: at }
  })
}

/** 优化专家被释放/未保活时的恢复信息，合并保存在任务步骤记录，不再另写 优化重启-<runId>.json。 */
export function recordOptimizerRestart(context, { runId, handoffPath = null, ledgerPath = null, curatorReportPath = null, role = 'optimizer', reason = 'release' }) {
  const at = new Date().toISOString()
  return updateTaskSteps(context, runId, (current) => ({
    ...current,
    updatedAt: at,
    restart: {
      version: 1,
      role,
      runId: runId ?? null,
      reason,
      handoffPath: handoffPath ?? null,
      ledgerPath: ledgerPath ?? null,
      curatorReportPath: curatorReportPath ?? null,
      savedAt: at,
      note: 'optimizer 已释放/未保活；下次启动 optimizer 时先读取此记录与台账，恢复必要的上下文和未完成事项。',
    },
  }))
}

/** EX-05：专家预算（tokens / CNY）记录与判定；只做记录与判定，不伪造扣费。 */
export function recordExpertBudget(context, { runId, role = null, childId = null, budgetTokens = null, budgetCny = null, spentTokens = null, spentCny = null } = {}) {
  const at = new Date().toISOString()
  const limitOf = (value, fallback) => {
    if (value === null || value === undefined || value === '') return fallback ?? null
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? n : fallback ?? null
  }
  const spentOf = (value, fallback) => {
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? n : fallback ?? 0
  }
  return updateTaskSteps(context, runId, (current) => {
    const prev = current.budget && typeof current.budget === 'object' ? current.budget : {}
    const tokens = { limit: limitOf(budgetTokens, prev?.tokens?.limit), spent: spentOf(spentTokens, prev?.tokens?.spent ?? 0) }
    const cny = { limit: limitOf(budgetCny, prev?.cny?.limit), spent: spentOf(spentCny, prev?.cny?.spent ?? 0) }
    const over = (tokens.limit !== null && tokens.spent > tokens.limit) || (cny.limit !== null && cny.spent > cny.limit)
    const near = (tokens.limit !== null && tokens.limit > 0 && tokens.spent >= tokens.limit * 0.8) || (cny.limit !== null && cny.limit > 0 && cny.spent >= cny.limit * 0.8)
    return {
      ...current,
      updatedAt: at,
      budget: { tokens, cny, status: over ? 'exceeded' : near ? 'warning' : 'ok', updatedAt: at, role, childId },
    }
  })
}

/** EX-05：专家检查点（可恢复的进度快照）；保留最近 50 条。 */
export function recordExpertCheckpoint(context, { runId, role = null, childId = null, step = '', note = '', data = null, usage = null } = {}) {
  const at = new Date().toISOString()
  const checkpoint = { at, role, childId, step: String(step ?? ''), note: String(note ?? ''), data, usage }
  return updateTaskSteps(context, runId, (current) => ({
    ...current,
    updatedAt: at,
    checkpoints: [...(Array.isArray(current.checkpoints) ? current.checkpoints : []), checkpoint].slice(-50),
  }))
}

/** EX-05：等待复核状态（子代理结果就绪/等待用户或父代理复核）。 */
export function recordExpertWaiting(context, { runId, role = null, childId = null, reason = 'awaiting-review', data = null } = {}) {
  const at = new Date().toISOString()
  return updateTaskSteps(context, runId, (current) => ({
    ...current,
    updatedAt: at,
    waiting: { status: 'waiting', since: at, role, childId, reason: String(reason ?? 'awaiting-review'), data },
  }))
}

export function settleExpertWaiting(context, { runId, status = 'settled', note = '' } = {}) {
  const at = new Date().toISOString()
  return updateTaskSteps(context, runId, (current) => ({
    ...current,
    updatedAt: at,
    waiting: { ...(current.waiting && typeof current.waiting === 'object' ? current.waiting : {}), status, settledAt: at, note: String(note ?? '') },
  }))
}

/** EX-05：DSH 重启/崩溃恢复读取：未完成步骤、restart、waiting、budget、最近 checkpoint。 */
export function readExpertRecovery(context, runId) {
  const record = readTaskSteps(context, runId)
  if (!record) return null
  const steps = Array.isArray(record.steps) ? record.steps : []
  return {
    runId: record.runId ?? runId ?? null,
    unfinished: steps.filter((step) => !['completed', 'failed', 'failed_terminal', 'verified', 'released', 'cancelled'].includes(String(step?.status ?? ''))),
    restart: record.restart ?? null,
    waiting: record.waiting ?? null,
    budget: record.budget ?? null,
    checkpoints: Array.isArray(record.checkpoints) ? record.checkpoints.slice(-5) : [],
    updatedAt: record.updatedAt ?? null,
  }
}

/** EX-05：从宿主/子代理结果中读取真实 usage（兼容多种字段名），换算 tokens/CNY 并记入任务步骤。 */
export function recordExpertUsage(context, { runId, role = null, childId = null, usage = null } = {}) {
  if (!usage || typeof usage !== 'object') return null
  const input = Number(usage.inputTokens ?? usage.input_tokens ?? usage.promptTokens ?? usage.prompt_tokens ?? 0) || 0
  const output = Number(usage.outputTokens ?? usage.output_tokens ?? usage.completionTokens ?? usage.completion_tokens ?? 0) || 0
  const total = Number(usage.totalTokens ?? usage.total_tokens ?? usage.tokens ?? (input + output)) || 0
  const cnyRaw = usage.costCny ?? usage.cost_cny ?? usage.cny ?? usage.costCNY ?? usage.cost_cny_usd ?? usage.totalCostCny ?? usage.cost ?? null
  const cny = cnyRaw == null || cnyRaw === '' || !Number.isFinite(Number(cnyRaw)) ? null : Number(cnyRaw)
  const prev = readTaskSteps(context, runId)
  const priorTokens = Number(prev?.budget?.tokens?.spent ?? 0) || 0
  const priorCny = Number(prev?.budget?.cny?.spent ?? 0) || 0
  const budget = recordExpertBudget(context, {
    runId, role, childId,
    spentTokens: priorTokens + Math.max(0, total || input + output),
    spentCny: cny == null ? null : priorCny + Math.max(0, cny),
  })
  try { recordExpertCheckpoint(context, { runId, role, childId, step: 'usage', note: `usage tokens=${total || input + output}${cny == null ? '' : ` cny=${cny}`}`, usage }) } catch { /* ignore */ }
  return budget
}

/** EX-05：从检查点恢复专家任务的读取/登记入口；只读取与记录恢复事件，不伪造完成。 */
export function resumeExpertRun(context, { runId, role = null, note = '' } = {}) {
  const recovery = readExpertRecovery(context, runId)
  if (!recovery) return null
  const checkpoint = recordExpertCheckpoint(context, {
    runId, role, step: 'resumed',
    note: String(note ?? '').trim() || '从任务步骤/检查点恢复专家编排',
    data: { unfinished: recovery.unfinished?.length ?? 0, restart: Boolean(recovery.restart), waiting: Boolean(recovery.waiting), budget: recovery.budget ?? null },
  })
  return { recovery, checkpoint: checkpoint?.record?.checkpoints?.at?.(-1) ?? checkpoint }
}
