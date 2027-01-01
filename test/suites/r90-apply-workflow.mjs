// r90：受控 apply（裁决后 grant · page_entry 写回 · 批次回执）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { ensurePageDraft, finalizePageDraft } from '../../src/application/pages/index.mjs'
import { buildApplyPreview, createApplyGrantFromLedger, executeApplyGrant } from '../../src/application/apply/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { closePluginDb, openPluginDb } from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r90/受控 apply（grant · page_entry · 批次回执）',
  layer: 'store',
  kind: 'new',
  batch: 'R90',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-workflow-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const draft = ensurePageDraft(ctx, { pageId: 'trpg-apply', profile: 'trpg_module', baseRev: 'base-1' })
      fs.writeFileSync(draft.file, JSON.stringify({
        ...draft.data,
        entries: [{
          id: 'enh:trpg-apply:1', entry_role: 'note', title: '旧标题', content: '旧内容', base_refs: [], visibility: 'player_visible',
        }, {
          id: 'enh:trpg-apply:2', entry_role: 'note', title: '旧标题2', content: '旧内容2', base_refs: [], visibility: 'player_visible',
        }],
      }, null, 2), 'utf8')
      const finalized = finalizePageDraft(ctx, 'trpg-apply', { finalizedBy: 'curator', notes: 'r90' })
      t.eq(finalized.ok, true, '测试正式页准备完成')

      const ledger = {
        runId: 'run-apply',
        items: [{
          id: 'c001',
          title: '页面内容更新',
          kind: 'conflict',
          status: 'resolved',
          decision: { option: 'A', label: '正向处理', text: '采用 A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: {
            A: {
              targets: [{
                kind: 'page_entry',
                pageId: 'trpg-apply',
                entryId: 'enh:trpg-apply:1',
                ops: [{ op: 'set_content', value: '新内容' }],
                expected: { pageRevision: 1 },
              }, {
                kind: 'page_entry',
                pageId: 'trpg-apply',
                entryId: 'enh:trpg-apply:2',
                ops: [{ op: 'set_content', value: '新内容2' }],
                expected: { pageRevision: 1 },
              }],
            },
          },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify(ledger, null, 2), 'utf8')
      const preview = buildApplyPreview({ context: ctx, ledgerPath: '台账.json', runId: 'run-apply' })
      t.eq(preview.ready[0].applyTargets[0].preview.after.content, '新内容', 'apply 预览包含写回后的正文')
      const grant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账.json', runId: 'run-apply', sessionId: 'sess-apply' })
      t.eq(grant.ok, true, 'apply grant 生成成功')
      t.eq(grant.ready, 1, 'ready item 纳入 grant')
      t.eq(grant.missing, 0, '无缺少 patch 的条目')
      const result = executeApplyGrant({ context: ctx, grantId: grant.grantId, sessionId: 'sess-apply' })
      t.eq(result.ok, true, 'apply 执行成功')
      t.eq(result.applied, 2, '同页两条 page_entry 同批应用')
      const finalFile = path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-apply', 'page.json')
      const finalPage = JSON.parse(fs.readFileSync(finalFile, 'utf8'))
      t.eq(finalPage.entries[0].content, '新内容', '页面条目正文写回')
      t.eq(finalPage.entries[1].content, '新内容2', '同页第二个条目正文写回')
      t.eq(finalPage.revision, 2, '正式页 revision 递增')
      t.ok(fs.existsSync(path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-apply', 'revisions', 'page-0001.json')), '旧版本归档')
      const db = openPluginDb({ dataDir, roots: [cwd] })
      try {
        t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM apply_grants WHERE id = ? AND consumed_at IS NOT NULL").get(grant.grantId).n), 1, 'grant 已消费')
        t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM apply_batches WHERE grant_id = ? AND status = 'applied'").get(grant.grantId).n), 1, '批次回执落库')
        t.eq(Number(db.prepare("SELECT COUNT(*) AS n FROM apply_results WHERE target_key = 'trpg-apply:enh:trpg-apply:1' AND status = 'applied'").get().n), 1, 'target 回执落库')
      } finally {
        closePluginDb(db)
      }
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
