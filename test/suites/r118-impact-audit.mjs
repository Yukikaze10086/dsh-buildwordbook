// r118：EX-03 变更影响分析（wb_validate scope=impact：图邻接直接受影响对象、方向/关系/优先复核、只读）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r118/EX-03 变更影响分析（scope=impact · 图邻接 · 方向/required · 只读）',
  layer: 'tools',
  kind: 'new',
  batch: 'R118',
  async run(t) {
    const ws = await makeWorkspace({ name: 'impact-audit' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, graph: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const a = await call('wb_write', { action: 'create', target: { category: 'species', name: '影响中心' }, markdown: docText({ title: '影响中心', detail: '中心条目。' }), reason: '中心' })
      const b = await call('wb_write', { action: 'create', target: { category: 'species', name: '依赖者' }, markdown: docText({ title: '依赖者', detail: '依赖中心。' }), reason: '依赖者' })
      const c = await call('wb_write', { action: 'create', target: { category: 'species', name: '被影响者' }, markdown: docText({ title: '被影响者', detail: '被中心影响。' }), reason: '被影响者' })
      const l1 = await call('wb_graph_link', { action: 'link', source: { sid: b.data.sid }, target: { sid: a.data.sid }, relation: { core: 'part-of', label: '依赖中心' }, reason: '依赖者属于中心' })
      const l2 = await call('wb_graph_link', { action: 'link', source: { sid: a.data.sid }, target: { sid: c.data.sid }, relation: { core: 'causes', label: '导致' }, reason: '中心导致被影响者' })
      t.eq(a.ok && b.ok && c.ok && l1.ok && l2.ok, true, '前置条目与关系建好')
      const beforeList = await call('wb_search', { mode: 'index' })
      const beforeCount = beforeList.data?.rows?.length ?? 0

      const impact = await call('wb_validate', { scope: 'impact', sid: a.data.sid })
      t.eq(impact.ok, true, 'scope=impact 成功')
      t.eq(impact.data?.scope, 'impact', '回执 scope=impact')
      t.eq(impact.data?.impact?.target?.sid, a.data.sid, 'impact.target 指向改稿目标')
      t.eq(impact.data?.impact?.target?.rev, a.data.rev, 'impact.target 带当前 rev')
      const affected = impact.data?.impact?.affected ?? []
      t.eq(affected.length, 2, '列出两个直接受影响对象')
      const dep = affected.find((x) => x.sid === b.data.sid)
      const eff = affected.find((x) => x.sid === c.data.sid)
      t.eq(dep?.core, 'part-of', '依赖者关系 core=part-of')
      t.eq(dep?.direction, 'in', '依赖者→中心 的方向为 in')
      t.eq(dep?.required, true, 'part-of 标为优先复核 required=true')
      t.eq(dep?.label, '依赖中心', '关系 label 保留')
      t.eq(eff?.core, 'causes', '被影响者关系 core=causes')
      t.eq(eff?.direction, 'out', '中心→被影响者 的方向为 out')
      t.eq(eff?.required, false, 'causes 不冒充硬依赖 required=false')
      t.ok(String(eff?.why ?? '').includes('causes'), 'affected 带复核原因')
      t.ok((impact.data?.impact?.byCore?.['part-of'] ?? 0) === 1, 'byCore 统计 part-of=1')
      t.ok((impact.data?.impact?.byCore?.['causes'] ?? 0) === 1, 'byCore 统计 causes=1')
      t.eq(impact.data?.impact?.basis, 'setting_graph manual relations (mentions excluded)', '影响范围基于 setting_graph（不含 mentions）')
      t.includes(impact.data?.report ?? '', '影响中心', '报告标明目标')
      t.includes(impact.data?.report ?? '', '边界', '报告写明语义层需专家复核')
      t.eq(impact.data?.layers?.semanticAudit?.status, 'not-evaluated', '影响分析不伪造语义结论')

      /* 只读：不新增/修改条目，不改目标 rev */
      const afterList = await call('wb_search', { mode: 'index' })
      t.eq(afterList.data?.rows?.length ?? 0, beforeCount, 'impact 分析不新增条目')
      const readA = await call('wb_read', { detail: 'brief', sid: a.data.sid })
      t.eq(Number(readA.data?.rev), Number(a.data.rev), 'impact 分析不修改目标 rev')

      /* 无关系条目：影响为空，语义仍不评估 */
      const lone = await call('wb_write', { action: 'create', target: { category: 'species', name: '孤立条目' }, markdown: docText({ title: '孤立条目', detail: '无关系。' }), reason: '孤立' })
      const loneImpact = await call('wb_validate', { scope: 'impact', sid: lone.data.sid })
      t.eq(loneImpact.ok, true, '无关系条目 impact 仍成功')
      t.eq(loneImpact.data?.impact?.affectedCount, 0, '无关系条目受影响数为 0')
      t.eq(loneImpact.data?.layers?.semanticAudit?.status, 'not-evaluated', '无关系也不宣称语义通过')
    } finally { ws.cleanup() }
  },
}
