// r114：MOD-01 合并重定向（来源旧名/旧别名 → 合并目标；别名上限内保留，超出如实报告）。
import fs from 'node:fs'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r114/MOD-01 合并重定向（旧名/旧别名可解析 · 超上限报告 omitted）',
  layer: 'tools',
  kind: 'new',
  batch: 'R114',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-redirects' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '天使' }, markdown: docText({ title: '天使', detail: '合并目标。' }), reason: '目标' })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '炽天使' }, markdown: docText({ title: '炽天使', detail: '来源正文。' }), reason: '来源', alias: ['小炽'] })
      t.eq(target.ok && source.ok, true, '建好合并目标与来源')
      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '重复合并' })
      t.eq(merged.ok, true, '合并成功')
      t.ok((merged.data?.redirects ?? []).includes('炽天使'), 'redirects 包含来源旧名')
      t.ok((merged.data?.redirects ?? []).includes('小炽'), 'redirects 包含来源旧别名')
      const byOldName = await call('wb_read', { detail: 'brief', name: '炽天使', category: 'species' })
      t.eq(byOldName.ok, true, '旧名仍可解析')
      t.eq(byOldName.data?.ref?.sid, target.data.sid, '旧名解析到合并目标 sid')
      const byOldAlias = await call('wb_read', { detail: 'brief', name: '小炽' })
      t.eq(byOldAlias.ok, true, '旧别名仍可解析')
      t.eq(byOldAlias.data?.ref?.sid, target.data.sid, '旧别名解析到合并目标 sid')
      const list = await call('wb_search', { mode: 'index' })
      t.eq((list.data?.rows ?? []).some((r) => r.name === '炽天使'), false, '来源条目不再作为独立条目出现')
      t.eq((list.data?.rows ?? []).some((r) => r.sid === target.data.sid), true, '合并目标仍在主表')

      /* 目标别名容量已满时，不硬塞，返回 redirectsOmitted */
      const target2 = await call('wb_write', { action: 'create', target: { category: 'species', name: '满别名目标' }, markdown: docText({ title: '满别名目标', detail: '目标二。' }), reason: '目标二', alias: ['别1', '别2', '别3', '别4', '别5', '别6', '别7', '别8'] })
      const source2 = await call('wb_write', { action: 'create', target: { category: 'species', name: '待并来源' }, markdown: docText({ title: '待并来源', detail: '来源二。' }), reason: '来源二' })
      const merged2 = await call('wb_move', { action: 'merge', target: { sid: target2.data.sid }, sources: [{ sid: source2.data.sid }], baseRev: target2.data.rev, reason: '别名满的合并' })
      t.eq(merged2.ok, true, '满别名目标仍可合并')
      t.eq((merged2.data?.redirects ?? []).length, 0, '别名满时不再新增 redirect')
      t.ok((merged2.data?.redirectsOmitted ?? []).includes('待并来源'), '超上限的旧名记入 redirectsOmitted')
    } finally { ws.cleanup() }
  },
}
