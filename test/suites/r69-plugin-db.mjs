// r69：插件控制面数据库（运行/任务/凭据/用量/余额/审批/审计）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  addTaskEdge,
  closePluginDb,
  completeApplyBatch,
  createApplyGrant,
  createRun,
  createTask,
  ensureWorkspace,
  finishRun,
  getApplyGrant,
  getRun,
  leaseTask,
  listTasks,
  openPluginDb,
  pluginDbStatus,
  recordApproval,
  recordAuditEvent,
  recordOptimizerSignal,
  latestPendingOptimizerSignal,
  acknowledgeOptimizerSignal,
  recordBalanceSnapshot,
  recordReceipt,
  recordUsageEvent,
  resumableTasks,
  startApplyBatch,
  startRun,
  sumUsage,
  upsertBinding,
} from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r69/插件控制面数据库（运行任务图 · receipt · 用量/余额 · 审批/审计）',
  layer: 'store',
  kind: 'new',
  batch: 'R69',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-plugin-db-'))
    const cwd = path.join(tmp, '会话工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    let db = null
    try {
      t.throws(() => openPluginDb({ dataDir: path.join(cwd, 'data'), roots: [cwd] }), /dataDir|工作区/, '数据库目录在工作区内应拒绝')
      db = openPluginDb({ dataDir, roots: [cwd], now: '2026-12-24T00:00:00.000Z' })
      t.ok(fs.existsSync(path.join(dataDir, 'worldbook-plugin.db')), '数据库落在插件 dataDir')
      const status0 = pluginDbStatus(db)
      t.eq(status0.schemaVersion, 6, 'schema version 6')
      t.eq(status0.runs, 0, '初始无 run')
      const indexNames = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((row) => row.name))
      for (const name of ['idx_pdb_runs_workspace', 'idx_pdb_tasks_parent', 'idx_pdb_usage_route', 'idx_pdb_balance_time', 'idx_pdb_approvals_run', 'idx_pdb_apply_grants_workspace', 'idx_pdb_audit_workspace']) {
        t.eq(indexNames.has(name), true, `查询索引存在：${name}`)
      }

      const ws = ensureWorkspace(db, { rootPath: cwd, id: 'ws-test', now: '2026-12-24T00:00:01.000Z' })
      t.eq(ws, 'ws-test', 'workspace 创建并返回 id')
      upsertBinding(db, { sessionId: 'sess-1', workspaceId: ws, groupId: '01' })
      t.eq(Number(db.prepare('SELECT COUNT(*) AS n FROM bindings').get().n), 1, '会话绑定写入')

      const runId = createRun(db, {
        id: 'run-test',
        workspaceId: ws,
        groupId: '01',
        sessionId: 'sess-1',
        goal: '整理测试来源',
        taskbookPath: '组/01/任务书.md',
        tier: 'full-power',
        experts: { curator: true, optimizer: false },
        contract: { twoPhase: true, strictness: 'expert' },
        desiredModel: { provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        desiredEffort: 'max',
        now: '2026-12-24T00:00:02.000Z',
      })
      t.eq(runId, 'run-test', 'run 创建')
      startRun(db, { runId, actualModel: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } })
      t.eq(getRun(db, runId).status, 'running', 'run 进入 running')

      const taskA = createTask(db, { runId, id: 'task-a', kind: 'source-chunk', title: '读入来源' })
      const taskB = createTask(db, { runId, id: 'task-b', kind: 'draft', title: '生成草稿' })
      addTaskEdge(db, { runId, fromTaskId: taskA, toTaskId: taskB })
      let state = resumableTasks(db, runId)
      t.eq(state.candidates.map((x) => x.id), ['task-a'], 'B 依赖 A 时只可调度 A')
      t.eq(leaseTask(db, { taskId: taskB }).ok, false, '依赖未完成的 B 不能租约')

      const lease = leaseTask(db, { taskId: taskA, leaseOwner: 'worker-a', leaseMs: 60000, now: '2026-12-24T00:00:03.000Z' })
      t.eq(lease.ok, true, 'A 可租约')
      t.eq(leaseTask(db, { taskId: taskA }).ok, false, 'running 的 A 不可重复租约')
      t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE id = 'task-a' AND attempts = 1").get().n), 1, '租约增加 attempts')

      const receipt = recordReceipt(db, {
        taskId: taskA,
        attempt: 1,
        status: 'verified',
        validator: 'coverage.schema',
        validatorVersion: '1',
        artifactPaths: ['drafts/chunk-01.json'],
        artifactDigest: 'sha256:aaa',
        now: '2026-12-24T00:00:04.000Z',
      })
      t.eq(receipt.status, 'verified', 'verified receipt 推进任务')
      t.eq(listTasks(db, runId).find((x) => x.id === taskA).status, 'verified', 'A 已 verified')
      t.eq(resumableTasks(db, runId).candidates.map((x) => x.id), ['task-b'], 'A verified 后 B 可调度')
      t.eq(leaseTask(db, { taskId: taskB }).ok, true, 'B 租约成功')
      recordReceipt(db, { taskId: taskB, attempt: 1, status: 'failed', validator: 'fidelity', errorCode: 'FIDELITY_LOSS', errorText: 'missing evidence' })
      t.eq(listTasks(db, runId).find((x) => x.id === taskB).status, 'failed', '失败 receipt 不冒充完成')
      t.eq(leaseTask(db, { taskId: taskB }).ok, true, 'failed 任务可重试')

      const usage1 = recordUsageEvent(db, {
        runId, taskId: taskA, sessionId: 'sess-1', messageId: 'msg-1',
        provider: 'deepseek', model: 'deepseek-v4.1-flash', reasoningEffort: 'max',
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 10, reasoningTokens: 5 },
        costEstimate: 0.0012, priceVersion: '2026-12-24',
      })
      const usageDup = recordUsageEvent(db, {
        runId, taskId: taskA, sessionId: 'sess-1', messageId: 'msg-1',
        usage: { inputTokens: 999 },
      })
      t.eq(usage1.inserted, true, 'usage 首次写入')
      t.eq(usageDup.inserted, false, '同一 session+message 的 usage 幂等去重')
      const totals = sumUsage(db, runId)
      t.eq(totals.events, 1, 'usage 汇总按唯一消息计数')
      t.eq(totals.input_tokens, 100, 'input token 汇总')
      t.eq(totals.cache_read_tokens, 300, 'cache read 汇总')
      t.eq(totals.output_tokens, 20, 'output 汇总')

      recordBalanceSnapshot(db, { currency: 'CNY', balance: 12.5, bonus: [{ currency: 'CNY', balance: 1 }], status: 'ok', queriedAt: '2026-12-24T00:00:05.000Z' })
      recordBalanceSnapshot(db, { status: 'unavailable', errorText: 'signed out', queriedAt: '2026-12-24T00:00:06.000Z' })
      t.eq(Number(db.prepare('SELECT COUNT(*) AS n FROM balance_snapshots').get().n), 2, '余额成功与不可用快照都保留')

      const approval = recordApproval(db, { kind: 'budget-warning', runId, subjectDigest: 'sha256:run-contract', decision: 'confirmed', decidedBy: 'user' })
      t.ok(approval.startsWith('approval-'), '审批 id 生成')
      recordAuditEvent(db, { workspaceId: ws, runId, actor: 'host', type: 'db.test', data: { ok: true } })
      const signal = recordOptimizerSignal(db, {
        workspaceId: ws,
        runId,
        sessionId: 'sess-1',
        handoffPath: 'handoff.json',
        ledgerPath: '优化台账.json',
        ledgerSha256: 'sha256:ledger',
        finalizeDigest: 'sha256:final',
        itemCount: 2,
        pendingCount: 1,
      })
      t.ok(signal.id.startsWith('osig-'), 'optimizer signal 写入并生成 id')
      t.eq(latestPendingOptimizerSignal(db)?.id, signal.id, '可读取最新 pending optimizer signal')
      const acknowledged = acknowledgeOptimizerSignal(db, { id: signal.id })
      t.eq(acknowledged.updated, true, 'optimizer signal 可确认消费')
      t.eq(latestPendingOptimizerSignal(db), null, '已确认 signal 不再 pending')

      // apply 批次启动/完成的事务化仓储：消费 grant 与建 batch 同事务，写结果与 finish 同事务。
      const grant = createApplyGrant(db, {
        workspaceId: ws, ledgerPath: 'ledger.json', ledgerSha256: 'sha256:ledger',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })
      const startedBatch = startApplyBatch(db, { grantId: grant.id, ledgerPath: 'ledger.json', ledgerSha256: 'sha256:ledger', now: '2026-12-24T00:00:07.000Z' })
      t.eq(startedBatch.batch.status, 'running', 'startApplyBatch 原子创建 running 批次')
      t.ok(getApplyGrant(db, grant.id)?.consumed_at, 'startApplyBatch 同步消费 grant')
      let secondStartFailed = false
      try { startApplyBatch(db, { grantId: grant.id, ledgerPath: 'ledger.json', ledgerSha256: 'sha256:ledger' }) } catch { secondStartFailed = true }
      t.eq(secondStartFailed, true, '同一 grant 不能启动第二个批次')
      t.eq(Number(db.prepare('SELECT COUNT(*) AS n FROM apply_batches').get().n), 1, '失败重入不留下第二个批次')
      completeApplyBatch(db, {
        batchId: startedBatch.batch.id,
        results: [{ itemId: 'x', targetKind: 'entry', targetKey: 'sid', field: 'replace_content', status: 'applied' }],
        result: { applied: 1, rolledBack: false }, now: '2026-12-24T00:00:08.000Z',
      })
      t.eq(db.prepare('SELECT status FROM apply_batches WHERE id = ?').get(startedBatch.batch.id)?.status, 'applied', 'completeApplyBatch 同事务写结果并结束批次')
      t.eq(Number(db.prepare('SELECT COUNT(*) AS n FROM apply_results WHERE batch_id = ?').get(startedBatch.batch.id).n), 1, 'completeApplyBatch 写入结果行')
      finishRun(db, { runId, status: 'completed' })
      t.eq(getRun(db, runId).status, 'completed', 'run 结束')
      const status = pluginDbStatus(db)
      t.eq(status.runs, 1, 'status 统计 run')
      t.eq(status.tasks, 2, 'status 统计 task')
      t.eq(status.usageEvents, 1, 'status 统计 usage')
      t.eq(status.approvals, 1, 'status 统计 approval')

      // 关闭再打开，确认控制状态持久化；DB 不依赖内存态。
      closePluginDb(db)
      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(getRun(db, runId).status, 'completed', '重开 DB 后 run 仍在')
      t.eq(sumUsage(db, runId).events, 1, '重开 DB 后 usage 仍在')
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value), 6, '重开后 schema 版本一致')

      // 模拟 v1 旧库：删掉 v2 新表并降版本，重开应自动补表并升到 v3。
      for (const table of ['apply_results', 'apply_batches', 'apply_grants', 'optimizer_signals', 'work_tickets']) {
        db.exec(`DROP TABLE IF EXISTS ${table}`)
      }
      db.prepare("UPDATE meta SET value = '1' WHERE key = 'schema_version'").run()
      closePluginDb(db)
      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value), 6, 'v1 旧库自动迁移到 schema v6')
      t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('optimizer_signals','apply_grants','apply_batches','apply_results','work_tickets')").get().n), 5, 'v1 迁移补齐 v2 新表')

      // 模拟 v2 旧 usage_events（没有 v3 列）：重开应按列检查 ALTER 补齐，且不丢旧行结构。
      db.exec('DROP TABLE usage_events; CREATE TABLE usage_events (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, task_id TEXT, session_id TEXT NOT NULL, message_id TEXT NOT NULL, provider TEXT, model TEXT, reasoning_effort TEXT, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0, cost_estimate REAL, price_version TEXT, recorded_at TEXT NOT NULL, UNIQUE (session_id, message_id));')
      db.prepare("UPDATE meta SET value = '2' WHERE key = 'schema_version'").run()
      closePluginDb(db)
      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value), 6, 'v2 旧库自动迁移到 schema v6')
      const usageCols = new Set(db.prepare('PRAGMA table_info(usage_events)').all().map((row) => row.name))
      for (const col of ['parent_session_id', 'root_session_id', 'pricing_model', 'role', 'tier', 'currency', 'price_known', 'official_list_price', 'route_matched', 'price_source', 'verified_at']) {
        t.eq(usageCols.has(col), true, `v3 usage_events 具备列：${col}`)
      }
      t.eq(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_pdb_usage_tree'").get().n, 1, 'v3 迁移补 usage 树索引')

      // 模拟 v3 旧库：存在三张已决定删除的闲置表，重开时应 DROP 并升到 v4。
      db.exec('CREATE TABLE IF NOT EXISTS idempotency_keys(key TEXT); CREATE TABLE IF NOT EXISTS service_groups(id TEXT); CREATE TABLE IF NOT EXISTS settings(key TEXT)')
      db.prepare("UPDATE meta SET value = '3' WHERE key = 'schema_version'").run()
      closePluginDb(db)
      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value), 6, 'v3 旧库自动迁移到 schema v6')
      t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('idempotency_keys','service_groups','settings')").get().n), 0, 'v4 迁移删除 3 张闲置表')
      t.ok(Boolean(db.prepare("SELECT value FROM meta WHERE key = 'migrated_from_v3_at'").get()?.value), 'v3→v4 迁移记录 migrated_from_v3_at')
    } finally {
      try { closePluginDb(db) } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
