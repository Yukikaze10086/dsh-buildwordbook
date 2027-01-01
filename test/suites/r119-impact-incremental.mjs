// r119：EX-03 增量审计上下文（scope=impact 结合最近修订/字段/原因，给出 incrementalHint 与 priority）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r119/EX-03 增量审计上下文（修订字段/原因 · incrementalHint · priority）',
  layer: 'tools',
  kind: 'new',
  batch: 'R119',
  async run(t) {
    const ws = await makeWorkspace({ name: 'impact-incremental' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, graph: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const a = await call('wb_write', { action: 'create', target: { category: 'species', name: '修订中心' }, markdown: docText({ title: '修订中心', detail: '初始正文。' }), reason: '初建' })
      const b = await call('wb_write', { action: 'create', target: { category: 'species', name: '关联条目' }, markdown: docText({ title: '关联条目', detail: '关联正文。' }), reason: '建关联' })
      const link = await call('wb_graph_link', { action: 'link', source: { sid: b.data.sid }, target: { sid: a.data.sid }, relation: { core: 'part-of', label: '依赖' }, reason: '关联依赖中心' })
      t.eq(a.ok && b.ok && link.ok, true, '前置条目与关系建好')
      const updated = await call('wb_write', { action: 'update', sid: a.data.sid, baseRev: a.data.rev, markdown: docText({ title: '修订中心', detail: '寿命从100年改为200年。' }), reason: '寿命数值调整' })
      t.eq(updated.ok, true, '更新目标正文成功')
      const impact = await call('wb_validate', { scope: 'impact', sid: a.data.sid })
      t.eq(impact.ok, true, 'impact 成功')
      const lc = impact.data?.impact?.lastChange
      t.ok(Boolean(lc), 'impact 带 lastChange')
      t.eq(Number(lc?.rev), Number(updated.data.rev), 'lastChange.rev 等于最近一次写回执 rev')
      t.eq(lc?.action, 'write', 'lastChange.action=write')
      t.eq(lc?.reason, '寿命数值调整', 'lastChange.reason 保留原因')
      t.eq(lc?.field, '详情', '字段差异解析出 详情')
      t.ok(Number(lc?.previousRev) > 0, 'lastChange 带 previousRev（创建时的修订）')
      t.ok(Number(lc?.beforeChars) > 0 && Number(lc?.afterChars) > 0, 'lastChange 带前后字数')
      const affected = impact.data?.impact?.affected ?? []
      t.eq(affected.length, 1, '仍列出 1 个直接受影响对象')
      t.eq(affected[0]?.priority, 'high', 'part-of 邻接 priority=high')
      t.includes(affected[0]?.incrementalHint ?? '', `rev ${updated.data.rev}`, 'incrementalHint 指向最近修订 rev')
      t.includes(impact.data?.report ?? '', '最近修订', '报告显示最近修订行')
      t.includes(impact.data?.report ?? '', '寿命数值调整', '报告带修订原因')
      t.eq(impact.data?.layers?.semanticAudit?.status, 'not-evaluated', '语义审计仍不伪造结论')

      /* 新建条目只有创建修订 */
      const fresh = await call('wb_write', { action: 'create', target: { category: 'species', name: '新建增量' }, markdown: docText({ title: '新建增量', detail: '新。' }), reason: '初建无变化' })
      const freshImpact = await call('wb_validate', { scope: 'impact', sid: fresh.data.sid })
      t.eq(freshImpact.data?.impact?.affectedCount, 0, '孤立新条目无受影响对象')
      t.ok(Boolean(freshImpact.data?.impact?.lastChange), '新条目 lastChange 仍记录创建修订')
      t.eq(freshImpact.data?.impact?.lastChange?.action, 'write', '创建修订 action=write')
    } finally { ws.cleanup() }
  },
}
