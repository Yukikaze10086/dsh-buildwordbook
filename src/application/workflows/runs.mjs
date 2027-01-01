// 运行/任务清单接线（2026-12-25）。
//
// 目标：把 delegateStart / wb_expert_start / finalize 的真实阶段写入控制面 DB，
// 让运行有可查询的任务节点、依赖、租约和 verified receipt。canon/交接包仍是内容真相，
// 这里只同步“运行到了哪里”。

import { portOf } from '../../ports/index.mjs'
const pluginDb = portOf('pluginDb')
const {
  addTaskEdge,
  closePluginDb,
  createRun,
  createTask,
  ensureWorkspace,
  finishRun,
  getRun,
  leaseTask,
  listTasks,
  openPluginDb,
  recordReceipt,
  recordRunEvent,
  recordOptimizerSignal: dbRecordOptimizerSignal,
  latestPendingOptimizerSignal: dbLatestPendingOptimizerSignal,
  acknowledgeOptimizerSignal: dbAcknowledgeOptimizerSignal,
  resumableTasks,
  startRun,
  recordAuditEvent,
} = pluginDb
import { pluginDataDir } from '../../domain/runtime/index.mjs'
import { CODES, wbError, nowIso } from '../../kernel/index.mjs'

function expertTaskId(runId, role) {
  return `${runId}:expert:${role}`
}

function withDb({ dataDir = null, cwd = null, now = null }, fn) {
  const dir = dataDir ?? pluginDataDir()
  if (!dir) return null
  const db = openPluginDb({ dataDir: dir, roots: cwd ? [cwd] : [], now })
  try {
    return fn(db)
  } finally {
    closePluginDb(db)
  }
}

function ensureRunAndWorkspace(db, { cwd, runId, sessionId = null, groupId = null, task = null, now = null }) {
  const workspaceId = ensureWorkspace(db, { rootPath: cwd, now })
  let run = getRun(db, runId)
  if (run && (run.status === 'external' || run.workspace_id === '__external_refs__')) {
    // 占位运行被真实运行认领：补真实 workspace/session/goal 等归因字段。
    const at = nowIso(now)
    db.prepare(
      `UPDATE runs SET workspace_id = ?, group_id = COALESCE(?, group_id), session_id = COALESCE(?, session_id),
        goal_text = COALESCE(?, goal_text), taskbook_path = COALESCE(?, taskbook_path), mode = COALESCE(?, mode),
        tier = COALESCE(?, tier), experts_json = COALESCE(?, experts_json), contract_json = COALESCE(?, contract_json),
        status = 'pending', updated_at = ? WHERE id = ?`,
    ).run(
      String(workspaceId), groupId ?? task?.group?.gid ?? null, sessionId == null ? null : String(sessionId),
      typeof task?.instruction === 'string' ? task.instruction.slice(0, 4000) : null,
      task?.taskPath ?? null, task?.mode ?? null, task?.tier ?? null,
      task?.experts == null ? null : JSON.stringify(task.experts), task?.contract == null ? null : JSON.stringify(task.contract),
      at, String(runId),
    )
    run = getRun(db, runId)
  }
  if (!run) {
    createRun(db, {
      id: runId,
      workspaceId,
      groupId: groupId ?? task?.group?.gid ?? null,
      sessionId,
      goal: typeof task?.instruction === 'string' ? task.instruction.slice(0, 4000) : null,
      taskbookPath: task?.taskPath ?? null,
      mode: task?.mode ?? null,
      tier: task?.tier ?? null,
      experts: task?.experts ?? null,
      contract: task?.contract ?? null,
      now,
    })
    run = getRun(db, runId)
  }
  return { workspaceId, run }
}

function ensureExpertTask(db, { runId, role, groupId = null, now = null, maxAttempts = 3 }) {
  const id = expertTaskId(runId, role)
  const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(id)
  if (!existing) {
    createTask(db, {
      runId,
      id,
      kind: 'expert',
      title: role,
      spec: { role, expertPhase: true },
      sourcePath: null,
      sourceRange: null,
      maxAttempts,
      now,
    })
  }
  return id
}

