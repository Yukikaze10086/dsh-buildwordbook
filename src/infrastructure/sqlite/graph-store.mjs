// setting_graph：每组的持久图谱载荷（2026-12-21，schema v7）。
//
// 设计约定：
//   · 每个组库一份 setting_graph（graph_key = 'setting-graph'），按 rev 追加版本；
//   · payload 是 JSON：nodes / edges / tags；未来框架节点、框架绑定边、框架关系边都放在这里；
//   · 实体关系从旧 relations 表迁移时，节点 id 用 `sid:<sid>`，边 kind 用 `setting-relation`；
//   · 不在这里读 schema.mjs（schema 升级会调用本模块），避免循环依赖。
import crypto from 'node:crypto'

export const SETTING_GRAPH_KEY = 'setting-graph'
export const SETTING_GRAPH_PAYLOAD_VERSION = 1

export function emptySettingGraphPayload() {
  return { version: SETTING_GRAPH_PAYLOAD_VERSION, nodes: [], edges: [], tags: [], claims: [] }
}

function nowIso(now) {
  if (typeof now === 'function') return now()
  return now ?? new Date().toISOString()
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text ?? '')).digest('hex')
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name))
}

/** 从旧 entries + relations 生成图谱载荷（只做一次性迁移/显式重建，不是运行时派生路径）。 */
export function buildSettingGraphFromLegacy(db, { now = null } = {}) {
  const payload = emptySettingGraphPayload()
  const live = new Set()
  if (tableExists(db, 'entries')) {
    for (const row of db.prepare('SELECT * FROM entries').all()) {
      if (!row?.sid) continue
      if (row.deleted_at) continue
      live.add(row.sid)
      payload.nodes.push({
        id: `sid:${row.sid}`,
        kind: 'setting',
        sid: row.sid,
        title: row.name ?? row.title ?? '',
        groupId: row.group_id ?? null,
        categoryId: row.category_id ?? null,
        sectionPath: row.section_path ?? '',
        frameworks: [],
      })
    }
  }
  if (tableExists(db, 'relations')) {
    for (const row of db.prepare('SELECT * FROM relations').all()) {
      if (!live.has(row.source_sid) || !live.has(row.target_sid)) continue
      payload.edges.push({
        id: `rel:${row.source_sid}:${row.target_sid}:${row.core}:${row.label ?? ''}`,
        kind: 'setting-relation',
        from: `sid:${row.source_sid}`,
        to: `sid:${row.target_sid}`,
        relation: row.core,
        label: row.label ?? '',
        groupId: row.group_id ?? null,
        reason: row.reason ?? '',
        origin: row.origin ?? null,
        confidence: row.confidence ?? null,
        status: 'confirmed',
        createdAt: row.created_at ?? null,
      })
    }
  }
  payload.migratedAt = nowIso(now)
  return payload
}

function mergeLegacyPayload(existing, legacy) {
  if (!existing) return legacy
  const oldSettings = new Map(
    (Array.isArray(existing.nodes) ? existing.nodes : [])
      .filter((node) => node?.kind === 'setting')
      .map((node) => [node.id, node]),
  )
  const nodes = [
    ...legacy.nodes.map((node) => {
      const old = oldSettings.get(node.id)
      return old ? { ...old, ...node, frameworks: Array.isArray(old.frameworks) ? old.frameworks : [] } : node
    }),
    ...(Array.isArray(existing.nodes) ? existing.nodes : []).filter((node) => node?.kind !== 'setting'),
  ]
  const edges = [
    ...(Array.isArray(existing.edges) ? existing.edges : []).filter((edge) => edge?.kind !== 'setting-relation'),
    ...legacy.edges,
  ]
  return {
    ...existing,
    ...legacy,
    nodes,
    edges,
    tags: Array.isArray(existing.tags) ? existing.tags : (legacy.tags ?? []),
    claims: Array.isArray(existing.claims) ? existing.claims : (legacy.claims ?? []),
  }
}

export function readSettingGraph(db, { graphKey = SETTING_GRAPH_KEY } = {}) {
  if (!db || !tableExists(db, 'setting_graph')) return null
  const row = db
    .prepare('SELECT graph_key, rev, payload, digest, created_at, actor, reason FROM setting_graph WHERE graph_key=? ORDER BY rev DESC LIMIT 1')
    .get(graphKey)
  if (!row) return null
  let payload
  try {
    payload = JSON.parse(row.payload)
  } catch {
    throw new Error(`setting_graph 载荷损坏：${graphKey} rev ${row.rev}`)
  }
  return {
    graphKey: row.graph_key,
    rev: Number(row.rev),
    payload,
    digest: row.digest,
    createdAt: row.created_at,
    actor: row.actor ?? null,
    reason: row.reason ?? null,
  }
}

export function writeSettingGraph(db, payload, {
  graphKey = SETTING_GRAPH_KEY,
  actor = 'system',
  reason = '',
  now = null,
} = {}) {
  if (!db || !tableExists(db, 'setting_graph')) throw new Error('setting_graph 表不存在（先升级到 schema v7）')
  const value = payload && typeof payload === 'object' ? payload : emptySettingGraphPayload()
  const json = JSON.stringify(value)
  const digest = sha256Hex(json)
  const previous = db.prepare('SELECT COALESCE(MAX(rev), 0) AS rev FROM setting_graph WHERE graph_key=?').get(graphKey)
  const rev = Number(previous?.rev ?? 0) + 1
  const createdAt = nowIso(now)
  db.prepare('INSERT INTO setting_graph(graph_key, rev, payload, digest, created_at, actor, reason) VALUES (?,?,?,?,?,?,?)').run(
    graphKey,
    rev,
    json,
    digest,
    createdAt,
    actor,
    String(reason ?? ''),
  )
  return { graphKey, rev, digest, createdAt, actor, reason: String(reason ?? ''), payload: value }
}

