// 插件控制面：组级清单快照（权威组清单 + 跨组候选索引）与按工作区/组隔离的存储。
import { withWriteTx } from '../sqlite/index.mjs'
import { nowIso } from './core.mjs'

export function saveInventorySnapshot(db, { workspaceId, groupId = '*', kind = 'candidates', payload, now = null } = {}) {
  if (!workspaceId || !kind || !payload) throw new Error('inventory snapshot 需要 workspaceId / kind / payload')
  const at = nowIso(now)
  return withWriteTx(db, () => {
    db.prepare(`INSERT INTO inventory_snapshots(workspace_id, group_id, kind, payload_json, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(workspace_id, group_id, kind) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at`)
      .run(String(workspaceId), String(groupId ?? '*'), String(kind), JSON.stringify(payload), at)
    return { workspaceId: String(workspaceId), groupId: String(groupId ?? '*'), kind: String(kind), updatedAt: at }
  })
}

export function loadInventorySnapshot(db, { workspaceId, groupId = '*', kind = 'candidates' } = {}) {
  if (!workspaceId) return null
  const row = db.prepare('SELECT payload_json, updated_at FROM inventory_snapshots WHERE workspace_id=? AND group_id=? AND kind=?').get(String(workspaceId), String(groupId ?? '*'), String(kind))
  if (!row) return null
  try { return JSON.parse(row.payload_json) } catch { return null }
}
