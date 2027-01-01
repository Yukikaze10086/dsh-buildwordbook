// EX-01 声明意图/权威台账的控制面 DB 镜像（工作区文件仍是可见台账，DB 为可查询副本）。
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso } from './core.mjs'

function parseItem(row) {
  if (!row) return null
  try { const item = JSON.parse(String(row.item_json ?? '{}')); return item && typeof item === 'object' ? item : null } catch { return null }
}

export function saveDeclaration(db, { workspaceId = null, groupId = null, item = null, now = null } = {}) {
  if (!db || !item?.id) return null
  const at = nowIso(now)
  const row = {
    id: String(item.id),
    workspace_id: workspaceId == null ? null : String(workspaceId),
    group_id: groupId == null ? null : String(groupId),
    path: String(item.path ?? ''),
    intent: String(item.intent ?? 'unknown'),
    authority: String(item.authority ?? 'provisional'),
    status: item.status == null ? null : String(item.status),
    item_json: JSON.stringify(item),
    updated_at: at,
  }
  return withWriteTx(db, () => {
    db.prepare(`INSERT INTO declarations(id, workspace_id, group_id, path, intent, authority, status, item_json, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET workspace_id=excluded.workspace_id, group_id=excluded.group_id, path=excluded.path,
        intent=excluded.intent, authority=excluded.authority, status=excluded.status, item_json=excluded.item_json, updated_at=excluded.updated_at`).run(
      row.id, row.workspace_id, row.group_id, row.path, row.intent, row.authority, row.status, row.item_json, row.updated_at,
    )
    return item
  })
}

export function listDeclarations(db, { workspaceId = null, groupId = null } = {}) {
  if (!db) return []
  try {
    const rows = db.prepare('SELECT * FROM declarations ORDER BY updated_at DESC, id DESC').all()
    return rows.filter((row) => (workspaceId == null || row.workspace_id === String(workspaceId)) && (groupId == null || row.group_id === String(groupId))).map(parseItem).filter(Boolean)
  } catch { return [] }
}

export function getDeclaration(db, { id } = {}) {
  if (!db || !id) return null
  try { return parseItem(db.prepare('SELECT * FROM declarations WHERE id = ?').get(String(id))) } catch { return null }
}