/** 幂等：已有 setting_graph 时保留；rebuild=true 时把旧 relations 重新并入并保留框架/标注数据。 */
export function ensureSettingGraph(db, {
  graphKey = SETTING_GRAPH_KEY,
  rebuild = false,
  actor = 'migration',
  reason = 'ensure setting graph',
  now = null,
} = {}) {
  if (!db || !tableExists(db, 'setting_graph')) {
    return { created: false, skipped: 'no-setting-graph-table', graphKey, rev: null, digest: null, nodes: 0, edges: 0, tags: 0 }
  }
  const existing = readSettingGraph(db, { graphKey })
  if (existing && !rebuild) {
    return {
      created: false,
      graphKey,
      rev: existing.rev,
      digest: existing.digest,
      nodes: existing.payload?.nodes?.length ?? 0,
      edges: existing.payload?.edges?.length ?? 0,
      tags: existing.payload?.tags?.length ?? 0,
    }
  }
  const legacy = buildSettingGraphFromLegacy(db, { now: now ?? undefined })
  const payload = existing ? mergeLegacyPayload(existing.payload, legacy) : legacy
  const written = writeSettingGraph(db, payload, { graphKey, actor, reason, now })
  return {
    created: true,
    graphKey,
    rev: written.rev,
    digest: written.digest,
    nodes: payload.nodes.length,
    edges: payload.edges.length,
    tags: payload.tags.length,
  }
}

/** 用旧 relations 重新生成/刷新 setting-relation 部分；框架节点/边/标签保留。 */
export function rebuildSettingGraphFromLegacy(db, { actor = 'migration', reason = 'rebuild setting graph from relations', now = null } = {}) {
  return ensureSettingGraph(db, { rebuild: true, actor, reason, now })
}

/** 给旧关系写入路径做兼容同步；没有 setting_graph 表时静默跳过（旧 schema 中间态/测试夹具）。 */
export function syncSettingGraphIfPresent(db, { actor = 'graph', reason = 'sync setting graph after legacy relation/entry mutation' } = {}) {
  if (!db || !tableExists(db, 'setting_graph')) return null
  return rebuildSettingGraphFromLegacy(db, { actor, reason })
}

/**
 * 从 setting_graph 读取 setting-relation 边，映射回旧 DAO.listRelations 的行形状。
 * 只服务旧 16 类实体关系；框架节点/绑定边/框架关系留给后续图谱工具。
 */
export function listSettingEdges(db, { groupId, sid = null, core = null, includeMention = false, limit = 200 } = {}) {
  const current = readSettingGraph(db)
  if (!current) return []
  const live = new Set(
    tableExists(db, 'entries')
      ? db.prepare('SELECT sid FROM entries WHERE deleted_at IS NULL').all().map((row) => row.sid)
      : [],
  )
  const out = []
  for (const edge of Array.isArray(current.payload?.edges) ? current.payload.edges : []) {
    if (edge?.kind !== 'setting-relation') continue
    if (groupId && edge.groupId !== groupId) continue
    const sourceSid = typeof edge.from === 'string' && edge.from.startsWith('sid:') ? edge.from.slice(4) : null
    const targetSid = typeof edge.to === 'string' && edge.to.startsWith('sid:') ? edge.to.slice(4) : null
    if (!sourceSid || !targetSid || !live.has(sourceSid) || !live.has(targetSid)) continue
    const relation = edge.relation ?? edge.core
    if (core && relation !== core) continue
    if (!includeMention && relation === 'mentions') continue
    if (sid && sourceSid !== sid && targetSid !== sid) continue
    out.push({
      group_id: edge.groupId ?? groupId ?? null,
      source_sid: sourceSid,
      target_sid: targetSid,
      core: relation,
      label: edge.label ?? '',
      reason: edge.reason ?? '',
      origin: edge.origin ?? 'agent',
      confidence: edge.confidence ?? 1.0,
      created_at: edge.createdAt ?? null,
    })
  }
  out.sort((a, b) => String(a.core).localeCompare(String(b.core)) || String(a.label).localeCompare(String(b.label)))
  return limit > 0 ? out.slice(0, limit) : out
}

export function countSettingEdgesByCore(db, { groupId } = {}) {
  const edges = listSettingEdges(db, { groupId, includeMention: true, limit: 0 })
  const out = {}
  for (const edge of edges) out[edge.core] = (out[edge.core] ?? 0) + 1
  return { byCore: out, total: edges.length }
}

export function settingGraphSummary(db, { graphKey = SETTING_GRAPH_KEY } = {}) {
  const current = readSettingGraph(db, { graphKey })
  if (!current) return { exists: false, graphKey, rev: null, nodes: 0, edges: 0, tags: 0, digest: null }
  const nodes = Array.isArray(current.payload?.nodes) ? current.payload.nodes : []
  const edges = Array.isArray(current.payload?.edges) ? current.payload.edges : []
  const tags = Array.isArray(current.payload?.tags) ? current.payload.tags : []
  const claims = Array.isArray(current.payload?.claims) ? current.payload.claims : []
  return {
    exists: true,
    graphKey,
    rev: current.rev,
    nodes: nodes.length,
    edges: edges.length,
    tags: tags.length,
    claims: claims.length,
    frameworkNodes: nodes.filter((node) => node?.kind === 'framework').length,
    settingRelationEdges: edges.filter((edge) => edge?.kind === 'setting-relation').length,
    frameworkBindingEdges: edges.filter((edge) => edge?.kind === 'framework-binding').length,
    frameworkRelationEdges: edges.filter((edge) => edge?.kind === 'framework-relation').length,
    digest: current.digest,
  }
}
