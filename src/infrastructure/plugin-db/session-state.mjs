// 会话/工作区状态（2026-12-30）：按会话存储 CWD、组绑定、任务书指纹与清单勾选，避免跨会话污染。
import path from 'node:path'
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso } from './core.mjs'

function normCwd(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const abs = path.resolve(text)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function parseChecked(text) {
  try {
    const raw = JSON.parse(String(text ?? '{}'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out = {}
    for (const [key, value] of Object.entries(raw)) if (value === true && String(key).trim()) out[String(key)] = true
    return out
  } catch { return {} }
}

function checkedMapOf(checked) {
  const out = {}
  if (Array.isArray(checked)) {
    for (const key of checked) if (typeof key === 'string' && key.trim()) out[key.trim()] = true
  } else if (checked && typeof checked === 'object') {
    for (const [key, value] of Object.entries(checked)) if (value === true && String(key).trim()) out[String(key)] = true
  }
  return out
}

function rowToState(row) {
  if (!row) return null
  return {
    sessionId: row.session_id,
    workspaceId: row.workspace_id,
    cwd: row.cwd,
    groupId: row.group_id,
    taskbookPath: row.taskbook_path,
    taskbookSha256: row.taskbook_sha256,
    taskbookGroupId: row.taskbook_group_id,
    taskbookAt: row.taskbook_at,
    checked: parseChecked(row.checked_json),
    checkedAt: row.checked_at,
    updatedAt: row.updated_at,
  }
}

export function getSessionState(db, { sessionId } = {}) {
  const id = String(sessionId ?? '').trim()
  if (!id) return null
  return rowToState(db.prepare('SELECT * FROM session_states WHERE session_id = ?').get(id))
}

export function syncSessionState(db, { sessionId, cwd, workspaceId = null, now = null } = {}) {
  const id = String(sessionId ?? '').trim()
  const target = String(cwd ?? '').trim()
  if (!id || !target) return null
  const at = nowIso(now)
  return withWriteTx(db, () => {
    const row = db.prepare('SELECT * FROM session_states WHERE session_id = ?').get(id)
    if (!row) {
      db.prepare('INSERT INTO session_states(session_id, workspace_id, cwd, checked_json, updated_at) VALUES (?,?,?,?,?)')
        .run(id, workspaceId == null ? null : String(workspaceId), target, '{}', at)
      return { changed: false, created: true, state: getSessionState(db, { sessionId: id }) }
    }
    const changed = normCwd(row.cwd) !== normCwd(target)
    if (changed) {
      const released = {
        previousCwd: row.cwd,
        groupId: row.group_id,
        taskbookPath: row.taskbook_path,
        taskbookSha256: row.taskbook_sha256,
        checkedCount: Object.keys(parseChecked(row.checked_json)).length,
      }
      db.prepare(`UPDATE session_states SET workspace_id = ?, cwd = ?, group_id = NULL,
        taskbook_path = NULL, taskbook_sha256 = NULL, taskbook_group_id = NULL, taskbook_at = NULL,
        checked_json = '{}', checked_at = NULL, updated_at = ? WHERE session_id = ?`)
        .run(workspaceId == null ? row.workspace_id : String(workspaceId), target, at, id)
      return { changed: true, previousCwd: row.cwd, cwd: target, released, state: getSessionState(db, { sessionId: id }) }
    }
    db.prepare('UPDATE session_states SET workspace_id = COALESCE(?, workspace_id), cwd = ?, updated_at = ? WHERE session_id = ?')
      .run(workspaceId == null ? null : String(workspaceId), target, at, id)
    return { changed: false, previousCwd: row.cwd, cwd: target, state: getSessionState(db, { sessionId: id }) }
  })
}

export function setSessionGroup(db, { sessionId, groupId = null, now = null } = {}) {
  const id = String(sessionId ?? '').trim()
  if (!id) return null
  const row = db.prepare('SELECT session_id FROM session_states WHERE session_id = ?').get(id)
  if (!row) return null
  const at = nowIso(now)
  db.prepare('UPDATE session_states SET group_id = ?, updated_at = ? WHERE session_id = ?')
    .run(groupId == null ? null : String(groupId), at, id)
  return getSessionState(db, { sessionId: id })
}

export function saveSessionChecked(db, { sessionId, cwd, workspaceId = null, checked = [], now = null } = {}) {
  const id = String(sessionId ?? '').trim()
  const target = String(cwd ?? '').trim()
  if (!id || !target) return null
  const at = nowIso(now)
  const map = checkedMapOf(checked)
  return withWriteTx(db, () => {
    const row = db.prepare('SELECT * FROM session_states WHERE session_id = ?').get(id)
    if (!row) {
      db.prepare('INSERT INTO session_states(session_id, workspace_id, cwd, checked_json, checked_at, updated_at) VALUES (?,?,?,?,?,?)')
        .run(id, workspaceId == null ? null : String(workspaceId), target, JSON.stringify(map), at, at)
    } else if (normCwd(row.cwd) !== normCwd(target)) {
      db.prepare(`UPDATE session_states SET workspace_id = ?, cwd = ?, group_id = NULL,
        taskbook_path = NULL, taskbook_sha256 = NULL, taskbook_group_id = NULL, taskbook_at = NULL,
        checked_json = ?, checked_at = ?, updated_at = ? WHERE session_id = ?`)
        .run(workspaceId == null ? row.workspace_id : String(workspaceId), target, JSON.stringify(map), at, at, id)
    } else {
      db.prepare('UPDATE session_states SET workspace_id = COALESCE(?, workspace_id), checked_json = ?, checked_at = ?, updated_at = ? WHERE session_id = ?')
        .run(workspaceId == null ? null : String(workspaceId), JSON.stringify(map), at, at, id)
    }
    return { sessionId: id, cwd: target, checked: map, saved: Object.keys(map).length, checkedAt: at }
  })
}

export function loadSessionChecked(db, { sessionId, cwd = null } = {}) {
  const id = String(sessionId ?? '').trim()
  if (!id) return null
  const row = db.prepare('SELECT cwd, checked_json FROM session_states WHERE session_id = ?').get(id)
  if (!row) return {}
  if (cwd && normCwd(row.cwd) !== normCwd(cwd)) return {}
  return parseChecked(row.checked_json)
}

export function saveSessionTaskbook(db, { sessionId, cwd, workspaceId = null, taskbookPath, taskbookSha256, groupId = null, now = null } = {}) {
  const id = String(sessionId ?? '').trim()
  const target = String(cwd ?? '').trim()
  if (!id || !target) return null
  const at = nowIso(now)
  return withWriteTx(db, () => {
    const row = db.prepare('SELECT session_id FROM session_states WHERE session_id = ?').get(id)
    if (!row) {
      db.prepare(`INSERT INTO session_states(session_id, workspace_id, cwd, group_id, taskbook_path, taskbook_sha256, taskbook_group_id, taskbook_at, checked_json, updated_at)
        VALUES (?,?,?,?,?,?,?,?, '{}', ?)`)
        .run(id, workspaceId == null ? null : String(workspaceId), target, groupId == null ? null : String(groupId), taskbookPath == null ? null : String(taskbookPath), taskbookSha256 == null ? null : String(taskbookSha256), groupId == null ? null : String(groupId), at, at)
    } else {
      db.prepare(`UPDATE session_states SET workspace_id = COALESCE(?, workspace_id), cwd = ?, taskbook_path = ?, taskbook_sha256 = ?, taskbook_group_id = ?, taskbook_at = ?, updated_at = ? WHERE session_id = ?`)
        .run(workspaceId == null ? null : String(workspaceId), target, taskbookPath == null ? null : String(taskbookPath), taskbookSha256 == null ? null : String(taskbookSha256), groupId == null ? null : String(groupId), at, at, id)
    }
    return getSessionState(db, { sessionId: id })
  })
}

export function findTaskbookSessions(db, { cwd, taskbookSha256 } = {}) {
  if (!cwd || !taskbookSha256) return []
  const rows = db.prepare('SELECT * FROM session_states WHERE taskbook_sha256 = ?').all(String(taskbookSha256))
  return rows.filter((row) => normCwd(row.cwd) === normCwd(cwd)).map(rowToState)
}

export function clearSessionTaskbook(db, { sessionId, now = null } = {}) {
  const id = String(sessionId ?? '').trim()
  if (!id) return null
  const at = nowIso(now)
  db.prepare('UPDATE session_states SET taskbook_path = NULL, taskbook_sha256 = NULL, taskbook_group_id = NULL, taskbook_at = NULL, updated_at = ? WHERE session_id = ?')
    .run(at, id)
  return getSessionState(db, { sessionId: id })
}