export function recordDelegateRun({ dataDir = null, cwd, runId, sessionId = null, task = null, now = null } = {}) {
  if (!cwd || !runId) throw new Error('workflow run 需要 cwd/runId')
  return withDb({ dataDir, cwd, now }, (db) => {
    const { workspaceId, run } = ensureRunAndWorkspace(db, { cwd, runId, sessionId, task, now })
    if (run?.status === 'pending' || !run?.started_at) startRun(db, { runId, now })
    if (task?.handoffPath && task?.handoffSha256) {
      const at = new Date().toISOString()
      db.prepare('INSERT INTO trusted_handoffs(handoff_path, run_id, handoff_sha256, workspace_id, group_id, owner_session_id, started_roles_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(handoff_path) DO UPDATE SET run_id=excluded.run_id, handoff_sha256=excluded.handoff_sha256, workspace_id=excluded.workspace_id, group_id=excluded.group_id, owner_session_id=excluded.owner_session_id, updated_at=excluded.updated_at').run(String(task.handoffPath), runId, String(task.handoffSha256), workspaceId, task?.group?.gid ?? null, sessionId ?? null, '[]', at, at)
    }
    recordAuditEvent(db, { workspaceId, runId, sessionId, actor: 'host', type: 'delegation.recorded', data: { requestId: task?.requestId ?? runId, group: task?.group?.gid ?? null }, now })
    if (sessionId) {
      const at = new Date().toISOString()
      const requestId = String(task?.requestId ?? runId)
      db.prepare('INSERT INTO delegations(id, run_id, session_id, request_id, workspace_id, group_id, handoff_path, handoff_sha256, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(session_id, request_id) DO UPDATE SET run_id=excluded.run_id, workspace_id=excluded.workspace_id, group_id=excluded.group_id, handoff_path=excluded.handoff_path, handoff_sha256=excluded.handoff_sha256, status=excluded.status, updated_at=excluded.updated_at').run(String(runId), runId, String(sessionId), requestId, task?.workspaceId ?? null, task?.group?.gid ?? null, task?.handoffPath ?? null, task?.handoffSha256 ?? null, 'pending', at, at)
    }    const experts = task?.experts ?? {}
    const roles = ['curator', 'optimizer'].filter((role) => experts[role] === true)
    let prev = null
    for (const role of roles) {
      const id = ensureExpertTask(db, { runId, role, groupId: task?.group?.gid ?? null, now })
      if (prev) addTaskEdge(db, { runId, fromTaskId: prev, toTaskId: id })
      prev = id
    }
    return { ok: true, runId, tasks: roles.map((role) => expertTaskId(runId, role)) }
  })
}

/**
 * 专家子代理真正启动时：确保 run/task 存在并把任务租入 running。
 * 不把启动当作完成；完成必须等 finalize 写 verified receipt。
 */
export function recordExpertStarted({ dataDir = null, cwd, runId, role, childId = null, handoffPath = null, now = null } = {}) {
  if (!cwd || !runId || !role) throw new Error('expert start 需要 cwd/runId/role')
  return withDb({ dataDir, cwd, now }, (db) => {
    const { run } = ensureRunAndWorkspace(db, { cwd, runId, now })
    if (run?.status === 'pending' || !run?.started_at) startRun(db, { runId, now })
    const taskId = ensureExpertTask(db, { runId, role, now })
    const lease = leaseTask(db, { taskId, leaseOwner: childId ?? role, now })
    {
      const at = new Date().toISOString()
      const activationId = childId ?? `${runId}:${role}`
      db.prepare('INSERT INTO expert_activations(id, run_id, role, child_session_id, label, status, handoff_path, keep_alive, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET run_id=excluded.run_id, role=excluded.role, child_session_id=excluded.child_session_id, status=excluded.status, handoff_path=excluded.handoff_path, updated_at=excluded.updated_at').run(activationId, runId, role, childId, role, 'running', handoffPath, 0, at, at)
    }    recordAuditEvent(db, { workspaceId: run?.workspace_id ?? null, runId, sessionId: null, actor: childId ?? role, type: 'expert.started', data: { role, childId, handoffPath }, now })
    recordRunEvent(db, {
      runId,
      taskId,
      type: 'expert.started',
      actor: childId ?? role,
      data: { role, childId, handoffPath, lease },
      now,
    })
    return { ok: Boolean(lease?.ok), taskId, lease }
  })
}

/**
 * finalize 成功后写 verified receipt；所有专家任务都 verified 时把 run 收束。
 * validator 由 finalize 调用方给出（curator.finalize / optimizer.finalize）。
 */
