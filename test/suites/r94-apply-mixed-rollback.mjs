// r94：page_entry + entry 混合批次，entry 写失败时整批回滚（page 快照恢复）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { baseSnapshotDigest, ensurePageDraft, finalizePageDraft, validatePageData } from '../../src/application/pages/index.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import { createApplyGrantFromLedger, executeApplyGrant } from '../../src/application/apply/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { closePluginDb, openPluginDb } from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r94/apply 混合 page+entry 写失败整批回滚',
  layer: 'store',
  kind: 'new',
  batch: 'R94',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-mixed-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const base = commitEntry(ctx, {
        action: 'create', target: { category: 'species', name: 'mixed-entry' },
        markdown: '# mixed-entry\n\n简介：旧基座\n\n## 详情\n\n旧基座详情', reason: 'r94', actor: { actor: 'agent', sessionId: 'r94' },
      })
      const draft = ensurePageDraft(ctx, { pageId: 'trpg-mixed', profile: 'trpg_module', baseRev: 'base-1' })
      fs.writeFileSync(draft.file, JSON.stringify({
        ...draft.data,
        entries: [{ id: 'enh:trpg-mixed:1', entry_role: 'note', title: '旧', content: '旧页内容', base_refs: [], visibility: 'player_visible' }],
      }, null, 2), 'utf8')
      t.eq(finalizePageDraft(ctx, 'trpg-mixed', { finalizedBy: 'curator', notes: 'r94' }).ok, true, '混合页准备')
      const row = ctx.db.prepare('SELECT file FROM entries WHERE sid = ?').get(base.sid)
      const baseAbs = path.join(ctx.paths.docs, row.file)
      const ledger = {
        runId: 'run-mixed',
        items: [{
          id: 'c001', title: '混合写入', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向', text: 'A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets: [
            { kind: 'page_entry', pageId: 'trpg-mixed', entryId: 'enh:trpg-mixed:1', ops: [{ op: 'set_content', value: '新页内容' }], expected: { pageRevision: 1 } },
            { kind: 'entry', sid: base.sid, ops: [{ op: 'replace_content', value: '# mixed-entry\n\n简介：新基座\n\n## 详情\n\n新基座详情' }], expected: { baseRev: 1 } },
          ] } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify(ledger, null, 2), 'utf8')
      const grant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账.json', runId: 'run-mixed', sessionId: 'sess-mixed' })
      t.eq(grant.ok, true, '混合 grant 生成')
      const originalRename = fs.renameSync
      fs.renameSync = function (from, to) {
        if (path.resolve(String(to)) === path.resolve(baseAbs)) throw new Error('injected mixed entry failure')
        return originalRename.call(fs, from, to)
      }
      let result
      try {
        result = executeApplyGrant({ context: ctx, grantId: grant.grantId, sessionId: 'sess-mixed' })
      } finally {
        fs.renameSync = originalRename
      }
      t.eq(result.ok, false, '混合写失败返回失败')
      t.includes(result.error ?? '', 'injected mixed entry failure', '混合写失败保留错误信息')
      t.eq(result.rolledBack, true, '混合写失败标记整批回滚')
      const page = JSON.parse(fs.readFileSync(path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-mixed', 'page.json'), 'utf8'))
      const baseText = fs.readFileSync(baseAbs, 'utf8')
      t.eq(page.entries[0].content, '旧页内容', '页面内容恢复')
      t.eq(page.revision, 1, '页面 revision 恢复')
      t.includes(baseText, '简介：旧基座', '基座正文保持旧内容')

      // SAFE-01：同一批次先写基座再复核 page 的话，成功路径的最终摘要必须等于最终基座。
      const pageFile = path.join(cwd, '大肥鱼工作室', '未分组', '增强页', 'trpg-mixed', 'page.json')
      const pageNow = JSON.parse(fs.readFileSync(pageFile, 'utf8'))
      const baseNow = ctx.db.prepare('SELECT current_rev FROM entries WHERE sid = ?').get(base.sid)
      const okLedger = {
        runId: 'run-mixed-ok',
        items: [{
          id: 'c002', title: '混合写入成功', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向', text: 'A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets: [
            { kind: 'page_entry', pageId: 'trpg-mixed', entryId: 'enh:trpg-mixed:1', ops: [{ op: 'set_content', value: '成功页内容' }], expected: { pageRevision: pageNow.revision } },
            { kind: 'entry', sid: base.sid, ops: [{ op: 'replace_content', value: '# mixed-entry\n\n简介：最终基座\n\n## 详情\n\n最终基座详情' }], expected: { baseRev: Number(baseNow.current_rev) } },
          ] } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账-成功.json'), JSON.stringify(okLedger, null, 2), 'utf8')
      const okGrant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账-成功.json', runId: 'run-mixed-ok', sessionId: 'sess-mixed' })
      const okResult = executeApplyGrant({ context: ctx, grantId: okGrant.grantId, sessionId: 'sess-mixed' })
      t.eq(okResult.ok, true, '混合成功路径返回 ok')
      t.eq(okResult.applied, 2, '混合成功路径应用 2 个 target')
      const finalPage = JSON.parse(fs.readFileSync(pageFile, 'utf8'))
      t.eq(finalPage.entries[0].content, '成功页内容', '混合成功写入页面正文')
      t.eq(finalPage.base_snapshot_digest, baseSnapshotDigest(ctx), '混合成功后页面摘要等于最终基座摘要')
      const finalValidation = validatePageData(ctx, 'trpg-mixed', finalPage, { forFinalize: true })
      t.eq(finalValidation.ok, true, '混合成功后再次校验页面无 BASE_REV_STALE')

      // 回滚诚实状态：基座写失败后，页面快照恢复再次失败时必须返回 rolledBack:false 与 rollbackErrors。
      const baseBeforeBad = ctx.db.prepare('SELECT current_rev FROM entries WHERE sid = ?').get(base.sid)
      const badLedger = {
        runId: 'run-mixed-bad-rollback',
        items: [{
          id: 'c003', title: '回滚失败探针', kind: 'conflict', status: 'resolved',
          decision: { option: 'A', label: '正向', text: 'A', note: '', source: 'user', decidedAt: new Date().toISOString() },
          applyOptions: { A: { targets: [
            { kind: 'page_entry', pageId: 'trpg-mixed', entryId: 'enh:trpg-mixed:1', ops: [{ op: 'set_content', value: '不应留下的页面内容' }], expected: { pageRevision: finalPage.revision } },
            { kind: 'entry', sid: base.sid, ops: [{ op: 'replace_content', value: '# mixed-entry\n\n简介：坏写入\n\n## 详情\n\n坏写入' }], expected: { baseRev: Number(baseBeforeBad.current_rev) } },
          ] } },
        }],
      }
      fs.writeFileSync(path.join(cwd, '台账-回滚失败.json'), JSON.stringify(badLedger, null, 2), 'utf8')
      const badGrant = createApplyGrantFromLedger({ context: ctx, ledgerPath: '台账-回滚失败.json', runId: 'run-mixed-bad-rollback', sessionId: 'sess-mixed' })
      const originalWrite = fs.writeFileSync
      const originalRename2 = fs.renameSync
      fs.renameSync = function (from, to) {
        if (path.resolve(String(to)) === path.resolve(baseAbs)) throw new Error('injected second base failure')
        return originalRename2.call(fs, from, to)
      }
      fs.writeFileSync = function (file, data, ...rest) {
        if (path.resolve(String(file)) === path.resolve(pageFile)) throw new Error('injected page restore failure')
        return originalWrite.call(fs, file, data, ...rest)
      }
      let badResult
      try {
        badResult = executeApplyGrant({ context: ctx, grantId: badGrant.grantId, sessionId: 'sess-mixed' })
      } finally {
        fs.renameSync = originalRename2
        fs.writeFileSync = originalWrite
      }
      t.eq(badResult.ok, false, '回滚再次失败时返回失败')
      t.eq(badResult.rolledBack, false, '回滚未全部成功不宣称 rolledBack=true')
      t.eq(badResult.rollbackStatus, 'failed', '回执标明 rollbackStatus=failed')
      t.ok((badResult.rollbackErrors ?? []).length >= 1, '回执保留 rollbackErrors')
      const pdb = openPluginDb({ dataDir, roots: [cwd] })
      let batchStatus = null
      try {
        batchStatus = pdb.prepare('SELECT status FROM apply_batches WHERE id = ?').get(badResult.batchId)?.status ?? null
      } finally {
        closePluginDb(pdb)
      }
      t.eq(batchStatus, 'rollback_failed', '插件 DB 批次状态记录 rollback_failed')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
