import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODES, wbError } from '../../kernel/index.mjs'
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso, json, idOr, asInt } from './core.mjs'

export function recordOptimizerSignal(db, {
  workspaceId,
  runId = null,
  sessionId = null,
  handoffPath = null,
  ledgerPath = null,
  ledgerSha256 = null,
  finalizeDigest = null,
  itemCount = 0,
  pendingCount = 0,
  now = null,
  id = null,
} = {}) {
  if (!workspaceId) throw wbError(CODES.INVALID_CONTENT, 'optimizer signal 需要 workspaceId')
  const signalId = idOr('osig', id)
  const at = nowIso(now)
  return withWriteTx(db, () => {
  db.prepare(
    `INSERT INTO optimizer_signals(
      id, workspace_id, run_id, session_id, handoff_path, ledger_path,
      ledger_sha256, finalize_digest, item_count, pending_count, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
  ).run(
    signalId,
    String(workspaceId),
    runId == null ? null : String(runId),
    sessionId == null ? null : String(sessionId),
    handoffPath == null ? null : String(handoffPath),
    ledgerPath == null ? null : String(ledgerPath),
    ledgerSha256 == null ? null : String(ledgerSha256),
    finalizeDigest == null ? null : String(finalizeDigest),
    asInt(itemCount, 0),
    asInt(pendingCount, 0),
    at,
  )
  return { id: signalId, status: 'pending', createdAt: at }
  })
}

export function latestPendingOptimizerSignal(db) {
  return db.prepare(
    "SELECT * FROM optimizer_signals WHERE status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1",
  ).get() ?? null
}

export function acknowledgeOptimizerSignal(db, { id, status = 'acknowledged', now = null } = {}) {
  if (!id) throw wbError(CODES.INVALID_CONTENT, 'acknowledgeOptimizerSignal 需要 id')
  if (!['acknowledged', 'deferred'].includes(String(status))) throw wbError(CODES.INVALID_CONTENT, 'signal status 只能是 acknowledged / deferred')
  return withWriteTx(db, () => {
    const at = nowIso(now)
    const result = db.prepare('UPDATE optimizer_signals SET status = ?, acknowledged_at = ? WHERE id = ? AND status = ?').run(String(status), at, String(id), 'pending')
    return { id: String(id), status: String(status), updated: Number(result?.changes ?? 0) > 0, acknowledgedAt: at }
  })
}

export function createApplyGrant(db, {
  id = null,
  workspaceId,
  runId = null,
  sessionId = null,
  ledgerPath,
  ledgerSha256,
  itemIds = [],
  options = {},
  scope = {},
  expiresAt,
  createdBy = 'panel-user',
  now = null,
} = {}) {
  if (!workspaceId || !ledgerPath || !ledgerSha256 || !expiresAt) {
    throw wbError(CODES.INVALID_CONTENT, 'apply grant 需要 workspaceId / ledgerPath / ledgerSha256 / expiresAt')
  }
  const grantId = idOr('ag', id)
  return withWriteTx(db, () => {
  const at = nowIso(now)
  db.prepare(
    `INSERT INTO apply_grants(
      id, workspace_id, run_id, session_id, ledger_path, ledger_sha256,
      item_ids_json, options_json, scope_json, expires_at, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    grantId,
    String(workspaceId),
    runId == null ? null : String(runId),
    sessionId == null ? null : String(sessionId),
    String(ledgerPath),
    String(ledgerSha256),
    json(itemIds),
    json(options),
    json(scope),
    String(expiresAt),
    String(createdBy),
    at,
  )
  return { id: grantId, status: 'pending', expiresAt: String(expiresAt), createdAt: at }
  })
}

export function getApplyGrant(db, id) {
  return db.prepare('SELECT * FROM apply_grants WHERE id = ?').get(String(id)) ?? null
}

export function consumeApplyGrant(db, { id, now = null } = {}) {
  return withWriteTx(db, () => {
    const at = nowIso(now)
    const result = db.prepare('UPDATE apply_grants SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').run(at, String(id))
    return { id: String(id), consumed: Number(result?.changes ?? 0) > 0, consumedAt: at }
  })
}

export function createApplyBatch(db, {
  id = null,
  grantId,
  ledgerPath,
  ledgerSha256,
  createdBy = 'panel-user',
  now = null,
} = {}) {
  if (!grantId || !ledgerPath || !ledgerSha256) throw wbError(CODES.INVALID_CONTENT, 'apply batch 需要 grantId / ledgerPath / ledgerSha256')
  return withWriteTx(db, () => {
    const batchId = idOr('ab', id)
    const at = nowIso(now)
    db.prepare(
      `INSERT INTO apply_batches(
        id, grant_id, ledger_path, ledger_sha256, status, started_at, created_by, created_at
      ) VALUES (?, ?, ?, ?, 'running', ?, ?, ?)`,
    ).run(batchId, String(grantId), String(ledgerPath), String(ledgerSha256), at, String(createdBy), at)
    return { id: batchId, status: 'running', createdAt: at }
  })
}

export function startApplyBatch(db, {
  grantId,
  batchId = null,
  ledgerPath,
  ledgerSha256,
  createdBy = 'panel-user',
  now = null,
} = {}) {
  return withWriteTx(db, () => {
    const consumed = consumeApplyGrant(db, { id: grantId, now })
    if (!consumed.consumed) throw wbError(CODES.INVALID_CONTENT, 'apply grant 已被并发消费。')
    const batch = createApplyBatch(db, { id: batchId, grantId, ledgerPath, ledgerSha256, createdBy, now })
    return { consumed, batch }
  })
}

export function recordApplyResult(db, {
  id = null,
  batchId,
  itemId = null,
  targetKind = null,
  targetKey = null,
  field = null,
  option = null,
  expectedHash = null,
  beforeHash = null,
  afterHash = null,
  status = 'applied',
  receipt = null,
  errorText = null,
  now = null,
} = {}) {
  if (!batchId) throw wbError(CODES.INVALID_CONTENT, 'apply result 需要 batchId')
  return withWriteTx(db, () => {
    const resultId = idOr('ar', id)
    const at = nowIso(now)
    db.prepare(
      `INSERT INTO apply_results(
        id, batch_id, item_id, target_kind, target_key, field, option,
        expected_hash, before_hash, after_hash, status, receipt_json, error_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      resultId,
      String(batchId),
      itemId == null ? null : String(itemId),
      targetKind == null ? null : String(targetKind),
      targetKey == null ? null : String(targetKey),
      field == null ? null : String(field),
      option == null ? null : String(option),
      expectedHash == null ? null : String(expectedHash),
      beforeHash == null ? null : String(beforeHash),
      afterHash == null ? null : String(afterHash),
      String(status),
      json(receipt),
      errorText == null ? null : String(errorText),
      at,
    )
    return { id: resultId, status: String(status), createdAt: at }
  })
}

export function finishApplyBatch(db, { id, status = 'applied', errorCode = null, errorText = null, result = null, now = null } = {}) {
  if (!id) throw wbError(CODES.INVALID_CONTENT, 'finishApplyBatch 需要 id')
  return withWriteTx(db, () => {
    const at = nowIso(now)
    db.prepare(
      'UPDATE apply_batches SET status = ?, finished_at = ?, error_code = ?, error_text = ?, result_json = ? WHERE id = ?',
    ).run(String(status), at, errorCode == null ? null : String(errorCode), errorText == null ? null : String(errorText), json(result), String(id))
    return { id: String(id), status: String(status), finishedAt: at }
  })
}

export function completeApplyBatch(db, {
  batchId,
  results = [],
  status = 'applied',
  errorCode = null,
  errorText = null,
  result = null,
  now = null,
} = {}) {
  return withWriteTx(db, () => {
    const recorded = (Array.isArray(results) ? results : []).map((item) => recordApplyResult(db, { batchId, ...item, now }))
    const finished = finishApplyBatch(db, { id: batchId, status, errorCode, errorText, result, now })
    return { recorded, finished }
  })
}

export function loadWorkTicketStore(db) {
  const rows = db.prepare('SELECT ticket_key, cwd, file, holder_json, waiting_json, history_json FROM work_tickets').all()
  const files = {}
  for (const row of rows) {
    let holder = null
    let waiting = []
    let history = []
    try { holder = row.holder_json ? JSON.parse(row.holder_json) : null } catch { holder = null }
    try { waiting = row.waiting_json ? JSON.parse(row.waiting_json) : [] } catch { waiting = [] }
    try { history = row.history_json ? JSON.parse(row.history_json) : [] } catch { history = [] }
    files[row.ticket_key] = { holder, waiting, history, ...(row.cwd ? { cwd: row.cwd } : {}), ...(row.file ? { file: row.file } : {}) }
  }
  return { version: 1, files }
}

export function replaceWorkTicketStore(db, store, { now = null } = {}) {
  const at = nowIso(now)
  return withWriteTx(db, () => {
    db.prepare('DELETE FROM work_tickets').run()
    const insert = db.prepare(
      'INSERT INTO work_tickets(ticket_key, cwd, file, holder_json, waiting_json, history_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    for (const [key, entry] of Object.entries(store?.files ?? {})) {
      insert.run(
        String(key),
        entry?.cwd == null ? null : String(entry.cwd),
        entry?.file == null ? null : String(entry.file),
        entry?.holder == null ? null : JSON.stringify(entry.holder),
        JSON.stringify(Array.isArray(entry?.waiting) ? entry.waiting : []),
        JSON.stringify(Array.isArray(entry?.history) ? entry.history : []),
        at,
      )
    }
    return { ok: true, count: Object.keys(store?.files ?? {}).length, updatedAt: at }
  })
}

export function createCompleterGrant(db, {
  id = null,
  workspaceId,
  runId = null,
  sessionId = null,
  handoffPath,
  decisionRef,
  scope = {},
  expiresAt,
  createdBy = 'panel-user',
  now = null,
} = {}) {
  if (!workspaceId || !handoffPath || !decisionRef || !expiresAt) {
    throw wbError(CODES.INVALID_CONTENT, 'completer grant 需要 workspaceId / handoffPath / decisionRef / expiresAt')
  }
  const grantId = idOr('cg', id)
  return withWriteTx(db, () => {
  const at = nowIso(now)
  db.prepare(
    `INSERT INTO completer_grants(
      id, workspace_id, run_id, session_id, handoff_path, decision_ref,
      scope_json, expires_at, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    grantId,
    String(workspaceId),
    runId == null ? null : String(runId),
    sessionId == null ? null : String(sessionId),
    String(handoffPath),
    String(decisionRef),
    json(scope),
    String(expiresAt),
    String(createdBy),
    at,
  )
  return { id: grantId, status: 'pending', expiresAt: String(expiresAt), createdAt: at }
  })
}

export function getCompleterGrant(db, id) {
  return db.prepare('SELECT * FROM completer_grants WHERE id = ?').get(String(id)) ?? null
}

export function consumeCompleterGrant(db, { id, now = null } = {}) {
  return withWriteTx(db, () => {
    const at = nowIso(now)
    const result = db.prepare('UPDATE completer_grants SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').run(at, String(id))
    return { id: String(id), consumed: Number(result?.changes ?? 0) > 0, consumedAt: at }
  })
}

/* ═══════════ 运行 / 任务 ═══════════ */

