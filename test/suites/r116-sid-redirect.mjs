// r116：MOD-01 合并旧 SID 重定向（旧 sid 仍解析/可读到目标；别名列表不泄漏内部重定向键）。
import fs from 'node:fs'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r116/MOD-01 合并旧 SID 重定向（旧 sid → 目标 · 别名列表不泄漏 · 校验仍通过）',
  layer: 'tools',
  kind: 'new',
  batch: 'R116',
  async run(t) {
    const ws = await makeWorkspace({ name: 'merge-sid-redirect' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '新名' }, markdown: docText({ title: '新名', detail: '合并目标正文。' }), reason: '目标' })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '旧名' }, markdown: docText({ title: '旧名', detail: '来源正文。' }), reason: '来源' })
      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '合并并保留旧SID重定向' })
      t.eq(merged.ok, true, '合并成功')
      const redirect = (merged.data?.sidRedirects ?? []).find((r) => r.fromSid === source.data.sid)
      t.ok(Boolean(redirect), '回执列出旧 SID 重定向')
      t.eq(redirect?.toSid, target.data.sid, '重定向目标是合并目标 sid')
      const byOldSid = await call('wb_read', { detail: 'full', sid: source.data.sid })
      t.eq(byOldSid.ok, true, '旧 SID 仍可读')
      t.eq(byOldSid.data?.ref?.sid, target.data.sid, '旧 SID 解析到目标 sid')
      t.includes(byOldSid.data?.markdown ?? '', '合并目标正文。', '读回的是目标正文')
      const oldSidAliases = JSON.stringify(byOldSid.data?.aliases ?? [])
      t.eq(oldSidAliases.includes('@@redirect'), false, '别名回执不泄漏内部重定向键')

      /* 通过旧 sid 更新也落到目标 */
      const updated = await call('wb_write', { action: 'update', sid: source.data.sid, baseRev: byOldSid.data.rev, markdown: docText({ title: '新名', detail: '经旧SID更新后的正文。' }), reason: '经旧SID更新' })
      t.eq(updated.ok, true, '通过旧 SID 更新目标成功')
      t.eq(updated.data?.sid, target.data.sid, '更新回执 sid 是目标 sid')
      const after = await call('wb_read', { detail: 'full', sid: target.data.sid })
      t.includes(after.data?.markdown ?? '', '经旧SID更新后的正文。', '目标正文已更新')

      /* 校验不应因重定向别名报 ALIAS 冲突 */
      const validated = await call('wb_validate', { scope: 'chapter' })
      const codes = (validated.data?.conflicts ?? []).map((c) => c.code)
      t.eq(codes.includes('ALIAS_DANGLING') || codes.includes('ALIAS_CONFLICT'), false, '内部 SID 重定向不触发 ALIAS_DANGLING/ALIAS_CONFLICT')
    } finally { ws.cleanup() }
  },
}
