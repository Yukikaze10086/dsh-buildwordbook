// r121：MOD-01 合并预览正文引用扫描（其他条目提到来源旧名/别名；只预览不自动改写）。
import fs from 'node:fs'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r121/MOD-01 合并预览正文引用（旧名/别名命中 · 不自动改写正文）',
  layer: 'tools',
  kind: 'new',
  batch: 'R121',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-text-refs' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '合并目标甲' }, markdown: docText({ title: '合并目标甲', detail: '目标正文。' }), reason: '目标' })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '旧称乙' }, markdown: docText({ title: '旧称乙', detail: '来源正文。' }), reason: '来源', alias: ['旧别名'] })
      const other = await call('wb_write', { action: 'create', target: { category: 'species', name: '引用丙' }, markdown: docText({ title: '引用丙', detail: '这里提到了旧称乙，也提到旧别名，甚至两次旧称乙。' }), reason: '引用来源' })
      t.eq(target.ok && source.ok && other.ok, true, '建好目标/来源/引用条目')
      const preview = await call('wb_move', { action: 'merge', preview: true, target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '预览正文引用' })
      t.eq(preview.ok, true, '预览成功')
      const refs = preview.data?.textReferences ?? []
      t.eq(refs.length, 1, '只列出 1 个正文引用条目')
      const ref = refs[0]
      t.eq(ref?.sid, other.data.sid, '引用条目是引用丙')
      t.ok((ref?.matchedTerms ?? []).includes('旧称乙'), '命中来源旧名')
      t.ok((ref?.matchedTerms ?? []).includes('旧别名'), '命中来源旧别名')
      t.ok((ref?.occurrences ?? 0) >= 3, 'occurrences 统计多次出现')
      t.includes(ref?.note ?? '', '不会自动改写', '引用条目 note 说明不自动改写')
      t.includes(preview.data?.textReferencesNote ?? '', '不会自动改写', '预览带 textReferencesNote')
      t.eq(refs.some((r) => r.sid === target.data.sid || r.sid === source.data.sid), false, '目标与来源自身不算正文引用')

      const readOtherBefore = await call('wb_read', { detail: 'full', sid: other.data.sid })
      t.includes(readOtherBefore.data?.markdown ?? '', '旧称乙', '引用正文仍在原处')
      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '正式合并' })
      t.eq(merged.ok, true, '正式合并成功')
      const readOtherAfter = await call('wb_read', { detail: 'full', sid: other.data.sid })
      t.includes(readOtherAfter.data?.markdown ?? '', '旧称乙', '合并后不自动改写其他条目正文（仍保留旧名文本）')
      t.includes(readOtherAfter.data?.markdown ?? '', '旧别名', '合并后旧别名文本也保留供人工核对')
    } finally { ws.cleanup() }
  },
}
