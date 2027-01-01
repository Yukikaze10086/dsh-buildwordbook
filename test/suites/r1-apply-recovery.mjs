// D4：apply 持久恢复记录、待恢复检测、dry-run 对账、人工恢复与 status 提示。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/apply 持久恢复（D4）',
  layer: 'store',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const ws = await makeWorkspace({ name: 'd4-recovery' })
    try {
      const recovery = await load('src/application/apply/recovery.mjs')
      const { nodeFilePort, nodeHashPort } = await load('src/infrastructure/fs/index.mjs')
      const pluginDb = await load('src/infrastructure/plugin-db/index.mjs')
      const testPorts = { fs: nodeFilePort, hash: nodeHashPort, pluginDb }
      const rec = {
        createApplyJournal: (dataDir, opts) => recovery.createApplyJournal(dataDir, opts, testPorts),
        updateApplyJournalTarget: (dataDir, batchId, opts) => recovery.updateApplyJournalTarget(dataDir, batchId, opts, testPorts),
        finishApplyJournal: (dataDir, batchId, opts) => recovery.finishApplyJournal(dataDir, batchId, opts, testPorts),
        listPendingApplyRecovery: (opts) => recovery.listPendingApplyRecovery({ ...opts, ports: testPorts }),
        inspectApplyRecovery: (opts) => recovery.inspectApplyRecovery({ ...opts, ports: testPorts }),
        recoverApplyBatch: (opts) => recovery.recoverApplyBatch({ ...opts, ports: testPorts }),
      }
      const fileA = path.join(ws.cwd, 'page-a.json')
      const fileB = path.join(ws.cwd, 'archive-b.json')
      fs.writeFileSync(fileA, 'old-a', 'utf8')
      // fileB 原本不存在（beforeExists=false），模拟只新增了归档
      fs.writeFileSync(fileB, 'new-b', 'utf8')
      rec.createApplyJournal(ws.dataDir, {
        batchId: 'batch-d4', grantId: 'grant-d4', cwd: ws.cwd, sessionId: ws.sessionId,
        targets: [
          { kind: 'file', target: fileA, label: 'page:a', before: 'old-a', beforeExists: true, after: null, stage: 'pending' },
          { kind: 'file', target: fileB, label: 'archive:b', before: null, beforeExists: false, after: null, stage: 'pending' },
        ],
      })
      fs.writeFileSync(fileA, 'new-a', 'utf8')
      rec.updateApplyJournalTarget(ws.dataDir, 'batch-d4', { kind: 'file', target: fileA, stage: 'applied', after: 'new-a' })
      rec.updateApplyJournalTarget(ws.dataDir, 'batch-d4', { kind: 'file', target: fileB, stage: 'applied', after: 'new-b' })

      const pending = rec.listPendingApplyRecovery({ dataDir: ws.dataDir, cwd: ws.cwd })
      const mine = pending.find((item) => item.batchId === 'batch-d4')
      t.ok(Boolean(mine), 'D4：未完成批次被检测到')
      t.eq(mine?.recoveryAvailable, true, 'D4：有持久 journal 的批次标记可恢复')
      t.eq(mine?.targetCount, 2, 'D4：检测回执带目标数')
      const inspected = rec.inspectApplyRecovery({ dataDir: ws.dataDir, batchId: 'batch-d4' })
      t.eq(inspected.targets[0].state, 'after', 'D4：对账识别当前内容为 after')
      t.eq(rec.recoverApplyBatch({ dataDir: ws.dataDir, batchId: 'batch-d4', apply: false }).dryRun, true, 'D4：默认 dry-run')
      t.eq(fs.readFileSync(fileA, 'utf8'), 'new-a', 'D4：dry-run 不改文件')
      const restored = rec.recoverApplyBatch({ dataDir: ws.dataDir, batchId: 'batch-d4', apply: true })
      t.eq(restored.ok, true, 'D4：人工恢复成功')
      t.eq(restored.status, 'rolled_back', 'D4：恢复后 journal 标记 rolled_back')
      t.eq(fs.readFileSync(fileA, 'utf8'), 'old-a', 'D4：目标文件恢复到 before')
      t.eq(fs.existsSync(fileB), false, 'D4：原不存在的目标恢复为不存在')
      t.eq(rec.inspectApplyRecovery({ dataDir: ws.dataDir, batchId: 'batch-d4' }).targets.every((item) => item.state === 'before'), true, 'D4：恢复后一致性对账全部 before')
      t.eq(rec.listPendingApplyRecovery({ dataDir: ws.dataDir, cwd: ws.cwd }).some((item) => item.batchId === 'batch-d4'), false, 'D4：恢复完成后不再列为待恢复')

      // status 中显现待恢复批次，并带告警
      const fileC = path.join(ws.cwd, 'page-c.json')
      fs.writeFileSync(fileC, 'before-c', 'utf8')
      rec.createApplyJournal(ws.dataDir, {
        batchId: 'batch-d4-status', cwd: ws.cwd, sessionId: ws.sessionId,
        targets: [{ kind: 'file', target: fileC, before: 'before-c', beforeExists: true, after: null, stage: 'pending' }],
      })
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const status = await plugin.call('wb_status', {}, { cwd: ws.cwd, sessionId: ws.sessionId })
      t.eq(status.ok, true, 'D4：wb_status 正常返回')
      t.eq(Array.isArray(status.data?.applyRecovery) && status.data.applyRecovery.some((item) => item.batchId === 'batch-d4-status'), true, 'D4：wb_status 列出待恢复批次')
      t.eq((status.data?.warnings ?? []).some((w) => w.code === 'APPLY_RECOVERY_PENDING'), true, 'D4：待恢复批次产生 APPLY_RECOVERY_PENDING 告警')
      rec.recoverApplyBatch({ dataDir: ws.dataDir, batchId: 'batch-d4-status', apply: true })

      // 只有 DB 记录的旧未终结批次：应可见但明确不可自动恢复（不谎报）
      const pdb = await load('src/infrastructure/plugin-db/index.mjs')
      const db = pdb.openPluginDb({ dataDir: ws.dataDir, roots: [ws.cwd] })
      const workspaceId = pdb.ensureWorkspace(db, { rootPath: ws.cwd })
      const grant = pdb.createApplyGrant(db, { workspaceId, sessionId: ws.sessionId, ledgerPath: 'x.json', ledgerSha256: 'x', itemIds: [], options: {}, scope: {}, expiresAt: new Date(Date.now() + 600000).toISOString(), createdBy: 'test' })
      const legacy = pdb.createApplyBatch(db, { grantId: grant.id, ledgerPath: 'x.json', ledgerSha256: 'x', createdBy: 'test' })
      pdb.closePluginDb(db)
      const legacyPending = rec.listPendingApplyRecovery({ dataDir: ws.dataDir, cwd: ws.cwd }).find((item) => item.batchId === legacy.id)
      t.ok(Boolean(legacyPending), 'D4：DB 中未终结旧批次也能被检测')
      t.eq(legacyPending?.recoveryAvailable, false, 'D4：没有 journal 的旧批次明确不可自动恢复')
      t.eq(legacyPending?.source, 'db', 'D4：旧批次标注来源 db')
    } finally {
      ws.cleanup()
    }
  },
}