export function recordExpertFinalized({
  dataDir = null,
  cwd,
  runId,
  role,
  validator,
  artifactPaths = [],
  digest = null,
  now = null,
} = {}) {
  if (!cwd || !runId || !role) throw new Error('expert finalize 需要 cwd/runId/role')
  return withDb({ dataDir, cwd, now }, (db) => {
    ensureRunAndWorkspace(db, { cwd, runId, now })
    const taskId = ensureExpertTask(db, { runId, role, now })
    { const at = new Date().toISOString(); db.prepare('UPDATE expert_activations SET status=?, updated_at=? WHERE run_id=? AND role=?').run('completed', at, runId, role) }
    const receipt = recordReceipt(db, {
      taskId,
      status: 'verified',
      validator: validator ?? `${role}.finalize`,
      validatorVersion: '2.2.1',
      artifactPaths: Array.isArray(artifactPaths) ? artifactPaths : [artifactPaths].filter(Boolean),
      artifactDigest: digest,
      now,
    })
    recordAuditEvent(db, { workspaceId: null, runId, sessionId: null, actor: 'host', type: 'expert.verified', data: { role, validator: validator ?? `${role}.finalize`, digest }, now })
    recordRunEvent(db, {
      runId,
      taskId,
      type: 'expert.verified',
      actor: 'host',
      data: { role, validator: receipt.validator ?? validator, digest },
      now,
    })
    const tasks = listTasks(db, runId)
    const expertTasks = tasks.filter((item) => item.kind === 'expert')
    if (expertTasks.length > 0 && expertTasks.every((item) => item.status === 'verified')) {
      finishRun(db, { runId, status: 'completed', now })
    }
    return { ok: true, taskId, receipt }
  })
}

/**
 * 子代理被释放/手动结束：记生命周期事件。
 * 只有仍在 running 的未完成专家任务才转为 failed（可恢复重试）；已 verified 的任务不动。
 */
export function recordExpertReleased({ dataDir = null, cwd, runId, role, childId = null, reason = 'release', now = null } = {}) {
  if (!cwd || !runId || !role) return null
  return withDb({ dataDir, cwd, now }, (db) => {
    const taskId = expertTaskId(runId, role)
    const task = db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)
    if (!task) return { ok: false, missing: true }
    if (task.status === 'running') {
      recordReceipt(db, {
        taskId,
        status: 'failed',
        validator: 'expert.release',
        validatorVersion: '2.2.1',
        artifactPaths: [],
        errorCode: 'EXPERT_RELEASED',
        errorText: String(reason ?? 'release'),
        now,
      })
    }
    { const at = new Date().toISOString(); db.prepare('UPDATE expert_activations SET status=?, updated_at=?, released_at=? WHERE run_id=? AND role=?').run('released', at, at, runId, role) }
    recordAuditEvent(db, { workspaceId: null, runId, sessionId: null, actor: childId ?? role, type: 'expert.released', data: { role, childId, reason }, now })
    recordRunEvent(db, {
      runId,
      taskId,
      type: 'expert.released',
      actor: childId ?? role,
      data: { role, childId, reason, previous: task.status },
      now,
    })
    return { ok: true, taskId, previous: task.status }
  })
}

/** optimizer finalize 成功并写盘后登记弹窗信号（控制面 DB）。 */
export function recordOptimizerSignal({
  dataDir = null,
  cwd,
  runId,
  sessionId = null,
  handoffPath = null,
  ledgerPath = null,
  ledgerSha256 = null,
  finalizeDigest = null,
  itemCount = 0,
  pendingCount = 0,
  now = null,
} = {}) {
  if (!cwd || !runId) return null
  return withDb({ dataDir, cwd, now }, (db) => {
    const { workspaceId } = ensureRunAndWorkspace(db, { cwd, runId, sessionId, now })
    return dbRecordOptimizerSignal(db, {
      workspaceId,
      runId,
      sessionId,
      handoffPath,
      ledgerPath,
      ledgerSha256,
      finalizeDigest,
      itemCount,
      pendingCount,
      now,
    })
  })
}

export function latestOptimizerSignal({ dataDir = null, cwd, now = null } = {}) {
  if (!cwd) return null
  try {
    return withDb({ dataDir, cwd, now }, (db) => dbLatestPendingOptimizerSignal(db))
  } catch {
    return null
  }
}

export function acknowledgeOptimizerSignal({ dataDir = null, cwd, id, status = 'acknowledged', now = null } = {}) {
  if (!cwd || !id) return null
  return withDb({ dataDir, cwd, now }, (db) => dbAcknowledgeOptimizerSignal(db, { id, status, now }))
}

