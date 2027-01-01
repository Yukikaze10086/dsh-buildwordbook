// r92：apply 写失败时整批回滚（page_entry 文件快照恢复）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { ensurePageDraft, finalizePageDraft } from '../../src/application/pages/index.mjs'
import { createApplyGrantFromLedger, executeApplyGrant } from '../../src/application/apply/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

async function makePage(ctx, pageId) {
  const draft = ensurePageDraft(ctx, { pageId, profile: 'trpg_module', baseRev: 'base-1' })
  fs.writeFileSync(draft.file, JSON.stringify({
    ...draft.data,
    entries: [{ id: `enh:${pageId}:1`, entry_role: 'note', title: '旧', content: '旧内容', base_refs: [], visibility: 'player_visible' }],
  }, null, 2), 'utf8')
  return finalizePageDraft(ctx, pageId, { finalizedBy: 'curator', notes: 'r92' })
}

export const suite = {
  name: 'r92/apply 整批回滚（注入 page.json rename 失败）',
  layer: 'store',
  kind: 'new',
  batch: 'R92',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-rollback-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      t.eq((await makePage(ctx, 'trpg-rb1')).ok, true, 'rollback 页 1 准备')
      t.eq((await makePage(ctx, 'trpg-rb2')).ok, true, 'rollback 页 2 准备')
      const targets = ['trpg-rb1', 'trpg-rb2'].map((pageId) => ({
        kind: 'page_entry',
        pageId,
        entryId: `enh:${pageId}:1`,
        ops: [{ op: 'set_content', value: '新内容' }],
        expected: { pageRevision: 1 },
      }))
      const ledger = {
        runId: 'run-rb',
        items: [{
          id: 'c001', title: '双页写入', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向', text: 'A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify(ledger, null, 2), 'utf8')
      const grant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账.json', runId: 'run-rb', sessionId: 'sess-rb' })
      t.eq(grant.ok, true, 'rollback grant 生成')
      const originalRename = fs.renameSync
      fs.renameSync = function (from, to) {
        if (String(to).includes('trpg-rb2') && String(to).endsWith('page.json')) throw new Error('injected rename failure')
        return originalRename.call(fs, from, to)
      }
      let result
      try {
        result = executeApplyGrant({ context: ctx, grantId: grant.grantId, sessionId: 'sess-rb' })
      } finally {
        fs.renameSync = originalRename
      }
      t.eq(result.ok, false, '注入写失败后 apply 不报成功')
      t.eq(result.rolledBack, true, '失败批次标记整批回滚')
      const page1 = JSON.parse(fs.readFileSync(path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-rb1', 'page.json'), 'utf8'))
      const page2 = JSON.parse(fs.readFileSync(path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-rb2', 'page.json'), 'utf8'))
      t.eq(page1.entries[0].content, '旧内容', '第一页内容恢复')
      t.eq(page1.revision, 1, '第一页 revision 恢复')
      t.eq(page2.entries[0].content, '旧内容', '第二页内容保持')
      t.eq(page2.revision, 1, '第二页 revision 保持')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
