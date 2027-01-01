// r117：MOD-01 合并预览（只读展示重定向/SID/关系计划，不写盘不改库不领票）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r117/MOD-01 合并预览（redirects/relations 计划 · 预览不写盘 · 正式合并仍成功）',
  layer: 'tools',
  kind: 'new',
  batch: 'R117',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-preview' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, graph: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '预阅目标' }, markdown: docText({ title: '预阅目标', detail: '目标正文。' }), reason: '目标', alias: ['目标别'] })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '预阅来源' }, markdown: docText({ title: '预阅来源', detail: '来源正文。' }), reason: '来源', alias: ['来源别'] })
      const other = await call('wb_write', { action: 'create', target: { category: 'species', name: '预阅邻居' }, markdown: docText({ title: '预阅邻居', detail: '邻居正文。' }), reason: '邻居' })
      const l1 = await call('wb_graph_link', { action: 'link', source: { sid: source.data.sid }, target: { sid: other.data.sid }, relation: { core: 'part-of', label: '属于' }, reason: '来源属于邻居' })
      const l2 = await call('wb_graph_link', { action: 'link', source: { sid: target.data.sid }, target: { sid: source.data.sid }, relation: { core: 'aligns', label: '同源' }, reason: '合并后自环' })
      t.eq(target.ok && source.ok && other.ok && l1.ok && l2.ok, true, '前置条目与关系建好')
      const beforeTarget = await call('wb_read', { detail: 'full', sid: target.data.sid })
      const beforeSource = await call('wb_read', { detail: 'full', sid: source.data.sid })
      const journalDir = path.join(ws.dataDir, 'change-journal')
      const journalFiles = () => (fs.existsSync(journalDir) ? fs.readdirSync(journalDir).filter((n) => n.endsWith('.json')) : [])

      const preview = await call('wb_move', { action: 'merge', preview: true, target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '先预览合并' })
      t.eq(preview.ok, true, '预览合并成功')
      t.eq(preview.data?.preview, true, '回执 preview=true')
      t.eq(preview.data?.merged, 1, '预览合并数量 1')
      t.eq(preview.data?.target?.sid, target.data.sid, '预览列出目标 sid')
      t.ok((preview.data?.sources ?? []).some((s) => s.sid === source.data.sid), '预览列出来源')
      t.ok((preview.data?.redirectsPlanned ?? []).includes('预阅来源'), '预览列出将重定向的来源旧名')
      t.ok((preview.data?.redirectsPlanned ?? []).includes('来源别'), '预览列出将重定向的来源旧别名')
      t.ok((preview.data?.relationsToMigrate ?? []).some((r) => r.core === 'part-of' && r.label === '属于'), '预览列出将迁移的关系')
      t.ok((preview.data?.relationsToDrop ?? []).some((r) => r.core === 'aligns' && r.reason === 'self-loop-after-merge'), '预览列出将丢弃的自环')
      t.ok((preview.data?.sidRedirectsPlanned ?? []).some((r) => r.fromSid === source.data.sid && r.toSid === target.data.sid), '预览列出旧 SID 重定向计划')

      const afterPreviewTarget = await call('wb_read', { detail: 'full', sid: target.data.sid })
      const afterPreviewSource = await call('wb_read', { detail: 'full', sid: source.data.sid })
      t.eq(afterPreviewTarget.data?.markdown, beforeTarget.data?.markdown, '预览不修改目标正文')
      t.eq(Number(afterPreviewTarget.data?.rev), Number(beforeTarget.data?.rev), '预览不推进目标 rev')
      t.eq(afterPreviewSource.ok, true, '预览不软删来源条目')
      t.eq(afterPreviewSource.data?.markdown, beforeSource.data?.markdown, '预览不修改来源正文')
      t.eq(journalFiles().length, 0, '预览不产生 change-journal')
      const q = await call('wb_export_graph', { action: 'query', sid: source.data.sid, depth: 1 })
      t.ok((q.data?.edges ?? []).some((e) => e.core === 'part-of' && e.label === '属于'), '预览不迁移/删除关系（旧边仍在来源上）')

      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '正式合并' })
      t.eq(merged.ok, true, '正式合并在预览后仍成功')
      t.ok((merged.data?.redirects ?? []).includes('预阅来源'), '正式合并落实预览的旧名重定向')
      t.ok((merged.data?.relationsMigrated ?? []).some((r) => r.core === 'part-of'), '正式合并落实预览的关系迁移')
      t.eq(journalFiles().length, 0, '正式合并完成后 journal 清理')
    } finally { ws.cleanup() }
  },
}
