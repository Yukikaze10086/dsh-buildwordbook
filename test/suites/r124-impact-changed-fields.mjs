// r124：EX-03 增量字段差异（impact.lastChange.changedFields 从 before/after 解析实际改动字段）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r124/EX-03 增量字段差异（简介/详情等 changedFields · incrementalHint/report）',
  layer: 'tools',
  kind: 'new',
  batch: 'R124',
  async run(t) {
    const ws = await makeWorkspace({ name: 'impact-changed-fields' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, graph: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const a = await call('wb_write', { action: 'create', target: { category: 'species', name: '字段中心' }, markdown: docText({ title: '字段中心', summary: '旧简介。', detail: '旧详情。' }), reason: '初建' })
      const b = await call('wb_write', { action: 'create', target: { category: 'species', name: '字段邻居' }, markdown: docText({ title: '字段邻居', detail: '邻居。' }), reason: '建邻居' })
      const link = await call('wb_graph_link', { action: 'link', source: { sid: b.data.sid }, target: { sid: a.data.sid }, relation: { core: 'part-of', label: '依赖' }, reason: '邻居依赖中心' })
      t.eq(a.ok && b.ok && link.ok, true, '前置条目与关系建好')

      /* 只改详情 */
      const up1 = await call('wb_write', { action: 'update', sid: a.data.sid, baseRev: a.data.rev, markdown: docText({ title: '字段中心', summary: '旧简介。', detail: '新详情（寿命 200 年）。' }), reason: '只改详情' })
      t.eq(up1.ok, true, '只改详情成功')
      const i1 = await call('wb_validate', { scope: 'impact', sid: a.data.sid })
      const lc1 = i1.data?.impact?.lastChange
      t.ok((lc1?.changedFields ?? []).includes('详情'), 'changedFields 含 详情')
      t.eq((lc1?.changedFields ?? []).includes('简介'), false, '未改简介不出现在 changedFields')
      t.eq(lc1?.field, '详情', '单字段变化时 field=详情')
      t.includes(i1.data?.impact?.affected?.[0]?.incrementalHint ?? '', '详情', '受影响项 incrementalHint 带改动字段')
      t.includes(i1.data?.report ?? '', '详情', '报告最近修订行带改动字段')

      /* 只改简介 */
      const up2 = await call('wb_write', { action: 'update', sid: a.data.sid, baseRev: up1.data.rev, markdown: docText({ title: '字段中心', summary: '新简介。', detail: '新详情（寿命 200 年）。' }), reason: '只改简介' })
      t.eq(up2.ok, true, '只改简介成功')
      const i2 = await call('wb_validate', { scope: 'impact', sid: a.data.sid })
      const lc2 = i2.data?.impact?.lastChange
      t.ok((lc2?.changedFields ?? []).includes('简介'), 'changedFields 含 简介')
      t.eq((lc2?.changedFields ?? []).includes('详情'), false, '未再改详情不出现')
      t.eq(lc2?.field, '简介', '单字段变化时 field=简介')

      /* 同时改简介与详情 */
      const up3 = await call('wb_write', { action: 'update', sid: a.data.sid, baseRev: up2.data.rev, markdown: docText({ title: '字段中心', summary: '暂定简介。', detail: '暂定详情。' }), reason: '简介和详情一起改' })
      t.eq(up3.ok, true, '同时改两字段成功')
      const i3 = await call('wb_validate', { scope: 'impact', sid: a.data.sid })
      const lc3 = i3.data?.impact?.lastChange
      t.ok((lc3?.changedFields ?? []).includes('简介') && (lc3?.changedFields ?? []).includes('详情'), 'changedFields 同时含 简介/详情')
      t.eq(lc3?.field, 'content', '多字段变化时 field 回落 content')
      t.includes(i3.data?.impact?.affected?.[0]?.incrementalHint ?? '', '简介、详情', 'incrementalHint 列出多个字段')
    } finally { ws.cleanup() }
  },
}
