// r115：MOD-01 合并关系迁移（来源条目的关系边迁到目标；自环丢弃；合并后图仍连通）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r115/MOD-01 合并关系迁移（来源关系迁到目标 · 自环丢弃 · 图连通）',
  layer: 'tools',
  kind: 'new',
  batch: 'R115',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-relations' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, graph: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '目标甲' }, markdown: docText({ title: '目标甲', detail: '目标。' }), reason: '目标' })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '来源乙' }, markdown: docText({ title: '来源乙', detail: '来源。' }), reason: '来源' })
      const other = await call('wb_write', { action: 'create', target: { category: 'species', name: '关联丙' }, markdown: docText({ title: '关联丙', detail: '第三方。' }), reason: '第三方' })
      t.eq(target.ok && source.ok && other.ok, true, '建好三个条目')
      const l1 = await call('wb_graph_link', { action: 'link', source: { sid: source.data.sid }, target: { sid: other.data.sid }, relation: { core: 'part-of', label: '属于' }, reason: '来源属于丙' })
      const l2 = await call('wb_graph_link', { action: 'link', source: { sid: other.data.sid }, target: { sid: source.data.sid }, relation: { core: 'depends-on', label: '依赖' }, reason: '丙依赖来源' })
      const l3 = await call('wb_graph_link', { action: 'link', source: { sid: target.data.sid }, target: { sid: source.data.sid }, relation: { core: 'aligns', label: '同源' }, reason: '目标与来源同源（合并后自环）' })
      t.eq(l1.ok && l2.ok && l3.ok, true, '建好三条关系边')
      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '重复合并并迁移关系' })
      t.eq(merged.ok, true, '合并成功')
      t.ok((merged.data?.relationsMigrated ?? []).length >= 2, '至少迁移两条与来源相连的关系')
      t.ok((merged.data?.relationsDropped ?? []).some((r) => r.reason === 'self-loop-after-merge'), '合并后自环被丢弃并记录')
      const q = await call('wb_export_graph', { action: 'query', sid: target.data.sid, depth: 1 })
      t.eq(q.ok, true, '查询合并目标邻居成功')
      t.ok((q.data?.nodes ?? []).some((n) => n.sid === other.data.sid), '合并后仍能查到原来源的邻居丙')
      const edges = q.data?.edges ?? []
      t.ok(edges.some((e) => e.core === 'part-of' && e.label === '属于'), '来源的 part-of 关系迁到目标后仍在')
      t.ok(edges.some((e) => e.core === 'depends-on' && e.label === '依赖'), '指向来源的 depends-on 关系迁到目标后仍在')
      t.eq(edges.some((e) => e.core === 'aligns' && e.label === '同源'), false, '合并产生的自环不在图里')
      const noSource = await call('wb_graph_link', { action: 'link', source: { sid: source.data.sid }, target: { sid: other.data.sid }, relation: { core: 'aligns', label: '死边' }, reason: '已删来源' })
      t.eq(noSource.ok, true, '旧 SID 经合并重定向解析到目标，可继续建边')
    } finally { ws.cleanup() }
  },
}
