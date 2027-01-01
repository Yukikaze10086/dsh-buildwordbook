import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODES, wbError } from '../../kernel/index.mjs'
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso, json, idOr, asInt, ensureRunRef, taskRefOrNull } from './core.mjs'

export function ensureWorkspace(db, { rootPath, id = null, now = null } = {}) {
  if (!rootPath) throw wbError(CODES.INVALID_CONTENT, 'workspace 需要 rootPath。')
  const root = path.resolve(String(rootPath))
  const at = nowIso(now)
  return withWriteTx(db, () => {
    const existing = db.prepare('SELECT id FROM workspaces WHERE root_path = ?').get(root)
    if (existing?.id) {
      db.prepare('UPDATE workspaces SET updated_at = ?, last_seen_at = ? WHERE id = ?').run(at, at, existing.id)
      return existing.id
    }
    const workspaceId = idOr('ws', id)
    db.prepare('INSERT INTO workspaces(id, root_path, created_at, updated_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
      .run(workspaceId, root, at, at, at)
    return workspaceId
  })
}

export function upsertBinding(db, { sessionId, workspaceId, groupId = null, now = null } = {}) {
  if (!sessionId || !workspaceId) throw wbError(CODES.INVALID_CONTENT, 'binding 需要 sessionId 与 workspaceId。')
  const at = nowIso(now)
  withWriteTx(db, () => {
    db.prepare(
      `INSERT INTO bindings(session_id, workspace_id, group_id, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         workspace_id = excluded.workspace_id,
         group_id = excluded.group_id,
         updated_at = excluded.updated_at`,
    ).run(String(sessionId), String(workspaceId), groupId == null ? null : String(groupId), at)
  })
}

export function createRun(db, {
  id = null,
  workspaceId,
  groupId = null,
  sessionId = null,
  goal = null,
  taskbookPath = null,
  mode = null,
  tier = null,
  desiredModel = null,
  desiredEffort = null,
  experts = null,
  contract = null,
  budgetTokens = null,
  budgetCny = null,
  now = null,
} = {}) {
  if (!workspaceId) throw wbError(CODES.INVALID_CONTENT, 'run 需要 workspaceId。')
  const at = nowIso(now)
  const runId = idOr('run', id)
  withWriteTx(db, () => {
    const ws = db.prepare('SELECT id FROM workspaces WHERE id = ?').get(String(workspaceId))
    if (!ws) throw wbError(CODES.NOT_FOUND, `workspace 不存在：${workspaceId}`)
    db.prepare(
      `INSERT INTO runs(
        id, workspace_id, group_id, session_id, goal_text, taskbook_path,
        mode, tier, desired_provider, desired_model, desired_effort,
        experts_json, contract_json, budget_tokens, budget_cny, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(
      runId,
      String(workspaceId),
      groupId == null ? null : String(groupId),
      sessionId == null ? null : String(sessionId),
      goal,
      taskbookPath,
      mode,
      tier,
      desiredModel?.provider ?? null,
      desiredModel?.model ?? null,
      desiredEffort ?? null,
      json(experts),
      json(contract),
      budgetTokens == null ? null : asInt(budgetTokens),
      budgetCny == null ? null : Number(budgetCny),
      at,
    )
    db.prepare('INSERT INTO run_events(run_id, type, actor, created_at) VALUES (?, ?, ?, ?)')
      .run(runId, 'run.created', 'host', at)
  })
  return runId
}

export function startRun(db, { runId, actualModel = null, now = null } = {}) {
  const at = nowIso(now)
  withWriteTx(db, () => {
    db.prepare(
      `UPDATE runs SET status = 'running', started_at = COALESCE(started_at, ?),
       actual_provider = COALESCE(?, actual_provider),
       actual_model = COALESCE(?, actual_model)
       WHERE id = ?`,
    ).run(at, actualModel?.provider ?? null, actualModel?.model ?? null, String(runId))
    db.prepare('INSERT INTO run_events(run_id, type, actor, created_at) VALUES (?, ?, ?, ?)')
      .run(String(runId), 'run.started', 'host', at)
  })
}

export function finishRun(db, { runId, status = 'completed', now = null } = {}) {
  const at = nowIso(now)
  withWriteTx(db, () => {
    db.prepare('UPDATE runs SET status = ?, ended_at = ?, updated_at = COALESCE(updated_at, ?) WHERE id = ?')
      .run(status, at, at, String(runId))
    db.prepare('INSERT INTO run_events(run_id, type, actor, data_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(String(runId), 'run.finished', 'host', json({ status }), at)
  })
}

export function createTask(db, {
  runId,
  id = null,
  parentTaskId = null,
  kind = 'source-chunk',
  title = '',
  spec = null,
  sourcePath = null,
  sourceRange = null,
  maxAttempts = 3,
  now = null,
} = {}) {
  if (!runId || !kind || !title) throw wbError(CODES.INVALID_CONTENT, 'task 需要 runId / kind / title。')
  const at = nowIso(now)
  const taskId = idOr('task', id)
  withWriteTx(db, () => {
    if (!db.prepare('SELECT id FROM runs WHERE id = ?').get(String(runId))) {
      throw wbError(CODES.NOT_FOUND, `run 不存在：${runId}`)
    }
    db.prepare(
      `INSERT INTO tasks(
        id, run_id, parent_task_id, kind, title, spec_json, source_path, source_range,
        status, attempts, max_attempts, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    ).run(taskId, String(runId), parentTaskId ? String(parentTaskId) : null, kind, title, json(spec), sourcePath, sourceRange, Math.max(1, asInt(maxAttempts, 3)), at)
  })
  return taskId
}

export function addTaskEdge(db, { runId, fromTaskId, toTaskId } = {}) {
  if (!runId || !fromTaskId || !toTaskId || fromTaskId === toTaskId) {
    throw wbError(CODES.INVALID_CONTENT, 'task edge 参数非法。')
  }
  withWriteTx(db, () => {
    db.prepare('INSERT OR IGNORE INTO task_edges(run_id, from_task_id, to_task_id) VALUES (?, ?, ?)')
      .run(String(runId), String(fromTaskId), String(toTaskId))
  })
}

/**
 * 租约启动任务；只允许 pending / stale / failed（仍可重试）进入 running。
 * 不在这里判断“完成”；完成必须由 receipt + validator 写入。
 */
export function leaseTask(db, { taskId, leaseOwner = 'host', leaseMs = 30 * 60 * 1000, now = null } = {}) {
  const atDate = typeof now === 'function' ? new Date(now()) : new Date(now ?? Date.now())
  const at = atDate.toISOString()
  const until = new Date(atDate.getTime() + Math.max(1000, asInt(leaseMs, 30 * 60 * 1000))).toISOString()
  return withWriteTx(db, () => {
    const row = db.prepare('SELECT status, attempts, max_attempts FROM tasks WHERE id = ?').get(String(taskId))
    if (!row) throw wbError(CODES.NOT_FOUND, `task 不存在：${taskId}`)
    if (!['pending', 'stale', 'failed'].includes(row.status)) return { ok: false, status: row.status }
    if (row.attempts >= row.max_attempts) return { ok: false, status: 'exhausted' }
    const unmet = db.prepare(
      `SELECT e.from_task_id
       FROM task_edges e
       JOIN tasks p ON p.id = e.from_task_id
       WHERE e.to_task_id = ? AND p.status <> 'verified'`,
    ).all(String(taskId))
    if (unmet.length > 0) return { ok: false, status: 'blocked', blockedBy: unmet.map((x) => x.from_task_id) }
    db.prepare(
      `UPDATE tasks SET status = 'running', attempts = attempts + 1, lease_owner = ?,
       lease_until = ?, started_at = COALESCE(started_at, ?), error_code = NULL, error_text = NULL
       WHERE id = ?`,
    ).run(String(leaseOwner), until, at, String(taskId))
    return { ok: true, status: 'running', attempt: row.attempts + 1, leaseUntil: until }
  })
}

/**
 * 记 receipt，并按 receipt 推进任务状态。
 * 只有 validator 明确返回 verified 才能把任务推到 verified；其他结果只记录、不冒充完成。
 */
export function recordReceipt(db, {
  taskId,
  attempt = null,
  status = 'failed',
  validator = 'unknown',
  validatorVersion = '1',
  artifactPaths = [],
  artifactDigest = null,
  errorCode = null,
  errorText = null,
  now = null,
} = {}) {
  if (!taskId || !validator) throw wbError(CODES.INVALID_CONTENT, 'receipt 需要 taskId / validator。')
  const at = nowIso(now)
  const receiptId = idOr('rcpt', null)
  return withWriteTx(db, () => {
    const task = db.prepare('SELECT attempts FROM tasks WHERE id = ?').get(String(taskId))
    if (!task) throw wbError(CODES.NOT_FOUND, `task 不存在：${taskId}`)
    const n = attempt == null ? Number(task.attempts) || 1 : asInt(attempt, 1)
    db.prepare(
      `INSERT INTO task_receipts(
        id, task_id, attempt, status, validator, validator_version,
        artifact_paths_json, artifact_digest, error_code, error_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(receiptId, String(taskId), n, String(status), String(validator), String(validatorVersion), json(artifactPaths), artifactDigest, errorCode, errorText, at)
    const next = status === 'verified' ? 'verified' : status === 'done' ? 'done' : 'failed'
    db.prepare(
      `UPDATE tasks SET status = ?, finished_at = CASE WHEN ? = 'verified' THEN ? ELSE finished_at END,
       error_code = ?, error_text = ?, lease_owner = NULL, lease_until = NULL WHERE id = ?`,
    ).run(next, next, at, errorCode, errorText, String(taskId))
    return { id: receiptId, status: next }
  })
}

export function getRun(db, runId) {
  return db.prepare('SELECT * FROM runs WHERE id = ?').get(String(runId)) ?? null
}

export function listTasks(db, runId) {
  return db.prepare('SELECT * FROM tasks WHERE run_id = ? ORDER BY created_at, id').all(String(runId))
}

/**
 * 恢复视图：返回可直接执行的任务（未完成且前置任务都 verified）。
 * 它不替代 artifact 重新校验；调用方仍必须用 validator 核对 receipt 与文件。
 */
export function resumableTasks(db, runId) {
  const tasks = listTasks(db, runId)
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const edges = db.prepare('SELECT from_task_id, to_task_id FROM task_edges WHERE run_id = ?').all(String(runId))
  const blocked = new Set()
  for (const e of edges) {
    const from = byId.get(e.from_task_id)
    if (!from || from.status !== 'verified') blocked.add(e.to_task_id)
  }
  const candidates = tasks.filter((t) => ['pending', 'stale', 'failed'].includes(t.status) && !blocked.has(t.id))
  const running = tasks.filter((t) => t.status === 'running')
  return { tasks, candidates, running, verified: tasks.filter((t) => t.status === 'verified') }
}

export function recordRunEvent(db, { runId, taskId = null, type, actor = 'host', data = null, now = null } = {}) {
  if (!runId || !type) throw wbError(CODES.INVALID_CONTENT, 'run event 需要 runId / type。')
  const at = nowIso(now)
  withWriteTx(db, () => {
    db.prepare('INSERT INTO run_events(run_id, task_id, type, actor, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(ensureRunRef(db, runId, at), taskRefOrNull(db, taskId), String(type), actor, json(data), at)
  })
}

/* ═══════════ 用量 / 成本 / 余额 ═══════════ */

export function recordUsageEvent(db, {
  runId = null,
  taskId = null,
  sessionId,
  messageId,
  provider = null,
  model = null,
  pricingModel = null,
  reasoningEffort = null,
  parentSessionId = null,
  rootSessionId = null,
  role = null,
  tier = null,
  currency = null,
  priceKnown = null,
  officialListPrice = null,
  routeMatched = null,
  priceSource = null,
  verifiedAt = null,
  usage = {},
  costEstimate = null,
  priceVersion = null,
  recordedAt = null,
} = {}) {
  if (!sessionId || !messageId) throw wbError(CODES.INVALID_CONTENT, 'usage event 需要 sessionId / messageId。')
  const at = recordedAt ?? new Date().toISOString()
  const bit = (value) => (value === null || value === undefined ? null : (value ? 1 : 0))
  return withWriteTx(db, () => {
    const idKey = [String(sessionId), String(messageId)]
    const existed = Boolean(db.prepare('SELECT 1 AS ok FROM usage_events WHERE session_id = ? AND message_id = ?').get(...idKey))
    db.prepare(
      `INSERT INTO usage_events(
        run_id, task_id, session_id, message_id, provider, model, pricing_model, reasoning_effort,
        parent_session_id, root_session_id, role, tier, currency,
        price_known, official_list_price, route_matched, price_source, verified_at,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        reasoning_tokens, cost_estimate, price_version, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, message_id) DO UPDATE SET
        run_id = COALESCE(usage_events.run_id, excluded.run_id),
        task_id = COALESCE(usage_events.task_id, excluded.task_id),
        provider = COALESCE(usage_events.provider, excluded.provider),
        model = COALESCE(usage_events.model, excluded.model),
        pricing_model = COALESCE(excluded.pricing_model, usage_events.pricing_model),
        reasoning_effort = COALESCE(usage_events.reasoning_effort, excluded.reasoning_effort),
        parent_session_id = COALESCE(usage_events.parent_session_id, excluded.parent_session_id),
        root_session_id = COALESCE(usage_events.root_session_id, excluded.root_session_id),
        role = COALESCE(usage_events.role, excluded.role),
        tier = COALESCE(usage_events.tier, excluded.tier),
        currency = COALESCE(excluded.currency, usage_events.currency),
        price_known = CASE WHEN usage_events.price_known = 1 THEN 1 WHEN excluded.price_known = 1 THEN 1 ELSE COALESCE(usage_events.price_known, excluded.price_known) END,
        official_list_price = CASE WHEN usage_events.official_list_price = 1 THEN 1 ELSE COALESCE(excluded.official_list_price, usage_events.official_list_price) END,
        route_matched = CASE WHEN usage_events.route_matched = 1 THEN 1 ELSE COALESCE(excluded.route_matched, usage_events.route_matched) END,
        price_source = COALESCE(excluded.price_source, usage_events.price_source),
        verified_at = COALESCE(excluded.verified_at, usage_events.verified_at),
        price_version = CASE WHEN excluded.price_version IS NOT NULL AND excluded.price_version <> '' THEN excluded.price_version ELSE usage_events.price_version END,
        input_tokens = CASE WHEN usage_events.input_tokens = 0 THEN excluded.input_tokens ELSE usage_events.input_tokens END,
        output_tokens = CASE WHEN usage_events.output_tokens = 0 THEN excluded.output_tokens ELSE usage_events.output_tokens END,
        cache_read_tokens = CASE WHEN usage_events.cache_read_tokens = 0 THEN excluded.cache_read_tokens ELSE usage_events.cache_read_tokens END,
        cache_write_tokens = CASE WHEN usage_events.cache_write_tokens = 0 THEN excluded.cache_write_tokens ELSE usage_events.cache_write_tokens END,
        reasoning_tokens = CASE WHEN usage_events.reasoning_tokens = 0 THEN excluded.reasoning_tokens ELSE usage_events.reasoning_tokens END,
        cost_estimate = CASE WHEN usage_events.cost_estimate IS NOT NULL THEN usage_events.cost_estimate WHEN excluded.price_known = 1 AND excluded.cost_estimate IS NOT NULL THEN excluded.cost_estimate ELSE usage_events.cost_estimate END,
        recorded_at = usage_events.recorded_at`,
    ).run(
      ensureRunRef(db, runId, at),
      taskRefOrNull(db, taskId),
      String(sessionId),
      String(messageId),
      provider,
      model,
      pricingModel,
      reasoningEffort,
      parentSessionId == null ? null : String(parentSessionId),
      rootSessionId == null ? null : String(rootSessionId),
      role,
      tier,
      currency,
      bit(priceKnown),
      bit(officialListPrice),
      bit(routeMatched),
      priceSource,
      verifiedAt,
      asInt(usage.inputTokens ?? usage.input_tokens ?? usage.input),
      asInt(usage.outputTokens ?? usage.output_tokens ?? usage.output),
      asInt(usage.cacheReadTokens ?? usage.cache_read_tokens ?? usage.cacheRead),
      asInt(usage.cacheWriteTokens ?? usage.cache_write_tokens ?? usage.cacheWrite),
      asInt(usage.reasoningTokens ?? usage.reasoning_tokens ?? usage.reasoning),
      costEstimate == null ? null : Number(costEstimate),
      priceVersion,
      at,
    )
    return { inserted: !existed, updated: existed }
  })
}

export function sumUsage(db, runId) {
  const row = db.prepare(
    `SELECT COUNT(*) AS events,
      COALESCE(SUM(input_tokens), 0) AS input_tokens,
      COALESCE(SUM(output_tokens), 0) AS output_tokens,
      COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
      COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
      COALESCE(SUM(cost_estimate), 0) AS cost_estimate,
      COALESCE(SUM(CASE WHEN price_known IS NULL OR price_known = 0 THEN 1 ELSE 0 END), 0) AS unpriced_events
     FROM usage_events WHERE run_id = ?`,
  ).get(String(runId))
  return row ?? { events: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, reasoning_tokens: 0, cost_estimate: 0 }
}

