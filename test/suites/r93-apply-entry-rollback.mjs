// r93：基座 entry 写失败 → 反向写回滚。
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
  name: 'r93/apply entry 写失败反向回滚',
  layer: 'store',
  kind: 'new',
  batch: 'R93',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-entry-rb-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const one = commitEntry(ctx, { action: 'create', target: { category: 'species', name: 'entry-rb-one' }, markdown: '# entry-rb-one\n\n简介：旧一\n\n详情：旧一详情', reason: 'r93', actor: { actor: 'agent', sessionId: 'r93' } })
      const two = commitEntry(ctx, { action: 'create', target: { category: 'species', name: 'entry-rb-two' }, markdown: '# entry-rb-two\n\n简介：旧二\n\n详情：旧二详情', reason: 'r93', actor: { actor: 'agent', sessionId: 'r93' } })
      const rowTwo = ctx.db.prepare('SELECT file FROM entries WHERE sid = ?').get(two.sid)
      const secondAbs = path.join(ctx.paths.docs, rowTwo.file)
      const ledger = {
        runId: 'run-entry-rb',
        items: [{
          id: 'c001', title: '双 entry 写入', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向', text: 'A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets: [
            { kind: 'entry', sid: one.sid, ops: [{ op: 'replace_content', value: '# entry-rb-one\n\n简介：新一\n\n详情：新一详情' }], expected: { baseRev: 1 } },
            { kind: 'entry', sid: two.sid, ops: [{ op: 'replace_content', value: '# entry-rb-two\n\n简介：新二\n\n详情：新二详情' }], expected: { baseRev: 1 } },
          ] } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify(ledger, null, 2), 'utf8')
      const grant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账.json', runId: 'run-entry-rb', sessionId: 'sess-entry-rb' })
      const originalRename = fs.renameSync
      fs.renameSync = function (from, to) {
        if (path.resolve(String(to)) === path.resolve(secondAbs)) throw new Error('injected entry rename failure')
        return originalRename.call(fs, from, to)
      }
      let result
      try {
        result = executeApplyGrant({ context: ctx, grantId: grant.grantId, sessionId: 'sess-entry-rb' })
      } finally {
        fs.renameSync = originalRename
      }
      t.eq(result.ok, false, 'entry 写失败后 apply 返回失败')
      t.eq(result.rolledBack, true, 'entry 写失败标记回滚')
      const rowOne = ctx.db.prepare('SELECT file FROM entries WHERE sid = ?').get(one.sid)
      const oneText = fs.readFileSync(path.join(ctx.paths.docs, rowOne.file), 'utf8')
      const twoText = fs.readFileSync(secondAbs, 'utf8')
      t.includes(oneText, '简介：旧一', '第一 entry 回滚到旧正文')
      t.includes(twoText, '简介：旧二', '第二 entry 未写入')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
