// r126：EX-03 全局规则广域复核（world 分类 → wideReview/reviewScope/原因与报告；普通条目仅 direct）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r126/EX-03 广域复核范围（world 全局规则 → wide · 普通条目 direct）',
  layer: 'tools',
  kind: 'new',
  batch: 'R126',
  async run(t) {
    const ws = await makeWorkspace({ name: 'impact-wide-review' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, graph: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const coreRule = await call('wb_write', { action: 'create', target: { category: 'world', name: '世界基本规则' }, markdown: docText({ title: '世界基本规则', detail: '所有魔法都要付出代价。' }), reason: '建全局规则' })
      const species = await call('wb_write', { action: 'create', target: { category: 'species', name: '局部种族' }, markdown: docText({ title: '局部种族', detail: '该族生活在北境。' }), reason: '建普通条目' })
      t.eq(coreRule.ok && species.ok, true, '建好全局规则与普通条目')
      const link = await call('wb_graph_link', { action: 'link', source: { sid: species.data.sid }, target: { sid: coreRule.data.sid }, relation: { core: 'depends-on', label: '依赖规则' }, reason: '种族依赖全局规则' })
      t.eq(link.ok, true, '建立依赖关系')

      const wide = await call('wb_validate', { scope: 'impact', sid: coreRule.data.sid })
      t.eq(wide.ok, true, '全局规则 impact 成功')
      t.eq(wide.data?.impact?.wideReview, true, 'world 分类触发 wideReview=true')
      t.eq(wide.data?.impact?.reviewScope, 'wide', 'reviewScope=wide')
      t.ok(String(wide.data?.impact?.wideReviewReason ?? '').includes('全局'), 'wideReviewReason 说明全局规则含义')
      t.ok(String(wide.data?.impact?.wideReviewReason ?? '').includes('扩大复核范围'), 'wideReviewReason 说明扩大复核')
      t.includes(wide.data?.report ?? '', '复核范围：wide', '报告显示 wide 复核范围')
      t.ok((wide.data?.impact?.affected ?? []).length >= 1, '仍列出直接受影响的普通条目')
      t.eq(wide.data?.layers?.semanticAudit?.status, 'not-evaluated', '广域标记不伪造语义结论')

      const direct = await call('wb_validate', { scope: 'impact', sid: species.data.sid })
      t.eq(direct.ok, true, '普通条目 impact 成功')
      t.eq(direct.data?.impact?.wideReview, false, 'species 不触发 wideReview')
      t.eq(direct.data?.impact?.reviewScope, 'direct', 'reviewScope=direct')
      t.eq(direct.data?.impact?.wideReviewReason, null, '普通条目无 wideReviewReason')
      t.includes(direct.data?.report ?? '', '复核范围：direct', '报告显示 direct 复核范围')
      t.eq(direct.data?.layers?.semanticAudit?.status, 'not-evaluated', '普通条目也不伪造语义结论')
    } finally { ws.cleanup() }
  },
}
