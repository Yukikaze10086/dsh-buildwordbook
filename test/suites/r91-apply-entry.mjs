// r91：受控 apply 的 entry target（基座 replace_content）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import { createApplyGrantFromLedger, executeApplyGrant } from '../../src/application/apply/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r91/受控 apply（基座 entry replace_content）',
  layer: 'store',
  kind: 'new',
  batch: 'R91',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-entry-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const created = commitEntry(ctx, {
        action: 'create',
        target: { category: 'species', name: 'apply-entry-test' },
        markdown: '# apply-entry-test\n\n简介：旧文\n\n## 详情\n\n旧详情',
        reason: 'r91 初始化',
        actor: { actor: 'agent', sessionId: 'r91' },
      })
      t.ok(created.sid, '基座测试条目创建成功')
      const ledger = {
        runId: 'run-apply-entry',
        items: [{
          id: 'c001',
          title: '基座正文更新',
          kind: 'conflict',
          status: 'resolved',
          decision: { option: 'A', label: '正向处理', text: '采用 A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: {
            A: {
              targets: [{
                kind: 'entry',
                sid: created.sid,
                ops: [{ op: 'replace_content', value: '# apply-entry-test\n\n简介：新文\n\n## 详情\n\n旧详情' }],
                expected: { baseRev: 1 },
              }],
            },
          },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify(ledger, null, 2), 'utf8')
      const grant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账.json', runId: 'run-apply-entry', sessionId: 'sess-entry' })
      t.eq(grant.ok, true, 'entry apply grant 生成')
      const result = executeApplyGrant({ context: ctx, grantId: grant.grantId, sessionId: 'sess-entry' })
      t.eq(result.error ?? null, null, 'entry apply 无错误')
      t.eq(result.ok, true, 'entry apply 执行成功')
      t.eq(result.applied, 1, '应用一条 entry target')
      const appliedLedger = JSON.parse(fs.readFileSync(path.join(cwd, '台账.json'), 'utf8'))
      t.eq(appliedLedger.items?.[0]?.applied, true, 'E02 apply 后条目标记 applied')
      t.eq(appliedLedger.meta?.completion?.applied, true, 'E02 apply 后台账 completion.applied=true')
      t.eq(appliedLedger.meta?.completion?.status, 'applied', 'E02 apply 后台账 completion.status=applied')
      const row = ctx.db.prepare('SELECT file, current_rev FROM entries WHERE sid = ?').get(created.sid)
      const text = fs.readFileSync(path.join(ctx.paths.docs, row.file), 'utf8')
      t.includes(text, '简介：新文', '基座正文写回')
      t.eq(Number(row.current_rev), 2, '基座条目 rev 递增')
      const ledger2 = {
        runId: 'run-apply-entry-2',
        items: [{
          id: 'c002', title: '追加详情', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向处理', text: '采用 A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets: [{ kind: 'entry', sid: created.sid, ops: [{ op: 'append_section', anchor: '简介', value: '新简介追加' }], expected: { baseRev: 2 } }] } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账-2.json'), JSON.stringify(ledger2, null, 2), 'utf8')
      const grant2 = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账-2.json', runId: 'run-apply-entry-2', sessionId: 'sess-entry' })
      const result2 = executeApplyGrant({ context: ctx, grantId: grant2.grantId, sessionId: 'sess-entry' })
      t.eq(result2.error ?? null, null, 'append_section 无错误')
      t.eq(result2.ok, true, 'entry append_section 执行成功')
      const row2 = ctx.db.prepare('SELECT file, current_rev FROM entries WHERE sid = ?').get(created.sid)
      const text2 = fs.readFileSync(path.join(ctx.paths.docs, row2.file), 'utf8')
      t.includes(text2, '新简介', 'append_section 保留旧字段内容')
      t.includes(text2, '新简介追加', 'append_section 写回')
      t.eq(Number(row2.current_rev), 3, 'append_section 后 rev 递增')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
