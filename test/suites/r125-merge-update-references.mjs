// r125：MOD-01 合并时可选更新正文引用（updateReferences:true · 逐条 commitEntry · rev/台账）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r125/MOD-01 合并更新正文引用（updateReferences:true · 旧名/别名改写 · rev/台账）',
  layer: 'tools',
  kind: 'new',
  batch: 'R125',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-update-refs' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, append: true, evolution: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '目标甲' }, markdown: docText({ title: '目标甲', detail: '目标正文。' }), reason: '目标' })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '旧称乙' }, markdown: docText({ title: '旧称乙', detail: '来源正文。' }), reason: '来源', alias: ['旧别名'] })
      const other = await call('wb_write', { action: 'create', target: { category: 'species', name: '引用丙' }, markdown: docText({ title: '引用丙', detail: '这里提到旧称乙与旧别名，重复旧称乙。' }), reason: '引用' })
      t.eq(target.ok && source.ok && other.ok, true, '建好三条条目')
      const merged = await call('wb_move', { action: 'merge', updateReferences: true, target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '合并并更新正文引用' })
      t.eq(merged.ok, true, '带 updateReferences 的合并成功')
      const updated = merged.data?.textReferencesUpdated ?? []
      t.eq(updated.length, 1, '更新了 1 条正文引用条目')
      t.eq(updated[0]?.sid, other.data.sid, '被更新条目是引用丙')
      t.ok((updated[0]?.terms ?? []).includes('旧称乙') && (updated[0]?.terms ?? []).includes('旧别名'), '更新回执列出被替换旧名/别名')
      t.ok(Number(updated[0]?.rev) > Number(other.data.rev), '引用丙 rev 递增')
      const after = await call('wb_read', { detail: 'full', sid: other.data.sid })
      const body = after.data?.markdown ?? ''
      t.includes(body, '目标甲', '正文引用已改写为合并目标名')
      t.eq(body.includes('旧称乙'), false, '旧名文本已替换掉')
      t.eq(body.includes('旧别名'), false, '旧别名文本已替换掉')
      t.includes(body, '重复目标甲', '多次出现均被替换')
      t.eq(Number(after.data?.rev), Number(updated[0]?.rev), '读回 rev 与更新回执一致')
      const history = await call('wb_lineage', { action: 'history', sid: other.data.sid })
      const revs = history.data?.revisions ?? history.data?.items ?? history.data?.rows ?? []
      t.ok(revs.some((r) => String(r.reason ?? '').includes('合并')), '引用丙的修订台账记录了合并更新原因')

      /* 默认不更新正文引用 */
      const t2 = await call('wb_write', { action: 'create', target: { category: 'species', name: '目标丁' }, markdown: docText({ title: '目标丁', detail: '目标二。' }), reason: '目标二' })
      const s2 = await call('wb_write', { action: 'create', target: { category: 'species', name: '旧称戊' }, markdown: docText({ title: '旧称戊', detail: '来源二。' }), reason: '来源二' })
      const o2 = await call('wb_write', { action: 'create', target: { category: 'species', name: '引用己' }, markdown: docText({ title: '引用己', detail: '提到旧称戊。' }), reason: '引用二' })
      const m2 = await call('wb_move', { action: 'merge', target: { sid: t2.data.sid }, sources: [{ sid: s2.data.sid }], baseRev: t2.data.rev, reason: '默认不更新正文' })
      t.eq(m2.ok, true, '默认合并成功')
      t.eq(m2.data?.textReferencesUpdated?.length ?? 0, 0, '默认不更新正文引用')
      const readO2 = await call('wb_read', { detail: 'full', sid: o2.data.sid })
      t.includes(readO2.data?.markdown ?? '', '旧称戊', '默认合并后其他正文仍保留旧名')
    } finally { ws.cleanup() }
  },
}
