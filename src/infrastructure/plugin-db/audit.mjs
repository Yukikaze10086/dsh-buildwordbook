import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODES, wbError } from '../../kernel/index.mjs'
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso, json, idOr, asInt, pluginSchemaVersionOf, ensureRunRef, taskRefOrNull } from './core.mjs'

export function recordBalanceSnapshot(db, {
  accountKey = null,
  currency = null,
  balance = null,
  bonus = null,
  status = 'ok',
  errorText = null,
  queriedAt = null,
  source = 'deepseekAccount.getBalance',
} = {}) {
  const at = queriedAt ?? new Date().toISOString()
  withWriteTx(db, () => {
    db.prepare(
      `INSERT INTO balance_snapshots(
        account_key, currency, balance, bonus_json,
        status, error_text, queried_at, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(accountKey, currency, balance == null ? null : Number(balance), json(bonus), status, errorText, at, source)
  })
}

export function recordApproval(db, {
  id = null,
  kind,
  runId = null,
  taskId = null,
  subjectDigest = null,
  decision,
  note = null,
  decidedBy = 'user',
  decidedAt = null,
  expiresAt = null,
} = {}) {
  if (!kind || !decision || !decidedBy) throw wbError(CODES.INVALID_CONTENT, 'approval 需要 kind / decision / decidedBy。')
  const at = decidedAt ?? new Date().toISOString()
  const approvalId = idOr('approval', id)
  withWriteTx(db, () => {
    db.prepare(
      `INSERT INTO approvals(
        id, kind, run_id, task_id, subject_digest, decision, note,
        decided_by, decided_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(approvalId, String(kind), ensureRunRef(db, runId, at), taskRefOrNull(db, taskId), subjectDigest, String(decision), note, String(decidedBy), at, expiresAt)
  })
  return approvalId
}

export function recordAuditEvent(db, {
  workspaceId = null,
  runId = null,
  sessionId = null,
  actor = 'host',
  type,
  data = null,
  now = null,
} = {}) {
  if (!type) throw wbError(CODES.INVALID_CONTENT, 'audit event 需要 type。')
  const at = nowIso(now)
  withWriteTx(db, () => {
    db.prepare(
      'INSERT INTO audit_events(workspace_id, run_id, session_id, actor, type, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(workspaceId, runId, sessionId, actor, String(type), json(data), at)
  })
}

export function recordCostEstimate(db, {
  id = null, runId = null, scenario = 'scan', provider = null, model = null, reasoningEffort = null,
  lowCny = null, highCny = null, priceVersion = null, inputs = null, now = null,
} = {}) {
  const at = nowIso(now)
  const estimateId = idOr('estimate', id)
  withWriteTx(db, () => {
    db.prepare(
      `INSERT INTO cost_estimates(id, run_id, scenario, provider, model, reasoning_effort, low_cny, high_cny, price_version, inputs_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(estimateId, runId, String(scenario), provider, model, reasoningEffort, lowCny == null ? null : Number(lowCny), highCny == null ? null : Number(highCny), priceVersion, json(inputs), at)
  })
  return estimateId
}

export function pluginDbStatus(db) {
  return {
    schemaVersion: pluginSchemaVersionOf(db),
    workspaces: Number(db.prepare('SELECT COUNT(*) AS n FROM workspaces').get().n),
    runs: Number(db.prepare('SELECT COUNT(*) AS n FROM runs').get().n),
    tasks: Number(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n),
    verifiedTasks: Number(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status = 'verified'").get().n),
    usageEvents: Number(db.prepare('SELECT COUNT(*) AS n FROM usage_events').get().n),
    balanceSnapshots: Number(db.prepare('SELECT COUNT(*) AS n FROM balance_snapshots').get().n),
    approvals: Number(db.prepare('SELECT COUNT(*) AS n FROM approvals').get().n),
    auditEvents: Number(db.prepare('SELECT COUNT(*) AS n FROM audit_events').get().n),
  }
}

