// r53：schema v7 setting_graph（单图谱载荷）与 relations 迁移/升级脚本（2026-12-21）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openStore, closeStore, closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { ensureSchema, SCHEMA_VERSION } from '../../src/infrastructure/sqlite/index.mjs'
import {
  SETTING_GRAPH_KEY,
  readSettingGraph,
  settingGraphSummary,
  writeSettingGraph,
} from '../../src/infrastructure/sqlite/index.mjs'
import { upgradeSettingGraphs, upgradeOne } from '../../scripts/upgrade-setting-graph.mjs'

function appendLegacyRows(db, { relation = true } = {}) {
  const now = new Date().toISOString()
  const insert = db.prepare(`INSERT INTO entries(
    sid, entry_key, group_id, category_code, file_code, name, category_id, section_path,
    parent_sid, level, ord, file, start_line, end_line, brief, mtime_ms, size, hash,
    created_at, updated_at, deleted_at, current_rev
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  insert.run('SID0000001', 'a'.repeat(16), '00', '0', '0', '甲', 'world', '', null, 1, 0, '甲.txt', 1, 2, '甲简介', 1, 10, 'h1', now, now, null, 0)
  insert.run('SID0000002', 'b'.repeat(16), '00', '0', '0', '乙', 'world', '', null, 1, 1, '乙.txt', 1, 2, '乙简介', 1, 10, 'h2', now, now, null, 0)
  if (relation) {
    db.prepare('INSERT INTO relations(group_id, source_sid, target_sid, core, label, reason, origin, confidence, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('00', 'SID0000001', 'SID0000002', 'part-of', '上位', '甲属于乙体系', 'agent', 1.0, now)
  }
  return now
}

export const suite = {
  name: 'r53/schema v7 setting_graph（单图谱载荷 · relations 迁移 · 升级脚本 · 幂等）',
  layer: 'store',
  kind: 'new',
  batch: 'R53',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-setting-graph-'))
    const file = path.join(tmp, '设定.db')
    try {
      t.eq(SCHEMA_VERSION, 7, 'schema 版本为 v7')
      let db = openStore({ file })
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name)
      t.eq(tables.includes('setting_graph'), true, '新库 DDL 含 setting_graph 表')
      t.eq(tables.filter((name) => ['frameworks', 'framework_bindings', 'framework_relations', 'entry_tags'].includes(name)).length, 0, '没有新增四张框架业务表')
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value), 7, 'meta.schema_version=7')
      t.eq(settingGraphSummary(db).exists, false, '新库 setting_graph 尚未生成（由升级/优化专家产出）')

      appendLegacyRows(db)
      // 模拟 v6 旧库：v6 没有 setting_graph 表。
      db.exec('DROP TABLE setting_graph')
      db.prepare("UPDATE meta SET value='6' WHERE key='schema_version'").run()
      closeStore(db)

      // v6 → v7 自动迁移：建表并从旧 relations 生成 setting_graph 载荷。
      db = openStore({ file })
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value), 7, 'v6 打开后自动升到 v7')
      t.eq(Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='setting_graph'").get()), true, 'v6→v7 自动建 setting_graph')
      const graph = readSettingGraph(db)
      t.eq(graph?.graphKey, SETTING_GRAPH_KEY, 'setting_graph 默认 graph_key=setting-graph')
      t.eq(graph?.rev, 1, '迁移初始 rev=1')
      t.eq(graph?.payload?.nodes?.length, 2, '载荷包含 2 个 setting 节点')
      t.eq(graph?.payload?.edges?.length, 1, '载荷包含 1 条 setting-relation 边')
      t.eq(graph.payload.nodes[0].id, 'sid:SID0000001', '节点用稳定 sid:<sid> 作为 id')
      t.eq(graph.payload.nodes[0].kind, 'setting', '节点 kind=setting')
      t.eq(graph.payload.edges[0].kind, 'setting-relation', '实体关系边 kind=setting-relation')
      t.eq(graph.payload.edges[0].relation, 'part-of', '实体关系边保留原 core=part-of')
      t.eq(graph.payload.edges[0].status, 'confirmed', '从 relations 迁入的实体关系为 confirmed')
      t.ok(typeof graph.digest === 'string' && graph.digest.length === 64, '载荷带 sha256 digest')

      const revAfter = graph.rev
      ensureSchema(db)
      t.eq(readSettingGraph(db).rev, revAfter, '再次 ensureSchema 不重写 setting_graph')
      closeStore(db)

      // 幂等升级脚本 dry-run / 已迁移库无变化。
      const dry = upgradeSettingGraphs({ dbs: [file], apply: false })
      t.eq(dry[0]?.action, 'dry-run', '升级脚本默认 dry-run')
      t.eq(dry[0]?.before?.graph?.nodes, 2, 'dry-run 只读看到 setting_graph 载荷')
      const applyNoop = upgradeOne(file, { apply: true })
      t.eq(applyNoop.action, 'ensure-schema', '已迁移库 apply 不重写图谱')
      t.eq(applyNoop.after?.rev, revAfter, '已迁移库 rev 不变')

      // 用当前 relations 刷新 setting-relation 边；保留已有框架节点/标注（未来优化专家产物）。
      db = openStore({ file })
      const current = readSettingGraph(db).payload
      current.nodes.push({ id: 'f-proto', kind: 'framework', name: '主角方', facets: { perspective: ['camp'] }, status: 'proposed' })
      current.edges.push({ id: 'bind-1', kind: 'framework-binding', from: 'sid:SID0000001', to: 'f-proto', mode: 'known-in', status: 'proposed' })
      current.tags.push({ target: 'sid:SID0000001', kind: 'protected-blank', status: 'observed' })
      const tagged = writeSettingGraph(db, current, { actor: 'test', reason: '加入框架/标注保留测试' })
      t.eq(tagged.rev, revAfter + 1, 'setting_graph 版本按 rev 追加')
      // 添加一条旧 relations 表的关系后，--rebuild 只刷新 setting-relation 部分。
      db.prepare('INSERT INTO relations(group_id, source_sid, target_sid, core, label, reason, origin, confidence, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run('00', 'SID0000002', 'SID0000001', 'opposes', '对立', '乙与甲对立', 'agent', 1.0, new Date().toISOString())
      closeStore(db)
      const rebuilt = upgradeOne(file, { apply: true, rebuild: true })
      t.eq(rebuilt.action, 'rebuild-setting-graph', '--rebuild 走刷新路径')
      db = openStore({ file })
      const after = readSettingGraph(db).payload
      t.eq(after.nodes.some((node) => node.id === 'f-proto' && node.kind === 'framework'), true, 'rebuild 保留框架节点')
      t.eq(after.edges.some((edge) => edge.kind === 'framework-binding' && edge.id === 'bind-1'), true, 'rebuild 保留框架绑定边')
      t.eq(after.tags.some((tag) => tag.kind === 'protected-blank'), true, 'rebuild 保留结构标注')
      t.eq(after.edges.filter((edge) => edge.kind === 'setting-relation').length, 2, 'rebuild 用当前 relations 刷新实体关系边')
      closeStore(db)
    } finally {
      try {
        closeAllStores()
      } catch {
        /* ignore */
      }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
