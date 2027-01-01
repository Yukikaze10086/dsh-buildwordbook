// r81：curator 侧 page validate/finalize 工具（不经过全局 19 工具表）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { ensurePageDraft } from '../../src/application/pages/index.mjs'
import { curatorPageFinalizeTool, curatorPageValidateTool, optimizerPageAuditTool } from '../../presets/lib.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r81/curator 增强页 validate/finalize（preset 工具 · 不增全局工具）',
  layer: 'panel',
  kind: 'new',
  batch: 'R81',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-enhancement-tools-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const draft = ensurePageDraft(ctx, { pageId: 'trpg-m1', profile: 'trpg_module', baseRev: 'base-1' })
      fs.writeFileSync(draft.file, JSON.stringify({
        ...draft.data,
        entries: [{
          id: 'enh:trpg-m1:1', entry_role: 'note', title: '备注', content: '本页备注。', base_refs: [], visibility: 'player_visible',
        }],
      }, null, 2), 'utf8')
      const exec = { agent: { session: { header: { cwd }, id: 'curator-session' } } }
      const validated = await curatorPageValidateTool().execute({ pageId: 'trpg-m1' }, exec)
      t.eq(validated.ok, true, 'curator validate 工具通过')
      const finalized = await curatorPageFinalizeTool().execute({ pageId: 'trpg-m1', notes: 'r81' }, exec)
      t.eq(finalized.ok, true, 'curator finalize 工具通过')
      t.ok(String(finalized.pagePath).endsWith('/增强页/trpg-m1/page.json'), '正式页路径正确')
      t.eq(fs.existsSync(path.join(cwd, finalized.pagePath)), true, '正式页落盘')
      const handoffPath = 'handoff.json'
      fs.writeFileSync(path.join(cwd, handoffPath), JSON.stringify({ group: { gid: '00' }, ledgerPath: '台账.json', runId: 'run-r81' }), 'utf8')
      fs.writeFileSync(path.join(cwd, '台账.json'), JSON.stringify({ runId: 'run-r81', items: [] }, null, 2), 'utf8')
      const audit = await optimizerPageAuditTool().execute({ handoffPath, writeLedger: true }, exec)
      t.eq(audit.auditLedgerWritten, true, 'optimizer page audit 可把确定性快照写入台账 meta')
      t.ok(fs.readFileSync(path.join(cwd, '台账.json'), 'utf8').includes('pageAudit'), '台账 meta.pageAudit 已落盘')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
