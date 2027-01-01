// r96：控制面库 v4 约束补齐（外键/CHECK/索引）、v1/v2/v3 迁移备份、usage 幂等更新策略。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  closePluginDb, createRun, createTask, ensureWorkspace, openPluginDb, pluginDbStatus,
  recordUsageEvent, recordCostEstimate, sumUsage,
} from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r96/控制面 DB 约束与迁移（FK/CHECK · v1-v3 备份 · usage 幂等更新）',
  layer: 'store',
  kind: 'new',
  batch: 'R96',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-pdb-v4-'))
    const cwd = path.join(tmp, 'workspace')
    const dataDir = path.join(tmp, 'data')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    const file = path.join(dataDir, 'worldbook-plugin.db')
    let db = null
    try {
      db = openPluginDb({ dataDir, roots: [cwd], now: '2026-12-29T00:00:00.000Z' })
      const ws = ensureWorkspace(db, { rootPath: cwd, id: 'ws-r96' })
      const fks = (table) => db.prepare(`PRAGMA foreign_key_list(${table})`).all()
      t.ok(fks('tasks').some((row) => row.from === 'parent_task_id' && row.table === 'tasks'), 'tasks.parent_task_id 有自引用外键')
      t.ok(fks('run_events').some((row) => row.from === 'task_id' && row.table === 'tasks'), 'run_events.task_id 外键')
      t.ok(fks('usage_events').some((row) => row.from === 'run_id' && row.table === 'runs'), 'usage_events.run_id 外键')
      t.ok(fks('usage_events').some((row) => row.from === 'task_id' && row.table === 'tasks'), 'usage_events.task_id 外键')
      t.ok(fks('approvals').some((row) => row.from === 'run_id' && row.table === 'runs'), 'approvals.run_id 外键')
      t.ok(fks('approvals').some((row) => row.from === 'task_id' && row.table === 'tasks'), 'approvals.task_id 外键')
      t.eq(db.prepare('PRAGMA foreign_key_check').all().length, 0, '新库 foreign_key_check 无违规')
      t.eq(String(Object.values(db.prepare('PRAGMA integrity_check').get())[0]).toLowerCase(), 'ok', '新库 integrity_check=ok')
      const idx = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name))
      for (const name of ['idx_pdb_tasks_parent', 'idx_pdb_run_events_task', 'idx_pdb_usage_task', 'idx_pdb_usage_route', 'idx_pdb_approvals_run', 'idx_pdb_usage_tree']) t.eq(idx.has(name), true, `索引存在：${name}`)
      t.throws(() => createRun(db, { workspaceId: ws, budgetTokens: -5 }), /CHECK/, 'runs.budget_tokens CHECK 拒绝负数')
      const runId = createRun(db, { workspaceId: ws, id: 'run-r96', budgetTokens: 100, budgetCny: 1.5 })
      const taskId = createTask(db, { runId, id: 'task-r96', kind: 'draft', title: '任务' })
      t.throws(() => db.prepare('UPDATE tasks SET attempts = -1 WHERE id = ?').run(taskId), /CHECK/, 'tasks.attempts CHECK 拒绝负数')
      t.throws(() => db.prepare('UPDATE runs SET budget_cny = -0.1 WHERE id = ?').run(runId), /CHECK/, 'runs.budget_cny CHECK 拒绝负数')
      t.throws(() => recordUsageEvent(db, { runId, taskId, sessionId: 's1', messageId: 'm-bad', usage: { inputTokens: -1 } }), /CHECK/, 'usage_events.input_tokens CHECK 拒绝负数')

      const u1 = recordUsageEvent(db, { runId, taskId, sessionId: 's1', messageId: 'm1', provider: 'deepseek', model: 'deepseek-v4.1-flash', usage: { inputTokens: 100, outputTokens: 20 }, costEstimate: 0.0012, priceKnown: true, priceVersion: 'p1', priceSource: 'official', recordedAt: '2026-12-29T00:00:01.000Z' })
      t.eq(u1.inserted, true, 'usage 首次写入')
      const u2 = recordUsageEvent(db, { runId, taskId, sessionId: 's1', messageId: 'm1', provider: 'other', model: 'other', input: 999, usage: { inputTokens: 999, outputTokens: 999 }, costEstimate: 9.9, priceKnown: true, priceVersion: 'p2', priceSource: 'catalog-2', recordedAt: '2026-12-29T00:00:02.000Z' })
      t.eq(u2.inserted, false, 'usage 重复消息不新增')
      t.eq(u2.updated, true, 'usage 重复消息走更新分支')
      const row = db.prepare("SELECT * FROM usage_events WHERE session_id='s1' AND message_id='m1'").get()
      t.eq(row.input_tokens, 100, '重复写入不覆盖已记 tokens')
      t.eq(row.cost_estimate, 0.0012, '重复写入不覆盖最终成本')
      t.eq(row.price_version, 'p2', '价格版本按新事件更新')
      t.eq(row.price_source, 'catalog-2', '价格来源更新')
      recordUsageEvent(db, { runId, taskId, sessionId: 's1', messageId: 'm1', priceKnown: false, priceVersion: 'p3', usage: {}, costEstimate: 5 })
      const row2 = db.prepare("SELECT * FROM usage_events WHERE session_id='s1' AND message_id='m1'").get()
      t.eq(row2.price_known, 1, '重复事件不能把 price_known 从 1 降级为 0')
      t.eq(row2.cost_estimate, 0.0012, '重复事件不能覆盖已确定的成本')
      t.eq(row2.price_version, 'p3', 'price_version 更新策略保留最新版本标识')
      t.eq(sumUsage(db, runId).events, 1, '重复消息仍只计一次')
      const costBad = () => recordCostEstimate(db, { scenario: 'scan', model: 'm', lowCny: -1, highCny: 2 })
      t.throws(costBad, /CHECK/, 'cost_estimates CHECK 拒绝负数')

      // 把 usage_events 还原成 v2 旧表（无 v3 列）并去掉标记；重开应自动补列、重建约束、保留旧行并备份。
      closePluginDb(db); db = null
      const raw = new DatabaseSync(file)
      raw.exec('PRAGMA foreign_keys = OFF')
      raw.exec('DROP TABLE usage_events')
      raw.exec(`CREATE TABLE usage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, task_id TEXT, session_id TEXT NOT NULL, message_id TEXT NOT NULL, provider TEXT, model TEXT, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0, cost_estimate REAL, recorded_at TEXT NOT NULL, UNIQUE(session_id, message_id))`)
      raw.prepare('INSERT INTO usage_events(run_id, task_id, session_id, message_id, provider, model, input_tokens, cost_estimate, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)').run(runId, taskId, 'legacy-s', 'legacy-m', 'deepseek', 'm', 7, 0.5, '2026-12-29T00:00:03.000Z')
      raw.prepare('INSERT INTO usage_events(run_id, task_id, session_id, message_id, provider, model, input_tokens, cost_estimate, recorded_at) VALUES (?,?,?,?,?,?,?,?,?)').run('orphan-run', 'orphan-task', 'orphan-s', 'orphan-m', 'x', 'm', -5, -1, '2026-12-29T00:00:04.000Z')
      raw.prepare("DELETE FROM meta WHERE key = 'plugin_db_constraints_v4'").run()
      raw.close()
      const backupsBefore = fs.readdirSync(dataDir).filter((n) => n.includes('.bak-')).length
      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(pluginDbStatus(db).schemaVersion, 6, '迁移后仍为 schema v6')
      const cols = new Set(db.prepare('PRAGMA table_info(usage_events)').all().map((r) => r.name))
      for (const col of ['pricing_model', 'parent_session_id', 'root_session_id', 'role', 'tier', 'currency', 'price_known', 'official_list_price', 'route_matched', 'price_source', 'verified_at']) t.eq(cols.has(col), true, `迁移后补列：${col}`)
      const legacyRow = db.prepare("SELECT * FROM usage_events WHERE message_id='legacy-m'").get()
      t.eq(legacyRow?.input_tokens, 7, '旧 usage 行在重建后保留')
      t.eq(legacyRow?.cost_estimate, 0.5, '旧 usage 成本保留')
      t.ok(fks('usage_events').some((r) => r.from === 'run_id' && r.table === 'runs'), '重建后 usage_events 带外键')
      t.eq(db.prepare('PRAGMA foreign_key_check').all().length, 0, '重建后 foreign_key_check 无违规')
      t.eq(String(Object.values(db.prepare('PRAGMA integrity_check').get())[0]).toLowerCase(), 'ok', '重建后 integrity_check=ok')
      t.ok(fs.readdirSync(dataDir).filter((n) => n.includes('.bak-')).length > backupsBefore, '迁移前生成 .bak 备份')
      const orphanRow = db.prepare("SELECT * FROM usage_events WHERE message_id='orphan-m'").get()
      t.eq(orphanRow?.run_id, 'orphan-run', '孤儿 run_id 迁移后保留归因')
      t.eq(orphanRow?.task_id, null, '孤儿 task_id 迁移后安全置 NULL')
      t.eq(orphanRow?.input_tokens, 0, '旧库负数 tokens 迁移前归零')
      t.eq(orphanRow?.cost_estimate, null, '旧库负数成本迁移前置 NULL')
      t.ok(Boolean(db.prepare("SELECT id FROM runs WHERE id='orphan-run' AND workspace_id='__external_refs__' AND status='external'").get()), '孤儿 run_id 补了占位 run')
      const backupNames = fs.readdirSync(dataDir).filter((n) => n.includes('.bak-'))
      const newestBackup = backupNames.sort().at(-1)
      t.ok(Boolean(newestBackup), '备份文件名存在')
      if (newestBackup) { const bdb = new DatabaseSync(path.join(dataDir, newestBackup), { readOnly: true }); t.eq(String(Object.values(bdb.prepare('PRAGMA integrity_check').get())[0]).toLowerCase(), 'ok', '迁移前备份 integrity_check=ok'); bdb.close() }
      closePluginDb(db); db = null

      /* v1/v2/v3 旧版本库各建一个 fixture，均应自动升到 v4 并带约束 */
      for (const oldVersion of [1, 2, 3]) {
        const dDir = path.join(tmp, `v${oldVersion}-data`)
        const wDir = path.join(tmp, `v${oldVersion}-ws`)
        fs.mkdirSync(dDir, { recursive: true }); fs.mkdirSync(wDir, { recursive: true })
        const dbFile = path.join(dDir, 'worldbook-plugin.db')
        const legacy = new DatabaseSync(dbFile)
        legacy.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        legacy.prepare('INSERT INTO meta(key,value) VALUES (?,?)').run('schema_version', String(oldVersion))
        legacy.prepare('INSERT INTO meta(key,value) VALUES (?,?)').run('created_at', '2026-01-01T00:00:00.000Z')
        legacy.close()
        const migrated = openPluginDb({ dataDir: dDir, roots: [wDir] })
        t.eq(pluginDbStatus(migrated).schemaVersion, 6, `v${oldVersion} fixture 升级到 v6`)
        t.ok(migrated.prepare('PRAGMA foreign_key_check').all().length === 0, `v${oldVersion} fixture foreign_key_check ok`)
        t.eq(migrated.prepare("SELECT value FROM meta WHERE key='migrated_from_v" + oldVersion + "_at'").get()?.value != null, true, `v${oldVersion} fixture 记录迁移来源`)
        t.ok(fs.readdirSync(dDir).some((n) => n.includes('.bak-')), `v${oldVersion} fixture 迁移前备份`)
        closePluginDb(migrated)
      }
    } finally {
      try { if (db) closePluginDb(db) } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}
